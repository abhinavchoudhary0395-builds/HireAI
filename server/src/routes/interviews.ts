import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize } from '../middleware/auth.js';

export const interviewsRouter = Router();
const scheduleSchema = z.object({
  scheduledAt: z.string().datetime(), durationMinutes: z.number().int().min(15).max(240).default(60),
  type: z.enum(['ONLINE','IN_PERSON','TECHNICAL','HR','MANAGERIAL']),
  meetingUrl: z.string().url().max(500).optional().or(z.literal('')),
  instructions: z.string().trim().max(3000).optional(),
});
const feedbackSchema = z.object({ rating: z.number().int().min(1).max(5).nullable().optional(), notes: z.string().trim().max(5000).optional(), recommendation: z.enum(['STRONG_YES','YES','MAYBE','NO','STRONG_NO']).optional() });

interviewsRouter.get('/me', authenticate, authorize('CANDIDATE'), async (req,res,next) => {
  try {
    const profile = await prisma.candidateProfile.findUnique({ where:{userId:req.auth!.userId}, select:{id:true} });
    if (!profile) { res.status(404).json({success:false,error:'Candidate profile not found'}); return; }
    const interviews = await prisma.interview.findMany({ where:{ application:{candidateId:profile.id} }, orderBy:{scheduledAt:'asc'}, include:{ application:{select:{id:true,status:true,job:{select:{id:true,title:true,company:{select:{name:true}}}}}} } });
    res.json({success:true,data:{interviews}});
  } catch(e){next(e)}
});

interviewsRouter.use(authenticate, authorize('RECRUITER'));
interviewsRouter.get('/', async(req,res,next)=>{
  try {
    const interviews = await prisma.interview.findMany({where:{application:{job:{recruiterId:req.auth!.userId}}},orderBy:{scheduledAt:'asc'},include:{application:{include:{job:{select:{id:true,title:true}},candidate:{select:{fullName:true,user:{select:{email:true}}}}}},feedback:true}});
    res.json({success:true,data:{interviews}});
  }catch(e){next(e)}
});

interviewsRouter.post('/applications/:applicationId', async(req,res,next)=>{
  try {
    const parsed=scheduleSchema.safeParse(req.body);
    if(!parsed.success){res.status(400).json({success:false,error:'Invalid interview details',details:parsed.error.flatten().fieldErrors});return;}
    const application=await prisma.application.findFirst({where:{id:req.params.applicationId,job:{recruiterId:req.auth!.userId}},include:{candidate:{select:{userId:true,fullName:true}},job:{select:{title:true}}}});
    if(!application){res.status(404).json({success:false,error:'Application not found'});return;}
    if(['SELECTED','REJECTED','WITHDRAWN'].includes(application.status)){res.status(409).json({success:false,error:'This application is closed and cannot be interviewed'});return;}
    const when=new Date(parsed.data.scheduledAt);
    if(when.getTime() < Date.now()-60_000){res.status(400).json({success:false,error:'Interview must be scheduled in the future'});return;}
    const interview=await prisma.$transaction(async tx=>{
      const created=await tx.interview.create({data:{applicationId:application.id,scheduledAt:when,durationMinutes:parsed.data.durationMinutes,type:parsed.data.type,meetingUrl:parsed.data.meetingUrl||null,instructions:parsed.data.instructions||null},include:{application:{include:{job:{select:{title:true}},candidate:{select:{fullName:true}}}}}});
      if(application.status!=='INTERVIEW_SCHEDULED'){
        await tx.application.update({where:{id:application.id},data:{status:'INTERVIEW_SCHEDULED'}});
        await tx.applicationStatusHistory.create({data:{applicationId:application.id,changedById:req.auth!.userId,fromStatus:application.status,toStatus:'INTERVIEW_SCHEDULED',reason:'Interview scheduled'}});
      }
      await tx.notification.create({data:{userId:application.candidate.userId,title:'Interview scheduled',message:`An interview for ${application.job.title} has been scheduled.`,link:'/candidate/applications'}});
      return created;
    });
    res.status(201).json({success:true,data:{interview}});
  }catch(e){next(e)}
});

interviewsRouter.patch('/:id',async(req,res,next)=>{
  try{
    const parsed=z.object({scheduledAt:z.string().datetime().optional(),durationMinutes:z.number().int().min(15).max(240).optional(),type:z.enum(['ONLINE','IN_PERSON','TECHNICAL','HR','MANAGERIAL']).optional(),meetingUrl:z.string().url().max(500).nullable().optional(),instructions:z.string().trim().max(3000).nullable().optional(),status:z.enum(['COMPLETED','CANCELLED']).optional()}).safeParse(req.body);
    if(!parsed.success){res.status(400).json({success:false,error:'Invalid interview update',details:parsed.error.flatten().fieldErrors});return;}
    const existing=await prisma.interview.findFirst({where:{id:req.params.id,application:{job:{recruiterId:req.auth!.userId}}},include:{application:{include:{candidate:{select:{userId:true}},job:{select:{title:true}}}}}});
    if(!existing){res.status(404).json({success:false,error:'Interview not found'});return;}
    if(existing.status!=='SCHEDULED'){res.status(409).json({success:false,error:'Only scheduled interviews can be changed'});return;}
    if(parsed.data.scheduledAt && new Date(parsed.data.scheduledAt).getTime()<Date.now()-60_000){res.status(400).json({success:false,error:'Interview must be scheduled in the future'});return;}
    const interview=await prisma.$transaction(async tx=>{
      const updated=await tx.interview.update({where:{id:existing.id},data:{...parsed.data,scheduledAt:parsed.data.scheduledAt?new Date(parsed.data.scheduledAt):undefined}});
      const changedTime=Boolean(parsed.data.scheduledAt);
      if(parsed.data.status==='CANCELLED'||changedTime){await tx.notification.create({data:{userId:existing.application.candidate.userId,title:parsed.data.status==='CANCELLED'?'Interview cancelled':'Interview rescheduled',message:parsed.data.status==='CANCELLED'?`Your interview for ${existing.application.job.title} was cancelled.`:`Your interview for ${existing.application.job.title} has been rescheduled.`,link:'/candidate/applications'}});if(parsed.data.status==='CANCELLED'){const remaining=await tx.interview.count({where:{applicationId:existing.applicationId,status:'SCHEDULED',id:{not:existing.id}}});const app=await tx.application.findUnique({where:{id:existing.applicationId},select:{status:true}});if(remaining===0&&app?.status==='INTERVIEW_SCHEDULED'){await tx.application.update({where:{id:existing.applicationId},data:{status:'SHORTLISTED'}});await tx.applicationStatusHistory.create({data:{applicationId:existing.applicationId,changedById:req.auth!.userId,fromStatus:'INTERVIEW_SCHEDULED',toStatus:'SHORTLISTED',reason:'All scheduled interviews were cancelled'}});}}}
      if(parsed.data.status==='COMPLETED') { const app=await tx.application.findUnique({where:{id:existing.applicationId},select:{status:true}}); if(app && app.status!=='INTERVIEW_COMPLETED'){await tx.application.update({where:{id:existing.applicationId},data:{status:'INTERVIEW_COMPLETED'}});await tx.applicationStatusHistory.create({data:{applicationId:existing.applicationId,changedById:req.auth!.userId,fromStatus:app.status,toStatus:'INTERVIEW_COMPLETED',reason:'Interview marked completed'}});} await tx.notification.create({data:{userId:existing.application.candidate.userId,title:'Interview completed',message:`Your interview for ${existing.application.job.title} has been marked completed.`,link:'/candidate/applications'}}); }
      return updated;
    });
    res.json({success:true,data:{interview}});
  }catch(e){next(e)}
});

interviewsRouter.put('/:id/feedback',async(req,res,next)=>{
  try{
    const parsed=feedbackSchema.safeParse(req.body);
    if(!parsed.success){res.status(400).json({success:false,error:'Invalid interview feedback',details:parsed.error.flatten().fieldErrors});return;}
    const interview=await prisma.interview.findFirst({where:{id:req.params.id,application:{job:{recruiterId:req.auth!.userId}}},select:{id:true,status:true}});
    if(!interview){res.status(404).json({success:false,error:'Interview not found'});return;}
    if(interview.status!=='COMPLETED'){res.status(409).json({success:false,error:'Complete the interview before recording feedback'});return;}
    const feedback=await prisma.interviewFeedback.upsert({where:{interviewId:interview.id},create:{interviewId:interview.id,interviewerId:req.auth!.userId,...parsed.data},update:{...parsed.data,interviewerId:req.auth!.userId}});
    res.json({success:true,data:{feedback}});
  }catch(e){next(e)}
});
