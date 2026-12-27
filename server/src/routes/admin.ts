import { Router } from 'express';
import { z } from 'zod';
import { JobStatus, UserRole, UserStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize } from '../middleware/auth.js';

export const adminRouter = Router();
adminRouter.use(authenticate, authorize(UserRole.ADMIN));

async function audit(actorId: string, action: string, entityType: string, entityId: string, metadata?: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { actorId, action, entityType, entityId, metadata: metadata as any } });
}

adminRouter.get('/overview', async (_req, res, next) => {
  try {
    const [users, candidates, recruiters, suspendedUsers, companies, pendingCompanies, jobs, publishedJobs, applications, interviews, recentUsers, recentAudit] = await Promise.all([
      prisma.user.count(), prisma.user.count({ where: { role: UserRole.CANDIDATE } }), prisma.user.count({ where: { role: UserRole.RECRUITER } }), prisma.user.count({ where: { status: UserStatus.SUSPENDED } }),
      prisma.company.count(), prisma.company.count({ where: { verified: false } }), prisma.job.count(), prisma.job.count({ where: { status: JobStatus.PUBLISHED } }), prisma.application.count(), prisma.interview.count(),
      prisma.user.findMany({ take: 6, orderBy: { createdAt: 'desc' }, select: { id: true, email: true, role: true, status: true, createdAt: true } }),
      prisma.auditLog.findMany({ take: 8, orderBy: { createdAt: 'desc' }, include: { actor: { select: { email: true } } } })
    ]);
    res.json({ success: true, data: { stats: { users, candidates, recruiters, suspendedUsers, companies, pendingCompanies, jobs, publishedJobs, applications, interviews }, recentUsers, recentAudit } });
  } catch (error) { next(error); }
});

adminRouter.get('/users', async (req, res, next) => {
  try {
    const parsed = z.object({ search: z.string().max(100).optional(), role: z.nativeEnum(UserRole).optional(), status: z.nativeEnum(UserStatus).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) }).safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Invalid user filters' }); return; }
    const { search, role, status, page, limit } = parsed.data;
    const where: any = { ...(role ? { role } : {}), ...(status ? { status } : {}), ...(search ? { OR: [{ email: { contains: search, mode: 'insensitive' } }, { candidateProfile: { fullName: { contains: search, mode: 'insensitive' } } }, { recruiterProfile: { fullName: { contains: search, mode: 'insensitive' } } }] } : {}) };
    const [items, total] = await Promise.all([prisma.user.findMany({ where, skip: (page - 1) * limit, take: limit, orderBy: { createdAt: 'desc' }, select: { id: true, email: true, role: true, status: true, createdAt: true, candidateProfile: { select: { fullName: true } }, recruiterProfile: { select: { fullName: true, company: { select: { name: true } } } } } }), prisma.user.count({ where })]);
    res.json({ success: true, data: { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
  } catch (error) { next(error); }
});

adminRouter.patch('/users/:id/status', async (req, res, next) => {
  try {
    const parsed = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Status must be ACTIVE or SUSPENDED' }); return; }
    if (req.params.id === req.auth!.userId) { res.status(400).json({ success: false, error: 'You cannot change your own account status' }); return; }
    const target = await prisma.user.findUnique({ where: { id: req.params.id }, select: { id: true, role: true, status: true } });
    if (!target) { res.status(404).json({ success: false, error: 'User not found' }); return; }
    if (target.role === UserRole.ADMIN) { res.status(403).json({ success: false, error: 'Admin accounts cannot be suspended here' }); return; }
    const user = await prisma.user.update({ where: { id: target.id }, data: { status: parsed.data.status } , select: { id: true, email: true, role: true, status: true } });
    await audit(req.auth!.userId, 'USER_STATUS_CHANGED', 'User', user.id, { from: target.status, to: user.status });
    res.json({ success: true, data: { user } });
  } catch (error) { next(error); }
});

adminRouter.get('/companies', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : '';
    const verified = req.query.verified === 'true' ? true : req.query.verified === 'false' ? false : undefined;
    const companies = await prisma.company.findMany({ where: { ...(verified === undefined ? {} : { verified }), ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}) }, orderBy: [{ verified: 'asc' }, { createdAt: 'desc' }], take: 100, include: { _count: { select: { recruiters: true, jobs: true } } } });
    res.json({ success: true, data: { companies } });
  } catch (error) { next(error); }
});

adminRouter.patch('/companies/:id/verification', async (req, res, next) => {
  try {
    const parsed = z.object({ verified: z.boolean() }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'A verified boolean is required' }); return; }
    const before = await prisma.company.findUnique({ where: { id: req.params.id }, select: { id: true, verified: true } });
    if (!before) { res.status(404).json({ success: false, error: 'Company not found' }); return; }
    const company = await prisma.company.update({ where: { id: before.id }, data: { verified: parsed.data.verified } });
    await audit(req.auth!.userId, 'COMPANY_VERIFICATION_CHANGED', 'Company', company.id, { from: before.verified, to: company.verified });
    res.json({ success: true, data: { company } });
  } catch (error) { next(error); }
});

adminRouter.get('/jobs', async (req, res, next) => {
  try {
    const parsed = z.object({ search: z.string().max(100).optional(), status: z.nativeEnum(JobStatus).optional() }).safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Invalid job filters' }); return; }
    const { search, status } = parsed.data;
    const jobs = await prisma.job.findMany({ where: { ...(status ? { status } : {}), ...(search ? { OR: [{ title: { contains: search, mode: 'insensitive' } }, { company: { name: { contains: search, mode: 'insensitive' } } }] } : {}) }, orderBy: { createdAt: 'desc' }, take: 100, include: { company: { select: { name: true, verified: true } }, recruiter: { select: { email: true } }, _count: { select: { applications: true } } } });
    res.json({ success: true, data: { jobs } });
  } catch (error) { next(error); }
});

adminRouter.patch('/jobs/:id/moderation', async (req, res, next) => {
  try {
    const parsed = z.object({ status: z.enum(['PUBLISHED', 'CLOSED']), reason: z.string().trim().min(3).max(500) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Choose PUBLISHED or CLOSED and provide a moderation reason' }); return; }
    const before = await prisma.job.findUnique({ where: { id: req.params.id }, select: { id: true, status: true, recruiterId: true, title: true } });
    if (!before) { res.status(404).json({ success: false, error: 'Job not found' }); return; }
    const job = await prisma.job.update({ where: { id: before.id }, data: { status: parsed.data.status } });
    await audit(req.auth!.userId, 'JOB_MODERATED', 'Job', job.id, { from: before.status, to: job.status, reason: parsed.data.reason });
    await prisma.notification.create({ data: { userId: before.recruiterId, title: 'Job moderation update', message: `Your job “${before.title}” was ${job.status.toLowerCase()} by an administrator. Reason: ${parsed.data.reason}`, link: '/recruiter' } });
    res.json({ success: true, data: { job } });
  } catch (error) { next(error); }
});

adminRouter.get('/audit-logs', async (req, res, next) => {
  try {
    const parsed = z.object({ entityType: z.string().max(50).optional(), action: z.string().max(80).optional(), page: z.coerce.number().int().min(1).default(1) }).safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Invalid audit filters' }); return; }
    const { entityType, action, page } = parsed.data;
    const where = { ...(entityType ? { entityType } : {}), ...(action ? { action: { contains: action, mode: 'insensitive' as const } } : {}) };
    const [items, total] = await Promise.all([prisma.auditLog.findMany({ where, skip: (page - 1) * 25, take: 25, orderBy: { createdAt: 'desc' }, include: { actor: { select: { email: true } } } }), prisma.auditLog.count({ where })]);
    res.json({ success: true, data: { items, pagination: { page, pages: Math.ceil(total / 25), total } } });
  } catch (error) { next(error); }
});
