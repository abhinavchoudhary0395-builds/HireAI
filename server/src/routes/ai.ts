import { Router } from 'express';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { authenticate, authorize } from '../middleware/auth.js';

export const aiRouter = Router();
const storageRoot = path.resolve(env.RESUME_STORAGE_DIR);
const aiKey = env.AI_SERVICE_API_KEY;

async function analyzeStoredResume(resume: { storageKey: string; originalName: string }) {
  const bytes = await readFile(path.join(storageRoot, path.basename(resume.storageKey)));
  const form = new FormData();
  form.append('file', new Blob([bytes]), resume.originalName);
  const response = await fetch(`${env.AI_SERVICE_URL}/internal/analyze`, { method: 'POST', headers: { 'x-api-key': aiKey }, body: form, signal: AbortSignal.timeout(90_000) });
  const payload = await response.json().catch(() => ({})) as any;
  if (!response.ok || !payload.success) throw new Error(`AI_SERVICE: ${payload.detail || 'Resume analysis failed'}`);
  return payload.data as { text: string; analysis: any; suggestions: string[] };
}

function jobForAI(job: any) {
  return { title: job.title, description: [job.description, ...(job.responsibilities || []), ...(job.qualifications || [])].join('\n'), requiredSkills: (job.skills || []).filter((s: any) => s.required).map((s: any) => s.name), optionalSkills: (job.skills || []).filter((s: any) => !s.required).map((s: any) => s.name) };
}

async function matchText(resumeText: string, job: any) {
  const response = await fetch(`${env.AI_SERVICE_URL}/internal/match`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': aiKey }, body: JSON.stringify({ resumeText, job: jobForAI(job) }), signal: AbortSignal.timeout(90_000) });
  const payload = await response.json().catch(() => ({})) as any;
  if (!response.ok || !payload.success) throw new Error(`AI_SERVICE: ${payload.detail || 'Matching failed'}`);
  return payload.data as any;
}

aiRouter.use(authenticate);

// Candidate-only resume analysis. Only the owner can request or read their resume analysis.
aiRouter.post('/resumes/:resumeId/analyze', authorize('CANDIDATE'), async (req, res, next) => {
  try {
    const profile = await prisma.candidateProfile.findUnique({ where: { userId: req.auth!.userId }, select: { id: true } });
    const resume = await prisma.resume.findFirst({ where: { id: req.params.resumeId, candidateId: profile?.id } });
    if (!resume) { res.status(404).json({ success: false, error: 'Resume not found' }); return; }
    const result = await analyzeStoredResume(resume);
    const hash = createHash('sha256').update(result.text).digest('hex');
    const storedData = { ...result.analysis, suggestions: result.suggestions };
    const analysis = await prisma.resumeAnalysis.upsert({ where: { resumeId: resume.id }, create: { resumeId: resume.id, extractedData: storedData, extractedTextHash: hash, parserVersion: 'hireai-resume-parser-0.5' }, update: { extractedData: storedData, extractedTextHash: hash, parserVersion: 'hireai-resume-parser-0.5', reviewedAt: null } });
    res.json({ success: true, data: { analysis, suggestions: result.suggestions } });
  } catch (error: any) { if (error.name === 'AbortError' || error.name === 'TimeoutError') { res.status(504).json({ success: false, error: 'AI service timed out. Try again.' }); return; } if (error.code === 'ENOENT') { res.status(404).json({ success: false, error: 'Stored resume file is missing' }); return; } if (error.cause || error.message?.includes('fetch failed')) { res.status(503).json({ success: false, error: 'AI service is unavailable. Start the Python AI service and try again.' }); return; } if (error.message?.startsWith('AI_SERVICE:')) { res.status(422).json({ success: false, error: error.message.replace('AI_SERVICE: ', '') }); return; } next(error); }
});

aiRouter.get('/resumes/:resumeId/analysis', authorize('CANDIDATE'), async (req, res, next) => {
  try {
    const profile = await prisma.candidateProfile.findUnique({ where: { userId: req.auth!.userId }, select: { id: true } });
    const resume = await prisma.resume.findFirst({ where: { id: req.params.resumeId, candidateId: profile?.id }, include: { analysis: true } });
    if (!resume) { res.status(404).json({ success: false, error: 'Resume not found' }); return; }
    if (!resume.analysis) { res.status(404).json({ success: false, error: 'Resume has not been analysed yet' }); return; }
    const data: any = resume.analysis.extractedData;
    res.json({ success: true, data: { analysis: resume.analysis, suggestions: data.suggestions || [] } });
  } catch (error) { next(error); }
});

aiRouter.post('/jobs/:jobId/match', authorize('CANDIDATE'), async (req, res, next) => {
  try {
    const profile = await prisma.candidateProfile.findUnique({ where: { userId: req.auth!.userId }, select: { id: true } });
    if (!profile) { res.status(404).json({ success: false, error: 'Candidate profile not found' }); return; }
    const job = await prisma.job.findFirst({ where: { id: req.params.jobId, status: 'PUBLISHED', OR: [{ deadline: null }, { deadline: { gte: new Date() } }] }, include: { skills: true } });
    if (!job) { res.status(404).json({ success: false, error: 'Published job not found' }); return; }
    const resume = await prisma.resume.findFirst({ where: { candidateId: profile.id, isCurrent: true } });
    if (!resume) { res.status(400).json({ success: false, error: 'Upload a current resume before matching' }); return; }
    const extracted = await analyzeStoredResume(resume);
    const result = await matchText(extracted.text, job);
    const saved = await prisma.jobMatch.upsert({ where: { candidateId_jobId: { candidateId: profile.id, jobId: job.id } }, create: { candidateId: profile.id, jobId: job.id, score: result.score, breakdown: result.breakdown, evidence: result.evidence, modelVersion: result.modelVersion }, update: { score: result.score, breakdown: result.breakdown, evidence: result.evidence, modelVersion: result.modelVersion } });
    res.json({ success: true, data: { match: saved, explanation: result.explanation, limitations: result.limitations } });
  } catch (error: any) { if (error.name === 'AbortError' || error.name === 'TimeoutError') { res.status(504).json({ success: false, error: 'AI service timed out. Try again.' }); return; } if (error.code === 'ENOENT') { res.status(404).json({ success: false, error: 'Stored resume file is missing' }); return; } if (error.message?.startsWith('AI_SERVICE:')) { res.status(422).json({ success: false, error: error.message.replace('AI_SERVICE: ', '') }); return; } if (error.message?.includes('fetch failed')) { res.status(503).json({ success: false, error: 'AI service is unavailable. Start the Python AI service and try again.' }); return; } next(error); }
});

aiRouter.get('/recommendations', authorize('CANDIDATE'), async (req, res, next) => {
  try {
    const profile = await prisma.candidateProfile.findUnique({ where: { userId: req.auth!.userId }, select: { id: true } });
    if (!profile) { res.status(404).json({ success: false, error: 'Candidate profile not found' }); return; }
    const matches = await prisma.jobMatch.findMany({ where: { candidateId: profile.id, job: { status: 'PUBLISHED' } }, include: { job: { include: { company: { select: { name: true, logoUrl: true } }, skills: true } } }, orderBy: { score: 'desc' }, take: 20 });
    res.json({ success: true, data: { recommendations: matches } });
  } catch (error) { next(error); }
});

// Recruiter ranking is scoped to jobs owned by the signed-in recruiter.
aiRouter.get('/jobs/:jobId/rank-applicants', authorize('RECRUITER'), async (req, res, next) => {
  try {
    const job = await prisma.job.findFirst({ where: { id: req.params.jobId, recruiterId: req.auth!.userId }, include: { skills: true } });
    if (!job) { res.status(404).json({ success: false, error: 'Job not found' }); return; }
    const applications = await prisma.application.findMany({ where: { jobId: job.id, resumeId: { not: null } }, include: { candidate: { select: { id: true, fullName: true, location: true, user: { select: { email: true } } } } }, take: 100, orderBy: { createdAt: 'desc' } });
    const resumeIds = applications.map(a => a.resumeId!).filter(Boolean);
    const resumes = await prisma.resume.findMany({ where: { id: { in: resumeIds } } });
    const resumeById = new Map(resumes.map(r => [r.id, r]));
    const ranked = await Promise.all(applications.map(async (application) => {
      try {
        const resume = resumeById.get(application.resumeId!);
        if (!resume) throw new Error('Resume record unavailable');
        const extracted = await analyzeStoredResume(resume);
        const result = await matchText(extracted.text, job);
        await prisma.jobMatch.upsert({ where: { candidateId_jobId: { candidateId: application.candidateId, jobId: job.id } }, create: { candidateId: application.candidateId, jobId: job.id, score: result.score, breakdown: result.breakdown, evidence: result.evidence, modelVersion: result.modelVersion }, update: { score: result.score, breakdown: result.breakdown, evidence: result.evidence, modelVersion: result.modelVersion } });
        return { applicationId: application.id, candidate: application.candidate, status: application.status, score: result.score, breakdown: result.breakdown, evidence: result.evidence, explanation: result.explanation };
      } catch { return { applicationId: application.id, candidate: application.candidate, status: application.status, score: null, error: 'Resume could not be analysed' }; }
    }));
    ranked.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    res.json({ success: true, data: { ranked, note: 'Scores are assistive signals only. Review each candidate and resume; no automated decisions are made.' } });
  } catch (error) { next(error); }
});
