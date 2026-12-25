import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { answerMatchQuestion } from '../ai/matchQa.js';
import { moderateChatMessage } from '../ai/moderation.js';
import { optionalAuth, requireAdmin, requireAuth } from '../auth/middleware.js';
import {
  ConflictError,
  createChatMessage,
  deletePushSubscription,
  getBallsForMatch,
  getInningsSummaries,
  getLeaderboard,
  getMatchById,
  getMatchScorecard,
  getRecentChatMessages,
  getUserPredictions,
  listMatches,
  NotFoundError,
  upsertPrediction,
  upsertPushSubscription,
} from '../db/repositories.js';
import { realtimeBus } from '../realtime/bus.js';
import { ingestAndBroadcastBall } from '../services/ballIngestion.js';
import { webPushService } from '../services/webPush.js';
import { generateNextDelivery } from '../simulator/engine.js';
import { rateLimit } from './rateLimit.js';

const predictionSchema = z.object({
  innings: z.coerce
    .number()
    .int()
    .refine((v) => v === 1 || v === 2, 'Innings must be 1 or 2')
    .optional(),
  over: z.coerce.number().int().min(1),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

const chatSchema = z.object({
  text: z.string().trim().min(1, 'Message cannot be empty').max(500, 'Max 500 characters'),
});

const askSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, 'Please enter a question')
    .max(300, 'Question must be 300 characters or fewer'),
});

const simulateSchema = z
  .object({
    runsBat: z.coerce.number().int().min(0).max(6).optional(),
    extrasType: z.enum(['wide', 'noball', 'bye', 'legbye']).nullable().optional(),
    extrasRuns: z.coerce.number().int().min(0).max(5).optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.string().trim().max(40).nullable().optional(),
    batter: z.string().trim().min(1).max(60).optional(),
    bowler: z.string().trim().min(1).max(60).optional(),
    commentary: z.string().trim().max(280).nullable().optional(),
  })
  .optional();

const pushSubscribeSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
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

export function createMatchesRouter() {
  const router = Router();

  router.get(
    '/',
    asyncRoute(async (_req, res) => {
      const matches = await listMatches();
      res.status(200).json({ matches });
    }),
  );

  router.get(
    '/:id',
    asyncRoute(async (req, res) => {
      const matchId = req.params.id!;
      const [{ match, scorecard, recentBalls }, summaries] = await Promise.all([
        getMatchScorecard(matchId),
        getInningsSummaries(matchId),
      ]);
      res.status(200).json({
        match,
        scorecard,
        balls: recentBalls,
        summaries,
      });
    }),
  );

  // Required contract: GET /api/matches/:id/balls?since=<seq> ORDER BY seq ASC
  router.get(
    '/:id/balls',
    asyncRoute(async (req, res) => {
      const matchId = req.params.id!;
      const match = await getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: `Match "${matchId}" not found` });
        return;
      }

      const sinceRaw = req.query.since;
      const cycleRaw = req.query.cycle;
      const inningsRaw = req.query.innings;
      const limitRaw = req.query.limit;

      const since = sinceRaw !== undefined ? Number(sinceRaw) : undefined;
      const cycle = cycleRaw !== undefined ? Number(cycleRaw) : undefined;
      const innings =
        inningsRaw === '1' ? 1 : inningsRaw === '2' ? 2 : undefined;
      const limit = limitRaw !== undefined ? Number(limitRaw) : undefined;

      const balls = await getBallsForMatch(matchId, {
        since: since !== undefined && Number.isFinite(since) ? since : undefined,
        cycle: cycle !== undefined && Number.isFinite(cycle) ? cycle : undefined,
        innings,
        limit: limit !== undefined && Number.isFinite(limit) ? limit : undefined,
      });

      res.status(200).json({
        matchId,
        cycle: match.cycle,
        lastSeq: match.lastSeq,
        balls,
      });
    }),
  );

  router.get(
    '/:id/summaries',
    asyncRoute(async (req, res) => {
      const matchId = req.params.id!;
      const cycleRaw = req.query.cycle;
      const cycle =
        cycleRaw !== undefined && Number.isFinite(Number(cycleRaw))
          ? Number(cycleRaw)
          : undefined;
      const summaries = await getInningsSummaries(matchId, cycle);
      res.status(200).json({ summaries });
    }),
  );

  router.get(
    '/:id/leaderboard',
    asyncRoute(async (req, res) => {
      const matchId = req.params.id!;
      const limitRaw = Number(req.query.limit ?? 20);
      const entries = await getLeaderboard(matchId, Number.isFinite(limitRaw) ? limitRaw : 20);
      res.status(200).json({ matchId, leaderboard: entries });
    }),
  );

  router.get(
    '/:id/predictions/me',
    requireAuth,
    asyncRoute(async (req, res) => {
      const matchId = req.params.id!;
      const cycleRaw = req.query.cycle;
      const cycle =
        cycleRaw !== undefined && Number.isFinite(Number(cycleRaw))
          ? Number(cycleRaw)
          : undefined;
      const predictions = await getUserPredictions({
        userId: req.user!.sub,
        matchId,
        cycle,
      });
      res.status(200).json({ predictions });
    }),
  );

  router.post(
    '/:id/predictions',
    requireAuth,
    rateLimit({ bucket: 'predictions', maxRequests: 30, windowSeconds: 60 }),
    asyncRoute(async (req, res) => {
      const parsed = predictionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid prediction' });
        return;
      }

      const prediction = await upsertPrediction({
        userId: req.user!.sub,
        matchId: req.params.id!,
        innings: parsed.data.innings as 1 | 2 | undefined,
        over: parsed.data.over,
        bucket: parsed.data.bucket,
      });
      res.status(201).json({ prediction });
    }),
  );

  router.get(
    '/:id/chat',
    asyncRoute(async (req, res) => {
      const matchId = req.params.id!;
      const messages = await getRecentChatMessages(matchId, 50);
      res.status(200).json({ messages });
    }),
  );

  // Required contract: POST /api/matches/:id/chat { text }
  // Rate limit: 5 messages per 10 seconds. AI moderation blocks abuse with HTTP 422.
  router.post(
    '/:id/chat',
    requireAuth,
    rateLimit({ bucket: 'chat', maxRequests: 5, windowSeconds: 10 }),
    asyncRoute(async (req, res) => {
      const parsed = chatSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid message' });
        return;
      }

      const matchId = req.params.id!;
      const match = await getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: `Match "${matchId}" not found` });
        return;
      }

      const moderation = await moderateChatMessage(parsed.data.text);
      if (moderation.abusive) {
        res.status(422).json({
          error: moderation.reason ?? 'Message blocked by moderation',
          moderated: true,
        });
        return;
      }

      const message = await createChatMessage({
        matchId,
        userId: req.user!.sub,
        userName: req.user!.name,
        text: parsed.data.text,
      });

      await realtimeBus.publish({
        type: 'chat',
        matchId,
        message,
      });

      res.status(201).json({ message });
    }),
  );

  // Required contract: POST /api/matches/:id/ask { question } -> { "answer": "..." }
  router.post(
    '/:id/ask',
    optionalAuth,
    rateLimit({ bucket: 'ask', maxRequests: 30, windowSeconds: 60 }),
    asyncRoute(async (req, res) => {
      const parsed = askSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid question' });
        return;
      }

      const matchId = req.params.id!;
      const { match, scorecard } = await getMatchScorecard(matchId);
      const balls = await getBallsForMatch(matchId, { cycle: match.cycle });
      const result = await answerMatchQuestion({
        question: parsed.data.question,
        match,
        scorecard,
        balls,
      });

      res.status(200).json({
        answer: result.answer,
        provider: result.provider,
      });
    }),
  );

  // Required contract: POST /api/matches/:id/simulate (admin only)
  router.post(
    '/:id/simulate',
    requireAdmin,
    asyncRoute(async (req, res) => {
      const parsed = simulateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid simulate payload' });
        return;
      }

      const matchId = req.params.id!;
      const match = await getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: `Match "${matchId}" not found` });
        return;
      }

      const body = parsed.data;
      const hasExplicitDelivery =
        body !== undefined &&
        body.runsBat !== undefined &&
        body.batter !== undefined &&
        body.bowler !== undefined;

      const delivery = hasExplicitDelivery
        ? {
            runsBat: body.runsBat!,
            extrasType: body.extrasType ?? null,
            extrasRuns: body.extrasRuns,
            isWicket: body.isWicket,
            wicketType: body.wicketType ?? null,
            batter: body.batter!,
            bowler: body.bowler!,
            commentary: body.commentary ?? null,
          }
        : generateNextDelivery({
            battingTeam: match.battingTeam,
            bowlingTeam: match.bowlingTeam,
            inningsBalls: await getBallsForMatch(match.id, {
              cycle: match.cycle,
              innings: match.currentInnings,
            }),
          });

      const result = await ingestAndBroadcastBall(match.id, delivery);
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

  router.get('/:id/push-key', (_req, res) => {
    res.status(200).json({
      enabled: webPushService.isEnabled(),
      publicKey: webPushService.getPublicKey(),
    });
  });

  router.post(
    '/:id/push-subscribe',
    optionalAuth,
    asyncRoute(async (req, res) => {
      const parsed = pushSubscribeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid push subscription payload' });
        return;
      }

      await upsertPushSubscription({
        userId: req.user?.sub ?? null,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
      });
      res.status(201).json({ ok: true });
    }),
  );

  router.post(
    '/:id/push-unsubscribe',
    asyncRoute(async (req, res) => {
      const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
      if (!endpoint) {
        res.status(400).json({ error: 'endpoint is required' });
        return;
      }
      await deletePushSubscription(endpoint);
      res.status(200).json({ ok: true });
    }),
  );

  return router;
}
