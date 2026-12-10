// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CivicEvent } from './types';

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

import { fakeAuth, fakeDb } from './test/fakeBackend';
import { MyEventsPage } from './components/MyEventsPage';

// Fixed "now": 2026-12-10 10:00 in Bangkok.
const NOW = Date.parse('2026-12-10T03:00:00.000Z');

function makeEvent(overrides: Partial<CivicEvent> = {}): CivicEvent {
  const startAt = overrides.startAt ?? '2026-12-20T02:00:00.000Z';
  const endAt = overrides.endAt ?? '2026-12-20T05:00:00.000Z';
  return {
    id: 'ev_next',
    orgId: 'org_alpha',
    title: 'เวิร์กชอปถ่ายภาพในอนาคต',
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

const evToday = makeEvent({
  id: 'ev_today',
  title: 'กิจกรรมวันนี้กำลังจัดอยู่',
  startAt: '2026-12-10T01:00:00.000Z',
  endAt: '2026-12-10T06:00:00.000Z',
  registrationCloseAt: '2026-12-10T00:00:00.000Z',
});
const evNext = makeEvent({ id: 'ev_next' });
const evPast = makeEvent({
  id: 'ev_past',
  title: 'กิจกรรมที่ผ่านมา',
  startAt: '2026-12-01T02:00:00.000Z',
  endAt: '2026-12-01T05:00:00.000Z',
  registrationCloseAt: '2026-11-30T00:00:00.000Z',
});
const evCancelled = makeEvent({
  id: 'ev_cancelled',
  title: 'กิจกรรมที่ยกเลิกการลงทะเบียน',
  startAt: '2026-12-25T02:00:00.000Z',
  endAt: '2026-12-25T05:00:00.000Z',
  registrationCloseAt: '2026-12-24T00:00:00.000Z',
});
const ALL_EVENTS = [evToday, evNext, evPast, evCancelled];

function seedRegistration(event: CivicEvent, status: string, extra: Record<string, unknown> = {}) {
  fakeDb.seed(`events/${event.id}`, { ...event });
  fakeDb.seed(`events/${event.id}/registrations/usr_admin`, {
    eventId: event.id,
    orgId: event.orgId,
    uid: 'usr_admin',
    displayName: 'Admin Suntisuk',
    status,
    qrToken: `CMK-${event.id}`,
    createdAt: '2026-12-05T00:00:00.000Z',
    ...extra,
  });
}

function renderPage(overrides: Partial<React.ComponentProps<typeof MyEventsPage>> = {}) {
  const props: React.ComponentProps<typeof MyEventsPage> = {
    events: ALL_EVENTS,
    currentUid: 'usr_admin',
    nowMs: NOW,
    onNavigateEventDetail: vi.fn(),
    onNavigateEventPass: vi.fn(),
    onNavigateEventsList: vi.fn(),
    onRequireLogin: vi.fn(),
    ...overrides,
  };
  render(<MyEventsPage {...props} />);
  return props;
}

beforeEach(() => {
  fakeDb.reset();
  fakeAuth.reset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('กิจกรรมของฉัน schedule page', () => {
  it('shows upcoming registrations grouped by day with Thai headers and times', async () => {
    seedRegistration(evToday, 'registered');
    seedRegistration(evNext, 'registered');
    seedRegistration(evPast, 'registered');
    seedRegistration(evCancelled, 'cancelled', { cancelledAt: '2026-12-06T00:00:00.000Z' });
    const props = renderPage();

    expect(await screen.findByText('เวิร์กชอปถ่ายภาพในอนาคต')).toBeTruthy();
    expect(screen.getByText('กิจกรรมวันนี้กำลังจัดอยู่')).toBeTruthy();
    // Today group carries the วันนี้ badge and the ongoing label.
    expect(screen.getAllByText('วันนี้').length).toBeGreaterThan(0);
    expect(screen.getByText('กำลังจัดอยู่ตอนนี้')).toBeTruthy();
    // Bangkok time range chips.
    expect(screen.getByText('09:00 - 12:00 น.')).toBeTruthy();
    expect(screen.getByText('08:00 - 13:00 น.')).toBeTruthy();
    // Past and cancelled registrations stay out of the default upcoming view.
    expect(screen.queryByText('กิจกรรมที่ผ่านมา')).toBeNull();
    expect(screen.queryByText('กิจกรรมที่ยกเลิกการลงทะเบียน')).toBeNull();

    fireEvent.click(screen.getAllByRole('button', { name: 'ดูบัตร QR ของฉัน' })[1]);
    expect(props.onNavigateEventPass).toHaveBeenCalledWith('ev_next');
    fireEvent.click(screen.getByRole('button', { name: 'เวิร์กชอปถ่ายภาพในอนาคต' }));
    expect(props.onNavigateEventDetail).toHaveBeenCalledWith('ev_next');
  });

  it('shows past events under the past filter and cancelled ones under cancelled', async () => {
    seedRegistration(evPast, 'checked_in', { checkedInAt: '2026-12-01T02:30:00.000Z' });
    seedRegistration(evCancelled, 'cancelled', { cancelledAt: '2026-12-06T00:00:00.000Z' });
    renderPage();

    // Nothing upcoming yet.
    expect(await screen.findByText('ไม่มีกิจกรรมในหมวดนี้')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /ที่ผ่านมา/ }));
    expect(await screen.findByText('กิจกรรมที่ผ่านมา')).toBeTruthy();
    expect(screen.getByText('เช็กอินแล้ว')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /ยกเลิกแล้ว/ }));
    expect(await screen.findByText('กิจกรรมที่ยกเลิกการลงทะเบียน')).toBeTruthy();
    expect(screen.getByText('ยกเลิกการลงทะเบียนแล้ว')).toBeTruthy();
    // A cancelled registration offers re-registration, not the QR pass.
    expect(screen.queryByRole('button', { name: 'ดูบัตร QR ของฉัน' })).toBeNull();
    expect(screen.getByRole('button', { name: /ดูรายละเอียดและลงทะเบียนใหม่/ })).toBeTruthy();
  });

  it('shows a friendly empty state linking to all events', async () => {
    const props = renderPage();
    expect(await screen.findByText('ยังไม่มีกิจกรรมที่ลงทะเบียน')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /ดูกิจกรรมทั้งหมด/ }));
    expect(props.onNavigateEventsList).toHaveBeenCalledTimes(1);
  });

  it('cancels a future registration from the card via the confirm popup and returns the seat', async () => {
    seedRegistration(evNext, 'registered');
    renderPage();

    expect(await screen.findByText('เวิร์กชอปถ่ายภาพในอนาคต')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิกการลงทะเบียน' }));
    expect(await screen.findByText('ยกเลิกการลงทะเบียน?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันยกเลิกการลงทะเบียน' }));

    await waitFor(() => {
      const reg = fakeDb.docs.get('events/ev_next/registrations/usr_admin') as Record<
        string,
        unknown
      >;
      expect(reg.status).toBe('cancelled');
      expect((fakeDb.docs.get('events/ev_next') as Record<string, unknown>).activeCount).toBe(0);
    });
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('ที่นั่งถูกคืนสู่ระบบทันที');
    // The cancelled card leaves the default upcoming view.
    await waitFor(() => {
      expect(screen.queryByText('เวิร์กชอปถ่ายภาพในอนาคต')).toBeNull();
    });
  });

  it('shows a search box once there are 10+ registrations and filters by title', async () => {
    const many: CivicEvent[] = [];
    for (let i = 0; i < 11; i += 1) {
      const ev = makeEvent({
        id: `ev_s${i}`,
        title: i === 3 ? 'กิจกรรมค้นหาพิเศษ' : `กิจกรรมทั่วไปหมายเลข ${i}`,
        startAt: '2026-12-20T02:00:00.000Z',
        endAt: '2026-12-20T05:00:00.000Z',
        registrationCloseAt: '2026-12-19T00:00:00.000Z',
      });
      many.push(ev);
      seedRegistration(ev, 'registered');
    }
    renderPage({ events: many });

    const search = await screen.findByLabelText('ค้นหากิจกรรมของฉัน');
    expect(screen.getByText('กิจกรรมทั่วไปหมายเลข 0')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'ค้นหาพิเศษ' } });
    await waitFor(() => {
      expect(screen.getByText('กิจกรรมค้นหาพิเศษ')).toBeTruthy();
      expect(screen.queryByText('กิจกรรมทั่วไปหมายเลข 0')).toBeNull();
    });

    fireEvent.change(search, { target: { value: 'ไม่มีกิจกรรมนี้' } });
    expect(await screen.findByText('ไม่พบกิจกรรมที่ค้นหา')).toBeTruthy();
  });

  it('asks a signed-out visitor to log in before viewing the schedule', async () => {
    const props = renderPage({ currentUid: null });
    expect(await screen.findByText('เข้าสู่ระบบเพื่อดูกิจกรรมของฉัน')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบเพื่อดูกิจกรรมของฉัน' }));
    await waitFor(() => {
      expect(props.onRequireLogin).toHaveBeenCalledWith('/my-events');
    });
  });
});
