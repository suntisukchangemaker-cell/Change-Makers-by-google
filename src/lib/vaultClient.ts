import { doc, setDoc } from 'firebase/firestore';
import type {
  OrgMember,
  OrgRoleType,
  VaultAuditAction,
  VaultAuditLog,
  VaultFolder,
  VaultItemMeta,
} from '../types';
import { db, getFirebaseIdToken, stripUndefined } from './firebase';
import { isSafeHttpUrl, sanitizePlainText } from './sanitize';

export const VAULT_REVEAL_HIDE_SECONDS = 30;
export const VAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;

export function isRoleEligibleForVault(orgRole: OrgRoleType | null | undefined): boolean {
  return orgRole === 'member' || orgRole === 'lead' || orgRole === 'admin';
}

export function canReadVaultFolder(
  folder: VaultFolder,
  uid: string | null,
  orgRole: OrgRoleType | null | undefined
): boolean {
  if (!uid || !isRoleEligibleForVault(orgRole)) return false;
  if (folder.ownerUid === uid) return true;
  return folder.type === 'team' && folder.sharedWithUids.includes(uid);
}

export function canEditVaultFolder(
  folder: VaultFolder,
  uid: string | null,
  orgRole: OrgRoleType | null | undefined
): boolean {
  if (!uid || !isRoleEligibleForVault(orgRole)) return false;
  if (folder.ownerUid === uid) return true;
  if (orgRole === 'admin') return true;
  return (
    folder.type === 'team' &&
    folder.sharedWithUids.includes(uid) &&
    folder.sharePermissions[uid] === 'edit'
  );
}

export function canShareVaultFolder(
  folder: VaultFolder,
  orgRole: OrgRoleType | null | undefined
): boolean {
  return folder.type === 'team' && (orgRole === 'lead' || orgRole === 'admin');
}

export function validateVaultShareTarget(
  folder: VaultFolder,
  targetMember: OrgMember | undefined,
  actorOrgRole: OrgRoleType | null | undefined
): { valid: boolean; error?: string } {
  if (folder.type !== 'team') {
    return { valid: false, error: 'ไม่สามารถแชร์โฟลเดอร์ส่วนตัว (personal) ได้' };
  }
  if (actorOrgRole !== 'lead' && actorOrgRole !== 'admin') {
    return { valid: false, error: 'เฉพาะ lead หรือ admin เท่านั้นที่แชร์โฟลเดอร์ได้' };
  }
  if (!targetMember || targetMember.orgId !== folder.orgId) {
    return { valid: false, error: 'แชร์ได้เฉพาะสมาชิกในองค์กรเดียวกันเท่านั้น' };
  }
  if (targetMember.role === 'editor') {
    return { valid: false, error: 'ไม่สามารถแชร์ Vault ให้บทบาท editor ได้ (OD-02)' };
  }
  return { valid: true };
}

export function validateVaultItemInput(params: {
  title: string;
  username: string;
  url?: string;
  password: string;
  note?: string;
  requirePassword?: boolean;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const title = sanitizePlainText(params.title);
  const username = sanitizePlainText(params.username);

  if (title.length < 2 || title.length > 100) {
    errors.title = 'ชื่อรายการต้องมีความยาว 2–100 ตัวอักษร';
  }
  if (username.length > 100) {
    errors.username = 'ชื่อผู้ใช้ต้องไม่เกิน 100 ตัวอักษร';
  }
  if (params.url && params.url.trim()) {
    if (params.url.trim().length > 300 || !isSafeHttpUrl(params.url)) {
      errors.url = 'URL ต้องขึ้นต้นด้วย http:// หรือ https:// และไม่เกิน 300 ตัวอักษร';
    }
  }
  if (params.requirePassword !== false) {
    if (!params.password || params.password.length < 1 || params.password.length > 1000) {
      errors.password = 'รหัสผ่านต้องมีความยาว 1–1,000 ตัวอักษร';
    }
  } else if (params.password && params.password.length > 1000) {
    errors.password = 'รหัสผ่านต้องไม่เกิน 1,000 ตัวอักษร';
  }
  if (params.note && params.note.length > 1000) {
    errors.note = 'บันทึกเพิ่มเติมต้องไม่เกิน 1,000 ตัวอักษร';
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

/**
 * Search ONLY title, username, and url — NEVER encryptedPassword or encryptedNote (FR-VAULT-12).
 */
export function filterVaultItems(items: VaultItemMeta[], rawQuery: string): VaultItemMeta[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (item) =>
      item.title.toLowerCase().includes(q) ||
      item.username.toLowerCase().includes(q) ||
      (item.url || '').toLowerCase().includes(q)
  );
}

export function isItemRestorable(item: VaultItemMeta, nowMs = Date.now()): boolean {
  if (!item.deletedAt) return false;
  const deletedMs = Date.parse(item.deletedAt);
  if (!Number.isFinite(deletedMs)) return false;
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  return nowMs - deletedMs <= thirtyDaysMs;
}

export async function writeVaultAuditLog(params: {
  orgId: string;
  actorUid: string;
  actorName: string;
  action: VaultAuditAction;
  result: 'success' | 'denied';
  itemId?: string;
  folderId?: string;
  itemTitle?: string;
  targetUid?: string;
  detail?: string;
}): Promise<string> {
  const id = `vlog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const payload: VaultAuditLog = {
    id,
    orgId: params.orgId,
    actorUid: params.actorUid,
    actorName: sanitizePlainText(params.actorName) || params.actorUid,
    action: params.action,
    result: params.result,
    ...(params.itemId ? { itemId: params.itemId } : {}),
    ...(params.folderId ? { folderId: params.folderId } : {}),
    ...(params.itemTitle ? { itemTitle: sanitizePlainText(params.itemTitle).slice(0, 120) } : {}),
    ...(params.targetUid ? { targetUid: params.targetUid } : {}),
    ...(params.detail ? { detail: sanitizePlainText(params.detail).slice(0, 300) } : {}),
    createdAt: new Date().toISOString(),
  };

  await setDoc(doc(db, 'vault_audit_logs', id), stripUndefined(payload as unknown as Record<string, unknown>));
  return id;
}

export async function encryptVaultSecretApi(params: {
  orgId: string;
  password: string;
  note?: string;
  keyVersion?: number;
}): Promise<{
  encryptedPassword: string;
  iv: string;
  keyVersion: number;
  encryptedNote?: string;
  noteIv?: string;
}> {
  const token = await getFirebaseIdToken();
  if (!token) throw new Error('กรุณาเข้าสู่ระบบก่อนใช้งาน Vault');

  const res = await fetch('/api/vault/encrypt', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    encryptedPassword?: string;
    iv?: string;
    keyVersion?: number;
    encryptedNote?: string;
    noteIv?: string;
    error?: string;
  };
  if (!res.ok || !data.encryptedPassword || !data.iv) {
    throw new Error(data.error || 'ไม่สามารถเข้ารหัสข้อมูลได้');
  }
  return {
    encryptedPassword: data.encryptedPassword,
    iv: data.iv,
    keyVersion: data.keyVersion || params.keyVersion || 1,
    ...(data.encryptedNote ? { encryptedNote: data.encryptedNote, noteIv: data.noteIv } : {}),
  };
}

export class VaultReauthError extends Error {
  constructor(message = 'REAUTH_REQUIRED') {
    super(message);
    this.name = 'VaultReauthError';
  }
}

export class VaultRateLimitError extends Error {
  retryAfterSec: number;
  constructor(retryAfterSec: number, message: string) {
    super(message);
    this.name = 'VaultRateLimitError';
    this.retryAfterSec = retryAfterSec;
  }
}

/**
 * Fail-closed reveal: ALWAYS records reveal audit log FIRST; if logging fails, aborts immediately (TC-VAULT-07).
 */
export async function revealVaultSecretFailClosed(params: {
  orgId: string;
  itemId: string;
  folderId: string;
  itemTitle: string;
  actorUid: string;
  actorName: string;
  encryptedPassword: string;
  iv: string;
  keyVersion: number;
  encryptedNote?: string;
  noteIv?: string;
  auditAction?: 'reveal' | 'copy';
  auditWriter?: typeof writeVaultAuditLog;
}): Promise<{ password: string; note?: string }> {
  const token = await getFirebaseIdToken();
  if (!token) throw new Error('กรุณาเข้าสู่ระบบก่อนเปิดดูรหัสผ่าน');

  const logger = params.auditWriter || writeVaultAuditLog;
  let auditLogId: string;
  try {
    auditLogId = await logger({
      orgId: params.orgId,
      actorUid: params.actorUid,
      actorName: params.actorName,
      action: params.auditAction || 'reveal',
      result: 'success',
      itemId: params.itemId,
      folderId: params.folderId,
      itemTitle: params.itemTitle,
    });
  } catch {
    throw new Error('ไม่สามารถบันทึก Audit Log ได้ จึงระงับการเปิดดูรหัสผ่าน (Fail-Closed)');
  }

  const res = await fetch('/api/vault/reveal', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      orgId: params.orgId,
      itemId: params.itemId,
      auditLogId,
      encryptedPassword: params.encryptedPassword,
      iv: params.iv,
      keyVersion: params.keyVersion,
      encryptedNote: params.encryptedNote,
      noteIv: params.noteIv,
    }),
  });

  const data = (await res.json()) as {
    password?: string;
    note?: string;
    error?: string;
    message?: string;
    retryAfterSec?: number;
  };

  if (res.status === 403 && data.error === 'REAUTH_REQUIRED') {
    throw new VaultReauthError(data.message || 'กรุณายืนยันตัวตนซ้ำ');
  }

  if (res.status === 429 && data.error === 'RATE_LIMITED') {
    await logger({
      orgId: params.orgId,
      actorUid: params.actorUid,
      actorName: params.actorName,
      action: 'access_denied',
      result: 'denied',
      itemId: params.itemId,
      folderId: params.folderId,
      itemTitle: params.itemTitle,
      detail: 'Rate limit exceeded (10 reveals/min)',
    }).catch(() => undefined);
    throw new VaultRateLimitError(
      data.retryAfterSec || 60,
      data.message || 'เปิดดูรหัสผ่านเกินกำหนด 10 ครั้งต่อนาที กรุณารอสักครู่'
    );
  }

  if (!res.ok || typeof data.password !== 'string') {
    throw new Error(data.message || data.error || 'ไม่สามารถถอดรหัสรหัสผ่านได้');
  }

  return { password: data.password, note: data.note };
}

