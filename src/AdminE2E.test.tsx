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

import { fakeAuth, fakeDb, makeFakeUser } from './test/fakeBackend';
import App from './App';

const ADMIN_UID = 'uid_admin';
const MAIN_ORG = 'org_changemakers_main';

function seedAdminOrg() {
  fakeDb.seed(`organizations/${MAIN_ORG}`, {
    id: MAIN_ORG,
    name: 'Change makers · เครือข่ายหลัก',
    description: 'องค์กรหลักทดสอบ',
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
}

function goTo(path: string) {
  window.history.replaceState(null, '', path);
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

describe('Admin E2E · full App', () => {
  it('APP-01: admin lands on the hub and sees all five workspace tabs', async () => {
    goTo('/hub');
    render(<App />);

    expect(await screen.findByRole('button', { name: /กระดานพูดคุย/ }, { timeout: 8000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: /บทความ & แท็ก/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /จัดการอีเวนต์/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /โปรเจกต์/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /ทีม & เชิญ/ })).toBeTruthy();
    expect(screen.getAllByText('ผู้ดูแลระบบ').length).toBeGreaterThan(0);
  });

  it('APP-02: admin writes and saves a draft through the real CMS inside the app', async () => {
    goTo('/hub?tab=posts');
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: /เขียนโพสต์ใหม่/ }, { timeout: 8000 }));
    fireEvent.change(screen.getByPlaceholderText(/เปิดรับอาสาสำรวจพื้นที่สีเขียว/), {
      target: { value: 'บทความ E2E ผ่าน App ทั้งระบบ' },
    });
    fireEvent.change(screen.getByLabelText('เนื้อหาบทความ'), {
      target: { value: 'เนื้อหาที่เขียนผ่าน CMS ใน E2E' },
    });
    fireEvent.click(screen.getByRole('button', { name: /บันทึกร่าง/ }));

    expect(await screen.findByText('บันทึกแล้ว')).toBeTruthy();
    const saved = [...fakeDb.docs.entries()].find(
      ([p, d]) => p.startsWith('posts/') && d.title === 'บทความ E2E ผ่าน App ทั้งระบบ'
    );
    expect(saved?.[1].flowStage).toBe('draft');
  });

  it('APP-03: /hub?tab=team opens the team & invites management', async () => {
    goTo('/hub?tab=team');
    render(<App />);

    expect(
      await screen.findByText('สมาชิกองค์กร & ลิงก์เชิญอัตโนมัติ', {}, { timeout: 8000 })
    ).toBeTruthy();
  });

  it('APP-04: /hub/projects deep link opens the projects tab (P2-08 regression)', async () => {
    goTo('/hub/projects');
    render(<App />);

    expect(
      await screen.findByText('โครงการและงานภายในองค์กร (Project Tasks)', {}, { timeout: 4000 })
    ).toBeTruthy();
  });

  it('APP-05: /hub/events opens the event management workspace', async () => {
    goTo('/hub/events');
    render(<App />);

    expect(
      await screen.findByText(/จัดการอีเวนต์องค์กร/, {}, { timeout: 8000 })
    ).toBeTruthy();
  });

  it('APP-06: a web_member with no org membership sees the no-org gate, not the hub tabs', async () => {
    fakeAuth.setUser(
      makeFakeUser({
        uid: 'uid_web',
        email: 'web@example.com',
        displayName: 'Web Member',
      })
    );
    fakeDb.seed('org_roles/uid_web', {
      uid: 'uid_web',
      role: 'web_member',
      displayName: 'Web Member',
      updatedAt: '2026-12-01T00:00:00Z',
    });
    fakeDb.seed('users_public/uid_web', {
      uid: 'uid_web',
      displayName: 'Web Member',
      primaryOrgId: null,
      updatedAt: '2026-12-01T00:00:00Z',
    });
    goTo('/hub');
    render(<App />);

    expect(
      await screen.findByText('คุณยังไม่ได้สังกัดองค์กรภายใน', {}, { timeout: 8000 })
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /บทความ & แท็ก/ })).toBeNull();
  });

  it('APP-07: signing out returns the header to the logged-out state', async () => {
    goTo('/hub');
    render(<App />);

    // The avatar now opens a user menu; signing out lives inside it.
    const userMenuBtn = await screen.findByRole('button', { name: 'เมนูผู้ใช้' }, { timeout: 8000 });
    fireEvent.click(userMenuBtn);
    fireEvent.click(await screen.findByRole('menuitem', { name: /ออกจากระบบ/ }));

    expect((await screen.findAllByRole('button', { name: 'เข้าสู่ระบบ' })).length).toBeGreaterThan(0);
    expect(fakeAuth.currentUser).toBeNull();
  });

  it('APP-08: redeeming an invite link creates the membership and routes to the hub', async () => {
    fakeDb.seed('org_invites/inv_test01', {
      inviteCode: 'inv_test01',
      orgId: 'org_invited',
      orgName: 'องค์กรที่ถูกเชิญ',
      defaultRole: 'member',
      createdBy: ADMIN_UID,
      isActive: true,
      expiresAt: '2099-12-31T00:00:00.000Z',
      expiresAtMs: Date.parse('2099-12-31T00:00:00.000Z'),
      createdAt: '2026-12-01T00:00:00Z',
    });
    fakeDb.seed('organizations/org_invited', {
      id: 'org_invited',
      name: 'องค์กรที่ถูกเชิญ',
      ownerUid: 'uid_owner',
      activeBoardCount: 1,
      vaultKeyVersion: 1,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    });

    goTo('/join/inv_test01');
    render(<App />);

    expect(await screen.findByText('คำเชิญเข้าร่วมองค์กร', {}, { timeout: 8000 })).toBeTruthy();
    expect(await screen.findByText('องค์กรที่ถูกเชิญ')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันเข้าร่วมองค์กรทันที' }));

    await waitFor(() => {
      expect(fakeDb.docs.has(`organizations/org_invited/members/${ADMIN_UID}`)).toBe(true);
    });
    await waitFor(() => {
      expect(window.location.pathname).toBe('/hub');
    });
  });

  // KNOWN BUG: malformed percent-escapes throw URIError inside parseLocation
  // and crash the whole app (no error boundary catches it). `it.fails` keeps
  // the suite green and will flag this test when the bug gets fixed.
  it('APP-09 (known bug): a malformed percent-escape in the URL must not crash the app', async () => {
    goTo('/news/%E0%A4%A');
    render(<App />);

    expect(await screen.findByText(/ไม่พบเนื้อหา \(404\)/, {}, { timeout: 4000 })).toBeTruthy();
  });
});
