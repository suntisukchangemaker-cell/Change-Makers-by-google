import type { CivicEvent, EventRegistration } from '../types';
import { formatTimeHHMM, toBangkokDayKey } from './dateFormat';
import { getEventFee, formatThaiBaht } from './eventUtils';

export type MyEventBucket = 'upcoming' | 'past' | 'cancelled';
export type MyEventsFilter = 'upcoming' | 'all' | 'past' | 'cancelled';

export interface MyEventItem {
  registration: EventRegistration;
  /** The event document, when the reader may read it; undefined otherwise. */
  event?: CivicEvent;
  eventId: string;
  startMs: number;
  endMs: number;
  bucket: MyEventBucket;
  /** True while the event is running (started, not yet ended). */
  isOngoing: boolean;
}

export interface MyEventDayGroup {
  dayKey: string;
  /** Epoch ms of the first item's schedule day (Bangkok). NaN for unknown days. */
  dayMs: number;
  items: MyEventItem[];
}

function parseMs(event: CivicEvent | undefined, msField?: number, isoField?: string): number {
  if (!event) return Number.NaN;
  if (typeof msField === 'number' && Number.isFinite(msField)) return msField;
  const parsed = isoField ? Date.parse(isoField) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function eventStartMs(event?: CivicEvent): number {
  return parseMs(event, event?.startAtMs, event?.startAt);
}

function eventEndMs(event?: CivicEvent): number {
  return parseMs(event, event?.endAtMs, event?.endAt);
}

/**
 * Buckets one of my registrations for the schedule page:
 * cancelled registrations stand alone; everything else is upcoming (including
 * events running right now) until its end time passes, then it is history.
 * Registrations whose event can no longer be read count as upcoming unless
 * cancelled, so they stay visible above the fold.
 */
export function getMyEventBucket(
  registration: EventRegistration,
  event: CivicEvent | undefined,
  nowMs = Date.now()
): MyEventBucket {
  if (registration.status === 'cancelled') return 'cancelled';
  const endMs = eventEndMs(event);
  if (Number.isFinite(endMs) && nowMs > endMs) return 'past';
  return 'upcoming';
}

export function buildMyEventItems(
  registrations: EventRegistration[],
  events: CivicEvent[],
  nowMs = Date.now()
): MyEventItem[] {
  const byId = new Map(events.map((e) => [e.id, e]));
  const seen = new Set<string>();
  const items: MyEventItem[] = [];
  for (const registration of registrations) {
    const eventId = registration.eventId;
    if (!eventId || seen.has(eventId)) continue;
    seen.add(eventId);
    const event = byId.get(eventId);
    const startMs = eventStartMs(event);
    const endMs = eventEndMs(event);
    items.push({
      registration,
      event,
      eventId,
      startMs,
      endMs,
      bucket: getMyEventBucket(registration, event, nowMs),
      isOngoing:
        Number.isFinite(startMs) &&
        Number.isFinite(endMs) &&
        nowMs >= startMs &&
        nowMs <= endMs &&
        registration.status !== 'cancelled',
    });
  }
  return items;
}

export function filterMyEventItems(
  items: MyEventItem[],
  filter: MyEventsFilter
): MyEventItem[] {
  const filtered =
    filter === 'all' ? [...items] : items.filter((item) => item.bucket === filter);
  const byStartAsc = (a: MyEventItem, b: MyEventItem) => {
    const am = Number.isFinite(a.startMs) ? a.startMs : Number.POSITIVE_INFINITY;
    const bm = Number.isFinite(b.startMs) ? b.startMs : Number.POSITIVE_INFINITY;
    return am - bm || a.eventId.localeCompare(b.eventId);
  };
  if (filter === 'past') {
    // Most recent first, like a history list.
    return filtered.sort((a, b) => byStartAsc(b, a));
  }
  if (filter === 'all') {
    // Upcoming (soonest first) on top, then history (most recent first).
    const upcoming = filtered.filter((i) => i.bucket === 'upcoming').sort(byStartAsc);
    const past = filtered.filter((i) => i.bucket === 'past').sort((a, b) => byStartAsc(b, a));
    const cancelled = filtered.filter((i) => i.bucket === 'cancelled').sort(byStartAsc);
    return [...upcoming, ...past, ...cancelled];
  }
  return filtered.sort(byStartAsc);
}

/** Title/venue search over my schedule items (case-insensitive Thai). */
export function filterMyEventsBySearch(items: MyEventItem[], term: string): MyEventItem[] {
  const needle = term.trim().toLowerCase();
  if (!needle) return items;
  return items.filter((item) => {
    const haystack = [
      item.event?.title || '',
      item.event?.venueName || '',
      item.event?.venueAddress || '',
      item.registration.displayName || '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function countMyEventBuckets(items: MyEventItem[]): Record<MyEventsFilter, number> {
  return {
    upcoming: items.filter((i) => i.bucket === 'upcoming').length,
    all: items.length,
    past: items.filter((i) => i.bucket === 'past').length,
    cancelled: items.filter((i) => i.bucket === 'cancelled').length,
  };
}

/**
 * The Bangkok day this item sits under. Events running right now sit under
 * today (like Google Calendar's schedule view); everything else sits under
 * its start day. Items without a readable event sit under "unknown".
 */
export function getScheduleDayKey(item: MyEventItem, nowMs = Date.now()): string {
  if (!item.event) return '';
  if (item.isOngoing) return toBangkokDayKey(nowMs);
  return toBangkokDayKey(item.event.startAt);
}

export function groupMyEventsByDay(
  items: MyEventItem[],
  nowMs = Date.now()
): MyEventDayGroup[] {
  const groups: MyEventDayGroup[] = [];
  for (const item of items) {
    const dayKey = getScheduleDayKey(item, nowMs);
    const last = groups[groups.length - 1];
    if (last && last.dayKey === dayKey) {
      last.items.push(item);
    } else {
      groups.push({
        dayKey,
        dayMs: item.event ? (item.isOngoing ? nowMs : item.startMs) : Number.NaN,
        items: [item],
      });
    }
  }
  return groups;
}

const thaiDayFormatter = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const thaiWeekdayShort = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  weekday: 'short',
});
const thaiMonthShort = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  month: 'short',
});
const thaiDayOnly = new Intl.DateTimeFormat('th-TH-u-nu-latn', {
  timeZone: 'Asia/Bangkok',
  day: 'numeric',
});
const thaiShortDate = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  day: 'numeric',
  month: 'short',
});

/** "วันจันทร์ที่ 15 ธันวาคม 2569" for a schedule day header. */
export function formatThaiScheduleDayHeader(ms: number): string {
  if (!Number.isFinite(ms)) return 'ไม่ทราบกำหนดการ';
  return thaiDayFormatter.format(new Date(ms));
}

export function formatThaiWeekdayShort(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  return thaiWeekdayShort.format(new Date(ms));
}

export function formatThaiMonthShort(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  return thaiMonthShort.format(new Date(ms));
}

export function formatThaiDayNumber(ms: number): string {
  if (!Number.isFinite(ms)) return '–';
  return thaiDayOnly.format(new Date(ms));
}

/**
 * "09:00 - 12:00 น." for same-day events.
 * "15 ธ.ค. 09:00 - 16 ธ.ค. 12:00 น." when the event spans days.
 */
export function formatMyEventTimeRange(event: CivicEvent): string {
  const startTime = formatTimeHHMM(event.startAt);
  const endTime = formatTimeHHMM(event.endAt);
  const sameDay =
    toBangkokDayKey(event.startAt) === toBangkokDayKey(event.endAt) &&
    toBangkokDayKey(event.startAt) !== '';
  if (sameDay) {
    return startTime && endTime ? `${startTime} - ${endTime} น.` : startTime || endTime;
  }
  const startMs = eventStartMs(event);
  const endMs = eventEndMs(event);
  const startPart = Number.isFinite(startMs)
    ? `${thaiShortDate.format(new Date(startMs))} ${startTime}`
    : startTime;
  const endPart = Number.isFinite(endMs)
    ? `${thaiShortDate.format(new Date(endMs))} ${endTime}`
    : endTime;
  return `${startPart} - ${endPart} น.`;
}

/** Short Thai status word shown as a chip on a schedule card. */
export function getMyEventStatusLabel(item: MyEventItem, nowMs = Date.now()): string {
  if (item.event?.status === 'cancelled') return 'กิจกรรมยกเลิกแล้ว';
  if (item.registration.status === 'cancelled') return 'ยกเลิกการลงทะเบียนแล้ว';
  if (item.registration.status === 'checked_in') return 'เช็กอินแล้ว';
  if (item.isOngoing) return 'กำลังจัดอยู่ตอนนี้';
  if (item.bucket === 'past') return 'จบกิจกรรมแล้ว';
  const startMs = item.startMs;
  if (Number.isFinite(startMs)) {
    const todayKey = toBangkokDayKey(nowMs);
    if (toBangkokDayKey(startMs) === todayKey) return 'วันนี้';
    if (startMs - nowMs < 24 * 60 * 60 * 1000) return 'ใกล้ถึงแล้ว';
  }
  return 'ลงทะเบียนแล้ว';
}

export function formatMyEventFee(event: CivicEvent): string {
  const fee = getEventFee(event);
  return fee > 0 ? formatThaiBaht(fee) : 'ฟรี';
}

export function isMyEventToday(item: MyEventItem, nowMs = Date.now()): boolean {
  return item.event
    ? getScheduleDayKey(item, nowMs) === toBangkokDayKey(nowMs)
    : false;
}
