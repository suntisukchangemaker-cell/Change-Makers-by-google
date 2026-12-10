import { describe, expect, it } from 'vitest';
import {
  formatCampaignDateDisplay,
  formatDateDDMMYYYY,
  formatDateTimeDDMMYYYY,
  formatThaiShortDate,
  formatThaiShortDateRange,
  formatThaiShortDateTime,
  formatTimeHHMM,
  fromBangkokDateTimeLocalInput,
  toBangkokDateTimeLocalInput,
} from './dateFormat';

describe('UI Date Formatting (dd/mm/yyyy · Asia/Bangkok)', () => {
  it('formats YYYY-MM-DD, local datetime, and ISO timestamps in Asia/Bangkok as dd/mm/yyyy', () => {
    expect(formatDateDDMMYYYY('2026-12-03')).toBe('03/12/2026');
    expect(formatDateDDMMYYYY('2026-01-09T08:15')).toBe('09/01/2026');
    // 2026-12-03T18:30:00Z -> 2026-12-04 01:30 in Bangkok (+07:00)
    expect(formatDateDDMMYYYY('2026-12-03T18:30:00.000Z')).toBe('04/12/2026');
    // TC-X-03: 2026-12-06T17:30:00Z -> 07/12/2026 00:30 in Asia/Bangkok
    expect(formatDateTimeDDMMYYYY('2026-12-06T17:30:00Z')).toBe('07/12/2026 00:30');
    expect(formatDateDDMMYYYY('3/1/2026')).toBe('03/01/2026');
    expect(formatDateDDMMYYYY('')).toBe('');
  });

  it('formats time and combined dd/mm/yyyy HH:mm in Asia/Bangkok', () => {
    expect(formatTimeHHMM('2026-12-03T09:05')).toBe('09:05');
    expect(formatDateTimeDDMMYYYY('2026-12-03T09:05')).toBe('03/12/2026 09:05');
    expect(formatDateTimeDDMMYYYY('2026-12-03T02:00:00.000Z')).toBe('03/12/2026 09:00');
  });

  it('formats short Thai dates with the Buddhist year for public cards', () => {
    // 2026-12-20T02:00Z is 09:00 in Bangkok.
    expect(formatThaiShortDate('2026-12-20T02:00:00.000Z')).toBe('20 ธ.ค. 2569');
    expect(formatThaiShortDateTime('2026-12-20T02:00:00.000Z')).toBe('20 ธ.ค. 2569 09:00 น.');
    expect(formatThaiShortDateRange('2026-12-20T02:00:00.000Z', '2026-12-20T05:00:00.000Z')).toBe(
      '20 ธ.ค. 2569 เวลา 09:00-12:00 น.'
    );
    expect(formatThaiShortDateRange('2026-12-20T02:00:00.000Z', '2026-12-21T05:00:00.000Z')).toBe(
      '20 ธ.ค. 2569 09:00 น. ถึง 21 ธ.ค. 2569 12:00 น.'
    );
    expect(formatThaiShortDate('')).toBe('');
  });

  it('converts between Asia/Bangkok datetime-local and UTC ISO reliably', () => {
    const utcIso = fromBangkokDateTimeLocalInput('2026-12-20T09:00');
    expect(utcIso).toBe('2026-12-20T02:00:00.000Z');
    expect(toBangkokDateTimeLocalInput(utcIso)).toBe('2026-12-20T09:00');
  });

  it('formats campaign/event schedule dates cleanly into dd/mm/yyyy', () => {
    expect(
      formatCampaignDateDisplay({
        eventDate: '19/12/2026 · 07:30 - 12:00 น.',
      })
    ).toBe('19/12/2026 · 07:30 - 12:00 น.');

    expect(
      formatCampaignDateDisplay({
        eventDate: 'เสาร์ที่ 19 ธ.ค. 2569 · 07:30 - 12:00 น.',
        startAt: '2026-12-19T07:30:00+07:00',
        endAt: '2026-12-19T12:00:00+07:00',
      })
    ).toBe('19/12/2026 · 07:30 - 12:00 น.');

    expect(
      formatCampaignDateDisplay({
        eventDate: '2026-12-25',
      })
    ).toBe('25/12/2026');
  });
});
