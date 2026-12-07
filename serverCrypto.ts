import crypto from 'crypto';

let ephemeralDevSecret: Buffer | null = null;
let warnedDevKey = false;

function getMasterSecret(overrideSecret?: string): Buffer {
  if (overrideSecret && overrideSecret.trim().length > 0) {
    return crypto.createHash('sha256').update(overrideSecret, 'utf8').digest();
  }

  const envSecret = process.env.VAULT_ENCRYPTION_KEY?.trim();
  if (envSecret && envSecret.length > 0) {
    return crypto.createHash('sha256').update(envSecret, 'utf8').digest();
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('VAULT_ENCRYPTION_KEY environment variable is required in production');
  }

  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32);
    if (!warnedDevKey && process.env.NODE_ENV !== 'test') {
      warnedDevKey = true;
      console.warn(
        '[Vault] VAULT_ENCRYPTION_KEY is not set; using an ephemeral dev key for this process only.'
      );
    }
  }
  return ephemeralDevSecret;
}

export function deriveOrgVaultKey(
  orgId: string,
  keyVersion = 1,
  masterSecret?: string
): Buffer {
  if (!orgId || typeof orgId !== 'string') {
    throw new Error('Valid orgId is required for Vault key derivation');
  }
  if (!Number.isInteger(keyVersion) || keyVersion < 1) {
    throw new Error('Valid integer keyVersion >= 1 is required');
  }
  const ikm = getMasterSecret(masterSecret);
  const salt = Buffer.from(orgId, 'utf8');
  const info = Buffer.from(`civichub-vault-key-v${keyVersion}`, 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, 32));
}

export interface EncryptedFieldResult {
  ciphertext: string;
  iv: string;
  keyVersion: number;
}

export function encryptVaultField(
  plaintext: string,
  orgId: string,
  keyVersion = 1,
  masterSecret?: string
): EncryptedFieldResult {
  const key = deriveOrgVaultKey(orgId, keyVersion, masterSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${orgId}:v${keyVersion}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: `v2:${tag.toString('base64')}:${encrypted.toString('base64')}`,
    iv: iv.toString('base64'),
    keyVersion,
  };
}

export function decryptVaultField(
  ciphertext: string,
  ivBase64: string,
  orgId: string,
  keyVersion = 1,
  masterSecret?: string
): string {
  if (!ciphertext || typeof ciphertext !== 'string') {
    throw new Error('Ciphertext payload required');
  }
  if (ciphertext.startsWith('v2:')) {
    const parts = ciphertext.split(':');
    if (parts.length !== 3) {
      throw new Error('Malformed v2 ciphertext envelope');
    }
    const iv = Buffer.from(ivBase64, 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const data = Buffer.from(parts[2], 'base64');
    const key = deriveOrgVaultKey(orgId, keyVersion, masterSecret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`${orgId}:v${keyVersion}`, 'utf8'));
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  }

  throw new Error('Unsupported ciphertext version');
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxCount: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(maxCount: number, windowMs: number, maxKeys = 10_000) {
    this.maxCount = maxCount;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  private pruneExpired(nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    for (const [k, timestamps] of this.hits.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        this.hits.delete(k);
      } else if (fresh.length !== timestamps.length) {
        this.hits.set(k, fresh);
      }
    }
  }

  consume(key: string, nowMs = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSec: number;
  } {
    if (this.hits.size >= this.maxKeys && !this.hits.has(key)) {
      this.pruneExpired(nowMs);
      if (this.hits.size >= this.maxKeys) {
        const oldestKey = this.hits.keys().next().value;
        if (oldestKey !== undefined) this.hits.delete(oldestKey);
      }
    }

    const cutoff = nowMs - this.windowMs;
    const prev = (this.hits.get(key) || []).filter((ts) => ts > cutoff);
    if (prev.length >= this.maxCount) {
      const oldest = prev[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.hits.set(key, prev);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    prev.push(nowMs);
    this.hits.set(key, prev);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxCount - prev.length),
      retryAfterSec: 0,
    };
  }

  reset(key?: string): void {
    if (key) {
      this.hits.delete(key);
    } else {
      this.hits.clear();
    }
  }
}
