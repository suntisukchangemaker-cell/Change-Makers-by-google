import type { Board, BoardMessage } from '../types';
import { formatDateTimeDDMMYYYY, toBangkokDayKey } from './dateFormat';
import { sanitizePlainText } from './sanitize';

export const MAX_PROJECT_TITLE_LEN = 140;
export const MIN_PROJECT_TITLE_LEN = 2;
export const MAX_PROJECT_CATEGORY_LEN = 60;
export const MAX_PROJECT_DESC_LEN = 2000;
export const MAX_TASK_TITLE_LEN = 180;
export const MAX_TASK_DESC_LEN = 2000;

const TRUNCATION_SUFFIX = '\n... (ตัดทอนเนื่องจากเกิน 2,000 ตัวอักษร)';

export function truncateWithEllipsis(text: string, maxLen: number): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  if (maxLen <= 3) return clean.slice(0, maxLen);
  return `${clean.slice(0, maxLen - 3).trimEnd()}...`;
}

export function deriveTaskTitleFromMessage(body: string): string {
  const clean = sanitizePlainText(body);
  const firstLine =
    clean
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) || '';
  if (!firstLine) return 'งานจากกระดานพูดคุย';
  return truncateWithEllipsis(firstLine, MAX_TASK_TITLE_LEN);
}

export function formatChatMessageForProjectTask(params: {
  boardName: string;
  rootMessage: BoardMessage;
  replies?: BoardMessage[];
  includeReplies?: boolean;
}): { title: string; description: string } {
  const { boardName, rootMessage, replies = [], includeReplies = true } = params;
  const cleanBoardName = sanitizePlainText(boardName) || 'กระดานพูดคุย';
  const cleanAuthor = sanitizePlainText(rootMessage.authorName) || 'สมาชิก';
  const cleanBody = sanitizePlainText(rootMessage.body);
  const sentAt = formatDateTimeDDMMYYYY(rootMessage.createdAt);

  const lines: string[] = [
    `ส่งมาจากกระดาน: ${cleanBoardName}`,
    `ผู้ส่ง: ${cleanAuthor} (${sentAt})`,
    '',
    cleanBody || '(ไม่มีข้อความ)',
  ];

  if (rootMessage.links && rootMessage.links.length > 0) {
    lines.push('');
    lines.push('ลิงก์ที่แนบ:');
    for (const lk of rootMessage.links) {
      const label = sanitizePlainText(lk.title || lk.refId);
      lines.push(`- [${lk.type}] ${label}`);
    }
  }

  const activeReplies = replies
    .filter((r) => !r.deletedAt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  if (includeReplies && activeReplies.length > 0) {
    lines.push('');
    lines.push(`--- การตอบกลับในเธรด (${activeReplies.length}) ---`);
    for (const rep of activeReplies) {
      const repAuthor = sanitizePlainText(rep.authorName) || 'สมาชิก';
      const repBody = sanitizePlainText(rep.body);
      const repTime = formatDateTimeDDMMYYYY(rep.createdAt);
      lines.push(`[${repAuthor} · ${repTime}]: ${repBody}`);
    }
  }

  let description = lines.join('\n').trim();
  if (description.length > MAX_TASK_DESC_LEN) {
    const keepLen = Math.max(0, MAX_TASK_DESC_LEN - TRUNCATION_SUFFIX.length);
    description = `${description.slice(0, keepLen).trimEnd()}${TRUNCATION_SUFFIX}`;
  }

  return {
    title: deriveTaskTitleFromMessage(rootMessage.body),
    description,
  };
}

export function formatBoardTranscriptExport(params: {
  orgName: string;
  board: Board;
  messages: BoardMessage[];
  exportedAtIso?: string;
}): string {
  const { orgName, board, messages, exportedAtIso } = params;
  const cleanOrg = sanitizePlainText(orgName) || 'องค์กร';
  const cleanBoard = sanitizePlainText(board.name) || 'กระดานพูดคุย';
  const cleanDesc = board.description ? sanitizePlainText(board.description) : '';
  const exportedAt = formatDateTimeDDMMYYYY(exportedAtIso || new Date().toISOString());

  const roots = messages
    .filter((m) => m.parentId === null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const repliesByParent = new Map<string, BoardMessage[]>();
  for (const m of messages) {
    if (!m.parentId) continue;
    const list = repliesByParent.get(m.parentId) || [];
    list.push(m);
    repliesByParent.set(m.parentId, list);
  }
  for (const list of repliesByParent.values()) {
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  const lines: string[] = [
    `# บันทึกการสนทนา: ${cleanBoard}`,
    `องค์กร: ${cleanOrg}`,
    `ส่งออกเมื่อ: ${exportedAt}`,
  ];
  if (cleanDesc) {
    lines.push(`คำอธิบายกระดาน: ${cleanDesc}`);
  }
  lines.push('');

  if (roots.length === 0) {
    lines.push('(ยังไม่มีข้อความในกระดานนี้)');
    return lines.join('\n');
  }

  for (const root of roots) {
    const author = sanitizePlainText(root.authorName) || 'สมาชิก';
    const time = formatDateTimeDDMMYYYY(root.createdAt);
    const body = root.deletedAt ? '[ข้อความนี้ถูกลบ]' : sanitizePlainText(root.body);
    lines.push(`- **${author}** (${root.authorRole}) · ${time}`);
    lines.push(`  ${body.replace(/\r?\n/g, '\n  ')}`);
    if (!root.deletedAt && root.links && root.links.length > 0) {
      for (const lk of root.links) {
        lines.push(`  ลิงก์แนบ: [${lk.type}] ${sanitizePlainText(lk.title || lk.refId)}`);
      }
    }
    const reps = repliesByParent.get(root.id) || [];
    for (const rep of reps) {
      const repAuthor = sanitizePlainText(rep.authorName) || 'สมาชิก';
      const repTime = formatDateTimeDDMMYYYY(rep.createdAt);
      const repBody = rep.deletedAt ? '[ข้อความนี้ถูกลบ]' : sanitizePlainText(rep.body);
      lines.push(`  ↳ **${repAuthor}** (${repTime}): ${repBody.replace(/\r?\n/g, ' ')}`);
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd();
}

export function buildBoardExportFilename(exportedAtIso?: string): string {
  const dayKey = toBangkokDayKey(exportedAtIso || new Date().toISOString()) || 'export';
  return `chat-${dayKey}.md`;
}

export interface ChatExportValidationInput {
  targetMode: 'existing' | 'new';
  existingProjectId: string;
  newProjectTitle: string;
  newProjectCategory: string;
  newProjectDescription?: string;
  taskTitle: string;
  taskDescription: string;
  startDate?: string;
  endDate?: string;
}

export function validateChatExportTarget(input: ChatExportValidationInput): {
  valid: boolean;
  error?: string;
  cleanProjectTitle: string;
  cleanProjectCategory: string;
  cleanProjectDescription: string;
  cleanTaskTitle: string;
  cleanTaskDescription: string;
} {
  const cleanProjectTitle = sanitizePlainText(input.newProjectTitle);
  const cleanProjectCategory = sanitizePlainText(input.newProjectCategory) || 'ทั่วไป';
  const cleanProjectDescription = sanitizePlainText(input.newProjectDescription || '');
  const cleanTaskTitle = sanitizePlainText(input.taskTitle);
  const cleanTaskDescription = sanitizePlainText(input.taskDescription);

  if (input.targetMode === 'existing') {
    if (!input.existingProjectId.trim()) {
      return {
        valid: false,
        error: 'กรุณาเลือกโครงการปลายทาง หรือสลับไปสร้างโครงการใหม่',
        cleanProjectTitle,
        cleanProjectCategory,
        cleanProjectDescription,
        cleanTaskTitle,
        cleanTaskDescription,
      };
    }
  } else {
    if (
      cleanProjectTitle.length < MIN_PROJECT_TITLE_LEN ||
      cleanProjectTitle.length > MAX_PROJECT_TITLE_LEN
    ) {
      return {
        valid: false,
        error: `ชื่อโครงการต้องมีความยาว ${MIN_PROJECT_TITLE_LEN}–${MAX_PROJECT_TITLE_LEN} ตัวอักษร`,
        cleanProjectTitle,
        cleanProjectCategory,
        cleanProjectDescription,
        cleanTaskTitle,
        cleanTaskDescription,
      };
    }
    if (cleanProjectCategory.length > MAX_PROJECT_CATEGORY_LEN) {
      return {
        valid: false,
        error: `หมวดหมู่โครงการต้องไม่เกิน ${MAX_PROJECT_CATEGORY_LEN} ตัวอักษร`,
        cleanProjectTitle,
        cleanProjectCategory,
        cleanProjectDescription,
        cleanTaskTitle,
        cleanTaskDescription,
      };
    }
    if (cleanProjectDescription.length > MAX_PROJECT_DESC_LEN) {
      return {
        valid: false,
        error: `รายละเอียดโครงการต้องไม่เกิน ${MAX_PROJECT_DESC_LEN} ตัวอักษร`,
        cleanProjectTitle,
        cleanProjectCategory,
        cleanProjectDescription,
        cleanTaskTitle,
        cleanTaskDescription,
      };
    }
  }

  if (cleanTaskTitle.length < 1 || cleanTaskTitle.length > MAX_TASK_TITLE_LEN) {
    return {
      valid: false,
      error: `ชื่องานต้องมีความยาว 1–${MAX_TASK_TITLE_LEN} ตัวอักษร`,
      cleanProjectTitle,
      cleanProjectCategory,
      cleanProjectDescription,
      cleanTaskTitle,
      cleanTaskDescription,
    };
  }

  if (cleanTaskDescription.length > MAX_TASK_DESC_LEN) {
    return {
      valid: false,
      error: `รายละเอียดงานต้องไม่เกิน ${MAX_TASK_DESC_LEN} ตัวอักษร`,
      cleanProjectTitle,
      cleanProjectCategory,
      cleanProjectDescription,
      cleanTaskTitle,
      cleanTaskDescription,
    };
  }

  if (input.startDate && input.endDate && input.startDate > input.endDate) {
    return {
      valid: false,
      error: 'วันสิ้นสุดต้องไม่น้อยกว่าวันเริ่มต้น',
      cleanProjectTitle,
      cleanProjectCategory,
      cleanProjectDescription,
      cleanTaskTitle,
      cleanTaskDescription,
    };
  }

  return {
    valid: true,
    cleanProjectTitle,
    cleanProjectCategory,
    cleanProjectDescription,
    cleanTaskTitle,
    cleanTaskDescription,
  };
}
