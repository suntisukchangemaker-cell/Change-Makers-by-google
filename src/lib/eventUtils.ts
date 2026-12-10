import type { CivicEvent, EventRegistration, OrgRoleType } from '../types';
import { formatDateTimeDDMMYYYY, formatThaiShortDateTime } from './dateFormat';
import { isSafeHttpUrl, sanitizePlainText } from './sanitize';

export type EventPhase =
  | 'upcoming_open'
  | 'open'
  | 'full'
  | 'closed'
  | 'cancelled'
  | 'ended'
  | 'draft';

/** Current PDPA consent text version. Bump when the consent text changes. */
export const PDPA_CONSENT_VERSION = '2026-12-v1';

export interface EventPhaseInfo {
  phase: EventPhase;
  canRegister: boolean;
  badgeText: string;
  reason?: string;
}

/**
 * activeCount comes from Firestore and can be missing or corrupt; never let a
 * NaN seat count pass a capacity check.
 */
export function getSafeActiveCount(event: Pick<CivicEvent, 'activeCount'>): number {
  const value = Number(event.activeCount);
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/** capacity <= 0 (or missing) means the event has no seat limit. */
export function hasUnlimitedCapacity(event: Pick<CivicEvent, 'capacity'>): boolean {
  const value = Number(event.capacity);
  return !Number.isFinite(value) || value <= 0;
}

/** Participation fee in THB; a missing, invalid or negative value means free. */
export function getEventFee(event: Pick<CivicEvent, 'feeTHB'>): number {
  const value = Number(event.feeTHB ?? 0);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function formatThaiBaht(amount: number): string {
  return `${Math.max(0, Math.floor(amount)).toLocaleString('th-TH')} บาท`;
}

/** CTA wording: paid events say "ลงทะเบียน", free events say "ลงทะเบียนฟรี". */
export function getRegisterCtaLabel(event: Pick<CivicEvent, 'feeTHB'>): string {
  return getEventFee(event) > 0 ? 'ลงทะเบียน' : 'ลงทะเบียนฟรี';
}

/** Seat line used on cards and detail pages. */
export function formatSeatSummary(event: Pick<CivicEvent, 'capacity' | 'activeCount'>): string {
  if (hasUnlimitedCapacity(event)) return 'ไม่จำกัดที่นั่ง';
  const remaining = Math.max(0, Math.floor(Number(event.capacity)) - getSafeActiveCount(event));
  return `เหลือ ${remaining}/${Math.floor(Number(event.capacity))} ที่นั่ง`;
}

export function getEventPhase(event: CivicEvent, nowMs = Date.now()): EventPhaseInfo {
  if (event.flowStage === 'draft') {
    return {
      phase: 'draft',
      canRegister: false,
      badgeText: 'ร่าง',
      reason: 'กิจกรรมนี้ยังไม่เปิดให้ลงทะเบียน (อยู่ระหว่างจัดเตรียม)',
    };
  }
  if (event.status === 'cancelled') {
    return {
      phase: 'cancelled',
      canRegister: false,
      badgeText: 'ยกเลิก',
      reason: event.cancelReason
        ? `กิจกรรมถูกยกเลิก: ${event.cancelReason}`
        : 'กิจกรรมนี้ถูกยกเลิกแล้ว',
    };
  }
  const endMs = event.endAtMs ?? Date.parse(event.endAt);
  if (Number.isFinite(endMs) && nowMs > endMs) {
    return {
      phase: 'ended',
      canRegister: false,
      badgeText: 'สิ้นสุดแล้ว',
      reason: 'กิจกรรมนี้สิ้นสุดลงแล้ว',
    };
  }
  const openMs = event.registrationOpenAtMs ?? Date.parse(event.registrationOpenAt);
  if (Number.isFinite(openMs) && nowMs < openMs) {
    return {
      phase: 'upcoming_open',
      canRegister: false,
      badgeText: 'ยังไม่เปิดรับ',
      reason: `จะเปิดรับลงทะเบียนวันที่ ${formatThaiShortDateTime(event.registrationOpenAt)}`,
    };
  }
  const closeMs = event.registrationCloseAtMs ?? Date.parse(event.registrationCloseAt);
  if (Number.isFinite(closeMs) && nowMs > closeMs) {
    return {
      phase: 'closed',
      canRegister: false,
      badgeText: 'ปิดรับ',
      reason: `ปิดรับลงทะเบียนเมื่อ ${formatThaiShortDateTime(event.registrationCloseAt)}`,
    };
  }
  if (!hasUnlimitedCapacity(event) && getSafeActiveCount(event) >= event.capacity) {
    return {
      phase: 'full',
      canRegister: false,
      badgeText: 'ที่นั่งเต็ม',
      reason: 'ที่นั่งเต็มแล้ว',
    };
  }
  return {
    phase: 'open',
    canRegister: true,
    badgeText: 'เปิดรับลงทะเบียน',
  };
}

export function validateEventInput(params: {
  title: string;
  description?: string;
  startAt: string;
  endAt: string;
  venueName: string;
  venueAddress?: string;
  mapUrl?: string;
  capacity: number;
  feeTHB?: number;
  registrationOpenAt: string;
  registrationCloseAt: string;
  staffUids: string[];
  existingActiveCount?: number;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const title = sanitizePlainText(params.title);
  const venue = sanitizePlainText(params.venueName);
  const desc = sanitizePlainText(params.description || '');
  const addr = sanitizePlainText(params.venueAddress || '');

  if (title.length < 5 || title.length > 140) {
    errors.title = 'ชื่อกิจกรรมต้องมีความยาว 5–140 ตัวอักษร';
  }
  if (desc.length > 5000) {
    errors.description = 'คำอธิบายต้องไม่เกิน 5,000 ตัวอักษร';
  }
  if (venue.length < 2 || venue.length > 120) {
    errors.venueName = 'ชื่อสถานที่ต้องมีความยาว 2–120 ตัวอักษร';
  }
  if (addr.length > 200) {
    errors.venueAddress = 'ที่อยู่ต้องไม่เกิน 200 ตัวอักษร';
  }
  if (params.mapUrl && params.mapUrl.trim() && !isSafeHttpUrl(params.mapUrl)) {
    errors.mapUrl = 'ลิงก์แผนที่ต้องขึ้นต้นด้วย http:// หรือ https://';
  }
  if (
    !Number.isInteger(params.capacity) ||
    params.capacity < 0 ||
    params.capacity > 5000
  ) {
    errors.capacity = 'จำนวนที่นั่งต้องเป็นจำนวนเต็ม 0–5,000 (0 = ไม่จำกัด)';
  } else if (
    params.capacity > 0 &&
    typeof params.existingActiveCount === 'number' &&
    Number.isFinite(params.existingActiveCount) &&
    params.capacity < params.existingActiveCount
  ) {
    errors.capacity = `ห้ามลดโควตาต่ำกว่าผู้ลงทะเบียนปัจจุบัน (${params.existingActiveCount} คน)`;
  }

  const fee = params.feeTHB ?? 0;
  if (!Number.isInteger(fee) || fee < 0 || fee > 1_000_000) {
    errors.feeTHB = 'ค่าเข้าร่วมต้องเป็นจำนวนเต็ม 0–1,000,000 บาท (0 = ฟรี)';
  }

  const staffUids = Array.isArray(params.staffUids) ? params.staffUids : [];
  if (staffUids.length > 50) {
    errors.staffUids = 'ผู้รับผิดชอบต้องไม่เกิน 50 คน';
  } else if (
    new Set(staffUids).size !== staffUids.length ||
    staffUids.some((uid) => !uid.trim())
  ) {
    errors.staffUids = 'รายชื่อผู้รับผิดชอบไม่ถูกต้อง';
  }

  const startMs = Date.parse(params.startAt);
  const endMs = Date.parse(params.endAt);
  const openMs = Date.parse(params.registrationOpenAt);
  const closeMs = Date.parse(params.registrationCloseAt);

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    errors.schedule = 'กรุณาระบุวัน-เวลาเริ่มและสิ้นสุดให้ถูกต้อง';
  } else if (endMs <= startMs) {
    errors.schedule = 'เวลาสิ้นสุด (endAt) ต้องอยู่หลังเวลาเริ่มต้น (startAt)';
  }

  if (!Number.isFinite(openMs) || !Number.isFinite(closeMs)) {
    errors.registrationWindow = 'กรุณาระบุช่วงเวลาเปิด-ปิดรับลงทะเบียนให้ถูกต้อง';
  } else {
    if (closeMs < openMs) {
      errors.registrationWindow = 'เวลาปิดรับต้องไม่ก่อนเวลาเปิดรับลงทะเบียน';
    }
    if (Number.isFinite(startMs) && closeMs > startMs) {
      errors.registrationWindow = 'เวลาปิดรับลงทะเบียนต้องไม่เกินเวลาเริ่มกิจกรรม';
    }
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

/**
 * Full-text haystack for an event card on the news feed: title, description,
 * venue info and tags. Mirrors buildPostSearchText for posts.
 */
export function buildEventSearchText(event: CivicEvent): string {
  const parts: string[] = [
    event.title,
    event.description || '',
    event.venueName,
    event.venueAddress || '',
    ...(event.tags || []),
  ];
  return parts.join(' ').toLowerCase();
}

export function canViewEvent(
  event: CivicEvent,
  uid: string | null,
  orgRoleInEventOrg: OrgRoleType | null
): boolean {
  if (event.flowStage === 'public') return true;
  if (event.flowStage === 'members_portal') return Boolean(uid);
  if (event.flowStage === 'org_members') {
    return Boolean(orgRoleInEventOrg && orgRoleInEventOrg !== 'web_member');
  }
  // draft
  return Boolean(
    uid &&
      (event.createdByUid === uid ||
        orgRoleInEventOrg === 'editor' ||
        orgRoleInEventOrg === 'lead' ||
        orgRoleInEventOrg === 'admin')
  );
}

export function canSelfCancelRegistration(
  event: CivicEvent,
  reg: EventRegistration | undefined | null,
  nowMs = Date.now()
): { allowed: boolean; reason?: string } {
  if (!reg || reg.status !== 'registered') {
    return { allowed: false, reason: 'ไม่พบสถานะการลงทะเบียนที่ยกเลิกได้' };
  }
  const startMs = event.startAtMs ?? Date.parse(event.startAt);
  if (Number.isFinite(startMs) && nowMs > startMs) {
    return { allowed: false, reason: 'ไม่สามารถยกเลิกได้หลังจากกิจกรรมเริ่มแล้ว' };
  }
  return { allowed: true };
}

export function isWithinCheckInWindow(
  event: CivicEvent,
  nowMs = Date.now()
): { allowed: boolean; reason?: string } {
  const startMs = event.startAtMs ?? Date.parse(event.startAt);
  const endMs = event.endAtMs ?? Date.parse(event.endAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return { allowed: false, reason: 'ไม่พบกำหนดการเวลาของกิจกรรม' };
  }
  const twoHoursBefore = startMs - 2 * 60 * 60 * 1000;
  if (nowMs < twoHoursBefore) {
    return {
      allowed: false,
      reason: `เช็กอินได้ตั้งแต่ 2 ชั่วโมงก่อนเริ่มงาน (${formatThaiShortDateTime(twoHoursBefore)})`,
    };
  }
  if (nowMs > endMs) {
    return { allowed: false, reason: 'สิ้นสุดช่วงเวลาเช็กอินของกิจกรรมนี้แล้ว' };
  }
  return { allowed: true };
}

export function canUserStaffCheckIn(
  event: CivicEvent,
  uid: string | null,
  orgRoleInEventOrg: OrgRoleType | null
): boolean {
  if (!uid) return false;
  // Every org member can work the on-site check-in desk; the responsible
  // staff list can add people from outside the org membership.
  if (orgRoleInEventOrg && orgRoleInEventOrg !== 'web_member') return true;
  return event.staffUids.includes(uid);
}

export function generateOpaqueQrToken(eventId: string): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `CMK-${eventId.slice(0, 6)}-${hex}`.toUpperCase();
}

export function parseScannedQrToken(
  rawText: string,
  expectedEventId: string
): { valid: boolean; token?: string; error?: string } {
  const trimmed = rawText.trim();
  if (!trimmed) return { valid: false, error: 'QR Code ว่างเปล่า' };
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { eventId?: string; qrToken?: string };
      if (parsed.eventId && parsed.eventId !== expectedEventId) {
        return { valid: false, error: 'QR Code นี้เป็นของกิจกรรมอื่น' };
      }
      if (parsed.qrToken && typeof parsed.qrToken === 'string') {
        return { valid: true, token: parsed.qrToken.trim() };
      }
    } catch {
      return { valid: false, error: 'รูปแบบ QR Code ไม่ถูกต้อง' };
    }
  }
  return { valid: true, token: trimmed };
}

/** Live profile/contact fields looked up for the check-in desk search. */
export interface RegistrationSearchContact {
  firstName?: string;
  middleName?: string;
  lastName?: string;
  displayName?: string;
  phone?: string;
  lineContactId?: string;
  lineUserId?: string;
  email?: string;
  contactEmail?: string;
}

const digitsOnly = (v: string) => v.replace(/\D/g, '');

/**
 * Check-in desk search: matches the check-in code (qrToken), first/middle/
 * last name, display name, phone, LINE ID and email — from the registration
 * snapshot taken at register time and from the live profile/contact lookup.
 * Phone matching ignores spaces and dashes (typed "081-234" finds "081234").
 */
export function registrationMatchesSearch(
  reg: EventRegistration,
  contact: RegistrationSearchContact | undefined,
  term: string
): boolean {
  const needle = term.trim().toLowerCase();
  if (!needle) return true;
  const fields = [
    reg.qrToken,
    reg.uid,
    reg.displayName,
    reg.firstName,
    reg.middleName,
    reg.lastName,
    reg.phone,
    reg.lineContactId,
    reg.contactEmail,
    reg.email,
    contact?.firstName,
    contact?.middleName,
    contact?.lastName,
    contact?.displayName,
    contact?.phone,
    contact?.lineContactId,
    contact?.lineUserId,
    contact?.email,
    contact?.contactEmail,
  ];
  if (fields.some((f) => typeof f === 'string' && f.toLowerCase().includes(needle))) return true;
  const needleDigits = digitsOnly(needle);
  if (needleDigits.length >= 3) {
    return fields.some(
      (f) => typeof f === 'string' && digitsOnly(f).includes(needleDigits)
    );
  }
  return false;
}

function toUtcCompactFormat(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(
    d.getUTCHours()
  )}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

export function buildGoogleCalendarUrl(event: CivicEvent): string {
  const startUtc = toUtcCompactFormat(event.startAt);
  const endUtc = toUtcCompactFormat(event.endAt);
  const location = [event.venueName, event.venueAddress].filter(Boolean).join(', ');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${startUtc}/${endUtc}`,
    details: event.description || event.title,
    location,
    ctz: 'Asia/Bangkok',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function buildIcsContent(event: CivicEvent): string {
  const startUtc = toUtcCompactFormat(event.startAt);
  const endUtc = toUtcCompactFormat(event.endAt);
  const stamp = toUtcCompactFormat(new Date().toISOString());
  const location = [event.venueName, event.venueAddress].filter(Boolean).join(', ');
  const esc = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Change makers//CivicHub MICE//TH',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${event.id}@changemakers.local`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${startUtc}`,
    `DTEND:${endUtc}`,
    `SUMMARY:${esc(event.title)}`,
    `LOCATION:${esc(location)}`,
    `DESCRIPTION:${esc(event.description || event.title)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

export function buildRegistrationsCsv(
  registrations: EventRegistration[],
  _eventTitle: string
): string {
  const header = ['ชื่อผู้ลงทะเบียน', 'สถานะ', 'เวลาลงทะเบียน', 'เวลาเช็กอิน'];
  const statusMap: Record<EventRegistration['status'], string> = {
    registered: 'ลงทะเบียนแล้ว',
    checked_in: 'เช็กอินแล้ว',
    cancelled: 'ยกเลิกแล้ว',
  };
  const csvEsc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const rows = registrations.map((r) => [
    csvEsc(r.displayName || r.uid),
    csvEsc(statusMap[r.status] || r.status),
    csvEsc(formatDateTimeDDMMYYYY(r.createdAt)),
    csvEsc(r.checkedInAt ? formatDateTimeDDMMYYYY(r.checkedInAt) : '-'),
  ]);
  return '\uFEFF' + [header.map(csvEsc).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
}
