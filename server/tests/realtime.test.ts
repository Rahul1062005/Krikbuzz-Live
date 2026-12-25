import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { realtimeBus } from '../src/realtime/bus.js';
import { WsHub } from '../src/realtime/wsHub.js';

describe('realtimeBus & WsHub', () => {
  it('enforces local rate limiting per key', async () => {
    const key = `test-rl-${Date.now()}`;
    const r1 = await realtimeBus.checkRateLimit(key, 2, 60);
    const r2 = await realtimeBus.checkRateLimit(key, 2, 60);
    const r3 = await realtimeBus.checkRateLimit(key, 2, 60);
    assert.equal(r1.allowed, true);
    assert.equal(r2.allowed, true);
    assert.equal(r3.allowed, false);
    assert.equal(r3.remaining, 0);
  });

  it('broadcasts events only to clients subscribed to the matching matchId', async () => {
    const server = http.createServer(createApp());
    const hub = new WsHub(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));

    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const wsUrl = `ws://127.0.0.1:${address.port}/ws`;

    const wsA = new WebSocket(`${wsUrl}?matchId=match-a`);
    const wsB = new WebSocket(`${wsUrl}?matchId=match-b`);
    const receivedA: string[] = [];
    const receivedB: string[] = [];

    wsA.on('message', (data) => receivedA.push(data.toString()));
    wsB.on('message', (data) => receivedB.push(data.toString()));

    try {
      await Promise.all([
        new Promise<void>((resolve) => wsA.once('open', () => resolve())),
        new Promise<void>((resolve) => wsB.once('open', () => resolve())),
      ]);
      // Allow connected frames to arrive.
      await new Promise((r) => setTimeout(r, 50));

      await realtimeBus.publish({
        type: 'chat',
        matchId: 'match-a',
        message: {
          id: 'msg-1',
          matchId: 'match-a',
          userId: 'u-1',
          userName: 'Fan A',
          text: 'What a shot!',
          createdAt: '2026-12-25T00:00:00.000Z',
        },
      });

      await new Promise((r) => setTimeout(r, 80));

      assert.ok(receivedA.some((m) => m.includes('What a shot!')));
      assert.equal(receivedB.some((m) => m.includes('What a shot!')), false);
      assert.equal(hub.getClientCount(), 2);
    } finally {
      wsA.close();
      wsB.close();
      hub.close();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });

  it('replays missed balls as type="ball" in strict ascending seq order before buffered live balls without duplicates', async () => {
    const makeBall = (seq: number) => ({
      seq,
      matchId: 'demo',
      cycle: 1,
      innings: 1 as const,
      over: 1,
      ballInOver: Math.min(6, seq),
      legalBall: true,
      runsBat: 1,
      extrasType: null,
      extrasRuns: 0,
      totalRuns: 1,
      isWicket: false,
      wicketType: null,
      batter: 'A. Sharma',
      bowler: 'R. Patel',
      battingTeam: 'Team A',
      bowlingTeam: 'Team B',
      commentary: `Ball ${seq}`,
      createdAt: '2026-12-25T00:00:00.000Z',
    });

    const matchObj = {
      id: 'demo',
      title: 'Demo',
      teamA: 'Team A',
      teamB: 'Team B',
      oversPerInnings: 5,
      status: 'live' as const,
      cycle: 1,
      currentInnings: 1 as const,
      battingTeam: 'Team A',
      bowlingTeam: 'Team B',
      lastSeq: 6,
      createdAt: '2026-12-25T00:00:00.000Z',
      updatedAt: '2026-12-25T00:00:00.000Z',
    };

    const scorecardObj = {
      matchId: 'demo',
      cycle: 1,
      oversPerInnings: 5,
      currentInnings: 1 as const,
      innings: [],
      target: null,
      requiredRuns: null,
      requiredRunRate: null,
      lastSeq: 6,
      lastBall: makeBall(6),
      resultText: null,
    };

    let releaseReplay!: () => void;
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve;
    });

    const server = http.createServer(createApp());
    const hub = new WsHub(server, {
      fetchBallsSince: async (_matchId, since) => {
        await replayGate;
        // Return balls 3, 4, 5 (note: ball 5 will also arrive live while replaying -> must deduplicate!)
        return [makeBall(3), makeBall(4), makeBall(5)].filter((b) => b.seq > since);
      },
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));

    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws?matchId=demo&since=2`);
    const ballSeqs: number[] = [];

    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as { type: string; seq?: number };
      if (msg.type === 'ball' && typeof msg.seq === 'number') {
        ballSeqs.push(msg.seq);
      }
    });

    try {
      await new Promise<void>((resolve) => ws.once('open', () => resolve()));
      await new Promise((r) => setTimeout(r, 30));

      // Live balls arrive WHILE DB replay is still in-flight
      await realtimeBus.publish({
        type: 'ball',
        matchId: 'demo',
        seq: 5,
        ball: makeBall(5),
        scorecard: scorecardObj,
        match: matchObj,
      });
      await realtimeBus.publish({
        type: 'ball',
        matchId: 'demo',
        seq: 6,
        ball: makeBall(6),
        scorecard: scorecardObj,
        match: matchObj,
      });

      // Now finish DB replay
      releaseReplay();
      await new Promise((r) => setTimeout(r, 80));

      assert.deepEqual(ballSeqs, [3, 4, 5, 6]);
    } finally {
      ws.close();
      hub.close();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });

  it('fans out a live ball to 50 concurrent WebSocket clients within 1 second', async () => {
    const server = http.createServer(createApp());
    const hub = new WsHub(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));

    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const wsUrl = `ws://127.0.0.1:${address.port}/ws?matchId=load-test`;

    const clientCount = 50;
    const sockets = Array.from({ length: clientCount }, () => new WebSocket(wsUrl));
    const received = new Array<number>(clientCount).fill(0);
    let resolveAll!: () => void;
    const allReceived = new Promise<void>((resolve) => {
      resolveAll = resolve;
    });
    let totalDone = 0;

    sockets.forEach((ws, idx) => {
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; seq?: number };
        if (msg.type === 'ball' && msg.seq === 42) {
          received[idx] = msg.seq;
          totalDone += 1;
          if (totalDone === clientCount) resolveAll();
        }
      });
    });

    try {
      await Promise.all(
        sockets.map((ws) => new Promise<void>((resolve) => ws.once('open', () => resolve()))),
      );
      const startMs = Date.now();
      await realtimeBus.publish({
        type: 'ball',
        matchId: 'load-test',
        seq: 42,
        ball: {
          seq: 42,
          matchId: 'load-test',
          cycle: 1,
          innings: 1,
          over: 7,
          ballInOver: 6,
          legalBall: true,
          runsBat: 6,
          extrasType: null,
          extrasRuns: 0,
          totalRuns: 6,
          isWicket: false,
          wicketType: null,
          batter: 'V. Kohli',
          bowler: 'J. Bumrah',
          battingTeam: 'Team A',
          bowlingTeam: 'Team B',
          commentary: 'SIX!',
          createdAt: '2026-12-25T00:00:00.000Z',
        },
        scorecard: {
          matchId: 'load-test',
          cycle: 1,
          oversPerInnings: 20,
          currentInnings: 1,
          innings: [],
          target: null,
          requiredRuns: null,
          requiredRunRate: null,
          lastSeq: 42,
          lastBall: null,
          resultText: null,
        },
        match: {
          id: 'load-test',
          title: 'Load Test',
          teamA: 'Team A',
          teamB: 'Team B',
          oversPerInnings: 20,
          status: 'live',
          cycle: 1,
          currentInnings: 1,
          battingTeam: 'Team A',
          bowlingTeam: 'Team B',
          lastSeq: 42,
          createdAt: '2026-12-25T00:00:00.000Z',
          updatedAt: '2026-12-25T00:00:00.000Z',
        },
      });

      await Promise.race([
        allReceived,
        new Promise<void>((_resolve, reject) =>
          setTimeout(() => reject(new Error('Timed out waiting for 50 WS clients')), 1000),
        ),
      ]);
      const elapsedMs = Date.now() - startMs;
      assert.equal(received.every((v) => v === 42), true);
      assert.ok(elapsedMs < 1000, `Expected < 1000ms fan-out, got ${elapsedMs}ms`);
    } finally {
      for (const ws of sockets) ws.close();
      hub.close();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });
});
