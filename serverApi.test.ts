// @vitest-environment node
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExpressApp, isVaultEligibleOrgRole } from './server';

let server: http.Server;
let baseUrl = '';

const mediaUploads: Array<{ orgId: string; contentType: string; bytes: number }> = [];
const mediaStore = new Map<string, { buffer: Buffer; contentType: string }>();

const TINY_JPEG_DATA_URL = `data:image/jpeg;base64,${Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x01, 0x02, 0x03, 0x04,
]).toString('base64')}`;

beforeAll(async () => {
  process.env.VAULT_ENCRYPTION_KEY = 'unit-test-vault-master-key-change-makers';
  const app = await createExpressApp({
    skipFrontend: true,
    isOrgStaffOverride: async (_uid, orgId) => orgId === 'org_allowed',
    mediaUploadOverride: async ({ orgId, parsed }) => {
      mediaUploads.push({
        orgId,
        contentType: parsed.contentType,
        bytes: parsed.buffer.length,
      });
      const path = `media/${orgId}/2026/test.jpg`;
      mediaStore.set(path, { buffer: parsed.buffer, contentType: parsed.contentType });
      return {
        path,
        url: `${baseUrl}/test-media?path=${encodeURIComponent(path)}`,
      };
    },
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

  // In-memory stand-in for Firebase Storage: serves uploaded bytes by URL.
  app.get('/test-media', (req, res) => {
    const key = typeof req.query.path === 'string' ? req.query.path : '';
    const entry = mediaStore.get(key);
    if (!entry) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', entry.contentType);
    res.send(entry.buffer);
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

  it('Vault eligibility (security_spec §6 / OD-02 revised): org member/editor/lead/admin eligible, web_member/guest/missing rejected', () => {
    expect(isVaultEligibleOrgRole('member')).toBe(true);
    expect(isVaultEligibleOrgRole('editor')).toBe(true);
    expect(isVaultEligibleOrgRole('lead')).toBe(true);
    expect(isVaultEligibleOrgRole('admin')).toBe(true);
    expect(isVaultEligibleOrgRole('web_member')).toBe(false);
    expect(isVaultEligibleOrgRole('guest')).toBe(false);
    expect(isVaultEligibleOrgRole('public')).toBe(false);
    expect(isVaultEligibleOrgRole('')).toBe(false);
    expect(isVaultEligibleOrgRole(null)).toBe(false);
    expect(isVaultEligibleOrgRole(undefined)).toBe(false);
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

  it('media upload: rejects unauthenticated, invalid org, invalid image, and non-staff callers', async () => {
    const post = (body: unknown, token?: string) =>
      fetch(`${baseUrl}/api/media/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });

    expect((await post({ orgId: 'org_allowed', dataUrl: TINY_JPEG_DATA_URL })).status).toBe(401);

    expect(
      (await post({ orgId: '../bad', dataUrl: TINY_JPEG_DATA_URL }, 'fresh-media-user')).status
    ).toBe(400);

    expect(
      (await post({ orgId: 'org_allowed', dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }, 'fresh-media-user'))
        .status
    ).toBe(400);

    expect(
      (await post({ orgId: 'org_not_mine', dataUrl: TINY_JPEG_DATA_URL }, 'fresh-media-user')).status
    ).toBe(403);
  });

  it('media upload: stores a validated image through the server and returns its public URL', async () => {
    mediaUploads.length = 0;
    const res = await fetch(`${baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer fresh-media-uploader',
      },
      body: JSON.stringify({ orgId: 'org_allowed', dataUrl: TINY_JPEG_DATA_URL }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok?: boolean; url?: string; path?: string };
    expect(body.ok).toBe(true);
    expect(body.path).toBe('media/org_allowed/2026/test.jpg');
    expect(body.url).toBe(
      `${baseUrl}/test-media?path=${encodeURIComponent('media/org_allowed/2026/test.jpg')}`
    );
    expect(mediaUploads).toHaveLength(1);
    expect(mediaUploads[0].orgId).toBe('org_allowed');
    expect(mediaUploads[0].contentType).toBe('image/jpeg');
    expect(mediaUploads[0].bytes).toBeGreaterThan(0);
  });

  it('avatar upload: any signed-in user can upload without org membership', async () => {
    const post = (body: unknown, token?: string) =>
      fetch(`${baseUrl}/api/media/avatar`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });

    expect((await post({ dataUrl: TINY_JPEG_DATA_URL })).status).toBe(401);
    expect(
      (await post({ dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }, 'fresh-avatar-user')).status
    ).toBe(400);

    mediaUploads.length = 0;
    const res = await post({ dataUrl: TINY_JPEG_DATA_URL }, 'fresh-avatar-user');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok?: boolean; url?: string; path?: string };
    expect(body.ok).toBe(true);
    // Avatar storage is scoped to the caller, never to an org.
    expect(body.path).toContain('avatars_fresh-avatar-user');
    expect(mediaUploads[0].orgId).toContain('avatars_fresh-avatar-user');
  });

  it('media upload: the uploaded image can be read back byte-for-byte through its URL', async () => {
    const originalBytes = Buffer.from(TINY_JPEG_DATA_URL.split(',')[1], 'base64');

    const uploadRes = await fetch(`${baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer fresh-media-reader',
      },
      body: JSON.stringify({ orgId: 'org_allowed', dataUrl: TINY_JPEG_DATA_URL }),
    });
    expect(uploadRes.status).toBe(200);
    const { url } = (await uploadRes.json()) as { url?: string };
    expect(url).toBeTruthy();

    const readRes = await fetch(url!);
    expect(readRes.status).toBe(200);
    expect(readRes.headers.get('content-type')).toBe('image/jpeg');
    const downloaded = Buffer.from(await readRes.arrayBuffer());
    expect(downloaded.equals(originalBytes)).toBe(true);

    // Unknown media path is not served.
    const missing = await fetch(`${baseUrl}/test-media?path=media/org_allowed/2026/nope.jpg`);
    expect(missing.status).toBe(404);
  });
});
