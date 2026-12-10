// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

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
vi.mock('./lib/mediaClient', () => ({
  uploadAvatarImage: async () => 'https://example.com/avatar.jpg',
  uploadMediaImage: async () => 'https://example.com/media.jpg',
  uploadMediaDataUrl: async () => 'https://example.com/media.jpg',
  isDataImageUrl: () => false,
}));

import { fakeAuth, fakeDb, makeFakeUser } from './test/fakeBackend';
import App from './App';

const ADMIN_UID = 'uid_admin';
const MAIN_ORG = 'org_changemakers_main';

function seedAdminOrg() {
  fakeDb.seed(`organizations/${MAIN_ORG}`, {
    id: MAIN_ORG,
    name: 'Change makers · เครือข่ายหลัก',
    ownerUid: ADMIN_UID,
    activeBoardCount: 1,
    vaultKeyVersion: 1,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  });
  fakeDb.seed(`organizations/${MAIN_ORG}/members/${ADMIN_UID}`, {
    uid: ADMIN_UID,
    orgId: MAIN_ORG,
    orgName: 'Change makers · เครือข่ายหลัก',
    role: 'admin',
    displayName: 'Admin Suntisuk',
    joinedVia: 'owner',
    joinedAt: '2026-12-01T00:00:00Z',
  });
  fakeDb.seed(`org_roles/${ADMIN_UID}`, {
    uid: ADMIN_UID,
    role: 'admin',
    displayName: 'Admin Suntisuk',
    email: 'suntisuk.changemaker@gmail.com',
    updatedAt: '2026-12-01T00:00:00Z',
  });
  fakeDb.seed(`users_public/${ADMIN_UID}`, {
    uid: ADMIN_UID,
    displayName: 'Admin Suntisuk',
    primaryOrgId: MAIN_ORG,
    authProvider: 'google',
    updatedAt: '2026-12-01T00:00:00Z',
  });
  fakeDb.seed(`users_private/${ADMIN_UID}`, {
    uid: ADMIN_UID,
    email: 'suntisuk.changemaker@gmail.com',
    pdpaAccepted: true,
    pdpaVersion: '2026-12-v1',
    pdpaAcceptedAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  });
}

function goTo(path: string) {
  window.history.replaceState(null, '', path);
}

async function openProfileModal() {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'เมนูผู้ใช้' }, { timeout: 8000 }));
  fireEvent.click(await screen.findByRole('menuitem', { name: /ตั้งค่าโปรไฟล์ของฉัน/ }));
  expect(await screen.findByText('ตั้งค่าโปรไฟล์ของฉัน')).toBeTruthy();
}

beforeEach(() => {
  fakeDb.reset();
  fakeAuth.reset();
  goTo('/');
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  fakeAuth.setUser(makeFakeUser());
  seedAdminOrg();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Profile settings popup (Phase 1)', () => {
  it('PROFILE-01: editing personal info saves and flags the custom display name', async () => {
    await openProfileModal();

    fireEvent.click(await screen.findByRole('button', { name: 'แก้ไขข้อมูลส่วนตัว' }));
    fireEvent.change(screen.getByLabelText(/ชื่อที่แสดงในระบบ/), {
      target: { value: 'สันติสุข ใจดี' },
    });
    fireEvent.change(screen.getByLabelText('ชื่อ', { exact: true }), {
      target: { value: 'สันติสุข' },
    });
    fireEvent.change(screen.getByLabelText('นามสกุล'), {
      target: { value: 'ใจดี' },
    });
    fireEvent.change(screen.getByLabelText('คำนำหน้าชื่อ'), { target: { value: 'นาย' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกข้อมูลส่วนตัว' }));

    expect(await screen.findByText('บันทึกข้อมูลส่วนตัวเรียบร้อยแล้ว')).toBeTruthy();
    await waitFor(() => {
      const saved = fakeDb.docs.get(`users_public/${ADMIN_UID}`) as Record<string, unknown>;
      expect(saved.displayName).toBe('สันติสุข ใจดี');
      expect(saved.displayNameIsCustom).toBe(true);
      expect(saved.firstName).toBe('สันติสุข');
      expect(saved.salutation).toBe('นาย');
      // Existing fields must survive the profile save.
      expect(saved.primaryOrgId).toBe(MAIN_ORG);
    });
  });

  it('PROFILE-02: login sync keeps a custom display name instead of the provider name', async () => {
    fakeDb.seed(`users_public/${ADMIN_UID}`, {
      uid: ADMIN_UID,
      displayName: 'ชื่อที่ฉันตั้งเอง',
      displayNameIsCustom: true,
      firstName: 'สันติสุข',
      primaryOrgId: MAIN_ORG,
      authProvider: 'google',
      updatedAt: '2026-12-01T00:00:00Z',
    });

    render(<App />);

    expect(await screen.findByText(/ชื่อที่ฉันตั้งเอง/, {}, { timeout: 8000 })).toBeTruthy();
    await waitFor(() => {
      const saved = fakeDb.docs.get(`users_public/${ADMIN_UID}`) as Record<string, unknown>;
      expect(saved.displayName).toBe('ชื่อที่ฉันตั้งเอง');
      expect(saved.firstName).toBe('สันติสุข');
    });
  });

  it('PROFILE-03: contact validation blocks a bad phone, then saves good contact info', async () => {
    await openProfileModal();

    fireEvent.click(await screen.findByRole('button', { name: 'แก้ไขข้อมูลติดต่อ' }));
    fireEvent.change(screen.getByLabelText('เบอร์โทรศัพท์'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกข้อมูลติดต่อ' }));

    expect(await screen.findByText(/เบอร์โทรศัพท์ต้องมีตัวเลข 9/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('เบอร์โทรศัพท์'), { target: { value: '0812345678' } });
    fireEvent.change(screen.getByLabelText(/LINE ID สำหรับติดต่อ/), { target: { value: '@suntisuk' } });
    fireEvent.change(screen.getByLabelText('อีเมลสำหรับติดต่อ'), { target: { value: 'contact@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกข้อมูลติดต่อ' }));

    expect(await screen.findByText('บันทึกข้อมูลติดต่อเรียบร้อยแล้ว')).toBeTruthy();
    await waitFor(() => {
      const saved = fakeDb.docs.get(`users_private/${ADMIN_UID}`) as Record<string, unknown>;
      expect(saved.phone).toBe('0812345678');
      expect(saved.lineContactId).toBe('@suntisuk');
      expect(saved.contactEmail).toBe('contact@example.com');
      // PDPA consent must survive a contact save (merge, not replace).
      expect(saved.pdpaAccepted).toBe(true);
    });
  });

  it('PROFILE-05: saving contact with empty optional fields does not crash (deleteField regression)', async () => {
    await openProfileModal();

    fireEvent.click(await screen.findByRole('button', { name: 'แก้ไขข้อมูลติดต่อ' }));
    // LINE ID left empty on purpose: the save sends deleteField() for it.
    fireEvent.change(screen.getByLabelText('เบอร์โทรศัพท์'), { target: { value: '0812345678' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกข้อมูลติดต่อ' }));

    expect(await screen.findByText('บันทึกข้อมูลติดต่อเรียบร้อยแล้ว')).toBeTruthy();
    await waitFor(() => {
      const saved = fakeDb.docs.get(`users_private/${ADMIN_UID}`) as Record<string, unknown>;
      expect(saved.phone).toBe('0812345678');
      expect(saved.lineContactId).toBeUndefined();
    });
    // Summary re-renders with the saved phone instead of crashing.
    expect(await screen.findByText('0812345678')).toBeTruthy();
  });

  it('PROFILE-04: withdrawing PDPA consent needs confirmation and then reports immediately', async () => {
    await openProfileModal();

    fireEvent.click(await screen.findByRole('button', { name: 'จัดการความยินยอม' }));
    fireEvent.click(await screen.findByRole('button', { name: 'ถอนความยินยอม' }));
    // First press only asks for confirmation; nothing saved yet.
    expect(
      (fakeDb.docs.get(`users_private/${ADMIN_UID}`) as Record<string, unknown>).pdpaAccepted
    ).toBe(true);

    fireEvent.click(await screen.findByRole('button', { name: 'ยืนยันถอนความยินยอม' }));

    expect(await screen.findByText(/ถอนความยินยอมเรียบร้อยแล้ว/)).toBeTruthy();
    await waitFor(() => {
      const saved = fakeDb.docs.get(`users_private/${ADMIN_UID}`) as Record<string, unknown>;
      expect(saved.pdpaAccepted).toBe(false);
    });
  });
});
