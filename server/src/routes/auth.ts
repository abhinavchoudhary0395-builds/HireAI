import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { UserRole, UserStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { loginSchema, registerSchema } from '../validators/auth.js';
import { ACCESS_COOKIE, REFRESH_COOKIE, cookieOptions, createAccessToken, createRefreshToken, hashToken, refreshExpiry } from '../utils/tokens.js';
const router = Router();
function setSession(res: any, user: { id: string; role: UserRole }, refresh: string) {
  res.cookie(ACCESS_COOKIE, createAccessToken(user), { ...cookieOptions(), maxAge: 15 * 60 * 1000 });
  res.cookie(REFRESH_COOKIE, refresh, { ...cookieOptions(), maxAge: 7 * 24 * 60 * 60 * 1000 });
}
function clearSession(res: any) { res.clearCookie(ACCESS_COOKIE, cookieOptions()); res.clearCookie(REFRESH_COOKIE, cookieOptions()); }
router.post('/register', async (req, res, next) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Invalid registration details', details: parsed.error.flatten().fieldErrors }); return; }
    const { fullName, email, password, role, companyName } = parsed.data;
    const normalizedEmail = email.toLowerCase();
    if (await prisma.user.findUnique({ where: { email: normalizedEmail } })) { res.status(409).json({ success: false, error: 'An account with this email already exists' }); return; }
    const passwordHash = await bcrypt.hash(password, 12);
    const refresh = createRefreshToken();
    const user = await prisma.$transaction(async tx => {
      const created = await tx.user.create({ data: { email: normalizedEmail, passwordHash, role: role as UserRole,
        ...(role === 'CANDIDATE' ? { candidateProfile: { create: { fullName } } } : { recruiterProfile: { create: { fullName, company: { create: { name: companyName! } } } } }) }, select: { id: true, email: true, role: true, createdAt: true } });
      await tx.refreshToken.create({ data: { userId: created.id, tokenHash: hashToken(refresh), expiresAt: refreshExpiry() } });
      return created;
    });
    setSession(res, user, refresh);
    res.status(201).json({ success: true, data: { user } });
  } catch (error) { next(error); }
});
router.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Enter a valid email and password' }); return; }
    const user = await prisma.user.findUnique({ where: { email: parsed.data.email.toLowerCase() } });
    if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) { res.status(401).json({ success: false, error: 'Invalid email or password' }); return; }
    if (user.status !== UserStatus.ACTIVE) { res.status(403).json({ success: false, error: 'Your account is not active. Contact support.' }); return; }
    const refresh = createRefreshToken();
    await prisma.$transaction([prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }), prisma.refreshToken.create({ data: { userId: user.id, tokenHash: hashToken(refresh), expiresAt: refreshExpiry() } })]);
    setSession(res, user, refresh);
    res.json({ success: true, data: { user: { id: user.id, email: user.email, role: user.role } } });
  } catch (error) { next(error); }
});
router.post('/refresh', async (req, res, next) => {
  try {
    const token = req.cookies?.[REFRESH_COOKIE];
    if (!token) { clearSession(res); res.status(401).json({ success: false, error: 'Refresh token missing' }); return; }
    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
    if (!stored || stored.revokedAt || stored.expiresAt <= new Date() || stored.user.status !== UserStatus.ACTIVE) { clearSession(res); res.status(401).json({ success: false, error: 'Refresh session expired. Please sign in again.' }); return; }
    const nextToken = createRefreshToken();
    const rotated = await prisma.$transaction(async tx => {
      const result = await tx.refreshToken.updateMany({ where: { id: stored.id, revokedAt: null }, data: { revokedAt: new Date(), replacedByHash: hashToken(nextToken) } });
      if (result.count !== 1) return false;
      await tx.refreshToken.create({ data: { userId: stored.userId, tokenHash: hashToken(nextToken), expiresAt: refreshExpiry() } });
      return true;
    });
    if (!rotated) { clearSession(res); res.status(401).json({ success: false, error: 'Refresh token has already been used' }); return; }
    setSession(res, stored.user, nextToken);
    res.json({ success: true, data: { user: { id: stored.user.id, email: stored.user.email, role: stored.user.role } } });
  } catch (error) { next(error); }
});
router.post('/logout', async (req, res, next) => {
  try { const token = req.cookies?.[REFRESH_COOKIE]; if (token) await prisma.refreshToken.updateMany({ where: { tokenHash: hashToken(token), revokedAt: null }, data: { revokedAt: new Date() } }); clearSession(res); res.json({ success: true, message: 'Signed out successfully' }); }
  catch (error) { next(error); }
});
router.get('/me', authenticate, async (req, res, next) => {
  try { const user = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { id: true, email: true, role: true, status: true, candidateProfile: { select: { fullName: true } }, recruiterProfile: { select: { fullName: true, company: { select: { id: true, name: true } } } } } }); res.json({ success: true, data: { user } }); }
  catch (error) { next(error); }
});
export const authRouter = router;
