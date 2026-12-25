import { EventEmitter } from 'node:events';
import { createClient, type RedisClientType } from 'redis';
import { config } from '../config.js';
import type {
  BallRecord,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  MatchScorecard,
  PredictionRecord,
} from '../types.js';

export type RealtimeEvent =
  | {
      type: 'ball';
      matchId: string;
      seq: number;
      ball: BallRecord;
      scorecard: MatchScorecard;
      match: MatchRecord;
      instanceId: string;
    }
  | {
      type: 'commentary_updated';
      matchId: string;
      seq: number;
      commentary: string;
      instanceId: string;
    }
  | {
      type: 'over_scored';
      matchId: string;
      cycle: number;
      innings: 1 | 2;
      over: number;
      actualRuns: number;
      predictions: PredictionRecord[];
      leaderboard?: LeaderboardEntry[];
      instanceId: string;
    }
  | {
      type: 'innings_summary';
      matchId: string;
      summary: InningsSummaryRecord;
      instanceId: string;
    }
  | {
      type: 'chat';
      matchId: string;
      message: ChatMessageRecord;
      instanceId: string;
    }
  | {
      type: 'match_state';
      matchId: string;
      match: MatchRecord;
      scorecard?: MatchScorecard;
      instanceId: string;
    };

export type RealtimeEventInput =
  | Omit<Extract<RealtimeEvent, { type: 'ball' }>, 'instanceId'>
  | Omit<Extract<RealtimeEvent, { type: 'commentary_updated' }>, 'instanceId'>
  | Omit<Extract<RealtimeEvent, { type: 'over_scored' }>, 'instanceId'>
  | Omit<Extract<RealtimeEvent, { type: 'innings_summary' }>, 'instanceId'>
  | Omit<Extract<RealtimeEvent, { type: 'chat' }>, 'instanceId'>
  | Omit<Extract<RealtimeEvent, { type: 'match_state' }>, 'instanceId'>;

const REDIS_CHANNEL = 'krikbuzz:realtime:events';

class RealtimeBus {
  private readonly emitter = new EventEmitter();
  private pubClient: RedisClientType | null = null;
  private subClient: RedisClientType | null = null;
  private redisReady = false;
  private readonly localLimits = new Map<string, { count: number; resetAt: number }>();

  constructor() {
    this.emitter.setMaxListeners(200);
  }

  async init(): Promise<void> {
    if (!config.REDIS_URL) {
      console.log('[realtime] REDIS_URL not set; using in-process event bus.');
      return;
    }

    try {
      const pub = createClient({ url: config.REDIS_URL });
      const sub = pub.duplicate();

      pub.on('error', (err) => {
        console.warn('[realtime] Redis publisher error:', err.message);
      });
      sub.on('error', (err) => {
        console.warn('[realtime] Redis subscriber error:', err.message);
      });

      await Promise.all([pub.connect(), sub.connect()]);

      await sub.subscribe(REDIS_CHANNEL, (rawMessage) => {
        try {
          const event = JSON.parse(rawMessage) as RealtimeEvent;
          this.emitter.emit('event', event);
        } catch (err) {
          console.warn('[realtime] Failed to parse Redis event payload:', err);
        }
      });

      this.pubClient = pub;
      this.subClient = sub;
      this.redisReady = true;
      console.log('[realtime] Connected to Redis pub/sub channel:', REDIS_CHANNEL);
    } catch (err) {
      console.warn('[realtime] Could not connect to Redis; falling back to in-process bus.', err);
      this.redisReady = false;
    }
  }

  isRedisConnected(): boolean {
    return this.redisReady && Boolean(this.pubClient?.isReady);
  }

  async checkRedisHealth(): Promise<boolean> {
    if (!this.isRedisConnected() || !this.pubClient) return false;
    try {
      const pong = await this.pubClient.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  async publish(input: RealtimeEventInput): Promise<void> {
    const event = { ...input, instanceId: config.INSTANCE_ID } as RealtimeEvent;
    if (this.isRedisConnected() && this.pubClient) {
      try {
        await this.pubClient.publish(REDIS_CHANNEL, JSON.stringify(event));
        return;
      } catch (err) {
        console.warn('[realtime] Redis publish failed, emitting locally:', err);
      }
    }
    this.emitter.emit('event', event);
  }

  subscribe(listener: (event: RealtimeEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => {
      this.emitter.off('event', listener);
    };
  }

  async checkRateLimit(
    key: string,
    maxRequests: number,
    windowSeconds: number,
  ): Promise<{ allowed: boolean; remaining: number; retryAfterSec: number }> {
    const fullKey = `krikbuzz:rl:${key}`;

    if (this.isRedisConnected() && this.pubClient) {
      try {
        const count = await this.pubClient.incr(fullKey);
        if (count === 1) {
          await this.pubClient.expire(fullKey, windowSeconds);
        }
        const ttl = await this.pubClient.ttl(fullKey);
        const retryAfterSec = ttl > 0 ? ttl : windowSeconds;
        return {
          allowed: count <= maxRequests,
          remaining: Math.max(0, maxRequests - count),
          retryAfterSec,
        };
      } catch {
        // Fall through to local limiter on transient Redis error.
      }
    }

    const now = Date.now();
    const current = this.localLimits.get(fullKey);
    if (!current || now >= current.resetAt) {
      this.localLimits.set(fullKey, {
        count: 1,
        resetAt: now + windowSeconds * 1000,
      });
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - 1),
        retryAfterSec: windowSeconds,
      };
    }

    current.count += 1;
    const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    return {
      allowed: current.count <= maxRequests,
      remaining: Math.max(0, maxRequests - current.count),
      retryAfterSec,
    };
  }

  async close(): Promise<void> {
    this.redisReady = false;
    await Promise.allSettled([
      this.subClient?.isOpen ? this.subClient.quit() : Promise.resolve(),
      this.pubClient?.isOpen ? this.pubClient.quit() : Promise.resolve(),
    ]);
    this.subClient = null;
    this.pubClient = null;
  }
}

export const realtimeBus = new RealtimeBus();
