// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  readUserPrivate: vi.fn(),
  updateUserPrivate: vi.fn(async () => undefined),
  requestGoogleAccessToken: vi.fn(async () => 'ya29.test-token'),
  listGoogleCalendars: vi.fn(async () => [
    { id: 'primary', summary: 'My calendar', primary: true },
    { id: 'work@example.com', summary: 'Work calendar' },
  ]),
  createGoogleCalendarEvent: vi.fn(async () => 'gcal_new_1'),
  deleteGoogleCalendarEvent: vi.fn(async () => undefined),
  dataUrlToBlob: vi.fn(() => new Blob(['png-bytes'], { type: 'image/png' })),
  findOrCreateDriveFolder: vi.fn(async () => ({ id: 'folder_1', name: 'Change makers' })),
  uploadFileToDriveFolder: vi.fn(async () => 'drive_file_1'),
  markCalendarPromptDismissedLocally: vi.fn(() => undefined),
  hasCalendarPromptDismissedLocally: vi.fn(() => false),
  friendlyGoogleError: (err: unknown) => (err instanceof Error ? err.message : 'เชื่อมต่อ Google ไม่สำเร็จ'),
  CALENDAR_SCOPES: ['calendar.scope'],
  DRIVE_SCOPES: ['drive.scope'],
}));

vi.mock('firebase/firestore', async () => (await import('./test/fakeBackend')).firestoreMock());
vi.mock('./lib/firebase', () => ({ db: {} }));
vi.mock('./lib/googleClient', () => mocks);

import {
  EventGoogleActions,
  GoogleCalendarSection,
  GoogleCalendarSignupPrompt,
  GoogleDriveSection,
} from './components/GoogleSettingsSections';
import type { CivicEvent } from './types';

const UID = 'uid_member1';

function makeEvent(): CivicEvent {
  const start = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  const end = new Date(Date.now() + 7 * 24 * 3600 * 1000 + 3 * 3600 * 1000).toISOString();
  return {
    id: 'ev_google1',
    orgId: 'org_main',
    title: 'กิจกรรมทดสอบปุ่ม Google',
    startAt: start,
    endAt: end,
    venueName: 'ห้องประชุม',
    capacity: 50,
    activeCount: 0,
    registrationOpenAt: start,
    registrationCloseAt: start,
    flowStage: 'public',
    status: 'scheduled',
    staffUids: [],
    createdByUid: 'uid_admin',
    createdAt: start,
    updatedAt: start,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readUserPrivate.mockResolvedValue(null);
  mocks.updateUserPrivate.mockResolvedValue(undefined);
  mocks.requestGoogleAccessToken.mockResolvedValue('ya29.test-token');
  mocks.listGoogleCalendars.mockResolvedValue([
    { id: 'primary', summary: 'My calendar', primary: true },
    { id: 'work@example.com', summary: 'Work calendar' },
  ]);
  mocks.createGoogleCalendarEvent.mockResolvedValue('gcal_new_1');
  mocks.deleteGoogleCalendarEvent.mockResolvedValue(undefined);
  mocks.findOrCreateDriveFolder.mockResolvedValue({ id: 'folder_1', name: 'Change makers' });
  mocks.uploadFileToDriveFolder.mockResolvedValue('drive_file_1');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Event Google actions (pass page)', () => {
  it('GA-01: connected user can add this event to their chosen calendar', async () => {
    mocks.readUserPrivate.mockResolvedValue({
      uid: UID,
      googleCalendarId: 'work@example.com',
      googleCalendarSummary: 'Work calendar',
      googleCalendarAutoSync: false,
      updatedAt: new Date().toISOString(),
    });

    render(<EventGoogleActions event={makeEvent()} uid={UID} isOrgMember={false} />);
    fireEvent.click(await screen.findByRole('button', { name: /เพิ่มเข้าปฏิทินที่เลือกของฉัน/ }));

    expect(await screen.findByText('เพิ่มกิจกรรมลง Google Calendar ของท่านเรียบร้อยแล้ว')).toBeTruthy();
    expect(mocks.createGoogleCalendarEvent).toHaveBeenCalledWith(
      'ya29.test-token',
      'work@example.com',
      expect.objectContaining({ id: 'ev_google1' })
    );
  });

  it('GA-02: event already in calendar offers remote delete', async () => {
    mocks.readUserPrivate.mockResolvedValue({
      uid: UID,
      googleCalendarId: 'primary',
      googleCalendarEventIds: { ev_google1: 'gcal_old_9' },
      updatedAt: new Date().toISOString(),
    });

    render(<EventGoogleActions event={makeEvent()} uid={UID} isOrgMember={false} />);
    fireEvent.click(await screen.findByRole('button', { name: /ลบออกจาก Google Calendar ของฉัน/ }));

    expect(await screen.findByText('ลบออกจาก Google Calendar ของท่านเรียบร้อยแล้ว')).toBeTruthy();
    expect(mocks.deleteGoogleCalendarEvent).toHaveBeenCalledWith('ya29.test-token', 'primary', 'gcal_old_9');
  });

  it('GA-03: unconnected user sees no Google buttons (template link remains the fallback)', async () => {
    mocks.readUserPrivate.mockResolvedValue({ uid: UID, updatedAt: new Date().toISOString() });
    const { container } = render(
      <EventGoogleActions event={makeEvent()} uid={UID} isOrgMember={false} qrDataUrl="data:image/png;base64,AAAA" showDrive />
    );
    await waitFor(() => expect(mocks.readUserPrivate).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('GA-04: org member can save the QR pass image to Google Drive', async () => {
    mocks.readUserPrivate.mockResolvedValue({
      uid: UID,
      googleDriveEnabled: true,
      googleDriveFolderId: 'folder_existing',
      googleDriveFolderName: 'Change makers',
      updatedAt: new Date().toISOString(),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ blob: async () => new Blob(['png-bytes'], { type: 'image/png' }) }))
    );

    render(
      <EventGoogleActions
        event={makeEvent()}
        uid={UID}
        isOrgMember
        qrDataUrl="data:image/png;base64,AAAA"
        showDrive
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: /บันทึกบัตร QR ลง Google Drive/ }));

    expect(await screen.findByText(/บันทึกบัตร QR ลง Google Drive แล้ว/)).toBeTruthy();
    expect(mocks.uploadFileToDriveFolder).toHaveBeenCalledWith(
      'ya29.test-token',
      'folder_existing',
      'qr-pass-ev_google1.png',
      expect.any(Blob),
      'image/png'
    );
  });
});

describe('Profile Google sections', () => {
  it('GA-05: Drive section is locked for web members', async () => {
    render(<GoogleDriveSection uid={UID} isOrgMember={false} />);
    expect(await screen.findByText(/Google Drive เปิดใช้สำหรับสมาชิกองค์กร/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /เชื่อมต่อ Google Drive/ })).toBeNull();
  });

  it('GA-07: signup prompt connects the primary calendar and remembers being asked', async () => {
    const onClose = vi.fn();
    render(<GoogleCalendarSignupPrompt uid={UID} open onClose={onClose} />);

    fireEvent.click(await screen.findByRole('button', { name: 'เชื่อมต่อ Google Calendar เลย' }));

    expect(await screen.findByText(/เชื่อมต่อ Google Calendar เรียบร้อยแล้ว/)).toBeTruthy();
    expect(mocks.updateUserPrivate).toHaveBeenCalledWith(
      UID,
      expect.objectContaining({ googleCalendarId: 'primary', googleCalendarPromptDismissedAt: expect.any(String) })
    );
    fireEvent.click(screen.getByRole('button', { name: 'เรียบร้อย ปิดหน้าต่าง' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('GA-08: signup prompt "ภายหลัง" is remembered so it is not shown again', async () => {
    const onClose = vi.fn();
    render(<GoogleCalendarSignupPrompt uid={UID} open onClose={onClose} />);

    fireEvent.click(await screen.findByRole('button', { name: /ภายหลัง/ }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.updateUserPrivate).toHaveBeenCalledWith(
      UID,
      expect.objectContaining({ googleCalendarPromptDismissedAt: expect.any(String) })
    );
    expect(mocks.requestGoogleAccessToken).not.toHaveBeenCalled();
  });

  it('GA-06: calendar connect saves the primary calendar as the default', async () => {
    mocks.readUserPrivate.mockResolvedValue(null);
    render(<GoogleCalendarSection uid={UID} />);

    fireEvent.click(await screen.findByRole('button', { name: 'เชื่อมต่อ Google Calendar' }));

    expect(await screen.findByText(/เชื่อมต่อ Google Calendar เรียบร้อยแล้ว/)).toBeTruthy();
    expect(mocks.updateUserPrivate).toHaveBeenCalledWith(
      UID,
      expect.objectContaining({ googleCalendarId: 'primary', googleCalendarAutoSync: false })
    );
  });
});
