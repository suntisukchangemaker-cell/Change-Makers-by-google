import { parseCampaignDateRange, toBangkokRfc3339 } from './googleCalendar';
import type { Campaign, CampaignRegistration } from '../types';

export const CANCELLATION_CUTOFF_MS = 24 * 60 * 60 * 1000;

export function generateParticipantCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `CH-${suffix}`;
}

export function generateCheckInToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase();
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.toUpperCase();
}

export function encodeCheckInQrPayload(
  campaignId: string,
  regId: string,
  participantCode: string,
  checkInToken: string
): string {
  return `CIVICHUB:${campaignId}:${regId}:${participantCode}:${checkInToken}`;
}

export interface ParsedCheckInQr {
  campaignId?: string;
  regId?: string;
  participantCode?: string;
  checkInToken?: string;
  raw: string;
}

export function decodeCheckInQrPayload(rawText: string): ParsedCheckInQr {
  const trimmed = rawText.trim();
  if (trimmed.startsWith('CIVICHUB:')) {
    const parts = trimmed.split(':');
    return {
      campaignId: parts[1] || undefined,
      regId: parts[2] || undefined,
      participantCode: parts[3] || undefined,
      checkInToken: parts[4] || undefined,
      raw: trimmed,
    };
  }
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      return {
        campaignId: typeof obj.campaignId === 'string' ? obj.campaignId : undefined,
        regId: typeof obj.uid === 'string' ? obj.uid : undefined,
        participantCode:
          typeof obj.participantCode === 'string' ? obj.participantCode : undefined,
        checkInToken: typeof obj.checkInToken === 'string' ? obj.checkInToken : undefined,
        raw: trimmed,
      };
    } catch {
      // Fall through
    }
  }
  return {
    participantCode: trimmed.toUpperCase(),
    raw: trimmed,
  };
}

export function getCampaignStartMs(campaign: Campaign): number | null {
  if (typeof campaign.eventStartAtMs === 'number' && campaign.eventStartAtMs > 0) {
    return campaign.eventStartAtMs;
  }
  const isoStart = campaign.startAt || campaign.eventStartAt;
  if (isoStart) {
    const parsed = Date.parse(isoStart);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (campaign.eventDate) {
    const parsedRange = parseCampaignDateRange(campaign.eventDate);
    const ms = Date.parse(toBangkokRfc3339(parsedRange.startDateTimeLocal));
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

export function canSelfCancelRegistration(
  campaign: Campaign,
  reg: CampaignRegistration,
  nowMs: number = Date.now()
): { allowed: boolean; reason?: string; startMs: number | null } {
  if (reg.status === 'checked_in') {
    return {
      allowed: false,
      reason: 'เช็กอินเข้าร่วมงานแล้ว ไม่สามารถยกเลิกได้',
      startMs: getCampaignStartMs(campaign),
    };
  }
  if (reg.status !== 'confirmed') {
    return {
      allowed: false,
      reason: 'รายการนี้ไม่ได้อยู่ในสถานะยืนยันสิทธิ์',
      startMs: getCampaignStartMs(campaign),
    };
  }
  const startMs = getCampaignStartMs(campaign);
  if (!startMs) {
    return { allowed: true, startMs: null };
  }
  if (nowMs > startMs - CANCELLATION_CUTOFF_MS) {
    return {
      allowed: false,
      reason: 'ไม่สามารถยกเลิกเองได้ภายใน 24 ชั่วโมง (1 วัน) ก่อนเวลาเริ่มกิจกรรม กรุณาติดต่อทีมงาน',
      startMs,
    };
  }
  return { allowed: true, startMs };
}
