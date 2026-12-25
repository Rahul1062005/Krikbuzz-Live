import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { config } from '../config.js';
import { getBallsForMatch } from '../db/repositories.js';
import type { BallRecord } from '../types.js';
import { realtimeBus, type RealtimeEvent } from './bus.js';

interface ClientMeta {
  socket: WebSocket;
  matchId: string;
  isAlive: boolean;
  replaying: boolean;
  replayGeneration: number;
  lastSentSeq: number;
  buffer: RealtimeEvent[];
}

export interface WsHubOptions {
  fetchBallsSince?: (matchId: string, since: number, limit: number) => Promise<BallRecord[]>;
}

const REPLAY_PAGE_SIZE = 500;
const MAX_REPLAY_PAGES = 20;

export class WsHub {
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<ClientMeta>();
  private readonly unsubscribeBus: () => void;
  private readonly heartbeatTimer: NodeJS.Timeout;
  private readonly fetchBallsSince: (
    matchId: string,
    since: number,
    limit: number,
  ) => Promise<BallRecord[]>;

  constructor(server: HttpServer, options: WsHubOptions = {}) {
    this.fetchBallsSince =
      options.fetchBallsSince ??
      ((matchId, since, limit) => getBallsForMatch(matchId, { since, limit }));

    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (socket, req) => {
      const url = new URL(req.url ?? '/ws', `http://${req.headers.host ?? 'localhost'}`);
      const initialMatchId = url.searchParams.get('matchId')?.trim() || config.DEMO_MATCH_ID;
      const sinceParam = url.searchParams.get('since');
      const since = sinceParam !== null && sinceParam !== '' ? Number(sinceParam) : undefined;

      const meta: ClientMeta = {
        socket,
        matchId: initialMatchId,
        isAlive: true,
        replaying: false,
        replayGeneration: 0,
        lastSentSeq: 0,
        buffer: [],
      };
      this.clients.add(meta);

      this.sendJson(socket, {
        type: 'connected',
        instanceId: config.INSTANCE_ID,
        matchId: initialMatchId,
      });

      if (since !== undefined && Number.isFinite(since) && since >= 0) {
        void this.replayMissedBalls(meta, initialMatchId, Math.floor(since));
      }

      socket.on('pong', () => {
        meta.isAlive = true;
      });

      socket.on('message', (raw) => {
        void this.handleMessage(meta, raw.toString());
      });

      socket.on('close', () => {
        this.clients.delete(meta);
      });

      socket.on('error', () => {
        this.clients.delete(meta);
      });
    });

    this.unsubscribeBus = realtimeBus.subscribe((event) => {
      this.broadcast(event);
    });

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.clients) {
        if (!client.isAlive) {
          client.socket.terminate();
          this.clients.delete(client);
          continue;
        }
        client.isAlive = false;
        client.socket.ping();
      }
    }, 30_000);
    this.heartbeatTimer.unref();
  }

  private async handleMessage(meta: ClientMeta, raw: string): Promise<void> {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed.type === 'ping') {
        this.sendJson(meta.socket, { type: 'pong' });
        return;
      }
      if (parsed.type === 'subscribe' && typeof parsed.matchId === 'string') {
        const nextMatchId = parsed.matchId.trim();
        if (!nextMatchId) return;
        meta.matchId = nextMatchId;
        meta.lastSentSeq = 0;
        this.sendJson(meta.socket, {
          type: 'subscribed',
          matchId: nextMatchId,
          instanceId: config.INSTANCE_ID,
        });
        if (typeof parsed.since === 'number' && Number.isFinite(parsed.since) && parsed.since >= 0) {
          await this.replayMissedBalls(meta, nextMatchId, Math.floor(parsed.since));
        }
      }
    } catch {
      // Ignore malformed client frames.
    }
  }

  /**
   * Guarantees gap-free, duplicate-free, strictly ascending ball replay:
   * 1. Buffer all live events arriving while DB replay runs.
   * 2. Emit every missed ball individually as { type: "ball", seq, ball, matchId, instanceId }.
   * 3. Flush buffered live events, skipping any ball with seq <= lastSentSeq.
   */
  private async replayMissedBalls(
    meta: ClientMeta,
    matchId: string,
    since: number,
  ): Promise<void> {
    const generation = ++meta.replayGeneration;
    meta.replaying = true;
    meta.buffer = [];
    meta.lastSentSeq = since;

    try {
      let cursor = since;
      for (let page = 0; page < MAX_REPLAY_PAGES; page += 1) {
        if (meta.replayGeneration !== generation || meta.socket.readyState !== WebSocket.OPEN) {
          return;
        }
        const batch = await this.fetchBallsSince(matchId, cursor, REPLAY_PAGE_SIZE);
        if (meta.replayGeneration !== generation || meta.socket.readyState !== WebSocket.OPEN) {
          return;
        }
        if (batch.length === 0) break;

        batch.sort((a, b) => a.seq - b.seq);
        for (const ball of batch) {
          if (ball.seq <= meta.lastSentSeq) continue;
          this.sendJson(meta.socket, {
            type: 'ball',
            matchId,
            seq: ball.seq,
            ball,
            replayed: true,
            instanceId: config.INSTANCE_ID,
          });
          meta.lastSentSeq = ball.seq;
          cursor = ball.seq;
        }

        if (batch.length < REPLAY_PAGE_SIZE) break;
      }
    } catch {
      // If DB replay fails transiently, proceed to flush buffered live events.
    } finally {
      if (meta.replayGeneration === generation) {
        const queued = meta.buffer;
        meta.buffer = [];
        meta.replaying = false;

        for (const event of queued) {
          this.deliverEvent(meta, event);
        }
      }
    }
  }

  private deliverEvent(meta: ClientMeta, event: RealtimeEvent): void {
    if (meta.matchId !== event.matchId || meta.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    if (event.type === 'ball') {
      if (event.seq <= meta.lastSentSeq) return;
      meta.lastSentSeq = event.seq;
    }
    meta.socket.send(JSON.stringify(event));
  }

  private broadcast(event: RealtimeEvent): void {
    for (const client of this.clients) {
      if (client.matchId !== event.matchId) continue;
      if (client.replaying) {
        client.buffer.push(event);
        continue;
      }
      this.deliverEvent(client, event);
    }
  }

  private sendJson(socket: WebSocket, data: unknown): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(data));
    }
  }

  getClientCount(): number {
    return this.clients.size;
  }

  close(): void {
    clearInterval(this.heartbeatTimer);
    this.unsubscribeBus();
    for (const client of this.clients) {
      client.socket.close(1001, 'Server shutting down');
    }
    this.clients.clear();
    this.wss.close();
  }
}
