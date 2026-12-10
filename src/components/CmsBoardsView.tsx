import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  Copy,
  Download,
  Edit3,
  FileText,
  FolderInput,
  HardDrive,
  Hash,
  Link2,
  MessageSquare,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Send,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { DocumentReference } from 'firebase/firestore';
import type {
  Board,
  BoardMessage,
  BoardMessageLink,
  BoardRead,
  CivicEvent,
  OrgRoleType,
  Organization,
  Post,
  Project,
  ProjectTask,
} from '../types';
import { db, getFirebaseIdToken, stripUndefined } from '../lib/firebase';
import { formatDateDDMMYYYY, formatDateTimeDDMMYYYY, toBangkokDayKey } from '../lib/dateFormat';
import {
  DEFAULT_BOARD_NAME,
  MAX_ACTIVE_BOARDS_PER_ORG,
  MAX_BOARD_MESSAGE_CHARS,
  MAX_PINNED_MESSAGES_PER_BOARD,
  canCreateNewBoard,
  canPinBoardMessage,
  canDeleteBoardMessage,
  canEditBoardMessage,
  boardMessageWritePayload,
  computeBoardUnreadCount,
  getThreadPreview,
  sortBoardsForSidebar,
  validateBoardInput,
  validateBoardMessageBody,
  validateThreadTarget,
} from '../lib/boardUtils';
import {
  MAX_TASK_DESC_LEN,
  buildBoardExportFilename,
  formatBoardTranscriptExport,
  formatChatMessageForProjectTask,
  validateChatExportTarget,
} from '../lib/chatExportUtils';
import { sanitizePlainText } from '../lib/sanitize';
import { formatOrgRoleThai } from '../lib/roleLabels';
import { DriveAttachButton } from './DriveAttachButton';

interface CmsBoardsViewProps {
  activeOrg: Organization;
  orgRole: OrgRoleType;
  currentUid: string;
  currentDisplayName: string;
  currentPhotoURL?: string;
  orgPosts: Post[];
  orgEvents: CivicEvent[];
  orgTasks: ProjectTask[];
  orgProjects?: Project[];
  onNavigateLinkedPost: (slug: string) => void;
  onNavigateLinkedEvent: (eventId: string) => void;
  onNavigateToProjects?: () => void;
}

const MESSAGE_PAGE_SIZE = 50;

const normalizeBoardConfirmName = (value: string): string =>
  value
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/^#+/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

export const CmsBoardsView: React.FC<CmsBoardsViewProps> = ({
  activeOrg,
  orgRole,
  currentUid,
  currentDisplayName,
  currentPhotoURL,
  orgPosts,
  orgEvents,
  orgTasks,
  orgProjects = [],
  onNavigateLinkedPost,
  onNavigateLinkedEvent,
  onNavigateToProjects,
}) => {
  const isLeadOrAdmin = orgRole === 'lead' || orgRole === 'admin';
  const isOrgAdmin = orgRole === 'admin';
  const authorRoleTyped = (
    orgRole === 'member' || orgRole === 'editor' || orgRole === 'lead' || orgRole === 'admin'
      ? orgRole
      : 'member'
  ) as BoardMessage['authorRole'];

  // Firestore rules require every mandatory key to be present, including
  // parentId for root messages. A generic stripUndefined() drops null values,
  // so board writes use a helper that only removes undefined.
  const boardMessageWrite = (msg: BoardMessage) => boardMessageWritePayload(msg);

  const [boards, setBoards] = useState<Board[]>([]);
  const [boardReads, setBoardReads] = useState<Record<string, string>>({});
  const [recentMsgsByBoard, setRecentMsgsByBoard] = useState<Record<string, BoardMessage[]>>({});
  const [showArchived, setShowArchived] = useState(false);

  const [selectedBoardId, setSelectedBoardId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'chat' | 'thread'>('list');

  // Messages in selected board
  const [messages, setMessages] = useState<BoardMessage[]>([]);
  const [msgLimit, setMsgLimit] = useState(MESSAGE_PAGE_SIZE);
  const [activeThreadRootId, setActiveThreadRootId] = useState<string | null>(null);

  // Composer state
  const [draftText, setDraftText] = useState('');
  const [draftLinks, setDraftLinks] = useState<BoardMessageLink[]>([]);
  const [replyText, setReplyText] = useState('');
  const [showLinkPicker, setShowLinkPicker] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  // Pinned messages (root messages only, max 10 per board)
  const [pinnedMessages, setPinnedMessages] = useState<BoardMessage[]>([]);
  const [showPinned, setShowPinned] = useState(true);
  const [pinBusyId, setPinBusyId] = useState<string | null>(null);
  const [highlightedPinId, setHighlightedPinId] = useState<string | null>(null);

  // Message editing
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [deleteMsgTarget, setDeleteMsgTarget] = useState<BoardMessage | null>(null);

  // Re-render periodically so the 30-minute edit/delete actions disappear
  // from the UI as soon as their window expires, without a page refresh.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Board modals (Create / Edit / Archive / Permanent Delete)
  const [boardFormMode, setBoardFormMode] = useState<'create' | 'edit' | null>(null);
  const [editingBoard, setEditingBoard] = useState<Board | null>(null);
  const [boardNameInput, setBoardNameInput] = useState('');
  const [boardDescInput, setBoardDescInput] = useState('');
  const [boardFormError, setBoardFormError] = useState<string | null>(null);
  const [boardBusy, setBoardBusy] = useState(false);

  const [archiveConfirmBoard, setArchiveConfirmBoard] = useState<Board | null>(null);
  const [permDeleteBoard, setPermDeleteBoard] = useState<Board | null>(null);
  const [permDeleteConfirmName, setPermDeleteConfirmName] = useState('');

  // Export chat message -> Project / Task state
  const [exportTargetMsg, setExportTargetMsg] = useState<BoardMessage | null>(null);
  const [exportTargetMode, setExportTargetMode] = useState<'existing' | 'new'>('existing');
  const [exportProjectId, setExportProjectId] = useState('');
  const [exportNewProjectTitle, setExportNewProjectTitle] = useState('');
  const [exportNewProjectCategory, setExportNewProjectCategory] = useState('ทั่วไป');
  const [exportNewProjectDesc, setExportNewProjectDesc] = useState('');
  const [exportIncludeReplies, setExportIncludeReplies] = useState(true);
  const [exportTaskTitle, setExportTaskTitle] = useState('');
  const [exportTaskDesc, setExportTaskDesc] = useState('');
  const [exportTaskPriority, setExportTaskPriority] = useState<ProjectTask['priority']>('medium');
  const [exportTaskStart, setExportTaskStart] = useState('');
  const [exportTaskEnd, setExportTaskEnd] = useState('');
  const [exportModalError, setExportModalError] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportNotice, setExportNotice] = useState<{
    message: string;
    showProjectsLink?: boolean;
  } | null>(null);
  const [transcriptCopied, setTranscriptCopied] = useState(false);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  // Subscribe to org boards
  useEffect(() => {
    const q = query(collection(db, 'boards'), where('orgId', '==', activeOrg.id));
    return onSnapshot(q, (snap) => {
      const list = snap.docs.map((d) => d.data() as Board);
      setBoards(sortBoardsForSidebar(list));
    });
  }, [activeOrg.id]);

  // Subscribe to current user's board_reads
  useEffect(() => {
    const q = query(
      collection(db, 'board_reads'),
      where('uid', '==', currentUid),
      where('orgId', '==', activeOrg.id)
    );
    return onSnapshot(q, (snap) => {
      const map: Record<string, string> = {};
      snap.forEach((d) => {
        const data = d.data() as BoardRead;
        map[data.boardId] = data.lastReadAt;
      });
      setBoardReads(map);
    });
  }, [currentUid, activeOrg.id]);

  const activeBoards = useMemo(
    () => boards.filter((b) => b.status === 'active'),
    [boards]
  );
  const archivedBoards = useMemo(
    () => boards.filter((b) => b.status === 'archived'),
    [boards]
  );

  // Ensure default selection on desktop
  useEffect(() => {
    if (!selectedBoardId && activeBoards.length > 0) {
      const def = activeBoards.find((b) => b.isDefault) || activeBoards[0];
      setSelectedBoardId(def.id);
    } else if (selectedBoardId && !boards.some((b) => b.id === selectedBoardId)) {
      const def = activeBoards.find((b) => b.isDefault) || activeBoards[0];
      setSelectedBoardId(def?.id || null);
      setActiveThreadRootId(null);
    }
  }, [boards, activeBoards, selectedBoardId]);

  const selectedBoard = useMemo(
    () => boards.find((b) => b.id === selectedBoardId) || null,
    [boards, selectedBoardId]
  );

  const [threadRepliesRemote, setThreadRepliesRemote] = useState<BoardMessage[] | null>(null);
  const [threadRootRemote, setThreadRootRemote] = useState<BoardMessage | null>(null);

  // Subscribe to messages for selected board (real-time latest N, sorted oldest -> newest)
  useEffect(() => {
    if (!selectedBoardId) {
      setMessages([]);
      return;
    }
    const q = query(
      collection(db, 'boards', selectedBoardId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(msgLimit)
    );
    return onSnapshot(q, (snap) => {
      const list = snap.docs
        .map((d) => d.data() as BoardMessage)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      setMessages(list);
    });
  }, [selectedBoardId, msgLimit]);

  // Pinned messages for the selected board: a dedicated query so pins stay
  // visible even when the pinned message is older than the recent page.
  useEffect(() => {
    if (!selectedBoardId) {
      setPinnedMessages([]);
      return;
    }
    const q = query(
      collection(db, 'boards', selectedBoardId, 'messages'),
      where('pinnedAt', '!=', null),
      orderBy('pinnedAt', 'desc')
    );
    return onSnapshot(
      q,
      (snap) => {
        setPinnedMessages(
          snap.docs
            .map((d) => d.data() as BoardMessage)
            .filter((m) => !!m.pinnedAt && !m.deletedAt)
            .sort((a, b) => (b.pinnedAt || '').localeCompare(a.pinnedAt || ''))
            .slice(0, MAX_PINNED_MESSAGES_PER_BOARD)
        );
      },
      () => setPinnedMessages([])
    );
  }, [selectedBoardId]);

  // Dedicated subscription for active thread replies so older threads beyond 50 messages still load completely
  useEffect(() => {
    if (!selectedBoardId || !activeThreadRootId) {
      setThreadRepliesRemote(null);
      setThreadRootRemote(null);
      return;
    }

    let cancelled = false;
    void getDoc(doc(db, 'boards', selectedBoardId, 'messages', activeThreadRootId))
      .then((snap) => {
        if (!cancelled) {
          setThreadRootRemote(snap.exists() ? (snap.data() as BoardMessage) : null);
        }
      })
      .catch(() => {
        if (!cancelled) setThreadRootRemote(null);
      });

    const q = query(
      collection(db, 'boards', selectedBoardId, 'messages'),
      where('parentId', '==', activeThreadRootId),
      orderBy('createdAt', 'asc')
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as BoardMessage)
          .filter((m) => m.parentId === activeThreadRootId)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        setThreadRepliesRemote(list);
      },
      () => setThreadRepliesRemote(null)
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [selectedBoardId, activeThreadRootId]);

  // Mark board as read when opened or when new messages arrive while viewing
  useEffect(() => {
    if (!selectedBoardId || !selectedBoard) return;
    if (typeof window !== 'undefined' && window.innerWidth < 768 && mobileView === 'list') {
      return;
    }
    const readId = `${selectedBoardId}__${currentUid}`;
    const now = new Date().toISOString();
    const readDoc: BoardRead = {
      id: readId,
      orgId: activeOrg.id,
      boardId: selectedBoardId,
      uid: currentUid,
      lastReadAt: now,
    };
    void setDoc(doc(db, 'board_reads', readId), stripUndefined(readDoc as unknown as Record<string, unknown>)).catch(() => undefined);
  }, [selectedBoardId, selectedBoard, currentUid, activeOrg.id, mobileView, messages[messages.length - 1]?.id]);

  const activeBoardIdsKey = useMemo(
    () =>
      activeBoards
        .map((b) => b.id)
        .sort()
        .join('|'),
    [activeBoards]
  );

  // Listen to recent root messages across active boards for live unread badge calculation (FR-BOARD-14)
  useEffect(() => {
    if (activeBoards.length === 0) {
      setRecentMsgsByBoard({});
      return;
    }
    const unsubs: (() => void)[] = [];
    for (const b of activeBoards) {
      const q = query(
        collection(db, 'boards', b.id, 'messages'),
        orderBy('createdAt', 'desc'),
        limit(25)
      );
      const unsub = onSnapshot(
        q,
        (snap) => {
          const recent = snap.docs.map((d) => d.data() as BoardMessage);
          setRecentMsgsByBoard((prev) => ({ ...prev, [b.id]: recent }));
        },
        () => undefined
      );
      unsubs.push(unsub);
    }
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [activeBoardIdsKey]);

  const unreadCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const b of activeBoards) {
      if (b.id === selectedBoardId && mobileView !== 'list') {
        counts[b.id] = 0;
      } else {
        counts[b.id] = computeBoardUnreadCount(
          recentMsgsByBoard[b.id] || [],
          boardReads[b.id],
          currentUid
        );
      }
    }
    return counts;
  }, [activeBoards, recentMsgsByBoard, boardReads, currentUid, selectedBoardId, mobileView]);

  const rootMessages = useMemo(
    () =>
      messages.filter((m) => {
        if (m.parentId !== null) return false;
        // Root without replies disappears when soft-deleted (FR-BOARD-10)
        if (m.deletedAt && m.replyCount === 0) return false;
        return true;
      }),
    [messages]
  );

  const threadReplies = useMemo(() => {
    if (!activeThreadRootId) return [];
    const source = threadRepliesRemote !== null ? threadRepliesRemote : messages;
    return source.filter((m) => m.parentId === activeThreadRootId && !m.deletedAt);
  }, [messages, threadRepliesRemote, activeThreadRootId]);

  const activeThreadRoot = useMemo(
    () => messages.find((m) => m.id === activeThreadRootId) || threadRootRemote || null,
    [messages, threadRootRemote, activeThreadRootId]
  );

  const createCheck = canCreateNewBoard(activeBoards.length, orgRole);

  const handleOpenBoard = (board: Board) => {
    setSelectedBoardId(board.id);
    setActiveThreadRootId(null);
    setMsgLimit(MESSAGE_PAGE_SIZE);
    setComposerError(null);
    setMobileView('chat');
  };

  const handleSaveBoardForm = async () => {
    if (!isLeadOrAdmin) return;
    const isEdit = boardFormMode === 'edit' && editingBoard;
    const validation = validateBoardInput({
      name: isEdit && editingBoard.isDefault ? editingBoard.name : boardNameInput,
      description: boardDescInput,
      existingBoards: boards,
      excludeBoardId: isEdit ? editingBoard.id : undefined,
      isDefault: Boolean(isEdit && editingBoard.isDefault),
    });
    if (!validation.valid) {
      setBoardFormError(validation.error || 'ข้อมูลกระดานไม่ถูกต้อง');
      return;
    }

    setBoardBusy(true);
    setBoardFormError(null);
    try {
      const now = new Date().toISOString();
      if (isEdit) {
        const updated: Board = {
          ...editingBoard,
          name: editingBoard.isDefault ? DEFAULT_BOARD_NAME : validation.displayName!,
          normalizedName: editingBoard.isDefault ? 'ทั่วไป' : validation.normalizedName!,
          description: sanitizePlainText(boardDescInput).slice(0, 150) || undefined,
        };
        await setDoc(doc(db, 'boards', editingBoard.id), stripUndefined(updated as unknown as Record<string, unknown>));
      } else {
        // Atomic transaction enforcing <= 10 active boards (FR-BOARD-04, TC-BOARD-03)
        const newId = `board_${activeOrg.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await runTransaction(db, async (tx) => {
          const orgRef = doc(db, 'organizations', activeOrg.id);
          const orgSnap = await tx.get(orgRef);
          if (!orgSnap.exists()) throw new Error('ไม่พบข้อมูลองค์กร');
          const orgData = orgSnap.data() as Organization;
          const currentActive = orgData.activeBoardCount ?? activeBoards.length;
          if (currentActive >= MAX_ACTIVE_BOARDS_PER_ORG) {
            throw new Error(`ครบจำนวนกระดานสูงสุด (${MAX_ACTIVE_BOARDS_PER_ORG})`);
          }
          const newBoard: Board = {
            id: newId,
            orgId: activeOrg.id,
            name: validation.displayName!,
            normalizedName: validation.normalizedName!,
            description: sanitizePlainText(boardDescInput).slice(0, 150) || undefined,
            isDefault: false,
            status: 'active',
            createdByUid: currentUid,
            createdAt: now,
          };
          tx.update(orgRef, { activeBoardCount: currentActive + 1, updatedAt: now });
          tx.set(doc(db, 'boards', newId), stripUndefined(newBoard as unknown as Record<string, unknown>));
        });
        setSelectedBoardId(newId);
      }
      setBoardFormMode(null);
      setEditingBoard(null);
    } catch (err) {
      setBoardFormError(err instanceof Error ? err.message : 'ไม่สามารถบันทึกกระดานได้');
    } finally {
      setBoardBusy(false);
    }
  };

  const handleArchiveBoard = async (board: Board) => {
    if (!isLeadOrAdmin || board.isDefault) return;
    setBoardBusy(true);
    try {
      const now = new Date().toISOString();
      await runTransaction(db, async (tx) => {
        const orgRef = doc(db, 'organizations', activeOrg.id);
        const orgSnap = await tx.get(orgRef);
        const orgData = orgSnap.data() as Organization;
        const nextCount = Math.max(1, (orgData.activeBoardCount ?? activeBoards.length) - 1);
        tx.update(orgRef, { activeBoardCount: nextCount, updatedAt: now });
        tx.set(
          doc(db, 'boards', board.id),
          stripUndefined({ ...board, status: 'archived', archivedAt: now })
        );
      });
      setArchiveConfirmBoard(null);
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'เก็บถาวรกระดานไม่สำเร็จ');
    } finally {
      setBoardBusy(false);
    }
  };

  const handleRestoreBoard = async (board: Board) => {
    if (!isLeadOrAdmin) return;
    setBoardBusy(true);
    try {
      const now = new Date().toISOString();
      await runTransaction(db, async (tx) => {
        const orgRef = doc(db, 'organizations', activeOrg.id);
        const orgSnap = await tx.get(orgRef);
        const orgData = orgSnap.data() as Organization;
        const curr = orgData.activeBoardCount ?? activeBoards.length;
        if (curr >= MAX_ACTIVE_BOARDS_PER_ORG) {
          throw new Error(`ครบจำนวนกระดานสูงสุด (${MAX_ACTIVE_BOARDS_PER_ORG}) ไม่สามารถคืนค่าได้`);
        }
        const { archivedAt: _omit, ...rest } = board;
        tx.update(orgRef, { activeBoardCount: curr + 1, updatedAt: now });
        tx.set(doc(db, 'boards', board.id), stripUndefined({ ...rest, status: 'active' }));
      });
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'คืนค่ากระดานไม่สำเร็จ');
    } finally {
      setBoardBusy(false);
    }
  };

  const handlePermanentDeleteBoard = async () => {
    if (!isOrgAdmin || !permDeleteBoard || permDeleteBoard.isDefault) return;
    if (normalizeBoardConfirmName(permDeleteConfirmName) !== normalizeBoardConfirmName(permDeleteBoard.name)) return;
    setBoardBusy(true);
    try {
      const boardId = permDeleteBoard.id;
      // Purge subcollections first: deleting only the board document would
      // leave messages and read cursors orphaned forever.
      const messageDocs = (
        await getDocs(collection(db, 'boards', boardId, 'messages'))
      ).docs.map((d) => d.ref);
      // Read cursors are best-effort: purge every member's cursor via the
      // org-admin list rule, but never let that block deleting the board
      // itself (fall back to just the caller's own cursor).
      let readRefs: DocumentReference[] = [];
      try {
        readRefs = (
          await getDocs(
            query(
              collection(db, 'board_reads'),
              where('boardId', '==', boardId),
              where('orgId', '==', activeOrg.id)
            )
          )
        ).docs.map((d) => d.ref);
      } catch {
        readRefs = (
          await getDocs(
            query(
              collection(db, 'board_reads'),
              where('boardId', '==', boardId),
              where('uid', '==', currentUid)
            )
          )
        ).docs.map((d) => d.ref);
      }
      const readDocs = readRefs;
      const refs = [...messageDocs, ...readDocs];
      for (let i = 0; i < refs.length; i += 400) {
        const batch = writeBatch(db);
        refs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
        await batch.commit();
      }
      await deleteDoc(doc(db, 'boards', boardId));
      setPermDeleteBoard(null);
      setPermDeleteConfirmName('');
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'ลบกระดานถาวรไม่สำเร็จ');
    } finally {
      setBoardBusy(false);
    }
  };

  const checkMessageRateLimit = async (): Promise<boolean> => {
    const token = await getFirebaseIdToken();
    if (!token) return false;
    const res = await fetch('/api/rate-limit/board-message', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 429) {
      const data = (await res.json()) as { message?: string };
      setComposerError(data.message || 'ส่งข้อความเร็วเกินกำหนด (20 ข้อความ/นาที) กรุณารอสักครู่');
      return false;
    }
    return res.ok;
  };

  const handleSendMessage = async (parentId: string | null) => {
    if (!selectedBoard || selectedBoard.status !== 'active') return;
    const raw = parentId ? replyText : draftText;
    const check = validateBoardMessageBody(raw);
    if (!check.valid) {
      setComposerError(check.error || 'ข้อความไม่ถูกต้อง');
      return;
    }

    if (parentId) {
      const parentMsg = messages.find((m) => m.id === parentId);
      const threadCheck = validateThreadTarget(parentMsg);
      if (!threadCheck.valid) {
        setComposerError(threadCheck.error || 'ไม่สามารถตอบกลับข้อความนี้ได้');
        return;
      }
    }

    // Verify all attached links belong to activeOrg (FR-BOARD-12)
    const validLinks = draftLinks.filter((l) => {
      if (l.type === 'post') return orgPosts.some((p) => p.id === l.refId && p.orgId === activeOrg.id);
      if (l.type === 'event') return orgEvents.some((e) => e.id === l.refId && e.orgId === activeOrg.id);
      if (l.type === 'task') return orgTasks.some((t) => t.id === l.refId && t.orgId === activeOrg.id);
      if (l.type === 'file') return typeof l.url === 'string' && l.url.startsWith('https://drive.google.com/');
      return false;
    });

    setSending(true);
    setComposerError(null);
    try {
      const allowedRate = await checkMessageRateLimit();
      if (!allowedRate) {
        setSending(false);
        return;
      }

      const now = new Date().toISOString();
      const msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const msgPayload: BoardMessage = {
        id: msgId,
        orgId: activeOrg.id,
        boardId: selectedBoard.id,
        parentId,
        authorUid: currentUid,
        authorName: currentDisplayName,
        authorPhotoURL: currentPhotoURL,
        authorRole: authorRoleTyped,
        body: check.body,
        ...(parentId === null && validLinks.length > 0 ? { links: validLinks } : {}),
        replyCount: 0,
        createdAt: now,
      };

      if (parentId) {
        await runTransaction(db, async (tx) => {
          const parentRef = doc(db, 'boards', selectedBoard.id, 'messages', parentId);
          const parentSnap = await tx.get(parentRef);
          if (!parentSnap.exists()) throw new Error('ไม่พบข้อความหลัก');
          const parentData = parentSnap.data() as BoardMessage;
          if (parentData.parentId !== null) {
            throw new Error('ตอบกลับได้เพียงชั้นเดียวเท่านั้น');
          }
          tx.set(
            doc(db, 'boards', selectedBoard.id, 'messages', msgId),
            boardMessageWrite(msgPayload)
          );
          tx.update(parentRef, {
            replyCount: (parentData.replyCount || 0) + 1,
            lastReplyAt: now,
          });
        });
        setReplyText('');
      } else {
        await setDoc(
          doc(db, 'boards', selectedBoard.id, 'messages', msgId),
          boardMessageWrite(msgPayload)
        );
        setDraftText('');
        setDraftLinks([]);
      }
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'ส่งข้อความไม่สำเร็จ');
    } finally {
      setSending(false);
    }
  };

  const handleTogglePin = async (msg: BoardMessage) => {
    if (!selectedBoard || selectedBoard.status !== 'active') return;
    if (!canPinBoardMessage(msg, currentUid, isLeadOrAdmin)) return;
    setPinBusyId(msg.id);
    setComposerError(null);
    try {
      const msgRef = doc(db, 'boards', selectedBoard.id, 'messages', msg.id);
      if (msg.pinnedAt) {
        await updateDoc(msgRef, { pinnedAt: null, pinnedByUid: null });
      } else {
        // Count current pins from the server (not the loaded page) so the
        // 10-pin cap holds even when older pinned messages are off-screen.
        const pinnedSnap = await getDocs(
          query(
            collection(db, 'boards', selectedBoard.id, 'messages'),
            where('pinnedAt', '!=', null)
          )
        );
        const activePinned = pinnedSnap.docs
          .map((d) => d.data() as BoardMessage)
          .filter((m) => !!m.pinnedAt && !m.deletedAt);
        if (!activePinned.some((m) => m.id === msg.id) && activePinned.length >= MAX_PINNED_MESSAGES_PER_BOARD) {
          setComposerError(
            `ปักหมุดครบ ${MAX_PINNED_MESSAGES_PER_BOARD} ข้อความแล้วในกระดานนี้ กรุณากด “ถอดหมุด” ข้อความอื่นก่อน`
          );
          return;
        }
        await updateDoc(msgRef, { pinnedAt: new Date().toISOString(), pinnedByUid: currentUid });
      }
    } catch (err) {
      setComposerError(
        err instanceof Error
          ? err.message
          : msg.pinnedAt
            ? 'ถอดหมุดข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
            : 'ปักหมุดข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setPinBusyId(null);
    }
  };

  const handleJumpToPinned = (msgId: string) => {
    setMobileView('chat');
    const scrollToMsg = () => {
      const el = document.getElementById(`board-msg-${msgId}`);
      if (!el) return false;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedPinId(msgId);
      window.setTimeout(
        () => setHighlightedPinId((prev) => (prev === msgId ? null : prev)),
        2400
      );
      return true;
    };
    if (!scrollToMsg()) {
      // Pinned message is older than the loaded page: load more, then retry.
      setMsgLimit((n) => n + MESSAGE_PAGE_SIZE);
      window.setTimeout(scrollToMsg, 450);
    }
  };

  const handleSaveEditedMessage = async (msg: BoardMessage) => {
    if (!selectedBoard || selectedBoard.status !== 'active') return;
    if (!canEditBoardMessage(msg, currentUid)) {
      setComposerError('แก้ไขได้เฉพาะข้อความของตนเองภายใน 30 นาทีหลังส่ง');
      setEditingMsgId(null);
      setEditingMsgText('');
      return;
    }
    const check = validateBoardMessageBody(editingMsgText);
    if (!check.valid) {
      setComposerError(check.error || 'ข้อความไม่ถูกต้อง');
      return;
    }
    try {
      const now = new Date().toISOString();
      await setDoc(
        doc(db, 'boards', selectedBoard.id, 'messages', msg.id),
        boardMessageWrite({ ...msg, body: check.body, editedAt: now })
      );
      setEditingMsgId(null);
      setEditingMsgText('');
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'แก้ไขข้อความไม่สำเร็จ');
    }
  };

  const handleDeleteMessage = async (msg: BoardMessage) => {
    if (!selectedBoard) return;
    // Archived boards are read-only: no edits, deletes or sends.
    if (selectedBoard.status !== 'active') return;
    if (!canDeleteBoardMessage(msg, currentUid, isLeadOrAdmin)) return;
    const now = new Date().toISOString();

    try {
      if (msg.parentId) {
        // Reply in thread: delete & decrement root replyCount (FR-BOARD-13)
        await runTransaction(db, async (tx) => {
          const parentRef = doc(db, 'boards', selectedBoard.id, 'messages', msg.parentId!);
          const parentSnap = await tx.get(parentRef);
          tx.delete(doc(db, 'boards', selectedBoard.id, 'messages', msg.id));
          if (parentSnap.exists()) {
            const pData = parentSnap.data() as BoardMessage;
            tx.update(parentRef, { replyCount: Math.max(0, (pData.replyCount || 1) - 1) });
          }
        });
        return;
      }

      if (msg.replyCount > 0) {
        // Root with replies: soft delete keeping thread intact (FR-BOARD-10)
        await setDoc(
          doc(db, 'boards', selectedBoard.id, 'messages', msg.id),
          boardMessageWrite({
            ...msg,
            body: 'ข้อความนี้ถูกลบ',
            links: undefined,
            deletedAt: now,
          })
        );
      } else {
        await deleteDoc(doc(db, 'boards', selectedBoard.id, 'messages', msg.id));
      }
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'ลบข้อความไม่สำเร็จ');
    }
  };

  const activeOrgProjects = useMemo(
    () => orgProjects.filter((p) => p.orgId === activeOrg.id),
    [orgProjects, activeOrg.id]
  );

  const getActiveRepliesForMessage = (msg: BoardMessage): BoardMessage[] => {
    if (msg.parentId !== null) return [];
    return messages.filter((m) => m.parentId === msg.id && !m.deletedAt);
  };

  const openExportToProjectModal = (msg: BoardMessage) => {
    if (msg.deletedAt) return;
    const replies = getActiveRepliesForMessage(msg);
    const includeReplies = replies.length > 0;
    const formatted = formatChatMessageForProjectTask({
      boardName: selectedBoard?.name || 'กระดานพูดคุย',
      rootMessage: msg,
      replies,
      includeReplies,
    });
    const cleanBoardCategory =
      sanitizePlainText((selectedBoard?.name || '').replace(/^#/, '')) || 'ทั่วไป';

    setExportTargetMsg(msg);
    setExportTargetMode(activeOrgProjects.length > 0 ? 'existing' : 'new');
    setExportProjectId(activeOrgProjects[0]?.id || '');
    setExportNewProjectTitle('');
    setExportNewProjectCategory(cleanBoardCategory.slice(0, 60));
    setExportNewProjectDesc('');
    setExportIncludeReplies(includeReplies);
    setExportTaskTitle(formatted.title);
    setExportTaskDesc(formatted.description);
    setExportTaskPriority('medium');
    setExportTaskStart('');
    setExportTaskEnd('');
    setExportModalError(null);
  };

  const handleToggleIncludeReplies = (checked: boolean) => {
    setExportIncludeReplies(checked);
    if (!exportTargetMsg) return;
    const replies = getActiveRepliesForMessage(exportTargetMsg);
    const formatted = formatChatMessageForProjectTask({
      boardName: selectedBoard?.name || 'กระดานพูดคุย',
      rootMessage: exportTargetMsg,
      replies,
      includeReplies: checked,
    });
    setExportTaskDesc(formatted.description);
  };

  const handleConfirmExportToProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exportTargetMsg) return;

    const check = validateChatExportTarget({
      targetMode: exportTargetMode,
      existingProjectId: exportProjectId,
      newProjectTitle: exportNewProjectTitle,
      newProjectCategory: exportNewProjectCategory,
      newProjectDescription: exportNewProjectDesc,
      taskTitle: exportTaskTitle,
      taskDescription: exportTaskDesc,
      startDate: exportTaskStart,
      endDate: exportTaskEnd,
    });

    if (!check.valid) {
      setExportModalError(check.error || 'ข้อมูลไม่ถูกต้อง');
      return;
    }

    setExportBusy(true);
    setExportModalError(null);

    try {
      const now = new Date().toISOString();
      let targetProjectId = exportProjectId;
      let targetProjectTitle =
        activeOrgProjects.find((p) => p.id === exportProjectId)?.title || 'โครงการ';

      if (exportTargetMode === 'new') {
        targetProjectId = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        targetProjectTitle = check.cleanProjectTitle;
        const projPayload: Project = {
          id: targetProjectId,
          orgId: activeOrg.id,
          title: check.cleanProjectTitle,
          description: check.cleanProjectDescription || undefined,
          category: check.cleanProjectCategory,
          status: 'active',
          ownerId: currentUid,
          createdAt: now,
          updatedAt: now,
        };
        await setDoc(
          doc(db, 'projects', targetProjectId),
          stripUndefined(projPayload as unknown as Record<string, unknown>)
        );
      }

      const taskId = `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const taskPayload: ProjectTask = {
        id: taskId,
        projectId: targetProjectId,
        orgId: activeOrg.id,
        title: check.cleanTaskTitle,
        description: check.cleanTaskDescription || undefined,
        status: 'todo',
        priority: exportTaskPriority,
        startDate: exportTaskStart || undefined,
        endDate: exportTaskEnd || undefined,
        createdBy: currentUid,
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(
        doc(db, 'projects', targetProjectId, 'tasks', taskId),
        stripUndefined(taskPayload as unknown as Record<string, unknown>)
      );

      setExportTargetMsg(null);
      setExportNotice({
        message: `ส่งข้อความเข้าโครงการ "${targetProjectTitle}" เป็นงาน "${check.cleanTaskTitle}" เรียบร้อยแล้ว`,
        showProjectsLink: true,
      });
    } catch (err) {
      setExportModalError(
        err instanceof Error ? err.message : 'ไม่สามารถส่งข้อความเข้าโครงการได้'
      );
    } finally {
      setExportBusy(false);
    }
  };

  const handleCopyBoardTranscript = async () => {
    if (!selectedBoard) return;
    const content = formatBoardTranscriptExport({
      orgName: activeOrg.name,
      board: selectedBoard,
      messages,
    });
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(content);
    }
    setTranscriptCopied(true);
    setExportNotice({
      message: `คัดลอกบันทึกการสนทนาจาก ${selectedBoard.name} แล้ว`,
      showProjectsLink: false,
    });
    window.setTimeout(() => setTranscriptCopied(false), 2000);
  };

  const handleDownloadBoardTranscript = () => {
    if (!selectedBoard) return;
    const nowIso = new Date().toISOString();
    const content = formatBoardTranscriptExport({
      orgName: activeOrg.name,
      board: selectedBoard,
      messages,
      exportedAtIso: nowIso,
    });
    const filename = buildBoardExportFilename(nowIso);
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setExportNotice({
      message: `ดาวน์โหลดไฟล์ ${filename} จาก ${selectedBoard.name} เรียบร้อยแล้ว`,
      showProjectsLink: false,
    });
  };

  const renderLinks = (links?: BoardMessageLink[]) => {
    if (!links || links.length === 0) return null;
    return (
      <div className="mt-2 flex flex-wrap gap-2">
        {links.map((lk, idx) => {
          const postObj = lk.type === 'post' ? orgPosts.find((p) => p.id === lk.refId) : undefined;
          const evObj = lk.type === 'event' ? orgEvents.find((e) => e.id === lk.refId) : undefined;
          const taskObj = lk.type === 'task' ? orgTasks.find((t) => t.id === lk.refId) : undefined;
          const displayTitle = postObj?.title || evObj?.title || taskObj?.title || lk.title || lk.refId;
          const Icon = lk.type === 'post' ? FileText : lk.type === 'event' ? Calendar : lk.type === 'file' ? HardDrive : CheckSquare;

          if (lk.type === 'file' && lk.url) {
            return (
              <a
                key={`${lk.refId}_${idx}`}
                href={lk.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] max-w-xs items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs hover:border-blue-500 dark:border-slate-700 dark:bg-slate-800/70"
              >
                <Icon className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                  {displayTitle}
                </span>
              </a>
            );
          }

          return (
            <button
              key={`${lk.refId}_${idx}`}
              type="button"
              onClick={() => {
                if (lk.type === 'post' && postObj) onNavigateLinkedPost(postObj.id);
                if (lk.type === 'event') onNavigateLinkedEvent(lk.refId);
              }}
              className="inline-flex min-h-[44px] max-w-xs items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs hover:border-blue-500 dark:border-slate-700 dark:bg-slate-800/70"
            >
              <Icon className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
              <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                {displayTitle}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  const listToDisplay = showArchived ? archivedBoards : activeBoards;

  return (
    <div className="flex min-h-[600px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white md:grid md:grid-cols-12 dark:border-slate-800 dark:bg-slate-900">
      {/* Column 1: Board List (FR-BOARD-17 view 1 / FR-BOARD-18 left col) */}
      <aside
        className={`flex flex-col border-slate-200 md:col-span-3 md:border-r dark:border-slate-800 ${
          mobileView === 'list' ? 'flex' : 'hidden md:flex'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-200 p-3 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              กระดานพูดคุย ({activeBoards.length}/{MAX_ACTIVE_BOARDS_PER_ORG})
            </h2>
          </div>
          {isLeadOrAdmin && (
            <button
              type="button"
              disabled={!createCheck.allowed}
              onClick={() => {
                setBoardFormMode('create');
                setEditingBoard(null);
                setBoardNameInput('');
                setBoardDescInput('');
                setBoardFormError(null);
              }}
              title={createCheck.reason || 'สร้างกระดานใหม่'}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 dark:disabled:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" />
              สร้างกระดาน
            </button>
          )}
        </div>

        {!createCheck.allowed && isLeadOrAdmin && (
          <p className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
            {createCheck.reason}
          </p>
        )}

        <div className="flex border-b border-slate-200 text-xs font-semibold dark:border-slate-800">
          <button
            type="button"
            onClick={() => setShowArchived(false)}
            className={`min-h-[44px] flex-1 ${
              !showArchived
                ? 'border-b-2 border-blue-600 text-blue-600'
                : 'text-slate-500'
            }`}
          >
            ใช้งาน ({activeBoards.length})
          </button>
          <button
            type="button"
            onClick={() => setShowArchived(true)}
            className={`min-h-[44px] flex-1 ${
              showArchived
                ? 'border-b-2 border-blue-600 text-blue-600'
                : 'text-slate-500'
            }`}
          >
            เก็บถาวร ({archivedBoards.length})
          </button>
        </div>

        <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
          {listToDisplay.map((board) => {
            const isSelected = board.id === selectedBoardId;
            const unread = unreadCounts[board.id] || 0;
            return (
              <li key={board.id} className="group flex items-center justify-between gap-1 px-2 py-1">
                <button
                  type="button"
                  onClick={() => handleOpenBoard(board)}
                  className={`flex min-h-[44px] min-w-0 flex-1 items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm transition ${
                    isSelected
                      ? 'bg-blue-50 font-semibold text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                      : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Hash className="h-4 w-4 shrink-0 text-slate-400" />
                    <span className="truncate">{board.name.replace(/^#/, '')}</span>
                  </span>
                  {unread > 0 && (
                    <span className="ml-2 shrink-0 rounded-full bg-blue-600 px-2 py-0.5 text-xs font-bold text-white tabular-nums">
                      {unread}
                    </span>
                  )}
                </button>

                {isLeadOrAdmin && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    {board.status === 'active' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setBoardFormMode('edit');
                            setEditingBoard(board);
                            setBoardNameInput(board.name);
                            setBoardDescInput(board.description || '');
                            setBoardFormError(null);
                          }}
                          className="min-h-[44px] min-w-[44px] rounded p-1.5 text-slate-400 hover:text-slate-700"
                          title="แก้ไขกระดาน"
                        >
                          <Settings className="h-3.5 w-3.5" />
                        </button>
                        {!board.isDefault && (
                          <button
                            type="button"
                            onClick={() => setArchiveConfirmBoard(board)}
                            className="min-h-[44px] min-w-[44px] rounded p-1.5 text-slate-400 hover:text-amber-600"
                            title="เก็บถาวร"
                          >
                            <Archive className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleRestoreBoard(board)}
                          className="min-h-[44px] min-w-[44px] rounded p-1.5 text-emerald-600 hover:bg-emerald-50"
                          title="คืนค่ากระดาน"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        {isOrgAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setPermDeleteBoard(board);
                              setPermDeleteConfirmName('');
                              setComposerError(null);
                            }}
                            className="min-h-[44px] min-w-[44px] rounded p-1.5 text-rose-600 hover:bg-rose-50"
                            title="ลบถาวร"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </aside>

      {/* Column 2: Chat Stream (FR-BOARD-17 view 2 / FR-BOARD-18 center col) */}
      <section
        className={`flex flex-col ${
          activeThreadRoot ? 'md:col-span-5 md:border-r md:border-slate-200 dark:md:border-slate-800' : 'md:col-span-9'
        } ${mobileView === 'chat' ? 'flex' : 'hidden md:flex'}`}
      >
        {selectedBoard ? (
          <>
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMobileView('list')}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 md:hidden dark:border-slate-700"
                  aria-label="กลับรายการกระดาน"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div className="min-w-0">
                  <h3 className="truncate text-base font-bold text-slate-900 dark:text-slate-100">
                    {selectedBoard.name}
                    {selectedBoard.status === 'archived' && (
                      <span className="ml-2 text-xs font-normal text-amber-600">(เก็บถาวร — อ่านอย่างเดียว)</span>
                    )}
                  </h3>
                  {selectedBoard.description && (
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {selectedBoard.description}
                    </p>
                  )}
                </div>
              </div>

              {rootMessages.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyBoardTranscript()}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    title="คัดลอกบทสนทนาทั้งหมดในกระดานนี้"
                  >
                    {transcriptCopied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{transcriptCopied ? 'คัดลอกแล้ว' : 'คัดลอกแชท'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadBoardTranscript}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    title="ส่งออกบทสนทนาเป็นไฟล์ข้อความ"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>ส่งออกข้อความ</span>
                  </button>
                </div>
              )}
            </header>

            {exportNotice && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
                <span>{exportNotice.message}</span>
                <div className="flex items-center gap-2">
                  {exportNotice.showProjectsLink && onNavigateToProjects && (
                    <button
                      type="button"
                      onClick={() => {
                        setExportNotice(null);
                        onNavigateToProjects();
                      }}
                      className="rounded border border-emerald-300 bg-white px-2.5 py-1 font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300"
                    >
                      เปิดดูในหน้าโครงการ
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setExportNotice(null)}
                    aria-label="ปิดการแจ้งเตือน"
                    className="text-emerald-700 hover:text-emerald-900 dark:text-emerald-300"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {pinnedMessages.length > 0 && (
              <div className="border-b border-amber-200 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/20">
                <button
                  type="button"
                  onClick={() => setShowPinned((v) => !v)}
                  aria-expanded={showPinned}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 px-4 py-2 text-left"
                >
                  <span className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                    <Pin className="h-4 w-4 shrink-0" />
                    ข้อความปักหมุด ({pinnedMessages.length}/{MAX_PINNED_MESSAGES_PER_BOARD})
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-amber-700 transition-transform dark:text-amber-300 ${showPinned ? 'rotate-180' : ''}`}
                  />
                </button>
                {showPinned && (
                  <div className="max-h-60 space-y-1.5 overflow-y-auto px-4 pb-3">
                    {pinnedMessages.map((pm) => {
                      const preview = sanitizePlainText(pm.body);
                      return (
                        <div
                          key={pm.id}
                          className="flex items-center gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2 dark:border-amber-900/60 dark:bg-slate-900"
                        >
                          <button
                            type="button"
                            onClick={() => handleJumpToPinned(pm.id)}
                            className="min-h-[44px] min-w-0 flex-1 text-left"
                            aria-label={`ดูข้อความปักหมุด: ${preview.slice(0, 60)}`}
                          >
                            <span className="block truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                              {preview.length > 120 ? `${preview.slice(0, 120)}…` : preview}
                            </span>
                            <span className="block text-xs text-slate-500">
                              {sanitizePlainText(pm.authorName)} · ปักหมุด {formatDateTimeDDMMYYYY(pm.pinnedAt || pm.createdAt)}
                            </span>
                          </button>
                          {selectedBoard.status === 'active' &&
                            canPinBoardMessage(pm, currentUid, isLeadOrAdmin) && (
                              <button
                                type="button"
                                disabled={pinBusyId === pm.id}
                                onClick={() => void handleTogglePin(pm)}
                                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-sm font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                              >
                                <PinOff className="h-3.5 w-3.5" />
                                {pinBusyId === pm.id ? 'กำลังดำเนินการ...' : 'ถอดหมุด'}
                              </button>
                            )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div ref={chatScrollRef} className="flex-1 space-y-4 overflow-y-auto p-4">
              {messages.length >= msgLimit && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setMsgLimit((n) => n + MESSAGE_PAGE_SIZE)}
                    className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                  >
                    โหลดข้อความเก่ากว่า
                  </button>
                </div>
              )}

              {rootMessages.length === 0 ? (
                <p className="py-12 text-center text-sm text-slate-500">
                  ยังไม่มีข้อความในกระดานนี้ เริ่มต้นส่งข้อความแรกได้เลย
                </p>
              ) : (
                rootMessages.map((msg, idx) => {
                  const prevDay = idx > 0 ? toBangkokDayKey(rootMessages[idx - 1].createdAt) : '';
                  const currDay = toBangkokDayKey(msg.createdAt);
                  const showDayDivider = currDay && currDay !== prevDay;
                  const canEditSelf =
                    selectedBoard.status === 'active' &&
                    canEditBoardMessage(msg, currentUid, nowTick);
                  const canDel =
                    selectedBoard.status === 'active' &&
                    canDeleteBoardMessage(msg, currentUid, isLeadOrAdmin, nowTick);
                  const loadedReplies = messages.filter(
                    (m) => m.parentId === msg.id && !m.deletedAt
                  );
                  const threadPreview = getThreadPreview(msg.replyCount, loadedReplies);

                  return (
                    <React.Fragment key={msg.id}>
                      {showDayDivider && (
                        <div className="my-2 flex items-center gap-3 text-xs text-slate-400">
                          <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                          <span className="tabular-nums">{formatDateDDMMYYYY(msg.createdAt)}</span>
                          <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                        </div>
                      )}

                      <div
                        id={`board-msg-${msg.id}`}
                        className={`flex items-start gap-3 rounded-xl px-1 py-0.5 transition-colors ${
                          highlightedPinId === msg.id
                            ? 'bg-amber-100/80 ring-2 ring-amber-400 dark:bg-amber-950/40'
                            : ''
                        }`}
                      >
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-xs font-bold text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                          {msg.authorName.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                              {sanitizePlainText(msg.authorName)}
                            </span>
                            <span className="text-xs text-slate-500">{formatOrgRoleThai(msg.authorRole)}</span>
                            <span className="text-xs text-slate-400 tabular-nums">
                              {formatDateTimeDDMMYYYY(msg.createdAt)}
                            </span>
                            {msg.editedAt && !msg.deletedAt && (
                              <span className="text-xs text-slate-400">(แก้ไขแล้ว)</span>
                            )}
                            {!!msg.pinnedAt && !msg.deletedAt && (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400">
                                <Pin className="h-3 w-3" /> ปักหมุดแล้ว
                              </span>
                            )}
                          </div>

                          {editingMsgId === msg.id ? (
                            <div className="mt-1.5 space-y-2">
                              <textarea
                                rows={2}
                                value={editingMsgText}
                                onChange={(e) => setEditingMsgText(e.target.value)}
                                className="w-full rounded-lg border border-slate-300 p-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                              />
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveEditedMessage(msg)}
                                  className="min-h-[44px] rounded bg-blue-600 px-3 text-xs font-semibold text-white"
                                >
                                  บันทึก
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingMsgId(null)}
                                  className="min-h-[44px] rounded border border-slate-300 px-3 text-xs"
                                >
                                  ยกเลิก
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p
                              className={`mt-1 whitespace-pre-wrap break-words text-sm ${
                                msg.deletedAt
                                  ? 'italic text-slate-400'
                                  : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {msg.deletedAt ? 'ข้อความนี้ถูกลบ' : sanitizePlainText(msg.body)}
                            </p>
                          )}

                          {!msg.deletedAt && renderLinks(msg.links)}

                          {threadPreview.mode === 'inline' && (
                            <div className="mt-2 space-y-1.5 border-l-2 border-blue-200 pl-2.5 dark:border-blue-900/60">
                              {threadPreview.replies.map((rep) => (
                                <button
                                  key={rep.id}
                                  type="button"
                                  onClick={() => {
                                    setActiveThreadRootId(msg.id);
                                    setMobileView('thread');
                                  }}
                                  className="block w-full rounded-lg bg-slate-50 px-2.5 py-1.5 text-left hover:bg-slate-100 dark:bg-slate-900/70 dark:hover:bg-slate-800"
                                >
                                  <span className="flex flex-wrap items-baseline gap-1.5 text-xs">
                                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                                      {sanitizePlainText(rep.authorName)}
                                    </span>
                                    <span className="text-slate-400">
                                      {formatDateTimeDDMMYYYY(rep.createdAt)}
                                    </span>
                                  </span>
                                  <span className="mt-0.5 block whitespace-pre-wrap break-words text-xs text-slate-700 dark:text-slate-300">
                                    {sanitizePlainText(rep.body)}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}

                          {threadPreview.mode === 'collapsed' && (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveThreadRootId(msg.id);
                                setMobileView('thread');
                              }}
                              className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-50 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300"
                            >
                              <MessageSquare className="h-3.5 w-3.5" />
                              {threadPreview.count} การตอบกลับ
                            </button>
                          )}

                          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveThreadRootId(msg.id);
                                setMobileView('thread');
                              }}
                              className="inline-flex min-h-[44px] items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
                            >
                              <MessageSquare className="h-3.5 w-3.5" />
                              ตอบกลับ
                              {msg.lastReplyAt && msg.replyCount > 0 && (
                                <span className="text-slate-400">
                                  · ล่าสุด {formatDateTimeDDMMYYYY(msg.lastReplyAt)}
                                </span>
                              )}
                            </button>

                            {selectedBoard.status === 'active' &&
                              canPinBoardMessage(msg, currentUid, isLeadOrAdmin) && (
                                <button
                                  type="button"
                                  disabled={pinBusyId === msg.id}
                                  onClick={() => void handleTogglePin(msg)}
                                  aria-label={
                                    msg.pinnedAt
                                      ? `ถอดหมุดข้อความของ ${sanitizePlainText(msg.authorName)}`
                                      : `ปักหมุดข้อความของ ${sanitizePlainText(msg.authorName)}`
                                  }
                                  className={`inline-flex min-h-[44px] items-center gap-1 font-medium hover:underline disabled:opacity-50 ${
                                    msg.pinnedAt
                                      ? 'text-amber-700 dark:text-amber-300'
                                      : 'text-slate-500 hover:text-slate-800'
                                  }`}
                                >
                                  {msg.pinnedAt ? (
                                    <PinOff className="h-3.5 w-3.5" />
                                  ) : (
                                    <Pin className="h-3.5 w-3.5" />
                                  )}
                                  {pinBusyId === msg.id
                                    ? 'กำลังดำเนินการ...'
                                    : msg.pinnedAt
                                      ? 'ถอดหมุด'
                                      : 'ปักหมุด'}
                                </button>
                              )}

                            {canEditSelf && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsgId(msg.id);
                                  setEditingMsgText(msg.body);
                                }}
                                className="inline-flex min-h-[44px] items-center gap-1 text-slate-500 hover:text-slate-800"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                แก้ไข
                              </button>
                            )}

                            {canDel && (
                              <button
                                type="button"
                                onClick={() => setDeleteMsgTarget(msg)}
                                className="inline-flex min-h-[44px] items-center gap-1 px-1 text-rose-600 hover:underline"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                ลบ
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}
            </div>

            {composerError && (
              <div className="border-t border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
                {composerError}
              </div>
            )}

            {selectedBoard.status === 'active' && (
              <div className="border-t border-slate-200 p-3 dark:border-slate-800">
                {draftLinks.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {draftLinks.map((lk, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs text-blue-800"
                      >
                        {lk.title || lk.refId}
                        <button
                          type="button"
                          onClick={() => setDraftLinks((prev) => prev.filter((_, idx) => idx !== i))}
                          aria-label={`เอาลิงก์ ${lk.title || lk.refId} ออก`}
                          className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded hover:bg-blue-100 dark:hover:bg-blue-950/50"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowLinkPicker((v) => !v)}
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                    title="แนบลิงก์ภายในองค์กร (โพสต์ / อีเวนต์ / งาน)"
                  >
                    <Link2 className="h-4 w-4" />
                  </button>
                  <DriveAttachButton
                    uid={currentUid}
                    isOrgMember={orgRole !== 'web_member'}
                    orgId={activeOrg.id}
                    kind="any"
                    compact
                    label="แนบไฟล์จาก Google Drive"
                    disabled={sending}
                    onSelectAttachment={(att) => {
                      if (draftLinks.length >= 5) {
                        setComposerError('แนบลิงก์ในข้อความได้สูงสุด 5 รายการ');
                        return;
                      }
                      setComposerError(null);
                      setDraftLinks((prev) => [
                        ...prev,
                        { type: 'file', refId: att.fileId, title: att.name, url: att.url, mimeType: att.mimeType },
                      ]);
                    }}
                  />
                  <textarea
                    rows={1}
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    onKeyDown={(e) => {
                      if (
                        e.key === 'Enter' &&
                        !e.shiftKey &&
                        typeof window !== 'undefined' &&
                        window.innerWidth >= 768
                      ) {
                        e.preventDefault();
                        void handleSendMessage(null);
                      }
                    }}
                    placeholder={`ส่งข้อความถึง ${selectedBoard.name} (สูงสุด ${MAX_BOARD_MESSAGE_CHARS} ตัวอักษร)...`}
                    className="min-h-[44px] flex-1 resize-none rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSendMessage(null)}
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg bg-blue-600 px-3 text-white hover:bg-blue-700 disabled:opacity-50"
                    aria-label="ส่งข้อความ"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  กดปุ่มส่งเพื่อส่งข้อความ
                  <span className="hidden sm:inline"> บนคอมพิวเตอร์กด Enter เพื่อส่งได้เลย</span>
                </p>

                {showLinkPicker && (
                  <div className="mt-2 max-h-48 space-y-2 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-950">
                    <p className="font-semibold text-slate-600 dark:text-slate-400">
                      แนบลิงก์ภายในองค์กร {activeOrg.name} (ไฟล์จาก Google Drive ใช้ปุ่ม Drive ข้างช่องพิมพ์ข้อความ)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {orgPosts
                        .filter((p) => p.orgId === activeOrg.id && !p.deletedAt)
                        .slice(0, 5)
                        .map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setDraftLinks((prev) =>
                                prev.length >= 5
                                  ? prev
                                  : [...prev, { type: 'post', refId: p.id, title: p.title }]
                              );
                              setShowLinkPicker(false);
                            }}
                            className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm hover:border-blue-500 dark:border-slate-700 dark:bg-slate-900"
                          >
                            [โพสต์] {p.title.slice(0, 32)}
                          </button>
                        ))}
                      {orgEvents
                        .filter((ev) => ev.orgId === activeOrg.id)
                        .slice(0, 5)
                        .map((ev) => (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => {
                              setDraftLinks((prev) =>
                                prev.length >= 5
                                  ? prev
                                  : [...prev, { type: 'event', refId: ev.id, title: ev.title }]
                              );
                              setShowLinkPicker(false);
                            }}
                            className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm hover:border-blue-500 dark:border-slate-700 dark:bg-slate-900"
                          >
                            [อีเวนต์] {ev.title.slice(0, 32)}
                          </button>
                        ))}
                      {orgTasks
                        .filter((tk) => tk.orgId === activeOrg.id)
                        .slice(0, 5)
                        .map((tk) => (
                          <button
                            key={tk.id}
                            type="button"
                            onClick={() => {
                              setDraftLinks((prev) =>
                                prev.length >= 5
                                  ? prev
                                  : [...prev, { type: 'task', refId: tk.id, title: tk.title }]
                              );
                              setShowLinkPicker(false);
                            }}
                            className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm hover:border-blue-500 dark:border-slate-700 dark:bg-slate-900"
                          >
                            [งาน] {tk.title.slice(0, 32)}
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-slate-500">
            เลือกกระดานเพื่อเริ่มสนทนา
          </div>
        )}
      </section>

      {/* Column 3: Strict 1-Level Thread Panel (FR-BOARD-11, FR-BOARD-17 view 3, FR-BOARD-18 right col) */}
      {activeThreadRoot && (
        <aside
          className={`flex flex-col md:col-span-4 ${
            mobileView === 'thread' ? 'flex' : 'hidden md:flex'
          }`}
        >
          <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileView('chat')}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 md:hidden dark:border-slate-700"
                aria-label="กลับห้องแชท"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                การตอบกลับ ({threadReplies.length} รายการ)
              </h4>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveThreadRootId(null);
                setMobileView('chat');
              }}
              className="hidden min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 md:inline-flex dark:hover:bg-slate-800"
              aria-label="ปิดการตอบกลับ"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {/* Root Message inside Thread */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <div className="flex items-baseline gap-2">
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    {sanitizePlainText(activeThreadRoot.authorName)}
                  </span>
                  <span className="text-slate-400">
                    {formatDateTimeDDMMYYYY(activeThreadRoot.createdAt)}
                  </span>
                </div>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-200">
                {activeThreadRoot.deletedAt
                  ? 'ข้อความนี้ถูกลบ'
                  : sanitizePlainText(activeThreadRoot.body)}
              </p>
            </div>

            {/* 1-Level Replies (NO nested "ตอบกลับในเธรด" button allowed per FR-BOARD-11) */}
            {threadReplies.map((rep) => {
              const canDelRep =
                selectedBoard?.status === 'active' &&
                canDeleteBoardMessage(rep, currentUid, isLeadOrAdmin, nowTick);
              const canEditRep =
                selectedBoard?.status === 'active' &&
                canEditBoardMessage(rep, currentUid, nowTick);
              return (
                <div key={rep.id} className="space-y-1 border-b border-slate-100 pb-3 dark:border-slate-800">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <div className="flex items-baseline gap-2">
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        {sanitizePlainText(rep.authorName)}
                      </span>
                      <span className="text-slate-500">{formatOrgRoleThai(rep.authorRole)}</span>
                      <span className="text-slate-400">
                        {formatDateTimeDDMMYYYY(rep.createdAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {canEditRep && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMsgId(rep.id);
                            setEditingMsgText(rep.body);
                          }}
                          className="inline-flex min-h-[44px] items-center px-1 text-slate-500 hover:text-slate-800"
                        >
                          แก้ไข
                        </button>
                      )}
                      {canDelRep && (
                        <button
                          type="button"
                          onClick={() => setDeleteMsgTarget(rep)}
                          className="inline-flex min-h-[44px] items-center px-1 text-rose-600 hover:underline"
                        >
                          ลบ
                        </button>
                      )}
                    </div>
                  </div>
                  {editingMsgId === rep.id ? (
                    <div className="mt-1.5 space-y-2">
                      <textarea
                        rows={2}
                        value={editingMsgText}
                        onChange={(e) => setEditingMsgText(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 p-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void handleSaveEditedMessage(rep)}
                          className="min-h-[44px] rounded bg-blue-600 px-3 text-xs font-semibold text-white"
                        >
                          บันทึก
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMsgId(null);
                            setEditingMsgText('');
                          }}
                          className="min-h-[44px] rounded border border-slate-300 px-3 text-xs"
                        >
                          ยกเลิก
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">
                      {sanitizePlainText(rep.body)}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {selectedBoard?.status === 'active' && (
            <div className="border-t border-slate-200 p-3 dark:border-slate-800">
              <div className="flex items-end gap-2">
                <textarea
                  rows={2}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="ตอบกลับข้อความนี้..."
                  className="flex-1 resize-none rounded-lg border border-slate-300 bg-white p-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void handleSendMessage(activeThreadRoot.id)}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-blue-600 px-3 text-white hover:bg-blue-700"
                  aria-label="ส่งคำตอบ"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Board Create / Edit Modal */}
      {boardFormMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {boardFormMode === 'create' ? 'สร้างกระดานพูดคุยใหม่' : 'แก้ไขข้อมูลกระดาน'}
            </h3>
            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  ชื่อกระดาน (2–40 ตัวอักษร)
                </label>
                <input
                  type="text"
                  value={boardNameInput}
                  disabled={Boolean(editingBoard?.isDefault)}
                  onChange={(e) => setBoardNameInput(e.target.value)}
                  placeholder="#ฝ่ายกิจกรรม"
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-950"
                />
                {editingBoard?.isDefault && (
                  <p className="mt-1 text-xs text-slate-500">กระดาน #ทั่วไป ไม่สามารถเปลี่ยนชื่อได้</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  คำอธิบาย (ไม่เกิน 150 ตัวอักษร)
                </label>
                <textarea
                  rows={2}
                  value={boardDescInput}
                  onChange={(e) => setBoardDescInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              {boardFormError && <p className="text-xs text-rose-600">{boardFormError}</p>}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBoardFormMode(null)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-medium"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={boardBusy}
                onClick={() => void handleSaveBoardForm()}
                className="min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white"
              >
                {boardBusy ? 'กำลังบันทึก...' : 'บันทึก'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Archive Confirmation Modal */}
      {archiveConfirmBoard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold">เก็บถาวรกระดาน {archiveConfirmBoard.name}</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              กระดานที่เก็บถาวรจะอ่านได้อย่างเดียวและไม่นับรวมในโควตา 10 กระดาน สามารถคืนค่าได้ภายหลัง
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setArchiveConfirmBoard(null)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={boardBusy}
                onClick={() => void handleArchiveBoard(archiveConfirmBoard)}
                className="min-h-[44px] rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white"
              >
                ยืนยันเก็บถาวร
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Message Confirmation (FR-BOARD-10): delete is destructive,
          so it always asks first. */}
      {deleteMsgTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="ยืนยันการลบข้อความ"
            className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900"
          >
            <h3 className="text-base font-bold text-rose-700">ลบข้อความนี้?</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              ข้อความจะถูกลบถาวรและไม่สามารถกู้คืนได้
            </p>
            <p className="mt-2 max-h-24 overflow-hidden whitespace-pre-wrap rounded-lg bg-slate-50 p-2 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
              {sanitizePlainText(deleteMsgTarget.body).slice(0, 160)}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteMsgTarget(null)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = deleteMsgTarget;
                  setDeleteMsgTarget(null);
                  void handleDeleteMessage(target);
                }}
                className="min-h-[44px] rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white"
              >
                ลบข้อความ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permanent Delete Modal (Admin only + exact board name confirmation, FR-BOARD-05) */}
      {permDeleteBoard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold text-rose-700">ลบกระดานถาวร</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              พิมพ์ชื่อกระดาน <strong className="font-mono">{permDeleteBoard.name}</strong> เพื่อยืนยันการลบถาวร
            </p>
            <input
              type="text"
              value={permDeleteConfirmName}
              onChange={(e) => setPermDeleteConfirmName(e.target.value)}
              className="mt-3 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            {composerError && (
              <p role="alert" className="mt-2 text-sm text-rose-600 dark:text-rose-400">
                {composerError}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPermDeleteBoard(null)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={
                  normalizeBoardConfirmName(permDeleteConfirmName) !==
                    normalizeBoardConfirmName(permDeleteBoard.name) || boardBusy
                }
                onClick={() => void handlePermanentDeleteBoard()}
                className="min-h-[44px] rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white disabled:opacity-40"
              >
                ลบถาวร
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Chat Message -> Project Modal */}
      {exportTargetMsg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={(e) => void handleConfirmExportToProject(e)}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900"
          >
            <div role="dialog" aria-modal="true" className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
                <FolderInput className="h-4 w-4 text-emerald-600" />
                ส่งข้อความแชทเข้า Project
              </h3>
              <button
                type="button"
                onClick={() => setExportTargetMsg(null)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {/* Target Project mode */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  ปลายทางโครงการ
                </label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={activeOrgProjects.length === 0}
                    onClick={() => setExportTargetMode('existing')}
                    className={`min-h-[44px] rounded-lg border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                      exportTargetMode === 'existing'
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                        : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    เลือกโครงการที่มีอยู่ ({activeOrgProjects.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportTargetMode('new')}
                    className={`min-h-[44px] rounded-lg border px-3 text-xs font-semibold ${
                      exportTargetMode === 'new'
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                        : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    + สร้างโครงการใหม่
                  </button>
                </div>
              </div>

              {exportTargetMode === 'existing' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    เลือกโครงการ
                  </label>
                  <select
                    value={exportProjectId}
                    onChange={(e) => setExportProjectId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    {activeOrgProjects.map((proj) => (
                      <option key={proj.id} value={proj.id}>
                        {proj.title} ({proj.category})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      ชื่อโครงการใหม่ (2–140 ตัวอักษร)
                    </label>
                    <input
                      type="text"
                      value={exportNewProjectTitle}
                      onChange={(e) => setExportNewProjectTitle(e.target.value)}
                      placeholder="เช่น แผนงานอาสาเดือนธันวาคม"
                      className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      หมวดหมู่โครงการ
                    </label>
                    <input
                      type="text"
                      value={exportNewProjectCategory}
                      onChange={(e) => setExportNewProjectCategory(e.target.value)}
                      className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      คำอธิบายโครงการ (ถ้ามี)
                    </label>
                    <textarea
                      rows={2}
                      value={exportNewProjectDesc}
                      onChange={(e) => setExportNewProjectDesc(e.target.value)}
                      placeholder="สรุปเป้าหมายโครงการ..."
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                </div>
              )}

              {/* Task Title & Description */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  ชื่องานในโครงการ (ProjectTask)
                </label>
                <input
                  type="text"
                  value={exportTaskTitle}
                  onChange={(e) => setExportTaskTitle(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              {getActiveRepliesForMessage(exportTargetMsg).length > 0 && (
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={exportIncludeReplies}
                    onChange={(e) => handleToggleIncludeReplies(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  รวมข้อความตอบกลับ ({getActiveRepliesForMessage(exportTargetMsg).length} ข้อความ)
                </label>
              )}

              <div>
                <div className="flex items-center justify-between text-xs">
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    เนื้อหาที่ส่งออกจากแชท (แก้ไขเพิ่มเติมได้)
                  </label>
                  <span className="tabular-nums text-slate-400">
                    {exportTaskDesc.length}/{MAX_TASK_DESC_LEN}
                  </span>
                </div>
                <textarea
                  rows={5}
                  value={exportTaskDesc}
                  onChange={(e) => setExportTaskDesc(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    ความสำคัญ
                  </label>
                  <select
                    value={exportTaskPriority}
                    onChange={(e) =>
                      setExportTaskPriority(e.target.value as ProjectTask['priority'])
                    }
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="low">ต่ำ</option>
                    <option value="medium">กลาง</option>
                    <option value="high">สูง</option>
                    <option value="urgent">ด่วน</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    วันเริ่ม (ถ้ามี)
                  </label>
                  <input
                    type="date"
                    value={exportTaskStart}
                    onChange={(e) => setExportTaskStart(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    วันสิ้นสุด (ถ้ามี)
                  </label>
                  <input
                    type="date"
                    value={exportTaskEnd}
                    onChange={(e) => setExportTaskEnd(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              {exportModalError && (
                <p className="text-xs font-medium text-rose-600">{exportModalError}</p>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setExportTargetMsg(null)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-medium"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={exportBusy}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <FolderInput className="h-4 w-4" />
                {exportBusy ? 'กำลังส่งเข้าโครงการ...' : 'บันทึกเข้า Project'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
