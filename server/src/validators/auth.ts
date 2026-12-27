import { z } from 'zod';
export const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(100), email: z.string().trim().email().max(254),
  password: z.string().min(10).max(72).regex(/[a-z]/, 'Include a lowercase letter').regex(/[A-Z]/, 'Include an uppercase letter').regex(/[0-9]/, 'Include a number'),
  role: z.enum(['CANDIDATE', 'RECRUITER']), companyName: z.string().trim().min(2).max(120).optional()
}).superRefine((v, ctx) => { if (v.role === 'RECRUITER' && !v.companyName) ctx.addIssue({ code: 'custom', path: ['companyName'], message: 'Company name is required for recruiter accounts' }); });
export const loginSchema = z.object({ email: z.string().trim().email(), password: z.string().min(1).max(72) });
