// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Campaign, CampaignRegistration, UserPublic } from '../types';

type SnapshotCallback = (snap: {
  docs: Array<{ id: string; data: () => unknown }>;
  exists?: () => boolean;
  data?: () => unknown;
}) => void;

const listeners = new Map<string, SnapshotCallback>();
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
  runTransaction: vi.fn(),
  setDoc: vi.fn(async () => undefined),
  updateDoc: (ref: { path: string }, data: unknown) => updateDocMock(ref, data),
  onSnapshot: (target: { path: string }, onNext: SnapshotCallback) => {
    listeners.set(target.path, onNext);
    return () => {
      listeners.delete(target.path);
    };
  },
}));

vi.mock('qrcode', () => ({
  default: {
    toDataURL: vi.fn(async () => 'data:image/png;base64,MOCK'),
  },
}));

vi.mock('../lib/googleWorkspace', () => ({
  connectGoogleWorkspace: vi.fn(),
  formatGoogleWorkspaceAuthError: (err: unknown) => String(err),
  getWorkspaceAccessToken: () => null,
  initWorkspaceAuth: () => () => undefined,
}));

vi.mock('./CalendarWorkspace', () => ({
  CalendarWorkspace: () => <div data-testid="calendar-workspace" />,
}));

import { PortalApp } from './PortalApp';

const CAMPAIGN_UNLIMITED: Campaign = {
  id: 'camp_live_1',
  sourceProjectId: 'proj_1',
  type: 'event',
  title: 'เวทีอาสาพัฒนาชุมชน',
  summary: 'ร่วมลงพื้นที่และแลกเปลี่ยนความคิดเห็น',
  category: 'สิ่งแวดล้อมเมือง',
  eventDate: '20/12/2026',
  location: 'ศูนย์ชุมชนคลองเตย',
  pricingType: 'free',
  feeAmount: 0,
  capacityMode: 'unlimited',
  maxParticipants: 0,
  confirmedCount: 3,
  checkedInCount: 2,
  activeHoldCount: 0,
  status: 'published',
  createdBy: 'uid_admin',
  createdAt: '2026-12-03T09:00:00.000Z',
  updatedAt: '2026-12-03T09:00:00.000Z',
};

const CAMPAIGN_LIMITED: Campaign = {
  id: 'camp_live_2',
  sourceProjectId: 'proj_2',
  type: 'event',
  title: 'อบรมปลอดภัยดิจิทัล',
  summary: 'รับจำนวนจำกัด 10 ที่นั่ง',
  category: 'สิทธิพลเมืองดิจิทัล',
  eventDate: '22/12/2026',
  location: 'Civic Lab',
  pricingType: 'free',
  feeAmount: 0,
  capacityMode: 'limited',
  maxParticipants: 10,
  confirmedCount: 4,
  checkedInCount: 1,
  activeHoldCount: 0,
  status: 'published',
  createdBy: 'uid_admin',
  createdAt: '2026-12-02T09:00:00.000Z',
  updatedAt: '2026-12-02T09:00:00.000Z',
};

const STAFF_USER: UserPublic = {
  uid: 'uid_staff_1',
  displayName: 'ทีมงาน ทดสอบ',
  authProvider: 'google',
  updatedAt: '2026-12-03T09:00:00.000Z',
};

function emitCollection<T extends { id: string }>(path: string, items: T[]) {
  const cb = listeners.get(path);
  if (!cb) throw new Error(`No listener registered for ${path}`);
  cb({
    docs: items.map((item) => ({
      id: item.id,
      data: () => item,
    })),
  });
}

describe('PortalApp News Feed Real Applicants & Attendees UI Tests', () => {
  beforeEach(() => {
    listeners.clear();
    updateDocMock.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it('displays real ผู้สมัคร and ผู้เข้าร่วม counts on every campaign post and updates live', async () => {
    render(
      <PortalApp
        currentUser={null}
        userEmail=""
        userRole="public"
        onRequireAuth={vi.fn()}
      />
    );

    act(() => {
      emitCollection('campaigns', [CAMPAIGN_UNLIMITED, CAMPAIGN_LIMITED]);
      emitCollection('articles', []);
    });

    expect((await screen.findAllByText('เวทีอาสาพัฒนาชุมชน')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('ผู้สมัคร 3 คน').length).toBeGreaterThan(0);
    expect(screen.getAllByText('ผู้เข้าร่วม 2 คน').length).toBeGreaterThan(0);

    expect(screen.getAllByText('ผู้สมัคร 4/10 คน (เหลือ 6 ที่นั่ง)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('ผู้เข้าร่วม 1 คน').length).toBeGreaterThan(0);

    // Public users should NOT see the staff-only roster button
    expect(screen.queryByText(/รายชื่อผู้สมัคร\/ผู้เข้าร่วม/)).toBeNull();

    // Simulate real-time Firestore registration + check-in update
    act(() => {
      emitCollection('campaigns', [
        { ...CAMPAIGN_UNLIMITED, confirmedCount: 5, checkedInCount: 4 },
        { ...CAMPAIGN_LIMITED, confirmedCount: 10, checkedInCount: 7 },
      ]);
    });

    expect(await screen.findAllByText('ผู้สมัคร 5 คน')).not.toHaveLength(0);
    expect(screen.getAllByText('ผู้เข้าร่วม 4 คน').length).toBeGreaterThan(0);
    expect(screen.getAllByText('ผู้สมัคร 10/10 คน (เหลือ 0 ที่นั่ง)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('ผู้เข้าร่วม 7 คน').length).toBeGreaterThan(0);
  });

  it('shows staff roster modal with live applicants vs checked-in attendees and reconciles stale counts', async () => {
    render(
      <PortalApp
        currentUser={STAFF_USER}
        userEmail="staff@example.org"
        userRole="admin"
        onRequireAuth={vi.fn()}
      />
    );

    const staleCamp: Campaign = {
      ...CAMPAIGN_LIMITED,
      confirmedCount: 18,
      checkedInCount: 0,
    };

    act(() => {
      emitCollection('campaigns', [staleCamp]);
      emitCollection('articles', []);
    });

    const rosterButton = await screen.findByRole('button', {
      name: /รายชื่อผู้สมัคร\/ผู้เข้าร่วม \(18\)/,
    });
    fireEvent.click(rosterButton);

    const realRegistrations: Array<CampaignRegistration & { id: string }> = [
      {
        id: 'u_checked',
        uid: 'u_checked',
        campaignId: staleCamp.id,
        fullName: 'สมหญิง เช็กอินแล้ว',
        status: 'checked_in',
        paymentChannel: 'free',
        paymentStatus: 'not_required',
        amountDue: 0,
        registrationSource: 'self',
        participantCode: 'CH-111111',
        createdAt: '2026-12-03T08:00:00.000Z',
        updatedAt: '2026-12-03T09:00:00.000Z',
      },
      {
        id: 'u_confirmed',
        uid: 'u_confirmed',
        campaignId: staleCamp.id,
        fullName: 'สมชาย รอเช็กอิน',
        status: 'confirmed',
        paymentChannel: 'free',
        paymentStatus: 'not_required',
        amountDue: 0,
        registrationSource: 'self',
        participantCode: 'CH-222222',
        createdAt: '2026-12-03T08:30:00.000Z',
        updatedAt: '2026-12-03T08:30:00.000Z',
      },
      {
        id: 'u_cancelled',
        uid: 'u_cancelled',
        campaignId: staleCamp.id,
        fullName: 'วิชัย ยกเลิกแล้ว',
        status: 'cancelled',
        paymentChannel: 'free',
        paymentStatus: 'not_required',
        amountDue: 0,
        registrationSource: 'self',
        createdAt: '2026-12-03T07:00:00.000Z',
        updatedAt: '2026-12-03T07:30:00.000Z',
      },
    ];

    act(() => {
      emitCollection(`campaigns/${staleCamp.id}/registrations`, realRegistrations);
    });

    expect(await screen.findByText('สมหญิง เช็กอินแล้ว')).toBeTruthy();
    expect(screen.getByText('สมชาย รอเช็กอิน')).toBeTruthy();
    expect(
      screen.getByText('ผู้สมัคร 2/10 คน (เหลือ 8 ที่นั่ง) · ผู้เข้าร่วม 1 คน')
    ).toBeTruthy();

    await waitFor(() => {
      expect(updateDocMock).toHaveBeenCalledWith(
        expect.objectContaining({ path: `campaigns/${staleCamp.id}` }),
        expect.objectContaining({
          confirmedCount: 2,
          checkedInCount: 1,
        })
      );
    });

    // Filter to checked-in actual attendees
    fireEvent.click(screen.getByRole('button', { name: 'ผู้เข้าร่วมแล้ว (1)' }));
    expect(screen.getByText('สมหญิง เช็กอินแล้ว')).toBeTruthy();
    expect(screen.queryByText('สมชาย รอเช็กอิน')).toBeNull();
  });
});
