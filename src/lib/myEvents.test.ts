import { describe, expect, it } from 'vitest';
import type { CivicEvent, EventRegistration } from '../types';
import {
  buildMyEventItems,
  countMyEventBuckets,
  filterMyEventItems,
  filterMyEventsBySearch,
  formatMyEventTimeRange,
  formatThaiScheduleDayHeader,
  getMyEventStatusLabel,
  getScheduleDayKey,
  groupMyEventsByDay,
} from './myEvents';

// Fixed "now": 2026-12-10 10:00 in Bangkok.
const NOW = Date.parse('2026-12-10T03:00:00.000Z');

function makeEvent(overrides: Partial<CivicEvent> = {}): CivicEvent {
  const startAt = overrides.startAt ?? '2026-12-20T02:00:00.000Z';
  const endAt = overrides.endAt ?? '2026-12-20T05:00:00.000Z';
  return {
    id: 'ev_next',
    orgId: 'org_alpha',
    title: 'กิจกรรมในอนาคต',
    startAt,
    endAt,
    startAtMs: Date.parse(startAt),
    endAtMs: Date.parse(endAt),
    venueName: 'ศูนย์ Change makers',
    capacity: 30,
    activeCount: 1,
    registrationOpenAt: '2026-01-01T00:00:00.000Z',
    registrationCloseAt: '2026-12-19T00:00:00.000Z',
    flowStage: 'public',
    status: 'scheduled',
    staffUids: [],
    createdByUid: 'usr_admin',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeRegistration(overrides: Partial<EventRegistration> = {}): EventRegistration {
  return {
    eventId: 'ev_next',
    orgId: 'org_alpha',
    uid: 'usr_admin',
    displayName: 'Admin Suntisuk',
    status: 'registered',
    qrToken: 'CMK-TEST-1',
    createdAt: '2026-12-05T00:00:00.000Z',
    ...overrides,
  };
}

describe('My events schedule buckets', () => {
  it('buckets upcoming, ongoing, past and cancelled registrations', () => {
    const future = makeEvent({ id: 'ev_future' });
    const ongoing = makeEvent({
      id: 'ev_ongoing',
      startAt: '2026-12-10T01:00:00.000Z',
      endAt: '2026-12-10T06:00:00.000Z',
    });
    const past = makeEvent({
      id: 'ev_past',
      startAt: '2026-12-01T02:00:00.000Z',
      endAt: '2026-12-01T05:00:00.000Z',
    });
    const cancelled = makeEvent({
      id: 'ev_cancelled',
      startAt: '2026-12-25T02:00:00.000Z',
      endAt: '2026-12-25T05:00:00.000Z',
    });
    const items = buildMyEventItems(
      [
        makeRegistration({ eventId: 'ev_future' }),
        makeRegistration({ eventId: 'ev_ongoing' }),
        makeRegistration({ eventId: 'ev_past' }),
        makeRegistration({ eventId: 'ev_cancelled', status: 'cancelled' }),
        // Duplicate registration rows for one event collapse to one card.
        makeRegistration({ eventId: 'ev_future' }),
      ],
      [future, ongoing, past, cancelled],
      NOW
    );

    expect(items).toHaveLength(4);
    expect(countMyEventBuckets(items)).toEqual({
      upcoming: 2,
      all: 4,
      past: 1,
      cancelled: 1,
    });
    expect(filterMyEventItems(items, 'upcoming').map((i) => i.eventId)).toEqual([
      'ev_ongoing',
      'ev_future',
    ]);
    expect(filterMyEventItems(items, 'past').map((i) => i.eventId)).toEqual(['ev_past']);
    expect(filterMyEventItems(items, 'cancelled').map((i) => i.eventId)).toEqual([
      'ev_cancelled',
    ]);
    // "All" leads with upcoming soonest-first, then history.
    expect(filterMyEventItems(items, 'all').map((i) => i.eventId)).toEqual([
      'ev_ongoing',
      'ev_future',
      'ev_past',
      'ev_cancelled',
    ]);
  });

  it('groups an ongoing multi-day event under today, like a calendar schedule', () => {
    const spanning = makeEvent({
      id: 'ev_span',
      startAt: '2026-12-09T02:00:00.000Z',
      endAt: '2026-12-11T05:00:00.000Z',
    });
    const items = buildMyEventItems(
      [makeRegistration({ eventId: 'ev_span' })],
      [spanning],
      NOW
    );
    expect(items[0].isOngoing).toBe(true);
    expect(getScheduleDayKey(items[0], NOW)).toBe('2026-12-10');
    const groups = groupMyEventsByDay(items, NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0].dayKey).toBe('2026-12-10');
    expect(getMyEventStatusLabel(items[0], NOW)).toBe('กำลังจัดอยู่ตอนนี้');
  });

  it('searches my schedule by event title and venue', () => {
    const a = makeEvent({ id: 'ev_a', title: 'เวิร์กชอปถ่ายภาพ', venueName: 'ศูนย์เรียนรู้' });
    const b = makeEvent({ id: 'ev_b', title: 'ปลูกต้นไม้', venueName: 'สวนสาธารณะ' });
    const items = buildMyEventItems(
      [makeRegistration({ eventId: 'ev_a' }), makeRegistration({ eventId: 'ev_b' })],
      [a, b],
      NOW
    );
    expect(filterMyEventsBySearch(items, '')).toHaveLength(2);
    expect(filterMyEventsBySearch(items, 'ถ่ายภาพ').map((i) => i.eventId)).toEqual(['ev_a']);
    expect(filterMyEventsBySearch(items, 'สวนสาธารณะ').map((i) => i.eventId)).toEqual(['ev_b']);
    expect(filterMyEventsBySearch(items, 'ไม่มีอยู่จริง')).toHaveLength(0);
  });

  it('keeps registrations whose event document is unreadable visible as upcoming', () => {
    const items = buildMyEventItems(
      [makeRegistration({ eventId: 'ev_missing' })],
      [],
      NOW
    );
    expect(items).toHaveLength(1);
    expect(items[0].event).toBeUndefined();
    expect(items[0].bucket).toBe('upcoming');
    expect(getScheduleDayKey(items[0], NOW)).toBe('');
  });
});

describe('My events Thai schedule formatting', () => {
  it('formats same-day and multi-day time ranges in Bangkok time', () => {
    expect(formatMyEventTimeRange(makeEvent())).toBe('09:00 - 12:00 น.');
    const multi = makeEvent({
      startAt: '2026-12-20T02:00:00.000Z',
      endAt: '2026-12-21T05:00:00.000Z',
    });
    expect(formatMyEventTimeRange(multi)).toContain('09:00');
    expect(formatMyEventTimeRange(multi)).toContain('21 ธ.ค.');
  });

  it('formats a readable Thai day header with the Buddhist year', () => {
    const header = formatThaiScheduleDayHeader(Date.parse('2026-12-20T02:00:00.000Z'));
    expect(header).toContain('20');
    expect(header).toContain('ธันวาคม');
    expect(header).toContain('2569');
  });

  it('labels today, checked-in and cancelled states in Thai', () => {
    const today = makeEvent({
      id: 'ev_today',
      startAt: '2026-12-10T08:00:00.000Z', // 15:00 Bangkok today, still upcoming
      endAt: '2026-12-10T10:00:00.000Z',
    });
    const todayItems = buildMyEventItems([makeRegistration({ eventId: 'ev_today' })], [today], NOW);
    expect(getMyEventStatusLabel(todayItems[0], NOW)).toBe('วันนี้');

    const checked = buildMyEventItems(
      [makeRegistration({ status: 'checked_in' })],
      [makeEvent()],
      NOW
    );
    expect(getMyEventStatusLabel(checked[0], NOW)).toBe('เช็กอินแล้ว');

    const cancelled = buildMyEventItems(
      [makeRegistration({ status: 'cancelled' })],
      [makeEvent()],
      NOW
    );
    expect(getMyEventStatusLabel(cancelled[0], NOW)).toBe('ยกเลิกการลงทะเบียนแล้ว');
  });
});
