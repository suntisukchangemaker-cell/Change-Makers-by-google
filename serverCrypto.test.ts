import { describe, expect, it } from 'vitest';
import {
  SlidingWindowRateLimiter,
  decryptVaultField,
  encryptVaultField,
} from './serverCrypto';

describe('Vault Server Crypto & Rate Limiting (SRS SEC-VAULT & NFR-10)', () => {
  it('TC-VAULT-04: generates unique 12-byte IV and ciphertext even for identical plaintext', () => {
    const a = encryptVaultField('SuperSecret!2026', 'org_alpha', 1);
    const b = encryptVaultField('SuperSecret!2026', 'org_alpha', 1);

    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.ciphertext.startsWith('v2:')).toBe(true);
    expect(decryptVaultField(a.ciphertext, a.iv, 'org_alpha', 1)).toBe('SuperSecret!2026');
    expect(decryptVaultField(b.ciphertext, b.iv, 'org_alpha', 1)).toBe('SuperSecret!2026');
  });

  it('enforces per-org HKDF key isolation (org_alpha cannot decrypt org_beta)', () => {
    const encrypted = encryptVaultField('AlphaOnlySecret', 'org_alpha', 1);
    expect(() => decryptVaultField(encrypted.ciphertext, encrypted.iv, 'org_beta', 1)).toThrow();
  });

  it('TC-VAULT-10: limits Vault reveal calls to 10/min per user (blocks 11th)', () => {
    const limiter = new SlidingWindowRateLimiter(10, 60_000);
    const baseMs = 1_700_000_000_000;

    for (let i = 0; i < 10; i += 1) {
      expect(limiter.consume('uid_1', baseMs + i * 100).allowed).toBe(true);
    }
    const eleventh = limiter.consume('uid_1', baseMs + 5_000);
    expect(eleventh.allowed).toBe(false);
    expect(eleventh.retryAfterSec).toBeGreaterThan(0);

    // Other user unaffected & window clears after 60s
    expect(limiter.consume('uid_2', baseMs + 5_000).allowed).toBe(true);
    expect(limiter.consume('uid_1', baseMs + 61_000).allowed).toBe(true);
  });

  it('TC-BOARD-13: limits board messages to 20/min per user (blocks 21st)', () => {
    const limiter = new SlidingWindowRateLimiter(20, 60_000);
    const baseMs = 1_700_000_000_000;

    for (let i = 0; i < 20; i += 1) {
      expect(limiter.consume('usr_04', baseMs + i * 50).allowed).toBe(true);
    }
    const twentyFirst = limiter.consume('usr_04', baseMs + 2_000);
    expect(twentyFirst.allowed).toBe(false);
  });

  it('P1-04: fails closed in production when VAULT_ENCRYPTION_KEY is unset and succeeds when configured', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevKey = process.env.VAULT_ENCRYPTION_KEY;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.VAULT_ENCRYPTION_KEY;
      expect(() => encryptVaultField('Secret123', 'org_alpha', 1)).toThrow(
        /VAULT_ENCRYPTION_KEY/
      );

      process.env.VAULT_ENCRYPTION_KEY = 'prod-test-strong-secret-key';
      const enc = encryptVaultField('Secret123', 'org_alpha', 1);
      expect(decryptVaultField(enc.ciphertext, enc.iv, 'org_alpha', 1)).toBe('Secret123');
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevKey === undefined) delete process.env.VAULT_ENCRYPTION_KEY;
      else process.env.VAULT_ENCRYPTION_KEY = prevKey;
    }
  });
});
