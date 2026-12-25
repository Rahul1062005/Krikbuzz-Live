import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { signAuthToken } from '../src/auth/jwt.js';

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  try {
    await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('required API contracts', () => {
  it('enforces admin-only POST /api/matches/:id/simulate', async () => {
    await withServer(async (base) => {
      const unauth = await fetch(`${base}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(unauth.status, 401);

      const fanToken = signAuthToken({
        id: 'fan-contract-1',
        email: 'fan@krikbuzz.live',
        name: 'Fan One',
        role: 'fan',
        createdAt: new Date().toISOString(),
      });
      const asFan = await fetch(`${base}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fanToken}`,
        },
        body: '{}',
      });
      assert.equal(asFan.status, 403);
    });
  });

  it('exposes POST /api/auth/signup and validates required fields', async () => {
    await withServer(async (base) => {
      const bad = await fetch(`${base}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'not-an-email', password: '123', name: 'A' }),
      });
      assert.equal(bad.status, 400);
    });
  });

  it('validates POST /api/matches/:id/predictions innings & bucket', async () => {
    await withServer(async (base) => {
      const fanToken = signAuthToken({
        id: 'fan-pred-1',
        email: 'pred@krikbuzz.live',
        name: 'Predictor',
        role: 'fan',
        createdAt: new Date().toISOString(),
      });
      const unauth = await fetch(`${base}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ innings: 1, over: 2, bucket: '6-10' }),
      });
      assert.equal(unauth.status, 401);

      const badInnings = await fetch(`${base}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fanToken}`,
        },
        body: JSON.stringify({ innings: 3, over: 2, bucket: '6-10' }),
      });
      assert.equal(badInnings.status, 400);

      const badBucket = await fetch(`${base}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fanToken}`,
        },
        body: JSON.stringify({ innings: 1, over: 2, bucket: '100+' }),
      });
      assert.equal(badBucket.status, 400);
    });
  });

  it('validates POST /api/matches/:id/ask question payload', async () => {
    await withServer(async (base) => {
      const bad = await fetch(`${base}/api/matches/demo/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: ' ' }),
      });
      assert.equal(bad.status, 400);
    });
  });

  it('enforces chat rate limit of 5 messages per 10 seconds', async () => {
    await withServer(async (base) => {
      const fanToken = signAuthToken({
        id: 'fan-rl-chat-1',
        email: 'rl@krikbuzz.live',
        name: 'Chatter',
        role: 'fan',
        createdAt: new Date().toISOString(),
      });

      // Use empty text so validation triggers right after rate-limit middleware
      // without requiring a live Postgres database.
      for (let i = 0; i < 5; i += 1) {
        const res = await fetch(`${base}/api/matches/demo/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${fanToken}`,
          },
          body: JSON.stringify({ text: '' }),
        });
        assert.equal(res.status, 400);
      }

      const sixth = await fetch(`${base}/api/matches/demo/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fanToken}`,
        },
        body: JSON.stringify({ text: '' }),
      });
      assert.equal(sixth.status, 429);
    });
  });
});
