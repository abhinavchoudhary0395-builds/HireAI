import type { RequestHandler } from 'express';
import { UserStatus, type UserRole } from '@prisma/client';
import { verifyAccessToken } from '../utils/tokens.js';
import { prisma } from '../config/prisma.js';
export const authenticate: RequestHandler = async (req, res, next) => {
  try {
    const token = req.cookies?.hireai_access || (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : undefined);
    if (!token) { res.status(401).json({ success: false, error: 'Authentication required' }); return; }
    const payload = verifyAccessToken(token);
    const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true, status: true } });
    if (!user || user.status !== UserStatus.ACTIVE) { res.status(401).json({ success: false, error: 'Account unavailable' }); return; }
    req.auth = { userId: user.id, role: user.role }; next();
  } catch { res.status(401).json({ success: false, error: 'Invalid or expired access token' }); }
};
export const authorize = (...roles: UserRole[]): RequestHandler => (req, res, next) => {
  if (!req.auth || !roles.includes(req.auth.role)) { res.status(403).json({ success: false, error: 'You do not have permission to access this resource' }); return; }
  next();
};
