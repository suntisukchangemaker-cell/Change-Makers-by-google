// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/firestore', async () => (await import('./test/fakeBackend')).firestoreMock());
vi.mock('firebase/auth', async () => (await import('./test/fakeBackend')).authMock());
vi.mock('./lib/firebase', async () => {
  const { fakeAuth } = await import('./test/fakeBackend');
  return {
    auth: {
      get currentUser() {
        return fakeAuth.currentUser;
      },
    },
    db: {},
    OperationType: {
      CREATE: 'create',
      UPDATE: 'update',
      DELETE: 'delete',
      LIST: 'list',
      GET: 'get',
      WRITE: 'write',
    },
    stripUndefined: (x: unknown) => x,
    getFirebaseIdToken: async () => 'fake-id-token',
  };
});

import { fakeDb } from './test/fakeBackend';
import {
  CALENDAR_SCOPES,
  __setGoogleForTest,
  buildGoogleCalendarEventBody,
  dataUrlToBlob,
  friendlyGoogleError,
  requestGoogleAccessToken,
  tryAutoAddToGoogleCalendar,
  tryDeleteFromGoogleCalendar,
} from './lib/googleClient';
import { registerForEvent } from './lib/eventRegistration';
import type { CivicEvent } from './types';

const UID = 'uid_member1';

function makeEvent(overrides: Partial<CivicEvent> = {}): CivicEvent {
  const start = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  const end = new Date(Date.now() + 7 * 24 * 3600 * 1000 + 3 * 3600 * 1000).toISOString();
  const open = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const close = new Date(Date.now() + 6 * 24 * 3600 * 1000).toISOString();
  return {
    id: 'ev_google1',
    orgId: 'org_main',
    title: 'กิจกรรมทดสอบ Google Sync',
    description: 'รายละเอียดกิจกรรม',
    startAt: start,
    endAt: end,
    startAtMs: Date.parse(start),
    endAtMs: Date.parse(end),
    venueName: 'ห้องประชุมใหญ่',
    venueAddress: 'กรุงเทพฯ',
    capacity: 50,
    activeCount: 0,
    feeTHB: 0,
    registrationOpenAt: open,
    registrationCloseAt: close,
    registrationOpenAtMs: Date.parse(open),
    registrationCloseAtMs: Date.parse(close),
    flowStage: 'public',
    status: 'scheduled',
    staffUids: [],
    createdByUid: 'uid_admin',
    createdAt: open,
    updatedAt: open,
    ...overrides,
  };
}

const fetchCalls: Array<{ url: string; init: RequestInit }> = [];

function stubGoogleApis() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      fetchCalls.push({ url: String(url), init });
      const u = String(url);
      if (u.includes('/calendar/v3/users/me/calendarList')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: 'primary', summary: 'My calendar', primary: true },
              { id: 'work@example.com', summary: 'Work calendar' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.includes('/calendar/v3/calendars/') && (init.method || 'GET') === 'POST') {
        return new Response(JSON.stringify({ id: 'gcal_event_123' }), { status: 200 });
      }
      if (u.includes('/calendar/v3/calendars/') && init.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    })
  );
}

function stubGisSuccess() {
  __setGoogleForTest({
    oauth2: {
      initTokenClient: (config) => ({
        requestAccessToken: () => config.callback({ access_token: 'ya29.test-token', expires_in: 3600 }),
      }),
    },
  });
}

beforeEach(() => {
  fakeDb.reset();
  fetchCalls.length = 0;
  stubGoogleApis();
  stubGisSuccess();
});

afterEach(() => {
  vi.unstubAllGlobals();
  __setGoogleForTest(undefined);
});

describe('Google Calendar sync (Phase 2)', () => {
  it('GCAL-01: event body carries title, place and Asia/Bangkok times', () => {
    const ev = makeEvent();
    const body = buildGoogleCalendarEventBody(ev);
    expect(body.summary).toBe(ev.title);
    expect(body.location).toContain('ห้องประชุมใหญ่');
    expect(body.start).toEqual({ dateTime: ev.startAt, timeZone: 'Asia/Bangkok' });
    expect(CALENDAR_SCOPES.length).toBe(2);
  });

  it('GCAL-02: auto-sync creates the calendar event and remembers its id', async () => {
    fakeDb.seed(`users_private/${UID}`, {
      uid: UID,
      googleCalendarId: 'primary',
      googleCalendarSummary: 'My calendar',
      googleCalendarAutoSync: true,
      updatedAt: new Date().toISOString(),
    });

    const outcome = await tryAutoAddToGoogleCalendar({ uid: UID, event: makeEvent() });

    expect(outcome.status).toBe('created');
    if (outcome.status === 'created') expect(outcome.googleEventId).toBe('gcal_event_123');
    const priv = fakeDb.docs.get(`users_private/${UID}`) as Record<string, unknown>;
    expect(priv.googleCalendarEventIds).toEqual({ ev_google1: 'gcal_event_123' });
    const createCall = fetchCalls.find((c) => c.url.includes('/calendars/primary/events'));
    expect(createCall?.init.method).toBe('POST');
  });

  it('GCAL-03: auto-sync stays silent when the user has not enabled it', async () => {
    fakeDb.seed(`users_private/${UID}`, {
      uid: UID,
      googleCalendarId: 'primary',
      googleCalendarAutoSync: false,
      updatedAt: new Date().toISOString(),
    });

    const outcome = await tryAutoAddToGoogleCalendar({ uid: UID, event: makeEvent() });

    expect(outcome.status).toBe('skipped');
    expect(fetchCalls).toHaveLength(0);
  });

  it('GCAL-04: cancelling deletes the remote event and clears the mapping', async () => {
    fakeDb.seed(`users_private/${UID}`, {
      uid: UID,
      googleCalendarId: 'primary',
      googleCalendarAutoSync: true,
      googleCalendarEventIds: { ev_google1: 'gcal_event_123' },
      updatedAt: new Date().toISOString(),
    });

    const result = await tryDeleteFromGoogleCalendar({ uid: UID, eventId: 'ev_google1' });

    expect(result.deleted).toBe(true);
    const priv = fakeDb.docs.get(`users_private/${UID}`) as Record<string, unknown>;
    expect(priv.googleCalendarEventIds).toEqual({});
    expect(fetchCalls.some((c) => c.init.method === 'DELETE' && c.url.includes('gcal_event_123'))).toBe(true);
  });

  it('GCAL-05: registration auto-adds to Google Calendar when opted in (Members Portal user)', async () => {
    const ev = makeEvent();
    fakeDb.seed(`events/${ev.id}`, { ...ev });
    fakeDb.seed(`users_private/${UID}`, {
      uid: UID,
      googleCalendarId: 'primary',
      googleCalendarAutoSync: true,
      updatedAt: new Date().toISOString(),
    });

    const result = await registerForEvent({ event: ev, uid: UID, displayName: 'สมาชิกทดสอบ' });

    expect(result.calendarOutcome.status).toBe('created');
    expect(fakeDb.docs.has(`events/${ev.id}/registrations/${UID}`)).toBe(true);
    const priv = fakeDb.docs.get(`users_private/${UID}`) as Record<string, unknown>;
    expect(priv.googleCalendarEventIds).toEqual({ ev_google1: 'gcal_event_123' });
  });

  it('GCAL-06: dataUrlToBlob decodes a PNG data URL without fetching it (CSP-safe)', async () => {
    // 'hello' in base64 with a PNG mime head.
    const blob = dataUrlToBlob('data:image/png;base64,aGVsbG8=');
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBe(5);
    expect(await blob.text()).toBe('hello');
  });

  it('GCAL-07: a denied Google consent becomes a friendly Thai error', async () => {
    __setGoogleForTest({
      oauth2: {
        initTokenClient: (config) => ({
          requestAccessToken: () =>
            config.error_callback?.({ type: 'access_denied', message: 'access_denied' }),
        }),
      },
    });

    await expect(requestGoogleAccessToken(CALENDAR_SCOPES, { prompt: 'consent' })).rejects.toThrow('access_denied');
    expect(friendlyGoogleError(new Error('access_denied'))).toContain('ยกเลิกการเชื่อมต่อ');
  });
});
