import dotenv from 'dotenv';
import express from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  decryptVaultField,
  encryptVaultField,
  SlidingWindowRateLimiter,
} from './serverCrypto.ts';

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
const REAUTH_MAX_AGE_SECONDS = 300; // 5 minutes per FR-VAULT-06

// Rate limiters per SRS: Vault reveal = 10/min, Board message = 20/min
const vaultRevealLimiter = new SlidingWindowRateLimiter(10, 60_000);
const boardMessageLimiter = new SlidingWindowRateLimiter(20, 60_000);

async function verifyBearerUser(req: express.Request): Promise<{
  uid: string;
  email?: string;
  emailVerified?: boolean;
  authTime?: number;
} | null> {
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
      authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time : undefined,
    };
  } catch {
    return null;
  }
}

function setNoStoreHeaders(res: express.Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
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

  // Vault: Per-org AES-256-GCM encryption (unique 12-byte IV per field)
  app.post('/api/vault/encrypt', async (req, res) => {
    setNoStoreHeaders(res);
    const user = await verifyBearerUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const { orgId, password, note, keyVersion } = req.body as {
      orgId?: string;
      password?: string;
      note?: string;
      keyVersion?: number;
    };

    if (!orgId || typeof orgId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(orgId)) {
      res.status(400).json({ error: 'Valid orgId is required' });
      return;
    }
    if (typeof password !== 'string' || password.length < 1 || password.length > 1000) {
      res.status(400).json({ error: 'Password must be 1-1000 characters' });
      return;
    }
    if (note !== undefined && (typeof note !== 'string' || note.length > 1000)) {
      res.status(400).json({ error: 'Note must not exceed 1000 characters' });
      return;
    }

    const version =
      typeof keyVersion === 'number' && Number.isInteger(keyVersion) && keyVersion >= 1
        ? keyVersion
        : 1;

    try {
      const pwEnc = encryptVaultField(password, orgId, version);
      const noteEnc =
        note && note.length > 0 ? encryptVaultField(note, orgId, version) : undefined;

      res.json({
        encryptedPassword: pwEnc.ciphertext,
        iv: pwEnc.iv,
        keyVersion: version,
        ...(noteEnc ? { encryptedNote: noteEnc.ciphertext, noteIv: noteEnc.iv } : {}),
      });
    } catch {
      res.status(500).json({ error: 'Encryption failed' });
    }
  });

  // Vault: Reveal secret (Re-auth <= 5 min, 10/min rate limit, Cache-Control: no-store)
  app.post('/api/vault/reveal', async (req, res) => {
    setNoStoreHeaders(res);
    const user = await verifyBearerUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const {
      orgId,
      itemId,
      auditLogId,
      encryptedPassword,
      iv,
      keyVersion,
      encryptedNote,
      noteIv,
    } = req.body as {
      orgId?: string;
      itemId?: string;
      auditLogId?: string;
      encryptedPassword?: string;
      iv?: string;
      keyVersion?: number;
      encryptedNote?: string;
      noteIv?: string;
    };

    if (!auditLogId || typeof auditLogId !== 'string') {
      res.status(400).json({ error: 'AUDIT_LOG_REQUIRED' });
      return;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof user.authTime !== 'number' || nowSec - user.authTime > REAUTH_MAX_AGE_SECONDS) {
      res.status(403).json({
        error: 'REAUTH_REQUIRED',
        message: 'กรุณายืนยันตัวตนซ้ำก่อนเปิดดูรหัสผ่าน (เซสชันเกิน 5 นาที)',
      });
      return;
    }

    const limitResult = vaultRevealLimiter.consume(user.uid);
    if (!limitResult.allowed) {
      res.status(429).json({
        error: 'RATE_LIMITED',
        retryAfterSec: limitResult.retryAfterSec,
        message: `เปิดดูรหัสผ่านเกิน 10 ครั้งต่อนาที กรุณารอ ${limitResult.retryAfterSec} วินาที`,
      });
      return;
    }

    if (
      !orgId ||
      !itemId ||
      typeof encryptedPassword !== 'string' ||
      typeof iv !== 'string'
    ) {
      res.status(400).json({ error: 'Missing required Vault reveal parameters' });
      return;
    }

    const version =
      typeof keyVersion === 'number' && Number.isInteger(keyVersion) && keyVersion >= 1
        ? keyVersion
        : 1;

    try {
      const password = decryptVaultField(encryptedPassword, iv, orgId, version);
      const note =
        encryptedNote && noteIv
          ? decryptVaultField(encryptedNote, noteIv, orgId, version)
          : undefined;
      res.json({
        itemId,
        password,
        ...(note !== undefined ? { note } : {}),
        remainingInWindow: limitResult.remaining,
      });
    } catch {
      res.status(400).json({ error: 'DECRYPT_FAILED' });
    }
  });

  // CMS Board: Message rate limiter (20 messages / min / user per FR-BOARD-15)
  app.post('/api/rate-limit/board-message', async (req, res) => {
    const user = await verifyBearerUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const result = boardMessageLimiter.consume(user.uid);
    if (!result.allowed) {
      res.status(429).json({
        error: 'RATE_LIMITED',
        retryAfterSec: result.retryAfterSec,
        message: `ส่งข้อความเกิน 20 ข้อความต่อนาที กรุณารอ ${result.retryAfterSec} วินาที`,
      });
      return;
    }
    res.json({ ok: true, remaining: result.remaining });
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

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Change makers server running on http://localhost:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
