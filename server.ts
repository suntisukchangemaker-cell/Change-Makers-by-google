import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
  projectId: string;
  firestoreDatabaseId?: string;
};

// Verify Firebase ID tokens using projectId only (requires no IAM role)
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const ADMIN_EMAIL = 'suntisuk.changemaker@gmail.com';

function getVaultAesKey(): Buffer {
  const raw =
    process.env.VAULT_ENCRYPTION_KEY ||
    `civichub-vault-dev-${firebaseConfig.projectId || 'local'}`;
  return crypto.createHash('sha256').update(raw).digest();
}

async function verifyBearerUser(
  req: express.Request
): Promise<{ uid: string; email?: string; emailVerified?: boolean } | null> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  if (!token) return null;

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: Boolean(decoded.email_verified),
    };
  } catch {
    return null;
  }
}

function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultAesKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptSecret(payload: string): string {
  if (!payload.startsWith('v1:')) {
    return payload;
  }
  const parts = payload.split(':');
  if (parts.length !== 4) {
    throw new Error('Invalid ciphertext envelope');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const data = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getVaultAesKey(), iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      backend: 'firebase',
      configured: Boolean(firebaseConfig.projectId),
      projectId: firebaseConfig.projectId,
      databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
      adminEmail: ADMIN_EMAIL,
    });
  });

  // Step 4: Auto Google Calendar Sync Relay (insert / patch / delete)
  app.post('/api/calendar/sync', async (req, res) => {
    const user = await verifyBearerUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const googleTokenHeader = req.headers['x-google-access-token'];
    const googleAccessToken =
      typeof googleTokenHeader === 'string' ? googleTokenHeader.trim() : '';

    if (!googleAccessToken) {
      res.status(401).json({
        error: 'GOOGLE_TOKEN_MISSING',
        calendarSyncStatus: 'failed',
      });
      return;
    }

    const body = req.body as {
      action?: 'upsert' | 'delete';
      calendarId?: string;
      eventId?: string;
      campaign?: {
        id?: string;
        title?: string;
        summary?: string;
        content?: string;
        location?: string;
        startAt?: string;
        endAt?: string;
      };
    };

    const action = body.action === 'delete' ? 'delete' : 'upsert';
    const calendarId = (body.calendarId || 'primary').trim() || 'primary';
    const existingEventId = body.eventId?.trim() || '';

    try {
      if (action === 'delete') {
        if (!existingEventId) {
          res.json({ ok: true, deleted: false, calendarSyncStatus: 'pending' });
          return;
        }
        const delUrl = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
          calendarId
        )}/events/${encodeURIComponent(existingEventId)}`;
        const delRes = await fetch(delUrl, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${googleAccessToken}` },
        });
        if (delRes.status === 401) {
          res.status(401).json({ error: 'GOOGLE_SESSION_EXPIRED', calendarSyncStatus: 'failed' });
          return;
        }
        if (!delRes.ok && delRes.status !== 404 && delRes.status !== 410) {
          const errText = await delRes.text();
          res.status(502).json({
            error: `Calendar delete failed (${delRes.status}): ${errText.slice(0, 200)}`,
            calendarSyncStatus: 'failed',
          });
          return;
        }
        res.json({ ok: true, deleted: true, googleCalendarEventId: null, calendarSyncStatus: 'pending' });
        return;
      }

      const camp = body.campaign;
      if (!camp?.title || !camp.startAt || !camp.endAt) {
        res.status(400).json({
          error: 'Campaign title, startAt, and endAt are required for Calendar sync',
          calendarSyncStatus: 'failed',
        });
        return;
      }

      const eventPayload = {
        summary: camp.title.trim().slice(0, 200),
        description: [camp.summary?.trim(), camp.content?.trim()].filter(Boolean).join('\n\n'),
        location: camp.location?.trim() || undefined,
        start: {
          dateTime: camp.startAt,
          timeZone: 'Asia/Bangkok',
        },
        end: {
          dateTime: camp.endAt,
          timeZone: 'Asia/Bangkok',
        },
      };

      const baseCalUrl = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
        calendarId
      )}/events`;

      let calRes: globalThis.Response;
      if (existingEventId) {
        calRes = await fetch(`${baseCalUrl}/${encodeURIComponent(existingEventId)}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${googleAccessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(eventPayload),
        });
        if (calRes.status === 404 || calRes.status === 410) {
          calRes = await fetch(baseCalUrl, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${googleAccessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(eventPayload),
          });
        }
      } else {
        calRes = await fetch(baseCalUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${googleAccessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(eventPayload),
        });
      }

      if (calRes.status === 401) {
        res.status(401).json({ error: 'GOOGLE_SESSION_EXPIRED', calendarSyncStatus: 'failed' });
        return;
      }

      if (!calRes.ok) {
        const errText = await calRes.text();
        res.status(502).json({
          error: `Google Calendar API (${calRes.status}): ${errText.slice(0, 200)}`,
          calendarSyncStatus: 'failed',
        });
        return;
      }

      const eventData = (await calRes.json()) as { id?: string; htmlLink?: string };
      res.json({
        ok: true,
        googleCalendarEventId: eventData.id || existingEventId,
        htmlLink: eventData.htmlLink || null,
        calendarSyncStatus: 'synced',
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Calendar sync failed',
        calendarSyncStatus: 'failed',
      });
    }
  });

  // Step 5: Vault AES-256-GCM Server Encryption & Decryption
  app.post('/api/vault/encrypt', async (req, res) => {
    const user = await verifyBearerUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const { plaintext } = req.body as { plaintext?: string };
    if (typeof plaintext !== 'string' || !plaintext.length) {
      res.status(400).json({ error: 'Plaintext required' });
      return;
    }
    res.json({ ciphertext: encryptSecret(plaintext) });
  });

  app.post('/api/vault/decrypt', async (req, res) => {
    const user = await verifyBearerUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const { ciphertext } = req.body as { ciphertext?: string };
    if (typeof ciphertext !== 'string' || !ciphertext.length) {
      res.status(400).json({ error: 'Ciphertext required' });
      return;
    }
    try {
      res.json({ plaintext: decryptSecret(ciphertext) });
    } catch {
      res.status(400).json({ error: 'Failed to decrypt payload' });
    }
  });

  app.post('/api/vault/items/:id/access', async (req, res) => {
    const user = await verifyBearerUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const { ciphertext } = req.body as { ciphertext?: string };
    if (typeof ciphertext !== 'string' || !ciphertext.length) {
      res.status(400).json({ error: 'Ciphertext required' });
      return;
    }
    try {
      res.json({ itemId: req.params.id, plaintext: decryptSecret(ciphertext) });
    } catch {
      res.status(400).json({ error: 'Failed to decrypt payload' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Change makers server running on http://localhost:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
