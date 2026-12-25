import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { checkDatabaseHealth } from './db/pool.js';
import { realtimeBus } from './realtime/bus.js';
import { createAdminRouter } from './routes/admin.js';
import { createAuthRouter } from './routes/auth.js';
import { createMatchesRouter } from './routes/matches.js';

const __appDir = dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Minimal CORS support for separate Vite dev server during development.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin && (origin === config.CORS_ORIGIN || config.NODE_ENV !== 'production')) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Required contract: GET /api/health -> { "status": "ok" }
  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });

  // Detailed runtime diagnostics (DB, Redis, instance ID).
  app.get('/api/health/details', async (_req: Request, res: Response) => {
    const [dbOk, redisOk] = await Promise.all([
      checkDatabaseHealth(),
      realtimeBus.checkRedisHealth(),
    ]);
    res.status(200).json({
      status: dbOk ? 'ok' : 'degraded',
      instanceId: config.INSTANCE_ID,
      db: dbOk ? 'connected' : 'unavailable',
      redis: config.REDIS_URL ? (redisOk ? 'connected' : 'fallback-local') : 'disabled',
      simulatorEnabled: config.SIMULATOR_ENABLED,
      uptimeSec: Math.round(process.uptime()),
    });
  });

  app.use('/api/auth', createAuthRouter());
  app.use('/api/matches', createMatchesRouter());
  app.use('/api/admin', createAdminRouter());

  // 404 handler for unknown API routes.
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
  });

  // In single-container deployments (Render/Railway/Fly.io), serve the built React PWA
  // on the same origin as /api and /ws for zero CORS friction.
  const clientDistDir = resolve(__appDir, '../../client/dist');
  const clientIndexHtml = join(clientDistDir, 'index.html');
  if (existsSync(clientIndexHtml)) {
    app.use(express.static(clientDistDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(clientIndexHtml);
    });
  }

  // Global error handler.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[server] Unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
