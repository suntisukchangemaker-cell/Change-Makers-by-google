import crypto from 'crypto';

function getMasterSecret(overrideSecret?: string): Buffer {
  const raw =
    overrideSecret ||
    process.env.VAULT_ENCRYPTION_KEY ||
    'civichub-dev-vault-master-key-change-in-prod';
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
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

  constructor(maxCount: number, windowMs: number) {
    this.maxCount = maxCount;
    this.windowMs = windowMs;
  }

  consume(key: string, nowMs = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSec: number;
  } {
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
