import { Router } from 'express';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
export const notificationsRouter=Router();
notificationsRouter.use(authenticate);
notificationsRouter.get('/',async(req,res,next)=>{try{const [notifications,unreadCount]=await Promise.all([prisma.notification.findMany({where:{userId:req.auth!.userId},orderBy:{createdAt:'desc'},take:50}),prisma.notification.count({where:{userId:req.auth!.userId,readAt:null}})]);res.json({success:true,data:{notifications,unreadCount}})}catch(e){next(e)}});
notificationsRouter.patch('/read-all',async(req,res,next)=>{try{const result=await prisma.notification.updateMany({where:{userId:req.auth!.userId,readAt:null},data:{readAt:new Date()}});res.json({success:true,data:{updated:result.count}})}catch(e){next(e)}});
notificationsRouter.patch('/:id/read',async(req,res,next)=>{try{const result=await prisma.notification.updateMany({where:{id:req.params.id,userId:req.auth!.userId,readAt:null},data:{readAt:new Date()}});if(!result.count){const exists=await prisma.notification.findFirst({where:{id:req.params.id,userId:req.auth!.userId},select:{id:true}});if(!exists){res.status(404).json({success:false,error:'Notification not found'});return;}}res.json({success:true,message:'Notification marked as read'})}catch(e){next(e)}});
