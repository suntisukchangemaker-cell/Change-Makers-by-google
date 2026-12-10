// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('./firebase', () => ({
  auth: { currentUser: { uid: 'usr_04', getIdToken: async () => 'mock-token' } },
  db: {},
  stripUndefined: (x: unknown) => x,
  getFirebaseIdToken: async () => 'mock-token',
}));

import type {
  Board,
  BoardMessage,
  CivicEvent,
  OrgMember,
  Post,
  VaultFolder,
  VaultItemMeta,
} from '../types';
import {
  MAX_IMAGE_BYTES,
  isSafeHttpUrl,
  sanitizePlainText,
  sanitizePostBlocks,
  validateImageFileMetadata,
} from './sanitize';
import {
  addTagToList,
  buildPostSearchText,
  canEditPost,
  canSoftDeletePost,
  canViewPostByUrl,
  canViewPostOnNewsWeb,
  normalizeTagInput,
  validatePostInput,
} from './postUtils';
import {
  BOARD_MESSAGE_DELETE_WINDOW_MS,
  BOARD_MESSAGE_EDIT_WINDOW_MS,
  MAX_PINNED_MESSAGES_PER_BOARD,
  boardMessageWritePayload,
  canCreateNewBoard,
  canDeleteBoardMessage,
  canEditBoardMessage,
  canPinBoardMessage,
  computeBoardUnreadCount,
  getThreadPreview,
  validateBoardInput,
  validateBoardMessageBody,
  validateThreadTarget,
} from './boardUtils';
import {
  buildGoogleCalendarUrl,
  buildIcsContent,
  canSelfCancelRegistration,
  canUserStaffCheckIn,
  formatSeatSummary,
  getEventFee,
  getEventPhase,
  getRegisterCtaLabel,
  isWithinCheckInWindow,
  parseScannedQrToken,
  validateEventInput,
} from './eventUtils';
import { friendlyRegistrationError } from './eventRegistration';
import {
  VaultReauthError,
  canEditVaultFolder,
  canReadVaultFolder,
  canShareVaultFolder,
  filterVaultItems,
  getEffectiveVaultSharePermission,
  isItemRestorable,
  isRoleEligibleForVault,
  revealVaultSecretFailClosed,
  validateVaultShareTarget,
} from './vaultClient';
import {
  CANONICAL_APP_ORIGIN,
  buildEventShareUrl,
  buildPostShareUrl,
  shareOrCopyLink,
} from './shareUtils';
import {
  parseArticleTextToBlocks,
  postBlocksToEditorState,
  tokenizeInlineRichText,
} from './postContentParser';
import {
  MAX_TASK_DESC_LEN,
  MAX_TASK_TITLE_LEN,
  buildBoardExportFilename,
  deriveTaskTitleFromMessage,
  formatBoardTranscriptExport,
  formatChatMessageForProjectTask,
  validateChatExportTarget,
} from './chatExportUtils';

describe('System 1 & 2: Sanitize, Posts & Tags (SRS TD-POST / TD-TAG)', () => {
  it('TC-POST-10: strips XSS payloads and blocks dangerous URL schemes', () => {
    expect(sanitizePlainText('<script>alert(1)</script>หัวข้อข่าว')).toBe('หัวข้อข่าว');
    expect(sanitizePlainText('<img src=x onerror=alert(1)>ข้อความ')).toBe('ข้อความ');
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('https://changemakers.local/report')).toBe(true);

    const blocks = sanitizePostBlocks([
      { id: '1', type: 'link', url: 'javascript:alert(1)', linkLabel: 'คลิก' },
      { id: '2', type: 'paragraph', text: '<script>evil()</script>เนื้อหาจริง' },
    ]);
    expect(blocks[0].url).toBe('');
    expect(blocks[1].text).toBe('เนื้อหาจริง');
  });

  it('TC-POST-09 & B5: enforces 5 MiB (5,242,880 B) limit and blocks .exe / .svg', () => {
    expect(
      validateImageFileMetadata({ name: 'cover.jpg', size: MAX_IMAGE_BYTES, type: 'image/jpeg' }).valid
    ).toBe(true);
    expect(
      validateImageFileMetadata({ name: 'cover.jpg', size: MAX_IMAGE_BYTES + 1, type: 'image/jpeg' }).valid
    ).toBe(false);
    expect(
      validateImageFileMetadata({ name: 'malware.exe', size: 1024, type: 'application/octet-stream' }).valid
    ).toBe(false);
    expect(
      validateImageFileMetadata({ name: 'vector.svg', size: 1024, type: 'image/svg+xml' }).valid
    ).toBe(false);
  });

  it('TD-TAG: strips #, deduplicates case-insensitively, blocks invalid chars and 6th tag', () => {
    expect(normalizeTagInput('  #สิ่งแวดล้อม  ')).toMatchObject({
      valid: true,
      value: 'สิ่งแวดล้อม',
      normalized: 'สิ่งแวดล้อม',
    });
    expect(normalizeTagInput('#Clean@2026').valid).toBe(false);

    let tags: string[] = [];
    for (const raw of ['#สิ่งแวดล้อม', 'Urban-Green', 'อาสา', 'Policy', 'Civic Tech']) {
      const res = addTagToList(tags, raw);
      expect(res.ok).toBe(true);
      tags = res.tags;
    }
    expect(addTagToList(tags, 'urban-green').ok).toBe(false);
    expect(addTagToList(tags, 'Sixth Tag').ok).toBe(false);
  });

  it('TD-POST-B: enforces title/subtitle/publisher/caption boundaries', () => {
    expect(
      validatePostInput({
        title: '1234',
        publisherName: 'ทีมข่าว',
        category: 'ข่าวสาร',
        body: [{ id: 'b1', type: 'paragraph', text: 'ok' }],
        tags: [],
      }).errors.title
    ).toBeTruthy();

    expect(
      validatePostInput({
        title: 'หัวข้อข่าวถูกต้องครบ 5 ตัว',
        subtitle: 'ก'.repeat(221),
        publisherName: 'A',
        coverCaption: 'ค'.repeat(151),
        category: 'ข่าวสาร',
        body: [{ id: 'b1', type: 'paragraph', text: 'ok' }],
        tags: [],
      }).errors
    ).toMatchObject({
      subtitle: expect.any(String),
      publisherName: expect.any(String),
      coverCaption: expect.any(String),
    });
  });

  it('TC-NEWS-02 / TC-POST-05: enforces FlowStage visibility & member reviewRequested lock', () => {
    const basePost: Post = {
      id: 'p1',
      orgId: 'org_alpha',
      authorUid: 'usr_04',
      authorName: 'Member',
      publisherName: 'Org Alpha',
      title: 'บทความทดสอบ',
      category: 'ข่าวสาร',
      body: [{ id: '1', type: 'paragraph', text: 'hello' }],
      tags: [],
      normalizedTags: [],
      flowStage: 'draft',
      slug: 'test-post-1',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };

    expect(canViewPostOnNewsWeb({ ...basePost, flowStage: 'public' }, false)).toBe(true);
    expect(canViewPostOnNewsWeb({ ...basePost, flowStage: 'members_portal' }, false)).toBe(false);
    expect(canViewPostOnNewsWeb({ ...basePost, flowStage: 'members_portal' }, true)).toBe(true);
    expect(canViewPostOnNewsWeb({ ...basePost, flowStage: 'org_members' }, true)).toBe(false);

    expect(canViewPostByUrl({ ...basePost, flowStage: 'org_members' }, 'usr_05', 'web_member')).toBe('not_found');
    expect(canViewPostByUrl({ ...basePost, flowStage: 'org_members' }, 'usr_04', 'member')).toBe('allowed');

    expect(canEditPost(basePost, 'usr_04', 'member')).toBe(true);
    expect(canEditPost({ ...basePost, reviewRequested: true }, 'usr_04', 'member')).toBe(false);
    expect(canEditPost({ ...basePost, reviewRequested: true }, 'usr_03', 'editor')).toBe(true);
    expect(canSoftDeletePost(basePost, 'usr_04', 'member')).toBe(true);
    expect(canSoftDeletePost({ ...basePost, flowStage: 'public' }, 'usr_04', 'member')).toBe(false);
  });
});

describe('System 2: Slack-like Boards & 1-Level Threads (SRS TC-BOARD)', () => {
  const existingBoards: Board[] = [
    {
      id: 'b_general',
      orgId: 'org_alpha',
      name: '#ทั่วไป',
      normalizedName: 'ทั่วไป',
      isDefault: true,
      status: 'active',
      createdByUid: 'usr_01',
      createdAt: '2026-12-01T00:00:00Z',
    },
  ];

  it('TC-BOARD-01..06: protects #ทั่วไป rename, checks duplicate, enforces 10-board cap & role', () => {
    expect(
      validateBoardInput({
        name: 'ทั่วไปใหม่',
        existingBoards,
        excludeBoardId: 'b_general',
        isDefault: true,
      }).valid
    ).toBe(false);

    expect(canCreateNewBoard(9, 'editor').allowed).toBe(false);
    expect(canCreateNewBoard(9, 'lead').allowed).toBe(true);
    expect(canCreateNewBoard(10, 'admin').allowed).toBe(false);
  });

  it('TC-BOARD-07..09: enforces 2000-char limit, whitespace check, 1-level thread & unread counts', () => {
    expect(validateBoardMessageBody('   \n  ').valid).toBe(false);
    expect(validateBoardMessageBody('ก'.repeat(2000)).valid).toBe(true);
    expect(validateBoardMessageBody('ก'.repeat(2001)).valid).toBe(false);

    const rootMsg: BoardMessage = {
      id: 'm1',
      orgId: 'org_alpha',
      boardId: 'b_general',
      parentId: null,
      authorUid: 'usr_02',
      authorName: 'Lead',
      authorRole: 'lead',
      body: 'สวัสดี',
      replyCount: 1,
      createdAt: '2026-12-05T10:00:00Z',
    };
    const replyMsg: BoardMessage = {
      ...rootMsg,
      id: 'm2',
      parentId: 'm1',
      createdAt: '2026-12-05T11:00:00Z',
    };

    expect(validateThreadTarget(rootMsg).valid).toBe(true);
    expect(validateThreadTarget(replyMsg).valid).toBe(false);
    expect(computeBoardUnreadCount([rootMsg, replyMsg], '2026-12-05T09:00:00Z', 'usr_04')).toBe(1);
    expect(computeBoardUnreadCount([rootMsg], '2026-12-05T10:00:00Z', 'usr_04')).toBe(0);
  });

  it('previews up to 3 thread replies inline and collapses longer threads', () => {
    const replies = [1, 2, 3, 4].map(
      (n) =>
        ({
          id: `m_${n}`,
          orgId: 'org_alpha',
          boardId: 'b_general',
          parentId: 'm1',
          authorUid: 'usr_02',
          authorName: 'Lead',
          authorRole: 'lead',
          body: `ตอบ ${n}`,
          replyCount: 0,
          createdAt: `2026-12-05T1${n}:00:00Z`,
        }) as BoardMessage
    );

    expect(getThreadPreview(0, [])).toEqual({ mode: 'none' });
    expect(getThreadPreview(2, replies.slice(0, 2))).toMatchObject({
      mode: 'inline',
      replies: replies.slice(0, 2),
    });
    expect(getThreadPreview(4, replies)).toEqual({ mode: 'collapsed', count: 4 });
    // Not all replies loaded yet: collapse instead of showing a partial thread.
    expect(getThreadPreview(2, replies.slice(0, 1))).toEqual({ mode: 'collapsed', count: 2 });
  });
});

describe('System 3: MICE Events, Check-in Window, QR & Calendar (SRS TC-MICE)', () => {
  const baseEvent: CivicEvent = {
    id: 'ev_01',
    orgId: 'org_alpha',
    title: 'อาสาเก็บขยะชุมชน',
    startAt: '2026-12-20T02:00:00.000Z',
    endAt: '2026-12-20T05:00:00.000Z',
    startAtMs: Date.parse('2026-12-20T02:00:00.000Z'),
    endAtMs: Date.parse('2026-12-20T05:00:00.000Z'),
    venueName: 'สวนลุมพินี',
    capacity: 2,
    activeCount: 1,
    registrationOpenAt: '2026-12-01T00:00:00.000Z',
    registrationCloseAt: '2026-12-19T16:59:00.000Z',
    flowStage: 'public',
    status: 'scheduled',
    staffUids: ['usr_04'],
    createdByUid: 'usr_02',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  it('TC-MICE-01 & 09: validates schedule, positive integer capacity, and activeCount floor', () => {
    expect(
      validateEventInput({
        title: 'งานอาสา',
        startAt: '2026-12-20T05:00:00Z',
        endAt: '2026-12-20T02:00:00Z',
        venueName: 'สวนสาธารณะ',
        capacity: 1.5,
        registrationOpenAt: '2026-12-01T00:00:00Z',
        registrationCloseAt: '2026-12-19T00:00:00Z',
        staffUids: ['usr_04'],
        existingActiveCount: 5,
      }).errors
    ).toMatchObject({
      schedule: expect.any(String),
      capacity: expect.any(String),
    });

    expect(
      validateEventInput({
        title: 'งานอาสาชุมชน',
        startAt: '2026-12-20T02:00:00Z',
        endAt: '2026-12-20T05:00:00Z',
        venueName: 'สวนสาธารณะ',
        capacity: 4,
        registrationOpenAt: '2026-12-01T00:00:00Z',
        registrationCloseAt: '2026-12-19T00:00:00Z',
        staffUids: ['usr_04'],
        existingActiveCount: 5,
      }).errors.capacity
    ).toBeTruthy();

    expect(
      validateEventInput({
        title: 'งานอาสาชุมชน',
        startAt: '2026-12-20T02:00:00Z',
        endAt: '2026-12-20T05:00:00Z',
        venueName: 'สวนสาธารณะ',
        capacity: 4,
        registrationOpenAt: '2026-12-01T00:00:00Z',
        registrationCloseAt: '2026-12-19T00:00:00Z',
        staffUids: [],
      }).errors.staffUids
    ).toBeUndefined();
  });

  it('determines all 6 event phases accurately', () => {
    expect(getEventPhase(baseEvent, Date.parse('2026-11-25T00:00:00Z')).phase).toBe('upcoming_open');
    expect(getEventPhase(baseEvent, Date.parse('2026-12-10T00:00:00Z')).phase).toBe('open');
    expect(getEventPhase({ ...baseEvent, activeCount: 2 }, Date.parse('2026-12-10T00:00:00Z')).phase).toBe('full');
    expect(getEventPhase({ ...baseEvent, activeCount: Number.NaN }, Date.parse('2026-12-10T00:00:00Z')).phase).toBe('open');
    expect(getEventPhase(baseEvent, Date.parse('2026-12-20T00:00:00Z')).phase).toBe('closed');
    expect(getEventPhase(baseEvent, Date.parse('2026-12-21T00:00:00Z')).phase).toBe('ended');
    expect(getEventPhase({ ...baseEvent, status: 'cancelled' }).phase).toBe('cancelled');
  });

  it('treats capacity 0 as unlimited seats and never shows a full phase', () => {
    const unlimited = { ...baseEvent, capacity: 0, activeCount: 999 };
    expect(getEventPhase(unlimited, Date.parse('2026-12-10T00:00:00Z')).phase).toBe('open');
    expect(formatSeatSummary(unlimited)).toBe('ไม่จำกัดที่นั่ง');
    expect(
      validateEventInput({
        title: 'งานอาสาไม่จำกัดที่นั่ง',
        startAt: '2026-12-20T02:00:00Z',
        endAt: '2026-12-20T05:00:00Z',
        venueName: 'สวนสาธารณะ',
        capacity: 0,
        registrationOpenAt: '2026-12-01T00:00:00Z',
        registrationCloseAt: '2026-12-19T00:00:00Z',
        staffUids: [],
      }).valid
    ).toBe(true);
  });

  it('labels registrations by fee: 0 is free, more than 0 is paid', () => {
    expect(getEventFee(baseEvent)).toBe(0);
    expect(getRegisterCtaLabel(baseEvent)).toBe('ลงทะเบียนฟรี');
    expect(getEventFee({ ...baseEvent, feeTHB: 150 })).toBe(150);
    expect(getRegisterCtaLabel({ ...baseEvent, feeTHB: 150 })).toBe('ลงทะเบียน');
    expect(formatSeatSummary({ ...baseEvent, capacity: 9, activeCount: 2 })).toBe(
      'เหลือ 7/9 ที่นั่ง'
    );
    expect(
      validateEventInput({
        title: 'งานอาสาชุมชน',
        startAt: '2026-12-20T02:00:00Z',
        endAt: '2026-12-20T05:00:00Z',
        venueName: 'สวนสาธารณะ',
        capacity: 10,
        feeTHB: -1,
        registrationOpenAt: '2026-12-01T00:00:00Z',
        registrationCloseAt: '2026-12-19T00:00:00Z',
        staffUids: [],
      }).errors.feeTHB
    ).toBeTruthy();
  });

  it('lets any org member work the check-in desk, plus listed staff', () => {
    expect(canUserStaffCheckIn(baseEvent, 'usr_member', 'member')).toBe(true);
    expect(canUserStaffCheckIn(baseEvent, 'usr_editor', 'editor')).toBe(true);
    expect(canUserStaffCheckIn(baseEvent, 'usr_web', 'web_member')).toBe(false);
    expect(canUserStaffCheckIn(baseEvent, 'usr_04', null)).toBe(true);
    expect(canUserStaffCheckIn(baseEvent, 'usr_outsider', null)).toBe(false);
    expect(canUserStaffCheckIn(baseEvent, null, 'admin')).toBe(false);
  });

  it('TC-MICE-06..08 & 12: checks self-cancel cutoff, [startAt - 2h, endAt] check-in window, QR mismatch & Calendar/ICS UTC', () => {
    const reg = {
      eventId: 'ev_01',
      orgId: 'org_alpha',
      uid: 'usr_05',
      displayName: 'Web User',
      status: 'registered' as const,
      qrToken: 'CMK-EV01-ABC',
      createdAt: '2026-12-05T00:00:00Z',
    };
    expect(canSelfCancelRegistration(baseEvent, reg, Date.parse('2026-12-19T12:00:00Z')).allowed).toBe(true);
    expect(canSelfCancelRegistration(baseEvent, reg, Date.parse('2026-12-20T02:01:00Z')).allowed).toBe(false);

    expect(isWithinCheckInWindow(baseEvent, Date.parse('2026-12-19T23:59:00Z')).allowed).toBe(false);
    expect(isWithinCheckInWindow(baseEvent, Date.parse('2026-12-20T00:00:00Z')).allowed).toBe(true);
    expect(isWithinCheckInWindow(baseEvent, Date.parse('2026-12-20T05:01:00Z')).allowed).toBe(false);

    expect(parseScannedQrToken('{"eventId":"ev_other","qrToken":"TOK"}', 'ev_01').valid).toBe(false);
    expect(parseScannedQrToken('{"eventId":"ev_01","qrToken":"CMK-EV01-ABC"}', 'ev_01')).toMatchObject({
      valid: true,
      token: 'CMK-EV01-ABC',
    });

    expect(buildGoogleCalendarUrl(baseEvent)).toContain('20261220T020000Z%2F20261220T050000Z');
    const ics = buildIcsContent(baseEvent);
    expect(ics).toContain('DTSTART:20261220T020000Z');
    expect(ics).toContain('DTEND:20261220T050000Z');
  });
});

describe('System 4: Vault RBAC, Fail-Closed Reveal & Search (SRS TC-VAULT)', () => {
  it('TC-VAULT-01 & 11: allows member and above (including editor) in Vault and blocks web_member / cross-org sharing', () => {
    expect(isRoleEligibleForVault('web_member')).toBe(false);
    expect(isRoleEligibleForVault('member')).toBe(true);
    expect(isRoleEligibleForVault('editor')).toBe(true);
    expect(isRoleEligibleForVault('lead')).toBe(true);
    expect(isRoleEligibleForVault('admin')).toBe(true);

    const teamFolder: VaultFolder = {
      id: 'vf_02',
      orgId: 'org_alpha',
      type: 'team',
      name: 'บัญชีโซเชียลกลาง',
      ownerUid: 'usr_02',
      sharedWithUids: ['usr_04'],
      sharePermissions: { usr_04: 'use' },
      createdAt: '2026-12-01T00:00:00Z',
    };
    const editorTarget: OrgMember = {
      uid: 'usr_03',
      orgId: 'org_alpha',
      role: 'editor',
      joinedVia: 'direct_add',
      joinedAt: '2026-12-01T00:00:00Z',
    };
    const crossOrgMember: OrgMember = {
      uid: 'usr_06',
      orgId: 'org_beta',
      role: 'member',
      joinedVia: 'direct_add',
      joinedAt: '2026-12-01T00:00:00Z',
    };

    expect(validateVaultShareTarget(teamFolder, editorTarget, 'lead').valid).toBe(true);
    expect(validateVaultShareTarget(teamFolder, crossOrgMember, 'lead').valid).toBe(false);

    // Requirement current (OD-02 revised): editor is Vault-eligible like
    // member (own personal folders; neither may create/share team folders),
    // except on shared team folders a member recipient is read/reveal-only
    // while editor+ with an 'edit' share may also edit items.
    const memberTarget: OrgMember = {
      uid: 'usr_04',
      orgId: 'org_alpha',
      role: 'member',
      joinedVia: 'invite_link',
      joinedAt: '2026-12-01T00:00:00Z',
    };
    const personalFolder: VaultFolder = {
      id: 'vf_01',
      orgId: 'org_alpha',
      type: 'personal',
      name: 'ส่วนตัวของภูมิ',
      ownerUid: 'usr_04',
      sharedWithUids: [],
      sharePermissions: {},
      createdAt: '2026-12-01T00:00:00Z',
    };
    const teamEditFolder: VaultFolder = {
      ...teamFolder,
      sharePermissions: { usr_04: 'edit' },
    };
    for (const role of ['member', 'editor'] as const) {
      expect(isRoleEligibleForVault(role)).toBe(true);
      expect(canReadVaultFolder(personalFolder, 'usr_04', role)).toBe(true);
      expect(canEditVaultFolder(personalFolder, 'usr_04', role)).toBe(true);
      expect(canReadVaultFolder(teamFolder, 'usr_04', role)).toBe(true);
      expect(canEditVaultFolder(teamFolder, 'usr_04', role)).toBe(false);
      expect(canShareVaultFolder(teamFolder, role)).toBe(false);
      expect(canReadVaultFolder(teamFolder, 'usr_99', role)).toBe(false);
    }
    // Shared team folders explicitly granted by lead/admin: member may read
    // items and reveal/copy keys, but may NOT edit — even with an 'edit'
    // share. Editor (and above) with 'edit' may edit. Effective permission
    // for a member recipient therefore always reads as 'use'.
    expect(canEditVaultFolder(teamEditFolder, 'usr_04', 'editor')).toBe(true);
    expect(canEditVaultFolder(teamEditFolder, 'usr_04', 'member')).toBe(false);
    expect(canEditVaultFolder(teamEditFolder, 'usr_04', 'lead')).toBe(true);
    expect(getEffectiveVaultSharePermission(teamEditFolder, 'usr_04', 'member')).toBe('use');
    expect(getEffectiveVaultSharePermission(teamEditFolder, 'usr_04', 'editor')).toBe('edit');
    expect(getEffectiveVaultSharePermission(teamFolder, 'usr_04', 'member')).toBe('use');
    expect(getEffectiveVaultSharePermission(personalFolder, 'usr_04', 'member')).toBe('edit');
    expect(getEffectiveVaultSharePermission(teamFolder, 'usr_99', 'member')).toBeNull();
    expect(isRoleEligibleForVault(null)).toBe(false);
    expect(isRoleEligibleForVault(undefined)).toBe(false);
    expect(canReadVaultFolder(personalFolder, 'usr_04', 'web_member')).toBe(false);
    expect(canReadVaultFolder(personalFolder, 'usr_04', null)).toBe(false);
    // lead/admin can share to both member and editor recipients; member/editor actors cannot share
    expect(validateVaultShareTarget(teamFolder, memberTarget, 'lead').valid).toBe(true);
    expect(validateVaultShareTarget(teamFolder, memberTarget, 'admin').valid).toBe(true);
    expect(validateVaultShareTarget(teamFolder, editorTarget, 'member').valid).toBe(false);
    expect(validateVaultShareTarget(teamFolder, memberTarget, 'editor').valid).toBe(false);
    expect(validateVaultShareTarget(teamFolder, editorTarget, 'editor').valid).toBe(false);
    expect(canShareVaultFolder(teamFolder, 'lead')).toBe(true);
    expect(canShareVaultFolder(teamFolder, 'admin')).toBe(true);
    // Granting 'edit' to a plain member is rejected at share time; editor may receive 'edit'
    expect(validateVaultShareTarget(teamFolder, memberTarget, 'lead', 'edit').valid).toBe(false);
    expect(validateVaultShareTarget(teamFolder, memberTarget, 'lead', 'edit').error).toContain(
      'แก้ไขรายการในโฟลเดอร์ทีมที่ถูกแชร์ไม่ได้'
    );
    expect(validateVaultShareTarget(teamFolder, memberTarget, 'lead', 'use').valid).toBe(true);
    expect(validateVaultShareTarget(teamFolder, editorTarget, 'lead', 'edit').valid).toBe(true);
    expect(validateVaultShareTarget(teamFolder, editorTarget, 'lead', 'use').valid).toBe(true);
  });

  it('TC-VAULT-05 & 09: searches ONLY title/username/url and checks 30-day restore cutoff', () => {
    const items: VaultItemMeta[] = [
      {
        id: 'vi_1',
        folderId: 'vf_1',
        orgId: 'org_alpha',
        title: 'Facebook Page',
        username: 'social@alpha.org',
        url: 'https://business.facebook.com',
        keyVersion: 1,
        createdByUid: 'usr_01',
        updatedAt: '2026-12-01T00:00:00Z',
        updatedByUid: 'usr_01',
      },
    ];
    expect(filterVaultItems(items, 'facebook')).toHaveLength(1);
    expect(filterVaultItems(items, 'SuperSecretPassword')).toHaveLength(0);

    const freshDeleted: VaultItemMeta = { ...items[0], deletedAt: '2026-12-01T00:00:00Z' };
    expect(isItemRestorable(freshDeleted, Date.parse('2026-12-15T00:00:00Z'))).toBe(true);
    expect(isItemRestorable(freshDeleted, Date.parse('2027-01-10T00:00:00Z'))).toBe(false);
  });

  it('TC-VAULT-07: aborts reveal fail-closed if audit log cannot be written & throws VaultReauthError cleanly', async () => {
    await expect(
      revealVaultSecretFailClosed({
        orgId: 'org_alpha',
        itemId: 'vi_1',
        folderId: 'vf_1',
        itemTitle: 'Page Login',
        actorUid: 'usr_04',
        actorName: 'Member',
        encryptedPassword: 'v2:abc:def',
        iv: 'iv123',
        keyVersion: 1,
        auditWriter: async () => {
          throw new Error('Firestore permission denied');
        },
      })
    ).rejects.toThrow('ไม่สามารถบันทึกประวัติการใช้งานได้');

    expect(new VaultReauthError().name).toBe('VaultReauthError');
  });
});

describe('Canonical Share Links (change-makers.ai.studio)', () => {
  it('builds canonical post & event share URLs and handles Web Share + AbortError + clipboard fallback', async () => {
    expect(CANONICAL_APP_ORIGIN).toBe('https://change-makers.ai.studio');
    expect(buildPostShareUrl('open-volunteer-urban-green-survey-01')).toBe(
      'https://change-makers.ai.studio/news/open-volunteer-urban-green-survey-01'
    );
    expect(buildPostShareUrl('ข่าว อาสา')).toBe(
      'https://change-makers.ai.studio/news/%E0%B8%82%E0%B9%88%E0%B8%B2%E0%B8%A7%20%E0%B8%AD%E0%B8%B2%E0%B8%AA%E0%B8%B2'
    );
    expect(buildEventShareUrl('ev_01')).toBe(
      'https://change-makers.ai.studio/events/ev_01'
    );

    const shareMock = vi.fn(async () => {});
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', {
      value: shareMock,
      configurable: true,
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    // 1) Native navigator.share succeeds
    await expect(
      shareOrCopyLink({
        url: buildEventShareUrl('ev_01'),
        title: 'อาสาเก็บขยะชุมชน',
      })
    ).resolves.toBe('shared');
    expect(shareMock).toHaveBeenCalledWith({
      title: 'อาสาเก็บขยะชุมชน',
      text: undefined,
      url: 'https://change-makers.ai.studio/events/ev_01',
    });
    expect(writeText).not.toHaveBeenCalled();

    // 2) User cancels share sheet -> AbortError propagates without clipboard overwrite
    shareMock.mockRejectedValueOnce(new DOMException('User cancelled', 'AbortError'));
    await expect(
      shareOrCopyLink({
        url: buildEventShareUrl('ev_01'),
        title: 'อาสาเก็บขยะชุมชน',
      })
    ).rejects.toThrow();
    expect(writeText).not.toHaveBeenCalled();

    // 3) Blocked/unsupported navigator.share -> falls back cleanly to clipboard copy
    shareMock.mockRejectedValueOnce(new DOMException('Blocked in iframe', 'NotAllowedError'));
    const outcome = await shareOrCopyLink({
      url: buildPostShareUrl('open-volunteer-urban-green-survey-01'),
      title: 'เปิดรับอาสา',
    });
    expect(outcome).toBe('copied');
    expect(writeText).toHaveBeenCalledWith(
      'https://change-makers.ai.studio/news/open-volunteer-urban-green-survey-01'
    );
  });

  it('Smart Facebook-style postContentParser parses natural Thai posts, pastes, and round-trips blocks safely', () => {
    const rawText = [
      '## กำหนดการกิจกรรมอาสา',
      '',
      'วันเสาร์ที่ 12 ธันวาคม 2569\nเวลา 08.00–12.00 น. ณ **สวนเบญจกิติ**',
      '',
      '• เตรียมขวดน้ำส่วนตัว',
      '- สวมรองเท้าผ้าใบ',
      '',
      '[[รูปที่ 1]]',
      '',
      'https://change-makers.ai.studio/events/ev_01',
    ].join('\n');

    const blocks = parseArticleTextToBlocks(rawText, [
      {
        slot: 1,
        id: 'img_1',
        imageUrl: 'data:image/jpeg;base64,abc',
        altText: 'ภาพกิจกรรม',
        isDecorative: false,
      },
    ]);

    expect(blocks.map((b) => b.type)).toEqual([
      'heading2',
      'paragraph',
      'bullet_list',
      'image',
      'link',
    ]);
    expect(blocks[1].text).toContain('วันเสาร์ที่ 12 ธันวาคม 2569\nเวลา 08.00–12.00 น.');
    expect(blocks[2].items).toEqual(['เตรียมขวดน้ำส่วนตัว', 'สวมรองเท้าผ้าใบ']);
    expect(blocks[3]).toMatchObject({ type: 'image', altText: 'ภาพกิจกรรม' });
    expect(blocks[4]).toMatchObject({
      type: 'link',
      url: 'https://change-makers.ai.studio/events/ev_01',
    });

    const roundTrip = postBlocksToEditorState(blocks);
    expect(roundTrip.inlineImages).toHaveLength(1);
    expect(roundTrip.bodyText).toContain('[[รูปที่ 1]]');
    expect(roundTrip.bodyText).toContain('## กำหนดการกิจกรรมอาสา');
  });

  it('tokenizeInlineRichText parses bold, markdown links, and bare URLs while stripping XSS', () => {
    const tokens = tokenizeInlineRichText(
      'ร่วมงาน **อาสาชุมชน** ดูที่ [เว็บไซต์](https://change-makers.ai.studio/events) หรือ https://example.com <script>alert(1)</script>'
    );
    expect(tokens.some((t) => t.type === 'bold' && t.value === 'อาสาชุมชน')).toBe(true);
    expect(
      tokens.some(
        (t) =>
          t.type === 'link' &&
          t.label === 'เว็บไซต์' &&
          t.url === 'https://change-makers.ai.studio/events'
      )
    ).toBe(true);
    expect(
      tokens.some((t) => t.type === 'link' && t.url === 'https://example.com')
    ).toBe(true);
    expect(JSON.stringify(tokens)).not.toContain('<script>');
  });

  it('chatExportUtils formats chat message + thread replies within Firestore limits and builds transcripts safely', () => {
    const rootMsg: BoardMessage = {
      id: 'msg_1',
      orgId: 'org_alpha',
      boardId: 'b_general',
      parentId: null,
      authorUid: 'usr_01',
      authorName: 'Suntisuk <script>x()</script>',
      authorRole: 'admin',
      body: 'เตรียมลงพื้นที่เก็บขยะชุมชน\nต้องเตรียมถุงดำ 200 ใบและน้ำดื่ม',
      links: [{ type: 'event', refId: 'ev_01', title: 'กิจกรรมอาสา' }],
      replyCount: 1,
      createdAt: '2026-12-06T03:00:00.000Z',
    };
    const replyMsg: BoardMessage = {
      id: 'msg_2',
      orgId: 'org_alpha',
      boardId: 'b_general',
      parentId: 'msg_1',
      authorUid: 'usr_02',
      authorName: 'Lead Alpha',
      authorRole: 'lead',
      body: 'รับทราบ เดี๋ยวเบิกถุงดำเพิ่มให้ครับ',
      replyCount: 0,
      createdAt: '2026-12-06T03:15:00.000Z',
    };

    expect(deriveTaskTitleFromMessage(rootMsg.body)).toBe('เตรียมลงพื้นที่เก็บขยะชุมชน');
    expect(deriveTaskTitleFromMessage('ก'.repeat(300)).length).toBeLessThanOrEqual(
      MAX_TASK_TITLE_LEN
    );

    const formattedWithReplies = formatChatMessageForProjectTask({
      boardName: '#ทั่วไป',
      rootMessage: rootMsg,
      replies: [replyMsg],
      includeReplies: true,
    });
    expect(formattedWithReplies.title).toBe('เตรียมลงพื้นที่เก็บขยะชุมชน');
    expect(formattedWithReplies.description).toContain('ส่งมาจากกระดาน: #ทั่วไป');
    expect(formattedWithReplies.description).toContain('Suntisuk');
    expect(formattedWithReplies.description).not.toContain('<script>');
    expect(formattedWithReplies.description).toContain('การตอบกลับ (1)');
    expect(formattedWithReplies.description).toContain('รับทราบ เดี๋ยวเบิกถุงดำเพิ่มให้ครับ');

    const longFormatted = formatChatMessageForProjectTask({
      boardName: '#ทั่วไป',
      rootMessage: { ...rootMsg, body: 'ข'.repeat(2500) },
      replies: [],
      includeReplies: false,
    });
    expect(longFormatted.description.length).toBeLessThanOrEqual(MAX_TASK_DESC_LEN);

    const transcript = formatBoardTranscriptExport({
      orgName: 'Change makers Alpha',
      board: {
        id: 'b_general',
        orgId: 'org_alpha',
        name: '#ทั่วไป',
        normalizedName: 'ทั่วไป',
        isDefault: true,
        status: 'active',
        createdByUid: 'usr_01',
        createdAt: '2026-12-01T00:00:00Z',
      },
      messages: [rootMsg, replyMsg],
      exportedAtIso: '2026-12-06T04:00:00.000Z',
    });
    expect(transcript).toContain('# บันทึกการสนทนา: #ทั่วไป');
    expect(transcript).toContain('↳ **Lead Alpha**');
    expect(buildBoardExportFilename('2026-12-07T08:41:56.000Z')).toBe('chat-2026-12-07.md');

    expect(
      validateChatExportTarget({
        targetMode: 'new',
        existingProjectId: '',
        newProjectTitle: 'A',
        newProjectCategory: 'ทั่วไป',
        taskTitle: 'งานทดสอบ',
        taskDescription: 'รายละเอียด',
      }).valid
    ).toBe(false);

    expect(
      validateChatExportTarget({
        targetMode: 'existing',
        existingProjectId: 'proj_1',
        newProjectTitle: '',
        newProjectCategory: '',
        taskTitle: 'งานทดสอบ',
        taskDescription: 'รายละเอียด',
        startDate: '2026-12-10',
        endDate: '2026-12-05',
      }).valid
    ).toBe(false);
  });
});


describe('News full-text search & 30-minute board chat delete window', () => {
  const basePost: Post = {
    id: 'p_search',
    orgId: 'org_alpha',
    authorUid: 'usr_01',
    authorName: 'ผู้เขียน',
    publisherName: 'Org Alpha',
    title: 'บทความทดสอบการค้นหา',
    category: 'ข่าวสาร',
    body: [],
    tags: ['สิ่งแวดล้อม'],
    normalizedTags: ['สิ่งแวดล้อม'],
    flowStage: 'public',
    slug: 'search-post',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };

  it('buildPostSearchText covers title, tags and every text-bearing block type', () => {
    const post: Post = {
      ...basePost,
      body: [
        { id: 'b1', type: 'paragraph', text: 'คำค้นในย่อหน้า' },
        { id: 'b2', type: 'heading2', text: 'หัวข้อใหญ่' },
        { id: 'b3', type: 'heading3', text: 'หัวข้อย่อย' },
        { id: 'b4', type: 'bullet_list', items: ['รายการหนึ่ง', 'รายการสอง'] },
        { id: 'b5', type: 'numbered_list', items: ['ข้อแรก'] },
        { id: 'b6', type: 'link', linkLabel: 'ลิงก์น่าสนใจ', url: 'https://example.com/page' },
        {
          id: 'b7',
          type: 'image',
          imageUrl: 'https://example.com/img.jpg',
          altText: 'คำอธิบายภาพ',
        },
      ],
    };
    const haystack = buildPostSearchText(post);
    for (const needle of [
      'บทความทดสอบการค้นหา',
      'สิ่งแวดล้อม',
      'คำค้นในย่อหน้า',
      'หัวข้อใหญ่',
      'หัวข้อย่อย',
      'รายการสอง',
      'ข้อแรก',
      'ลิงก์น่าสนใจ',
      'example.com/page',
      'คำอธิบายภาพ',
    ]) {
      expect(haystack).toContain(needle.toLowerCase());
    }
  });

  it('own messages can be deleted only within 30 minutes; lead/admin can moderate others', () => {
    const now = Date.parse('2026-12-08T10:00:00Z');
    const fresh = { authorUid: 'u1', createdAt: '2026-12-08T09:45:00Z' };
    const old = { authorUid: 'u1', createdAt: '2026-12-08T09:00:00Z' };

    expect(now - Date.parse(fresh.createdAt)).toBeLessThanOrEqual(BOARD_MESSAGE_DELETE_WINDOW_MS);
    expect(canDeleteBoardMessage(fresh, 'u1', false, now)).toBe(true);
    // The window applies to everyone's own messages, including leads/admins.
    expect(canDeleteBoardMessage(old, 'u1', true, now)).toBe(false);
    // But lead/admin can still moderate someone else's old message.
    expect(canDeleteBoardMessage(old, 'u2', true, now)).toBe(true);
    expect(canDeleteBoardMessage(old, 'u2', false, now)).toBe(false);
    expect(canDeleteBoardMessage({ ...fresh, deletedAt: '2026-12-08T09:50:00Z' }, 'u1', false, now)).toBe(false);
  });

  it('own messages can be edited only within 30 minutes', () => {
    const now = Date.parse('2026-12-08T10:00:00Z');
    const fresh = { authorUid: 'u1', createdAt: '2026-12-08T09:45:00Z' };
    const old = { authorUid: 'u1', createdAt: '2026-12-08T09:00:00Z' };

    expect(now - Date.parse(fresh.createdAt)).toBeLessThanOrEqual(BOARD_MESSAGE_EDIT_WINDOW_MS);
    expect(canEditBoardMessage(fresh, 'u1', now)).toBe(true);
    expect(canEditBoardMessage(old, 'u1', now)).toBe(false);
    // Only the author can edit, even within the window.
    expect(canEditBoardMessage(fresh, 'u2', now)).toBe(false);
    expect(canEditBoardMessage(fresh, null, now)).toBe(false);
    expect(canEditBoardMessage({ ...fresh, deletedAt: '2026-12-08T09:50:00Z' }, 'u1', now)).toBe(false);
    expect(canEditBoardMessage(null, 'u1', now)).toBe(false);
  });

  it('pin: author or lead/admin can pin a root message, replies and deleted cannot, cap is 10', () => {
    const root = { authorUid: 'u1', parentId: null };
    expect(MAX_PINNED_MESSAGES_PER_BOARD).toBe(10);
    expect(canPinBoardMessage(root, 'u1', false)).toBe(true);
    expect(canPinBoardMessage(root, 'u2', false)).toBe(false);
    expect(canPinBoardMessage(root, 'u2', true)).toBe(true);
    expect(canPinBoardMessage({ ...root, parentId: 'm_parent' }, 'u1', true)).toBe(false);
    expect(canPinBoardMessage({ ...root, deletedAt: '2026-12-08T09:50:00Z' }, 'u1', true)).toBe(false);
    expect(canPinBoardMessage(root, null, true)).toBe(false);
    expect(canPinBoardMessage(null, 'u1', true)).toBe(false);
  });

  it('boardMessageWritePayload keeps parentId null because rules require the key', () => {
    const msg: BoardMessage = {
      id: 'm1',
      orgId: 'org_alpha',
      boardId: 'b1',
      parentId: null,
      authorUid: 'u1',
      authorName: 'สมาชิก',
      authorRole: 'member',
      body: 'ข้อความ',
      replyCount: 0,
      createdAt: '2026-12-08T00:00:00Z',
    };
    const payload = boardMessageWritePayload(msg);
    expect('parentId' in payload).toBe(true);
    expect(payload.parentId).toBeNull();
    expect('authorPhotoURL' in payload).toBe(false);
    expect(payload.createdAtMs).toBe(Date.parse(msg.createdAt));
  });
});

describe('Registration errors are shown in Thai', () => {
  it('translates a permission-denied error even when it is not a FirestoreError instance', () => {
    const err = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    expect(friendlyRegistrationError(err)).toContain('ไม่สามารถลงทะเบียนได้');
  });

  it('translates a plain object with a Firestore code', () => {
    expect(friendlyRegistrationError({ code: 'unavailable' })).toBe('เครือข่ายขัดข้อง ลองอีกครั้ง');
  });

  it('passes through an already-Thai error message', () => {
    expect(friendlyRegistrationError(new Error('ที่นั่งเต็มแล้ว'))).toBe('ที่นั่งเต็มแล้ว');
  });
});
