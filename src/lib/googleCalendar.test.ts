import { describe, expect, it } from 'vitest';
import {
  buildCalendarIcsContent,
  buildCampaignCalendarInput,
  buildGoogleCalendarTemplateUrl,
} from './googleCalendar';
import { formatGoogleWorkspaceAuthError } from './googleWorkspace';

describe('Google Calendar Web Template URL, ICS Export & Auth Error Formatting', () => {
  describe('buildGoogleCalendarTemplateUrl', () => {
    it('builds a timed Google Calendar template URL converting Bangkok (+07:00) to UTC', () => {
      const urlStr = buildGoogleCalendarTemplateUrl({
        summary: '  ปลูกป่าในเมือง คลองสาน  ',
        location: 'สวนชุมชนคลองสาน กรุงเทพฯ',
        description: 'รวมพลเวลา 08:30 น.',
        allDay: false,
        startDateTimeLocal: '2026-12-20T09:00',
        endDateTimeLocal: '2026-12-20T12:30',
      });

      const parsed = new URL(urlStr);
      expect(parsed.origin).toBe('https://calendar.google.com');
      expect(parsed.pathname).toBe('/calendar/render');
      expect(parsed.searchParams.get('action')).toBe('TEMPLATE');
      expect(parsed.searchParams.get('text')).toBe('ปลูกป่าในเมือง คลองสาน');
      expect(parsed.searchParams.get('ctz')).toBe('Asia/Bangkok');
      // 09:00 +07:00 == 02:00 UTC, 12:30 +07:00 == 05:30 UTC
      expect(parsed.searchParams.get('dates')).toBe('20261220T020000Z/20261220T053000Z');
      expect(parsed.searchParams.get('location')).toBe('สวนชุมชนคลองสาน กรุงเทพฯ');
      expect(parsed.searchParams.get('details')).toBe('รวมพลเวลา 08:30 น.');
    });

    it('defaults timed end date to +2 hours when endDateTimeLocal is missing or earlier', () => {
      const urlStr = buildGoogleCalendarTemplateUrl({
        summary: 'ประชุมทีมงาน',
        allDay: false,
        startDateTimeLocal: '2026-12-20T14:00',
        endDateTimeLocal: '2026-12-20T13:00',
      });

      const parsed = new URL(urlStr);
      // 14:00 +07:00 == 07:00 UTC, +2 hours == 09:00 UTC
      expect(parsed.searchParams.get('dates')).toBe('20261220T070000Z/20261220T090000Z');
    });

    it('builds an all-day template URL with exclusive end date', () => {
      const urlStr = buildGoogleCalendarTemplateUrl({
        summary: '[กิจกรรม/อีเว้นท์] ค่ายอาสา 3 วัน',
        allDay: true,
        startDate: '2026-12-10',
        endDate: '2026-12-12',
      });

      const parsed = new URL(urlStr);
      expect(parsed.searchParams.get('dates')).toBe('20261210/20261213');
    });

    it('omits empty location and details params', () => {
      const urlStr = buildGoogleCalendarTemplateUrl({
        summary: 'กิจกรรม',
        location: '   ',
        description: '',
        allDay: true,
        startDate: '2026-12-15',
      });

      const parsed = new URL(urlStr);
      expect(parsed.searchParams.has('location')).toBe(false);
      expect(parsed.searchParams.has('details')).toBe(false);
      expect(parsed.searchParams.get('dates')).toBe('20261215/20261216');
    });
  });

  describe('buildCampaignCalendarInput & buildCalendarIcsContent', () => {
    it('extracts startAt/endAt and Thai details from a campaign cleanly', () => {
      const input = buildCampaignCalendarInput({
        title: 'เดินสำรวจคลองบางหลวง',
        summary: 'ชวนอาสาสมัครเก็บข้อมูลคุณภาพน้ำ',
        eventDate: '20 ธ.ค. 2569 09:00 - 12:00',
        startAt: '2026-12-20T09:00:00+07:00',
        endAt: '2026-12-20T12:00:00+07:00',
        location: 'ท่าเรือคลองบางหลวง',
      });

      expect(input.summary).toBe('เดินสำรวจคลองบางหลวง');
      expect(input.startDateTimeLocal).toBe('2026-12-20T09:00');
      expect(input.endDateTimeLocal).toBe('2026-12-20T12:00');
      expect(input.location).toBe('ท่าเรือคลองบางหลวง');
      expect(input.description).toContain('ชวนอาสาสมัครเก็บข้อมูลคุณภาพน้ำ');
    });

    it('builds valid RFC 5545 ICS content for timed events with escaped punctuation', () => {
      const ics = buildCalendarIcsContent(
        {
          summary: 'กิจกรรมชุมชน, เขตธนบุรี',
          location: 'ศาลาชุมชน; กรุงเทพฯ',
          description: 'บรรทัดที่ 1\nบรรทัดที่ 2',
          allDay: false,
          startDateTimeLocal: '2026-12-20T09:00',
          endDateTimeLocal: '2026-12-20T12:00',
        },
        'camp_1'
      );

      expect(ics).toContain('BEGIN:VCALENDAR');
      expect(ics).toContain('BEGIN:VEVENT');
      expect(ics).toContain('SUMMARY:กิจกรรมชุมชน\\, เขตธนบุรี');
      expect(ics).toContain('LOCATION:ศาลาชุมชน\\; กรุงเทพฯ');
      expect(ics).toContain('DESCRIPTION:บรรทัดที่ 1\\nบรรทัดที่ 2');
      expect(ics).toContain('DTSTART:20261220T020000Z');
      expect(ics).toContain('DTEND:20261220T050000Z');
      expect(ics).toContain('END:VCALENDAR');
    });
  });

  describe('formatGoogleWorkspaceAuthError', () => {
    it('explains Google verification / Test users block and 403 access_denied clearly in Thai', () => {
      const msg = formatGoogleWorkspaceAuthError(
        new Error(
          'Access blocked: able-text-b4cnq.firebaseapp.com has not completed the Google verification process'
        ),
        'Google Calendar'
      );
      expect(msg).toContain('able-text-b4cnq');
      expect(msg).toContain('403: access_denied');
      expect(msg).toContain('Test users');
      expect(msg).toContain('Google Calendar');
    });

    it('explains popup-closed-by-user with guidance for Test users and web fallback', () => {
      const err = Object.assign(new Error('Firebase: Error (auth/popup-closed-by-user).'), {
        code: 'auth/popup-closed-by-user',
      });
      const msg = formatGoogleWorkspaceAuthError(err, 'Google Calendar');
      expect(msg).toContain('able-text-b4cnq');
      expect(msg).toContain('403: access_denied');
      expect(msg).toContain('Test users');
    });

    it('handles popup-blocked and unauthorized-domain cleanly', () => {
      const blocked = formatGoogleWorkspaceAuthError(
        { code: 'auth/popup-blocked', message: 'Popup blocked' },
        'Google Calendar'
      );
      expect(blocked).toContain('ป๊อปอัป');

      const domainErr = formatGoogleWorkspaceAuthError(
        { code: 'auth/unauthorized-domain', message: 'Unauthorized domain' },
        'Google Calendar'
      );
      expect(domainErr).toContain('Authorized domains');
    });
  });
});
