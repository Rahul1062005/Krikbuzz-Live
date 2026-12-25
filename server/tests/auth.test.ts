import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { signAuthToken, verifyAuthToken } from '../src/auth/jwt.js';
import { hashPassword, verifyPassword } from '../src/auth/password.js';
import { createApp } from '../src/app.js';

describe('auth crypto helpers', () => {
  it('hashes and verifies passwords safely', async () => {
    const hash = await hashPassword('super-secret-123');
    assert.ok(hash.includes(':'));
    assert.equal(await verifyPassword('super-secret-123', hash), true);
    assert.equal(await verifyPassword('wrong-password', hash), false);
    assert.equal(await verifyPassword('super-secret-123', 'malformed'), false);
  });

  it('signs and verifies JWT claims', () => {
    const token = signAuthToken({
      id: 'user-1',
      email: 'fan@example.com',
      name: 'Cricket Fan',
      role: 'fan',
    });
    const claims = verifyAuthToken(token);
    assert.equal(claims.sub, 'user-1');
    assert.equal(claims.email, 'fan@example.com');
    assert.equal(claims.name, 'Cricket Fan');
    assert.equal(claims.role, 'fan');
    assert.throws(() => verifyAuthToken(`${token}tampered`));
  });
});

describe('auth route enforcement', () => {
  it('blocks unauthenticated and non-admin requests to admin endpoints', async () => {
    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));

    try {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const base = `http://127.0.0.1:${address.port}`;

      const unauthRes = await fetch(`${base}/api/admin/matches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(unauthRes.status, 401);

      const fanToken = signAuthToken({
        id: 'fan-1',
        email: 'fan@example.com',
        name: 'Fan',
        role: 'fan',
      });
      const fanRes = await fetch(`${base}/api/admin/matches`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fanToken}`,
        },
        body: JSON.stringify({}),
      });
      assert.equal(fanRes.status, 403);

      const meUnauth = await fetch(`${base}/api/auth/me`);
      assert.equal(meUnauth.status, 401);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });
});
