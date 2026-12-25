import http from 'node:http';
import { createApp } from './app.js';
import { config } from './config.js';
import { runMigrations } from './db/migrate.js';
import { closePool } from './db/pool.js';
import { realtimeBus } from './realtime/bus.js';
import { WsHub } from './realtime/wsHub.js';
import { demoSimulator } from './simulator/runner.js';

async function bootstrap(): Promise<void> {
  if (config.NODE_ENV !== 'test') {
    try {
      await runMigrations();
    } catch (err) {
      console.error('[startup] Database migration failed. Is PostgreSQL running?', err);
      process.exit(1);
    }
  }

  await realtimeBus.init();

  const app = createApp();
  const server = http.createServer(app);
  const wsHub = new WsHub(server);

  server.listen(config.PORT, () => {
    console.log(
      `[server] Krikbuzz Live (${config.INSTANCE_ID}) listening on http://localhost:${config.PORT}`,
    );
    if (config.NODE_ENV !== 'test') {
      demoSimulator.start();
    }
  });

  const shutdown = (signal: string) => {
    console.log(`[server] Received ${signal}, shutting down gracefully...`);
    demoSimulator.stop();
    wsHub.close();
    server.close(async () => {
      await Promise.allSettled([realtimeBus.close(), closePool()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('[startup] Fatal error:', err);
  process.exit(1);
});
