import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../auth/middleware.js';
import {
  ConflictError,
  createMatch,
  NotFoundError,
  startNextMatchCycle,
  updateMatchStatus,
} from '../db/repositories.js';
import { realtimeBus } from '../realtime/bus.js';
import { ingestAndBroadcastBall } from '../services/ballIngestion.js';

const createMatchSchema = z.object({
  id: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .regex(/^[a-z0-9-]+$/i, 'Match ID may only contain letters, numbers, and hyphens'),
  title: z.string().trim().min(3).max(120),
  teamA: z.string().trim().min(2).max(60),
  teamB: z.string().trim().min(2).max(60),
  oversPerInnings: z.coerce.number().int().min(1).max(50),
  status: z.enum(['upcoming', 'live', 'completed']).optional(),
});

const statusSchema = z.object({
  status: z.enum(['upcoming', 'live', 'completed']),
});

const recordBallSchema = z.object({
  runsBat: z.coerce.number().int().min(0).max(6),
  extrasType: z.enum(['wide', 'noball', 'bye', 'legbye']).nullable().optional(),
  extrasRuns: z.coerce.number().int().min(0).max(5).optional(),
  isWicket: z.boolean().optional(),
  wicketType: z.string().trim().max(40).nullable().optional(),
  batter: z.string().trim().min(1).max(60),
  bowler: z.string().trim().min(1).max(60),
  commentary: z.string().trim().max(280).nullable().optional(),
});

function asyncRoute(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res).catch((err) => {
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof ConflictError) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    });
  };
}

export function createAdminRouter() {
  const router = Router();
  router.use(requireAdmin);

  router.post(
    '/matches',
    asyncRoute(async (req, res) => {
      const parsed = createMatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid match payload' });
        return;
      }
      const match = await createMatch(parsed.data);
      await realtimeBus.publish({
        type: 'match_state',
        matchId: match.id,
        match,
      });
      res.status(201).json({ match });
    }),
  );

  router.post(
    '/matches/:id/status',
    asyncRoute(async (req, res) => {
      const parsed = statusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid status' });
        return;
      }
      const match = await updateMatchStatus(req.params.id!, parsed.data.status);
      await realtimeBus.publish({
        type: 'match_state',
        matchId: match.id,
        match,
      });
      res.status(200).json({ match });
    }),
  );

  router.post(
    '/matches/:id/next-cycle',
    asyncRoute(async (req, res) => {
      const match = await startNextMatchCycle(req.params.id!);
      await realtimeBus.publish({
        type: 'match_state',
        matchId: match.id,
        match,
      });
      res.status(200).json({ match });
    }),
  );

  router.post(
    '/matches/:id/balls',
    asyncRoute(async (req, res) => {
      const parsed = recordBallSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid ball payload' });
        return;
      }

      const result = await ingestAndBroadcastBall(req.params.id!, {
        ...parsed.data,
        extrasType: parsed.data.extrasType ?? null,
      });

      res.status(201).json({
        match: result.match,
        ball: result.enrichedBall,
        scorecard: result.scorecard,
        overCompleted: result.overCompleted,
        inningsCompleted: result.inningsCompleted,
        matchCompleted: result.matchCompleted,
      });
    }),
  );

  return router;
}
