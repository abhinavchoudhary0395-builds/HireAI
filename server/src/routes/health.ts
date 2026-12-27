import { Router } from 'express';
import { prisma } from '../config/prisma.js';

export const healthRouter = Router();

// Readiness check includes the database, so deployments do not report healthy while DB is down.
healthRouter.get('/', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ success: true, service: 'hireai-api', status: 'ok', dependencies: { database: 'ok' }, timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ success: false, service: 'hireai-api', status: 'degraded', dependencies: { database: 'unavailable' }, timestamp: new Date().toISOString() });
  }
});
