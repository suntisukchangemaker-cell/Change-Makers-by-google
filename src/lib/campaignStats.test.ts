import { describe, expect, it } from 'vitest';
import {
  computeCampaignCountsFromRegistrations,
  getCampaignAttendanceDisplay,
  needsCampaignCountReconciliation,
} from './campaignStats';
import type { Campaign, CampaignRegistration } from '../types';

const BASE_CAMPAIGN: Campaign = {
  id: 'camp_stats_1',
  sourceProjectId: 'proj_1',
  title: 'กิจกรรมปลูกป่าอาสา',
  summary: 'รายละเอียดกิจกรรม',
  pricingType: 'free',
  feeAmount: 0,
  capacityMode: 'limited',
  maxParticipants: 30,
  confirmedCount: 0,
  checkedInCount: 0,
  activeHoldCount: 0,
  status: 'published',
  createdBy: 'uid_admin',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

function makeReg(
  uid: string,
  status: CampaignRegistration['status']
): Pick<CampaignRegistration, 'status'> {
  return { status };
}

describe('Campaign Real Applicants (ผู้สมัคร) & Attendees (ผู้เข้าร่วม) Stats', () => {
  it('computes exact applicantCount and checkedInCount while excluding cancelled/expired', () => {
    const regs = [
      makeReg('u1', 'confirmed'),
      makeReg('u2', 'checked_in'),
      makeReg('u3', 'checked_in'),
      makeReg('u4', 'cancelled'),
      makeReg('u5', 'expired'),
      makeReg('u6', 'confirmed'),
    ];

    expect(computeCampaignCountsFromRegistrations(regs)).toEqual({
      applicantCount: 4,
      checkedInCount: 2,
      pendingCheckInCount: 2,
      cancelledCount: 1,
    });
  });

  it('formats unlimited and limited campaign labels with both ผู้สมัคร and ผู้เข้าร่วม', () => {
    const unlimitedDisplay = getCampaignAttendanceDisplay({
      capacityMode: 'unlimited',
      maxParticipants: 0,
      confirmedCount: 12,
      checkedInCount: 9,
    });

    expect(unlimitedDisplay).toEqual({
      applicantCount: 12,
      checkedInCount: 9,
      remainingSeats: null,
      isFull: false,
      applicantLabel: 'ผู้สมัคร 12 คน',
      applicantShortLabel: 'ผู้สมัคร 12 คน',
      attendeeLabel: 'ผู้เข้าร่วม 9 คน',
      combinedFeedLabel: 'ผู้สมัคร 12 คน · ผู้เข้าร่วม 9 คน',
    });

    const limitedDisplay = getCampaignAttendanceDisplay({
      capacityMode: 'limited',
      maxParticipants: 30,
      confirmedCount: 28,
      checkedInCount: 15,
    });

    expect(limitedDisplay).toEqual({
      applicantCount: 28,
      checkedInCount: 15,
      remainingSeats: 2,
      isFull: false,
      applicantLabel: 'ผู้สมัคร 28/30 คน (เหลือ 2 ที่นั่ง)',
      applicantShortLabel: 'ผู้สมัคร 28/30',
      attendeeLabel: 'ผู้เข้าร่วม 15 คน',
      combinedFeedLabel: 'ผู้สมัคร 28/30 คน (เหลือ 2 ที่นั่ง) · ผู้เข้าร่วม 15 คน',
    });
  });

  it('marks limited campaign full when applicantCount reaches maxParticipants', () => {
    const fullDisplay = getCampaignAttendanceDisplay({
      capacityMode: 'limited',
      maxParticipants: 10,
      confirmedCount: 12,
      checkedInCount: 8,
    });

    expect(fullDisplay.remainingSeats).toBe(0);
    expect(fullDisplay.isFull).toBe(true);
    expect(fullDisplay.applicantLabel).toBe('ผู้สมัคร 12/10 คน (เหลือ 0 ที่นั่ง)');
    expect(fullDisplay.attendeeLabel).toBe('ผู้เข้าร่วม 8 คน');
  });

  it('prefers live registration docs when provided even if cached counters are stale', () => {
    const staleCampaign: Campaign = {
      ...BASE_CAMPAIGN,
      confirmedCount: 42,
      checkedInCount: 0,
    };

    const actualRegs = [
      makeReg('u1', 'checked_in'),
      makeReg('u2', 'confirmed'),
      makeReg('u3', 'cancelled'),
    ];

    const liveDisplay = getCampaignAttendanceDisplay(staleCampaign, actualRegs);
    expect(liveDisplay.applicantCount).toBe(2);
    expect(liveDisplay.checkedInCount).toBe(1);
    expect(liveDisplay.remainingSeats).toBe(28);
    expect(liveDisplay.combinedFeedLabel).toBe(
      'ผู้สมัคร 2/30 คน (เหลือ 28 ที่นั่ง) · ผู้เข้าร่วม 1 คน'
    );
  });

  it('detects stale counts and computes reconciled confirmedCount and checkedInCount', () => {
    expect(
      needsCampaignCountReconciliation(
        { confirmedCount: 42, checkedInCount: 0 },
        []
      )
    ).toEqual({
      needsSync: true,
      nextConfirmedCount: 0,
      nextCheckedInCount: 0,
    });

    expect(
      needsCampaignCountReconciliation(
        { confirmedCount: 3, checkedInCount: 1 },
        [
          makeReg('u1', 'checked_in'),
          makeReg('u2', 'confirmed'),
          makeReg('u3', 'confirmed'),
        ]
      )
    ).toEqual({
      needsSync: false,
      nextConfirmedCount: 3,
      nextCheckedInCount: 1,
    });
  });
});
