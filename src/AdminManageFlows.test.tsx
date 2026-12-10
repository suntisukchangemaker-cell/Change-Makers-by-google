// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CivicEvent, OrgMember, Organization, OrgTag, Post } from './types';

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
  uploadMediaImage: vi.fn(async () => 'https://storage.example/media.jpg'),
  uploadMediaDataUrl: vi.fn(async () => 'https://storage.example/migrated.jpg'),
  isDataImageUrl: (v: unknown) => typeof v === 'string' && v.startsWith('data:image/'),
}));
vi.mock('qrcode', () => ({ default: { toDataURL: async () => 'data:image/png;base64,MOCKQR' } }));
vi.mock('jsqr', () => ({ default: () => null }));

import { fakeAuth, fakeDb, makeFakeUser } from './test/fakeBackend';
import { CmsPostsView } from './components/CmsPostsView';
import { CmsBoardsView } from './components/CmsBoardsView';
import { HubProjectsView } from './components/HubProjectsView';
import { MiceWorkspace } from './components/MiceWorkspace';
import { VaultWorkspace } from './components/VaultWorkspace';
import { AuthModal } from './components/AuthModal';

const sampleOrg: Organization = {
  id: 'org_alpha',
  name: 'Change makers Alpha',
  ownerUid: 'usr_admin',
  activeBoardCount: 1,
  vaultKeyVersion: 1,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

const sampleMembers: OrgMember[] = [
  { uid: 'usr_admin', orgId: 'org_alpha', role: 'admin', displayName: 'Admin Suntisuk', joinedVia: 'owner', joinedAt: '2026-12-01T00:00:00Z' },
  { uid: 'usr_editor', orgId: 'org_alpha', role: 'editor', displayName: 'Editor Alpha', joinedVia: 'direct_add', joinedAt: '2026-12-01T00:00:00Z' },
  { uid: 'usr_member', orgId: 'org_alpha', role: 'member', displayName: 'Member Alpha', joinedVia: 'direct_add', joinedAt: '2026-12-01T00:00:00Z' },
];

function makePost(overrides: Partial<Post> = {}): Post {
  return {
    id: 'post_1',
    orgId: 'org_alpha',
    authorUid: 'usr_admin',
    authorName: 'Admin Suntisuk',
    publisherName: 'Change makers Alpha',
    title: 'บทความทดสอบระบบ',
    category: 'ข่าวสาร',
    body: [{ id: 'b1', type: 'paragraph', text: 'เนื้อหาทดสอบ' }],
    tags: [],
    normalizedTags: [],
    flowStage: 'draft',
    slug: 'test-post',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeEvent(overrides: Partial<CivicEvent> = {}): CivicEvent {  return {
    id: 'ev_1',
    orgId: 'org_alpha',
    title: 'กิจกรรมทดสอบ',
    startAt: '2099-12-20T02:00:00.000Z',
    endAt: '2099-12-20T05:00:00.000Z',
    startAtMs: Date.parse('2099-12-20T02:00:00.000Z'),
    endAtMs: Date.parse('2099-12-20T05:00:00.000Z'),
    venueName: 'ศูนย์ Change makers',
    capacity: 50,
    activeCount: 0,
    registrationOpenAt: '2026-01-01T00:00:00.000Z',
    registrationCloseAt: '2099-12-19T00:00:00.000Z',
    flowStage: 'public',
    status: 'scheduled',
    staffUids: [],
    createdByUid: 'usr_admin',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeOngoingEvent(overrides: Partial<CivicEvent> = {}): CivicEvent {
  const start = new Date(Date.now() - 60 * 60 * 1000);
  const end = new Date(Date.now() + 2 * 60 * 60 * 1000);
  return makeEvent({
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    startAtMs: start.getTime(),
    endAtMs: end.getTime(),
    registrationOpenAt: '2026-01-01T00:00:00.000Z',
    registrationCloseAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    ...overrides,
  });
}

function renderPosts(props: Partial<React.ComponentProps<typeof CmsPostsView>> = {}) {
  return render(
    <CmsPostsView
      activeOrg={sampleOrg}
      orgRole="admin"
      currentUid="usr_admin"
      currentDisplayName="Admin Suntisuk"
      posts={[]}
      orgTags={[]}
      orgEvents={[]}
      {...props}
    />
  );
}

function renderBoards(props: Partial<React.ComponentProps<typeof CmsBoardsView>> = {}) {
  return render(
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
      {...props}
    />
  );
}

beforeEach(() => {
  fakeDb.reset();
  fakeAuth.reset();
  fakeDb.seed('organizations/org_alpha', { ...sampleOrg });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Admin E2E · CmsPostsView (admin)', () => {
  it('POST-01: blocks saving when required fields are empty and shows field errors', async () => {
    renderPosts();
    fireEvent.click(screen.getByRole('button', { name: /เขียนโพสต์ใหม่/ }));
    fireEvent.click(screen.getByRole('button', { name: /บันทึกร่าง/ }));

    expect(await screen.findByText('หัวข้อหลักต้องมีความยาว 5–140 ตัวอักษร')).toBeTruthy();
    expect(fakeDb.docs.size).toBe(1); // only the seeded org, nothing written
  });

  it('POST-02: admin publishes a post to public and stores publishedAt', async () => {
    renderPosts();
    fireEvent.click(screen.getByRole('button', { name: /เขียนโพสต์ใหม่/ }));
    fireEvent.change(screen.getByPlaceholderText(/เปิดรับอาสาสำรวจพื้นที่สีเขียว/), {
      target: { value: 'เปิดรับอาสาสมัครปลูกป่าชายเลน' },
    });
    fireEvent.change(screen.getByLabelText('เนื้อหาบทความ'), {
      target: { value: 'รายละเอียดกิจกรรมอาสาสมัคร' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'สาธารณะ' }));
    fireEvent.click(screen.getByRole('button', { name: /บันทึกและอัปเดตสถานะ/ }));

    expect(await screen.findByText('บันทึกแล้ว')).toBeTruthy();
    const saved = [...fakeDb.docs.entries()].find(([p]) => p.startsWith('posts/'));
    expect(saved).toBeTruthy();
    expect(saved?.[1].flowStage).toBe('public');
    expect(typeof saved?.[1].publishedAt).toBe('string');
  });

  it('POST-03: member role only sees the draft stage (cannot publish)', () => {
    renderPosts({ orgRole: 'member', currentUid: 'usr_member', currentDisplayName: 'Member Alpha' });
    fireEvent.click(screen.getByRole('button', { name: /เขียนโพสต์ใหม่/ }));

    expect(screen.getByRole('button', { name: 'ร่าง' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'สาธารณะ' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'สมาชิกเว็บ' })).toBeNull();
  });

  it('POST-04: rejects javascript: links in the link drawer', async () => {
    renderPosts();
    fireEvent.click(screen.getByRole('button', { name: /เขียนโพสต์ใหม่/ }));
    fireEvent.click(screen.getByRole('button', { name: /ใส่ลิงก์/ }));
    fireEvent.change(screen.getByPlaceholderText('วางลิงก์ https://...'), {
      target: { value: 'javascript:alert(1)' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'แทรกลิงก์' }));

    expect(
      await screen.findByText('ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https:// เท่านั้น')
    ).toBeTruthy();
  });

  it('POST-05: tag manager renames a tag and rewrites posts that use it', async () => {
    const tag: OrgTag = {
      id: 'tag_1',
      orgId: 'org_alpha',
      name: 'สิ่งแวดล้อม',
      normalized: 'สิ่งแวดล้อม',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };
    fakeDb.seed('org_tags/tag_1', { ...tag });
    fakeDb.seed('posts/post_1', { ...makePost({ tags: ['สิ่งแวดล้อม'], normalizedTags: ['สิ่งแวดล้อม'] }) });

    renderPosts({
      posts: [makePost({ tags: ['สิ่งแวดล้อม'], normalizedTags: ['สิ่งแวดล้อม'] })],
      orgTags: [tag],
    });

    fireEvent.click(screen.getByRole('button', { name: /จัดการแท็กกลุ่ม/ }));
    fireEvent.click(screen.getByRole('button', { name: 'เปลี่ยนชื่อ/รวม' }));
    const renameInput = screen.getByDisplayValue('สิ่งแวดล้อม');
    fireEvent.change(renameInput, { target: { value: 'สิ่งแวดล้อมและชุมชน' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกการเปลี่ยนชื่อ' }));

    await waitFor(() => {
      const savedTag = fakeDb.docs.get('org_tags/tag_1');
      expect(savedTag?.name).toBe('สิ่งแวดล้อมและชุมชน');
    });
    await waitFor(() => {
      const savedPost = fakeDb.docs.get('posts/post_1');
      expect(savedPost?.tags).toEqual(['สิ่งแวดล้อมและชุมชน']);
    });
  });

  it('POST-06: tag manager deletes a tag that no post uses', async () => {
    const unused: OrgTag = {
      id: 'tag_unused',
      orgId: 'org_alpha',
      name: 'แท็กเก่า',
      normalized: 'แท็กเก่า',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };
    fakeDb.seed('org_tags/tag_unused', { ...unused });

    renderPosts({ orgTags: [unused] });
    fireEvent.click(screen.getByRole('button', { name: /จัดการแท็กกลุ่ม/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ลบ' }));

    await waitFor(() => expect(fakeDb.docs.has('org_tags/tag_unused')).toBe(false));
  });

  it('POST-07: delete asks for confirmation, soft-deletes and restore clears deletedAt', async () => {
    const post = makePost();
    renderPosts({ posts: [post] });

    fireEvent.click(screen.getByRole('button', { name: /^ลบ$/ }));
    expect(screen.getByText('ยืนยันการลบโพสต์')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันลบ' }));

    await waitFor(() => {
      expect(fakeDb.docs.get('posts/post_1')?.deletedAt).toBeTruthy();
    });

    const trashed = { ...makePost(), deletedAt: '2026-12-08T00:00:00Z' };
    cleanup();
    renderPosts({ posts: [trashed] });
    fireEvent.click(screen.getByRole('button', { name: /ถังขยะ/ }));
    fireEvent.click(screen.getByRole('button', { name: /กู้คืนโพสต์/ }));

    await waitFor(() => {
      expect(fakeDb.docs.get('posts/post_1')?.deletedAt).toBeUndefined();
    });
  });

  it('POST-08: removing the cover clears the preview and the saved payload', async () => {
    renderPosts();
    fireEvent.click(screen.getByRole('button', { name: /เขียนโพสต์ใหม่/ }));

    const file = new File(['fake'], 'cover.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText(/เลือกรูปหน้าปก/), { target: { files: [file] } });
    expect(await screen.findByAltText('Cover preview')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'เอารูปออก' }));
    expect(screen.queryByAltText('Cover preview')).toBeNull();
  });

  it('POST-09: saving shows the transient "บันทึกแล้ว" pill next to the button', async () => {
    vi.useFakeTimers();
    try {
      renderPosts();
      fireEvent.click(screen.getByRole('button', { name: /เขียนโพสต์ใหม่/ }));
      fireEvent.change(screen.getByPlaceholderText(/เปิดรับอาสาสำรวจพื้นที่สีเขียว/), {
        target: { value: 'บทความทดสอบป้ายบันทึกแล้ว' },
      });
      fireEvent.change(screen.getByLabelText('เนื้อหาบทความ'), {
        target: { value: 'เนื้อหา' },
      });
      fireEvent.click(screen.getByRole('button', { name: /บันทึกร่าง/ }));

      await vi.waitFor(() => expect(screen.getByText('บันทึกแล้ว')).toBeTruthy());
      vi.advanceTimersByTime(4500);
      await vi.waitFor(() => expect(screen.queryByText('บันทึกแล้ว')).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Admin E2E · CmsBoardsView (admin)', () => {
  it('BOARD-01: creates a board and increments activeBoardCount in a transaction', async () => {
    renderBoards();
    fireEvent.click(screen.getByRole('button', { name: /สร้างกระดาน/ }));
    fireEvent.change(screen.getByPlaceholderText('#ฝ่ายกิจกรรม'), {
      target: { value: '#ฝ่ายสื่อสาร' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));

    await waitFor(() => {
      const created = [...fakeDb.docs.entries()].find(
        ([p, d]) => p.startsWith('boards/') && d.name === '#ฝ่ายสื่อสาร'
      );
      expect(created).toBeTruthy();
    });
    await waitFor(() => {
      expect(fakeDb.docs.get('organizations/org_alpha')?.activeBoardCount).toBe(2);
    });
  });

  it('BOARD-02: create is disabled when the org already has 10 active boards', async () => {
    for (let i = 0; i < 10; i += 1) {
      fakeDb.seed(`boards/b_${i}`, {
        id: `b_${i}`,
        orgId: 'org_alpha',
        name: `#บอร์ด ${i}`,
        normalizedName: `บอร์ด ${i}`,
        isDefault: i === 0,
        status: 'active',
        createdByUid: 'usr_admin',
        createdAt: '2026-12-01T00:00:00Z',
      });
    }
    renderBoards();
    const createBtn = (await screen.findByRole('button', { name: /สร้างกระดาน/ })) as HTMLButtonElement;
    expect(createBtn.disabled).toBe(true);
  });

  it('BOARD-03: the default board name cannot be edited', async () => {
    fakeDb.seed('boards/b_general', {
      id: 'b_general',
      orgId: 'org_alpha',
      name: '#ทั่วไป',
      normalizedName: 'ทั่วไป',
      isDefault: true,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });

    renderBoards();
    fireEvent.click(await screen.findByTitle('แก้ไขกระดาน'));

    const nameInput = screen.getByPlaceholderText('#ฝ่ายกิจกรรม') as HTMLInputElement;
    expect(nameInput.disabled).toBe(true);
    expect(screen.getByText('กระดาน #ทั่วไป ไม่สามารถเปลี่ยนชื่อได้')).toBeTruthy();
  });

  it('BOARD-04: rejects a duplicate board name', async () => {
    fakeDb.seed('boards/b_dup', {
      id: 'b_dup',
      orgId: 'org_alpha',
      name: '#ซ้ำ',
      normalizedName: 'ซ้ำ',
      isDefault: false,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });

    renderBoards();
    await screen.findByText('#ซ้ำ');
    fireEvent.click(screen.getByRole('button', { name: /สร้างกระดาน/ }));
    fireEvent.change(screen.getByPlaceholderText('#ฝ่ายกิจกรรม'), {
      target: { value: '#ซ้ำ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));

    expect(await screen.findByText(/มีกระดานชื่อ #ซ้ำ อยู่ในกลุ่มแล้ว/)).toBeTruthy();
  });

  it('BOARD-05: sending a message stores it, and a thread reply increments replyCount', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
    );
    fakeDb.seed('boards/b_general', {
      id: 'b_general',
      orgId: 'org_alpha',
      name: '#ทั่วไป',
      normalizedName: 'ทั่วไป',
      isDefault: true,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });

    renderBoards();
    const composer = await screen.findByPlaceholderText(/ส่งข้อความถึง #ทั่วไป/);
    fireEvent.change(composer, { target: { value: 'ประกาศนัดประชุมทีมวันศุกร์' } });
    fireEvent.click(screen.getByRole('button', { name: 'ส่งข้อความ' }));

    await waitFor(() => {
      const msg = [...fakeDb.docs.entries()].find(
        ([p, d]) => p.startsWith('boards/b_general/messages/') && d.body === 'ประกาศนัดประชุมทีมวันศุกร์'
      );
      expect(msg).toBeTruthy();
    });

    const rootEntry = [...fakeDb.docs.entries()].find(
      ([p, d]) => p.startsWith('boards/b_general/messages/') && d.body === 'ประกาศนัดประชุมทีมวันศุกร์'
    )!;
    const rootId = rootEntry[0].split('/').pop();

    fireEvent.click(await screen.findByRole('button', { name: /ตอบกลับ/ }));
    fireEvent.change(screen.getByPlaceholderText('ตอบกลับข้อความนี้...'), {
      target: { value: 'รับทราบครับ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'ส่งคำตอบ' }));

    await waitFor(() => {
      expect(fakeDb.docs.get(`boards/b_general/messages/${rootId}`)?.replyCount).toBe(1);
    });
    vi.unstubAllGlobals();
  });

  it('BOARD-05b: a plain member of the org can send a chat message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
    );
    fakeDb.seed('boards/b_general', {
      id: 'b_general',
      orgId: 'org_alpha',
      name: '#ทั่วไป',
      normalizedName: 'ทั่วไป',
      isDefault: true,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });

    renderBoards({
      orgRole: 'member',
      currentUid: 'usr_member',
      currentDisplayName: 'Member Alpha',
    });
    const composer = await screen.findByPlaceholderText(/ส่งข้อความถึง #ทั่วไป/);
    fireEvent.change(composer, { target: { value: 'ข้อความจากสมาชิกทั่วไป' } });
    fireEvent.click(screen.getByRole('button', { name: 'ส่งข้อความ' }));

    await waitFor(() => {
      const msg = [...fakeDb.docs.entries()].find(
        ([p, d]) =>
          p.startsWith('boards/b_general/messages/') && d.body === 'ข้อความจากสมาชิกทั่วไป'
      );
      expect(msg).toBeTruthy();
    });
    vi.unstubAllGlobals();
  });

  it('BOARD-05c: own messages show the delete action only within 30 minutes', async () => {
    fakeDb.seed('boards/b_general', {
      id: 'b_general',
      orgId: 'org_alpha',
      name: '#ทั่วไป',
      normalizedName: 'ทั่วไป',
      isDefault: true,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });
    const baseMsg = {
      orgId: 'org_alpha',
      boardId: 'b_general',
      parentId: null,
      authorUid: 'usr_admin',
      authorName: 'Admin Suntisuk',
      authorRole: 'admin',
      replyCount: 0,
    };
    fakeDb.seed('boards/b_general/messages/m_old', {
      ...baseMsg,
      id: 'm_old',
      body: 'ข้อความเก่าเกิน 30 นาที',
      createdAt: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
    });
    fakeDb.seed('boards/b_general/messages/m_new', {
      ...baseMsg,
      id: 'm_new',
      body: 'ข้อความใหม่',
      createdAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    });

    renderBoards();
    await screen.findByText('ข้อความเก่าเกิน 30 นาที');
    expect(screen.getAllByRole('button', { name: 'ลบ' })).toHaveLength(1);
  });

  it('BOARD-05e: deleting a message requires confirmation first', async () => {
    fakeDb.seed('boards/b_general', {
      id: 'b_general',
      orgId: 'org_alpha',
      name: '#ทั่วไป',
      normalizedName: 'ทั่วไป',
      isDefault: true,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });
    fakeDb.seed('boards/b_general/messages/m_del', {
      id: 'm_del',
      orgId: 'org_alpha',
      boardId: 'b_general',
      parentId: null,
      authorUid: 'usr_admin',
      authorName: 'Admin Suntisuk',
      authorRole: 'admin',
      body: 'ข้อความที่จะลบ',
      replyCount: 0,
      createdAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    });

    renderBoards();
    await screen.findByText('ข้อความที่จะลบ');

    // First click only opens the confirmation dialog.
    fireEvent.click(screen.getByRole('button', { name: 'ลบ' }));
    expect(screen.getByRole('dialog', { name: 'ยืนยันการลบข้อความ' })).toBeTruthy();
    expect(fakeDb.docs.has('boards/b_general/messages/m_del')).toBe(true);

    // Confirming performs the delete.
    fireEvent.click(screen.getByRole('button', { name: 'ลบข้อความ' }));
    await waitFor(() => expect(fakeDb.docs.has('boards/b_general/messages/m_del')).toBe(false));
  });

  it('BOARD-05d: own messages can be edited only within 30 minutes', async () => {
    fakeDb.seed('boards/b_general', {
      id: 'b_general',
      orgId: 'org_alpha',
      name: '#ทั่วไป',
      normalizedName: 'ทั่วไป',
      isDefault: true,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });
    const baseMsg = {
      orgId: 'org_alpha',
      boardId: 'b_general',
      parentId: null,
      authorUid: 'usr_admin',
      authorName: 'Admin Suntisuk',
      authorRole: 'admin',
      replyCount: 0,
    };
    fakeDb.seed('boards/b_general/messages/m_old_edit', {
      ...baseMsg,
      id: 'm_old_edit',
      body: 'ข้อความเก่าที่แก้ไม่ได้แล้ว',
      createdAt: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
    });
    fakeDb.seed('boards/b_general/messages/m_new_edit', {
      ...baseMsg,
      id: 'm_new_edit',
      body: 'ข้อความใหม่ที่แก้ได้',
      createdAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    });

    renderBoards();
    await screen.findByText('ข้อความเก่าที่แก้ไม่ได้แล้ว');
    // Only the fresh message exposes the edit action.
    expect(screen.getAllByRole('button', { name: 'แก้ไข' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'แก้ไข' }));
    fireEvent.change(screen.getByDisplayValue('ข้อความใหม่ที่แก้ได้'), {
      target: { value: 'ข้อความใหม่ที่แก้แล้ว' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));

    await waitFor(() => {
      const saved = fakeDb.docs.get('boards/b_general/messages/m_new_edit');
      expect(saved?.body).toBe('ข้อความใหม่ที่แก้แล้ว');
      expect(saved?.editedAt).toBeTruthy();
    });
    // The old message was never editable.
    expect(
      screen.queryByDisplayValue('ข้อความเก่าที่แก้ไม่ได้แล้ว')
    ).toBeNull();
  });

  it('BOARD-05f: pinning a root message shows it in the pinned section and unpinning clears it', async () => {
    fakeDb.seed('boards/b_general', {
      id: 'b_general',
      orgId: 'org_alpha',
      name: '#ทั่วไป',
      normalizedName: 'ทั่วไป',
      isDefault: true,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });
    fakeDb.seed('boards/b_general/messages/m_pin', {
      id: 'm_pin',
      orgId: 'org_alpha',
      boardId: 'b_general',
      parentId: null,
      authorUid: 'usr_admin',
      authorName: 'Admin Suntisuk',
      authorRole: 'admin',
      body: 'ประกาศสำคัญของทีม',
      replyCount: 0,
      createdAt: '2026-12-09T09:00:00Z',
    });

    renderBoards();
    expect(await screen.findByText('ประกาศสำคัญของทีม')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'ปักหมุดข้อความของ Admin Suntisuk' }));
    await waitFor(() => {
      const doc = fakeDb.docs.get('boards/b_general/messages/m_pin');
      expect(doc?.pinnedByUid).toBe('usr_admin');
      expect(typeof doc?.pinnedAt).toBe('string');
    });
    expect(await screen.findByText(/ข้อความปักหมุด \(1\/10\)/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'ถอดหมุดข้อความของ Admin Suntisuk' }));
    await waitFor(() => {
      const doc = fakeDb.docs.get('boards/b_general/messages/m_pin');
      expect(doc?.pinnedAt).toBeNull();
      expect(doc?.pinnedByUid).toBeNull();
    });
    await waitFor(() => {
      expect(screen.queryByText(/ข้อความปักหมุด \(/)).toBeNull();
    });
  });

  it('BOARD-05g: pinning is refused with a Thai error once 10 messages are pinned', async () => {
    fakeDb.seed('boards/b_general', {
      id: 'b_general',
      orgId: 'org_alpha',
      name: '#ทั่วไป',
      normalizedName: 'ทั่วไป',
      isDefault: true,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });
    const baseMsg = {
      orgId: 'org_alpha',
      boardId: 'b_general',
      parentId: null,
      authorUid: 'usr_admin',
      authorName: 'Admin Suntisuk',
      authorRole: 'admin',
      replyCount: 0,
      createdAt: '2026-12-09T09:00:00Z',
    };
    for (let i = 0; i < 10; i += 1) {
      fakeDb.seed(`boards/b_general/messages/m_pin${i}`, {
        ...baseMsg,
        id: `m_pin${i}`,
        body: `ข้อความปักหมุดที่ ${i + 1}`,
        pinnedAt: `2026-12-09T10:0${i}:00.000Z`,
        pinnedByUid: 'usr_admin',
      });
    }
    fakeDb.seed('boards/b_general/messages/m_free', {
      ...baseMsg,
      id: 'm_free',
      body: 'ข้อความที่ยังไม่ปักหมุด',
    });

    renderBoards();
    expect(await screen.findByText(/ข้อความปักหมุด \(10\/10\)/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'ปักหมุดข้อความของ Admin Suntisuk' }));
    expect(await screen.findByText(/ปักหมุดครบ 10 ข้อความแล้ว/)).toBeTruthy();
    expect(fakeDb.docs.get('boards/b_general/messages/m_free')?.pinnedAt).toBeFalsy();
  });

  it('BOARD-06: rejects a message longer than 2000 characters', async () => {
    fakeDb.seed('boards/b_general', {
      id: 'b_general',
      orgId: 'org_alpha',
      name: '#ทั่วไป',
      normalizedName: 'ทั่วไป',
      isDefault: true,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });

    renderBoards();
    const composer = await screen.findByPlaceholderText(/ส่งข้อความถึง #ทั่วไป/);
    fireEvent.change(composer, { target: { value: 'ก'.repeat(2001) } });
    fireEvent.click(screen.getByRole('button', { name: 'ส่งข้อความ' }));

    expect(await screen.findByText(/ข้อความต้องไม่เกิน 2,000 ตัวอักษร/)).toBeTruthy();
  });

  it('BOARD-07: archiving and restoring a board keeps activeBoardCount consistent', async () => {
    fakeDb.seed('organizations/org_alpha', { ...sampleOrg, activeBoardCount: 2 });
    fakeDb.seed('boards/b_extra', {
      id: 'b_extra',
      orgId: 'org_alpha',
      name: '#ชั่วคราว',
      normalizedName: 'ชั่วคราว',
      isDefault: false,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });
    fakeDb.seed('boards/b_general', {
      id: 'b_general',
      orgId: 'org_alpha',
      name: '#ทั่วไป',
      normalizedName: 'ทั่วไป',
      isDefault: true,
      status: 'active',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });

    renderBoards();
    fireEvent.click(await screen.findByTitle('เก็บถาวร'));
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันเก็บถาวร' }));

    await waitFor(() => {
      expect(fakeDb.docs.get('boards/b_extra')?.status).toBe('archived');
      expect(fakeDb.docs.get('organizations/org_alpha')?.activeBoardCount).toBe(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /เก็บถาวร \(1\)/ }));
    fireEvent.click(await screen.findByTitle('คืนค่ากระดาน'));

    await waitFor(() => {
      expect(fakeDb.docs.get('boards/b_extra')?.status).toBe('active');
      expect(fakeDb.docs.get('organizations/org_alpha')?.activeBoardCount).toBe(2);
    });
  });

  it('BOARD-08: permanent delete requires typing the exact board name', async () => {
    fakeDb.seed('boards/b_temp', {
      id: 'b_temp',
      orgId: 'org_alpha',
      name: '#ลบถาวร',
      normalizedName: 'ลบถาวร',
      isDefault: false,
      status: 'archived',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });
    fakeDb.seed('boards/b_temp/messages/m1', {
      id: 'm1',
      orgId: 'org_alpha',
      boardId: 'b_temp',
      parentId: null,
      authorUid: 'usr_admin',
      authorName: 'Admin Suntisuk',
      authorRole: 'admin',
      body: 'ข้อความในกระดานที่จะลบถาวร',
      replyCount: 0,
      createdAt: '2026-12-01T00:00:00Z',
      createdAtMs: Date.parse('2026-12-01T00:00:00Z'),
    });
    fakeDb.seed('board_reads/read_b_temp_admin', {
      id: 'read_b_temp_admin',
      orgId: 'org_alpha',
      boardId: 'b_temp',
      uid: 'usr_admin',
      lastReadAt: '2026-12-01T00:00:00Z',
    });
    fakeDb.seed('board_reads/read_b_temp_editor', {
      id: 'read_b_temp_editor',
      orgId: 'org_alpha',
      boardId: 'b_temp',
      uid: 'usr_editor',
      lastReadAt: '2026-12-01T00:00:00Z',
    });

    renderBoards();
    fireEvent.click(screen.getByRole('button', { name: /เก็บถาวร/ }));
    fireEvent.click(await screen.findByTitle('ลบถาวร'));

    const modal = screen.getByText('ลบกระดานถาวร').closest('div') as HTMLElement;
    const confirmBtn = within(modal).getByRole('button', { name: 'ลบถาวร' }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);

    const input = within(modal).getByRole('textbox');
    fireEvent.change(input, { target: { value: '#ลบถาวร' } });
    fireEvent.click(within(modal).getByRole('button', { name: 'ลบถาวร' }));

    await waitFor(() => expect(fakeDb.docs.has('boards/b_temp')).toBe(false));
    expect(fakeDb.docs.has('boards/b_temp/messages/m1')).toBe(false);
    expect(fakeDb.docs.has('board_reads/read_b_temp_admin')).toBe(false);
    expect(fakeDb.docs.has('board_reads/read_b_temp_editor')).toBe(false);
  });

  // KNOWN BUG: the chat header says "อ่านอย่างเดียว" for archived boards, but
  // the delete button is still rendered and handleDeleteMessage never checks
  // board.status, so an admin can delete messages in an archived board.
  it('BOARD-09 (known bug): an archived board is labelled read-only but messages can still be deleted', async () => {
    fakeDb.seed('boards/b_arch', {
      id: 'b_arch',
      orgId: 'org_alpha',
      name: '#เก่า',
      normalizedName: 'เก่า',
      isDefault: false,
      status: 'archived',
      createdByUid: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
    });
    fakeDb.seed('boards/b_arch/messages/m1', {
      id: 'm1',
      orgId: 'org_alpha',
      boardId: 'b_arch',
      parentId: null,
      authorUid: 'usr_admin',
      authorName: 'Admin Suntisuk',
      authorRole: 'admin',
      body: 'ข้อความในกระดานที่เก็บถาวร',
      replyCount: 0,
      createdAt: '2026-12-01T00:00:00Z',
    });

    renderBoards();
    fireEvent.click(await screen.findByRole('button', { name: /เก็บถาวร \(1\)/ }));
    fireEvent.click(await screen.findByText('เก่า'));
    expect(await screen.findByText(/อ่านอย่างเดียว/)).toBeTruthy();

    const delBtn = screen.queryByRole('button', { name: /^ลบ$/ });
    if (delBtn) {
      fireEvent.click(delBtn);
      // If the UI really is read-only the delete button must not exist; this
      // assertion documents the current defect (delete is allowed).
      await waitFor(() => expect(fakeDb.docs.has('boards/b_arch/messages/m1')).toBe(true));
    } else {
      expect(fakeDb.docs.has('boards/b_arch/messages/m1')).toBe(true);
    }
  });
});

describe('Admin E2E · VaultWorkspace (admin)', () => {
  const renderVault = (props: Partial<React.ComponentProps<typeof VaultWorkspace>> = {}) =>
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
        {...props}
      />
    );

  it('VAULT-01: creates a team folder from the UI', async () => {
    renderVault();
    fireEvent.click(screen.getByRole('button', { name: /สร้างโฟลเดอร์/ }));
    const modal = screen.getByText('สร้างโฟลเดอร์ Vault').closest('form') as HTMLElement;
    fireEvent.change(within(modal).getByRole('combobox'), { target: { value: 'team' } });
    fireEvent.change(within(modal).getByRole('textbox'), {
      target: { value: 'โฟลเดอร์ทีมกลาง' },
    });
    fireEvent.click(within(modal).getByRole('button', { name: 'สร้าง' }));

    await waitFor(() => {
      const folder = [...fakeDb.docs.entries()].find(
        ([p, d]) => p.startsWith('vault_folders/') && d.name === 'โฟลเดอร์ทีมกลาง'
      );
      expect(folder?.[1].type).toBe('team');
    });
  });

  it('VAULT-02: web_member is denied the Vault entirely', () => {
    renderVault({ orgRole: 'web_member', currentUid: 'usr_web' });
    expect(screen.getByText(/ไม่มีสิทธิ์เข้าถึงคลังรหัสผ่าน/)).toBeTruthy();
  });

  it('VAULT-03: shares a team folder with another member with edit permission', async () => {
    fakeDb.seed('vault_folders/vf_team', {
      id: 'vf_team',
      orgId: 'org_alpha',
      type: 'team',
      name: 'โฟลเดอร์ทีม',
      ownerUid: 'usr_admin',
      sharedWithUids: [],
      sharePermissions: {},
      createdAt: '2026-12-01T00:00:00Z',
    });

    renderVault();
    fireEvent.click(await screen.findByRole('button', { name: 'ทีม' }));
    fireEvent.click(
      await screen.findByRole('button', { name: /จัดการการแชร์โฟลเดอร์: โฟลเดอร์ทีม/ })
    );
    const modal = screen.getByText(/แชร์โฟลเดอร์ทีม: โฟลเดอร์ทีม/).closest('div')?.parentElement as HTMLElement;
    fireEvent.change(within(modal).getAllByRole('combobox')[0], {
      target: { value: 'usr_editor' },
    });
    fireEvent.change(within(modal).getAllByRole('combobox')[1], { target: { value: 'edit' } });
    fireEvent.click(within(modal).getByRole('button', { name: 'แชร์' }));

    await waitFor(() => {
      const folder = fakeDb.docs.get('vault_folders/vf_team');
      expect(folder?.sharedWithUids).toEqual(['usr_editor']);
      expect(folder?.sharePermissions).toMatchObject({ usr_editor: 'edit' });
    });
  });

  it('VAULT-06: member on a shared team folder can read/reveal but not edit, even with an edit share', async () => {
    fakeDb.seed('vault_folders/vf_team_shared', {
      id: 'vf_team_shared',
      orgId: 'org_alpha',
      type: 'team',
      name: 'โฟลเดอร์ทีมที่แชร์',
      ownerUid: 'usr_admin',
      sharedWithUids: ['usr_member'],
      sharePermissions: { usr_member: 'edit' },
      createdAt: '2026-12-01T00:00:00Z',
    });
    fakeDb.seed('vault_items/vi_shared', {
      id: 'vi_shared',
      folderId: 'vf_team_shared',
      orgId: 'org_alpha',
      title: 'บัญชีกลาง',
      username: 'central@alpha.org',
      keyVersion: 1,
      createdByUid: 'usr_admin',
      updatedAt: '2026-12-01T00:00:00Z',
      updatedByUid: 'usr_admin',
    });

    renderVault({
      orgRole: 'member',
      currentUid: 'usr_member',
      currentDisplayName: 'Member Alpha',
    });
    fireEvent.click(await screen.findByRole('button', { name: 'ทีม' }));

    expect(await screen.findByText(/อ่านรายการและเปิดดู\/คัดลอกรหัสผ่านได้/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /เพิ่มรายการ/ })).toBeNull();

    fireEvent.click(await screen.findByText('บัญชีกลาง'));
    expect(await screen.findByRole('button', { name: /เปิดดูรหัสผ่าน/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /แก้ไข$/ })).toBeNull();
  });

  it('VAULT-04: admin audit log shows recorded actions and filters by actor', async () => {
    fakeDb.seed('vault_audit_logs/log_1', {
      id: 'log_1',
      orgId: 'org_alpha',
      actorUid: 'usr_admin',
      actorName: 'Admin Suntisuk',
      action: 'reveal',
      targetType: 'item',
      targetId: 'vi_1',
      itemTitle: 'บัญชี Facebook',
      detail: 'เปิดดูรหัสผ่านรายการ บัญชี Facebook',
      result: 'success',
      createdAt: '2026-12-08T04:00:00.000Z',
    });

    renderVault();
    fireEvent.click(screen.getByRole('button', { name: /ประวัติการใช้งาน \(ผู้ดูแล\)/ }));

    expect(await screen.findByText('ประวัติการใช้งานคลังรหัสผ่าน')).toBeTruthy();
    expect(screen.getByText('บัญชี Facebook')).toBeTruthy();
    expect(screen.getByText('Admin Suntisuk')).toBeTruthy();
  });

  // KNOWN BUG: handleSaveItem only encrypts when the password is non-empty
  // ("if (!isEdit || itemPassword.length > 0)"), so editing just the note
  // reports success but silently discards the note change.
  it('VAULT-05 (known bug): editing only the note of an item silently discards it', async () => {
    fakeDb.seed('vault_folders/vf_personal', {
      id: 'vf_personal',
      orgId: 'org_alpha',
      type: 'personal',
      name: 'โฟลเดอร์ส่วนตัว',
      ownerUid: 'usr_admin',
      sharedWithUids: [],
      sharePermissions: {},
      createdAt: '2026-12-01T00:00:00Z',
    });
    fakeDb.seed('vault_items/vi_note', {
      id: 'vi_note',
      folderId: 'vf_personal',
      orgId: 'org_alpha',
      title: 'รายการมีโน้ต',
      username: 'admin@changemakers',
      keyVersion: 1,
      createdByUid: 'usr_admin',
      updatedAt: '2026-12-01T00:00:00Z',
      updatedByUid: 'usr_admin',
    });
    fakeDb.seed('vault_secrets/vi_note', {
      id: 'vi_note',
      encryptedPassword: 'enc',
      iv: 'iv',
      keyVersion: 1,
    });

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ password: 'pw', note: '' }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    renderVault();
    fireEvent.click(await screen.findByText('รายการมีโน้ต'));
    fireEvent.click(screen.getByRole('button', { name: /แก้ไข$/ }));
    const noteBox = screen
      .getByText(/บันทึกเพิ่มเติม \(ไม่เกิน 1,000 ตัวอักษร/)
      .closest('div') as HTMLElement;
    fireEvent.change(within(noteBox).getByRole('textbox'), {
      target: { value: 'โน้ตใหม่ที่ต้องบันทึก' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    fireEvent.click(await screen.findByRole('button', { name: 'ยืนยันการแก้ไข' }));

    await waitFor(() => {
      const secret = fakeDb.docs.get('vault_secrets/vi_note');
      // The note change must reach the server; today it is silently dropped.
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/vault/encrypt',
        expect.objectContaining({
          body: expect.stringContaining('โน้ตใหม่ที่ต้องบันทึก'),
        })
      );
      expect(secret).toBeTruthy();
    });
    vi.unstubAllGlobals();
  });
});

describe('Admin E2E · AuthModal', () => {
  it('AUTH-01: shows required validation and submits email/password', async () => {
    fakeAuth.signInUser = {
      uid: 'uid_member',
      email: 'member@example.com',
      emailVerified: true,
      displayName: 'Member',
      isAnonymous: false,
      providerData: [{ providerId: 'password' }],
    };

    render(<AuthModal open onClose={() => {}} />);
    const email = screen.getByPlaceholderText('name@example.com') as HTMLInputElement;
    expect(email.required).toBe(true);
    fireEvent.change(email, { target: { value: 'member@example.com' } });
    fireEvent.change(screen.getByPlaceholderText('อย่างน้อย 6 ตัวอักษร'), {
      target: { value: 'secret123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบด้วยอีเมล' }));

    await waitFor(() => expect(fakeAuth.currentUser?.uid).toBe('uid_member'));
  });

  it('AUTH-02: reauth-only mode hides the signup toggle and shows the password confirmation', () => {
    render(<AuthModal open reauthOnly onClose={() => {}} />);
    expect(screen.getByText(/ยืนยันตัวตนซ้ำเพื่อความปลอดภัย/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'สมัครด้วยอีเมล' })).toBeNull();
    expect(screen.getByRole('button', { name: 'ยืนยันรหัสผ่าน' })).toBeTruthy();
  });
});

function renderEvents(props: Partial<React.ComponentProps<typeof MiceWorkspace>> = {}) {
  return render(
    <MiceWorkspace
      mode="manage"
      events={[]}
      posts={[]}
      currentUid="usr_admin"
      currentDisplayName="Admin Suntisuk"
      orgRoleMap={{ org_alpha: 'admin' }}
      activeOrg={sampleOrg}
      activeOrgRole="admin"
      activeOrgMembers={sampleMembers}
      selectedEventId={null}
      isPassView={false}
      onNavigateEventsList={() => {}}
      onNavigateEventDetail={() => {}}
      onNavigateEventPass={() => {}}
      onNavigateArticle={() => {}}
      onRequireLogin={() => {}}
      {...props}
    />
  );
}

function eventFormFields() {
  const form = screen
    .getByRole('heading', { name: /สร้างอีเวนต์ใหม่|แก้ไขอีเวนต์:/ })
    .closest('div.rounded-xl') as HTMLElement;
  return {
    form,
    texts: form.querySelectorAll('input[type="text"]') as NodeListOf<HTMLInputElement>,
    capacity: form.querySelector('input[type="number"]') as HTMLInputElement,
    datetimes: form.querySelectorAll(
      'input[type="datetime-local"]'
    ) as NodeListOf<HTMLInputElement>,
  };
}

describe('Admin E2E · MiceWorkspace event management', () => {
  it('EVENT-01: admin creates an event through the manage form', async () => {
    renderEvents();
    fireEvent.click(screen.getByRole('button', { name: /สร้างอีเวนต์ใหม่/ }));
    const f = eventFormFields();
    fireEvent.change(f.texts[0], { target: { value: 'กิจกรรมทดสอบ E2E' } });
    fireEvent.change(f.capacity, { target: { value: '30' } });
    fireEvent.change(f.datetimes[0], { target: { value: '2026-12-20T09:00' } });
    fireEvent.change(f.datetimes[1], { target: { value: '2026-12-20T12:00' } });
    fireEvent.change(f.texts[1], { target: { value: 'ศูนย์ทดสอบ' } });
    fireEvent.change(screen.getByLabelText('ผู้รับผิดชอบกิจกรรม'), {
      target: { value: '@Admin' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Admin Suntisuk/ }));
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกอีเวนต์' }));

    await waitFor(() => {
      const saved = [...fakeDb.docs.entries()].find(
        ([p, d]) => p.startsWith('events/') && d.title === 'กิจกรรมทดสอบ E2E'
      );
      expect(saved?.[1]).toMatchObject({ capacity: 30, venueName: 'ศูนย์ทดสอบ' });
    });
  });

  it('EVENT-01b: allows an event with no responsible staff', async () => {
    renderEvents();
    fireEvent.click(screen.getByRole('button', { name: /สร้างอีเวนต์ใหม่/ }));
    const f = eventFormFields();
    fireEvent.change(f.texts[0], { target: { value: 'กิจกรรมไม่มีผู้รับผิดชอบ' } });
    fireEvent.change(f.capacity, { target: { value: '10' } });
    fireEvent.change(f.datetimes[0], { target: { value: '2026-12-20T09:00' } });
    fireEvent.change(f.datetimes[1], { target: { value: '2026-12-20T12:00' } });
    fireEvent.change(f.texts[1], { target: { value: 'ศูนย์ทดสอบ' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกอีเวนต์' }));

    await waitFor(() => {
      const saved = [...fakeDb.docs.entries()].find(
        ([p, d]) => p.startsWith('events/') && d.title === 'กิจกรรมไม่มีผู้รับผิดชอบ'
      );
      expect(saved?.[1]).toMatchObject({ staffUids: [] });
    });
  });

  it('EVENT-02: rejects an end time before the start time', async () => {
    renderEvents();
    fireEvent.click(screen.getByRole('button', { name: /สร้างอีเวนต์ใหม่/ }));
    const f = eventFormFields();
    fireEvent.change(f.texts[0], { target: { value: 'กิจกรรมเวลาผิด' } });
    fireEvent.change(f.capacity, { target: { value: '10' } });
    fireEvent.change(f.datetimes[0], { target: { value: '2026-12-20T12:00' } });
    fireEvent.change(f.datetimes[1], { target: { value: '2026-12-20T09:00' } });
    fireEvent.change(f.texts[1], { target: { value: 'ศูนย์ทดสอบ' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกอีเวนต์' }));

    expect(
      await screen.findByText('เวลาสิ้นสุด (endAt) ต้องอยู่หลังเวลาเริ่มต้น (startAt)')
    ).toBeTruthy();
  });

  it('EVENT-03: rejects lowering capacity below current registrations', async () => {
    renderEvents({ events: [makeEvent({ id: 'ev_full', title: 'อีเวนต์มีผู้ลงทะเบียน', activeCount: 5 })] });
    fireEvent.click(await screen.findByRole('button', { name: 'แก้ไข' }));
    const f = eventFormFields();
    fireEvent.change(f.capacity, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกอีเวนต์' }));

    expect(
      await screen.findByText('ห้ามลดโควตาต่ำกว่าผู้ลงทะเบียนปัจจุบัน (5 คน)')
    ).toBeTruthy();
  });

  it('EVENT-04: cancelling an event stores the reason and status', async () => {
    renderEvents({ events: [makeEvent({ id: 'ev_cancel', title: 'อีเวนต์จะถูกยกเลิก' })] });
    fireEvent.click(await screen.findByRole('button', { name: 'ยกเลิกอีเวนต์' }));
    const reasonInput = screen.getByPlaceholderText('เช่น เลื่อนจัดงานเนื่องจากสภาพอากาศ');
    fireEvent.change(reasonInput, { target: { value: 'ฝนตกหนัก' } });
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันยกเลิกกิจกรรม' }));

    await waitFor(() => {
      expect(fakeDb.docs.get('events/ev_cancel')).toMatchObject({
        status: 'cancelled',
        cancelReason: 'ฝนตกหนัก',
      });
    });
  });

  it('EVENT-06: admin permanently deletes a cancelled event', async () => {
    const cancelled = makeEvent({
      id: 'ev_gone',
      title: 'อีเวนต์ที่ยกเลิกแล้ว',
      status: 'cancelled',
    });
    fakeDb.seed('events/ev_gone', { ...cancelled });
    renderEvents({ events: [cancelled] });
    fireEvent.click(await screen.findByRole('button', { name: 'ลบถาวร' }));
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันลบถาวร' }));

    await waitFor(() => {
      expect(fakeDb.docs.has('events/ev_gone')).toBe(false);
    });
  });

  it('EVENT-05: staff checks a participant in by QR token', async () => {
    const ongoing = makeOngoingEvent({ id: 'ev_check', title: 'อีเวนต์เช็กอิน', capacity: 10, activeCount: 1 });
    fakeDb.seed('events/ev_check', { ...ongoing });
    fakeDb.seed('events/ev_check/registrations/usr_part', {
      uid: 'usr_part',
      eventId: 'ev_check',
      orgId: 'org_alpha',
      displayName: 'ผู้ร่วมงาน ทดสอบ',
      status: 'registered',
      qrToken: 'tok_ok_123',
      createdAt: '2026-12-01T00:00:00Z',
    });

    renderEvents({ events: [ongoing] });
    fireEvent.click(await screen.findByRole('button', { name: /รายชื่อ & เช็กอิน/ }));
    expect(await screen.findByText('ผู้ร่วมงาน ทดสอบ')).toBeTruthy();
    fireEvent.change(
      screen.getByPlaceholderText('วาง QR / รหัสเช็กอิน หรือพิมพ์ชื่อ เบอร์โทร LINE ID อีเมลเพื่อค้นหา...'),
      { target: { value: 'tok_ok_123' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'ตรวจเช็กอิน' }));

    await waitFor(() => {
      const reg = fakeDb.docs.get('events/ev_check/registrations/usr_part');
      expect(reg?.status).toBe('checked_in');
      expect(reg?.checkedInAt).toBeTruthy();
    });
  });

  it('EVENT-06: an unknown QR token is rejected with a clear error', async () => {
    const ongoing = makeOngoingEvent({ id: 'ev_check2', title: 'อีเวนต์เช็กอิน 2', capacity: 10, activeCount: 0 });
    fakeDb.seed('events/ev_check2', { ...ongoing });
    renderEvents({ events: [ongoing] });
    fireEvent.click(await screen.findByRole('button', { name: /รายชื่อ & เช็กอิน/ }));
    fireEvent.change(
      screen.getByPlaceholderText('วาง QR / รหัสเช็กอิน หรือพิมพ์ชื่อ เบอร์โทร LINE ID อีเมลเพื่อค้นหา...'),
      { target: { value: 'tok_unknown' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'ตรวจเช็กอิน' }));

    expect(await screen.findByText(/QR Code ไม่ถูกต้อง|ไม่พบบัตรลงทะเบียนนี้/)).toBeTruthy();
  });

  it('EVENT-06b: desk search finds attendee by phone/name/LINE/email and typed email checks them in', async () => {
    const ongoing = makeOngoingEvent({ id: 'ev_search', title: 'อีเวนต์ค้นหาเช็กอิน', capacity: 10, activeCount: 1 });
    fakeDb.seed('events/ev_search', { ...ongoing });
    fakeDb.seed('events/ev_search/registrations/usr_part2', {
      uid: 'usr_part2',
      eventId: 'ev_search',
      orgId: 'org_alpha',
      displayName: 'ชายรัก ใจดี',
      firstName: 'สมชาย',
      lastName: 'ใจดี',
      phone: '081-234-5678',
      lineContactId: 'somchai.line',
      email: 'somchai@example.com',
      status: 'registered',
      qrToken: 'tok_search_1',
      createdAt: '2026-12-01T00:00:00Z',
    });

    renderEvents({ events: [ongoing] });
    fireEvent.click(await screen.findByRole('button', { name: /รายชื่อ & เช็กอิน/ }));
    expect(await screen.findByText(/ชายรัก ใจดี/)).toBeTruthy();

    const search = screen.getByLabelText('ค้นหาผู้ลงทะเบียน');
    fireEvent.change(search, { target: { value: '081234' } });
    expect(screen.getByText(/ชายรัก ใจดี/)).toBeTruthy();
    fireEvent.change(search, { target: { value: 'ใจดี' } });
    expect(screen.getByText(/ชายรัก ใจดี/)).toBeTruthy();
    fireEvent.change(search, { target: { value: 'somchai.line' } });
    expect(screen.getByText(/ชายรัก ใจดี/)).toBeTruthy();
    fireEvent.change(search, { target: { value: 'ไม่มีคนนี้' } });
    expect(screen.queryByText(/ชายรัก ใจดี/)).toBeNull();
    fireEvent.change(search, { target: { value: '' } });
    expect(await screen.findByText(/ชายรัก ใจดี/)).toBeTruthy();

    // Typing the email in the check-in box identifies exactly one person.
    fireEvent.change(
      screen.getByPlaceholderText('วาง QR / รหัสเช็กอิน หรือพิมพ์ชื่อ เบอร์โทร LINE ID อีเมลเพื่อค้นหา...'),
      { target: { value: 'somchai@example.com' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'ตรวจเช็กอิน' }));

    await waitFor(() => {
      const reg = fakeDb.docs.get('events/ev_search/registrations/usr_part2');
      expect(reg?.status).toBe('checked_in');
    });
  });

  it('EVENT-07: exports the registration roster as CSV', async () => {
    fakeDb.seed('events/ev_csv', { ...makeEvent({ id: 'ev_csv', title: 'อีเวนต์ส่งออก', capacity: 10, activeCount: 1 }) });
    fakeDb.seed('events/ev_csv/registrations/usr_part', {
      uid: 'usr_part',
      eventId: 'ev_csv',
      orgId: 'org_alpha',
      displayName: 'ผู้ร่วมงาน CSV',
      status: 'registered',
      qrToken: 'tok_csv',
      createdAt: '2026-12-01T00:00:00Z',
    });
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:csv');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    renderEvents({ events: [makeEvent({ id: 'ev_csv', title: 'อีเวนต์ส่งออก', capacity: 10, activeCount: 1 })] });
    fireEvent.click(await screen.findByRole('button', { name: /รายชื่อ & เช็กอิน/ }));
    fireEvent.click(screen.getByRole('button', { name: /ส่งออก CSV/ }));

    expect(createUrl).toHaveBeenCalled();
    createUrl.mockRestore();
    revokeUrl.mockRestore();
    anchorClick.mockRestore();
  });

  // KNOWN BUG: the roster filter calls r.displayName.toLowerCase() without a
  // guard, so one registration document missing displayName crashes the panel.
  class CrashProbe extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
    state = { failed: false };
    static getDerivedStateFromError() {
      return { failed: true };
    }
    componentDidCatch() {}
    render() {
      return this.state.failed ? <p>PANEL_CRASHED</p> : this.props.children;
    }
  }
  it('EVENT-08 (known bug): roster tolerates a registration without displayName', async () => {
    fakeDb.seed('events/ev_badroster', { ...makeEvent({ id: 'ev_badroster', title: 'อีเวนต์ข้อมูลไม่ครบ' }) });
    fakeDb.seed('events/ev_badroster/registrations/usr_x', {
      uid: 'usr_x',
      eventId: 'ev_badroster',
      orgId: 'org_alpha',
      status: 'registered',
      qrToken: 'tok_x',
      createdAt: '2026-12-01T00:00:00Z',
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <CrashProbe>
        <MiceWorkspace
          mode="manage"
          events={[makeEvent({ id: 'ev_badroster', title: 'อีเวนต์ข้อมูลไม่ครบ' })]}
          posts={[]}
          currentUid="usr_admin"
          currentDisplayName="Admin Suntisuk"
          orgRoleMap={{ org_alpha: 'admin' }}
          activeOrg={sampleOrg}
          activeOrgRole="admin"
          activeOrgMembers={sampleMembers}
          selectedEventId={null}
          isPassView={false}
          onNavigateEventsList={() => {}}
          onNavigateEventDetail={() => {}}
          onNavigateEventPass={() => {}}
          onNavigateArticle={() => {}}
          onRequireLogin={() => {}}
        />
      </CrashProbe>
    );
    fireEvent.click(await screen.findByRole('button', { name: /รายชื่อ & เช็กอิน/ }));
    // Give the roster snapshot (and its crashing re-render) time to arrive.
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByText('PANEL_CRASHED')).toBeNull();
    errorSpy.mockRestore();
  });
});

describe('Admin E2E · HubProjectsView (admin)', () => {
  const renderProjects = (props: Partial<React.ComponentProps<typeof HubProjectsView>> = {}) =>
    render(
      <HubProjectsView
        section="projects"
        activeOrg={sampleOrg}
        orgRole="admin"
        currentUid="usr_admin"
        currentDisplayName="Admin Suntisuk"
        projects={[]}
        tasks={[]}
        orgMembers={sampleMembers}
        orgInvites={[]}
        {...props}
      />
    );

  it('PROJ-01: admin creates a project', async () => {
    renderProjects();
    fireEvent.change(screen.getByPlaceholderText('ชื่อโครงการ...'), {
      target: { value: 'โครงการทดสอบ E2E' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'สร้างโครงการ' }));

    await waitFor(() => {
      const saved = [...fakeDb.docs.entries()].find(
        ([p, d]) => p.startsWith('projects/') && d.title === 'โครงการทดสอบ E2E'
      );
      expect(saved).toBeTruthy();
    });
  });

  it('PROJ-02: admin adds a task to a project', async () => {
    const project = {
      id: 'proj_1',
      orgId: 'org_alpha',
      title: 'โครงการมีงาน',
      category: 'อาสา',
      status: 'active' as const,
      ownerId: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };
    renderProjects({ projects: [project] });

    fireEvent.change(screen.getByPlaceholderText('ชื่องานย่อย (ProjectTask)...'), {
      target: { value: 'งานย่อยทดสอบ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'เพิ่มงานย่อย' }));

    await waitFor(() => {
      const task = [...fakeDb.docs.entries()].find(
        ([p, d]) => p.includes('/tasks/') && d.title === 'งานย่อยทดสอบ'
      );
      expect(task?.[1].projectId).toBe('proj_1');
    });
  });

  it('PROJ-02b: admin toggles a task status to done', async () => {
    fakeDb.seed('projects/proj_1/tasks/task_1', {
      id: 'task_1',
      projectId: 'proj_1',
      orgId: 'org_alpha',
      title: 'งานย่อยทดสอบ',
      status: 'todo',
      priority: 'medium',
      createdBy: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    });
    renderProjects({
      projects: [
        {
          id: 'proj_1',
          orgId: 'org_alpha',
          title: 'โครงการมีงาน',
          category: 'อาสา',
          status: 'active',
          ownerId: 'usr_admin',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      tasks: [
        {
          id: 'task_1',
          projectId: 'proj_1',
          orgId: 'org_alpha',
          title: 'งานย่อยทดสอบ',
          status: 'todo',
          priority: 'medium',
          createdBy: 'usr_admin',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
    });

    fireEvent.change(await screen.findByLabelText('สถานะของงาน งานย่อยทดสอบ'), {
      target: { value: 'done' },
    });

    await waitFor(() => {
      expect(fakeDb.docs.get('projects/proj_1/tasks/task_1')?.status).toBe('done');
    });
  });

  it('PROJ-03: deleting a task requires confirmation', async () => {
    fakeDb.seed('projects/proj_1/tasks/task_1', {
      id: 'task_1',
      projectId: 'proj_1',
      orgId: 'org_alpha',
      title: 'งานที่จะถูกลบ',
      status: 'todo',
      priority: 'medium',
      createdBy: 'usr_admin',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    });
    renderProjects({
      projects: [
        {
          id: 'proj_1',
          orgId: 'org_alpha',
          title: 'โครงการมีงาน',
          category: 'อาสา',
          status: 'active',
          ownerId: 'usr_admin',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      tasks: [
        {
          id: 'task_1',
          projectId: 'proj_1',
          orgId: 'org_alpha',
          title: 'งานที่จะถูกลบ',
          status: 'todo',
          priority: 'medium',
          createdBy: 'usr_admin',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
    });

    fireEvent.click(await screen.findByRole('button', { name: 'ลบ' }));
    expect(screen.getByText('ยืนยันการลบงานย่อย')).toBeTruthy();
    expect(fakeDb.docs.has('projects/proj_1/tasks/task_1')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันลบงาน' }));

    await waitFor(() => expect(fakeDb.docs.has('projects/proj_1/tasks/task_1')).toBe(false));
  });

  it('PROJ-04: admin changes a member role from the team tab', async () => {
    fakeDb.seed('organizations/org_alpha/members/usr_member', {
      uid: 'usr_member',
      orgId: 'org_alpha',
      role: 'member',
      displayName: 'Member Alpha',
      joinedAt: '2026-12-01T00:00:00Z',
    });
    renderProjects({ section: 'team' });

    const roleSelect = await screen.findByLabelText('สิทธิ์ของ Member Alpha');
    fireEvent.change(roleSelect, { target: { value: 'editor' } });

    await waitFor(() => {
      expect(fakeDb.docs.get('organizations/org_alpha/members/usr_member')?.role).toBe(
        'editor'
      );
    });
  });

  it('PROJ-05: the last admin cannot be demoted', async () => {
    const members: OrgMember[] = [
      {
        uid: 'usr_admin2',
        orgId: 'org_alpha',
        role: 'admin',
        displayName: 'Admin Two',
        joinedVia: 'direct_add',
        joinedAt: '2026-12-01T00:00:00Z',
      },
      {
        uid: 'usr_member',
        orgId: 'org_alpha',
        role: 'member',
        displayName: 'Member Alpha',
        joinedVia: 'direct_add',
        joinedAt: '2026-12-01T00:00:00Z',
      },
    ];
    renderProjects({ section: 'team', orgMembers: members });

    const roleSelect = await screen.findByLabelText('สิทธิ์ของ Admin Two');
    fireEvent.change(roleSelect, { target: { value: 'member' } });

    await waitFor(() => {
      expect(screen.getByText(/admin คนสุดท้าย/)).toBeTruthy();
    });
    expect(fakeDb.docs.has('organizations/org_alpha/members/usr_admin2')).toBe(false);
  });
});

describe('Admin E2E · VaultWorkspace item lifecycle', () => {
  const renderVault = (props: Partial<React.ComponentProps<typeof VaultWorkspace>> = {}) =>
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
        {...props}
      />
    );

  function seedPersonalFolder() {
    fakeDb.seed('vault_folders/vf_personal', {
      id: 'vf_personal',
      orgId: 'org_alpha',
      type: 'personal',
      name: 'โฟลเดอร์ส่วนตัว',
      ownerUid: 'usr_admin',
      sharedWithUids: [],
      sharePermissions: {},
      createdAt: '2026-12-01T00:00:00Z',
    });
  }

  it('VAULT-06: admin creates an item and the secret is encrypted via the server API', async () => {
    seedPersonalFolder();
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        encryptedPassword: 'enc-pw',
        iv: 'iv-1',
        keyVersion: 1,
        encryptedNote: 'enc-note',
        noteIv: 'iv-2',
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    renderVault();
    fireEvent.click(await screen.findByRole('button', { name: /เพิ่มรายการ/ }));
    const modal = screen.getByText('เพิ่มรายการรหัสผ่าน').closest('form') as HTMLElement;
    const textInputs = modal.querySelectorAll('input[type="text"]');
    fireEvent.change(textInputs[0], { target: { value: 'บัญชีใหม่' } });
    fireEvent.change(modal.querySelector('input[type="password"]')!, {
      target: { value: 'SuperSecret1!' },
    });
    fireEvent.click(within(modal).getByRole('button', { name: 'บันทึก' }));

    await waitFor(() => {
      const item = [...fakeDb.docs.entries()].find(
        ([p, d]) => p.startsWith('vault_items/') && d.title === 'บัญชีใหม่'
      );
      expect(item).toBeTruthy();
      const secret = fakeDb.docs.get(`vault_secrets/${item![0].split('/')[1]}`);
      expect(secret?.encryptedPassword).toBe('enc-pw');
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/vault/encrypt',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('VAULT-08: a folder holding only trashed items can be deleted and purges those items', async () => {
    seedPersonalFolder();
    fakeDb.seed('vault_items/vi_trashed', {
      id: 'vi_trashed',
      folderId: 'vf_personal',
      orgId: 'org_alpha',
      title: 'รายการในถังขยะ',
      username: 'u1',
      keyVersion: 1,
      createdByUid: 'usr_admin',
      updatedAt: '2026-12-01T00:00:00Z',
      updatedByUid: 'usr_admin',
      deletedAt: '2026-12-02T00:00:00Z',
    });

    renderVault();
    fireEvent.click(
      await screen.findByRole('button', { name: /ลบโฟลเดอร์: โฟลเดอร์ส่วนตัว/ })
    );
    expect(await screen.findByText(/รายการทั้งหมดในโฟลเดอร์นี้จะถูกลบถาวรด้วย/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันลบโฟลเดอร์' }));

    await waitFor(() => {
      expect(fakeDb.docs.has('vault_folders/vf_personal')).toBe(false);
      expect(fakeDb.docs.has('vault_items/vi_trashed')).toBe(false);
    });
  });

  it('VAULT-07: deleting an item moves it to trash and restore brings it back', async () => {
    seedPersonalFolder();
    fakeDb.seed('vault_items/vi_del', {
      id: 'vi_del',
      folderId: 'vf_personal',
      orgId: 'org_alpha',
      title: 'รายการที่จะลบ',
      username: 'u1',
      keyVersion: 1,
      createdByUid: 'usr_admin',
      updatedAt: '2026-12-01T00:00:00Z',
      updatedByUid: 'usr_admin',
    });

    renderVault();
    fireEvent.click(await screen.findByText('รายการที่จะลบ'));
    fireEvent.click(screen.getByRole('button', { name: /ลบ$/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'ยืนยันลบ' }));

    await waitFor(() => {
      expect(fakeDb.docs.get('vault_items/vi_del')?.deletedAt).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /ถังขยะ/ }));
    fireEvent.click(await screen.findByText('รายการที่จะลบ'));
    fireEvent.click(await screen.findByRole('button', { name: /กู้คืนรายการ/ }));

    await waitFor(() => {
      expect(fakeDb.docs.get('vault_items/vi_del')?.deletedAt).toBeUndefined();
    });
  });
});

describe('Admin E2E · AuthModal extra states', () => {
  it('AUTH-03: signup mode reveals the display-name field', () => {
    render(<AuthModal open onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'สมัครด้วยอีเมล' }));
    expect(screen.getByPlaceholderText('เช่น สันติสุข ใจดี')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'สมัครสมาชิกด้วยอีเมล' })).toBeTruthy();
  });

  it('AUTH-04: maps invalid credentials to a Thai error message', async () => {
    fakeAuth.nextSignInError = Object.assign(new Error('bad creds'), {
      code: 'auth/invalid-credential',
    });
    render(<AuthModal open onClose={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText('name@example.com'), {
      target: { value: 'wrong@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('อย่างน้อย 6 ตัวอักษร'), {
      target: { value: 'wrongpass' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบด้วยอีเมล' }));

    expect(await screen.findByText('อีเมลหรือรหัสผ่านไม่ถูกต้อง')).toBeTruthy();
  });

  // KNOWN BUG: finishSuccess awaits getIdToken(true) inside the same try/catch
  // as the sign-in itself, so a token-refresh failure shows an error and never
  // calls onClose even though the user is already signed in.
  it('AUTH-05 (known bug): a successful sign-in closes the modal even if token refresh fails', async () => {
    const onClose = vi.fn();
    fakeAuth.signInUser = makeFakeUser({
      getIdToken: async () => {
        throw new Error('token refresh failed');
      },
    });
    render(<AuthModal open onClose={onClose} />);
    fireEvent.change(screen.getByPlaceholderText('name@example.com'), {
      target: { value: 'member@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('อย่างน้อย 6 ตัวอักษร'), {
      target: { value: 'secret123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบด้วยอีเมล' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
