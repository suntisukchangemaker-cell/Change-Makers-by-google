import * as kdbxweb from 'kdbxweb';
import { argon2d, argon2id } from 'hash-wasm';

let argon2Registered = false;

function ensureArgon2() {
  if (argon2Registered) return;
  kdbxweb.CryptoEngine.setArgon2Impl(
    async (
      password: ArrayBuffer,
      salt: ArrayBuffer,
      memory: number,
      iterations: number,
      length: number,
      parallelism: number,
      type: number
    ): Promise<ArrayBuffer> => {
      const fn = type === kdbxweb.CryptoEngine.Argon2TypeArgon2d ? argon2d : argon2id;
      const out = await fn({
        password: new Uint8Array(password),
        salt: new Uint8Array(salt),
        memorySize: memory,
        iterations,
        hashLength: length,
        parallelism,
        outputType: 'binary',
      });
      return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
    }
  );
  argon2Registered = true;
}

export interface ParsedKeePassEntry {
  groupName: string;
  title: string;
  username: string;
  password: string;
  url: string;
  notes: string;
  totpSecret: string;
}

function readKdbxField(entry: kdbxweb.KdbxEntry, key: string): string {
  const val = entry.fields.get(key);
  if (!val) return '';
  if (val instanceof kdbxweb.ProtectedValue) {
    return val.getText();
  }
  return String(val);
}

function collectGroupEntries(
  group: kdbxweb.KdbxGroup,
  parentPath: string,
  out: ParsedKeePassEntry[]
) {
  const name = group.name || 'Imported';
  if (name === 'Recycle Bin' || name === 'Trash') return;
  const groupPath = parentPath ? `${parentPath} / ${name}` : name;

  for (const entry of group.entries) {
    const title = readKdbxField(entry, 'Title') || 'Untitled Account';
    const username = readKdbxField(entry, 'UserName');
    const password = readKdbxField(entry, 'Password');
    const url = readKdbxField(entry, 'URL');
    const notes = readKdbxField(entry, 'Notes');
    const otpUri = readKdbxField(entry, 'otp');
    let totpSecret = '';
    if (otpUri) {
      const match = otpUri.match(/secret=([A-Z2-7]+)/i);
      totpSecret = match ? match[1].toUpperCase() : otpUri;
    }
    out.push({
      groupName: groupPath,
      title,
      username,
      password,
      url,
      notes,
      totpSecret,
    });
  }

  for (const child of group.groups) {
    collectGroupEntries(child, groupPath, out);
  }
}

export async function importKeePassFile(
  file: File,
  masterPassword: string
): Promise<ParsedKeePassEntry[]> {
  ensureArgon2();
  const credentials = new kdbxweb.Credentials(
    kdbxweb.ProtectedValue.fromString(masterPassword)
  );
  const isXml = file.name.toLowerCase().endsWith('.xml');
  const db = isXml
    ? await kdbxweb.Kdbx.loadXml(await file.text(), credentials)
    : await kdbxweb.Kdbx.load(await file.arrayBuffer(), credentials);

  const entries: ParsedKeePassEntry[] = [];
  for (const group of db.groups) {
    collectGroupEntries(group, '', entries);
  }
  return entries;
}

export async function exportKeePassFile(
  foldersWithItems: Array<{
    folderName: string;
    items: Array<{
      title: string;
      username: string;
      password: string;
      url?: string;
      notes?: string;
      totpSecret?: string;
    }>;
  }>,
  masterPassword: string,
  format: 'kdbx' | 'xml' = 'kdbx'
): Promise<Blob> {
  ensureArgon2();
  const credentials = new kdbxweb.Credentials(
    kdbxweb.ProtectedValue.fromString(masterPassword)
  );
  const db = kdbxweb.Kdbx.create(credentials, 'Change makers Vault');
  const rootGroup = db.getDefaultGroup();

  for (const folder of foldersWithItems) {
    const group = db.createGroup(rootGroup, folder.folderName);
    for (const item of folder.items) {
      const entry = db.createEntry(group);
      entry.fields.set('Title', item.title);
      entry.fields.set('UserName', item.username);
      entry.fields.set('Password', kdbxweb.ProtectedValue.fromString(item.password));
      if (item.url) entry.fields.set('URL', item.url);
      if (item.notes) entry.fields.set('Notes', item.notes);
      if (item.totpSecret) {
        entry.fields.set(
          'otp',
          kdbxweb.ProtectedValue.fromString(
            `otpauth://totp/${encodeURIComponent(item.title)}?secret=${item.totpSecret}`
          )
        );
      }
    }
  }

  if (format === 'xml') {
    const xml = await db.saveXml(true);
    return new Blob([xml], { type: 'application/xml' });
  }

  const buf = await db.save();
  return new Blob([buf], { type: 'application/octet-stream' });
}

export function generateStrongPassword(length = 18): string {
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const nums = '23456789';
  const syms = '!@#$%^&*-_=+?';
  const all = lower + upper + nums + syms;
  const randomVals = new Uint32Array(length);
  crypto.getRandomValues(randomVals);
  const chars = [
    lower[randomVals[0] % lower.length],
    upper[randomVals[1] % upper.length],
    nums[randomVals[2] % nums.length],
    syms[randomVals[3] % syms.length],
  ];
  for (let i = 4; i < length; i++) {
    chars.push(all[randomVals[i] % all.length]);
  }
  return chars.sort(() => (crypto.getRandomValues(new Uint32Array(1))[0] % 2 === 0 ? 1 : -1)).join('');
}

export function evaluatePasswordStrength(pw: string): 'weak' | 'fair' | 'strong' {
  if (pw.length < 8) return 'weak';
  let score = 0;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (score >= 3) return 'strong';
  if (score >= 2) return 'fair';
  return 'weak';
}

function base32ToBytes(base32: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

export async function generateTotpCode(secret: string): Promise<{ code: string; remainingSec: number }> {
  const step = 30;
  const epoch = Math.floor(Date.now() / 1000);
  const counter = Math.floor(epoch / step);
  const remainingSec = step - (epoch % step);

  const keyBytes = base32ToBytes(secret);
  if (keyBytes.length === 0) {
    return { code: '------', remainingSec };
  }

  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  view.setUint32(4, counter, false);

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength) as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );

  const hmac = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, counterBuf));
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = (binary % 1_000_000).toString().padStart(6, '0');
  return { code: otp, remainingSec };
}
