import jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'node:crypto';
import type { UserRole } from '@prisma/client';
import { env } from '../config/env.js';
export function createAccessToken(user: { id: string; role: UserRole }) { return jwt.sign({ role: user.role }, env.JWT_ACCESS_SECRET, { subject: user.id, expiresIn: '15m' }); }
export function createRefreshToken() { return randomBytes(48).toString('base64url'); }
export function hashToken(token: string) { return createHash('sha256').update(token).digest('hex'); }
export function refreshExpiry() { return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); }
export function verifyAccessToken(token: string) { return jwt.verify(token, env.JWT_ACCESS_SECRET) as jwt.JwtPayload & { sub: string; role: UserRole }; }
export const ACCESS_COOKIE = 'hireai_access';
export const REFRESH_COOKIE = 'hireai_refresh';
export const cookieOptions = () => ({ httpOnly: true, secure: env.COOKIE_SECURE === 'true', sameSite: env.COOKIE_SAME_SITE, path: '/' });
