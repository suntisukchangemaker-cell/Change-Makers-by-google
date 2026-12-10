import type { Board, BoardMessage, OrgRoleType } from '../types';
import { sanitizePlainText } from './sanitize';

export const DEFAULT_BOARD_NAME = '#ทั่วไป';
export const MAX_ACTIVE_BOARDS_PER_ORG = 10;
export const MAX_BOARD_MESSAGE_CHARS = 2000;
export const BOARD_RATE_LIMIT_PER_MIN = 20;
export const BOARD_MESSAGE_DELETE_WINDOW_MS = 30 * 60 * 1000;
export const BOARD_MESSAGE_EDIT_WINDOW_MS = 30 * 60 * 1000;
/** Maximum pinned messages per board discussion. */
export const MAX_PINNED_MESSAGES_PER_BOARD = 10;

/**
 * Pinning is for root messages only (thread replies cannot be pinned).
 * The message author may pin/unpin their own message at any time (no
 * 30-minute window, unlike edit/delete); leads/admins may moderate pins
 * on anyone's root message.
 */
export function canPinBoardMessage(
  msg: Pick<BoardMessage, 'authorUid' | 'parentId' | 'deletedAt'> | null | undefined,
  uid: string | null,
  isLeadOrAdmin: boolean
): boolean {
  if (!msg || !uid || msg.deletedAt) return false;
  if (msg.parentId !== null) return false;
  return msg.authorUid === uid || isLeadOrAdmin;
}

/**
 * Own messages can be edited only during the first 30 minutes (FR-BOARD chat),
 * the same window as deletion. Leads/admins may moderate other people's
 * messages (delete), but they cannot rewrite someone else's words.
 */
export function canEditBoardMessage(
  msg: Pick<BoardMessage, 'authorUid' | 'createdAt' | 'deletedAt'> | null | undefined,
  uid: string | null,
  nowMs = Date.now()
): boolean {
  if (!msg || !uid || msg.deletedAt) return false;
  if (msg.authorUid !== uid) return false;
  const createdMs = Date.parse(msg.createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs <= BOARD_MESSAGE_EDIT_WINDOW_MS;
}

/**
 * Own messages can be deleted only during the first 30 minutes (FR-BOARD chat).
 * Lead/admin may still moderate someone else's message at any time, but the
 * time window also applies to their own messages.
 */
export function canDeleteBoardMessage(
  msg: Pick<BoardMessage, 'authorUid' | 'createdAt' | 'deletedAt'> | null | undefined,
  uid: string | null,
  isLeadOrAdmin: boolean,
  nowMs = Date.now()
): boolean {
  if (!msg || msg.deletedAt) return false;
  if (msg.authorUid === uid) {
    const createdMs = Date.parse(msg.createdAt);
    if (!Number.isFinite(createdMs)) return false;
    return nowMs - createdMs <= BOARD_MESSAGE_DELETE_WINDOW_MS;
  }
  return Boolean(uid) && isLeadOrAdmin;
}

export function normalizeBoardName(raw: string): string {
  const clean = sanitizePlainText(raw).replace(/\s+/g, ' ').trim();
  const stripped = clean.replace(/^#+/, '').trim();
  return stripped.toLowerCase();
}

export function formatBoardDisplayName(raw: string): string {
  const clean = sanitizePlainText(raw).replace(/\s+/g, ' ').trim();
  const stripped = clean.replace(/^#+/, '').trim();
  return stripped ? `#${stripped}` : DEFAULT_BOARD_NAME;
}

export function validateBoardInput(params: {
  name: string;
  description?: string;
  existingBoards: Board[];
  excludeBoardId?: string;
  isDefault?: boolean;
}): { valid: boolean; error?: string; normalizedName?: string; displayName?: string } {
  const displayName = formatBoardDisplayName(params.name);
  const rawWithoutHash = displayName.replace(/^#/, '');
  const normalizedName = normalizeBoardName(params.name);

  if (params.isDefault && normalizedName !== 'ทั่วไป') {
    return { valid: false, error: 'ไม่สามารถเปลี่ยนชื่อกระดาน #ทั่วไป ได้' };
  }
  if (rawWithoutHash.length < 2 || rawWithoutHash.length > 40) {
    return { valid: false, error: 'ชื่อกระดานต้องมีความยาว 2–40 ตัวอักษร' };
  }
  const desc = sanitizePlainText(params.description || '');
  if (desc.length > 150) {
    return { valid: false, error: 'คำอธิบายกระดานต้องไม่เกิน 150 ตัวอักษร' };
  }
  const duplicate = params.existingBoards.some(
    (b) =>
      b.id !== params.excludeBoardId &&
      b.normalizedName.toLowerCase() === normalizedName
  );
  if (duplicate) {
    return { valid: false, error: `มีกระดานชื่อ ${displayName} อยู่ในองค์กรแล้ว` };
  }
  return { valid: true, normalizedName, displayName };
}

export function canCreateNewBoard(
  activeCount: number,
  orgRole: OrgRoleType | null
): { allowed: boolean; reason?: string } {
  if (orgRole !== 'lead' && orgRole !== 'admin') {
    return { allowed: false, reason: 'เฉพาะ lead หรือ admin เท่านั้นที่สร้างกระดานได้' };
  }
  if (activeCount >= MAX_ACTIVE_BOARDS_PER_ORG) {
    return {
      allowed: false,
      reason: `ครบจำนวนกระดานสูงสุด (${MAX_ACTIVE_BOARDS_PER_ORG})`,
    };
  }
  return { allowed: true };
}

export function validateBoardMessageBody(raw: string): {
  valid: boolean;
  body: string;
  error?: string;
} {
  const trimmed = sanitizePlainText(raw).trim();
  if (!trimmed.length) {
    return { valid: false, body: '', error: 'กรุณาพิมพ์ข้อความก่อนส่ง' };
  }
  if (trimmed.length > MAX_BOARD_MESSAGE_CHARS) {
    return {
      valid: false,
      body: trimmed,
      error: `ข้อความต้องไม่เกิน ${MAX_BOARD_MESSAGE_CHARS.toLocaleString()} ตัวอักษร (ปัจจุบัน ${trimmed.length})`,
    };
  }
  return { valid: true, body: trimmed };
}

export function validateThreadTarget(targetMessage: BoardMessage | undefined | null): {
  valid: boolean;
  error?: string;
} {
  if (!targetMessage) {
    return { valid: false, error: 'ไม่พบข้อความต้นทาง' };
  }
  if (targetMessage.parentId !== null) {
    return {
      valid: false,
      error: 'รองรับการตอบกลับในเธรดเพียง 1 ชั้นเท่านั้น ไม่สามารถแตกเธรดซ้อนได้',
    };
  }
  return { valid: true };
}

export function computeBoardUnreadCount(
  messages: BoardMessage[],
  lastReadAt: string | undefined,
  currentUid: string | null
): number {
  const cutoff = lastReadAt ? Date.parse(lastReadAt) : 0;
  return messages.filter((m) => {
    if (m.parentId !== null) return false;
    if (m.deletedAt) return false;
    if (currentUid && m.authorUid === currentUid) return false;
    const createdMs = Date.parse(m.createdAt);
    return Number.isFinite(createdMs) && createdMs > cutoff;
  }).length;
}

export function sortBoardsForSidebar(boards: Board[]): Board[] {
  return [...boards].sort((a, b) => {
    if (a.isDefault && !b.isDefault) return -1;
    if (!a.isDefault && b.isDefault) return 1;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Builds the Firestore payload for a board message. Unlike a generic
 * stripUndefined(), null values must survive: Firestore rules require the
 * parentId key to exist even when it is null (root message).
 */
export function boardMessageWritePayload(msg: BoardMessage): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(msg)) {
    if (value !== undefined) payload[key] = value;
  }
  // Numeric copy of createdAt so Firestore rules can enforce the 30-minute
  // edit/delete window server-side (rules cannot parse ISO strings).
  const createdMs = Date.parse(msg.createdAt);
  if (Number.isFinite(createdMs)) payload.createdAtMs = createdMs;
  return payload;
}

/**
 * How a root message's thread is previewed in the chat stream: show up to
 * three replies inline, collapse anything longer into "N การตอบกลับ".
 */
export type ThreadPreview =
  | { mode: 'none' }
  | { mode: 'inline'; replies: BoardMessage[] }
  | { mode: 'collapsed'; count: number };

export function getThreadPreview(
  replyCount: number,
  loadedReplies: BoardMessage[]
): ThreadPreview {
  const count = Number.isFinite(replyCount) ? Math.max(0, Math.floor(replyCount)) : 0;
  if (count === 0) return { mode: 'none' };
  if (count <= 3 && loadedReplies.length === count) {
    return { mode: 'inline', replies: loadedReplies.slice(0, 3) };
  }
  return { mode: 'collapsed', count };
}
