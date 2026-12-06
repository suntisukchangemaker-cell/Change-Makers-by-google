import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileArchive,
  Folder,
  FolderPlus,
  History,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatDateTimeDDMMYYYY } from '../lib/dateFormat';
import {
  db,
  getFirebaseIdToken,
  handleFirestoreError,
  OperationType,
  stripUndefined,
} from '../lib/firebase';
import {
  evaluatePasswordStrength,
  exportKeePassFile,
  generateStrongPassword,
  generateTotpCode,
  importKeePassFile,
  type ParsedKeePassEntry,
} from '../lib/keepass';
import { DEFAULT_ORG_ID } from '../lib/seedData';
import type {
  Organization,
  OrgMember,
  OrgRoleType,
  UserPublic,
  VaultAuditLog,
  VaultFolder,
  VaultItem,
  VaultPermission,
} from '../types';

interface VaultAppProps {
  currentUser: UserPublic | null;
  userRole: OrgRoleType;
  activeOrgId: string;
  activeOrg: Organization | null;
  onRequireAuth: () => void;
}

export const VaultApp: React.FC<VaultAppProps> = ({
  currentUser,
  userRole,
  activeOrgId,
  activeOrg,
  onRequireAuth,
}) => {
  const isStaff =
    userRole === 'member' ||
    userRole === 'editor' ||
    userRole === 'lead' ||
    userRole === 'admin';

  const [viewTab, setViewTab] = useState<'items' | 'audit'>('items');
  const [folders, setFolders] = useState<VaultFolder[]>([]);
  const [myAccessMap, setMyAccessMap] = useState<
    Record<string, VaultPermission['access'] | undefined>
  >({});
  const [items, setItems] = useState<VaultItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<VaultAuditLog[]>([]);
  const [orgMembers, setOrgMembers] = useState<OrgMember[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [vaultError, setVaultError] = useState('');

  // Revealed & Copied State
  const [revealedMap, setRevealedMap] = useState<Record<string, string>>({});
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [clipboardCountdown, setClipboardCountdown] = useState(0);
  const [totpMap, setTotpMap] = useState<Record<string, { code: string; remainingSec: number }>>({});

  // Modals
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [folderScope, setFolderScope] = useState<'personal' | 'team'>('team');

  const [showItemModal, setShowItemModal] = useState(false);
  const [editingItem, setEditingItem] = useState<VaultItem | null>(null);
  const [itemTitle, setItemTitle] = useState('');
  const [itemFolderId, setItemFolderId] = useState('');
  const [itemUsername, setItemUsername] = useState('');
  const [itemPassword, setItemPassword] = useState('');
  const [itemUrl, setItemUrl] = useState('');
  const [itemTotp, setItemTotp] = useState('');
  const [itemNotes, setItemNotes] = useState('');
  const [savingItem, setSavingItem] = useState(false);

  // Passbolt Share Folder Modal
  const [shareFolder, setShareFolder] = useState<VaultFolder | null>(null);
  const [folderPerms, setFolderPerms] = useState<VaultPermission[]>([]);
  const [shareUid, setShareUid] = useState('');
  const [shareAccess, setShareAccess] = useState<VaultPermission['access']>('read');

  // KeePass (.kdbx / XML) Import/Export Modal
  const [showKeePassModal, setShowKeePassModal] = useState(false);
  const [kdbxTab, setKdbxTab] = useState<'import' | 'export'>('import');
  const [kdbxFile, setKdbxFile] = useState<File | null>(null);
  const [kdbxMasterPw, setKdbxMasterPw] = useState('');
  const [parsedEntries, setParsedEntries] = useState<ParsedKeePassEntry[] | null>(null);
  const [kdbxStatus, setKdbxStatus] = useState('');
  const [kdbxError, setKdbxError] = useState('');
  const [kdbxBusy, setKdbxBusy] = useState(false);
  const [exportFormat, setExportFormat] = useState<'kdbx' | 'xml'>('kdbx');

  const belongsToOrg = useCallback(
    (docOrgId?: string) =>
      activeOrgId === DEFAULT_ORG_ID
        ? !docOrgId || docOrgId === DEFAULT_ORG_ID
        : docOrgId === activeOrgId,
    [activeOrgId]
  );

  // Reset selected folder & share drawer when switching organization
  useEffect(() => {
    setSelectedFolderId('all');
    setShareFolder(null);
    setRevealedMap({});
    setVaultError('');
  }, [activeOrgId]);

  // Subscribe to Vault folders, items, audit logs, and active Org members
  useEffect(() => {
    if (!currentUser || !isStaff) return;

    let teamFoldersCache: VaultFolder[] = [];
    let personalFoldersCache: VaultFolder[] = [];
    const syncFolders = () => {
      const merged = new Map<string, VaultFolder>();
      for (const f of [...teamFoldersCache, ...personalFoldersCache]) {
        if (belongsToOrg(f.orgId)) {
          merged.set(f.id, f);
        }
      }
      const list = Array.from(merged.values()).sort((a, b) =>
        (a.createdAt || '').localeCompare(b.createdAt || '')
      );
      setFolders(list);
      if (list.length > 0) {
        setItemFolderId((prev) => (list.some((f) => f.id === prev) ? prev : list[0].id));
      } else {
        setItemFolderId('');
      }
    };

    const unsubTeamFolders = onSnapshot(
      query(collection(db, 'vault_folders'), where('scope', '==', 'team')),
      (snap) => {
        teamFoldersCache = snap.docs.map((d) => ({ ...(d.data() as VaultFolder), id: d.id }));
        syncFolders();
      },
      (err) => {
        setVaultError(err.message);
        try {
          handleFirestoreError(err, OperationType.LIST, 'vault_folders(team)');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    const unsubPersonalFolders = onSnapshot(
      query(collection(db, 'vault_folders'), where('ownerId', '==', currentUser.uid)),
      (snap) => {
        personalFoldersCache = snap.docs.map((d) => ({ ...(d.data() as VaultFolder), id: d.id }));
        syncFolders();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'vault_folders(personal)');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    let teamItemsCache: VaultItem[] = [];
    let personalItemsCache: VaultItem[] = [];
    const syncItems = () => {
      const merged = new Map<string, VaultItem>();
      for (const i of [...teamItemsCache, ...personalItemsCache]) {
        if (belongsToOrg(i.orgId)) {
          merged.set(i.id, i);
        }
      }
      const list = Array.from(merged.values()).sort((a, b) =>
        (b.createdAt || '').localeCompare(a.createdAt || '')
      );
      setItems(list);
    };

    const unsubTeamItems = onSnapshot(
      query(collection(db, 'vault_items'), where('scope', '==', 'team')),
      (snap) => {
        teamItemsCache = snap.docs.map((d) => ({ ...(d.data() as VaultItem), id: d.id }));
        syncItems();
      },
      (err) => {
        setVaultError(err.message);
        try {
          handleFirestoreError(err, OperationType.LIST, 'vault_items(team)');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    const unsubPersonalItems = onSnapshot(
      query(collection(db, 'vault_items'), where('ownerId', '==', currentUser.uid)),
      (snap) => {
        personalItemsCache = snap.docs.map((d) => ({ ...(d.data() as VaultItem), id: d.id }));
        syncItems();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'vault_items(personal)');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    const unsubLogs = onSnapshot(
      query(collection(db, 'vault_audit_logs'), orderBy('createdAt', 'desc'), limit(120)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as VaultAuditLog), id: d.id }))
          .filter((l) => belongsToOrg(l.orgId));
        setAuditLogs(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'vault_audit_logs');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    const unsubOrgMembers = onSnapshot(
      collection(db, 'organizations', activeOrgId, 'members'),
      (snap) => {
        setOrgMembers(
          snap.docs.map((d) => ({ ...(d.data() as OrgMember), uid: d.id }))
        );
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `organizations/${activeOrgId}/members`);
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => {
      unsubTeamFolders();
      unsubPersonalFolders();
      unsubTeamItems();
      unsubPersonalItems();
      unsubLogs();
      unsubOrgMembers();
    };
  }, [currentUser, isStaff, activeOrgId, belongsToOrg]);

  // Share folder permissions listener
  useEffect(() => {
    if (!shareFolder || !isStaff) {
      setFolderPerms([]);
      return;
    }

    const unsub = onSnapshot(
      collection(db, 'vault_folders', shareFolder.id, 'permissions'),
      (snap) => {
        setFolderPerms(snap.docs.map((d) => ({ ...(d.data() as VaultPermission), uid: d.id })));
      },
      (err) => {
        try {
          handleFirestoreError(
            err,
            OperationType.LIST,
            `vault_folders/${shareFolder.id}/permissions`
          );
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => unsub();
  }, [shareFolder, isStaff]);

  // Listen to current user's explicit Passbolt folder permissions
  useEffect(() => {
    if (!currentUser || !isStaff || folders.length === 0) {
      setMyAccessMap({});
      return;
    }

    const unsubs = folders.map((f) =>
      onSnapshot(
        doc(db, 'vault_folders', f.id, 'permissions', currentUser.uid),
        (snap) => {
          setMyAccessMap((prev) => ({
            ...prev,
            [f.id]: snap.exists() ? (snap.data() as VaultPermission).access : undefined,
          }));
        },
        () => {
          // Ignore permission listen fallback
        }
      )
    );

    return () => {
      for (const u of unsubs) u();
    };
  }, [currentUser, isStaff, folders]);

  // TOTP live 1s refresh
  useEffect(() => {
    const withTotp = items.filter((i) => Boolean(i.totpSecret));
    if (withTotp.length === 0) return;
    const refresh = async () => {
      const next: Record<string, { code: string; remainingSec: number }> = {};
      for (const item of withTotp) {
        if (item.totpSecret) {
          next[item.id] = await generateTotpCode(item.totpSecret);
        }
      }
      setTotpMap(next);
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 1000);
    return () => clearInterval(timer);
  }, [items]);

  // 30-second Clipboard auto-clear timer
  useEffect(() => {
    if (clipboardCountdown <= 0) return;
    const timer = setTimeout(() => {
      if (clipboardCountdown === 1) {
        navigator.clipboard?.writeText('').catch(() => {});
        setCopiedLabel(null);
      }
      setClipboardCountdown((c) => Math.max(0, c - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [clipboardCountdown]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const folderMatch = selectedFolderId === 'all' || item.folderId === selectedFolderId;
      const queryMatch =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.username.toLowerCase().includes(q) ||
        (item.url || '').toLowerCase().includes(q);
      return folderMatch && queryMatch;
    });
  }, [items, selectedFolderId, searchQuery]);

  const logAudit = async (
    action: VaultAuditLog['action'],
    detail: string,
    item?: Partial<VaultItem>
  ) => {
    if (!currentUser) return;
    const id = `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      await setDoc(
        doc(db, 'vault_audit_logs', id),
        stripUndefined({
          id,
          orgId: activeOrgId,
          itemId: item?.id || undefined,
          itemTitle: item?.title?.slice(0, 160) || undefined,
          folderId: item?.folderId || undefined,
          action,
          actorUid: currentUser.uid,
          actorName: currentUser.displayName,
          detail: detail.slice(0, 380),
          createdAt: new Date().toISOString(),
        })
      );
    } catch {
      // Non-blocking audit log
    }
  };

  const encryptViaServer = async (plaintext: string): Promise<string> => {
    const token = await getFirebaseIdToken();
    if (!token) return plaintext;
    const res = await fetch('/api/vault/encrypt', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ plaintext }),
    });
    if (!res.ok) return plaintext;
    const data = await res.json();
    return data.ciphertext;
  };

  const decryptViaServer = async (ciphertext: string): Promise<string> => {
    if (!ciphertext.startsWith('v1:')) return ciphertext;
    const token = await getFirebaseIdToken();
    if (!token) return ciphertext;
    const res = await fetch('/api/vault/decrypt', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ ciphertext }),
    });
    if (!res.ok) throw new Error('ไม่สามารถถอดรหัสข้อมูลได้');
    const data = await res.json();
    return data.plaintext;
  };

  if (!currentUser) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <Lock className="w-10 h-10 text-blue-600 mx-auto" />
        <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
          เว็บจัดเก็บแอคเคาท์ (Vault) — คลังรหัสผ่านองค์กร
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          กรุณาเข้าสู่ระบบด้วยบัญชีกลางเพื่อเข้าถึงรหัสผ่านส่วนตัวและโฟลเดอร์ทีมงาน
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="min-h-[44px] px-6 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          เข้าสู่ระบบ
        </button>
      </div>
    );
  }

  if (!isStaff) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            คลังรหัสผ่านสงวนสิทธิ์เฉพาะทีมงานองค์กร
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            บัญชีสาธารณะไม่สามารถเข้าถึงข้อมูลรหัสผ่านภายในได้ หากคุณเป็นทีมงานกรุณาให้ Admin ปรับบทบาทในเว็บบริหารกลุ่ม (Org) หรือรับลิงก์เชิญเข้าองค์กร
          </p>
        </div>
      </div>
    );
  }

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderName.trim()) return;

    setVaultError('');
    const id = `vf_${Date.now()}`;
    const now = new Date().toISOString();
    try {
      await setDoc(
        doc(db, 'vault_folders', id),
        stripUndefined({
          id,
          orgId: activeOrgId,
          name: folderName.trim().slice(0, 120),
          scope: folderScope,
          ownerId: currentUser.uid,
          sharedWithUids: folderScope === 'team' ? [currentUser.uid] : [],
          createdAt: now,
        })
      );

      await setDoc(
        doc(db, 'vault_folders', id, 'permissions', currentUser.uid),
        stripUndefined({
          uid: currentUser.uid,
          access: 'owner',
          displayName: currentUser.displayName,
          grantedBy: currentUser.uid,
          createdAt: now,
        })
      );

      await logAudit('create', `สร้างโฟลเดอร์ ${folderName.trim()} (${folderScope})`, {
        folderId: id,
      });
      setSelectedFolderId(id);
      setFolderName('');
      setShowNewFolder(false);
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'สร้างโฟลเดอร์ไม่สำเร็จ');
    }
  };

  const canWriteFolder = (folder?: VaultFolder | null): boolean => {
    if (!folder) return false;
    if (userRole === 'admin' || folder.ownerId === currentUser.uid) return true;
    return myAccessMap[folder.id] !== 'read';
  };

  const canManageFolderShare = (folder: VaultFolder): boolean => {
    return (
      userRole === 'admin' ||
      folder.ownerId === currentUser.uid ||
      myAccessMap[folder.id] === 'owner'
    );
  };

  const writableFolders = folders.filter((f) => canWriteFolder(f));

  const openNewItemModal = () => {
    setEditingItem(null);
    setItemTitle('');
    setItemUsername('');
    setItemPassword('');
    setItemUrl('');
    setItemTotp('');
    setItemNotes('');
    const activeFolder = folders.find((f) => f.id === selectedFolderId);
    if (activeFolder && canWriteFolder(activeFolder)) {
      setItemFolderId(activeFolder.id);
    } else if (writableFolders[0]) {
      setItemFolderId(writableFolders[0].id);
    }
    setShowItemModal(true);
  };

  const openEditItemModal = async (item: VaultItem) => {
    setVaultError('');
    try {
      const plain = revealedMap[item.id] || (await decryptViaServer(item.encryptedPassword));
      setEditingItem(item);
      setItemFolderId(item.folderId);
      setItemTitle(item.title);
      setItemUsername(item.username || '');
      setItemPassword(plain);
      setItemUrl(item.url || '');
      setItemTotp(item.totpSecret || '');
      setItemNotes(item.notes || '');
      setShowItemModal(true);
    } catch {
      setVaultError('ไม่สามารถถอดรหัสเพื่อแก้ไขรายการนี้ได้');
    }
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetFolder = folders.find((f) => f.id === itemFolderId) || writableFolders[0];
    if (!targetFolder || !itemTitle.trim() || !itemPassword) return;
    if (!canWriteFolder(targetFolder)) {
      setVaultError('โฟลเดอร์นี้ถูกตั้งค่าเป็นสิทธิ์อ่านอย่างเดียว (Read-only)');
      return;
    }

    setSavingItem(true);
    setVaultError('');
    try {
      const now = new Date().toISOString();
      const ciphertext = await encryptViaServer(itemPassword);

      if (editingItem) {
        await updateDoc(
          doc(db, 'vault_items', editingItem.id),
          stripUndefined({
            orgId: targetFolder.orgId || activeOrgId,
            folderId: targetFolder.id,
            scope: targetFolder.scope,
            sharedWithUids: targetFolder.sharedWithUids || [],
            title: itemTitle.trim().slice(0, 140),
            username: itemUsername.trim().slice(0, 160),
            url: itemUrl.trim().slice(0, 400) || undefined,
            notes: itemNotes.trim().slice(0, 2000) || undefined,
            encryptedPassword: ciphertext,
            totpSecret: itemTotp.trim().toUpperCase().slice(0, 256) || undefined,
            passwordStrength: evaluatePasswordStrength(itemPassword),
            updatedAt: now,
          })
        );
        setRevealedMap((prev) => {
          if (!prev[editingItem.id]) return prev;
          return { ...prev, [editingItem.id]: itemPassword };
        });
        await logAudit('update', `แก้ไขบัญชี ${itemTitle.trim()} ในโฟลเดอร์ ${targetFolder.name}`, {
          id: editingItem.id,
          title: itemTitle.trim(),
          folderId: targetFolder.id,
        });
      } else {
        const id = `vi_${Date.now()}`;
        await setDoc(
          doc(db, 'vault_items', id),
          stripUndefined({
            id,
            orgId: targetFolder.orgId || activeOrgId,
            folderId: targetFolder.id,
            scope: targetFolder.scope,
            sharedWithUids: targetFolder.sharedWithUids || [],
            title: itemTitle.trim().slice(0, 140),
            username: itemUsername.trim().slice(0, 160),
            url: itemUrl.trim().slice(0, 400) || undefined,
            notes: itemNotes.trim().slice(0, 2000) || undefined,
            encryptedPassword: ciphertext,
            totpSecret: itemTotp.trim().toUpperCase().slice(0, 256) || undefined,
            ownerId: currentUser.uid,
            passwordStrength: evaluatePasswordStrength(itemPassword),
            createdAt: now,
            updatedAt: now,
          })
        );
        await logAudit('create', `เพิ่มบัญชี ${itemTitle.trim()} ในโฟลเดอร์ ${targetFolder.name}`, {
          id,
          title: itemTitle.trim(),
          folderId: targetFolder.id,
        });
      }

      setEditingItem(null);
      setItemTitle('');
      setItemUsername('');
      setItemPassword('');
      setItemUrl('');
      setItemTotp('');
      setItemNotes('');
      setShowItemModal(false);
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'บันทึกรหัสผ่านไม่สำเร็จ');
    } finally {
      setSavingItem(false);
    }
  };

  const handleRevealToggle = async (item: VaultItem) => {
    if (revealedMap[item.id]) {
      setRevealedMap((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      return;
    }
    try {
      const plain = await decryptViaServer(item.encryptedPassword);
      setRevealedMap((prev) => ({ ...prev, [item.id]: plain }));
      await logAudit('read', `เปิดดูรหัสผ่าน ${item.title}`, item);
    } catch {
      setVaultError('ไม่สามารถถอดรหัสผ่านได้');
    }
  };

  const handleCopyField = async (
    item: VaultItem,
    field: 'password' | 'username' | 'totp',
    valueToCopy?: string
  ) => {
    try {
      let text = valueToCopy;
      if (field === 'password') {
        text = revealedMap[item.id] || (await decryptViaServer(item.encryptedPassword));
      }
      if (!text) return;
      await navigator.clipboard.writeText(text);
      setCopiedLabel(`${item.id}:${field}`);
      setClipboardCountdown(30);
      const label =
        field === 'password'
          ? 'รหัสผ่าน'
          : field === 'username'
          ? 'ชื่อผู้ใช้'
          : 'รหัส 2FA (TOTP)';
      await logAudit('copy', `คัดลอก${label}ของ ${item.title}`, item);
    } catch {
      // Clipboard blocked
    }
  };

  const handleDeleteItem = async (item: VaultItem) => {
    try {
      await deleteDoc(doc(db, 'vault_items', item.id));
      await logAudit('delete', `ลบบัญชี ${item.title}`, item);
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'ลบบัญชีไม่สำเร็จ');
    }
  };

  const handleGrantShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareFolder || !shareUid) return;

    const targetMember = orgMembers.find((u) => u.uid === shareUid);
    const now = new Date().toISOString();
    try {
      await setDoc(
        doc(db, 'vault_folders', shareFolder.id, 'permissions', shareUid),
        stripUndefined({
          uid: shareUid,
          access: shareAccess,
          displayName: targetMember?.displayName || targetMember?.email || shareUid,
          grantedBy: currentUser.uid,
          createdAt: now,
        })
      );

      const batch = writeBatch(db);
      batch.update(doc(db, 'vault_folders', shareFolder.id), {
        scope: 'team',
        sharedWithUids: arrayUnion(shareUid),
      });
      const folderItems = items.filter((it) => it.folderId === shareFolder.id);
      for (const fi of folderItems) {
        batch.update(doc(db, 'vault_items', fi.id), {
          scope: 'team',
          sharedWithUids: arrayUnion(shareUid),
        });
      }
      await batch.commit();

      await logAudit(
        'share',
        `แชร์โฟลเดอร์ ${shareFolder.name} ให้ ${targetMember?.displayName || shareUid} (${shareAccess})`,
        { folderId: shareFolder.id }
      );
      setShareUid('');
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'เพิ่มสิทธิ์แชร์โฟลเดอร์ไม่สำเร็จ');
    }
  };

  const handleRevokeShare = async (perm: VaultPermission) => {
    if (!shareFolder || perm.uid === shareFolder.ownerId) return;
    try {
      await deleteDoc(doc(db, 'vault_folders', shareFolder.id, 'permissions', perm.uid));
      const batch = writeBatch(db);
      batch.update(doc(db, 'vault_folders', shareFolder.id), {
        sharedWithUids: arrayRemove(perm.uid),
      });
      const folderItems = items.filter((it) => it.folderId === shareFolder.id);
      for (const fi of folderItems) {
        batch.update(doc(db, 'vault_items', fi.id), {
          sharedWithUids: arrayRemove(perm.uid),
        });
      }
      await batch.commit();
      await logAudit(
        'share',
        `ถอดสิทธิ์แชร์โฟลเดอร์ ${shareFolder.name} ของ ${perm.displayName || perm.uid}`,
        { folderId: shareFolder.id }
      );
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'ถอดสิทธิ์แชร์ไม่สำเร็จ');
    }
  };

  const handleParseKeePass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kdbxFile || !kdbxMasterPw) return;
    setKdbxBusy(true);
    setKdbxError('');
    setKdbxStatus('');
    try {
      const entries = await importKeePassFile(kdbxFile, kdbxMasterPw);
      setParsedEntries(entries);
      setKdbxStatus(`อ่านไฟล์สำเร็จ พบ ${entries.length} รายการบัญชี พร้อมนำเข้า`);
    } catch (err) {
      setKdbxError(
        err instanceof Error
          ? `ไม่สามารถเปิดไฟล์ KeePass ได้ (${err.message}) — ตรวจสอบ Master Password`
          : 'รหัสผ่านไฟล์ KeePass ไม่ถูกต้อง'
      );
    } finally {
      setKdbxBusy(false);
    }
  };

  const handleConfirmKeePassImport = async () => {
    if (!parsedEntries || parsedEntries.length === 0) return;

    setKdbxBusy(true);
    setKdbxError('');
    try {
      const now = new Date().toISOString();
      const folderMap = new Map<string, string>();
      for (const f of folders) {
        folderMap.set(f.name.toLowerCase(), f.id);
      }

      let importedCount = 0;
      for (const entry of parsedEntries) {
        const gKey = entry.groupName.toLowerCase();
        let targetFolderId = folderMap.get(gKey);
        if (!targetFolderId) {
          targetFolderId = `vf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          // Create folder first so vault_items allow-create exists() check passes
          await setDoc(
            doc(db, 'vault_folders', targetFolderId),
            stripUndefined({
              id: targetFolderId,
              orgId: activeOrgId,
              name: entry.groupName.slice(0, 120) || 'Imported',
              scope: 'team',
              ownerId: currentUser.uid,
              sharedWithUids: [currentUser.uid],
              description: 'นำเข้าจากไฟล์ KeePass',
              createdAt: now,
            })
          );
          folderMap.set(gKey, targetFolderId);
        }

        const itemId = `vi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const cipher = await encryptViaServer(entry.password || '');
        await setDoc(
          doc(db, 'vault_items', itemId),
          stripUndefined({
            id: itemId,
            orgId: activeOrgId,
            folderId: targetFolderId,
            scope: 'team',
            sharedWithUids: [currentUser.uid],
            title: (entry.title || 'Untitled').slice(0, 140),
            username: (entry.username || '').slice(0, 160),
            url: entry.url?.slice(0, 400) || undefined,
            notes: entry.notes?.slice(0, 2000) || undefined,
            encryptedPassword: cipher,
            totpSecret: entry.totpSecret?.slice(0, 256) || undefined,
            ownerId: currentUser.uid,
            passwordStrength: evaluatePasswordStrength(entry.password || ''),
            createdAt: now,
            updatedAt: now,
          })
        );
        importedCount++;
      }

      await logAudit('import_kdbx', `นำเข้าฐานข้อมูล KeePass จำนวน ${importedCount} บัญชี`);
      setParsedEntries(null);
      setKdbxFile(null);
      setKdbxMasterPw('');
      setShowKeePassModal(false);
    } catch (err) {
      setKdbxError(err instanceof Error ? err.message : 'นำเข้าข้อมูลไม่สำเร็จ');
    } finally {
      setKdbxBusy(false);
    }
  };

  const handleExportKeePass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kdbxMasterPw) return;
    setKdbxBusy(true);
    setKdbxError('');
    try {
      const targetFolders =
        selectedFolderId === 'all'
          ? folders
          : folders.filter((f) => f.id === selectedFolderId);

      const exportPayload = [];
      for (const f of targetFolders) {
        const fItems = items.filter((i) => i.folderId === f.id);
        const decryptedItems = [];
        for (const item of fItems) {
          const pw = await decryptViaServer(item.encryptedPassword);
          decryptedItems.push({
            title: item.title,
            username: item.username,
            password: pw,
            url: item.url,
            notes: item.notes,
            totpSecret: item.totpSecret,
          });
        }
        exportPayload.push({ folderName: f.name, items: decryptedItems });
      }

      const blob = await exportKeePassFile(exportPayload, kdbxMasterPw, exportFormat);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `changemakers-vault-${new Date().toISOString().slice(0, 10)}.${exportFormat}`;
      a.click();
      URL.revokeObjectURL(url);

      await logAudit(
        'export_kdbx',
        `ส่งออกฐานข้อมูล KeePass (.${exportFormat}) จำนวน ${targetFolders.length} โฟลเดอร์`
      );
      setKdbxMasterPw('');
      setShowKeePassModal(false);
    } catch (err) {
      setKdbxError(err instanceof Error ? err.message : 'ส่งออกไฟล์ KeePass ไม่สำเร็จ');
    } finally {
      setKdbxBusy(false);
    }
  };

  const personalFolders = folders.filter((f) => f.scope === 'personal');
  const teamFolders = folders.filter((f) => f.scope === 'team');

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-24 md:pb-12">
      {/* Top Vault Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            คลังรหัสผ่านองค์กร · {activeOrg?.name || 'Change makers'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            เข้ารหัส AES-256-GCM ฝั่งเซิร์ฟเวอร์ · บันทึก Audit Log ทุกการเปิดดูและคัดลอก
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl max-w-full overflow-x-auto">
            <button
              type="button"
              onClick={() => setViewTab('items')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${
                viewTab === 'items'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              รหัสผ่าน ({items.length})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('audit')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${
                viewTab === 'audit'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Audit Log ({auditLogs.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setKdbxError('');
              setKdbxStatus('');
              setShowKeePassModal(true);
            }}
            className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform duration-150"
          >
            <FileArchive className="w-3.5 h-3.5" />
            KeePass (.kdbx) Import/Export
          </button>

          <button
            type="button"
            onClick={openNewItemModal}
            className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform duration-150"
          >
            <Plus className="w-3.5 h-3.5" />
            เพิ่มรหัสผ่าน
          </button>
        </div>
      </div>

      {vaultError && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {vaultError}
        </div>
      )}

      {clipboardCountdown > 0 && (
        <div className="p-3 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 text-xs text-teal-800 dark:text-teal-200 flex flex-wrap items-center justify-between gap-2">
          <span>คัดลอกข้อมูลลงคลิปบอร์ดและบันทึก Audit Log แล้ว</span>
          <span className="font-mono-tabular font-semibold">
            ล้างคลิปบอร์ดอัตโนมัติใน {clipboardCountdown} วิ
          </span>
        </div>
      )}

      {viewTab === 'items' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Folder Sidebar */}
          <aside className="lg:col-span-4 xl:col-span-3 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-500">โฟลเดอร์และคอลเลกชัน</h2>
                <button
                  type="button"
                  onClick={() => setShowNewFolder((v) => !v)}
                  className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  สร้างโฟลเดอร์
                </button>
              </div>

              {showNewFolder && (
                <form onSubmit={handleCreateFolder} className="space-y-2 pt-1">
                  <input
                    type="text"
                    required
                    value={folderName}
                    onChange={(e) => setFolderName(e.target.value)}
                    placeholder="ชื่อโฟลเดอร์ใหม่..."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <select
                    value={folderScope}
                    onChange={(e) => setFolderScope(e.target.value as 'personal' | 'team')}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="team">โฟลเดอร์ทีมงาน (Shared)</option>
                    <option value="personal">โฟลเดอร์ส่วนตัว (Personal)</option>
                  </select>
                  <button
                    type="submit"
                    className="w-full py-2 rounded-lg bg-blue-600 text-white text-xs font-medium"
                  >
                    บันทึกโฟลเดอร์
                  </button>
                </form>
              )}

              <button
                type="button"
                onClick={() => setSelectedFolderId('all')}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium transition-colors ${
                  selectedFolderId === 'all'
                    ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span>ทั้งหมดที่เข้าถึงได้</span>
                <span className="font-mono-tabular">{items.length}</span>
              </button>

              <div className="space-y-1">
                <p className="px-2 text-[11px] font-medium text-slate-400">คอลเลกชันทีมงาน</p>
                {teamFolders.map((f) => (
                  <div key={f.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSelectedFolderId(f.id)}
                      className={`flex-1 flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                        selectedFolderId === f.id
                          ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 truncate">
                        <Folder className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{f.name}</span>
                        {!canWriteFolder(f) && (
                          <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 shrink-0">
                            · อ่านเท่านั้น
                          </span>
                        )}
                      </span>
                      <span className="font-mono-tabular">
                        {items.filter((i) => i.folderId === f.id).length}
                      </span>
                    </button>
                    {canManageFolderShare(f) && (
                      <button
                        type="button"
                        onClick={() => setShareFolder(f)}
                        title="ตั้งค่าสิทธิ์แบบ Passbolt"
                        className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="space-y-1">
                <p className="px-2 text-[11px] font-medium text-slate-400">ส่วนตัว (Personal)</p>
                {personalFolders.map((f) => (
                  <div key={f.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSelectedFolderId(f.id)}
                      className={`flex-1 flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                        selectedFolderId === f.id
                          ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 truncate">
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{f.name}</span>
                      </span>
                      <span className="font-mono-tabular">
                        {items.filter((i) => i.folderId === f.id).length}
                      </span>
                    </button>
                    {canManageFolderShare(f) && (
                      <button
                        type="button"
                        onClick={() => setShareFolder(f)}
                        title="แชร์โฟลเดอร์ให้ทีม"
                        className="p-2 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                {personalFolders.length === 0 && (
                  <p className="px-3 text-xs text-slate-400">ยังไม่มีโฟลเดอร์ส่วนตัว</p>
                )}
              </div>
            </div>
          </aside>

          {/* Credential Items Main */}
          <div className="lg:col-span-8 xl:col-span-9 space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชื่อบัญชี, ชื่อผู้ใช้ หรือ URL..."
                className="w-full pl-10 pr-4 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
              />
            </div>

            <div className="space-y-3">
              {visibleItems.map((item) => {
                const revealed = revealedMap[item.id];
                const totp = totpMap[item.id];
                const itemFolder = folders.find((f) => f.id === item.folderId);
                const folderNameMatch = itemFolder?.name || 'Vault';
                const isWritable =
                  userRole === 'admin' ||
                  item.ownerId === currentUser.uid ||
                  (itemFolder ? canWriteFolder(itemFolder) : false);

                return (
                  <div
                    key={item.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span>{folderNameMatch}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.scope === 'team' ? 'แชร์ทีมงาน' : 'ส่วนตัว'}</span>
                          {!isWritable && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-amber-600 font-medium">Read-only</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              item.passwordStrength === 'strong'
                                ? 'text-teal-700 dark:text-teal-400 font-medium'
                                : item.passwordStrength === 'weak'
                                ? 'text-red-600 font-medium'
                                : 'text-amber-600'
                            }
                          >
                            ความปลอดภัย:{' '}
                            {item.passwordStrength === 'strong'
                              ? 'แข็งแรง'
                              : item.passwordStrength === 'weak'
                              ? 'ควรเปลี่ยน'
                              : 'ปานกลาง'}
                          </span>
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {item.title}
                        </h3>
                        {item.url && (
                          <p className="text-xs font-mono text-blue-600 truncate">{item.url}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleRevealToggle(item)}
                          className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-[0.98] transition-transform duration-150"
                        >
                          {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          {revealed ? 'ซ่อน' : 'เปิดดู'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopyField(item, 'password')}
                          className="min-h-[44px] sm:min-h-[40px] px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform duration-150"
                        >
                          {copiedLabel === `${item.id}:password` ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          คัดลอกรหัส
                        </button>
                        {isWritable && (
                          <>
                            <button
                              type="button"
                              onClick={() => void openEditItemModal(item)}
                              aria-label="แก้ไขบัญชี"
                              className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteItem(item)}
                              aria-label="ลบบัญชี"
                              className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-slate-400 block">ชื่อผู้ใช้ / อีเมล</span>
                          <span className="font-mono text-slate-800 dark:text-slate-200 select-all break-all">
                            {item.username || '-'}
                          </span>
                        </div>
                        {item.username && (
                          <button
                            type="button"
                            onClick={() => void handleCopyField(item, 'username', item.username)}
                            title="คัดลอกชื่อผู้ใช้"
                            aria-label="คัดลอกชื่อผู้ใช้"
                            className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-blue-600 hover:bg-white dark:hover:bg-slate-700 shrink-0"
                          >
                            {copiedLabel === `${item.id}:username` ? (
                              <Check className="w-3.5 h-3.5 text-teal-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                        <span className="text-slate-400 block">รหัสผ่าน</span>
                        <span className="font-mono text-slate-900 dark:text-slate-100 select-all break-all">
                          {revealed || '••••••••••••••'}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <span className="text-slate-400 block">รหัส 2FA (TOTP)</span>
                          {totp ? (
                            <div className="flex items-center gap-2 font-mono-tabular">
                              <span className="text-sm font-bold text-blue-600 dark:text-blue-400">{totp.code}</span>
                              <span className="text-slate-500">{totp.remainingSec}s</span>
                            </div>
                          ) : (
                            <span className="text-slate-400">ไม่ได้ตั้งค่า</span>
                          )}
                        </div>
                        {totp && (
                          <button
                            type="button"
                            onClick={() => void handleCopyField(item, 'totp', totp.code)}
                            title="คัดลอกรหัส 2FA"
                            aria-label="คัดลอกรหัส 2FA"
                            className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-blue-600 hover:bg-white dark:hover:bg-slate-700 shrink-0"
                          >
                            {copiedLabel === `${item.id}:totp` ? (
                              <Check className="w-3.5 h-3.5 text-teal-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {item.notes && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">{item.notes}</p>
                    )}
                  </div>
                );
              })}

              {visibleItems.length === 0 && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
                  <p className="text-sm text-slate-500">
                    ไม่พบรายการบัญชีในโฟลเดอร์นี้
                  </p>
                  <button
                    type="button"
                    onClick={openNewItemModal}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium"
                  >
                    เพิ่มรหัสผ่านแรก
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Audit Log Responsive Card List */
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              บันทึกประวัติการใช้งานคลังรหัสผ่าน (Immutable Audit Log)
            </h2>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {auditLogs.map((log) => (
              <div
                key={log.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {log.actorName}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-medium text-blue-600">{log.action}</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 break-words">
                    {log.detail || log.itemTitle || '-'}
                  </p>
                </div>
                <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                  {formatDateTimeDDMMYYYY(log.createdAt)}
                </span>
              </div>
            ))}
            {auditLogs.length === 0 && (
              <p className="px-4 py-10 text-center text-xs text-slate-500">
                ยังไม่มีบันทึกการใช้งานในองค์กรนี้
              </p>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Credential Modal */}
      {showItemModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-base font-semibold min-w-0">
                {editingItem ? `แก้ไขบัญชี: ${editingItem.title}` : 'เพิ่มรหัสผ่านเข้าคลังองค์กร'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setEditingItem(null);
                  setShowItemModal(false);
                }}
                aria-label="ปิดหน้าต่างบัญชี"
                className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveItem} className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">โฟลเดอร์จัดเก็บ</label>
                <select
                  required
                  value={itemFolderId}
                  onChange={(e) => setItemFolderId(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {writableFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.scope === 'team' ? 'ทีม' : 'ส่วนตัว'})
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                required
                value={itemTitle}
                onChange={(e) => setItemTitle(e.target.value)}
                placeholder="ชื่อบัญชี (เช่น TikTok Official, Canva Pro)"
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <input
                type="text"
                value={itemUsername}
                onChange={(e) => setItemUsername(e.target.value)}
                placeholder="Username / Email"
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <div className="flex items-center gap-2 min-w-0">
                <input
                  type="text"
                  required
                  value={itemPassword}
                  onChange={(e) => setItemPassword(e.target.value)}
                  placeholder="Password"
                  className="flex-1 min-w-0 min-h-[44px] px-3 py-2 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <button
                  type="button"
                  onClick={() => setItemPassword(generateStrongPassword(18))}
                  className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  สุ่มรหัส
                </button>
              </div>
              <input
                type="url"
                value={itemUrl}
                onChange={(e) => setItemUrl(e.target.value)}
                placeholder="URL เว็บไซต์ (https://...)"
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <input
                type="text"
                value={itemTotp}
                onChange={(e) => setItemTotp(e.target.value)}
                placeholder="2FA TOTP Secret Key (Base32 เช่น JBSWY3DPEHPK3PXP)"
                className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <textarea
                rows={2}
                value={itemNotes}
                onChange={(e) => setItemNotes(e.target.value)}
                placeholder="หมายเหตุการใช้งาน..."
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <button
                type="submit"
                disabled={savingItem}
                className="w-full min-h-[44px] py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
              >
                {savingItem
                  ? 'กำลังเข้ารหัสและบันทึก...'
                  : editingItem
                  ? 'บันทึกการแก้ไข'
                  : 'เข้ารหัสและบันทึก'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Passbolt Share Folder Modal */}
      {shareFolder && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-blue-600" />
                <h3 className="text-base font-semibold">
                  จัดการสิทธิ์โฟลเดอร์: {shareFolder.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShareFolder(null)}
                aria-label="ปิดหน้าต่างแชร์โฟลเดอร์"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleGrantShare} className="flex flex-col gap-2.5">
              <select
                required
                value={shareUid}
                onChange={(e) => setShareUid(e.target.value)}
                className="w-full min-w-0 min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">เลือกสมาชิกในองค์กร ({activeOrg?.name || 'องค์กร'})...</option>
                {orgMembers.map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {m.displayName || m.email || m.uid} ({m.role})
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2 min-w-0">
                <select
                  value={shareAccess}
                  onChange={(e) => setShareAccess(e.target.value as VaultPermission['access'])}
                  className="flex-1 min-w-0 min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="read">Can Read (ดูและคัดลอกเท่านั้น)</option>
                  <option value="update">Can Update (เพิ่ม/แก้ไขรหัสได้)</option>
                  <option value="owner">Owner (จัดการสิทธิ์แชร์ได้)</option>
                </select>
                <button
                  type="submit"
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium"
                >
                  เพิ่มสิทธิ์
                </button>
              </div>
            </form>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-3 max-h-60 overflow-y-auto">
              <p className="text-xs font-medium text-slate-500 pb-2">สมาชิกที่มีสิทธิ์ปัจจุบัน</p>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {folderPerms.map((p) => (
                  <div
                    key={p.uid}
                    className="flex items-center justify-between gap-2 text-xs py-2.5"
                  >
                    <div className="min-w-0">
                      <span className="font-medium block truncate text-slate-900 dark:text-slate-100">
                        {p.displayName || p.uid}
                      </span>
                      <span className="font-mono text-blue-600 dark:text-blue-400">{p.access}</span>
                    </div>
                    {p.uid !== shareFolder.ownerId && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeShare(p)}
                        className="min-h-[44px] sm:min-h-[36px] px-3 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-[11px] font-medium hover:bg-red-50 dark:hover:bg-red-950/30 shrink-0"
                      >
                        ถอดสิทธิ์
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {folderPerms.length === 0 && (
                <p className="text-xs text-slate-400 py-2">
                  เปิดให้ทีมงานในองค์กรตามค่าเริ่มต้นของคอลเลกชัน
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* KeePass (.kdbx / XML) Import & Export Modal */}
      {showKeePassModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <FileArchive className="w-5 h-5 text-blue-600 shrink-0" />
                <h3 className="text-base font-semibold">
                  นำเข้า / ส่งออกฐานข้อมูล KeePass (.kdbx / .xml)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowKeePassModal(false)}
                aria-label="ปิดหน้าต่าง KeePass"
                className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setKdbxTab('import');
                  setKdbxError('');
                }}
                className={`flex-1 min-h-[44px] sm:min-h-[38px] px-3 py-2 text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                  kdbxTab === 'import'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                Import จาก KeePass
              </button>
              <button
                type="button"
                onClick={() => {
                  setKdbxTab('export');
                  setKdbxError('');
                }}
                className={`flex-1 min-h-[44px] sm:min-h-[38px] px-3 py-2 text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                  kdbxTab === 'export'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Download className="w-3.5 h-3.5" />
                Export เป็น KeePass
              </button>
            </div>

            {kdbxTab === 'import' ? (
              <form onSubmit={handleParseKeePass} className="space-y-3.5">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  รองรับไฟล์ฐานข้อมูล KeePass มาตรฐาน (.kdbx v3/v4 และ .xml) โดยจะแปลง Group
                  เป็นโฟลเดอร์ในเว็บจัดเก็บแอคเคาท์ (Vault) และเข้ารหัสรหัสผ่านทั้งหมดก่อนบันทึกลงฐานข้อมูลที่เข้ารหัส (Firebase Firestore)
                </p>
                <input
                  type="file"
                  accept=".kdbx,.xml"
                  required
                  onChange={(e) => {
                    setKdbxFile(e.target.files?.[0] || null);
                    setParsedEntries(null);
                  }}
                  className="w-full text-xs file:mr-3 file:min-h-[40px] file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-blue-50 dark:file:bg-blue-950/50 file:text-blue-700 dark:file:text-blue-300"
                />
                <input
                  type="password"
                  required
                  value={kdbxMasterPw}
                  onChange={(e) => setKdbxMasterPw(e.target.value)}
                  placeholder="กรอก Master Password ของไฟล์ KeePass"
                  className="w-full min-h-[44px] px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <button
                  type="submit"
                  disabled={kdbxBusy}
                  className="w-full min-h-[44px] py-2.5 rounded-xl border border-blue-600 dark:border-blue-500 text-blue-600 dark:text-blue-400 text-xs font-medium hover:bg-blue-50 dark:hover:bg-blue-950/30"
                >
                  {kdbxBusy ? 'กำลังถอดรหัสไฟล์...' : 'ตรวจสอบและอ่านรายการจากไฟล์'}
                </button>

                {parsedEntries && (
                  <div className="p-3.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 space-y-2.5">
                    <p className="text-xs font-medium text-teal-800 dark:text-teal-200">{kdbxStatus}</p>
                    <div className="max-h-36 overflow-y-auto space-y-1 text-xs text-teal-900 dark:text-teal-100">
                      {parsedEntries.slice(0, 15).map((e, idx) => (
                        <div key={idx} className="truncate">
                          [{e.groupName}] {e.title} ({e.username || 'no-user'})
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={kdbxBusy}
                      onClick={() => void handleConfirmKeePassImport()}
                      className="w-full min-h-[44px] py-2.5 rounded-xl bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 active:scale-[0.98] transition-all duration-150"
                    >
                      ยืนยันนำเข้า {parsedEntries.length} รายการเข้าเว็บจัดเก็บแอคเคาท์ (Vault)
                    </button>
                  </div>
                )}
              </form>
            ) : (
              <form onSubmit={handleExportKeePass} className="space-y-3.5">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  ส่งออกโฟลเดอร์ที่เลือกเป็นไฟล์ KeePass (.kdbx หรือ .xml) เพื่อนำไปเปิดใน KeePassXC /
                  KeePass 2.x แบบออฟไลน์ได้ทันที
                </p>
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as 'kdbx' | 'xml')}
                  className="w-full min-h-[44px] px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="kdbx">KeePass 2.x Database (.kdbx)</option>
                  <option value="xml">KeePass XML (.xml)</option>
                </select>
                <input
                  type="password"
                  required
                  minLength={4}
                  value={kdbxMasterPw}
                  onChange={(e) => setKdbxMasterPw(e.target.value)}
                  placeholder="ตั้ง Master Password สำหรับล็อกไฟล์ส่งออก"
                  className="w-full min-h-[44px] px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <button
                  type="submit"
                  disabled={kdbxBusy}
                  className="w-full min-h-[44px] py-2.5 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 active:scale-[0.98] transition-all duration-150"
                >
                  {kdbxBusy ? 'กำลังสร้างไฟล์ .kdbx...' : 'ดาวน์โหลดไฟล์ KeePass'}
                </button>
              </form>
            )}

            {kdbxError && (
              <p className="text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg p-2.5">
                {kdbxError}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
