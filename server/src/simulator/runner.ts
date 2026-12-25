import { config } from '../config.js';
import {
  getBallsForMatch,
  getMatchById,
  startNextMatchCycle,
} from '../db/repositories.js';
import { realtimeBus } from '../realtime/bus.js';
import { ingestAndBroadcastBall } from '../services/ballIngestion.js';
import { demoFans } from './demoFans.js';
import { generateNextDelivery } from './engine.js';

export class DemoSimulator {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private ticking = false;
  private cycleCooldownTicks = 0;

  start(): void {
    if (this.running || !config.SIMULATOR_ENABLED) return;
    this.running = true;
    console.log(
      `[simulator] Starting always-live demo match "${config.DEMO_MATCH_ID}" (${config.DEMO_BALL_INTERVAL_MS}ms interval)`,
    );
    this.timer = setInterval(() => {
      void this.tick();
    }, config.DEMO_BALL_INTERVAL_MS);
    this.timer.unref();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;

    try {
      const match = await getMatchById(config.DEMO_MATCH_ID);
      if (!match) return;

      if (match.status === 'completed') {
        this.cycleCooldownTicks += 1;
        // Brief pause (~2-3 ticks) before starting the next cycle forever.
        if (this.cycleCooldownTicks >= 3) {
          this.cycleCooldownTicks = 0;
          const nextMatch = await startNextMatchCycle(match.id);
          await realtimeBus.publish({
            type: 'match_state',
            matchId: nextMatch.id,
            match: nextMatch,
          });
          console.log(`[simulator] Rolled "${nextMatch.id}" over to cycle ${nextMatch.cycle}`);
        }
        return;
      }

      this.cycleCooldownTicks = 0;
      const inningsBalls = await getBallsForMatch(match.id, {
        cycle: match.cycle,
        innings: match.currentInnings,
      });

      const delivery = generateNextDelivery({
        battingTeam: match.battingTeam,
        bowlingTeam: match.bowlingTeam,
        inningsBalls,
      });

      const ingested = await ingestAndBroadcastBall(match.id, delivery);
      if (config.DEMO_AMBIENT_FANS) {
        void demoFans.onDelivery(ingested.match, ingested.enrichedBall).catch(() => {});
      }
    } catch (err) {
      console.warn('[simulator] Tick error:', err);
    } finally {
      this.ticking = false;
    }
  }
}

export const demoSimulator = new DemoSimulator();
