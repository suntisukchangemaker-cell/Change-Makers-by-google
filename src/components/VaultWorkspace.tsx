import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRightLeft,
  ClipboardCopy,
  Edit3,
  Eye,
  EyeOff,
  FolderPlus,
  History,
  KeyRound,
  Lock,
  Plus,
  RotateCcw,
  Search,
  Share2,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  OrgMember,
  OrgRoleType,
  Organization,
  VaultAuditAction,
  VaultAuditLog,
  VaultFolder,
  VaultFolderPermissionLevel,
  VaultItemMeta,
  VaultSecretPayload,
} from '../types';
import { OperationType, auth, db, stripUndefined } from '../lib/firebase';
import { formatDateTimeDDMMYYYY } from '../lib/dateFormat';
import {
  VAULT_IDLE_TIMEOUT_MS,
  VAULT_REVEAL_HIDE_SECONDS,
  VaultRateLimitError,
  VaultReauthError,
  canEditVaultFolder,
  canReadVaultFolder,
  canShareVaultFolder,
  encryptVaultSecretApi,
  filterVaultItems,
  getEffectiveVaultSharePermission,
  isItemRestorable,
  isRoleEligibleForVault,
  revealVaultSecretFailClosed,
  validateVaultItemInput,
  validateVaultShareTarget,
  writeVaultAuditLog,
} from '../lib/vaultClient';
import { sanitizePlainText } from '../lib/sanitize';

interface VaultWorkspaceProps {
  currentUid: string | null;
  currentDisplayName: string;
  activeOrg: Organization | null;
  orgRole: OrgRoleType | null;
  activeOrgMembers: OrgMember[];
  onRequireLogin: (returnPath: string) => void;
  onRequireReauth: () => void;
  onAutoIdleSignOut: () => void;
  /** True while the user's organization memberships are still loading. */
  orgsLoading?: boolean;
  /** Increments only after a reauthentication succeeds; used to release the idle lock. */
  reauthSuccessNonce?: number;
}

export const VaultWorkspace: React.FC<VaultWorkspaceProps> = ({
  currentUid,
  currentDisplayName,
  activeOrg,
  orgRole,
  activeOrgMembers,
  onRequireLogin,
  onRequireReauth,
  onAutoIdleSignOut,
  orgsLoading = false,
  reauthSuccessNonce = 0,
}) => {
  const isEligible = Boolean(currentUid && activeOrg && isRoleEligibleForVault(orgRole));
  const isLeadOrAdmin = orgRole === 'lead' || orgRole === 'admin';
  const isAdmin = orgRole === 'admin';

  const [folders, setFolders] = useState<VaultFolder[]>([]);
  const [items, setItems] = useState<VaultItemMeta[]>([]);
  const [auditLogs, setAuditLogs] = useState<VaultAuditLog[]>([]);

  const [folderTab, setFolderTab] = useState<'personal' | 'team'>('personal');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [mobileStep, setMobileStep] = useState<'folders' | 'items' | 'detail'>('folders');
  const [showTrash, setShowTrash] = useState(false);
  const [showAuditTab, setShowAuditTab] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Revealed secret state (auto-clears after 30s!)
  const [revealedItemId, setRevealedItemId] = useState<string | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<{ password: string; note?: string } | null>(
    null
  );
  const [revealSecondsLeft, setRevealSecondsLeft] = useState(0);
  const [clipboardSecondsLeft, setClipboardSecondsLeft] = useState(0);
  const [clipboardCopiedValue, setClipboardCopiedValue] = useState<string | null>(null);

  // Idle lock state (15 minutes per SEC-VAULT-09)
  const [idleLocked, setIdleLocked] = useState(false);
  // Only a successful reauthentication may release the idle lock: closing the
  // reauth modal must leave the Vault locked.
  const reauthBaselineRef = useRef(reauthSuccessNonce);
  useEffect(() => {
    if (reauthSuccessNonce === reauthBaselineRef.current) return;
    reauthBaselineRef.current = reauthSuccessNonce;
    setIdleLocked(false);
  }, [reauthSuccessNonce]);

  // Modals & forms
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showFolderModal, setShowFolderModal] = useState(false);
  const [editingFolder, setEditingFolder] = useState<VaultFolder | null>(null);
  const [editFolderConfirmPending, setEditFolderConfirmPending] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderType, setNewFolderType] = useState<'personal' | 'team'>('personal');
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderModalError, setFolderModalError] = useState<string | null>(null);
  const [folderActionConfirm, setFolderActionConfirm] = useState<{
    type: 'archive' | 'delete';
    folder: VaultFolder;
  } | null>(null);
  const [folderActionBusy, setFolderActionBusy] = useState(false);
  const [folderActionError, setFolderActionError] = useState<string | null>(null);

  const [showShareModal, setShowShareModal] = useState<VaultFolder | null>(null);
  const [shareTargetUid, setShareTargetUid] = useState('');
  const [sharePerm, setSharePerm] = useState<VaultFolderPermissionLevel>('use');
  const [unshareConfirmTarget, setUnshareConfirmTarget] = useState<{
    folder: VaultFolder;
    uid: string;
    label: string;
  } | null>(null);

  const [itemModalMode, setItemModalMode] = useState<'create' | 'edit' | null>(null);
  const [editItemConfirmPending, setEditItemConfirmPending] = useState(false);
  const [itemTitle, setItemTitle] = useState('');
  const [itemUsername, setItemUsername] = useState('');
  const [itemUrl, setItemUrl] = useState('');
  const [itemPassword, setItemPassword] = useState('');
  const [itemNote, setItemNote] = useState('');
  const [itemFormErrors, setItemFormErrors] = useState<Record<string, string>>({});
  const [itemBusy, setItemBusy] = useState(false);

  const [deleteConfirmItem, setDeleteConfirmItem] = useState<VaultItemMeta | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [moveTargetFolderId, setMoveTargetFolderId] = useState('');
  const [moveConfirmTarget, setMoveConfirmTarget] = useState<{
    item: VaultItemMeta;
    destFolder: VaultFolder;
  } | null>(null);

  // Audit Log filters (Admin only, FR-VAULT-13)
  const [auditActorFilter, setAuditActorFilter] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState<string>('');
  const [auditDateFrom, setAuditDateFrom] = useState('');
  const [auditDateTo, setAuditDateTo] = useState('');

  const deniedLoggedRef = useRef<string | null>(null);

  // FR-VAULT-01: Log access_denied if signed-in user is ineligible (web_member or non-member)
  useEffect(() => {
    if (!currentUid) return;
    if (isEligible) {
      deniedLoggedRef.current = null;
      return;
    }
    const targetOrgId = activeOrg?.id || 'global';
    const key = `${currentUid}:${targetOrgId}:${orgRole || 'none'}`;
    if (deniedLoggedRef.current === key) return;
    deniedLoggedRef.current = key;
    void writeVaultAuditLog({
      orgId: targetOrgId,
      actorUid: currentUid,
      actorName: currentDisplayName || currentUid,
      action: 'access_denied',
      result: 'denied',
      detail: `Denied /vault access for role=${orgRole || 'web_member'}`,
    }).catch(() => undefined);
  }, [currentUid, isEligible, activeOrg?.id, orgRole, currentDisplayName]);

  // 15-minute inactivity auto-lock / sign-out inside /vault (SEC-VAULT-09, TC-VAULT-17)
  useEffect(() => {
    if (!isEligible || idleLocked) return;
    let timeoutId = window.setTimeout(() => {
      setRevealedItemId(null);
      setRevealedSecret(null);
      setIdleLocked(true);
      onAutoIdleSignOut();
    }, VAULT_IDLE_TIMEOUT_MS);

    const resetTimer = () => {
      window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => {
        setRevealedItemId(null);
        setRevealedSecret(null);
        setIdleLocked(true);
        onAutoIdleSignOut();
      }, VAULT_IDLE_TIMEOUT_MS);
    };

    const events = ['pointerdown', 'keydown', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    return () => {
      window.clearTimeout(timeoutId);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [isEligible, idleLocked, onAutoIdleSignOut]);

  // Auto-hide revealed secret after 30s (FR-VAULT-06)
  useEffect(() => {
    if (!revealedSecret || revealSecondsLeft <= 0) return;
    const id = window.setInterval(() => {
      setRevealSecondsLeft((s) => {
        if (s <= 1) {
          setRevealedItemId(null);
          setRevealedSecret(null);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [revealedSecret, revealSecondsLeft]);

  // Best-effort clipboard clear after 30s (FR-VAULT-07)
  useEffect(() => {
    if (!clipboardCopiedValue || clipboardSecondsLeft <= 0) return;
    const id = window.setInterval(() => {
      setClipboardSecondsLeft((s) => {
        if (s <= 1) {
          if (typeof document !== 'undefined' && document.hasFocus()) {
            void navigator.clipboard?.writeText('').catch(() => undefined);
          }
          setClipboardCopiedValue(null);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [clipboardCopiedValue, clipboardSecondsLeft]);

  // Subscribe to org vault folders using rule-compliant queries (ownerUid == uid OR sharedWithUids contains uid)
  useEffect(() => {
    if (!isEligible || !activeOrg || !currentUid) {
      setFolders([]);
      setItems([]);
      setAuditLogs([]);
      return;
    }

    const folderBuckets: Record<'owned' | 'shared', VaultFolder[]> = {
      owned: [],
      shared: [],
    };
    const syncFolders = () => {
      const merged = new Map<string, VaultFolder>();
      for (const f of [...folderBuckets.owned, ...folderBuckets.shared]) {
        if (canReadVaultFolder(f, currentUid, orgRole)) {
          merged.set(f.id, f);
        }
      }
      setFolders(Array.from(merged.values()));
    };

    const logSnapshotErr = (op: OperationType, path: string, err: unknown) => {
      console.error(
        'Firestore Error: ',
        JSON.stringify({
          error: err instanceof Error ? err.message : String(err),
          operationType: op,
          path,
          authInfo: {
            userId: auth.currentUser?.uid,
            email: auth.currentUser?.email,
            emailVerified: auth.currentUser?.emailVerified,
          },
        })
      );
    };

    const unsubOwned = onSnapshot(
      query(
        collection(db, 'vault_folders'),
        where('orgId', '==', activeOrg.id),
        where('ownerUid', '==', currentUid)
      ),
      (snap) => {
        folderBuckets.owned = snap.docs.map((d) => d.data() as VaultFolder);
        syncFolders();
      },
      (err) => {
        logSnapshotErr(OperationType.LIST, 'vault_folders', err);
        folderBuckets.owned = [];
        syncFolders();
      }
    );

    const unsubShared = onSnapshot(
      query(
        collection(db, 'vault_folders'),
        where('orgId', '==', activeOrg.id),
        where('type', '==', 'team'),
        where('sharedWithUids', 'array-contains', currentUid)
      ),
      (snap) => {
        folderBuckets.shared = snap.docs.map((d) => d.data() as VaultFolder);
        syncFolders();
      },
      (err) => {
        logSnapshotErr(OperationType.LIST, 'vault_folders', err);
        folderBuckets.shared = [];
        syncFolders();
      }
    );

    let unsubAudit: (() => void) | undefined;
    if (isAdmin) {
      const qAudit = query(
        collection(db, 'vault_audit_logs'),
        where('orgId', '==', activeOrg.id)
      );
      unsubAudit = onSnapshot(
        qAudit,
        (snap) => {
          const logs = snap.docs
            .map((d) => d.data() as VaultAuditLog)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setAuditLogs(logs);
        },
        () => setAuditLogs([])
      );
    }

    return () => {
      unsubOwned();
      unsubShared();
      if (unsubAudit) unsubAudit();
    };
  }, [isEligible, activeOrg?.id, currentUid, orgRole, isAdmin]);

  // Subscribe to vault_items scoped strictly by readable folderIds (matches canReadVaultFolderById rule)
  const readableFolderKey = useMemo(
    () =>
      folders
        .map((f) => f.id)
        .sort()
        .join('|'),
    [folders]
  );

  useEffect(() => {
    if (!isEligible || !activeOrg || !currentUid || folders.length === 0) {
      setItems([]);
      return;
    }

    const folderIds = folders.map((f) => f.id);
    const chunks: string[][] = [];
    for (let i = 0; i < folderIds.length; i += 10) {
      chunks.push(folderIds.slice(i, i + 10));
    }

    const bucketItems: Record<number, VaultItemMeta[]> = {};
    const syncItems = () => {
      const merged = new Map<string, VaultItemMeta>();
      for (const list of Object.values(bucketItems)) {
        for (const it of list) merged.set(it.id, it);
      }
      setItems(Array.from(merged.values()));
    };

    const unsubs = chunks.map((chunk, idx) =>
      onSnapshot(
        query(
          collection(db, 'vault_items'),
          where('orgId', '==', activeOrg.id),
          where('folderId', 'in', chunk)
        ),
        (snap) => {
          bucketItems[idx] = snap.docs.map((d) => d.data() as VaultItemMeta);
          syncItems();
        },
        (err) => {
          // Keep the last good snapshot: wiping the bucket here made every
          // item in the chunk vanish from the UI on a transient error.
          console.error('vault_items snapshot error', err);
        }
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [isEligible, activeOrg?.id, currentUid, readableFolderKey]);

  // Revocation detection (FR-VAULT-09): for admin viewing audit logs, highlight items revealed by users removed from the organization
  const revokedUserReveals = useMemo(() => {
    if (!isAdmin || auditLogs.length === 0) return [];
    const memberMap = new Map(activeOrgMembers.map((m) => [m.uid, m]));
    const alerted = new Map<string, { actorName: string; items: Set<string> }>();
    for (const log of auditLogs) {
      if (log.action !== 'reveal' || log.result !== 'success') continue;
      const member = memberMap.get(log.actorUid);
      const lostAccess = !member;
      if (lostAccess && log.itemTitle) {
        const prev = alerted.get(log.actorUid) || {
          actorName: log.actorName,
          items: new Set<string>(),
        };
        prev.items.add(log.itemTitle);
        alerted.set(log.actorUid, prev);
      }
    }
    return Array.from(alerted.entries()).map(([uid, info]) => ({
      uid,
      actorName: info.actorName,
      items: Array.from(info.items),
    }));
  }, [isAdmin, auditLogs, activeOrgMembers]);

  const visibleFolders = folders.filter((f) => f.type === folderTab && !f.archivedAt);
  const activeFolder = folders.find((f) => f.id === selectedFolderId) || visibleFolders[0] || null;

  const folderItems = useMemo(() => {
    if (!activeFolder) return [];
    const base = items.filter((it) => {
      if (it.folderId !== activeFolder.id) return false;
      if (showTrash) return Boolean(it.deletedAt) && isItemRestorable(it);
      return !it.deletedAt;
    });
    return filterVaultItems(base, searchQuery).sort((a, b) => a.title.localeCompare(b.title));
  }, [items, activeFolder, showTrash, searchQuery]);

  // Trashed items still belong to their original folder and block folder
  // deletion, so the live list must say they exist (FR-VAULT trash UX).
  const trashedInFolderCount = useMemo(() => {
    if (!activeFolder) return 0;
    return items.filter(
      (it) => it.folderId === activeFolder.id && Boolean(it.deletedAt) && isItemRestorable(it)
    ).length;
  }, [items, activeFolder]);

  // Never carry a selection or the trash view across folders/tabs: the
  // selected item may belong to another folder with different permissions.
  useEffect(() => {
    setSelectedItemId(null);
  }, [folderTab, selectedFolderId, showTrash]);

  useEffect(() => {
    setShowTrash(false);
  }, [folderTab, selectedFolderId]);

  // Filtered Audit Logs for Admin (FR-VAULT-13)
  const filteredAuditLogs = useMemo(() => {
    return auditLogs.filter((l) => {
      if (
        auditActorFilter &&
        !l.actorName.toLowerCase().includes(auditActorFilter.toLowerCase()) &&
        l.actorUid !== auditActorFilter
      ) {
        return false;
      }
      if (auditActionFilter && l.action !== auditActionFilter) return false;
      if (auditDateFrom && l.createdAt.slice(0, 10) < auditDateFrom) return false;
      if (auditDateTo && l.createdAt.slice(0, 10) > auditDateTo) return false;
      return true;
    });
  }, [auditLogs, auditActorFilter, auditActionFilter, auditDateFrom, auditDateTo]);

  // Access Denied view for guest / web_member / non-member (FR-VAULT-01)
  if (!currentUid) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <Lock className="mx-auto h-10 w-10 text-slate-400" />
        <h1 className="mt-3 text-xl font-bold text-slate-900 dark:text-slate-100">
          ไม่มีสิทธิ์เข้าถึงคลังรหัสผ่าน (Vault)
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          กรุณาเข้าสู่ระบบด้วยบัญชีสมาชิกกลุ่มที่มีสิทธิ์เข้าถึงคลังรหัสผ่าน
        </p>
        <button
          type="button"
          onClick={() => onRequireLogin('/vault')}
          className="mt-5 min-h-[44px] rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white"
        >
          เข้าสู่ระบบ
        </button>
      </div>
    );
  }

  if (orgsLoading && !isEligible) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center text-sm text-slate-500">
        กำลังโหลดข้อมูลกลุ่มและสิทธิ์ผู้ใช้...
      </div>
    );
  }

  if (!isEligible || !activeOrg) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-rose-500" />
        <h1 className="mt-3 text-xl font-bold text-slate-900 dark:text-slate-100">
          ไม่มีสิทธิ์เข้าถึงคลังรหัสผ่าน (Vault)
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          เฉพาะสมาชิกกลุ่มบทบาท member ขึ้นไป (member, editor, lead หรือ admin) เท่านั้นที่ใช้งาน Vault ได้
        </p>
      </div>
    );
  }

  if (idleLocked) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <Lock className="mx-auto h-10 w-10 text-amber-600" />
        <h1 className="mt-3 text-xl font-bold">ล็อกหน้าจอ Vault อัตโนมัติ (ไม่มีการใช้งาน 15 นาที)</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          เพื่อความปลอดภัย รหัสผ่านที่เปิดค้างไว้ถูกซ่อนและล้างจากหน่วยความจำแล้ว
        </p>
        <button
          type="button"
          onClick={() => {
            onRequireReauth();
          }}
          className="mt-5 min-h-[44px] rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white"
        >
          ยืนยันตัวตนเพื่อใช้งานต่อ
        </button>
      </div>
    );
  }

  const canEditActiveFolder = activeFolder
    ? canEditVaultFolder(activeFolder, currentUid, orgRole)
    : false;
  const canShareActiveFolder = activeFolder
    ? canShareVaultFolder(activeFolder, orgRole)
    : false;

  const shareTargetMember = activeOrgMembers.find((m) => m.uid === shareTargetUid);
  const isSharedTeamReadOnly =
    Boolean(activeFolder) &&
    activeFolder?.type === 'team' &&
    orgRole === 'member' &&
    activeFolder?.ownerUid !== currentUid;

  const selectedItem = items.find((i) => i.id === selectedItemId) || null;

  const editableSameOrgFolders = folders.filter(
    (f) =>
      f.orgId === activeOrg.id &&
      !f.archivedAt &&
      f.id !== activeFolder?.id &&
      canEditVaultFolder(f, currentUid, orgRole)
  );

  // Handlers
  const handleSubmitFolderModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setFolderModalError(null);
    setErrorMsg(null);
    const clean = sanitizePlainText(newFolderName);
    if (clean.length < 2 || clean.length > 60) {
      setFolderModalError('ชื่อโฟลเดอร์ต้องมีความยาว 2–60 ตัวอักษร');
      return;
    }

    if (editingFolder) {
      if (!editFolderConfirmPending) {
        setEditFolderConfirmPending(true);
        return;
      }
      setFolderBusy(true);
      try {
        await updateDoc(doc(db, 'vault_folders', editingFolder.id), { name: clean });
        setShowFolderModal(false);
        setEditingFolder(null);
        setEditFolderConfirmPending(false);
        setNewFolderName('');
        setFolderModalError(null);
        setStatusMsg(`แก้ไขชื่อโฟลเดอร์เป็น "${clean}" แล้ว`);
      } catch (err) {
        console.error(
          'Firestore Error: ',
          JSON.stringify({
            error: err instanceof Error ? err.message : String(err),
            operationType: OperationType.UPDATE,
            path: `vault_folders/${editingFolder.id}`,
            authInfo: {
              userId: auth.currentUser?.uid,
              email: auth.currentUser?.email,
              emailVerified: auth.currentUser?.emailVerified,
            },
          })
        );
        setFolderModalError(
          err instanceof Error ? err.message : 'ไม่สามารถแก้ไขชื่อโฟลเดอร์ได้'
        );
      } finally {
        setFolderBusy(false);
      }
      return;
    }

    if (newFolderType === 'team' && !isLeadOrAdmin) {
      setFolderModalError('เฉพาะ lead หรือ admin เท่านั้นที่สร้างโฟลเดอร์ทีมได้');
      return;
    }

    setFolderBusy(true);
    try {
      const id = `vf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const now = new Date().toISOString();
      const folderPayload: VaultFolder = {
        id,
        orgId: activeOrg.id,
        type: newFolderType,
        name: clean,
        ownerUid: currentUid,
        sharedWithUids: [],
        sharePermissions: {},
        createdAt: now,
      };
      await setDoc(
        doc(db, 'vault_folders', id),
        stripUndefined(folderPayload as unknown as Record<string, unknown>)
      );
      // Show the new folder immediately: the snapshot may arrive later, and
      // until then activeFolder would fall back to another folder, which made
      // items created right after folder creation land in the wrong place.
      setFolders((prev) => (prev.some((f) => f.id === id) ? prev : [...prev, folderPayload]));
      setShowFolderModal(false);
      setNewFolderName('');
      setFolderModalError(null);
      setFolderTab(newFolderType);
      setSelectedFolderId(id);
      setStatusMsg(`สร้างโฟลเดอร์ "${clean}" แล้ว`);
    } catch (err) {
      console.error(
        'Firestore Error: ',
        JSON.stringify({
          error: err instanceof Error ? err.message : String(err),
          operationType: OperationType.CREATE,
          path: 'vault_folders',
          authInfo: {
            userId: auth.currentUser?.uid,
            email: auth.currentUser?.email,
            emailVerified: auth.currentUser?.emailVerified,
          },
        })
      );
      const code = (err as { code?: string })?.code || '';
      const detail =
        code === 'permission-denied'
          ? 'ไม่มีสิทธิ์สร้างโฟลเดอร์ในกลุ่มนี้ (กรุณาตรวจสอบสิทธิ์หรือออกจากระบบแล้วเข้าสู่ระบบใหม่)'
          : err instanceof Error
          ? err.message
          : 'ไม่สามารถสร้างโฟลเดอร์ได้';
      setFolderModalError(detail);
    } finally {
      setFolderBusy(false);
    }
  };

  const handleConfirmFolderAction = async () => {
    if (!folderActionConfirm) return;
    setFolderActionBusy(true);
    setFolderActionError(null);
    try {
      const { type, folder } = folderActionConfirm;
      if (type === 'archive') {
        await updateDoc(doc(db, 'vault_folders', folder.id), {
          archivedAt: new Date().toISOString(),
        });
        setStatusMsg(`เก็บถาวรโฟลเดอร์ "${folder.name}" แล้ว`);
      } else {
        // Deleting a folder is an explicit admin action that also purges every
        // item inside it (active or in the trash) plus the matching secrets,
        // so a leftover item can never block the folder forever.
        const liveItemsSnap = await getDocs(
          query(
            collection(db, 'vault_items'),
            where('folderId', '==', folder.id),
            where('orgId', '==', folder.orgId)
          )
        );
        const itemIds = liveItemsSnap.docs.map((d) => d.id);
        const secretIds: string[] = [];
        for (const itemId of itemIds) {
          try {
            const secretSnap = await getDoc(doc(db, 'vault_secrets', itemId));
            if (secretSnap.exists()) secretIds.push(itemId);
          } catch {
            // A missing/unreadable secret must not block folder deletion.
          }
        }
        const secretIdSet = new Set(secretIds);
        for (let i = 0; i < itemIds.length; i += 200) {
          const batch = writeBatch(db);
          for (const itemId of itemIds.slice(i, i + 200)) {
            batch.delete(doc(db, 'vault_items', itemId));
            if (secretIdSet.has(itemId)) batch.delete(doc(db, 'vault_secrets', itemId));
          }
          await batch.commit();
        }
        await deleteDoc(doc(db, 'vault_folders', folder.id));
        setStatusMsg(
          itemIds.length > 0
            ? `ลบโฟลเดอร์ "${folder.name}" และรายการทั้งหมด ${itemIds.length} รายการแล้ว`
            : `ลบโฟลเดอร์ "${folder.name}" แล้ว`
        );
      }
      if (selectedFolderId === folder.id) {
        setSelectedFolderId(null);
        setSelectedItemId(null);
      }
      setFolderActionConfirm(null);
    } catch (err) {
      setFolderActionError(
        err instanceof Error ? err.message : 'ไม่สามารถดำเนินการกับโฟลเดอร์ได้'
      );
    } finally {
      setFolderActionBusy(false);
    }
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFolder || !canEditActiveFolder) return;
    const isEdit = itemModalMode === 'edit' && selectedItem;

    const validation = validateVaultItemInput({
      title: itemTitle,
      username: itemUsername,
      url: itemUrl,
      password: itemPassword,
      note: itemNote,
      requirePassword: !isEdit,
    });
    if (!validation.valid) {
      setItemFormErrors(validation.errors);
      return;
    }

    if (isEdit && !editItemConfirmPending) {
      setItemFormErrors({});
      setEditItemConfirmPending(true);
      return;
    }

    setItemBusy(true);
    setItemFormErrors({});
    try {
      const now = new Date().toISOString();
      const itemId = isEdit
        ? selectedItem.id
        : `vi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const keyVersion = activeOrg.vaultKeyVersion || 1;

      const meta: VaultItemMeta = {
        id: itemId,
        folderId: activeFolder.id,
        orgId: activeOrg.id,
        title: sanitizePlainText(itemTitle),
        username: sanitizePlainText(itemUsername),
        url: itemUrl.trim() || undefined,
        keyVersion,
        createdByUid: isEdit ? selectedItem.createdByUid : currentUid,
        updatedAt: now,
        updatedByUid: currentUid,
      };

      // Encrypt when creating, or when the password/note fields were edited.
      // A note-only edit must still reach the server (previously it was
      // silently dropped because only a non-empty password triggered this).
      const noteChanged = isEdit && itemNote.trim().length > 0;
      if (!isEdit) {
        const enc = await encryptVaultSecretApi({
          orgId: activeOrg.id,
          password: itemPassword,
          note: itemNote || undefined,
          keyVersion,
        });
        if (!enc.encryptedPassword || !enc.iv) {
          throw new Error('ระบบเข้ารหัสไม่ส่งรหัสผ่านที่เข้ารหัสแล้วกลับมา');
        }
        const secretPayload: VaultSecretPayload = {
          id: itemId,
          orgId: activeOrg.id,
          folderId: activeFolder.id,
          encryptedPassword: enc.encryptedPassword,
          iv: enc.iv,
          keyVersion: enc.keyVersion,
          encryptedNote: enc.encryptedNote,
          noteIv: enc.noteIv,
          updatedAt: now,
        };
        await setDoc(
          doc(db, 'vault_secrets', itemId),
          stripUndefined(secretPayload as unknown as Record<string, unknown>)
        );
      } else if (itemPassword.length > 0 || noteChanged) {
        const enc = await encryptVaultSecretApi({
          orgId: activeOrg.id,
          password: itemPassword,
          note: itemNote || undefined,
          keyVersion,
        });
        // Merge only the fields that changed so an untouched password or an
        // untouched note is never wiped by a full-document write.
        await updateDoc(
          doc(db, 'vault_secrets', itemId),
          stripUndefined({
            ...(enc.encryptedPassword && enc.iv
              ? { encryptedPassword: enc.encryptedPassword, iv: enc.iv }
              : {}),
            ...(enc.encryptedNote
              ? { encryptedNote: enc.encryptedNote, noteIv: enc.noteIv }
              : {}),
            keyVersion: enc.keyVersion,
            updatedAt: now,
          })
        );
      }

      await setDoc(doc(db, 'vault_items', itemId), stripUndefined(meta as unknown as Record<string, unknown>));
      // Keep the new/edited row visible even if a list listener is between
      // snapshots; the next snapshot replaces it with the server copy.
      setItems((prev) => [...prev.filter((i) => i.id !== itemId), meta]);
      await writeVaultAuditLog({
        orgId: activeOrg.id,
        actorUid: currentUid,
        actorName: currentDisplayName,
        action: isEdit ? 'update' : 'create',
        result: 'success',
        itemId,
        folderId: activeFolder.id,
        itemTitle: meta.title,
      });

      setItemModalMode(null);
      setEditItemConfirmPending(false);
      setSelectedItemId(itemId);
      setStatusMsg(isEdit ? 'อัปเดตรายการใน Vault แล้ว' : 'เพิ่มรายการใน Vault แล้ว');
    } catch (err) {
      setItemFormErrors({
        general: err instanceof Error ? err.message : 'ไม่สามารถบันทึกรายการได้',
      });
    } finally {
      setItemBusy(false);
    }
  };

  const handleRevealOrCopy = async (item: VaultItemMeta, mode: 'reveal' | 'copy') => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const secret = await revealVaultSecretFailClosed({
        orgId: item.orgId,
        itemId: item.id,
        folderId: item.folderId,
        itemTitle: item.title,
        actorUid: currentUid,
        actorName: currentDisplayName,
        auditAction: mode === 'copy' ? 'copy' : 'reveal',
      });

      if (mode === 'reveal') {
        setRevealedItemId(item.id);
        setRevealedSecret(secret);
        setRevealSecondsLeft(VAULT_REVEAL_HIDE_SECONDS);
      } else {
        if (!navigator.clipboard?.writeText) {
          throw new Error('เบราว์เซอร์ไม่รองรับการคัดลอกอัตโนมัติ กรุณากดเปิดดูรหัสผ่านแล้วคัดลอกเอง');
        }
        await navigator.clipboard.writeText(secret.password);
        setClipboardCopiedValue(secret.password);
        setClipboardSecondsLeft(VAULT_REVEAL_HIDE_SECONDS);
      }
    } catch (err) {
      if (err instanceof VaultReauthError) {
        onRequireReauth();
        return;
      }
      if (err instanceof VaultRateLimitError) {
        setErrorMsg(err.message);
        return;
      }
      setErrorMsg(
        err instanceof Error
          ? err.message
          : mode === 'copy'
          ? 'ไม่สามารถคัดลอกรหัสผ่านได้'
          : 'ไม่สามารถเปิดดูรหัสผ่านได้'
      );
    }
  };

  const handleShareMember = async () => {
    if (!showShareModal || !shareTargetUid) return;
    setErrorMsg(null);
    try {
      const targetMember = activeOrgMembers.find((m) => m.uid === shareTargetUid);
      const check = validateVaultShareTarget(showShareModal, targetMember, orgRole, sharePerm);
      if (!check.valid) {
        setErrorMsg(check.error || 'ไม่สามารถแชร์ให้ผู้ใช้ที่เลือกได้');
        await writeVaultAuditLog({
          orgId: activeOrg.id,
          actorUid: currentUid,
          actorName: currentDisplayName,
          action: 'access_denied',
          result: 'denied',
          folderId: showShareModal.id,
          targetUid: shareTargetUid,
          detail: check.error,
        }).catch(() => undefined);
        return;
      }

      const nextShared = Array.from(new Set([...showShareModal.sharedWithUids, shareTargetUid]));
      const nextPerms = { ...showShareModal.sharePermissions, [shareTargetUid]: sharePerm };
      const updated: VaultFolder = {
        ...showShareModal,
        sharedWithUids: nextShared,
        sharePermissions: nextPerms,
      };
      await setDoc(doc(db, 'vault_folders', updated.id), stripUndefined(updated as unknown as Record<string, unknown>));
      await writeVaultAuditLog({
        orgId: activeOrg.id,
        actorUid: currentUid,
        actorName: currentDisplayName,
        action: 'share',
        result: 'success',
        folderId: updated.id,
        targetUid: shareTargetUid,
        detail: `Shared ${updated.name} (${sharePerm})`,
      });
      setShowShareModal(updated);
      setShareTargetUid('');
      setStatusMsg(`แชร์โฟลเดอร์ "${updated.name}" สำเร็จ`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถแชร์โฟลเดอร์ได้');
    }
  };

  const handleUnshareMember = async (folder: VaultFolder, targetUid: string) => {
    try {
      const nextShared = folder.sharedWithUids.filter((u) => u !== targetUid);
      const nextPerms = { ...folder.sharePermissions };
      delete nextPerms[targetUid];
      const updated: VaultFolder = {
        ...folder,
        sharedWithUids: nextShared,
        sharePermissions: nextPerms,
      };
      await setDoc(doc(db, 'vault_folders', updated.id), stripUndefined(updated as unknown as Record<string, unknown>));
      await writeVaultAuditLog({
        orgId: activeOrg.id,
        actorUid: currentUid,
        actorName: currentDisplayName,
        action: 'unshare',
        result: 'success',
        folderId: updated.id,
        targetUid,
      });
      setShowShareModal(updated);
      setUnshareConfirmTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถยกเลิกแชร์ได้');
    }
  };

  const handleSoftDeleteItem = async (item: VaultItemMeta) => {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const now = new Date().toISOString();
      await setDoc(
        doc(db, 'vault_items', item.id),
        stripUndefined({ ...item, deletedAt: now, updatedAt: now, updatedByUid: currentUid })
      );
      await writeVaultAuditLog({
        orgId: activeOrg.id,
        actorUid: currentUid,
        actorName: currentDisplayName,
        action: 'delete',
        result: 'success',
        itemId: item.id,
        folderId: item.folderId,
        itemTitle: item.title,
      });
      setDeleteConfirmItem(null);
      setSelectedItemId(null);
      // On mobile the detail step hides the list, so return to the folder's
      // item list automatically instead of leaving an empty detail pane.
      setMobileStep('items');
      setStatusMsg(`ย้ายรายการ "${item.title}" ไปยังถังขยะแล้ว`);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'ไม่สามารถลบรายการได้');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleRestoreItem = async (item: VaultItemMeta) => {
    setErrorMsg(null);
    if (!isItemRestorable(item)) {
      setErrorMsg('รายการนี้อยู่ในถังขยะเกิน 30 วันแล้ว จึงกู้คืนไม่ได้');
      return;
    }
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'vault_items', item.id), {
        deletedAt: deleteField(),
        updatedAt: now,
        updatedByUid: currentUid,
      });
      await writeVaultAuditLog({
        orgId: activeOrg.id,
        actorUid: currentUid,
        actorName: currentDisplayName,
        action: 'restore',
        result: 'success',
        itemId: item.id,
        folderId: item.folderId,
        itemTitle: item.title,
      });
      setStatusMsg(`กู้คืนรายการ "${item.title}" แล้ว`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถกู้คืนรายการได้');
    }
  };

  const handleMoveItem = async (item: VaultItemMeta, destFolderId: string) => {
    setErrorMsg(null);
    const dest = folders.find((f) => f.id === destFolderId && f.orgId === activeOrg.id);
    if (!dest || !canEditVaultFolder(dest, currentUid, orgRole)) {
      setErrorMsg('ไม่สามารถย้ายรายการข้ามกลุ่มหรือไปยังโฟลเดอร์ที่ไม่มีสิทธิ์แก้ไขได้');
      return;
    }
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'vault_items', item.id), {
        folderId: dest.id,
        updatedAt: now,
        updatedByUid: currentUid,
      });
      await updateDoc(doc(db, 'vault_secrets', item.id), {
        folderId: dest.id,
        updatedAt: now,
      });
      await writeVaultAuditLog({
        orgId: activeOrg.id,
        actorUid: currentUid,
        actorName: currentDisplayName,
        action: 'move',
        result: 'success',
        itemId: item.id,
        folderId: dest.id,
        itemTitle: item.title,
      });
      setMoveTargetFolderId('');
      setSelectedFolderId(dest.id);
      setStatusMsg(`ย้ายรายการไปที่โฟลเดอร์ ${dest.name} แล้ว`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถย้ายรายการได้');
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            คลังบัญชีและรหัสผ่านทีม (Vault)
          </h1>
          <p className="text-xs text-slate-500">
            กลุ่ม: {activeOrg.name} · เข้ารหัสลับแน่นหนา · ล็อกอัตโนมัติเมื่อไม่ใช้งาน 15 นาที
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowAuditTab((v) => !v)}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${
                showAuditTab
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              <History className="h-4 w-4" />
              {showAuditTab ? 'กลับหน้าคลังรหัสผ่าน' : 'ประวัติการใช้งาน (ผู้ดูแล)'}
            </button>
          )}
        </div>
      </div>

      {/* Revocation Alert Banner (FR-VAULT-09, TC-VAULT-13) */}
      {revokedUserReveals.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <p className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            แจ้งเตือนการเพิกถอนสิทธิ์: พบผู้ใช้ที่ถูกถอดออกจากกลุ่มเคยเปิดดูรหัสผ่านดังต่อไปนี้ (แนะนำให้เปลี่ยนรหัสผ่าน)
          </p>
          <ul className="mt-1.5 list-disc pl-5">
            {revokedUserReveals.map((r) => (
              <li key={r.uid}>
                {r.actorName}: {r.items.join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}

      {statusMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* Clipboard Clear Countdown Banner (FR-VAULT-07) */}
      {clipboardSecondsLeft > 0 && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-300">
          คัดลอกรหัสผ่านแล้ว · ระบบจะล้างคลิปบอร์ดแบบ best-effort ในอีก{' '}
          <strong className="tabular-nums">{clipboardSecondsLeft}</strong> วินาที (หากสลับแอปหรือเบราว์เซอร์จำกัดสิทธิ์ อาจล้างไม่สำเร็จ)
        </div>
      )}

      {showAuditTab && isAdmin ? (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-base font-bold">ประวัติการใช้งานคลังรหัสผ่าน</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <input
              type="text"
              value={auditActorFilter}
              onChange={(e) => setAuditActorFilter(e.target.value)}
              placeholder="กรองชื่อผู้กระทำ..."
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <select
              value={auditActionFilter}
              onChange={(e) => setAuditActionFilter(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">ทุก action</option>
              {(
                [
                  'reveal',
                  'copy',
                  'create',
                  'update',
                  'delete',
                  'restore',
                  'move',
                  'share',
                  'unshare',
                  'access_denied',
                ] as VaultAuditAction[]
              ).map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={auditDateFrom}
              onChange={(e) => setAuditDateFrom(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="date"
              value={auditDateTo}
              onChange={(e) => setAuditDateTo(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                <tr>
                  <th className="py-2 pr-3">วัน-เวลา (ไทย)</th>
                  <th className="py-2 pr-3">ผู้กระทำ</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">รายการ / รายละเอียด</th>
                  <th className="py-2">ผลลัพธ์</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredAuditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 tabular-nums">{formatDateTimeDDMMYYYY(log.createdAt)}</td>
                    <td className="py-2 pr-3 font-medium">{log.actorName}</td>
                    <td className="py-2 pr-3 font-mono">{log.action}</td>
                    <td className="py-2 pr-3">{log.itemTitle || log.detail || '-'}</td>
                    <td className="py-2">
                      <span
                        className={
                          log.result === 'denied' ? 'font-semibold text-rose-600' : 'text-emerald-600'
                        }
                      >
                        {log.result}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Main Vault Split: Mobile 3-step / Desktop 2-column (FR-VAULT-14) */
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          {/* Left Column: Folders & Item List */}
          <div
            className={`space-y-4 md:col-span-5 ${
              mobileStep === 'detail' ? 'hidden md:block' : 'block'
            }`}
          >
            {/* Folder Tab & Create Folder */}
            <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-1 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setFolderTab('personal');
                      setSelectedFolderId(null);
                      setMobileStep('folders');
                    }}
                    className={`min-h-[40px] flex-1 rounded-md text-xs font-semibold ${
                      folderTab === 'personal' ? 'bg-white shadow-sm dark:bg-slate-900' : 'text-slate-500'
                    }`}
                  >
                    ส่วนตัว
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFolderTab('team');
                      setSelectedFolderId(null);
                      setMobileStep('folders');
                    }}
                    className={`min-h-[40px] flex-1 rounded-md text-xs font-semibold ${
                      folderTab === 'team' ? 'bg-white shadow-sm dark:bg-slate-900' : 'text-slate-500'
                    }`}
                  >
                    ทีม
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingFolder(null);
                    setEditFolderConfirmPending(false);
                    setNewFolderName('');
                    setNewFolderType(folderTab === 'team' && isLeadOrAdmin ? 'team' : 'personal');
                    setFolderModalError(null);
                    setShowFolderModal(true);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white"
                >
                  <FolderPlus className="h-4 w-4" />
                  สร้างโฟลเดอร์
                </button>
              </div>

              <ul
                className={`mt-3 space-y-1.5 ${
                  mobileStep === 'items' ? 'hidden md:block' : 'block'
                }`}
              >
                {visibleFolders.length === 0 ? (
                  <li className="py-4 text-center text-xs text-slate-500">
                    ยังไม่มีโฟลเดอร์ในแท็บนี้
                  </li>
                ) : (
                  visibleFolders.map((f) => {
                    const canRenameFolder =
                      (f.type === 'personal' && f.ownerUid === currentUid) ||
                      (f.type === 'team' && isLeadOrAdmin);
                    return (
                      <li key={f.id} className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFolderId(f.id);
                            setSelectedItemId(null);
                            setMobileStep('items');
                          }}
                          className={`flex min-h-[44px] flex-1 items-center justify-between rounded-lg border px-3 text-left text-sm font-medium ${
                            activeFolder?.id === f.id
                              ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <span className="truncate">{f.name}</span>
                          <span className="text-xs text-slate-400">
                            {f.ownerUid === currentUid
                              ? 'เจ้าของ'
                              : getEffectiveVaultSharePermission(f, currentUid, orgRole) || 'use'}
                          </span>
                        </button>
                        {canRenameFolder && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingFolder(f);
                              setEditFolderConfirmPending(false);
                              setNewFolderName(f.name);
                              setNewFolderType(f.type);
                              setFolderModalError(null);
                              setShowFolderModal(true);
                            }}
                            aria-label={`แก้ไขชื่อโฟลเดอร์: ${f.name}`}
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700"
                            title="แก้ไขชื่อโฟลเดอร์"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                        )}
                        {canShareVaultFolder(f, orgRole) && (
                          <button
                            type="button"
                            onClick={() => setShowShareModal(f)}
                            aria-label={`จัดการการแชร์โฟลเดอร์: ${f.name}`}
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700"
                            title="จัดการการแชร์โฟลเดอร์ทีม"
                          >
                            <Share2 className="h-4 w-4" />
                          </button>
                        )}
                        {f.type === 'team' && isLeadOrAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setFolderActionError(null);
                              setFolderActionConfirm({ type: 'archive', folder: f });
                            }}
                            aria-label={`เก็บถาวรโฟลเดอร์: ${f.name}`}
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-amber-600 dark:border-slate-700"
                            title="เก็บถาวรโฟลเดอร์"
                          >
                            <Archive className="h-4 w-4" />
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setFolderActionError(null);
                              setFolderActionConfirm({ type: 'delete', folder: f });
                            }}
                            aria-label={`ลบโฟลเดอร์: ${f.name}`}
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900/50"
                            title="ลบโฟลเดอร์"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </li>
                    );
                  })
                )}
              </ul>
            </div>

            {/* Items inside Selected Folder */}
            {activeFolder && (
              <div
                className={`space-y-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900 ${
                  mobileStep === 'folders' ? 'hidden md:block' : 'block'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMobileStep('folders')}
                      className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 md:hidden"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                    <h3 className="text-sm font-bold">{activeFolder.name}</h3>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {canEditActiveFolder && (
                      <>
                        <button
                          type="button"
                          onClick={() => setShowTrash((v) => !v)}
                          className={`min-h-[40px] rounded-lg border px-2.5 text-xs font-medium ${
                            showTrash ? 'border-rose-500 text-rose-600' : 'border-slate-300'
                          }`}
                        >
                          {showTrash ? 'รายการปกติ' : 'ถังขยะ'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setItemModalMode('create');
                            setItemTitle('');
                            setItemUsername('');
                            setItemUrl('');
                            setItemPassword('');
                            setItemNote('');
                            setItemFormErrors({});
                          }}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          เพิ่มรายการ
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {isSharedTeamReadOnly && (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                    โฟลเดอร์ทีมที่หัวหน้าทีมแชร์ให้คุณ: อ่านรายการและเปิดดู/คัดลอกรหัสผ่านได้
                    แต่แก้ไขรายการไม่ได้
                  </p>
                )}

                {/* Search ONLY title, username, url (FR-VAULT-12) */}
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ค้นหาชื่อรายการ ชื่อผู้ใช้ หรือ URL..."
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>

                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {folderItems.length === 0 ? (
                    <li className="py-6 text-center text-xs text-slate-500">
                      ไม่พบรายการในโฟลเดอร์นี้
                      {trashedInFolderCount > 0 && (
                        <span className="mt-1 block text-amber-600 dark:text-amber-400">
                          แต่ยังมี {trashedInFolderCount} รายการในถังขยะของโฟลเดอร์นี้
                          (กด "ถังขยะ" เพื่อดู)
                        </span>
                      )}
                    </li>
                  ) : (
                    folderItems.map((it) => (
                      <li key={it.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedItemId(it.id);
                            setMobileStep('detail');
                          }}
                          className={`w-full rounded-lg p-3 text-left transition ${
                            selectedItemId === it.id
                              ? 'bg-blue-50 dark:bg-blue-950/40'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            {it.title}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-slate-500">
                            {it.username}
                            {it.url ? ` · ${it.url}` : ''}
                          </p>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              </div>
            )}
          </div>

          {/* Right Column: Credential Detail */}
          <div
            className={`md:col-span-7 ${
              mobileStep === 'detail' ? 'block' : 'hidden md:block'
            }`}
          >
            {selectedItem ? (
              <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMobileStep('items')}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 md:hidden"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                    <div>
                      <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                        {selectedItem.title}
                      </h2>
                      <p className="text-xs text-slate-500">
                        อัปเดต {formatDateTimeDDMMYYYY(selectedItem.updatedAt)}
                      </p>
                    </div>
                  </div>

                  {canEditActiveFolder && !selectedItem.deletedAt && (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setItemModalMode('edit');
                          setEditItemConfirmPending(false);
                          setItemTitle(selectedItem.title);
                          setItemUsername(selectedItem.username);
                          setItemUrl(selectedItem.url || '');
                          setItemPassword('');
                          setItemNote('');
                          setItemFormErrors({});
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        แก้ไข
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteConfirmItem(selectedItem);
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        ลบ
                      </button>
                    </div>
                  )}

                  {canEditActiveFolder && selectedItem.deletedAt && (
                    <button
                      type="button"
                      onClick={() => void handleRestoreItem(selectedItem)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white"
                    >
                      <RotateCcw className="h-4 w-4" />
                      กู้คืนรายการ
                    </button>
                  )}
                </div>

                <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <div>
                    <p className="text-xs font-semibold text-slate-500">ชื่อผู้ใช้ (Username)</p>
                    <p className="mt-1 font-mono text-sm text-slate-900 dark:text-slate-100">
                      {selectedItem.username || '-'}
                    </p>
                  </div>

                  {selectedItem.url && (
                    <div>
                      <p className="text-xs font-semibold text-slate-500">URL</p>
                      <a
                        href={selectedItem.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 block break-all text-sm text-blue-600 hover:underline"
                      >
                        {selectedItem.url}
                      </a>
                    </div>
                  )}

                  {/* Password Masked by Default (FR-VAULT-05) */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-500">รหัสผ่าน</span>
                      {revealedItemId === selectedItem.id && revealSecondsLeft > 0 && (
                        <span className="text-xs font-semibold text-amber-600 tabular-nums">
                          ซ่อนอัตโนมัติใน {revealSecondsLeft} วิ
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 break-all font-mono text-base font-bold text-slate-900 dark:text-slate-100">
                      {revealedItemId === selectedItem.id && revealedSecret
                        ? revealedSecret.password
                        : '••••••••'}
                    </p>

                    {revealedItemId === selectedItem.id && revealedSecret?.note && (
                      <div className="mt-3 border-t border-slate-200 pt-2 dark:border-slate-800">
                        <p className="text-xs font-semibold text-slate-500">บันทึกเพิ่มเติม</p>
                        <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700 dark:text-slate-300">
                          {revealedSecret.note}
                        </p>
                      </div>
                    )}

                    {/* Reveal & Copy buttons >= 44px touch targets (FR-VAULT-14) */}
                    {!selectedItem.deletedAt && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        {revealedItemId === selectedItem.id && revealedSecret ? (
                          <button
                            type="button"
                            onClick={() => {
                              setRevealedItemId(null);
                              setRevealedSecret(null);
                              setRevealSecondsLeft(0);
                            }}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                          >
                            <EyeOff className="h-4 w-4" />
                            ซ่อนรหัสผ่าน
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleRevealOrCopy(selectedItem, 'reveal')}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700"
                          >
                            <Eye className="h-4 w-4" />
                            เปิดดูรหัสผ่าน (Reveal)
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleRevealOrCopy(selectedItem, 'copy')}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
                        >
                          <ClipboardCopy className="h-4 w-4" />
                          คัดลอกรหัสผ่าน (Copy)
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Move Within Same Org (FR-VAULT-11) */}
                  {canEditActiveFolder && !selectedItem.deletedAt && editableSameOrgFolders.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                      <select
                        value={moveTargetFolderId}
                        onChange={(e) => setMoveTargetFolderId(e.target.value)}
                        className="min-h-[44px] flex-1 rounded-lg border border-slate-300 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="">ย้ายไปโฟลเดอร์อื่นในกลุ่ม...</option>
                        {editableSameOrgFolders.map((df) => (
                          <option key={df.id} value={df.id}>
                            {df.name} ({df.type})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!moveTargetFolderId}
                        onClick={() => {
                          const dest = editableSameOrgFolders.find(
                            (df) => df.id === moveTargetFolderId
                          );
                          if (dest) {
                            setMoveConfirmTarget({ item: selectedItem, destFolder: dest });
                          }
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold disabled:opacity-40"
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5" />
                        ย้าย
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex min-h-[300px] flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                <span className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4" />
                  เลือกรายการทางซ้ายเพื่อดูรายละเอียด
                </span>
                {/* Mobile has no left pane, so offer an explicit way back. */}
                <button
                  type="button"
                  onClick={() => setMobileStep('items')}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 md:hidden dark:border-slate-700 dark:text-slate-200"
                >
                  <ArrowLeft className="h-4 w-4" />
                  กลับไปรายการในโฟลเดอร์
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Folder Modal */}
      {showFolderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={(e) => void handleSubmitFolderModal(e)}
            className="w-full max-w-sm space-y-4 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900"
          >
            <div role="dialog" aria-modal="true" className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {editingFolder ? 'แก้ไขชื่อโฟลเดอร์ Vault' : 'สร้างโฟลเดอร์ Vault'}
              </h3>
              <button
                type="button"
                aria-label="ปิดหน้าต่าง"
                onClick={() => {
                  setShowFolderModal(false);
                  setEditingFolder(null);
                  setEditFolderConfirmPending(false);
                  setFolderModalError(null);
                }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {!editingFolder && (
              <div>
                <label className="block text-xs font-semibold">ประเภทโฟลเดอร์</label>
                <select
                  value={newFolderType}
                  onChange={(e) => setNewFolderType(e.target.value as 'personal' | 'team')}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="personal">ส่วนตัว (Personal - แชร์ไม่ได้)</option>
                  {isLeadOrAdmin && <option value="team">ทีม (Team - แชร์ในกลุ่ม)</option>}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold">ชื่อโฟลเดอร์ (2–60 ตัวอักษร)</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={60}
                readOnly={editFolderConfirmPending}
                value={newFolderName}
                onChange={(e) => {
                  setNewFolderName(e.target.value);
                  if (folderModalError) setFolderModalError(null);
                }}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm read-only:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:read-only:bg-slate-900"
              />
            </div>
            {editingFolder && editFolderConfirmPending && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                ยืนยันการแก้ไขชื่อโฟลเดอร์จาก <strong>"{editingFolder.name}"</strong> เป็น{' '}
                <strong>"{sanitizePlainText(newFolderName)}"</strong> ใช่หรือไม่?
              </div>
            )}
            {folderModalError && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                {folderModalError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={folderBusy}
                onClick={() => {
                  if (editFolderConfirmPending) {
                    setEditFolderConfirmPending(false);
                  } else {
                    setShowFolderModal(false);
                    setEditingFolder(null);
                    setFolderModalError(null);
                  }
                }}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                {editFolderConfirmPending ? 'กลับไปแก้ไข' : 'ยกเลิก'}
              </button>
              <button
                type="submit"
                disabled={folderBusy}
                className="min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50"
              >
                {folderBusy
                  ? 'กำลังบันทึก...'
                  : editingFolder
                  ? editFolderConfirmPending
                    ? 'ยืนยันการแก้ไขโฟลเดอร์'
                    : 'บันทึกการแก้ไข'
                  : 'สร้าง'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Item Modal */}
      {itemModalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={(e) => void handleSaveItem(e)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="vault-item-modal-title"
            className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900"
          >
            <div role="dialog" aria-modal="true" className="flex items-center justify-between">
              <h3 id="vault-item-modal-title" className="text-base font-bold">
                {itemModalMode === 'create'
                  ? 'เพิ่มรายการรหัสผ่าน'
                  : editItemConfirmPending
                  ? 'ยืนยันการแก้ไขรายการรหัสผ่าน'
                  : 'แก้ไขรายการรหัสผ่าน'}
              </h3>
              <button
                type="button"
                aria-label="ปิดหน้าต่าง"
                onClick={() => {
                  setItemModalMode(null);
                  setEditItemConfirmPending(false);
                }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {editItemConfirmPending && itemModalMode === 'edit' ? (
              <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                <p className="font-semibold">คุณต้องการยืนยันการแก้ไขข้อมูลรายการนี้ใช่หรือไม่?</p>
                <ul className="list-disc space-y-1 pl-5 text-xs">
                  <li>ชื่อรายการ: {sanitizePlainText(itemTitle)}</li>
                  <li>ชื่อผู้ใช้: {sanitizePlainText(itemUsername) || '-'}</li>
                  <li>
                    รหัสผ่าน: {itemPassword.length > 0 ? 'อัปเดตรหัสผ่านใหม่' : 'คงรหัสผ่านเดิม'}
                  </li>
                </ul>
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor="vault-item-title" className="block text-xs font-semibold">ชื่อรายการ (2–100 ตัวอักษร) *</label>
                  <input
                    id="vault-item-title"
                    type="text"
                    value={itemTitle}
                    onChange={(e) => setItemTitle(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  {itemFormErrors.title && (
                    <p className="mt-1 text-xs text-rose-600">{itemFormErrors.title}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="vault-item-username" className="block text-xs font-semibold">ชื่อผู้ใช้ (Username)</label>
                  <input
                    id="vault-item-username"
                    type="text"
                    value={itemUsername}
                    onChange={(e) => setItemUsername(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>

                <div>
                  <label htmlFor="vault-item-url" className="block text-xs font-semibold">URL (http:// หรือ https://)</label>
                  <input
                    id="vault-item-url"
                    type="url"
                    value={itemUrl}
                    onChange={(e) => setItemUrl(e.target.value)}
                    placeholder="https://..."
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  {itemFormErrors.url && (
                    <p className="mt-1 text-xs text-rose-600">{itemFormErrors.url}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="vault-item-password" className="block text-xs font-semibold">
                    {itemModalMode === 'create'
                      ? 'รหัสผ่าน *'
                      : 'รหัสผ่านใหม่ (เว้นว่างหากไม่เปลี่ยน)'}
                  </label>
                  <input
                    id="vault-item-password"
                    type="password"
                    value={itemPassword}
                    onChange={(e) => setItemPassword(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  {itemFormErrors.password && (
                    <p className="mt-1 text-xs text-rose-600">{itemFormErrors.password}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="vault-item-note" className="block text-xs font-semibold">
                    บันทึกเพิ่มเติม (ไม่เกิน 1,000 ตัวอักษร, เข้ารหัสฝั่งเซิร์ฟเวอร์)
                  </label>
                  <textarea
                    id="vault-item-note"
                    rows={2}
                    value={itemNote}
                    onChange={(e) => setItemNote(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  {itemFormErrors.note && (
                    <p className="mt-1 text-xs text-rose-600">{itemFormErrors.note}</p>
                  )}
                </div>
              </>
            )}

            {itemFormErrors.general && (
              <p className="text-xs text-rose-600">{itemFormErrors.general}</p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={itemBusy}
                onClick={() => {
                  if (editItemConfirmPending) {
                    setEditItemConfirmPending(false);
                  } else {
                    setItemModalMode(null);
                  }
                }}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                {editItemConfirmPending ? 'กลับไปแก้ไข' : 'ยกเลิก'}
              </button>
              <button
                type="submit"
                disabled={itemBusy}
                className="min-h-[44px] rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {itemBusy
                  ? 'กำลังเข้ารหัส...'
                  : itemModalMode === 'edit' && editItemConfirmPending
                  ? 'ยืนยันการแก้ไข'
                  : 'บันทึก'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Team Folder Share Modal (member and above: member, editor, lead, admin) */}
      {showShareModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">แชร์โฟลเดอร์ทีม: {showShareModal.name}</h3>
              <button
                type="button"
                aria-label="ปิดหน้าต่าง"
                onClick={() => {
                  setUnshareConfirmTarget(null);
                  setShowShareModal(null);
                }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex gap-2">
              <select
                value={shareTargetUid}
                onChange={(e) => {
                  const uid = e.target.value;
                  setShareTargetUid(uid);
                  if (activeOrgMembers.find((m) => m.uid === uid)?.role === 'member') {
                    setSharePerm('use');
                  }
                }}
                className="min-h-[44px] flex-1 rounded-lg border border-slate-300 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">เลือกสมาชิกในกลุ่ม...</option>
                {activeOrgMembers
                  .filter((m) => m.uid !== showShareModal.ownerUid)
                  .map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {m.displayName || m.uid} ({m.role})
                    </option>
                  ))}
              </select>
              <select
                value={sharePerm}
                onChange={(e) => setSharePerm(e.target.value as VaultFolderPermissionLevel)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="use">use (ดู/เปิดคีย์)</option>
                <option value="edit" disabled={shareTargetMember?.role === 'member'}>
                  edit (ดู/แก้/ลบ){shareTargetMember?.role === 'member' ? ' (ใช้กับ member ไม่ได้)' : ''}
                </option>
              </select>
              <button
                type="button"
                disabled={!shareTargetUid}
                onClick={() => void handleShareMember()}
                className="min-h-[44px] rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white"
              >
                แชร์
              </button>
            </div>

            {unshareConfirmTarget && (
              <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
                <p>
                  ยืนยันการยกเลิกสิทธิ์แชร์โฟลเดอร์ของ <strong>{unshareConfirmTarget.label}</strong>{' '}
                  ใช่หรือไม่?
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setUnshareConfirmTarget(null)}
                    className="min-h-[36px] rounded border border-slate-300 bg-white px-3 text-slate-700"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleUnshareMember(
                        unshareConfirmTarget.folder,
                        unshareConfirmTarget.uid
                      )
                    }
                    className="min-h-[36px] rounded bg-rose-600 px-3 font-semibold text-white"
                  >
                    ยืนยันยกเลิกแชร์
                  </button>
                </div>
              </div>
            )}

            <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {showShareModal.sharedWithUids.map((uid) => {
                const m = activeOrgMembers.find((x) => x.uid === uid);
                const memberLabel = m?.displayName || uid;
                return (
                  <div key={uid} className="flex items-center justify-between py-2">
                    <span>
                      {memberLabel} · ระดับ{' '}
                      <strong>
                        {getEffectiveVaultSharePermission(showShareModal, uid, m?.role) ||
                          showShareModal.sharePermissions[uid] ||
                          'use'}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setUnshareConfirmTarget({
                          folder: showShareModal,
                          uid,
                          label: memberLabel,
                        })
                      }
                      className="text-rose-600 hover:underline"
                    >
                      ยกเลิกแชร์
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Archive / Delete Folder Confirmation Modal */}
      {folderActionConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold">
              {folderActionConfirm.type === 'delete'
                ? 'ยืนยันการลบโฟลเดอร์'
                : 'ยืนยันการเก็บถาวรโฟลเดอร์'}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {folderActionConfirm.type === 'delete'
                ? `คุณต้องการลบโฟลเดอร์ "${folderActionConfirm.folder.name}" ออกจากระบบใช่หรือไม่?`
                : `โฟลเดอร์ "${folderActionConfirm.folder.name}" จะถูกเก็บถาวรและซ่อนจากรายการปกติ`}
            </p>
            {folderActionConfirm.type === 'delete' &&
              (() => {
                const folderItems = items.filter(
                  (i) => i.folderId === folderActionConfirm.folder.id
                );
                const activeCount = folderItems.filter((i) => !i.deletedAt).length;
                const trashCount = folderItems.length - activeCount;
                if (folderItems.length === 0) return null;
                return (
                  <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
                    รายการทั้งหมดในโฟลเดอร์นี้จะถูกลบถาวรด้วย:{' '}
                    {activeCount > 0 && `ใช้งานอยู่ ${activeCount} รายการ`}
                    {activeCount > 0 && trashCount > 0 && ' และ '}
                    {trashCount > 0 && `ในถังขยะ ${trashCount} รายการ`} (กู้คืนไม่ได้)
                  </p>
                );
              })()}
            {folderActionError && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {folderActionError}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={folderActionBusy}
                onClick={() => {
                  setFolderActionConfirm(null);
                  setFolderActionError(null);
                }}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={folderActionBusy}
                onClick={() => void handleConfirmFolderAction()}
                className={`min-h-[44px] rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-50 ${
                  folderActionConfirm.type === 'delete' ? 'bg-rose-600' : 'bg-amber-600'
                }`}
              >
                {folderActionBusy
                  ? 'กำลังดำเนินการ...'
                  : folderActionConfirm.type === 'delete'
                  ? 'ยืนยันลบโฟลเดอร์'
                  : 'ยืนยันเก็บถาวร'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move Item Confirmation Modal */}
      {moveConfirmTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold">ยืนยันการย้ายรายการ</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              ต้องการย้ายรายการ "{moveConfirmTarget.item.title}" ไปยังโฟลเดอร์ "
              {moveConfirmTarget.destFolder.name}" ใช่หรือไม่?
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setMoveConfirmTarget(null)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = moveConfirmTarget;
                  setMoveConfirmTarget(null);
                  void handleMoveItem(target.item, target.destFolder.id);
                }}
                className="min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white"
              >
                ยืนยันย้าย
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Soft Delete Item Modal */}
      {deleteConfirmItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold">ยืนยันการลบรายการ</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              รายการ "{deleteConfirmItem.title}" จะถูกย้ายไปถังขยะและกู้คืนได้ภายใน 30 วัน
            </p>
            {deleteError && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {deleteError}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => {
                  setDeleteConfirmItem(null);
                  setDeleteError(null);
                }}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void handleSoftDeleteItem(deleteConfirmItem)}
                className="min-h-[44px] rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white disabled:opacity-50"
              >
                {deleteBusy ? 'กำลังลบ...' : 'ยืนยันลบ'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
