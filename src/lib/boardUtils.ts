import type { Board, BoardMessage, OrgRoleType } from '../types';
import { sanitizePlainText } from './sanitize';

export const DEFAULT_BOARD_NAME = '#ทั่วไป';
export const MAX_ACTIVE_BOARDS_PER_ORG = 10;
export const MAX_BOARD_MESSAGE_CHARS = 2000;
export const BOARD_RATE_LIMIT_PER_MIN = 20;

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
