// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CivicEvent, OrgMember, Organization, Post } from '../types';

const {
  setDocMock,
  updateDocMock,
  deleteDocMock,
  getDocMock,
  getDocsMock,
  getFirebaseIdTokenMock,
  uploadMediaImageMock,
  uploadMediaDataUrlMock,
  queryCallsMock,
  snapshotDocsState,
} = vi.hoisted(() => ({
  setDocMock: vi.fn(async (..._args: unknown[]) => {}),
  updateDocMock: vi.fn(async (..._args: unknown[]) => {}),
  deleteDocMock: vi.fn(async (..._args: unknown[]) => {}),
  getDocMock: vi.fn(
    async (..._args: unknown[]): Promise<{ exists: () => boolean; data: () => Record<string, unknown> }> => ({
      exists: () => false,
      data: () => ({}),
    })
  ),
  getDocsMock: vi.fn(
    async (..._args: unknown[]): Promise<{ empty: boolean; docs: unknown[] }> => ({
      empty: true,
      docs: [],
    })
  ),
  getFirebaseIdTokenMock: vi.fn(async (): Promise<string | null> => null),
  uploadMediaImageMock: vi.fn(
    async (..._args: unknown[]): Promise<string> => 'https://example.test/media.jpg'
  ),
  uploadMediaDataUrlMock: vi.fn(
    async (..._args: unknown[]): Promise<string> => 'https://example.test/migrated.jpg'
  ),
  queryCallsMock: [] as Array<{ col?: string; clauses: Array<{ field: string; op: string; value: unknown }> }>,
  snapshotDocsState: {
    vault_folders: [] as Array<{ data: () => Record<string, unknown> }>,
    vault_items: [] as Array<{ data: () => Record<string, unknown> }>,
    boards: [] as Array<{ data: () => Record<string, unknown> }>,
    board_messages: [] as Array<{ data: () => Record<string, unknown> }>,
    event_registration_doc: null as Record<string, unknown> | null,
  },
}));

vi.mock('../lib/firebase', () => ({
  auth: { currentUser: null },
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
  getFirebaseIdToken: () => getFirebaseIdTokenMock(),
}));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({ __collection: segments.join('/') }),
  doc: (_db: unknown, ...segments: string[]) => ({ __doc: segments.join('/') }),
  query: (
    target: { __collection?: string },
    ...clauses: Array<{ field: string; op: string; value: unknown }>
  ) => {
    queryCallsMock.push({ col: target?.__collection, clauses });
    return target;
  },
  where: (field: string, op: string, value: unknown) => ({ field, op, value }),
  orderBy: (field: string, dir?: string) => ({ field, op: 'orderBy', value: dir || 'asc' }),
  limit: (n: number) => ({ field: 'limit', op: 'limit', value: n }),
    onSnapshot: (
      q: { __collection?: string; __doc?: string },
      onNext?: (snap: { docs: unknown[]; exists: () => boolean; data: () => Record<string, unknown>; forEach: (cb: (d: unknown) => void) => void }) => void
    ) => {
      const col = q?.__collection || '';
      const docPath = q?.__doc || '';
      if (docPath.includes('/registrations/') && snapshotDocsState.event_registration_doc) {
        const regData = snapshotDocsState.event_registration_doc;
        if (onNext) {
          onNext({
            docs: [],
            exists: () => true,
            data: () => regData,
            forEach: () => {},
          });
        }
        return () => {};
      }
      const docs =
        col === 'vault_folders'
          ? snapshotDocsState.vault_folders
          : col === 'vault_items'
          ? snapshotDocsState.vault_items
          : col === 'boards'
          ? snapshotDocsState.boards
          : col.startsWith('boards/') && col.endsWith('/messages')
          ? snapshotDocsState.board_messages
          : [];
      if (onNext) {
        onNext({
          docs,
          exists: () => false,
          data: () => ({}),
          forEach: (cb) => docs.forEach(cb),
        });
      }
      return () => {};
    },
  getDoc: (...args: unknown[]) => getDocMock(...args),
  getDocs: (...args: unknown[]) => getDocsMock(...args),
  setDoc: (...args: unknown[]) => setDocMock(...args),
  updateDoc: (...args: unknown[]) => updateDocMock(...args),
  deleteDoc: (...args: unknown[]) => deleteDocMock(...args),
  runTransaction: async () => {},
  writeBatch: () => ({ set: () => {}, update: () => {}, commit: async () => {} }),
}));

vi.mock('qrcode', () => ({
  default: { toDataURL: async () => 'data:image/png;base64,MOCKQR' },
}));

vi.mock('jsqr', () => ({
  default: () => null,
}));

vi.mock('../lib/mediaClient', () => ({
  uploadMediaImage: (...args: unknown[]) => uploadMediaImageMock(...args),
  uploadMediaDataUrl: (...args: unknown[]) => uploadMediaDataUrlMock(...args),
  isDataImageUrl: (value: unknown) =>
    typeof value === 'string' && value.startsWith('data:image/'),
}));

import { NewsWeb } from './NewsWeb';
import { VaultWorkspace } from './VaultWorkspace';
import { MiceWorkspace } from './MiceWorkspace';
import { CmsPostsView } from './CmsPostsView';
import { CmsBoardsView } from './CmsBoardsView';
import { HubProjectsView } from './HubProjectsView';

afterEach(() => {
  cleanup();
});

function makePublicPost(index: number, overrides: Partial<Post> = {}): Post {
  const day = String(Math.min(28, index)).padStart(2, '0');
  return {
    id: `post_${index}`,
    orgId: 'org_alpha',
    authorUid: 'usr_01',
    authorName: 'ทีมข่าว Change makers',
    publisherName: 'สำนักข่าวพลเมือง',
    title: `ข่าวอาสาสมัครฉบับที่ ${index}`,
    subtitle: `รายละเอียดฉบับที่ ${index}`,
    category: 'กิจกรรม',
    body: [{ id: 'b1', type: 'paragraph', text: `เนื้อหาข่าว ${index}` }],
    tags: ['สิ่งแวดล้อม'],
    normalizedTags: ['สิ่งแวดล้อม'],
    flowStage: 'public',
    slug: `news-post-${index}`,
    publishedAt: `2026-12-${day}T03:00:00Z`,
    createdAt: `2026-12-${day}T02:00:00Z`,
    updatedAt: `2026-12-${day}T03:00:00Z`,
    ...overrides,
  };
}

const sampleOrg: Organization = {
  id: 'org_alpha',
  name: 'Change makers Alpha',
  ownerUid: 'usr_01',
  activeBoardCount: 3,
  vaultKeyVersion: 1,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

const sampleMembers: OrgMember[] = [
  { uid: 'usr_02', orgId: 'org_alpha', role: 'lead', displayName: 'Lead Alpha', joinedVia: 'direct_add', joinedAt: '2026-12-01T00:00:00Z' },
  { uid: 'usr_03', orgId: 'org_alpha', role: 'editor', displayName: 'Editor Alpha', joinedVia: 'direct_add', joinedAt: '2026-12-01T00:00:00Z' },
  { uid: 'usr_04', orgId: 'org_alpha', role: 'member', displayName: 'Member Alpha', joinedVia: 'direct_add', joinedAt: '2026-12-01T00:00:00Z' },
];

describe('Platform UI Flows (NewsWeb, MiceWorkspace, VaultWorkspace)', () => {
  it('TC-NEWS-01 & 02 & 03: NewsWeb paginates 12 -> Load More 13th, enforces FlowStage, and filters AND(cat, tag)', () => {
    const posts: Post[] = [
      ...Array.from({ length: 13 }, (_, i) => makePublicPost(i + 1)),
      makePublicPost(99, {
        id: 'post_portal_only',
        title: 'สิทธิสมาชิกเว็บเท่านั้น',
        flowStage: 'members_portal',
        slug: 'portal-only',
      }),
      makePublicPost(100, {
        id: 'post_org_only',
        title: 'ภายในองค์กรเท่านั้น',
        flowStage: 'org_members',
        slug: 'org-only',
      }),
    ];

    const events: CivicEvent[] = Array.from({ length: 4 }, (_, i) => ({
      id: `ev_${i + 1}`,
      orgId: 'org_alpha',
      title: `กิจกรรมที่กำลังจะมาถึง ${i + 1}`,
      startAt: `2026-12-${20 + i}T02:00:00.000Z`,
      endAt: `2026-12-${20 + i}T05:00:00.000Z`,
      startAtMs: Date.parse(`2026-12-${20 + i}T02:00:00.000Z`),
      endAtMs: Date.parse(`2026-12-${20 + i}T05:00:00.000Z`),
      venueName: 'ศูนย์ Change makers',
      capacity: 50,
      activeCount: 10,
      registrationOpenAt: '2026-12-01T00:00:00.000Z',
      registrationCloseAt: `2026-12-${19 + i}T00:00:00.000Z`,
      flowStage: 'public',
      status: 'scheduled',
      staffUids: [],
      createdByUid: 'usr_01',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    }));

    const { rerender } = render(
      <NewsWeb
        posts={posts}
        events={events}
        loading={false}
        error={null}
        onRetry={() => {}}
        currentUid={null}
        orgRoleMap={{}}
        activeSlug={null}
        onNavigateNewsFeed={() => {}}
        onNavigateArticle={() => {}}
        onNavigateEvents={() => {}}
        onRequireLogin={() => {}}
      />
    );

    // Guest sees 12 public posts first, NOT portal-only or org-only
    expect(screen.queryByText('สิทธิสมาชิกเว็บเท่านั้น')).toBeNull();
    expect(screen.queryByText('ภายในองค์กรเท่านั้น')).toBeNull();
    expect(screen.queryByText('ข่าวอาสาสมัครฉบับที่ 1')).toBeNull(); // oldest is 13th
    fireEvent.click(screen.getByRole('button', { name: /โหลดเพิ่ม/ }));
    expect(screen.getByText('ข่าวอาสาสมัครฉบับที่ 1')).toBeTruthy();

    // Unauthorized slug renders 404
    rerender(
      <NewsWeb
        posts={posts}
        events={events}
        loading={false}
        error={null}
        onRetry={() => {}}
        currentUid={null}
        orgRoleMap={{}}
        activeSlug="org-only"
        onNavigateNewsFeed={() => {}}
        onNavigateArticle={() => {}}
        onNavigateEvents={() => {}}
        onRequireLogin={() => {}}
      />
    );
    expect(screen.getByText(/ไม่พบบทความ/)).toBeTruthy();
  });

  it('TC-NEWS-14: NewsWeb feed merges event cards with posts (visibility, navigation, category, search, share)', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const mkEvent = (id: string, title: string, overrides: Partial<CivicEvent> = {}): CivicEvent => ({
      id,
      orgId: 'org_alpha',
      title,
      startAt: '2099-12-20T02:00:00.000Z',
      endAt: '2099-12-20T05:00:00.000Z',
      startAtMs: Date.parse('2099-12-20T02:00:00.000Z'),
      endAtMs: Date.parse('2099-12-20T05:00:00.000Z'),
      venueName: 'ศูนย์ Change makers',
      capacity: 20,
      activeCount: 5,
      registrationOpenAt: '2026-01-01T00:00:00.000Z',
      registrationCloseAt: '2099-12-19T00:00:00.000Z',
      flowStage: 'public',
      status: 'scheduled',
      tags: [],
      staffUids: [],
      createdByUid: 'usr_02',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-06T00:00:00Z',
      ...overrides,
    });

    const feedEvents: CivicEvent[] = [
      mkEvent('ev_feed', 'อบรมอาสาสมัครประจำปี', { tags: ['อบรม'] }),
      mkEvent('ev_member', 'กิจกรรมสมาชิกเท่านั้น', { flowStage: 'members_portal' }),
      mkEvent('ev_org', 'กิจกรรมภายในองค์กร', { flowStage: 'org_members' }),
      mkEvent('ev_cancel', 'กิจกรรมที่ถูกยกเลิก', { status: 'cancelled' }),
    ];
    const onNavigateEvents = vi.fn();

    const baseProps = {
      posts: [makePublicPost(1)],
      events: feedEvents,
      loading: false,
      error: null,
      onRetry: () => {},
      orgRoleMap: {},
      activeSlug: null,
      onNavigateNewsFeed: () => {},
      onNavigateArticle: () => {},
      onNavigateEvents,
      onRequireLogin: () => {},
    };

    const { rerender } = render(<NewsWeb {...baseProps} currentUid={null} />);

    // Guest: only the public event card appears; portal/org/cancelled stay hidden
    expect(screen.getAllByText('อบรมอาสาสมัครประจำปี').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('กิจกรรมสมาชิกเท่านั้น').length).toBe(0);
    expect(screen.queryAllByText('กิจกรรมภายในองค์กร').length).toBe(0);
    expect(screen.queryAllByText('กิจกรรมที่ถูกยกเลิก').length).toBe(0);

    // Tapping the event card opens the event page
    fireEvent.click(screen.getByRole('button', { name: /เปิดกิจกรรม: อบรมอาสาสมัครประจำปี/ }));
    expect(onNavigateEvents).toHaveBeenCalledWith('ev_feed');

    // Signed-in reader sees members_portal event cards too
    rerender(<NewsWeb {...baseProps} currentUid="usr_05" />);
    expect(screen.getAllByText('กิจกรรมสมาชิกเท่านั้น').length).toBeGreaterThan(0);

    // Events hide under any other category, surface under กิจกรรม
    // (the sidebar "upcoming" widget is category-agnostic, so check the feed card)
    rerender(<NewsWeb {...baseProps} currentUid={null} initialCategory="ข่าวสาร" />);
    expect(
      screen.queryByRole('button', { name: /เปิดกิจกรรม: อบรมอาสาสมัครประจำปี/ })
    ).toBeNull();
    rerender(<NewsWeb {...baseProps} currentUid={null} initialCategory="กิจกรรม" />);
    expect(
      screen.getByRole('button', { name: /เปิดกิจกรรม: อบรมอาสาสมัครประจำปี/ })
    ).toBeTruthy();

    // Full-text search reaches event title and tags
    rerender(<NewsWeb {...baseProps} currentUid={null} initialCategory="" initialQuery="อบรม" />);
    expect(screen.getAllByText('อบรมอาสาสมัครประจำปี').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('ข่าวอาสาสมัครฉบับที่ 1').length).toBe(0);

    // Share copies the canonical event link
    fireEvent.click(screen.getByRole('button', { name: /แชร์ลิงก์กิจกรรม: อบรมอาสาสมัครประจำปี/ }));
    expect(writeText).toHaveBeenCalledWith('https://change-makers.ai.studio/events/ev_feed');
  });

  it('TC-VAULT-01: allows editor & member and denies web_member cleanly on VaultWorkspace UI', () => {
    const { rerender } = render(
      <VaultWorkspace
        currentUid="usr_03"
        currentDisplayName="Editor User"
        activeOrg={sampleOrg}
        orgRole="editor"
        activeOrgMembers={sampleMembers}
        onRequireLogin={() => {}}
        onRequireReauth={() => {}}
        onAutoIdleSignOut={() => {}}
      />
    );
    expect(screen.getByText(/คลังบัญชีและรหัสผ่านทีม/)).toBeTruthy();

    rerender(
      <VaultWorkspace
        currentUid="usr_05"
        currentDisplayName="Web Member"
        activeOrg={sampleOrg}
        orgRole="web_member"
        activeOrgMembers={sampleMembers}
        onRequireLogin={() => {}}
        onRequireReauth={() => {}}
        onAutoIdleSignOut={() => {}}
      />
    );
    expect(screen.getByText(/ไม่มีสิทธิ์เข้าถึงคลังรหัสผ่าน/)).toBeTruthy();
  });

  it('TC-MICE-02 & 03: MiceWorkspace displays remaining seats and disables registration when full', () => {
    const fullEvent: CivicEvent = {
      id: 'ev_full',
      orgId: 'org_alpha',
      title: 'เวิร์กชอปเต็มโควตา',
      startAt: '2099-12-20T02:00:00.000Z',
      endAt: '2099-12-20T05:00:00.000Z',
      startAtMs: Date.parse('2099-12-20T02:00:00.000Z'),
      endAtMs: Date.parse('2099-12-20T05:00:00.000Z'),
      venueName: 'ศูนย์ Change makers',
      capacity: 1,
      activeCount: 1,
      registrationOpenAt: '2026-01-01T00:00:00.000Z',
      registrationCloseAt: '2099-12-19T00:00:00.000Z',
      flowStage: 'public',
      status: 'scheduled',
      staffUids: [],
      createdByUid: 'usr_02',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };

    render(
      <MiceWorkspace
        mode="public"
        events={[fullEvent]}
        posts={[]}
        currentUid="usr_05"
        currentDisplayName="Web Member"
        orgRoleMap={{}}
        activeOrg={null}
        activeOrgRole={null}
        activeOrgMembers={[]}
        selectedEventId="ev_full"
        isPassView={false}
        onNavigateEventsList={() => {}}
        onNavigateEventDetail={() => {}}
        onNavigateEventPass={() => {}}
        onNavigateArticle={() => {}}
        onRequireLogin={() => {}}
      />
    );

    expect(screen.getAllByText(/เหลือ\s*0\s*\/\s*1/).length).toBeGreaterThan(0);
    const fullBtns = screen.getAllByRole('button', {
      name: /ที่นั่งเต็ม/,
    }) as HTMLButtonElement[];
    expect(fullBtns.length).toBeGreaterThan(0);
    expect(fullBtns.every((b) => b.disabled)).toBe(true);
  });

  it('MiceWorkspace list card registers in place and shows the new status on the card', async () => {
    setDocMock.mockClear();
    const openEvent: CivicEvent = {
      id: 'ev_open_card',
      orgId: 'org_alpha',
      title: 'กิจกรรมเปิดรับสมัครจากการ์ด',
      startAt: '2099-12-20T02:00:00.000Z',
      endAt: '2099-12-20T05:00:00.000Z',
      startAtMs: Date.parse('2099-12-20T02:00:00.000Z'),
      endAtMs: Date.parse('2099-12-20T05:00:00.000Z'),
      venueName: 'ศูนย์ Change makers',
      capacity: 20,
      activeCount: 0,
      registrationOpenAt: '2026-01-01T00:00:00.000Z',
      registrationCloseAt: '2099-12-19T00:00:00.000Z',
      flowStage: 'public',
      status: 'scheduled',
      tags: [],
      staffUids: [],
      createdByUid: 'usr_02',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };

    const onNavigateEventPass = vi.fn();
    render(
      <MiceWorkspace
        mode="public"
        events={[openEvent]}
        posts={[]}
        currentUid="usr_05"
        currentDisplayName="Web Member"
        orgRoleMap={{}}
        activeOrg={null}
        activeOrgRole={null}
        activeOrgMembers={[]}
        selectedEventId={null}
        isPassView={false}
        onNavigateEventsList={() => {}}
        onNavigateEventDetail={() => {}}
        onNavigateEventPass={onNavigateEventPass}
        onNavigateArticle={() => {}}
        onRequireLogin={() => {}}
      />
    );

    // No PDPA consent on file (getDoc default): the popup must open first.
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'ลงทะเบียนฟรี: กิจกรรมเปิดรับสมัครจากการ์ด',
      })
    );
    expect(await screen.findByText(/ความยินยอมคุ้มครองข้อมูลส่วนบุคคล \(PDPA\)/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'ยินยอมและลงทะเบียนต่อ' }));

    // Success is reported on the card and the reader stays on the list.
    expect(await screen.findByText(/ลงทะเบียนสำเร็จแล้ว/)).toBeTruthy();
    expect(onNavigateEventPass).not.toHaveBeenCalled();
    expect(setDocMock).toHaveBeenCalledWith(
      expect.objectContaining({ __doc: 'users_private/usr_05' }),
      expect.objectContaining({ pdpaAccepted: true, pdpaVersion: '2026-12-v1' }),
      { merge: true }
    );
    fireEvent.click(screen.getByRole('button', { name: /ลงทะเบียนแล้ว ดูบัตร QR/ }));
    expect(onNavigateEventPass).toHaveBeenCalledWith('ev_open_card');
  });

  it('copies canonical post & event share links from NewsWeb and MiceWorkspace', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const post = makePublicPost(1, {
      slug: 'open-volunteer-urban-green-survey-01',
    });

    const { rerender } = render(
      <NewsWeb
        posts={[post]}
        events={[]}
        loading={false}
        error={null}
        onRetry={() => {}}
        currentUid={null}
        orgRoleMap={{}}
        activeSlug={null}
        onNavigateNewsFeed={() => {}}
        onNavigateArticle={() => {}}
        onNavigateEvents={() => {}}
        onRequireLogin={() => {}}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /แชร์ลิงก์ข่าว: ข่าวอาสาสมัครฉบับที่ 1/ }));
    expect(writeText).toHaveBeenCalledWith(
      'https://change-makers.ai.studio/news/post_1'
    );
    expect(await screen.findByText('คัดลอกแล้ว')).toBeTruthy();

    rerender(
      <NewsWeb
        posts={[post]}
        events={[]}
        loading={false}
        error={null}
        onRetry={() => {}}
        currentUid={null}
        orgRoleMap={{}}
        activeSlug="open-volunteer-urban-green-survey-01"
        onNavigateNewsFeed={() => {}}
        onNavigateArticle={() => {}}
        onNavigateEvents={() => {}}
        onRequireLogin={() => {}}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /แชร์ลิงก์ข่าว: ข่าวอาสาสมัครฉบับที่ 1/ }));
    expect(writeText).toHaveBeenLastCalledWith(
      'https://change-makers.ai.studio/news/post_1'
    );
    expect(await screen.findByText('คัดลอกลิงก์แล้ว')).toBeTruthy();

    const publicEvent: CivicEvent = {
      id: 'ev_01',
      orgId: 'org_alpha',
      title: 'อาสาเก็บขยะชุมชน',
      startAt: '2099-12-20T02:00:00.000Z',
      endAt: '2099-12-20T05:00:00.000Z',
      startAtMs: Date.parse('2099-12-20T02:00:00.000Z'),
      endAtMs: Date.parse('2099-12-20T05:00:00.000Z'),
      venueName: 'สวนลุมพินี',
      capacity: 10,
      activeCount: 2,
      registrationOpenAt: '2026-01-01T00:00:00.000Z',
      registrationCloseAt: '2099-12-19T00:00:00.000Z',
      flowStage: 'public',
      status: 'scheduled',
      staffUids: [],
      createdByUid: 'usr_02',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };

    rerender(
      <MiceWorkspace
        mode="public"
        events={[publicEvent]}
        posts={[]}
        currentUid={null}
        currentDisplayName="Guest"
        orgRoleMap={{}}
        activeOrg={null}
        activeOrgRole={null}
        activeOrgMembers={[]}
        selectedEventId={null}
        isPassView={false}
        onNavigateEventsList={() => {}}
        onNavigateEventDetail={() => {}}
        onNavigateEventPass={() => {}}
        onNavigateArticle={() => {}}
        onRequireLogin={() => {}}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /แชร์ลิงก์กิจกรรม: อาสาเก็บขยะชุมชน/ }));
    expect(writeText).toHaveBeenLastCalledWith('https://change-makers.ai.studio/events/ev_01');
    expect(await screen.findByText('คัดลอกแล้ว')).toBeTruthy();

    // Event detail page share buttons
    rerender(
      <MiceWorkspace
        mode="public"
        events={[publicEvent]}
        posts={[]}
        currentUid={null}
        currentDisplayName="Guest"
        orgRoleMap={{}}
        activeOrg={null}
        activeOrgRole={null}
        activeOrgMembers={[]}
        selectedEventId="ev_01"
        isPassView={false}
        onNavigateEventsList={() => {}}
        onNavigateEventDetail={() => {}}
        onNavigateEventPass={() => {}}
        onNavigateArticle={() => {}}
        onRequireLogin={() => {}}
      />
    );

    const detailShareBtn = screen.getByRole('button', {
      name: /แชร์ลิงก์กิจกรรม: อาสาเก็บขยะชุมชน/,
    });
    fireEvent.click(detailShareBtn);
    expect(writeText).toHaveBeenLastCalledWith('https://change-makers.ai.studio/events/ev_01');
    expect((await screen.findAllByText('คัดลอกลิงก์แล้ว')).length).toBeGreaterThan(0);

    // Management views only expose share buttons for public / members_portal items
    const draftEvent: CivicEvent = {
      ...publicEvent,
      id: 'ev_draft',
      title: 'กิจกรรมร่างภายใน',
      flowStage: 'draft',
    };
    rerender(
      <MiceWorkspace
        mode="manage"
        events={[publicEvent, draftEvent]}
        posts={[]}
        currentUid="usr_02"
        currentDisplayName="Lead Alpha"
        orgRoleMap={{ org_alpha: 'lead' }}
        activeOrg={sampleOrg}
        activeOrgRole="lead"
        activeOrgMembers={sampleMembers}
        selectedEventId={null}
        isPassView={false}
        onNavigateEventsList={() => {}}
        onNavigateEventDetail={() => {}}
        onNavigateEventPass={() => {}}
        onNavigateArticle={() => {}}
        onRequireLogin={() => {}}
      />
    );

    expect(screen.queryByRole('button', { name: /แชร์ลิงก์กิจกรรม: กิจกรรมร่างภายใน/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /แชร์ลิงก์กิจกรรม: อาสาเก็บขยะชุมชน/ }));
    expect(writeText).toHaveBeenLastCalledWith('https://change-makers.ai.studio/events/ev_01');

    const draftPost = makePublicPost(2, {
      id: 'post_draft',
      title: 'ข่าวฉบับร่าง',
      slug: 'draft-post',
      flowStage: 'draft',
    });
    rerender(
      <CmsPostsView
        activeOrg={sampleOrg}
        orgRole="lead"
        currentUid="usr_02"
        currentDisplayName="Lead Alpha"
        posts={[post, draftPost]}
        orgTags={[]}
        orgEvents={[]}
      />
    );

    expect(screen.queryByRole('button', { name: /แชร์ลิงก์ข่าว: ข่าวฉบับร่าง/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /แชร์ลิงก์ข่าว: ข่าวอาสาสมัครฉบับที่ 1/ }));
    expect(writeText).toHaveBeenLastCalledWith(
      'https://change-makers.ai.studio/news/post_1'
    );
    expect(await screen.findByText('คัดลอกแล้ว')).toBeTruthy();
  });

  it('QA regression: VaultWorkspace transitions guest -> eligible member -> editor -> web_member without React hook-order errors', () => {
    const { rerender } = render(
      <VaultWorkspace
        currentUid={null}
        currentDisplayName="Guest"
        activeOrg={null}
        orgRole={null}
        activeOrgMembers={[]}
        onRequireLogin={() => {}}
        onRequireReauth={() => {}}
        onAutoIdleSignOut={() => {}}
      />
    );
    expect(screen.getByRole('button', { name: 'เข้าสู่ระบบ' })).toBeTruthy();

    rerender(
      <VaultWorkspace
        currentUid="usr_04"
        currentDisplayName="Member Alpha"
        activeOrg={sampleOrg}
        orgRole="member"
        activeOrgMembers={sampleMembers}
        onRequireLogin={() => {}}
        onRequireReauth={() => {}}
        onAutoIdleSignOut={() => {}}
      />
    );
    expect(screen.getByText(/คลังบัญชีและรหัสผ่านทีม/)).toBeTruthy();

    rerender(
      <VaultWorkspace
        currentUid="usr_03"
        currentDisplayName="Editor Alpha"
        activeOrg={sampleOrg}
        orgRole="editor"
        activeOrgMembers={sampleMembers}
        onRequireLogin={() => {}}
        onRequireReauth={() => {}}
        onAutoIdleSignOut={() => {}}
      />
    );
    expect(screen.getByText(/คลังบัญชีและรหัสผ่านทีม/)).toBeTruthy();

    rerender(
      <VaultWorkspace
        currentUid="usr_05"
        currentDisplayName="Web Member"
        activeOrg={sampleOrg}
        orgRole="web_member"
        activeOrgMembers={sampleMembers}
        onRequireLogin={() => {}}
        onRequireReauth={() => {}}
        onAutoIdleSignOut={() => {}}
      />
    );
    expect(screen.getByText(/ไม่มีสิทธิ์เข้าถึงคลังรหัสผ่าน/)).toBeTruthy();
  });

  it('QA regression: MiceWorkspace guest visiting QR pass redirects cleanly via effect without render error', () => {
    const onRequireLogin = vi.fn();
    const passEvent: CivicEvent = {
      id: 'ev_pass_check',
      orgId: 'org_alpha',
      title: 'งานเปิดบ้านอาสาสมัคร',
      startAt: '2099-12-20T02:00:00.000Z',
      endAt: '2099-12-20T05:00:00.000Z',
      startAtMs: Date.parse('2099-12-20T02:00:00.000Z'),
      endAtMs: Date.parse('2099-12-20T05:00:00.000Z'),
      venueName: 'ศูนย์ Change makers',
      capacity: 50,
      activeCount: 2,
      registrationOpenAt: '2026-01-01T00:00:00.000Z',
      registrationCloseAt: '2099-12-19T00:00:00.000Z',
      flowStage: 'public',
      status: 'scheduled',
      staffUids: [],
      createdByUid: 'usr_02',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };

    render(
      <MiceWorkspace
        mode="public"
        events={[passEvent]}
        posts={[]}
        currentUid={null}
        currentDisplayName="Guest"
        orgRoleMap={{}}
        activeOrg={null}
        activeOrgRole={null}
        activeOrgMembers={[]}
        selectedEventId="ev_pass_check"
        isPassView={true}
        onNavigateEventsList={() => {}}
        onNavigateEventDetail={() => {}}
        onNavigateEventPass={() => {}}
        onNavigateArticle={() => {}}
        onRequireLogin={onRequireLogin}
      />
    );

    expect(onRequireLogin).toHaveBeenCalledWith('/events/ev_pass_check/pass');
  });

  it('QA regression: VaultWorkspace admin creates folder and surfaces inline modal errors if setDoc fails', async () => {
    setDocMock.mockClear();
    setDocMock.mockRejectedValueOnce(
      Object.assign(new Error('Missing or insufficient permissions'), { code: 'permission-denied' })
    );

    render(
      <VaultWorkspace
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        activeOrg={sampleOrg}
        orgRole="admin"
        activeOrgMembers={sampleMembers}
        onRequireLogin={() => {}}
        onRequireReauth={() => {}}
        onAutoIdleSignOut={() => {}}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /สร้างโฟลเดอร์/ }));
    const nameInput = screen.getByRole('textbox');
    fireEvent.change(nameInput, { target: { value: 'บัญชีกลางทีม' } });
    fireEvent.click(screen.getByRole('button', { name: 'สร้าง' }));

    expect(await screen.findByText(/ไม่มีสิทธิ์สร้างโฟลเดอร์ในองค์กรนี้/)).toBeTruthy();

    setDocMock.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'สร้าง' }));
    expect(await screen.findByText(/สร้างโฟลเดอร์ "บัญชีกลางทีม" แล้ว/)).toBeTruthy();
    expect(setDocMock).toHaveBeenCalledTimes(2);
  });

  it('VaultWorkspace requires confirmation before editing or deleting folders and items', async () => {
    setDocMock.mockClear();
    updateDocMock.mockClear();
    deleteDocMock.mockClear();

    snapshotDocsState.vault_folders = [
      {
        data: () => ({
          id: 'vf_existing',
          orgId: 'org_alpha',
          type: 'personal',
          name: 'โฟลเดอร์เดิม',
          ownerUid: 'usr_admin',
          sharedWithUids: [],
          sharePermissions: {},
          createdAt: '2026-12-01T00:00:00Z',
        }),
      },
    ];
    snapshotDocsState.vault_items = [
      {
        data: () => ({
          id: 'vi_existing',
          folderId: 'vf_existing',
          orgId: 'org_alpha',
          title: 'บัญชีโซเชียลหลัก',
          username: 'admin@changemakers',
          keyVersion: 1,
          createdByUid: 'usr_admin',
          updatedAt: '2026-12-01T00:00:00Z',
          updatedByUid: 'usr_admin',
        }),
      },
    ];

    render(
      <VaultWorkspace
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        activeOrg={sampleOrg}
        orgRole="admin"
        activeOrgMembers={sampleMembers}
        onRequireLogin={() => {}}
        onRequireReauth={() => {}}
        onAutoIdleSignOut={() => {}}
      />
    );

    // 1) Folder edit asks confirmation before calling updateDoc
    fireEvent.click(screen.getByRole('button', { name: /แก้ไขชื่อโฟลเดอร์: โฟลเดอร์เดิม/ }));
    const folderInput = screen.getByDisplayValue('โฟลเดอร์เดิม');
    fireEvent.change(folderInput, { target: { value: 'โฟลเดอร์ใหม่' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกการแก้ไข' }));
    expect(updateDocMock).not.toHaveBeenCalled();
    expect(screen.getByText(/ยืนยันการแก้ไขชื่อโฟลเดอร์จาก/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันการแก้ไขโฟลเดอร์' }));
    expect(await screen.findByText(/แก้ไขชื่อโฟลเดอร์เป็น "โฟลเดอร์ใหม่" แล้ว/)).toBeTruthy();
    expect(updateDocMock).toHaveBeenCalledTimes(1);

    // 2) Item edit asks confirmation before calling setDoc
    fireEvent.click(screen.getByText('บัญชีโซเชียลหลัก'));
    fireEvent.click(screen.getByRole('button', { name: /แก้ไข$/ }));
    const titleInput = screen.getByDisplayValue('บัญชีโซเชียลหลัก');
    fireEvent.change(titleInput, { target: { value: 'บัญชีโซเชียลใหม่' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    expect(setDocMock).not.toHaveBeenCalled();
    expect(screen.getByText(/คุณต้องการยืนยันการแก้ไขข้อมูลรายการนี้ใช่หรือไม่/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันการแก้ไข' }));
    expect(await screen.findByText(/อัปเดตรายการใน Vault แล้ว/)).toBeTruthy();
    expect(setDocMock).toHaveBeenCalled();

    // 3) P1-05: Deleting a non-empty folder now cascades, with a clear warning
    fireEvent.click(screen.getByRole('button', { name: /ลบโฟลเดอร์: โฟลเดอร์เดิม/ }));
    expect(deleteDocMock).not.toHaveBeenCalled();
    expect(screen.getByText('ยืนยันการลบโฟลเดอร์')).toBeTruthy();
    expect(screen.getByText(/รายการทั้งหมดในโฟลเดอร์นี้จะถูกลบถาวรด้วย/)).toBeTruthy();
    const cascadeDeleteBtn = screen.getByRole('button', {
      name: 'ยืนยันลบโฟลเดอร์',
    }) as HTMLButtonElement;
    expect(cascadeDeleteBtn.disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(deleteDocMock).not.toHaveBeenCalled();

    // Empty folder can be deleted after confirmation
    snapshotDocsState.vault_folders = [
      {
        data: () => ({
          id: 'vf_empty',
          orgId: 'org_alpha',
          type: 'personal',
          name: 'โฟลเดอร์ว่าง',
          ownerUid: 'usr_admin',
          sharedWithUids: [],
          sharePermissions: {},
          createdAt: '2026-12-01T00:00:00Z',
        }),
      },
    ];
    snapshotDocsState.vault_items = [];
    cleanup();
    render(
      <VaultWorkspace
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        activeOrg={sampleOrg}
        orgRole="admin"
        activeOrgMembers={sampleMembers}
        onRequireLogin={() => {}}
        onRequireReauth={() => {}}
        onAutoIdleSignOut={() => {}}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /ลบโฟลเดอร์: โฟลเดอร์ว่าง/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันลบโฟลเดอร์' }));
    expect(await screen.findByText(/ลบโฟลเดอร์ "โฟลเดอร์ว่าง" แล้ว/)).toBeTruthy();
    expect(deleteDocMock).toHaveBeenCalledTimes(1);

    snapshotDocsState.vault_folders = [];
    snapshotDocsState.vault_items = [];
  });

  it('CmsPostsView mobile-first Facebook-style editor creates structured blocks via single box + toolbar', async () => {
    setDocMock.mockClear();

    render(
      <CmsPostsView
        activeOrg={sampleOrg}
        orgRole="lead"
        currentUid="usr_02"
        currentDisplayName="Lead Alpha"
        posts={[]}
        orgTags={[]}
        orgEvents={[]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /เขียนโพสต์ใหม่/ }));

    const titleInput = screen.getByPlaceholderText(/เปิดรับอาสาสำรวจพื้นที่สีเขียว/);
    fireEvent.change(titleInput, { target: { value: 'กิจกรรมปลูกต้นไม้ในเมือง 2569' } });

    const bodyArea = screen.getByLabelText('เนื้อหาบทความ') as HTMLTextAreaElement;
    fireEvent.change(bodyArea, {
      target: {
        value: '## รายละเอียดงาน\n\nพบกัน **วันเสาร์** นี้\n\n• นำขวดน้ำมาด้วย\n\n',
      },
    });
    bodyArea.setSelectionRange(bodyArea.value.length, bodyArea.value.length);

    // Insert link via mobile-friendly drawer
    fireEvent.click(screen.getByRole('button', { name: /ใส่ลิงก์/ }));
    fireEvent.change(screen.getByPlaceholderText('วางลิงก์ https://...'), {
      target: { value: 'https://change-makers.ai.studio/events' },
    });
    fireEvent.change(screen.getByPlaceholderText('ข้อความที่แสดง (ไม่บังคับ)'), {
      target: { value: 'หน้าลงทะเบียน' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'แทรกลิงก์' }));

    // Live Preview renders heading, bold text, bullet item, and clickable link
    expect(screen.getByRole('heading', { name: 'รายละเอียดงาน' })).toBeTruthy();
    expect(screen.getByText('วันเสาร์').tagName).toBe('STRONG');
    expect(screen.getByText('นำขวดน้ำมาด้วย')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'หน้าลงทะเบียน' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /บันทึกร่าง/ }));
    expect(await screen.findByText(/บันทึกโพสต์เรียบร้อยแล้ว/)).toBeTruthy();
    expect(setDocMock).toHaveBeenCalledTimes(1);
    const savedPayload = setDocMock.mock.calls[0]?.[1] as { body: Array<{ type: string }> };
    expect(savedPayload.body.some((b) => b.type === 'heading2')).toBe(true);
    expect(savedPayload.body.some((b) => b.type === 'bullet_list')).toBe(true);
    expect(savedPayload.body.some((b) => b.type === 'link')).toBe(true);
  });

  it('CmsPostsView uploads cover & inline images through the media API and renders the returned Storage URLs', async () => {
    uploadMediaImageMock.mockClear();
    uploadMediaImageMock.mockResolvedValueOnce('https://storage.example/cover.jpg');
    uploadMediaImageMock.mockResolvedValueOnce('https://storage.example/inline.jpg');

    render(
      <CmsPostsView
        activeOrg={sampleOrg}
        orgRole="lead"
        currentUid="usr_02"
        currentDisplayName="Lead Alpha"
        posts={[]}
        orgTags={[]}
        orgEvents={[]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /เขียนโพสต์ใหม่/ }));

    const file = new File(['fake-image-bytes'], 'photo.jpg', { type: 'image/jpeg' });

    // Cover image -> server media endpoint -> URL stored in state/preview
    fireEvent.change(screen.getByLabelText(/เลือกรูปหน้าปก/), {
      target: { files: [file] },
    });
    const coverPreview = await screen.findByAltText('Cover preview');
    expect(coverPreview.getAttribute('src')).toBe('https://storage.example/cover.jpg');
    expect(uploadMediaImageMock).toHaveBeenCalledWith({
      orgId: 'org_alpha',
      file,
      mode: 'cover',
    });

    // Inline image -> same endpoint with mode "inline"
    fireEvent.change(screen.getByLabelText(/แทรกรูป/), {
      target: { files: [file] },
    });
    const inlinePreview = await screen.findByAltText('รูปที่ 1');
    expect(inlinePreview.getAttribute('src')).toBe('https://storage.example/inline.jpg');
    expect(uploadMediaImageMock).toHaveBeenLastCalledWith({
      orgId: 'org_alpha',
      file,
      mode: 'inline',
    });
  });

  it('CmsPostsView keeps text typed during an inline upload and inserts the marker into the latest text', async () => {
    uploadMediaImageMock.mockClear();
    let resolveUpload!: (url: string) => void;
    uploadMediaImageMock.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveUpload = resolve;
        })
    );

    render(
      <CmsPostsView
        activeOrg={sampleOrg}
        orgRole="lead"
        currentUid="usr_02"
        currentDisplayName="Lead Alpha"
        posts={[]}
        orgTags={[]}
        orgEvents={[]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /เขียนโพสต์ใหม่/ }));
    const file = new File(['fake-image-bytes'], 'photo.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText(/แทรกรูป/), { target: { files: [file] } });

    const textarea = screen.getByLabelText('เนื้อหาบทความ') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'ข้อความที่พิมพ์ระหว่างรออัปโหลด' } });

    await act(async () => {
      resolveUpload('https://storage.example/inline-late.jpg');
      await Promise.resolve();
    });

    expect(textarea.value).toContain('ข้อความที่พิมพ์ระหว่างรออัปโหลด');
    expect(textarea.value).toContain('[[รูปที่ 1]]');
    const preview = await screen.findByAltText('รูปที่ 1');
    expect(preview.getAttribute('src')).toBe('https://storage.example/inline-late.jpg');
  });

  it('CmsPostsView allocates a fresh slot after removing an inline image (no marker collision)', async () => {
    uploadMediaImageMock.mockClear();
    uploadMediaImageMock.mockResolvedValueOnce('https://storage.example/inline-1.jpg');
    uploadMediaImageMock.mockResolvedValueOnce('https://storage.example/inline-2.jpg');

    render(
      <CmsPostsView
        activeOrg={sampleOrg}
        orgRole="lead"
        currentUid="usr_02"
        currentDisplayName="Lead Alpha"
        posts={[]}
        orgTags={[]}
        orgEvents={[]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /เขียนโพสต์ใหม่/ }));
    const file = new File(['fake-image-bytes'], 'photo.jpg', { type: 'image/jpeg' });
    const textarea = screen.getByLabelText('เนื้อหาบทความ') as HTMLTextAreaElement;

    fireEvent.change(screen.getByLabelText(/แทรกรูป/), { target: { files: [file] } });
    await screen.findByAltText('รูปที่ 1');

    fireEvent.click(screen.getByRole('button', { name: /ลบรูป/ }));
    expect(screen.queryByAltText('รูปที่ 1')).toBeNull();
    expect(textarea.value).not.toContain('[[รูปที่ 1]]');

    fireEvent.change(screen.getByLabelText(/แทรกรูป/), { target: { files: [file] } });
    await screen.findByAltText('รูปที่ 2');
    expect(textarea.value).toContain('[[รูปที่ 2]]');
  });

  it('CmsPostsView replaces an inline image in place without adding a new slot or marker', async () => {
    uploadMediaImageMock.mockClear();
    uploadMediaImageMock.mockResolvedValueOnce('https://storage.example/inline-old.jpg');
    uploadMediaImageMock.mockResolvedValueOnce('https://storage.example/inline-new.jpg');

    render(
      <CmsPostsView
        activeOrg={sampleOrg}
        orgRole="lead"
        currentUid="usr_02"
        currentDisplayName="Lead Alpha"
        posts={[]}
        orgTags={[]}
        orgEvents={[]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /เขียนโพสต์ใหม่/ }));
    const file = new File(['fake-image-bytes'], 'photo.jpg', { type: 'image/jpeg' });
    const textarea = screen.getByLabelText('เนื้อหาบทความ') as HTMLTextAreaElement;

    fireEvent.change(screen.getByLabelText(/แทรกรูป/), { target: { files: [file] } });
    const before = await screen.findByAltText('รูปที่ 1');
    expect(before.getAttribute('src')).toBe('https://storage.example/inline-old.jpg');

    fireEvent.change(screen.getByLabelText(/เปลี่ยนรูป/), { target: { files: [file] } });
    const after = await screen.findByAltText('รูปที่ 1');
    expect(after.getAttribute('src')).toBe('https://storage.example/inline-new.jpg');
    expect(textarea.value.match(/\[\[รูปที่ 1\]\]/g)).toHaveLength(1);
    expect(textarea.value).not.toContain('[[รูปที่ 2]]');
  });

  it('CmsPostsView migrates legacy base64 cover/inline images to Storage URLs when saving', async () => {
    setDocMock.mockClear();
    uploadMediaDataUrlMock.mockClear();
    // persistPost migrates inline body images first, then the cover image.
    uploadMediaDataUrlMock.mockResolvedValueOnce('https://storage.example/migrated-inline.jpg');
    uploadMediaDataUrlMock.mockResolvedValueOnce('https://storage.example/migrated-cover.jpg');

    const legacyPost: Post = {
      id: 'post_legacy',
      orgId: 'org_alpha',
      authorUid: 'usr_02',
      authorName: 'Lead Alpha',
      publisherName: 'Change makers Alpha',
      title: 'บทความเดิมที่มีรูป base64 ฝังอยู่',
      category: 'ข่าวสาร',
      coverImage: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
      body: [
        {
          id: 'img_legacy',
          type: 'image',
          imageUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
          altText: 'ภาพเดิม',
          isDecorative: false,
        },
      ],
      tags: [],
      normalizedTags: [],
      flowStage: 'draft',
      slug: 'legacy-post',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };

    render(
      <CmsPostsView
        activeOrg={sampleOrg}
        orgRole="lead"
        currentUid="usr_02"
        currentDisplayName="Lead Alpha"
        posts={[legacyPost]}
        orgTags={[]}
        orgEvents={[]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'แก้ไข' }));
    fireEvent.click(screen.getByRole('button', { name: /บันทึกร่าง/ }));

    expect(await screen.findByText(/บันทึกโพสต์เรียบร้อยแล้ว/)).toBeTruthy();
    expect(uploadMediaDataUrlMock).toHaveBeenCalledTimes(2);

    const saved = setDocMock.mock.calls.at(-1)?.[1] as Post;
    expect(saved.coverImage).toBe('https://storage.example/migrated-cover.jpg');
    expect(saved.body[0]).toMatchObject({
      type: 'image',
      imageUrl: 'https://storage.example/migrated-inline.jpg',
    });
  });

  it('QA regression: VaultWorkspace shared folders query constrains type == team to satisfy Firestore list rules', () => {
    queryCallsMock.length = 0;

    render(
      <VaultWorkspace
        currentUid="LfHzXz02xAeLgAA5BOb08RtpWK13"
        currentDisplayName="Suntisuk"
        activeOrg={sampleOrg}
        orgRole="admin"
        activeOrgMembers={sampleMembers}
        onRequireLogin={() => {}}
        onRequireReauth={() => {}}
        onAutoIdleSignOut={() => {}}
      />
    );

    const folderQueries = queryCallsMock.filter((q) => q.col === 'vault_folders');
    expect(folderQueries.length).toBeGreaterThanOrEqual(2);
    const sharedQuery = folderQueries.find((q) =>
      q.clauses.some((c) => c.field === 'sharedWithUids' && c.op === 'array-contains')
    );
    expect(sharedQuery).toBeTruthy();
    expect(
      sharedQuery?.clauses.some(
        (c) => c.field === 'type' && c.op === '==' && c.value === 'team'
      )
    ).toBe(true);
  });

  it('VaultWorkspace Copy password button copies password only without revealing password on screen', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ password: 'TopSecretPassword!99', note: 'HiddenNote' }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    getFirebaseIdTokenMock.mockResolvedValueOnce('mock-firebase-token');
    getDocMock.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        id: 'vi_copy_test',
        orgId: 'org_alpha',
        folderId: 'vf_copy_test',
        encryptedPassword: 'v2:abc:def',
        iv: 'iv123456789012',
        keyVersion: 1,
      }),
    });

    snapshotDocsState.vault_folders = [
      {
        data: () => ({
          id: 'vf_copy_test',
          orgId: 'org_alpha',
          type: 'personal',
          name: 'โฟลเดอร์คัดลอก',
          ownerUid: 'usr_admin',
          sharedWithUids: [],
          sharePermissions: {},
          createdAt: '2026-12-01T00:00:00Z',
        }),
      },
    ];
    snapshotDocsState.vault_items = [
      {
        data: () => ({
          id: 'vi_copy_test',
          folderId: 'vf_copy_test',
          orgId: 'org_alpha',
          title: 'บัญชี Facebook Page',
          username: 'page@changemakers',
          keyVersion: 1,
          createdByUid: 'usr_admin',
          updatedAt: '2026-12-01T00:00:00Z',
          updatedByUid: 'usr_admin',
        }),
      },
    ];

    render(
      <VaultWorkspace
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        activeOrg={sampleOrg}
        orgRole="admin"
        activeOrgMembers={sampleMembers}
        onRequireLogin={() => {}}
        onRequireReauth={() => {}}
        onAutoIdleSignOut={() => {}}
      />
    );

    fireEvent.click(screen.getByText('บัญชี Facebook Page'));
    fireEvent.click(screen.getByRole('button', { name: /คัดลอกรหัสผ่าน \(Copy\)/ }));

    expect(await screen.findByText(/คัดลอกรหัสผ่านแล้ว/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/vault/reveal',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ orgId: 'org_alpha', itemId: 'vi_copy_test', action: 'copy' }),
      })
    );
    expect(writeText).toHaveBeenCalledWith('TopSecretPassword!99');
    expect(screen.queryByText('TopSecretPassword!99')).toBeNull();
    expect(screen.queryByText('HiddenNote')).toBeNull();
    expect(screen.getByText('••••••••')).toBeTruthy();
    expect(screen.getByRole('button', { name: /เปิดดูรหัสผ่าน \(Reveal\)/ })).toBeTruthy();

    snapshotDocsState.vault_folders = [];
    snapshotDocsState.vault_items = [];
    vi.unstubAllGlobals();
  });

  it('CmsBoardsView downloads a chat transcript and HubProjectsView renders task details', async () => {
    setDocMock.mockClear();
    snapshotDocsState.boards = [
      {
        data: () => ({
          id: 'b_general',
          orgId: 'org_alpha',
          name: '#ทั่วไป',
          normalizedName: 'ทั่วไป',
          isDefault: true,
          status: 'active',
          createdByUid: 'usr_admin',
          createdAt: '2026-12-01T00:00:00Z',
        }),
      },
    ];
    snapshotDocsState.board_messages = [
      {
        data: () => ({
          id: 'm_root_1',
          orgId: 'org_alpha',
          boardId: 'b_general',
          parentId: null,
          authorUid: 'usr_02',
          authorName: 'Lead Alpha',
          authorRole: 'lead',
          body: 'ประสานงานทีมลงพื้นที่วันเสาร์นี้\nจัดเตรียมอุปกรณ์ชุดปฐมพยาบาล',
          replyCount: 1,
          createdAt: '2026-12-06T03:00:00.000Z',
        }),
      },
      {
        data: () => ({
          id: 'm_rep_1',
          orgId: 'org_alpha',
          boardId: 'b_general',
          parentId: 'm_root_1',
          authorUid: 'usr_admin',
          authorName: 'Admin Suntisuk',
          authorRole: 'admin',
          body: 'จัดเตรียมรถตู้ 2 คันเรียบร้อย',
          replyCount: 0,
          createdAt: '2026-12-06T03:10:00.000Z',
        }),
      },
    ];

    const onNavigateToProjects = vi.fn();

    render(
      <CmsBoardsView
        activeOrg={sampleOrg}
        orgRole="admin"
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        orgPosts={[]}
        orgEvents={[]}
        orgTasks={[]}
        orgProjects={[
          {
            id: 'proj_existing',
            orgId: 'org_alpha',
            title: 'โครงการอาสาชุมชน',
            category: 'อาสา',
            status: 'active',
            ownerId: 'usr_admin',
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-01T00:00:00Z',
          },
        ]}
        onNavigateLinkedPost={() => {}}
        onNavigateLinkedEvent={() => {}}
        onNavigateToProjects={onNavigateToProjects}
      />
    );

    // Test Export .md filename format (chat-YYYY-MM-DD.md)
    const createObjUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    const revokeObjUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: /ส่งออกข้อความ/ }));
    expect(screen.getByText(/ดาวน์โหลดไฟล์ chat-\d{4}-\d{2}-\d{2}\.md/)).toBeTruthy();
    createObjUrlSpy.mockRestore();
    revokeObjUrlSpy.mockRestore();
    anchorClickSpy.mockRestore();

    // Verify HubProjectsView displays exported task description clearly
    cleanup();
    render(
      <HubProjectsView
        section="projects"
        activeOrg={sampleOrg}
        orgRole="admin"
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        projects={[
          {
            id: 'proj_new_1',
            orgId: 'org_alpha',
            title: 'โครงการลงพื้นที่ธันวาคม',
            description: 'แผนงานจากห้องสนทนา',
            category: 'ทั่วไป',
            status: 'active',
            ownerId: 'usr_admin',
            createdAt: '2026-12-06T03:20:00Z',
            updatedAt: '2026-12-06T03:20:00Z',
          },
        ]}
        tasks={[
          {
            id: 'task_from_chat',
            projectId: 'proj_new_1',
            orgId: 'org_alpha',
            title: 'ประสานงานทีมลงพื้นที่วันเสาร์นี้',
            description: 'ส่งมาจากกระดาน: #ทั่วไป\nจัดเตรียมรถตู้ 2 คันเรียบร้อย',
            status: 'todo',
            priority: 'medium',
            createdBy: 'usr_admin',
            createdAt: '2026-12-06T03:20:00Z',
            updatedAt: '2026-12-06T03:20:00Z',
          },
        ]}
        orgMembers={sampleMembers}
        orgInvites={[]}
      />
    );

    expect(screen.getByText('แผนงานจากห้องสนทนา')).toBeTruthy();
    expect(screen.getByText(/ส่งมาจากกระดาน: #ทั่วไป/)).toBeTruthy();

    snapshotDocsState.boards = [];
    snapshotDocsState.board_messages = [];
  });

  it('P2-10 & P2-17 & P2-14: MiceWorkspace restricts member edits to drafts, prompts PDPA consent before registration, and offers QR PNG download', async () => {
    setDocMock.mockClear();
    getDocMock.mockResolvedValueOnce({
      exists: () => false,
      data: () => ({}),
    });

    const memberDraft: CivicEvent = {
      id: 'ev_member_draft',
      orgId: 'org_alpha',
      title: 'กิจกรรมร่างของสมาชิก',
      startAt: '2099-12-20T02:00:00.000Z',
      endAt: '2099-12-20T05:00:00.000Z',
      startAtMs: Date.parse('2099-12-20T02:00:00.000Z'),
      endAtMs: Date.parse('2099-12-20T05:00:00.000Z'),
      venueName: 'ศูนย์ Change makers',
      capacity: 30,
      activeCount: 0,
      registrationOpenAt: '2026-01-01T00:00:00.000Z',
      registrationCloseAt: '2099-12-19T00:00:00.000Z',
      flowStage: 'draft',
      status: 'scheduled',
      staffUids: [],
      createdByUid: 'usr_04',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };

    const memberPublished: CivicEvent = {
      ...memberDraft,
      id: 'ev_member_pub',
      title: 'กิจกรรมเผยแพร่แล้วของสมาชิก',
      flowStage: 'public',
    };

    const { rerender } = render(
      <MiceWorkspace
        mode="manage"
        events={[memberDraft, memberPublished]}
        posts={[]}
        currentUid="usr_04"
        currentDisplayName="Member Alpha"
        orgRoleMap={{ org_alpha: 'member' }}
        activeOrg={sampleOrg}
        activeOrgRole="member"
        activeOrgMembers={sampleMembers}
        selectedEventId={null}
        isPassView={false}
        onNavigateEventsList={() => {}}
        onNavigateEventDetail={() => {}}
        onNavigateEventPass={() => {}}
        onNavigateArticle={() => {}}
        onRequireLogin={() => {}}
      />
    );

    // Only 1 edit button should be present (for memberDraft, not memberPublished)
    const editButtons = screen.getAllByRole('button', { name: 'แก้ไข' });
    expect(editButtons.length).toBe(1);

    // PDPA prompt on first registration
    rerender(
      <MiceWorkspace
        mode="public"
        events={[memberPublished]}
        posts={[]}
        currentUid="usr_05"
        currentDisplayName="Web Member"
        orgRoleMap={{}}
        activeOrg={null}
        activeOrgRole={null}
        activeOrgMembers={[]}
        selectedEventId="ev_member_pub"
        isPassView={false}
        onNavigateEventsList={() => {}}
        onNavigateEventDetail={() => {}}
        onNavigateEventPass={() => {}}
        onNavigateArticle={() => {}}
        onRequireLogin={() => {}}
      />
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'ลงทะเบียนฟรี' })[0]);
    expect(await screen.findByText(/ความยินยอมคุ้มครองข้อมูลส่วนบุคคล \(PDPA\)/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'ยินยอมและลงทะเบียนต่อ' }));
    expect(setDocMock).toHaveBeenCalledWith(
      expect.objectContaining({ __doc: 'users_private/usr_05' }),
      expect.objectContaining({ pdpaAccepted: true, pdpaVersion: '2026-12-v1' }),
      { merge: true }
    );

    // QR PNG download button on /pass when registration exists
    snapshotDocsState.event_registration_doc = {
      eventId: 'ev_member_pub',
      orgId: 'org_alpha',
      uid: 'usr_05',
      displayName: 'Web Member',
      status: 'registered',
      qrToken: 'tok_mock_qr',
      createdAt: '2026-12-01T00:00:00Z',
    };

    cleanup();
    render(
      <MiceWorkspace
        mode="public"
        events={[memberPublished]}
        posts={[]}
        currentUid="usr_05"
        currentDisplayName="Web Member"
        orgRoleMap={{}}
        activeOrg={null}
        activeOrgRole={null}
        activeOrgMembers={[]}
        selectedEventId="ev_member_pub"
        isPassView={true}
        onNavigateEventsList={() => {}}
        onNavigateEventDetail={() => {}}
        onNavigateEventPass={() => {}}
        onNavigateArticle={() => {}}
        onRequireLogin={() => {}}
      />
    );

    expect(await screen.findByRole('link', { name: /ดาวน์โหลดบัตร QR \(PNG\)/ })).toBeTruthy();
    snapshotDocsState.event_registration_doc = null;
  });

  it('P2-02, P2-13, P2-16: HubProjectsView validates task date range, creates expiring invites, toggles invites, and confirms member removal', async () => {
    setDocMock.mockClear();
    updateDocMock.mockClear();
    deleteDocMock.mockClear();

    const { rerender } = render(
      <HubProjectsView
        section="projects"
        activeOrg={sampleOrg}
        orgRole="admin"
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        projects={[
          {
            id: 'proj_1',
            orgId: 'org_alpha',
            title: 'โครงการตรวจวันที่',
            category: 'อาสา',
            status: 'active',
            ownerId: 'usr_admin',
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-01T00:00:00Z',
          },
        ]}
        tasks={[]}
        orgMembers={sampleMembers}
        orgInvites={[]}
      />
    );

    fireEvent.change(screen.getByPlaceholderText(/ชื่องานย่อย/), {
      target: { value: 'งานทดสอบช่วงวันที่' },
    });
    fireEvent.change(screen.getByLabelText('วันเริ่มงานใหม่'), {
      target: { value: '2026-12-20' },
    });
    fireEvent.change(screen.getByLabelText('วันสิ้นสุดงานใหม่'), {
      target: { value: '2026-12-10' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'เพิ่มงานย่อย' }));

    expect(await screen.findByText('วันสิ้นสุดต้องไม่มาก่อนวันเริ่ม')).toBeTruthy();
    expect(setDocMock).not.toHaveBeenCalled();

    // Switch to Team tab
    rerender(
      <HubProjectsView
        section="team"
        activeOrg={sampleOrg}
        orgRole="admin"
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        projects={[]}
        tasks={[]}
        orgMembers={sampleMembers}
        orgInvites={[
          {
            inviteCode: 'inv_existing_01',
            orgId: 'org_alpha',
            orgName: 'Change makers Alpha',
            defaultRole: 'member',
            createdBy: 'usr_admin',
            expiresAt: '2099-12-31T00:00:00.000Z',
            expiresAtMs: Date.parse('2099-12-31T00:00:00.000Z'),
            isActive: true,
            createdAt: '2026-12-01T00:00:00Z',
          },
        ]}
      />
    );

    fireEvent.change(screen.getByLabelText('อายุลิงก์เชิญ'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: /สร้างลิงก์เชิญ/ }));

    expect(await screen.findByText(/อายุ 30 วัน/)).toBeTruthy();
    expect(setDocMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        orgId: 'org_alpha',
        isActive: true,
        expiresAtMs: expect.any(Number),
      })
    );

    // Deactivate invite
    fireEvent.click(screen.getByRole('button', { name: 'ปิดใช้งาน' }));
    expect(updateDocMock).toHaveBeenCalledWith(
      expect.objectContaining({ __doc: 'org_invites/inv_existing_01' }),
      { isActive: false }
    );

    // Confirm remove member
    const removeButtons = screen.getAllByRole('button', { name: 'ลบสมาชิก' });
    fireEvent.click(removeButtons[0]);
    expect(screen.getByText('ยืนยันการลบสมาชิก')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันลบสมาชิก' }));
    expect(await screen.findByText(/ออกจากองค์กรแล้ว/)).toBeTruthy();
    expect(deleteDocMock).toHaveBeenCalledWith(
      expect.objectContaining({ __doc: 'organizations/org_alpha/members/usr_02' })
    );
  });

  it('P2-12: CmsBoardsView subscribes thread replies directly by parentId so deep threads stay intact', () => {
    queryCallsMock.length = 0;
    snapshotDocsState.boards = [
      {
        data: () => ({
          id: 'b_general',
          orgId: 'org_alpha',
          name: '#ทั่วไป',
          normalizedName: 'ทั่วไป',
          isDefault: true,
          status: 'active',
          createdByUid: 'usr_admin',
          createdAt: '2026-12-01T00:00:00Z',
        }),
      },
    ];
    snapshotDocsState.board_messages = [
      {
        data: () => ({
          id: 'm_root_deep',
          orgId: 'org_alpha',
          boardId: 'b_general',
          parentId: null,
          authorUid: 'usr_02',
          authorName: 'Lead Alpha',
          authorRole: 'lead',
          body: 'หัวข้อสนทนาหลัก',
          replyCount: 1,
          createdAt: '2026-12-06T03:00:00.000Z',
        }),
      },
      {
        data: () => ({
          id: 'm_reply_deep',
          orgId: 'org_alpha',
          boardId: 'b_general',
          parentId: 'm_root_deep',
          authorUid: 'usr_04',
          authorName: 'Member Alpha',
          authorRole: 'member',
          body: 'คำตอบในเธรดที่โหลดแยก',
          replyCount: 0,
          createdAt: '2026-12-06T03:15:00.000Z',
        }),
      },
    ];

    render(
      <CmsBoardsView
        activeOrg={sampleOrg}
        orgRole="admin"
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        orgPosts={[]}
        orgEvents={[]}
        orgTasks={[]}
        orgProjects={[]}
        onNavigateLinkedPost={() => {}}
        onNavigateLinkedEvent={() => {}}
        onNavigateToProjects={() => {}}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /ตอบกลับ/ }));
    expect(screen.getAllByText('คำตอบในเธรดที่โหลดแยก').length).toBeGreaterThan(0);

    const threadQuery = queryCallsMock.find(
      (q) =>
        q.col === 'boards/b_general/messages' &&
        q.clauses.some((c) => c.field === 'parentId' && c.value === 'm_root_deep')
    );
    expect(threadQuery).toBeTruthy();

    snapshotDocsState.boards = [];
    snapshotDocsState.board_messages = [];
  });

  it('CmsBoardsView lets the author edit a thread reply within the 30-minute window', async () => {
    setDocMock.mockClear();
    snapshotDocsState.boards = [
      {
        data: () => ({
          id: 'b_general',
          orgId: 'org_alpha',
          name: '#ทั่วไป',
          normalizedName: 'ทั่วไป',
          isDefault: true,
          status: 'active',
          createdByUid: 'usr_admin',
          createdAt: '2026-12-01T00:00:00Z',
        }),
      },
    ];
    const recent = new Date(Date.now() - 60 * 1000).toISOString();
    snapshotDocsState.board_messages = [
      {
        data: () => ({
          id: 'm_root_edit',
          orgId: 'org_alpha',
          boardId: 'b_general',
          parentId: null,
          authorUid: 'usr_02',
          authorName: 'Lead Alpha',
          authorRole: 'lead',
          body: 'หัวข้อสนทนา',
          replyCount: 1,
          createdAt: '2026-12-06T03:00:00.000Z',
        }),
      },
      {
        data: () => ({
          id: 'm_reply_edit',
          orgId: 'org_alpha',
          boardId: 'b_general',
          parentId: 'm_root_edit',
          authorUid: 'usr_admin',
          authorName: 'Admin Suntisuk',
          authorRole: 'admin',
          body: 'คำตอบเดิม',
          replyCount: 0,
          createdAt: recent,
        }),
      },
    ];

    render(
      <CmsBoardsView
        activeOrg={sampleOrg}
        orgRole="admin"
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        orgPosts={[]}
        orgEvents={[]}
        orgTasks={[]}
        orgProjects={[]}
        onNavigateLinkedPost={() => {}}
        onNavigateLinkedEvent={() => {}}
        onNavigateToProjects={() => {}}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /ตอบกลับ/ }));
    fireEvent.click(screen.getByRole('button', { name: 'แก้ไข' }));
    fireEvent.change(screen.getByDisplayValue('คำตอบเดิม'), {
      target: { value: 'คำตอบที่แก้ไขแล้ว' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));

    await waitFor(() => {
      const call = setDocMock.mock.calls.find((c) => {
        const ref = c[0] as { __doc?: string };
        return ref?.__doc === 'boards/b_general/messages/m_reply_edit';
      });
      expect(call?.[1]).toMatchObject({
        body: 'คำตอบที่แก้ไขแล้ว',
        editedAt: expect.any(String),
        createdAtMs: Date.parse(recent),
      });
    });

    snapshotDocsState.boards = [];
    snapshotDocsState.board_messages = [];
  });
});


