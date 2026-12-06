import type { Campaign, CampaignRegistration } from '../types';

export interface CampaignRegistrationCounts {
  applicantCount: number;
  checkedInCount: number;
  pendingCheckInCount: number;
  cancelledCount: number;
}

export interface CampaignAttendanceDisplay {
  applicantCount: number;
  checkedInCount: number;
  remainingSeats: number | null;
  isFull: boolean;
  applicantLabel: string;
  applicantShortLabel: string;
  attendeeLabel: string;
  combinedFeedLabel: string;
}

/**
 * Computes exact real applicant and attendee counts from registration documents:
 * - applicantCount: active registrations ('confirmed' or 'checked_in')
 * - checkedInCount: actual attendees who have checked in ('checked_in')
 */
export function computeCampaignCountsFromRegistrations(
  registrations: ReadonlyArray<Pick<CampaignRegistration, 'status'>>
): CampaignRegistrationCounts {
  let confirmedOnly = 0;
  let checkedInCount = 0;
  let cancelledCount = 0;

  for (const reg of registrations) {
    if (reg.status === 'checked_in') {
      checkedInCount += 1;
    } else if (reg.status === 'confirmed') {
      confirmedOnly += 1;
    } else if (reg.status === 'cancelled') {
      cancelledCount += 1;
    }
  }

  return {
    applicantCount: confirmedOnly + checkedInCount,
    checkedInCount,
    pendingCheckInCount: confirmedOnly,
    cancelledCount,
  };
}

/**
 * Resolves display labels for both ผู้สมัคร (applicants) and ผู้เข้าร่วม (checked-in attendees)
 * using live registration docs when available or the campaign's synced counters otherwise.
 */
export function getCampaignAttendanceDisplay(
  campaign: Pick<
    Campaign,
    'confirmedCount' | 'checkedInCount' | 'capacityMode' | 'maxParticipants'
  >,
  actualRegistrations?: ReadonlyArray<Pick<CampaignRegistration, 'status'>>
): CampaignAttendanceDisplay {
  const actual = actualRegistrations
    ? computeCampaignCountsFromRegistrations(actualRegistrations)
    : null;

  const applicantCount = actual
    ? actual.applicantCount
    : Math.max(0, Number(campaign.confirmedCount || 0));
  const checkedInCount = actual
    ? actual.checkedInCount
    : Math.max(0, Number(campaign.checkedInCount || 0));

  const maxPax = Math.max(0, Number(campaign.maxParticipants || 0));
  const remainingSeats =
    campaign.capacityMode === 'limited' ? Math.max(0, maxPax - applicantCount) : null;
  const isFull = campaign.capacityMode === 'limited' && remainingSeats === 0;

  const applicantLabel =
    remainingSeats === null
      ? `ผู้สมัคร ${applicantCount} คน`
      : `ผู้สมัคร ${applicantCount}/${maxPax} คน (เหลือ ${remainingSeats} ที่นั่ง)`;

  const applicantShortLabel =
    remainingSeats === null
      ? `ผู้สมัคร ${applicantCount} คน`
      : `ผู้สมัคร ${applicantCount}/${maxPax}`;

  const attendeeLabel = `ผู้เข้าร่วม ${checkedInCount} คน`;

  return {
    applicantCount,
    checkedInCount,
    remainingSeats,
    isFull,
    applicantLabel,
    applicantShortLabel,
    attendeeLabel,
    combinedFeedLabel: `${applicantLabel} · ${attendeeLabel}`,
  };
}

export function needsCampaignCountReconciliation(
  campaign: Pick<Campaign, 'confirmedCount' | 'checkedInCount'>,
  actualRegistrations: ReadonlyArray<Pick<CampaignRegistration, 'status'>>
): {
  needsSync: boolean;
  nextConfirmedCount: number;
  nextCheckedInCount: number;
} {
  const counts = computeCampaignCountsFromRegistrations(actualRegistrations);
  const currentConfirmed = Math.max(0, Number(campaign.confirmedCount || 0));
  const currentCheckedIn = Math.max(0, Number(campaign.checkedInCount || 0));

  return {
    needsSync:
      currentConfirmed !== counts.applicantCount ||
      currentCheckedIn !== counts.checkedInCount,
    nextConfirmedCount: counts.applicantCount,
    nextCheckedInCount: counts.checkedInCount,
  };
}
