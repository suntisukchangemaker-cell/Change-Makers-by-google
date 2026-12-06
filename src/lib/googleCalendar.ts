import { clearWorkspaceAccessToken, getWorkspaceAccessToken } from './googleWorkspace';

export interface CalendarListEntry {
  id: string;
  summary: string;
  description?: string;
  primary?: boolean;
  accessRole?: 'freeBusyReader' | 'reader' | 'writer' | 'owner';
  backgroundColor?: string;
  timeZone?: string;
}

export interface CalendarEventDateTime {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

export interface CalendarEventItem {
  id: string;
  status?: string;
  htmlLink?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: CalendarEventDateTime;
  end?: CalendarEventDateTime;
  creator?: { email?: string; displayName?: string };
  updated?: string;
}

export interface CalendarEventInput {
  summary: string;
  description?: string;
  location?: string;
  allDay?: boolean;
  startDateTimeLocal?: string; // YYYY-MM-DDTHH:mm
  endDateTimeLocal?: string; // YYYY-MM-DDTHH:mm
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD (inclusive in UI; converted to exclusive for API)
}

function assertToken(): string {
  const token = getWorkspaceAccessToken();
  if (!token) {
    throw new Error('SESSION_EXPIRED');
  }
  return token;
}

function addOneDay(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return dt.toISOString().slice(0, 10);
}

export function subtractOneDay(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  return dt.toISOString().slice(0, 10);
}

export function toBangkokRfc3339(localDt: string): string {
  // localDt expected format: YYYY-MM-DDTHH:mm
  const normalized = localDt.length === 16 ? `${localDt}:00` : localDt;
  return `${normalized}+07:00`;
}

export function toLocalDateTimeInput(rfc3339?: string): string {
  if (!rfc3339) return '';
  const dt = new Date(rfc3339);
  if (Number.isNaN(dt.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  const bangkokOffsetMs = 7 * 60 * 60 * 1000;
  const shifted = new Date(dt.getTime() + bangkokOffsetMs);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
    shifted.getUTCDate()
  )}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

const THAI_MONTHS: Record<string, number> = {
  'ม.ค.': 1,
  'มกราคม': 1,
  'ก.พ.': 2,
  'กุมภาพันธ์': 2,
  'มี.ค.': 3,
  'มีนาคม': 3,
  'เม.ย.': 4,
  'เมษายน': 4,
  'พ.ค.': 5,
  'พฤษภาคม': 5,
  'มิ.ย.': 6,
  'มิถุนายน': 6,
  'ก.ค.': 7,
  'กรกฎาคม': 7,
  'ส.ค.': 8,
  'สิงหาคม': 8,
  'ก.ย.': 9,
  'กันยายน': 9,
  'ต.ค.': 10,
  'ตุลาคม': 10,
  'พ.ย.': 11,
  'พฤศจิกายน': 11,
  'ธ.ค.': 12,
  'ธันวาคม': 12,
};

export function parseCampaignDateRange(eventDate?: string): {
  startDateTimeLocal: string;
  endDateTimeLocal: string;
} {
  const pad = (n: number) => String(n).padStart(2, '0');
  const now = new Date();
  const fallbackDate = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  let year = fallbackDate.getFullYear();
  let month = fallbackDate.getMonth() + 1;
  let day = fallbackDate.getDate();
  let startHour = 9;
  let startMin = 0;
  let endHour = 12;
  let endMin = 0;

  if (eventDate) {
    // ISO date match YYYY-MM-DD or UI format DD/MM/YYYY
    const isoMatch = eventDate.match(/(\d{4})-(\d{2})-(\d{2})/);
    const dmyMatch = eventDate.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (isoMatch) {
      year = Number(isoMatch[1]);
      month = Number(isoMatch[2]);
      day = Number(isoMatch[3]);
    } else if (dmyMatch) {
      day = Number(dmyMatch[1]);
      month = Number(dmyMatch[2]);
      const rawYear = Number(dmyMatch[3]);
      year = rawYear > 2400 ? rawYear - 543 : rawYear;
    } else {
      for (const [label, mNum] of Object.entries(THAI_MONTHS)) {
        if (eventDate.includes(label)) {
          month = mNum;
          const datePattern = new RegExp(`(\\d{1,2})\\s*${label.replace('.', '\\.')}\\s*(\\d{4})?`);
          const dm = eventDate.match(datePattern);
          if (dm) {
            day = Number(dm[1]);
            if (dm[2]) {
              const rawYear = Number(dm[2]);
              year = rawYear > 2400 ? rawYear - 543 : rawYear;
            }
          }
          break;
        }
      }
    }

    const timeRange = eventDate.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
    if (timeRange) {
      startHour = Number(timeRange[1]);
      startMin = Number(timeRange[2]);
      endHour = Number(timeRange[3]);
      endMin = Number(timeRange[4]);
    } else {
      const singleTime = eventDate.match(/(\d{1,2}):(\d{2})/);
      if (singleTime) {
        startHour = Number(singleTime[1]);
        startMin = Number(singleTime[2]);
        endHour = Math.min(23, startHour + 2);
        endMin = startMin;
      }
    }
  }

  const datePart = `${year}-${pad(month)}-${pad(day)}`;
  return {
    startDateTimeLocal: `${datePart}T${pad(startHour)}:${pad(startMin)}`,
    endDateTimeLocal: `${datePart}T${pad(endHour)}:${pad(endMin)}`,
  };
}

function buildEventPayload(input: CalendarEventInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    summary: input.summary.trim(),
  };
  if (input.description !== undefined) {
    body.description = input.description.trim();
  }
  if (input.location !== undefined) {
    body.location = input.location.trim();
  }

  if (input.allDay && input.startDate) {
    const endInc = input.endDate && input.endDate >= input.startDate ? input.endDate : input.startDate;
    body.start = { date: input.startDate };
    body.end = { date: addOneDay(endInc) };
  } else if (input.startDateTimeLocal && input.endDateTimeLocal) {
    body.start = {
      dateTime: toBangkokRfc3339(input.startDateTimeLocal),
      timeZone: 'Asia/Bangkok',
    };
    body.end = {
      dateTime: toBangkokRfc3339(input.endDateTimeLocal),
      timeZone: 'Asia/Bangkok',
    };
  }
  return body;
}

function formatBangkokLocalToCalendarUtc(localDt: string): string | null {
  const rfc = toBangkokRfc3339(localDt);
  const parsed = new Date(rfc);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Generates a direct Google Calendar web link (action=TEMPLATE) that works for
 * any Google account without requiring OAuth consent-screen verification or scopes.
 */
export function buildGoogleCalendarTemplateUrl(input: CalendarEventInput): string {
  const url = new URL('https://calendar.google.com/calendar/render');
  url.searchParams.set('action', 'TEMPLATE');
  url.searchParams.set('text', input.summary.trim() || 'กิจกรรม');
  url.searchParams.set('ctz', 'Asia/Bangkok');

  if (input.allDay && input.startDate) {
    const endInc =
      input.endDate && input.endDate >= input.startDate ? input.endDate : input.startDate;
    const endExc = addOneDay(endInc);
    url.searchParams.set(
      'dates',
      `${input.startDate.replace(/-/g, '')}/${endExc.replace(/-/g, '')}`
    );
  } else if (input.startDateTimeLocal) {
    const startUtc = formatBangkokLocalToCalendarUtc(input.startDateTimeLocal);
    if (startUtc) {
      let endUtc = input.endDateTimeLocal
        ? formatBangkokLocalToCalendarUtc(input.endDateTimeLocal)
        : null;
      if (!endUtc || endUtc <= startUtc) {
        const startMs = Date.parse(toBangkokRfc3339(input.startDateTimeLocal));
        const fallbackEnd = new Date(startMs + 2 * 60 * 60 * 1000);
        endUtc = fallbackEnd
          .toISOString()
          .replace(/[-:]/g, '')
          .replace(/\.\d{3}Z$/, 'Z');
      }
      url.searchParams.set('dates', `${startUtc}/${endUtc}`);
    }
  }

  if (input.location?.trim()) {
    url.searchParams.set('location', input.location.trim());
  }
  if (input.description?.trim()) {
    url.searchParams.set('details', input.description.trim());
  }

  return url.toString();
}

export function buildCampaignCalendarInput(camp: {
  title: string;
  summary?: string;
  eventDate?: string;
  eventStartAt?: string;
  startAt?: string;
  endAt?: string;
  location?: string;
  pricingType?: 'free' | 'paid';
  feeAmount?: number;
}): CalendarEventInput {
  const parsed = parseCampaignDateRange(camp.eventDate);
  let startLocal = parsed.startDateTimeLocal;
  let endLocal = parsed.endDateTimeLocal;

  const explicitStart = camp.startAt || camp.eventStartAt;
  if (explicitStart) {
    const exactStart = toLocalDateTimeInput(explicitStart);
    if (exactStart) {
      startLocal = exactStart;
      if (camp.endAt) {
        const exactEnd = toLocalDateTimeInput(camp.endAt);
        if (exactEnd && exactEnd > exactStart) {
          endLocal = exactEnd;
        }
      } else {
        const startMs = Date.parse(explicitStart);
        if (Number.isFinite(startMs)) {
          const threeHoursLater = new Date(startMs + 3 * 60 * 60 * 1000).toISOString();
          endLocal = toLocalDateTimeInput(threeHoursLater) || endLocal;
        }
      }
    }
  }

  const descParts: string[] = [];
  if (camp.summary?.trim()) {
    descParts.push(camp.summary.trim());
  }
  if (camp.eventDate?.trim()) {
    descParts.push(`กำหนดการ: ${camp.eventDate.trim()}`);
  }
  if (camp.pricingType === 'paid' && camp.feeAmount) {
    descParts.push(`ค่าดำเนินการ: ฿${camp.feeAmount}`);
  }

  return {
    summary: camp.title,
    location: camp.location || '',
    description: descParts.join('\n'),
    allDay: false,
    startDateTimeLocal: startLocal,
    endDateTimeLocal: endLocal,
  };
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function buildCalendarIcsContent(
  input: CalendarEventInput,
  uidSeed = 'changemakers-event'
): string {
  const nowUtc = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const safeSeed = uidSeed.replace(/[^a-zA-Z0-9_-]/g, '') || 'event';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Change Makers//Civic Portal Calendar//TH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${safeSeed}-${nowUtc}@changemakers.local`,
    `DTSTAMP:${nowUtc}`,
    `SUMMARY:${escapeIcsText(input.summary.trim() || 'กิจกรรม')}`,
  ];

  if (input.allDay && input.startDate) {
    const endInc =
      input.endDate && input.endDate >= input.startDate ? input.endDate : input.startDate;
    const endExc = addOneDay(endInc);
    lines.push(`DTSTART;VALUE=DATE:${input.startDate.replace(/-/g, '')}`);
    lines.push(`DTEND;VALUE=DATE:${endExc.replace(/-/g, '')}`);
  } else if (input.startDateTimeLocal) {
    const startUtc = formatBangkokLocalToCalendarUtc(input.startDateTimeLocal);
    if (startUtc) {
      let endUtc = input.endDateTimeLocal
        ? formatBangkokLocalToCalendarUtc(input.endDateTimeLocal)
        : null;
      if (!endUtc || endUtc <= startUtc) {
        const startMs = Date.parse(toBangkokRfc3339(input.startDateTimeLocal));
        const fallbackEnd = new Date(startMs + 2 * 60 * 60 * 1000);
        endUtc = fallbackEnd
          .toISOString()
          .replace(/[-:]/g, '')
          .replace(/\.\d{3}Z$/, 'Z');
      }
      lines.push(`DTSTART:${startUtc}`);
      lines.push(`DTEND:${endUtc}`);
    }
  }

  if (input.location?.trim()) {
    lines.push(`LOCATION:${escapeIcsText(input.location.trim())}`);
  }
  if (input.description?.trim()) {
    lines.push(`DESCRIPTION:${escapeIcsText(input.description.trim())}`);
  }

  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n');
}

export function downloadCalendarIcs(input: CalendarEventInput, filename = 'event.ics'): void {
  const ics = buildCalendarIcsContent(input, input.summary);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename.endsWith('.ics') ? filename : `${filename}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

export async function listCalendars(): Promise<CalendarListEntry[]> {
  const token = assertToken();
  const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList');
  url.searchParams.set('minAccessRole', 'reader');
  url.searchParams.set('maxResults', '50');

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`ไม่สามารถโหลดรายการปฏิทินได้ (${res.status}): ${errText}`);
  }
  const data = (await res.json()) as { items?: CalendarListEntry[] };
  return data.items || [];
}

export async function listCalendarEvents(params: {
  calendarId?: string;
  timeMin?: string;
  timeMax?: string;
  q?: string;
  maxResults?: number;
}): Promise<CalendarEventItem[]> {
  const token = assertToken();
  const calId = params.calendarId || 'primary';
  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events`
  );
  url.searchParams.set('singleEvents', 'true');
  url.searchParams.set('orderBy', 'startTime');
  url.searchParams.set('maxResults', String(params.maxResults || 40));
  url.searchParams.set(
    'timeMin',
    params.timeMin || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  );
  if (params.timeMax) {
    url.searchParams.set('timeMax', params.timeMax);
  }
  if (params.q?.trim()) {
    url.searchParams.set('q', params.q.trim());
  }

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`ไม่สามารถโหลดนัดหมายจาก Google Calendar (${res.status}): ${errText}`);
  }
  const data = (await res.json()) as { items?: CalendarEventItem[] };
  return data.items || [];
}

export async function createCalendarEvent(
  calendarId: string,
  input: CalendarEventInput
): Promise<CalendarEventItem> {
  const token = assertToken();
  const target = calendarId || 'primary';
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(target)}/events`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildEventPayload(input)),
    }
  );
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`สร้างกิจกรรมใน Google Calendar ไม่สำเร็จ (${res.status}): ${errText}`);
  }
  return (await res.json()) as CalendarEventItem;
}

export async function updateCalendarEvent(
  calendarId: string,
  eventId: string,
  input: CalendarEventInput
): Promise<CalendarEventItem> {
  const token = assertToken();
  const target = calendarId || 'primary';
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      target
    )}/events/${encodeURIComponent(eventId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildEventPayload(input)),
    }
  );
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`อัปเดตกิจกรรมใน Google Calendar ไม่สำเร็จ (${res.status}): ${errText}`);
  }
  return (await res.json()) as CalendarEventItem;
}

export async function deleteCalendarEvent(
  calendarId: string,
  eventId: string
): Promise<void> {
  const token = assertToken();
  const target = calendarId || 'primary';
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      target
    )}/events/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`ลบกิจกรรมใน Google Calendar ไม่สำเร็จ (${res.status}): ${errText}`);
  }
}

export interface CalendarSyncResult {
  ok: boolean;
  googleCalendarEventId?: string | null;
  htmlLink?: string | null;
  calendarSyncStatus: 'pending' | 'synced' | 'failed';
  error?: string;
}

export async function syncCampaignWithCalendar(params: {
  action: 'upsert' | 'delete';
  firebaseIdToken: string;
  calendarId?: string;
  eventId?: string | null;
  campaign?: {
    id: string;
    title: string;
    summary?: string;
    content?: string;
    location?: string;
    startAt?: string;
    endAt?: string;
  };
}): Promise<CalendarSyncResult> {
  const googleToken = getWorkspaceAccessToken();
  if (!googleToken) {
    return {
      ok: false,
      calendarSyncStatus: 'failed',
      error: 'ยังไม่ได้เชื่อมต่อบัญชี Google Calendar (กดเชื่อมต่อและซิงก์ซ้ำได้)',
    };
  }

  try {
    const res = await fetch('/api/calendar/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.firebaseIdToken}`,
        'x-google-access-token': googleToken,
      },
      body: JSON.stringify({
        action: params.action,
        calendarId: params.calendarId || 'primary',
        eventId: params.eventId || undefined,
        campaign: params.campaign,
      }),
    });

    const data = (await res.json()) as {
      ok?: boolean;
      googleCalendarEventId?: string | null;
      htmlLink?: string | null;
      calendarSyncStatus?: 'pending' | 'synced' | 'failed';
      error?: string;
    };

    if (res.status === 401 && data.error === 'GOOGLE_SESSION_EXPIRED') {
      clearWorkspaceAccessToken();
      return {
        ok: false,
        calendarSyncStatus: 'failed',
        error: 'เซสชัน Google Calendar หมดอายุ กรุณาเชื่อมต่อใหม่แล้วกดซิงก์ซ้ำ',
      };
    }

    if (!res.ok || !data.ok) {
      return {
        ok: false,
        calendarSyncStatus: 'failed',
        error: data.error || 'ซิงก์ Google Calendar ไม่สำเร็จ',
      };
    }

    return {
      ok: true,
      googleCalendarEventId: data.googleCalendarEventId ?? null,
      htmlLink: data.htmlLink ?? null,
      calendarSyncStatus: data.calendarSyncStatus || 'synced',
    };
  } catch (err) {
    return {
      ok: false,
      calendarSyncStatus: 'failed',
      error: err instanceof Error ? err.message : 'ซิงก์ Google Calendar ไม่สำเร็จ',
    };
  }
}

