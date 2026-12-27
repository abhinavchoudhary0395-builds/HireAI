import { Router } from 'express';
import { z } from 'zod';
import path from 'node:path';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { authenticate, authorize } from '../middleware/auth.js';

export const recruiterRouter = Router();
recruiterRouter.use(authenticate, authorize('RECRUITER'));

const jobSchema = z.object({
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().min(30).max(12000),
  responsibilities: z.array(z.string().trim().min(2).max(500)).max(30).default([]),
  qualifications: z.array(z.string().trim().min(2).max(500)).max(30).default([]),
  requiredExperienceMin: z.number().int().min(0).max(50).default(0),
  requiredExperienceMax: z.number().int().min(0).max(60).nullable().optional(),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP']),
  workplaceType: z.enum(['ONSITE', 'HYBRID', 'REMOTE']),
  location: z.string().trim().max(120).nullable().optional(),
  salaryMin: z.number().int().min(0).nullable().optional(),
  salaryMax: z.number().int().min(0).nullable().optional(),
  openings: z.number().int().min(1).max(1000).default(1),
  deadline: z.string().datetime().nullable().optional(),
  skills: z.array(z.object({ name: z.string().trim().min(1).max(60), required: z.boolean().default(true) })).max(40).default([]),
});

const companySchema = z.object({
  name: z.string().trim().min(2).max(160),
  website: z.string().url().max(300).optional().or(z.literal('')),
  description: z.string().trim().max(3000).optional(),
  logoUrl: z.string().url().max(500).optional().or(z.literal('')),
});

const allowedRecruiterStatuses = ['UNDER_REVIEW', 'SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'REJECTED'] as const;
const statusSchema = z.object({ status: z.enum(allowedRecruiterStatuses), reason: z.string().trim().max(1000).optional() });

async function getRecruiter(reqUserId: string) {
  return prisma.recruiterProfile.findUnique({ where: { userId: reqUserId }, include: { company: true } });
}

recruiterRouter.get('/dashboard', async (req, res, next) => {
  try {
    const profile = await getRecruiter(req.auth!.userId);
    if (!profile?.companyId) { res.status(404).json({ success: false, error: 'Recruiter company profile not found' }); return; }
    const jobWhere = { recruiterId: req.auth!.userId };
    const applicationWhere = { job: { recruiterId: req.auth!.userId } };
    const [activeJobs, totalJobs, totalApplications, newApplicants, shortlisted, rejected, interviews, recentApplications, jobs] = await Promise.all([
      prisma.job.count({ where: { ...jobWhere, status: 'PUBLISHED' } }),
      prisma.job.count({ where: jobWhere }),
      prisma.application.count({ where: applicationWhere }),
      prisma.application.count({ where: { ...applicationWhere, status: 'APPLIED' } }),
      prisma.application.count({ where: { ...applicationWhere, status: 'SHORTLISTED' } }),
      prisma.application.count({ where: { ...applicationWhere, status: 'REJECTED' } }),
      prisma.application.count({ where: { ...applicationWhere, status: 'INTERVIEW_SCHEDULED' } }),
      prisma.application.findMany({ where: applicationWhere, take: 6, orderBy: { createdAt: 'desc' }, include: { job: { select: { id: true, title: true } }, candidate: { select: { id: true, fullName: true, location: true, skills: { select: { name: true } }, user: { select: { email: true } } } } } }),
      prisma.job.findMany({ where: jobWhere, orderBy: { createdAt: 'desc' }, take: 6, include: { _count: { select: { applications: true } } } }),
    ]);
    const hiringConversion = totalApplications ? Math.round((await prisma.application.count({ where: { ...applicationWhere, status: 'SELECTED' } }) / totalApplications) * 100) : 0;
    res.json({ success: true, data: { stats: { activeJobs, totalJobs, totalApplications, newApplicants, shortlisted, rejected, interviews, hiringConversion }, recentApplications, jobs } });
  } catch (error) { next(error); }
});

recruiterRouter.get('/company', async (req, res, next) => {
  try {
    const profile = await getRecruiter(req.auth!.userId);
    if (!profile?.company) { res.status(404).json({ success: false, error: 'Company profile not found' }); return; }
    res.json({ success: true, data: { company: profile.company } });
  } catch (error) { next(error); }
});

recruiterRouter.put('/company', async (req, res, next) => {
  try {
    const parsed = companySchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Invalid company details', details: parsed.error.flatten().fieldErrors }); return; }
    const profile = await getRecruiter(req.auth!.userId);
    if (!profile?.companyId) { res.status(404).json({ success: false, error: 'Recruiter company profile not found' }); return; }
    const company = await prisma.company.update({ where: { id: profile.companyId }, data: { name: parsed.data.name, website: parsed.data.website || null, description: parsed.data.description || null, logoUrl: parsed.data.logoUrl || null } });
    res.json({ success: true, data: { company } });
  } catch (error) { next(error); }
});

recruiterRouter.get('/jobs', async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const validStatuses = ['DRAFT', 'PUBLISHED', 'CLOSED', 'EXPIRED'];
    if (status && !validStatuses.includes(status)) { res.status(400).json({ success: false, error: 'Invalid job status' }); return; }
    const jobs = await prisma.job.findMany({ where: { recruiterId: req.auth!.userId, ...(status ? { status: status as any } : {}) }, orderBy: { createdAt: 'desc' }, include: { company: { select: { id: true, name: true } }, skills: true, _count: { select: { applications: true } } } });
    res.json({ success: true, data: { jobs } });
  } catch (error) { next(error); }
});

recruiterRouter.post('/jobs', async (req, res, next) => {
  try {
    const parsed = jobSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Invalid job details', details: parsed.error.flatten().fieldErrors }); return; }
    const profile = await getRecruiter(req.auth!.userId);
    if (!profile?.companyId) { res.status(400).json({ success: false, error: 'Complete your company profile before creating a job' }); return; }
    const d = parsed.data;
    if (d.salaryMin != null && d.salaryMax != null && d.salaryMax < d.salaryMin) { res.status(400).json({ success: false, error: 'Maximum salary must be greater than or equal to minimum salary' }); return; }
    if (d.requiredExperienceMax != null && d.requiredExperienceMax < d.requiredExperienceMin) { res.status(400).json({ success: false, error: 'Maximum experience must be greater than or equal to minimum experience' }); return; }
    const job = await prisma.job.create({ data: { recruiterId: req.auth!.userId, companyId: profile.companyId, title: d.title, description: d.description, responsibilities: d.responsibilities, qualifications: d.qualifications, requiredExperienceMin: d.requiredExperienceMin, requiredExperienceMax: d.requiredExperienceMax ?? null, employmentType: d.employmentType, workplaceType: d.workplaceType, location: d.location || null, salaryMin: d.salaryMin ?? null, salaryMax: d.salaryMax ?? null, openings: d.openings, deadline: d.deadline ? new Date(d.deadline) : null, skills: { create: d.skills.map(s => ({ name: s.name, required: s.required })) } }, include: { company: true, skills: true } });
    await prisma.auditLog.create({ data: { actorId: req.auth!.userId, action: 'JOB_CREATED', entityType: 'Job', entityId: job.id } });
    res.status(201).json({ success: true, data: { job } });
  } catch (error) { next(error); }
});

recruiterRouter.put('/jobs/:id', async (req, res, next) => {
  try {
    const parsed = jobSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Invalid job details', details: parsed.error.flatten().fieldErrors }); return; }
    const existing = await prisma.job.findFirst({ where: { id: req.params.id, recruiterId: req.auth!.userId } });
    if (!existing) { res.status(404).json({ success: false, error: 'Job not found' }); return; }
    if (existing.status === 'CLOSED' || existing.status === 'EXPIRED') { res.status(409).json({ success: false, error: 'Closed or expired jobs cannot be edited' }); return; }
    const d = parsed.data;
    if (d.salaryMin != null && d.salaryMax != null && d.salaryMax < d.salaryMin) { res.status(400).json({ success: false, error: 'Maximum salary must be greater than or equal to minimum salary' }); return; }
    if (d.requiredExperienceMax != null && d.requiredExperienceMax < d.requiredExperienceMin) { res.status(400).json({ success: false, error: 'Maximum experience must be greater than or equal to minimum experience' }); return; }
    const job = await prisma.$transaction(async tx => {
      await tx.jobSkill.deleteMany({ where: { jobId: existing.id } });
      return tx.job.update({ where: { id: existing.id }, data: { title: d.title, description: d.description, responsibilities: d.responsibilities, qualifications: d.qualifications, requiredExperienceMin: d.requiredExperienceMin, requiredExperienceMax: d.requiredExperienceMax ?? null, employmentType: d.employmentType, workplaceType: d.workplaceType, location: d.location || null, salaryMin: d.salaryMin ?? null, salaryMax: d.salaryMax ?? null, openings: d.openings, deadline: d.deadline ? new Date(d.deadline) : null, skills: { create: d.skills.map(s => ({ name: s.name, required: s.required })) } }, include: { company: true, skills: true } });
    });
    await prisma.auditLog.create({ data: { actorId: req.auth!.userId, action: 'JOB_UPDATED', entityType: 'Job', entityId: job.id } });
    res.json({ success: true, data: { job } });
  } catch (error) { next(error); }
});

recruiterRouter.patch('/jobs/:id/status', async (req, res, next) => {
  try {
    const parsed = z.object({ status: z.enum(['DRAFT', 'PUBLISHED', 'CLOSED']) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Invalid job status' }); return; }
    const job = await prisma.job.findFirst({ where: { id: req.params.id, recruiterId: req.auth!.userId } });
    if (!job) { res.status(404).json({ success: false, error: 'Job not found' }); return; }
    if (job.status === 'EXPIRED') { res.status(409).json({ success: false, error: 'Expired jobs cannot be reopened' }); return; }
    if (parsed.data.status === 'PUBLISHED' && job.deadline && job.deadline < new Date()) { res.status(400).json({ success: false, error: 'The application deadline has passed' }); return; }
    const updated = await prisma.job.update({ where: { id: job.id }, data: { status: parsed.data.status } });
    await prisma.auditLog.create({ data: { actorId: req.auth!.userId, action: `JOB_${parsed.data.status}`, entityType: 'Job', entityId: job.id } });
    res.json({ success: true, data: { job: updated } });
  } catch (error) { next(error); }
});

recruiterRouter.delete('/jobs/:id', async (req, res, next) => {
  try {
    const job = await prisma.job.findFirst({ where: { id: req.params.id, recruiterId: req.auth!.userId }, include: { _count: { select: { applications: true } } } });
    if (!job) { res.status(404).json({ success: false, error: 'Job not found' }); return; }
    if (job._count.applications > 0 || job.status !== 'DRAFT') { res.status(409).json({ success: false, error: 'Only draft jobs without applications can be deleted. Close published jobs instead.' }); return; }
    await prisma.job.delete({ where: { id: job.id } });
    await prisma.auditLog.create({ data: { actorId: req.auth!.userId, action: 'JOB_DELETED', entityType: 'Job', entityId: job.id } });
    res.json({ success: true, message: 'Draft job deleted' });
  } catch (error) { next(error); }
});

recruiterRouter.get('/applications', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 15));
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const validStatuses = ['APPLIED', 'UNDER_REVIEW', 'SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'REJECTED', 'WITHDRAWN'];
    if (status && !validStatuses.includes(status)) { res.status(400).json({ success: false, error: 'Invalid application status' }); return; }
    const where: any = { job: { recruiterId: req.auth!.userId } };
    if (status) where.status = status;
    if (search) where.OR = [{ candidate: { fullName: { contains: search, mode: 'insensitive' } } }, { candidate: { user: { email: { contains: search, mode: 'insensitive' } } } }, { job: { title: { contains: search, mode: 'insensitive' } } }];
    const [applications, total] = await Promise.all([
      prisma.application.findMany({ where, skip: (page - 1) * limit, take: limit, orderBy: { createdAt: 'desc' }, include: { job: { select: { id: true, title: true } }, candidate: { include: { user: { select: { email: true } }, skills: true, education: true, experience: true, projects: true, resumes: { where: { isCurrent: true }, select: { id: true, originalName: true, mimeType: true, sizeBytes: true, createdAt: true } } } }, resume: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true } }, statusHistory: { orderBy: { createdAt: 'asc' } } } }),
      prisma.application.count({ where }),
    ]);
    res.json({ success: true, data: { applications, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
  } catch (error) { next(error); }
});

recruiterRouter.get('/applications/export', async (req, res, next) => {
  try {
    const applications = await prisma.application.findMany({ where: { job: { recruiterId: req.auth!.userId } }, orderBy: { createdAt: 'desc' }, include: { job: { select: { title: true } }, candidate: { select: { fullName: true, location: true, user: { select: { email: true } }, skills: { select: { name: true } } } } } });
    const quote = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const rows = [['Candidate', 'Email', 'Location', 'Job', 'Skills', 'Status', 'Applied At'], ...applications.map(a => [a.candidate.fullName, a.candidate.user.email, a.candidate.location || '', a.job.title, a.candidate.skills.map(s => s.name).join('; '), a.status, a.createdAt.toISOString()])];
    const csv = rows.map(row => row.map(quote).join(',')).join('\r\n');
    res.type('text/csv').attachment('hireai-applicants.csv').send(csv);
  } catch (error) { next(error); }
});

recruiterRouter.get('/applications/:id', async (req, res, next) => {
  try {
    const application = await prisma.application.findFirst({ where: { id: req.params.id, job: { recruiterId: req.auth!.userId } }, include: { job: { include: { company: true, skills: true } }, candidate: { include: { user: { select: { email: true } }, skills: true, education: true, experience: true, projects: true, resumes: { where: { isCurrent: true }, select: { id: true, originalName: true, mimeType: true, sizeBytes: true, createdAt: true } } } }, resume: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true } }, statusHistory: { orderBy: { createdAt: 'asc' }, include: { changedBy: { select: { email: true, role: true } } } } } });
    if (!application) { res.status(404).json({ success: false, error: 'Application not found' }); return; }
    res.json({ success: true, data: { application } });
  } catch (error) { next(error); }
});

recruiterRouter.get('/applications/:id/resume', async (req, res, next) => {
  try {
    const application = await prisma.application.findFirst({ where: { id: req.params.id, job: { recruiterId: req.auth!.userId } }, select: { resume: true } });
    if (!application?.resume) { res.status(404).json({ success: false, error: 'No resume is attached to this application' }); return; }
    const filePath = path.join(path.resolve(env.RESUME_STORAGE_DIR), path.basename(application.resume.storageKey));
    res.download(filePath, application.resume.originalName, error => { if (error && !res.headersSent) next(error); });
  } catch (error) { next(error); }
});

recruiterRouter.patch('/applications/:id/status', async (req, res, next) => {
  try {
    const parsed = statusSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ success: false, error: 'Invalid application status', details: parsed.error.flatten().fieldErrors }); return; }
    const existing = await prisma.application.findFirst({ where: { id: req.params.id, job: { recruiterId: req.auth!.userId } }, include: { job: { select: { title: true } }, candidate: { select: { userId: true } } } });
    if (!existing) { res.status(404).json({ success: false, error: 'Application not found' }); return; }
    if (['REJECTED', 'SELECTED', 'WITHDRAWN'].includes(existing.status)) { res.status(409).json({ success: false, error: 'This application is already in a final state' }); return; }
    if (existing.status === 'APPLIED' && parsed.data.status === 'SHORTLISTED') { res.status(400).json({ success: false, error: 'Move an application to Under Review before shortlisting' }); return; }
    const updated = await prisma.$transaction(async tx => {
      const application = await tx.application.update({ where: { id: existing.id }, data: { status: parsed.data.status } });
      await tx.applicationStatusHistory.create({ data: { applicationId: existing.id, changedById: req.auth!.userId, fromStatus: existing.status, toStatus: parsed.data.status, reason: parsed.data.reason || null } });
      await tx.notification.create({ data: { userId: existing.candidate.userId, title: 'Application status updated', message: `Your application for ${existing.job.title} is now ${parsed.data.status.replaceAll('_', ' ').toLowerCase()}.`, link: '/candidate/applications' } });
      await tx.auditLog.create({ data: { actorId: req.auth!.userId, action: 'APPLICATION_STATUS_CHANGED', entityType: 'Application', entityId: existing.id, metadata: { from: existing.status, to: parsed.data.status, ...(parsed.data.reason ? { reason: parsed.data.reason } : {}) } } });
      return application;
    });
    res.json({ success: true, data: { application: updated } });
  } catch (error) { next(error); }
});
