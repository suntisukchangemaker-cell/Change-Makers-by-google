import { formatDateDDMMYYYY } from './dateFormat';
import type { OrgMember, ProjectTask } from '../types';

export interface ParticipantCapacityInput {
  isUnlimited: boolean;
  rawMaxParticipants: string | number;
}

export interface ParticipantCapacityResult {
  ok: boolean;
  capacityMode: 'unlimited' | 'limited';
  maxParticipants: number;
  error?: string;
}

export interface AssigneeResolutionResult {
  assigneeIds: string[];
  assigneeNames: string[];
  /** Backward-compatible joined label (omitted when 0 assignees) */
  assigneeName?: string;
  /** Backward-compatible primary UID when single assignee (omitted when 0 or >1) */
  assigneeId?: string;
}

/**
 * Validates participant limit for ProjectTask (กิจกรรม/อีเว้นท์) & Campaign:
 * - isUnlimited === true  => capacityMode 'unlimited', maxParticipants = 0
 * - isUnlimited === false => capacityMode 'limited', requires integer >= 1 (1..N, no ceiling lock)
 */
export function validateParticipantCapacity(
  input: ParticipantCapacityInput
): ParticipantCapacityResult {
  if (input.isUnlimited) {
    return {
      ok: true,
      capacityMode: 'unlimited',
      maxParticipants: 0,
    };
  }

  const rawText =
    typeof input.rawMaxParticipants === 'number'
      ? String(input.rawMaxParticipants)
      : input.rawMaxParticipants.trim();

  if (!rawText) {
    return {
      ok: false,
      capacityMode: 'limited',
      maxParticipants: 0,
      error: 'กรุณาระบุจำนวนผู้เข้าร่วมตั้งแต่ 1 คนขึ้นไป หรือติ๊กเลือก "ไม่จำกัดผู้เข้าร่วม"',
    };
  }

  const parsed = Number(rawText);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 1) {
    return {
      ok: false,
      capacityMode: 'limited',
      maxParticipants: 0,
      error: 'จำนวนผู้เข้าร่วมต้องเป็นจำนวนเต็มตั้งแต่ 1 คนขึ้นไป (1 ถึง N)',
    };
  }

  return {
    ok: true,
    capacityMode: 'limited',
    maxParticipants: parsed,
  };
}

/**
 * Resolves 0..N assignees strictly from members belonging to the active organization.
 * Any UID not present in `orgMembers` is excluded to enforce org-scoped membership.
 */
export function resolveOrgAssignees(
  selectedUids: string[],
  orgMembers: OrgMember[]
): AssigneeResolutionResult {
  const memberByUid = new Map<string, OrgMember>();
  for (const m of orgMembers) {
    if (m.uid) memberByUid.set(m.uid, m);
  }

  const seen = new Set<string>();
  const assigneeIds: string[] = [];
  const assigneeNames: string[] = [];

  for (const uid of selectedUids) {
    if (!uid || seen.has(uid)) continue;
    const member = memberByUid.get(uid);
    if (!member) continue;
    seen.add(uid);
    assigneeIds.push(member.uid);
    assigneeNames.push((member.displayName || member.email || member.uid).slice(0, 100));
  }

  return {
    assigneeIds,
    assigneeNames,
    assigneeName: assigneeNames.length > 0 ? assigneeNames.join(', ').slice(0, 100) : undefined,
    assigneeId: assigneeIds.length === 1 ? assigneeIds[0] : undefined,
  };
}

export function toggleAssigneeUid(currentUids: string[], uid: string): string[] {
  if (!uid) return currentUids;
  if (currentUids.includes(uid)) {
    return currentUids.filter((id) => id !== uid);
  }
  return [...currentUids, uid];
}

export function getTaskAssigneeIds(task: ProjectTask): string[] {
  if (Array.isArray(task.assigneeIds)) return task.assigneeIds;
  if (task.assigneeId) return [task.assigneeId];
  return [];
}

export function getTaskAssigneeNames(task: ProjectTask): string[] {
  if (Array.isArray(task.assigneeNames)) return task.assigneeNames;
  if (task.assigneeName) return [task.assigneeName];
  return [];
}

export function formatTaskAssigneesLabel(task: ProjectTask): string {
  const names = getTaskAssigneeNames(task);
  if (names.length === 0) return 'ยังไม่มีผู้รับผิดชอบ (0 คน)';
  if (names.length === 1) return `ผู้รับผิดชอบ: ${names[0]}`;
  return `ผู้รับผิดชอบ (${names.length} คน): ${names.join(', ')}`;
}

export function formatTaskCapacityLabel(task: ProjectTask): string {
  if (task.capacityMode === 'limited' && typeof task.maxParticipants === 'number' && task.maxParticipants >= 1) {
    return `ผู้เข้าร่วม: จำกัด ${task.maxParticipants.toLocaleString('th-TH')} คน`;
  }
  return 'ผู้เข้าร่วม: ไม่จำกัด';
}

export interface ProjectEventDateValidationResult {
  ok: boolean;
  startDate?: string;
  endDate?: string;
  error?: string;
}

export function validateProjectEventDates(input: {
  startDate?: string;
  endDate?: string;
}): ProjectEventDateValidationResult {
  const cleanStart = input.startDate?.trim().slice(0, 40) || undefined;
  const cleanEnd = input.endDate?.trim().slice(0, 40) || undefined;

  if (cleanStart && cleanEnd && cleanEnd < cleanStart) {
    return {
      ok: false,
      error: 'วันสิ้นสุดต้องไม่ก่อนวันเริ่มกิจกรรม/อีเว้นท์',
    };
  }

  return {
    ok: true,
    startDate: cleanStart,
    endDate: cleanEnd,
  };
}

export function formatTaskDateRangeLabel(task: ProjectTask): string {
  const startRaw = task.startDate?.trim();
  const endRaw = task.endDate?.trim();
  const start = startRaw ? formatDateDDMMYYYY(startRaw) : '';
  const end = endRaw ? formatDateDDMMYYYY(endRaw) : '';
  if (start && end) {
    return start === end ? start : `${start} – ${end}`;
  }
  if (start) return `เริ่ม ${start}`;
  if (end) return `สิ้นสุด ${end}`;
  if (task.dueDate?.trim()) return formatDateDDMMYYYY(task.dueDate.trim());
  return '';
}

export function getSafeMeetingUrl(raw?: string): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function validateProjectEventMeetingLink(raw?: string): {
  ok: boolean;
  meetingLink?: string;
  error?: string;
} {
  const trimmed = raw?.trim() || '';
  if (!trimmed) {
    return { ok: true, meetingLink: undefined };
  }
  const safe = getSafeMeetingUrl(trimmed);
  if (!safe || safe.length > 500) {
    return {
      ok: false,
      error: 'ลิงก์ประชุมไม่ถูกต้อง กรุณาระบุ URL ที่ขึ้นต้นด้วย https:// หรือ http:// (ไม่เกิน 500 ตัวอักษร)',
    };
  }
  return { ok: true, meetingLink: safe };
}

export function validateProjectEventPricing(input: {
  pricingType?: 'free' | 'paid';
  rawFeeAmount?: string | number;
}): {
  ok: boolean;
  pricingType: 'free' | 'paid';
  feeAmount?: number;
  error?: string;
} {
  const pricingType: 'free' | 'paid' = input.pricingType === 'paid' ? 'paid' : 'free';
  if (pricingType === 'free') {
    return { ok: true, pricingType: 'free', feeAmount: undefined };
  }

  if (input.rawFeeAmount === undefined || input.rawFeeAmount === null) {
    return { ok: true, pricingType: 'paid', feeAmount: undefined };
  }

  const rawText =
    typeof input.rawFeeAmount === 'number'
      ? String(input.rawFeeAmount)
      : input.rawFeeAmount.trim();

  if (!rawText) {
    return { ok: true, pricingType: 'paid', feeAmount: undefined };
  }

  const parsed = Number(rawText);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100000) {
    return {
      ok: false,
      pricingType: 'paid',
      error: 'ค่าใช้จ่ายต้องเป็นตัวเลขระหว่าง 0 ถึง 100,000 บาท',
    };
  }

  return { ok: true, pricingType: 'paid', feeAmount: parsed };
}

export function formatTaskPricingLabel(task: ProjectTask): string {
  if (task.pricingType === 'paid') {
    if (typeof task.feeAmount === 'number' && task.feeAmount > 0) {
      return `มีค่าใช้จ่าย (${task.feeAmount.toLocaleString('th-TH')} บาท)`;
    }
    return 'มีค่าใช้จ่าย';
  }
  return 'เข้าร่วมฟรี';
}

export interface BuildProjectEventInput {
  id: string;
  projectId: string;
  title: string;
  description?: string;
  status?: ProjectTask['status'];
  priority: ProjectTask['priority'];
  selectedAssigneeUids: string[];
  orgMembers: OrgMember[];
  isUnlimitedParticipants: boolean;
  rawMaxParticipants: string | number;
  startDate?: string;
  endDate?: string;
  dueDate?: string;
  location?: string;
  meetingLink?: string;
  pricingType?: 'free' | 'paid';
  rawFeeAmount?: string | number;
  createdBy: string;
  nowIso: string;
}

export function buildProjectEventPayload(
  input: BuildProjectEventInput
): { ok: true; payload: ProjectTask } | { ok: false; error: string } {
  const cleanTitle = input.title.trim().slice(0, 180);
  if (!cleanTitle) {
    return { ok: false, error: 'กรุณาระบุชื่อกิจกรรม/อีเว้นท์' };
  }

  const cap = validateParticipantCapacity({
    isUnlimited: input.isUnlimitedParticipants,
    rawMaxParticipants: input.rawMaxParticipants,
  });
  if (!cap.ok) {
    return { ok: false, error: cap.error || 'จำนวนผู้เข้าร่วมไม่ถูกต้อง' };
  }

  const dateCheck = validateProjectEventDates({
    startDate: input.startDate,
    endDate: input.endDate,
  });
  if (!dateCheck.ok) {
    return { ok: false, error: dateCheck.error || 'ช่วงวันที่กิจกรรม/อีเว้นท์ไม่ถูกต้อง' };
  }

  const linkCheck = validateProjectEventMeetingLink(input.meetingLink);
  if (!linkCheck.ok) {
    return { ok: false, error: linkCheck.error || 'ลิงก์ประชุมไม่ถูกต้อง' };
  }

  const pricingCheck = validateProjectEventPricing({
    pricingType: input.pricingType,
    rawFeeAmount: input.rawFeeAmount,
  });
  if (!pricingCheck.ok) {
    return { ok: false, error: pricingCheck.error || 'รูปแบบค่าใช้จ่ายไม่ถูกต้อง' };
  }

  const assignees = resolveOrgAssignees(input.selectedAssigneeUids, input.orgMembers);
  const cleanDesc = input.description?.trim().slice(0, 2000);
  const cleanDue = input.dueDate?.trim().slice(0, 40) || undefined;
  const cleanLocation = input.location?.trim().slice(0, 200) || undefined;

  const payload: ProjectTask = {
    id: input.id,
    projectId: input.projectId,
    title: cleanTitle,
    ...(cleanDesc ? { description: cleanDesc } : {}),
    status: input.status || 'todo',
    priority: input.priority,
    assigneeIds: assignees.assigneeIds,
    assigneeNames: assignees.assigneeNames,
    ...(assignees.assigneeId ? { assigneeId: assignees.assigneeId } : {}),
    ...(assignees.assigneeName ? { assigneeName: assignees.assigneeName } : {}),
    capacityMode: cap.capacityMode,
    maxParticipants: cap.maxParticipants,
    ...(dateCheck.startDate ? { startDate: dateCheck.startDate } : {}),
    ...(dateCheck.endDate ? { endDate: dateCheck.endDate } : {}),
    ...(cleanDue ? { dueDate: cleanDue } : {}),
    ...(cleanLocation ? { location: cleanLocation } : {}),
    ...(linkCheck.meetingLink ? { meetingLink: linkCheck.meetingLink } : {}),
    pricingType: pricingCheck.pricingType,
    ...(pricingCheck.feeAmount !== undefined ? { feeAmount: pricingCheck.feeAmount } : {}),
    createdBy: input.createdBy,
    createdAt: input.nowIso,
    updatedAt: input.nowIso,
  };

  return { ok: true, payload };
}
