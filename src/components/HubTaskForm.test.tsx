// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Organization, Project, ProjectTask, UserPublic } from '../types';

type SnapshotCallback = (snap: {
  docs: Array<{ id: string; data: () => unknown }>;
  empty?: boolean;
}) => void;

const listeners = new Map<string, SnapshotCallback>();
const setDocMock = vi.fn(async (_ref: { path: string }, _data: unknown) => undefined);
const updateDocMock = vi.fn(async (_ref: { path: string }, _data: unknown) => undefined);

vi.mock('../lib/firebase', () => ({
  db: {},
  OperationType: {
    GET: 'get',
    LIST: 'list',
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    WRITE: 'write',
  },
  getFirebaseIdToken: vi.fn(async () => 'mock-token'),
  handleFirestoreError: vi.fn(),
  stripUndefined: <T extends Record<string, unknown>>(obj: T) => obj,
}));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({
    __kind: 'collection',
    path: segments.join('/'),
  }),
  doc: (_db: unknown, ...segments: string[]) => ({
    __kind: 'doc',
    path: segments.join('/'),
  }),
  query: (target: { path: string }) => ({
    __kind: 'query',
    path: target.path,
  }),
  where: () => ({}),
  increment: (n: number) => ({ __increment: n }),
  deleteField: () => ({ __deleteField: true }),
  writeBatch: () => ({
    set: vi.fn(),
    update: vi.fn(),
    commit: vi.fn(async () => undefined),
  }),
  runTransaction: vi.fn(),
  deleteDoc: vi.fn(async () => undefined),
  setDoc: (ref: { path: string }, data: unknown) => setDocMock(ref, data),
  updateDoc: (ref: { path: string }, data: unknown) => updateDocMock(ref, data),
  onSnapshot: (target: { path: string }, onNext: SnapshotCallback) => {
    listeners.set(target.path, onNext);
    return () => {
      listeners.delete(target.path);
    };
  },
}));

vi.mock('jsqr', () => ({
  default: vi.fn(),
}));

vi.mock('../lib/googleCalendar', () => ({
  syncCampaignWithCalendar: vi.fn(),
  toBangkokRfc3339: (v: string) => v,
  toLocalDateTimeInput: (v: string) => v,
}));

vi.mock('../lib/googleWorkspace', () => ({
  connectGoogleWorkspace: vi.fn(),
  formatGoogleWorkspaceAuthError: (err: unknown) => String(err),
  getWorkspaceAccessToken: () => null,
}));

vi.mock('./CalendarWorkspace', () => ({
  CalendarWorkspace: () => <div data-testid="hub-calendar-workspace" />,
}));

vi.mock('./DriveWorkspace', () => ({
  DriveWorkspace: () => <div data-testid="hub-drive-workspace" />,
}));

import { HubApp } from './HubApp';

const ADMIN_USER: UserPublic = {
  uid: 'uid_admin_1',
  displayName: 'ผู้ดูแล ระบบ',
  authProvider: 'google',
  updatedAt: '2026-12-03T09:00:00.000Z',
};

const ACTIVE_ORG: Organization = {
  id: 'org_civichub_main',
  name: 'Change makers · เครือข่ายหลัก',
  ownerUid: 'uid_admin_1',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const PROJECT_1: Project = {
  id: 'proj_1',
  orgId: 'org_civichub_main',
  title: 'โครงการทดสอบกิจกรรม',
  category: 'สิ่งแวดล้อมเมือง',
  status: 'active',
  ownerId: 'uid_admin_1',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

function emitCollection(path: string, items: Array<{ id: string } & object>) {
  const cb = listeners.get(path);
  if (!cb) return;
  cb({
    docs: items.map((item) => ({
      id: item.id,
      data: () => item,
    })),
    empty: items.length === 0,
  });
}

describe('HubApp ProjectTask UI Tests (Optional Location, Meeting Link & Free/Paid Radios)', () => {
  beforeEach(() => {
    listeners.clear();
    setDocMock.mockClear();
    updateDocMock.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it('allows creating a ProjectTask without optional location/meetingLink and defaults to เข้าร่วมฟรี', async () => {
    render(
      <HubApp
        currentUser={ADMIN_USER}
        userRole="admin"
        userEmail="admin@example.org"
        activeOrgId={ACTIVE_ORG.id}
        activeOrg={ACTIVE_ORG}
        primaryOrgId={ACTIVE_ORG.id}
        onRequireAuth={vi.fn()}
      />
    );

    act(() => {
      emitCollection('projects', [PROJECT_1]);
      emitCollection('campaigns', []);
      emitCollection('articles', []);
      emitCollection(`organizations/${ACTIVE_ORG.id}/members`, []);
    });

    const titleInput = await screen.findByPlaceholderText(/เพิ่มกิจกรรม\/อีเว้นท์ใหม่ในโครงการ/);
    const locationInput = screen.getByLabelText('สถานที่จัดกิจกรรม/อีเว้นท์ (ไม่บังคับ)') as HTMLInputElement;
    const meetingInput = screen.getByLabelText('ลิงก์ประชุมออนไลน์ (ไม่บังคับ)') as HTMLInputElement;
    const freeRadio = screen.getByRole('radio', { name: 'เข้าร่วมฟรี' }) as HTMLInputElement;
    const paidRadio = screen.getByRole('radio', { name: 'มีค่าใช้จ่าย' }) as HTMLInputElement;

    expect(locationInput.required).toBe(false);
    expect(meetingInput.required).toBe(false);
    expect(freeRadio.checked).toBe(true);
    expect(paidRadio.checked).toBe(false);
    expect(screen.queryByLabelText('จำนวนค่าใช้จ่าย (บาท)')).toBeNull();

    fireEvent.change(titleInput, { target: { value: 'กิจกรรมอาสาไม่ระบุสถานที่' } });
    fireEvent.click(screen.getByRole('button', { name: /เพิ่มกิจกรรม\/อีเว้นท์/ }));

    await waitFor(() => {
      expect(setDocMock).toHaveBeenCalledTimes(1);
    });

    const [, payload] = setDocMock.mock.calls[0] as unknown as [{ path: string }, ProjectTask];
    expect(payload.title).toBe('กิจกรรมอาสาไม่ระบุสถานที่');
    expect(payload.location).toBeUndefined();
    expect(payload.meetingLink).toBeUndefined();
    expect(payload.pricingType).toBe('free');
    expect(payload.feeAmount).toBeUndefined();
  });

  it('toggles มีค่าใช้จ่าย radio input, saves optional location/meetingLink, and renders them on the task card', async () => {
    render(
      <HubApp
        currentUser={ADMIN_USER}
        userRole="admin"
        userEmail="admin@example.org"
        activeOrgId={ACTIVE_ORG.id}
        activeOrg={ACTIVE_ORG}
        primaryOrgId={ACTIVE_ORG.id}
        onRequireAuth={vi.fn()}
      />
    );

    act(() => {
      emitCollection('projects', [PROJECT_1]);
      emitCollection('campaigns', []);
      emitCollection('articles', []);
      emitCollection(`organizations/${ACTIVE_ORG.id}/members`, []);
    });

    const titleInput = await screen.findByPlaceholderText(/เพิ่มกิจกรรม\/อีเว้นท์ใหม่ในโครงการ/);
    const locationInput = screen.getByLabelText('สถานที่จัดกิจกรรม/อีเว้นท์ (ไม่บังคับ)');
    const meetingInput = screen.getByLabelText('ลิงก์ประชุมออนไลน์ (ไม่บังคับ)');
    const freeRadio = screen.getByRole('radio', { name: 'เข้าร่วมฟรี' }) as HTMLInputElement;
    const paidRadio = screen.getByRole('radio', { name: 'มีค่าใช้จ่าย' }) as HTMLInputElement;

    fireEvent.change(titleInput, { target: { value: 'เวิร์กชอปมีค่าใช้จ่าย' } });
    fireEvent.change(locationInput, { target: { value: 'ห้องประชุมชั้น 2' } });
    fireEvent.change(meetingInput, { target: { value: 'meet.google.com/abc-defg-hij' } });

    // Select มีค่าใช้จ่าย radio -> fee input appears
    fireEvent.click(paidRadio);
    expect(paidRadio.checked).toBe(true);
    const feeInput = screen.getByLabelText('จำนวนค่าใช้จ่าย (บาท)') as HTMLInputElement;
    fireEvent.change(feeInput, { target: { value: '300' } });

    // Switch back to เข้าร่วมฟรี -> fee input clears and hides, then back to มีค่าใช้จ่าย
    fireEvent.click(freeRadio);
    expect(screen.queryByLabelText('จำนวนค่าใช้จ่าย (บาท)')).toBeNull();
    fireEvent.click(paidRadio);
    const feeInputAgain = screen.getByLabelText('จำนวนค่าใช้จ่าย (บาท)') as HTMLInputElement;
    expect(feeInputAgain.value).toBe('');
    fireEvent.change(feeInputAgain, { target: { value: '250' } });

    fireEvent.click(screen.getByRole('button', { name: /เพิ่มกิจกรรม\/อีเว้นท์/ }));

    await waitFor(() => {
      expect(setDocMock).toHaveBeenCalledTimes(1);
    });

    const [targetRef, payload] = setDocMock.mock.calls[0] as unknown as [
      { path: string },
      ProjectTask,
    ];
    expect(targetRef.path).toMatch(/^projects\/proj_1\/tasks\//);
    expect(payload.location).toBe('ห้องประชุมชั้น 2');
    expect(payload.meetingLink).toBe('https://meet.google.com/abc-defg-hij');
    expect(payload.pricingType).toBe('paid');
    expect(payload.feeAmount).toBe(250);

    // Emit task snapshot to verify board card rendering
    act(() => {
      emitCollection('projects/proj_1/tasks', [payload]);
    });

    expect(await screen.findByText('เวิร์กชอปมีค่าใช้จ่าย')).toBeTruthy();
    expect(screen.getByText('ห้องประชุมชั้น 2')).toBeTruthy();
    expect(screen.getByText('มีค่าใช้จ่าย (250 บาท)')).toBeTruthy();
    const meetingAnchor = screen.getByRole('link', { name: /ลิงก์ประชุม/ }) as HTMLAnchorElement;
    expect(meetingAnchor.href).toBe('https://meet.google.com/abc-defg-hij');
  });
});
