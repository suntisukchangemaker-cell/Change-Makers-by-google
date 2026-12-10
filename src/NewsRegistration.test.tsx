// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CivicEvent, Post } from './types';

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
import { NewsWeb } from './components/NewsWeb';

const post: Post = {
  id: 'post_linked',
  orgId: 'org_alpha',
  authorUid: 'usr_admin',
  authorName: 'Admin Suntisuk',
  publisherName: 'Change makers Alpha',
  title: 'บทความที่มีกิจกรรมเชื่อม',
  category: 'ข่าวสาร',
  body: [{ id: 'b1', type: 'paragraph', text: 'เนื้อหาบทความ' }],
  tags: [],
  normalizedTags: [],
  flowStage: 'public',
  linkedEventId: 'ev_linked',
  slug: 'linked-post',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

const linkedEvent: CivicEvent = {
  id: 'ev_linked',
  orgId: 'org_alpha',
  title: 'กิจกรรมที่เชื่อมกับบทความ',
  startAt: '2099-12-20T02:00:00.000Z',
  endAt: '2099-12-20T05:00:00.000Z',
  startAtMs: Date.parse('2099-12-20T02:00:00.000Z'),
  endAtMs: Date.parse('2099-12-20T05:00:00.000Z'),
  venueName: 'ศูนย์ Change makers',
  capacity: 10,
  activeCount: 0,
  registrationOpenAt: '2026-01-01T00:00:00.000Z',
  registrationCloseAt: '2099-12-19T00:00:00.000Z',
  flowStage: 'public',
  status: 'scheduled',
  staffUids: [],
  createdByUid: 'usr_admin',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

function renderArticle() {
  return render(
    <NewsWeb
      posts={[post]}
      events={[linkedEvent]}
      loading={false}
      error={null}
      onRetry={() => {}}
      currentUid="usr_admin"
      currentDisplayName="Admin Suntisuk"
      orgRoleMap={{ org_alpha: 'admin' }}
      activeSlug={post.id}
      onNavigateNewsFeed={() => {}}
      onNavigateArticle={() => {}}
      onNavigateEvents={() => {}}
      onRequireLogin={() => {}}
    />
  );
}

beforeEach(() => {
  fakeDb.reset();
  fakeAuth.reset();
  fakeDb.seed('events/ev_linked', { ...linkedEvent });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('News post → linked event registration', () => {
  it('registers the reader for the linked event from the post page', async () => {
    fakeDb.seed('users_private/usr_admin', {
      uid: 'usr_admin',
      pdpaAccepted: true,
      pdpaVersion: '2026-12-v1',
    });

    renderArticle();
    fireEvent.click(await screen.findByRole('button', { name: 'ลงทะเบียนฟรี' }));

    await waitFor(() => {
      expect(fakeDb.docs.has('events/ev_linked/registrations/usr_admin')).toBe(true);
    });
    const registration = fakeDb.docs.get('events/ev_linked/registrations/usr_admin') as Record<
      string,
      unknown
    >;
    expect(registration.status).toBe('registered');
    expect((fakeDb.docs.get('events/ev_linked') as Record<string, unknown>).activeCount).toBe(1);
    expect(await screen.findByText(/ลงทะเบียนสำเร็จ/)).toBeTruthy();
  });

  it('registers from the feed event card and shows success on the card', async () => {
    fakeDb.seed('users_private/usr_admin', {
      uid: 'usr_admin',
      pdpaAccepted: true,
      pdpaVersion: '2026-12-v1',
    });

    render(
      <NewsWeb
        posts={[]}
        events={[linkedEvent]}
        loading={false}
        error={null}
        onRetry={() => {}}
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        orgRoleMap={{ org_alpha: 'admin' }}
        activeSlug={null}
        onNavigateNewsFeed={() => {}}
        onNavigateArticle={() => {}}
        onNavigateEvents={() => {}}
        onRequireLogin={() => {}}
      />
    );

    fireEvent.click((await screen.findAllByRole('button', { name: /ลงทะเบียนฟรี/ }))[0]);

    await waitFor(() => {
      expect(fakeDb.docs.has('events/ev_linked/registrations/usr_admin')).toBe(true);
    });
    expect(await screen.findAllByText(/ลงทะเบียนสำเร็จแล้ว/)).toBeTruthy();
    expect(
      screen.getAllByRole('button', { name: /ลงทะเบียนแล้ว ดูรายละเอียด/ }).length
    ).toBeGreaterThan(0);
  });

  it('opens the PDPA popup when registering from the feed without consent', async () => {
    render(
      <NewsWeb
        posts={[]}
        events={[linkedEvent]}
        loading={false}
        error={null}
        onRetry={() => {}}
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        orgRoleMap={{ org_alpha: 'admin' }}
        activeSlug={null}
        onNavigateNewsFeed={() => {}}
        onNavigateArticle={() => {}}
        onNavigateEvents={() => {}}
        onRequireLogin={() => {}}
      />
    );

    fireEvent.click((await screen.findAllByRole('button', { name: /ลงทะเบียนฟรี/ }))[0]);
    expect(await screen.findByText('ต้องยินยอม PDPA ก่อนลงทะเบียน')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'ยินยอมและลงทะเบียนต่อ' }));
    await waitFor(() => {
      expect(fakeDb.docs.has('events/ev_linked/registrations/usr_admin')).toBe(true);
    });
    expect(
      (fakeDb.docs.get('users_private/usr_admin') as Record<string, unknown>).pdpaAccepted
    ).toBe(true);
  });

  it('asks for PDPA consent first when the reader has not accepted it', async () => {
    renderArticle();
    fireEvent.click(await screen.findByRole('button', { name: 'ลงทะเบียนฟรี' }));

    expect(await screen.findByText('ต้องยินยอม PDPA ก่อนลงทะเบียน')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ยินยอมและลงทะเบียนต่อ' }));

    await waitFor(() => {
      expect(fakeDb.docs.has('events/ev_linked/registrations/usr_admin')).toBe(true);
    });
    expect(
      (fakeDb.docs.get('users_private/usr_admin') as Record<string, unknown>).pdpaAccepted
    ).toBe(true);
  });
});
