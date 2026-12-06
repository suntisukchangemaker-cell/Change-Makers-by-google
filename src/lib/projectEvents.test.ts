import { describe, expect, it } from 'vitest';
import {
  buildProjectEventPayload,
  formatTaskAssigneesLabel,
  formatTaskCapacityLabel,
  formatTaskDateRangeLabel,
  formatTaskPricingLabel,
  getSafeMeetingUrl,
  getTaskAssigneeIds,
  getTaskAssigneeNames,
  resolveOrgAssignees,
  toggleAssigneeUid,
  validateParticipantCapacity,
  validateProjectEventDates,
  validateProjectEventMeetingLink,
  validateProjectEventPricing,
} from './projectEvents';
import type { OrgMember, ProjectTask } from '../types';

const ORG_MEMBERS: OrgMember[] = [
  {
    uid: 'uid_member_1',
    orgId: 'org_alpha',
    role: 'member',
    displayName: 'สมชาย ใจดี',
    email: 'somchai@example.org',
    joinedVia: 'invite_link',
    joinedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    uid: 'uid_editor_2',
    orgId: 'org_alpha',
    role: 'editor',
    displayName: 'สุดา บรรณาธิการ',
    email: 'suda@example.org',
    joinedVia: 'invite_link',
    joinedAt: '2026-01-02T00:00:00.000Z',
  },
  {
    uid: 'uid_lead_3',
    orgId: 'org_alpha',
    role: 'lead',
    displayName: 'อนันต์ หัวหน้าทีม',
    email: 'anan@example.org',
    joinedVia: 'owner',
    joinedAt: '2026-01-03T00:00:00.000Z',
  },
  {
    uid: 'uid_no_name_4',
    orgId: 'org_alpha',
    role: 'member',
    displayName: '',
    email: 'noname@example.org',
    joinedVia: 'invite_link',
    joinedAt: '2026-01-04T00:00:00.000Z',
  },
];

describe('ProjectTask (กิจกรรม/อีเว้นท์) Functional Tests', () => {
  describe('Participant Capacity (Checkbox Unlimited vs Limited 1..N without ceiling lock)', () => {
    it('sets capacityMode to unlimited and maxParticipants to 0 when checkbox is checked', () => {
      const res = validateParticipantCapacity({
        isUnlimited: true,
        rawMaxParticipants: '',
      });
      expect(res).toEqual({
        ok: true,
        capacityMode: 'unlimited',
        maxParticipants: 0,
      });

      const resWithOldNumber = validateParticipantCapacity({
        isUnlimited: true,
        rawMaxParticipants: 40,
      });
      expect(resWithOldNumber).toEqual({
        ok: true,
        capacityMode: 'unlimited',
        maxParticipants: 0,
      });
    });

    it('accepts minimum 1 and large N values with NO upper ceiling lock when checkbox is unchecked', () => {
      expect(
        validateParticipantCapacity({ isUnlimited: false, rawMaxParticipants: '1' })
      ).toEqual({
        ok: true,
        capacityMode: 'limited',
        maxParticipants: 1,
      });

      expect(
        validateParticipantCapacity({ isUnlimited: false, rawMaxParticipants: 250000 })
      ).toEqual({
        ok: true,
        capacityMode: 'limited',
        maxParticipants: 250000,
      });

      expect(
        validateParticipantCapacity({ isUnlimited: false, rawMaxParticipants: '1000000' })
      ).toEqual({
        ok: true,
        capacityMode: 'limited',
        maxParticipants: 1000000,
      });
    });

    it('rejects empty, 0, negative, decimal, or non-numeric values when limited', () => {
      for (const bad of ['', '   ', '0', 0, -5, '1.5', 12.75, 'abc']) {
        const res = validateParticipantCapacity({
          isUnlimited: false,
          rawMaxParticipants: bad,
        });
        expect(res.ok).toBe(false);
        expect(res.error).toBeTruthy();
      }
    });
  });

  describe('Org-Scoped 0..N Assignees Resolution', () => {
    it('supports 0 assignees cleanly', () => {
      const resolved = resolveOrgAssignees([], ORG_MEMBERS);
      expect(resolved.assigneeIds).toEqual([]);
      expect(resolved.assigneeNames).toEqual([]);
      expect(resolved.assigneeId).toBeUndefined();
      expect(resolved.assigneeName).toBeUndefined();
    });

    it('supports 1 assignee and sets legacy assigneeId/assigneeName compatibility', () => {
      const resolved = resolveOrgAssignees(['uid_member_1'], ORG_MEMBERS);
      expect(resolved.assigneeIds).toEqual(['uid_member_1']);
      expect(resolved.assigneeNames).toEqual(['สมชาย ใจดี']);
      expect(resolved.assigneeId).toBe('uid_member_1');
      expect(resolved.assigneeName).toBe('สมชาย ใจดี');
    });

    it('supports multiple (N) assignees and deduplicates duplicate UIDs', () => {
      const resolved = resolveOrgAssignees(
        ['uid_member_1', 'uid_editor_2', 'uid_lead_3', 'uid_member_1'],
        ORG_MEMBERS
      );
      expect(resolved.assigneeIds).toEqual(['uid_member_1', 'uid_editor_2', 'uid_lead_3']);
      expect(resolved.assigneeNames).toEqual([
        'สมชาย ใจดี',
        'สุดา บรรณาธิการ',
        'อนันต์ หัวหน้าทีม',
      ]);
      expect(resolved.assigneeId).toBeUndefined();
      expect(resolved.assigneeName).toContain('สมชาย ใจดี');
      expect(resolved.assigneeName).toContain('อนันต์ หัวหน้าทีม');
    });

    it('excludes users who do NOT belong to the active organization', () => {
      const resolved = resolveOrgAssignees(
        ['uid_member_1', 'uid_outsider_org_beta', 'uid_random_public'],
        ORG_MEMBERS
      );
      expect(resolved.assigneeIds).toEqual(['uid_member_1']);
      expect(resolved.assigneeNames).toEqual(['สมชาย ใจดี']);
    });

    it('falls back to email when org member displayName is empty', () => {
      const resolved = resolveOrgAssignees(['uid_no_name_4'], ORG_MEMBERS);
      expect(resolved.assigneeIds).toEqual(['uid_no_name_4']);
      expect(resolved.assigneeNames).toEqual(['noname@example.org']);
    });

    it('toggles assignee UIDs on and off without mutation', () => {
      const initial: string[] = [];
      const afterAdd1 = toggleAssigneeUid(initial, 'uid_member_1');
      const afterAdd2 = toggleAssigneeUid(afterAdd1, 'uid_editor_2');
      const afterRemove1 = toggleAssigneeUid(afterAdd2, 'uid_member_1');

      expect(initial).toEqual([]);
      expect(afterAdd1).toEqual(['uid_member_1']);
      expect(afterAdd2).toEqual(['uid_member_1', 'uid_editor_2']);
      expect(afterRemove1).toEqual(['uid_editor_2']);
    });
  });

  describe('buildProjectEventPayload & Display Formatters', () => {
    it('builds a valid ProjectTask payload with 0 assignees and unlimited participants', () => {
      const result = buildProjectEventPayload({
        id: 'task_100',
        projectId: 'proj_green_bangkok',
        title: '  กิจกรรมปั่นเพื่อเมืองสีเขียว  ',
        description: 'นัดรวมพลหน้าสวนลุมพินี',
        priority: 'high',
        selectedAssigneeUids: [],
        orgMembers: ORG_MEMBERS,
        isUnlimitedParticipants: true,
        rawMaxParticipants: '',
        dueDate: '2026-12-20',
        createdBy: 'uid_lead_3',
        nowIso: '2026-12-03T10:00:00.000Z',
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.payload.title).toBe('กิจกรรมปั่นเพื่อเมืองสีเขียว');
        expect(result.payload.status).toBe('todo');
        expect(result.payload.assigneeIds).toEqual([]);
        expect(result.payload.assigneeNames).toEqual([]);
        expect(result.payload.capacityMode).toBe('unlimited');
        expect(result.payload.maxParticipants).toBe(0);
        expect(result.payload.pricingType).toBe('free');
        expect(result.payload.location).toBeUndefined();
        expect(result.payload.meetingLink).toBeUndefined();
        expect(formatTaskAssigneesLabel(result.payload)).toBe('ยังไม่มีผู้รับผิดชอบ (0 คน)');
        expect(formatTaskCapacityLabel(result.payload)).toBe('ผู้เข้าร่วม: ไม่จำกัด');
        expect(formatTaskPricingLabel(result.payload)).toBe('เข้าร่วมฟรี');
      }
    });

    it('builds a valid ProjectTask payload with N org assignees and uncapped limited capacity', () => {
      const result = buildProjectEventPayload({
        id: 'task_101',
        projectId: 'proj_digital_rights',
        title: 'ค่ายอบรมสื่อพลเมืองระดับประเทศ',
        status: 'in_progress',
        priority: 'urgent',
        selectedAssigneeUids: ['uid_member_1', 'uid_editor_2', 'uid_outside_99'],
        orgMembers: ORG_MEMBERS,
        isUnlimitedParticipants: false,
        rawMaxParticipants: '500000',
        createdBy: 'uid_editor_2',
        nowIso: '2026-12-03T10:00:00.000Z',
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.payload.assigneeIds).toEqual(['uid_member_1', 'uid_editor_2']);
        expect(result.payload.assigneeNames).toEqual(['สมชาย ใจดี', 'สุดา บรรณาธิการ']);
        expect(result.payload.capacityMode).toBe('limited');
        expect(result.payload.maxParticipants).toBe(500000);
        expect(formatTaskAssigneesLabel(result.payload)).toBe(
          'ผู้รับผิดชอบ (2 คน): สมชาย ใจดี, สุดา บรรณาธิการ'
        );
        expect(formatTaskCapacityLabel(result.payload)).toBe('ผู้เข้าร่วม: จำกัด 500,000 คน');
      }
    });

    it('rejects blank title or invalid participant capacity', () => {
      const noTitle = buildProjectEventPayload({
        id: 'task_bad_1',
        projectId: 'proj_1',
        title: '   ',
        priority: 'low',
        selectedAssigneeUids: [],
        orgMembers: ORG_MEMBERS,
        isUnlimitedParticipants: true,
        rawMaxParticipants: '',
        createdBy: 'uid_member_1',
        nowIso: '2026-12-03T10:00:00.000Z',
      });
      expect(noTitle.ok).toBe(false);

      const zeroPax = buildProjectEventPayload({
        id: 'task_bad_2',
        projectId: 'proj_1',
        title: 'กิจกรรมอบรม',
        priority: 'medium',
        selectedAssigneeUids: ['uid_member_1'],
        orgMembers: ORG_MEMBERS,
        isUnlimitedParticipants: false,
        rawMaxParticipants: '0',
        createdBy: 'uid_member_1',
        nowIso: '2026-12-03T10:00:00.000Z',
      });
      expect(zeroPax.ok).toBe(false);
    });

    it('maintains backward compatibility for legacy single-assignee ProjectTask records', () => {
      const legacyTask: ProjectTask = {
        id: 'task_legacy',
        projectId: 'proj_1',
        title: 'กิจกรรมเดิม',
        status: 'review',
        priority: 'medium',
        assigneeId: 'uid_member_1',
        assigneeName: 'ทีมภาคสนาม',
        createdBy: 'uid_lead_3',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };

      expect(getTaskAssigneeIds(legacyTask)).toEqual(['uid_member_1']);
      expect(getTaskAssigneeNames(legacyTask)).toEqual(['ทีมภาคสนาม']);
      expect(formatTaskAssigneesLabel(legacyTask)).toBe('ผู้รับผิดชอบ: ทีมภาคสนาม');
      expect(formatTaskCapacityLabel(legacyTask)).toBe('ผู้เข้าร่วม: ไม่จำกัด');
      expect(formatTaskDateRangeLabel(legacyTask)).toBe('');
      expect(formatTaskPricingLabel(legacyTask)).toBe('เข้าร่วมฟรี');
    });
  });

  describe('Start Date & End Date (วันเริ่ม / วันสิ้นสุด)', () => {
    it('accepts valid same-day, multi-day, single-sided, or empty dates', () => {
      expect(
        validateProjectEventDates({ startDate: '2026-12-10', endDate: '2026-12-10' })
      ).toEqual({ ok: true, startDate: '2026-12-10', endDate: '2026-12-10' });

      expect(
        validateProjectEventDates({ startDate: '2026-12-10', endDate: '2026-12-15' })
      ).toEqual({ ok: true, startDate: '2026-12-10', endDate: '2026-12-15' });

      expect(validateProjectEventDates({ startDate: '2026-12-10' })).toEqual({
        ok: true,
        startDate: '2026-12-10',
        endDate: undefined,
      });

      expect(validateProjectEventDates({ endDate: '2026-12-15' })).toEqual({
        ok: true,
        startDate: undefined,
        endDate: '2026-12-15',
      });

      expect(validateProjectEventDates({})).toEqual({
        ok: true,
        startDate: undefined,
        endDate: undefined,
      });
    });

    it('rejects endDate earlier than startDate in validation and payload builder', () => {
      const dateRes = validateProjectEventDates({
        startDate: '2026-12-15',
        endDate: '2026-12-10',
      });
      expect(dateRes.ok).toBe(false);
      expect(dateRes.error).toContain('วันสิ้นสุด');

      const built = buildProjectEventPayload({
        id: 'task_bad_dates',
        projectId: 'proj_1',
        title: 'ค่ายอาสา',
        priority: 'medium',
        selectedAssigneeUids: ['uid_member_1'],
        orgMembers: ORG_MEMBERS,
        isUnlimitedParticipants: true,
        rawMaxParticipants: '',
        startDate: '2026-12-20',
        endDate: '2026-12-18',
        createdBy: 'uid_member_1',
        nowIso: '2026-12-03T10:00:00.000Z',
      });
      expect(built.ok).toBe(false);
    });

    it('stores startDate and endDate on payload and formats labels cleanly', () => {
      const built = buildProjectEventPayload({
        id: 'task_dates_ok',
        projectId: 'proj_1',
        title: 'สัมมนาเชิงปฏิบัติการ 3 วัน',
        priority: 'high',
        selectedAssigneeUids: ['uid_member_1', 'uid_editor_2'],
        orgMembers: ORG_MEMBERS,
        isUnlimitedParticipants: false,
        rawMaxParticipants: '120',
        startDate: '2026-12-10',
        endDate: '2026-12-12',
        createdBy: 'uid_lead_3',
        nowIso: '2026-12-03T10:00:00.000Z',
      });

      expect(built.ok).toBe(true);
      if (!built.ok) throw new Error('Expected built.ok to be true');

      expect(built.payload.startDate).toBe('2026-12-10');
      expect(built.payload.endDate).toBe('2026-12-12');
      expect(formatTaskDateRangeLabel(built.payload)).toBe('10/12/2026 – 12/12/2026');

      expect(
        formatTaskDateRangeLabel({
          ...built.payload,
          startDate: '2026-12-10',
          endDate: '2026-12-10',
        })
      ).toBe('10/12/2026');
      expect(
        formatTaskDateRangeLabel({
          ...built.payload,
          startDate: '2026-12-10',
          endDate: undefined,
        })
      ).toBe('เริ่ม 10/12/2026');
      expect(
        formatTaskDateRangeLabel({
          ...built.payload,
          startDate: undefined,
          endDate: '2026-12-12',
        })
      ).toBe('สิ้นสุด 12/12/2026');
      expect(
        formatTaskDateRangeLabel({
          ...built.payload,
          startDate: undefined,
          endDate: undefined,
          dueDate: '2026-12-08',
        })
      ).toBe('08/12/2026');
    });
  });

  describe('Optional Location, Meeting Link & Pricing Type (เข้าร่วมฟรี / มีค่าใช้จ่าย)', () => {
    it('allows empty optional location and meetingLink', () => {
      expect(validateProjectEventMeetingLink('')).toEqual({
        ok: true,
        meetingLink: undefined,
      });
      expect(validateProjectEventMeetingLink('   ')).toEqual({
        ok: true,
        meetingLink: undefined,
      });
      expect(getSafeMeetingUrl(undefined)).toBeNull();
    });

    it('normalizes bare meeting URLs to https and rejects unsafe protocols', () => {
      expect(validateProjectEventMeetingLink('meet.google.com/abc-defg-hij')).toEqual({
        ok: true,
        meetingLink: 'https://meet.google.com/abc-defg-hij',
      });
      expect(validateProjectEventMeetingLink('https://zoom.us/j/123456')).toEqual({
        ok: true,
        meetingLink: 'https://zoom.us/j/123456',
      });
      expect(validateProjectEventMeetingLink('javascript:alert(1)').ok).toBe(false);
      expect(getSafeMeetingUrl('javascript:alert(1)')).toBeNull();
    });

    it('validates free vs paid pricing options and optional fee amount', () => {
      expect(validateProjectEventPricing({ pricingType: 'free', rawFeeAmount: '500' })).toEqual({
        ok: true,
        pricingType: 'free',
        feeAmount: undefined,
      });
      expect(validateProjectEventPricing({ pricingType: 'paid', rawFeeAmount: '' })).toEqual({
        ok: true,
        pricingType: 'paid',
        feeAmount: undefined,
      });
      expect(validateProjectEventPricing({ pricingType: 'paid', rawFeeAmount: '350' })).toEqual({
        ok: true,
        pricingType: 'paid',
        feeAmount: 350,
      });
      expect(
        validateProjectEventPricing({ pricingType: 'paid', rawFeeAmount: '-10' }).ok
      ).toBe(false);
      expect(
        validateProjectEventPricing({ pricingType: 'paid', rawFeeAmount: '100001' }).ok
      ).toBe(false);
      expect(
        validateProjectEventPricing({ pricingType: 'paid', rawFeeAmount: 'free-text' }).ok
      ).toBe(false);
    });

    it('rejects malformed or overlong meeting links and trims location cleanly', () => {
      expect(validateProjectEventMeetingLink('localhost').ok).toBe(false);
      expect(validateProjectEventMeetingLink('ftp://files.example.org/room').ok).toBe(false);
      expect(validateProjectEventMeetingLink(`https://meet.example.org/${'a'.repeat(500)}`).ok).toBe(false);
      expect(validateProjectEventMeetingLink('http://intranet.local/meeting')).toEqual({
        ok: true,
        meetingLink: 'http://intranet.local/meeting',
      });

      const blankLocBuilt = buildProjectEventPayload({
        id: 'task_blank_loc',
        projectId: 'proj_1',
        title: 'กิจกรรมไม่ระบุสถานที่',
        priority: 'medium',
        selectedAssigneeUids: [],
        orgMembers: ORG_MEMBERS,
        isUnlimitedParticipants: true,
        rawMaxParticipants: '',
        location: '    ',
        meetingLink: '   ',
        pricingType: 'paid',
        rawFeeAmount: '',
        createdBy: 'uid_member_1',
        nowIso: '2026-12-03T10:00:00.000Z',
      });
      expect(blankLocBuilt.ok).toBe(true);
      if (blankLocBuilt.ok) {
        expect(blankLocBuilt.payload.location).toBeUndefined();
        expect(blankLocBuilt.payload.meetingLink).toBeUndefined();
        expect(blankLocBuilt.payload.pricingType).toBe('paid');
        expect(blankLocBuilt.payload.feeAmount).toBeUndefined();
        expect(formatTaskPricingLabel(blankLocBuilt.payload)).toBe('มีค่าใช้จ่าย');
      }
    });

    it('builds ProjectTask payload with location, meetingLink, and paid pricing', () => {
      const built = buildProjectEventPayload({
        id: 'task_venue_paid',
        projectId: 'proj_1',
        title: 'เวิร์กชอปภาคสนาม',
        priority: 'high',
        selectedAssigneeUids: ['uid_member_1'],
        orgMembers: ORG_MEMBERS,
        isUnlimitedParticipants: false,
        rawMaxParticipants: '40',
        location: '  ห้องประชุมชั้น 3 Civic Lab  ',
        meetingLink: 'https://meet.google.com/xyz-1234-abc',
        pricingType: 'paid',
        rawFeeAmount: '250',
        createdBy: 'uid_lead_3',
        nowIso: '2026-12-03T10:00:00.000Z',
      });

      expect(built.ok).toBe(true);
      if (!built.ok) throw new Error('Expected built.ok to be true');

      expect(built.payload.location).toBe('ห้องประชุมชั้น 3 Civic Lab');
      expect(built.payload.meetingLink).toBe('https://meet.google.com/xyz-1234-abc');
      expect(built.payload.pricingType).toBe('paid');
      expect(built.payload.feeAmount).toBe(250);
      expect(formatTaskPricingLabel(built.payload)).toBe('มีค่าใช้จ่าย (250 บาท)');
    });
  });
});
