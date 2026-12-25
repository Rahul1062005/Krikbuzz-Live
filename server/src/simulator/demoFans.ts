import { pool } from '../db/pool.js';
import { createChatMessage, upsertPrediction } from '../db/repositories.js';
import { realtimeBus } from '../realtime/bus.js';
import type { BallRecord, MatchRecord, PredictionBucket, UserRecord } from '../types.js';

interface DemoFanPersona {
  name: string;
  email: string;
}

const DEMO_FAN_PERSONAS: DemoFanPersona[] = [
  { name: 'Aarav M', email: 'aarav.fan@demo.krikbuzz.live' },
  { name: 'Priya S', email: 'priya.fan@demo.krikbuzz.live' },
  { name: 'Rohan K', email: 'rohan.fan@demo.krikbuzz.live' },
  { name: 'Ananya R', email: 'ananya.fan@demo.krikbuzz.live' },
  { name: 'Vikram J', email: 'vikram.fan@demo.krikbuzz.live' },
  { name: 'Sneha P', email: 'sneha.fan@demo.krikbuzz.live' },
  { name: 'Kabir D', email: 'kabir.fan@demo.krikbuzz.live' },
  { name: 'Neha T', email: 'neha.fan@demo.krikbuzz.live' },
];

const BUCKETS: PredictionBucket[] = ['0-5', '6-10', '11+'];

function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

function buildReactionMessage(ball: BallRecord, match: MatchRecord): string {
  const batter = ball.batter;
  const bowler = ball.bowler;

  if (ball.isWicket) {
    return pickRandom([
      `OH NO! Massive wicket — ${batter} goes! Huge moment for ${ball.bowlingTeam}.`,
      `What a breakthrough by ${bowler}! Right when things were heating up.`,
      `Gone!! ${bowler} strikes and the crowd erupts!`,
      `Big momentum shift! ${batter} has to walk back.`,
    ]);
  }
  if (ball.runsBat === 6) {
    return pickRandom([
      `BOOM!! ${batter} sends ${bowler} way into the stands!`,
      `What a clean strike from ${batter}! Maximum!`,
      `Into the second tier! ${batter} is on fire today.`,
      `Massive six! That changes the whole over.`,
    ]);
  }
  if (ball.runsBat === 4) {
    return pickRandom([
      `Crisp four by ${batter}! Classic timing.`,
      `Shot! Pierced the gap off ${bowler} for four.`,
      `Four more! ${ball.battingTeam} cruising along nicely.`,
      `Lovely boundary from ${batter}, keeping the pressure on.`,
    ]);
  }
  if (ball.extrasType === 'wide') {
    return pickRandom([
      `Free extra run — ${bowler} drifts down leg.`,
      `Tough line to nail under pressure, wide ball.`,
    ]);
  }
  if (ball.extrasType === 'noball') {
    return pickRandom([
      `Oh no, a no-ball from ${bowler}! Free hit coming up!`,
      `Expensive mistake overstepping there.`,
    ]);
  }
  if (ball.runsBat === 0) {
    return pickRandom([
      `Tight dot ball from ${bowler}. Pressure building!`,
      `Good comeback delivery right there.`,
      `Can ${ball.battingTeam} find a boundary soon?`,
    ]);
  }
  return pickRandom([
    `Smart strike rotation by ${batter}. Keeps the board ticking.`,
    `Good hustle for ${ball.runsBat}! Close match shaping up.`,
    `Calling ${pickRandom(BUCKETS)} runs for this over!`,
    `${match.battingTeam} look focused out there.`,
  ]);
}

export class DemoFansController {
  private cachedUsers: UserRecord[] | null = null;
  private readonly lastChatAt = new Map<string, number>();
  private readonly lastPredictedKey = new Map<string, string>();

  private async ensureDemoFans(): Promise<UserRecord[]> {
    if (this.cachedUsers && this.cachedUsers.length === DEMO_FAN_PERSONAS.length) {
      return this.cachedUsers;
    }

    const users: UserRecord[] = [];
    for (const persona of DEMO_FAN_PERSONAS) {
      const existing = await pool.query<{
        id: string;
        email: string;
        name: string;
        role: 'fan' | 'admin';
        created_at: Date | string;
      }>(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, 'disabled-demo-bot', $2, 'fan')
         ON CONFLICT ((lower(email))) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, email, name, role, created_at`,
        [persona.email, persona.name],
      );
      const row = existing.rows[0];
      if (row) {
        users.push({
          id: row.id,
          email: row.email,
          name: row.name,
          role: row.role,
          createdAt:
            row.created_at instanceof Date
              ? row.created_at.toISOString()
              : new Date(row.created_at).toISOString(),
        });
      }
    }

    this.cachedUsers = users;
    return users;
  }

  /**
   * Called after each demo delivery to keep predictions, leaderboard, and
   * fan chat organically alive (without spamming every single ball).
   */
  async onDelivery(match: MatchRecord, ball: BallRecord): Promise<void> {
    const fans = await this.ensureDemoFans();
    if (fans.length === 0) return;

    // 1. Place realistic predictions for the NEXT unstarted over so leaderboard
    //    moves naturally whenever each over finishes.
    const nextOver = ball.over + 1;
    const predictKey = `${match.cycle}:${match.currentInnings}:${nextOver}`;
    if (nextOver <= match.oversPerInnings && predictKey !== this.lastPredictedKey.get(match.id)) {
      this.lastPredictedKey.set(match.id, predictKey);
      const shuffled = [...fans].sort(() => Math.random() - 0.5).slice(0, 3);
      for (const fan of shuffled) {
        const bucket = pickRandom(BUCKETS);
        await upsertPrediction({
          userId: fan.id,
          matchId: match.id,
          innings: match.currentInnings,
          over: nextOver,
          bucket,
        }).catch(() => {});
      }
    }

    // 2. React in Live Fan Chat on big moments or occasionally during an over.
    const now = Date.now();
    const isBigMoment = ball.isWicket || ball.runsBat >= 4 || ball.extrasType === 'noball';
    const minGapMs = isBigMoment ? 6_000 : 12_000;
    const prevChatAt = this.lastChatAt.get(match.id) ?? 0;
    const shouldChat =
      now - prevChatAt >= minGapMs && (isBigMoment || Math.random() < 0.35);

    if (shouldChat) {
      this.lastChatAt.set(match.id, now);
      const fan = pickRandom(fans);
      const text = buildReactionMessage(ball, match);
      const message = await createChatMessage({
        matchId: match.id,
        userId: fan.id,
        userName: fan.name,
        text,
      });
      await realtimeBus.publish({
        type: 'chat',
        matchId: match.id,
        message,
      });
    }
  }
}

export const demoFans = new DemoFansController();
