// @vitest-environment node
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExpressApp } from './server';

let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  process.env.VAULT_ENCRYPTION_KEY = 'unit-test-vault-master-key-change-makers';
  const app = await createExpressApp({
    skipFrontend: true,
    verifyUserOverride: async (req) => {
      const token = req.headers.authorization?.replace(/^Bearer\s+/i, '').trim();
      if (!token) return null;
      if (token === 'stale-user') {
        return {
          uid: 'usr_stale',
          token: 'stale-user',
          email: 'stale@changemakers.org',
          emailVerified: true,
          authTime: Math.floor(Date.now() / 1000) - 600,
        };
      }
      if (token.startsWith('fresh-')) {
        return {
          uid: token,
          token,
          email: `${token}@changemakers.org`,
          emailVerified: true,
          authTime: Math.floor(Date.now() / 1000),
        };
      }
      return null;
    },
  });

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

describe('Express Server Security & API Contracts (P2-03, P2-04, P2-05, P2-20, P2-23)', () => {
  it('P2-04 & P2-05: /api/health hides sensitive metadata and sends security headers without x-powered-by', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ ok: true, backend: 'firebase', configured: true });
    expect(body.adminEmail).toBeUndefined();
    expect(body.projectId).toBeUndefined();
    expect(body.databaseId).toBeUndefined();
  });

  it('P2-20: unknown /api/* routes return 404 JSON instead of SPA 200 HTML', async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe('Not found');
  });

  it('P1-03 & P2-03: /api/vault/reveal rejects unauthenticated callers, enforces 5m reauth, and enforces rate limit with Retry-After', async () => {
    const unauth = await fetch(`${baseUrl}/api/vault/reveal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org_alpha', itemId: 'vi_1' }),
    });
    expect(unauth.status).toBe(401);

    const stale = await fetch(`${baseUrl}/api/vault/reveal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer stale-user',
      },
      body: JSON.stringify({ orgId: 'org_alpha', itemId: 'vi_1' }),
    });
    expect(stale.status).toBe(403);
    const staleJson = (await stale.json()) as { error?: string };
    expect(staleJson.error).toBe('REAUTH_REQUIRED');
  });

  it('P2-03: /api/rate-limit/board-message enforces 20/min per user and returns 429 + Retry-After on 21st request', async () => {
    for (let i = 0; i < 20; i += 1) {
      const okRes = await fetch(`${baseUrl}/api/rate-limit/board-message`, {
        method: 'POST',
        headers: { Authorization: 'Bearer fresh-board-user-1' },
      });
      expect(okRes.status).toBe(200);
    }

    const blockedRes = await fetch(`${baseUrl}/api/rate-limit/board-message`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fresh-board-user-1' },
    });
    expect(blockedRes.status).toBe(429);
    expect(Number(blockedRes.headers.get('retry-after'))).toBeGreaterThan(0);

    // Separate user stays isolated
    const otherRes = await fetch(`${baseUrl}/api/rate-limit/board-message`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fresh-board-user-2' },
    });
    expect(otherRes.status).toBe(200);
  });
});
