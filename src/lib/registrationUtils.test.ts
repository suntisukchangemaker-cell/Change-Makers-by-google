import { describe, expect, it } from 'vitest';
import {
  CANCELLATION_CUTOFF_MS,
  canSelfCancelRegistration,
  decodeCheckInQrPayload,
  encodeCheckInQrPayload,
  generateCheckInToken,
  generateParticipantCode,
} from './registrationUtils';
import type { Campaign, CampaignRegistration } from '../types';

const BASE_CAMPAIGN: Campaign = {
  id: 'camp_test_1',
  sourceProjectId: 'proj_1',
  title: 'กิจกรรมทดสอบรับสมัคร',
  summary: 'สรุปกิจกรรม',
  pricingType: 'free',
  feeAmount: 0,
  capacityMode: 'limited',
  maxParticipants: 100,
  confirmedCount: 1,
  activeHoldCount: 0,
  status: 'published',
  eventStartAtMs: Date.parse('2026-12-20T09:00:00+07:00'),
  createdBy: 'uid_admin',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const BASE_REG: CampaignRegistration = {
  uid: 'uid_user_1',
  campaignId: 'camp_test_1',
  fullName: 'ผู้เข้าร่วม ทดสอบ',
  status: 'confirmed',
  paymentChannel: 'free',
  paymentStatus: 'not_required',
  amountDue: 0,
  participantCode: 'CH-ABC123',
  checkInToken: 'TOKEN999',
  createdAt: '2026-12-02T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
};

describe('Registration & Check-in Functional Tests', () => {
  it('generates formatted participant codes and check-in tokens', () => {
    const code = generateParticipantCode();
    const token = generateCheckInToken();
    expect(code).toMatch(/^CH-[A-Z0-9]{6}$/);
    expect(token.length).toBeGreaterThanOrEqual(8);
  });

  it('encodes and decodes CIVICHUB QR payloads accurately', () => {
    const encoded = encodeCheckInQrPayload('camp_1', 'uid_9', 'CH-XYZ789', 'TOK555');
    expect(encoded).toBe('CIVICHUB:camp_1:uid_9:CH-XYZ789:TOK555');

    const parsed = decodeCheckInQrPayload(encoded);
    expect(parsed).toEqual({
      campaignId: 'camp_1',
      regId: 'uid_9',
      participantCode: 'CH-XYZ789',
      checkInToken: 'TOK555',
      raw: encoded,
    });
  });

  it('decodes JSON and plain participant code fallback QR inputs', () => {
    const jsonParsed = decodeCheckInQrPayload(
      JSON.stringify({
        campaignId: 'camp_2',
        uid: 'uid_22',
        participantCode: 'CH-112233',
        checkInToken: 'TOKJSON',
      })
    );
    expect(jsonParsed.campaignId).toBe('camp_2');
    expect(jsonParsed.regId).toBe('uid_22');
    expect(jsonParsed.participantCode).toBe('CH-112233');
    expect(jsonParsed.checkInToken).toBe('TOKJSON');

    const rawCodeParsed = decodeCheckInQrPayload('  ch-manual  ');
    expect(rawCodeParsed.participantCode).toBe('CH-MANUAL');
  });

  it('enforces the 24-hour self-cancellation cutoff and status rules', () => {
    const startMs = BASE_CAMPAIGN.eventStartAtMs as number;

    // 48 hours before start -> allowed
    const beforeCutoff = canSelfCancelRegistration(
      BASE_CAMPAIGN,
      BASE_REG,
      startMs - 2 * CANCELLATION_CUTOFF_MS
    );
    expect(beforeCutoff.allowed).toBe(true);

    // 12 hours before start -> blocked
    const insideCutoff = canSelfCancelRegistration(
      BASE_CAMPAIGN,
      BASE_REG,
      startMs - CANCELLATION_CUTOFF_MS / 2
    );
    expect(insideCutoff.allowed).toBe(false);
    expect(insideCutoff.reason).toContain('24 ชั่วโมง');

    // Already checked in -> blocked even weeks before
    const checkedIn = canSelfCancelRegistration(
      BASE_CAMPAIGN,
      { ...BASE_REG, status: 'checked_in' },
      startMs - 10 * CANCELLATION_CUTOFF_MS
    );
    expect(checkedIn.allowed).toBe(false);

    // Already cancelled -> blocked
    const alreadyCancelled = canSelfCancelRegistration(
      BASE_CAMPAIGN,
      { ...BASE_REG, status: 'cancelled' },
      startMs - 10 * CANCELLATION_CUTOFF_MS
    );
    expect(alreadyCancelled.allowed).toBe(false);
  });
});
