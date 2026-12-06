/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Building2,
  Check,
  ChevronDown,
  ClipboardList,
  Home,
  Kanban,
  Lock,
  LogIn,
  LogOut,
  Moon,
  Plus,
  Sun,
  UserPlus,
  X,
} from 'lucide-react';
import { AuthModal } from './components/AuthModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HubApp } from './components/HubApp';
import { PortalApp } from './components/PortalApp';
import { VaultApp } from './components/VaultApp';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  stripUndefined,
} from './lib/firebase';
import {
  DEFAULT_ORG_ID,
  STARTER_ARTICLES,
  STARTER_CAMPAIGNS,
  STARTER_ORG,
  STARTER_PROJECTS,
  STARTER_TASKS,
  STARTER_THREADS,
  STARTER_VAULT_FOLDERS,
  STARTER_VAULT_ITEMS,
} from './lib/seedData';
import { needsCampaignCountReconciliation } from './lib/campaignStats';
import type {
  AppKey,
  AuthProviderType,
  Campaign,
  CampaignRegistration,
  OrgInvite,
  OrgMember,
  OrgRoleType,
  Organization,
  UserPublic,
} from './types';

const ADMIN_EMAIL = 'suntisuk.changemaker@gmail.com';

interface JoinedOrgEntry {
  org: Organization;
  member: OrgMember;
}

async function bootstrapStarterDataIfNeeded(uid: string, displayName: string, email: string) {
  const now = new Date().toISOString();

  // Ensure default main organization exists
  const mainOrgRef = doc(db, 'organizations', DEFAULT_ORG_ID);
  const mainOrgSnap = await getDoc(mainOrgRef);
  if (!mainOrgSnap.exists()) {
    await setDoc(
      mainOrgRef,
      stripUndefined({
        ...STARTER_ORG,
        ownerUid: uid,
        createdAt: now,
        updatedAt: now,
      })
    );
  }

  const mainMemberRef = doc(db, 'organizations', DEFAULT_ORG_ID, 'members', uid);
  const mainMemberSnap = await getDoc(mainMemberRef);
  if (!mainMemberSnap.exists()) {
    await setDoc(
      mainMemberRef,
      stripUndefined({
        uid,
        orgId: DEFAULT_ORG_ID,
        orgName: STARTER_ORG.name,
        role: 'admin',
        displayName,
        email: email || undefined,
        joinedVia: 'owner',
        joinedAt: now,
      })
    );
  }

  const projCheck = await getDocs(query(collection(db, 'projects'), limit(1)));
  if (projCheck.empty) {
    const projBatch = writeBatch(db);
    for (const p of STARTER_PROJECTS) {
      projBatch.set(
        doc(db, 'projects', p.id),
        stripUndefined({
          id: p.id,
          orgId: DEFAULT_ORG_ID,
          title: p.title,
          description: p.description,
          category: p.category,
          status: p.status,
          ownerId: uid,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        })
      );
    }
    await projBatch.commit();

    const subBatch = writeBatch(db);
    for (const p of STARTER_PROJECTS) {
      subBatch.set(
        doc(db, 'projects', p.id, 'members', uid),
        stripUndefined({
          uid,
          role: 'owner',
          addedAt: now,
        })
      );
    }
    for (const t of STARTER_TASKS) {
      subBatch.set(
        doc(db, 'projects', t.projectId, 'tasks', t.id),
        stripUndefined({
          id: t.id,
          projectId: t.projectId,
          title: t.title,
          description: t.description,
          status: t.status,
          priority: t.priority,
          assigneeName: t.assigneeName,
          dueDate: t.dueDate,
          createdBy: uid,
          createdAt: t.createdAt,
          updatedAt: t.updatedAt,
        })
      );
    }
    for (const th of STARTER_THREADS) {
      subBatch.set(
        doc(db, 'threads', th.id),
        stripUndefined({
          id: th.id,
          orgId: DEFAULT_ORG_ID,
          projectId: th.projectId,
          title: th.title,
          body: th.body,
          category: th.category,
          linkedTaskId: th.linkedTaskId,
          authorId: uid,
          authorName: th.authorName,
          replyCount: th.replyCount,
          pinned: Boolean(th.pinned),
          createdAt: th.createdAt,
          updatedAt: th.updatedAt,
        })
      );
    }
    await subBatch.commit();
  }

  const campCheck = await getDocs(query(collection(db, 'campaigns'), limit(1)));
  if (campCheck.empty) {
    const campBatch = writeBatch(db);
    for (const c of STARTER_CAMPAIGNS) {
      campBatch.set(
        doc(db, 'campaigns', c.id),
        stripUndefined({
          id: c.id,
          orgId: DEFAULT_ORG_ID,
          sourceProjectId: c.sourceProjectId,
          type: c.type || 'event',
          title: c.title,
          summary: c.summary,
          content: c.content,
          coverImage: c.coverImage,
          category: c.category,
          eventDate: c.eventDate,
          startAt: c.startAt,
          endAt: c.endAt,
          eventStartAt: c.eventStartAt,
          eventStartAtMs: c.eventStartAtMs,
          location: c.location,
          pricingType: c.pricingType,
          feeAmount: c.feeAmount,
          promptPayId: c.promptPayId,
          capacityMode: c.capacityMode,
          maxParticipants: c.maxParticipants,
          confirmedCount: c.confirmedCount,
          checkedInCount: c.checkedInCount ?? 0,
          activeHoldCount: c.activeHoldCount,
          status: c.status,
          calendarSyncStatus: c.calendarSyncStatus || 'pending',
          createdBy: uid,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
        })
      );
    }
    await campBatch.commit();
  } else {
    // Reconcile starter campaigns so applicant/attendee counts match real registrations
    for (const starter of STARTER_CAMPAIGNS) {
      const starterRef = doc(db, 'campaigns', starter.id);
      const starterSnap = await getDoc(starterRef);
      if (!starterSnap.exists()) continue;
      const regsSnap = await getDocs(collection(db, 'campaigns', starter.id, 'registrations'));
      const regs = regsSnap.docs.map((d) => d.data() as CampaignRegistration);
      const campData = starterSnap.data() as Campaign;
      const diff = needsCampaignCountReconciliation(campData, regs);
      if (diff.needsSync || campData.checkedInCount === undefined) {
        await updateDoc(starterRef, {
          confirmedCount: diff.nextConfirmedCount,
          checkedInCount: diff.nextCheckedInCount,
          updatedAt: now,
        });
      }
    }
  }

  const artCheck = await getDocs(query(collection(db, 'articles'), limit(1)));
  if (artCheck.empty) {
    const artBatch = writeBatch(db);
    for (const a of STARTER_ARTICLES) {
      artBatch.set(
        doc(db, 'articles', a.id),
        stripUndefined({
          id: a.id,
          orgId: DEFAULT_ORG_ID,
          sourceProjectId: a.sourceProjectId,
          articleType: a.articleType,
          title: a.title,
          excerpt: a.excerpt,
          content: a.content,
          coverImage: a.coverImage,
          category: a.category,
          authorId: uid,
          authorName: a.authorName,
          published: a.published,
          status: a.status || (a.published ? 'published' : 'draft'),
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
        })
      );
    }
    await artBatch.commit();
  }

  const vaultCheck = await getDocs(
    query(collection(db, 'vault_folders'), where('scope', '==', 'team'), limit(1))
  );
  if (vaultCheck.empty) {
    const folderBatch = writeBatch(db);
    for (const vf of STARTER_VAULT_FOLDERS) {
      folderBatch.set(
        doc(db, 'vault_folders', vf.id),
        stripUndefined({
          id: vf.id,
          orgId: DEFAULT_ORG_ID,
          name: vf.name,
          scope: vf.scope,
          ownerId: uid,
          sharedWithUids: vf.sharedWithUids || [],
          description: vf.description,
          createdAt: vf.createdAt,
        })
      );
    }
    await folderBatch.commit();

    const itemBatch = writeBatch(db);
    for (const vi of STARTER_VAULT_ITEMS) {
      itemBatch.set(
        doc(db, 'vault_items', vi.id),
        stripUndefined({
          id: vi.id,
          orgId: DEFAULT_ORG_ID,
          folderId: vi.folderId,
          scope: vi.scope,
          sharedWithUids: vi.sharedWithUids || [],
          title: vi.title,
          username: vi.username,
          url: vi.url,
          notes: vi.notes,
          encryptedPassword: vi.encryptedPassword,
          totpSecret: vi.totpSecret,
          ownerId: uid,
          passwordStrength: vi.passwordStrength || 'strong',
          createdAt: vi.createdAt,
          updatedAt: vi.updatedAt,
        })
      );
    }
    await itemBatch.commit();
  }
}

function detectAuthProvider(user: FirebaseUser): AuthProviderType {
  const providerIds = user.providerData.map((p) => p.providerId);
  if (providerIds.some((id) => id.includes('line'))) return 'line';
  if (providerIds.includes('google.com')) return 'google';
  return 'email';
}

function resolveAppFromLocation(): AppKey {
  if (typeof window === 'undefined') return 'portal';
  const hostname = window.location.hostname.toLowerCase();
  const pathname = window.location.pathname.toLowerCase();

  if (hostname.startsWith('hub.')) return 'hub';
  if (hostname.startsWith('vault.')) return 'vault';

  if (pathname === '/hub' || pathname.startsWith('/hub/')) return 'hub';
  if (pathname === '/vault' || pathname.startsWith('/vault/')) return 'vault';

  return 'portal';
}

function resolveJoinCodeFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/join\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

function isSubdomainRouted(): boolean {
  if (typeof window === 'undefined') return false;
  const hostname = window.location.hostname.toLowerCase();
  return hostname.startsWith('hub.') || hostname.startsWith('vault.');
}

export default function App() {
  const [activeApp, setActiveApp] = useState<AppKey>(() => resolveAppFromLocation());
  const [hubRequestedTab, setHubRequestedTab] = useState<'registrations' | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('tab') === 'registrations' ? 'registrations' : null;
  });
  const [joinInviteCode, setJoinInviteCode] = useState<string | null>(() =>
    resolveJoinCodeFromLocation()
  );

  const [darkMode, setDarkMode] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserPublic | null>(null);
  const [userEmail, setUserEmail] = useState('');
  const [userRole, setUserRole] = useState<OrgRoleType>('public');
  const [primaryOrgId, setPrimaryOrgId] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // Multi-Org State & Org Switcher Dropdown
  const [joinedOrgs, setJoinedOrgs] = useState<JoinedOrgEntry[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string>(DEFAULT_ORG_ID);
  const [orgDropdownOpen, setOrgDropdownOpen] = useState(false);
  const orgDropdownRef = useRef<HTMLDivElement | null>(null);

  // Create Primary Org Modal (1 Person = 1 Primary Org)
  const [showCreateOrgModal, setShowCreateOrgModal] = useState(false);
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgDesc, setNewOrgDesc] = useState('');
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [createOrgError, setCreateOrgError] = useState('');

  // Auto-Invite Join Card State (/join/{inviteCode})
  const [inviteDoc, setInviteDoc] = useState<OrgInvite | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [joiningInvite, setJoiningInvite] = useState(false);

  const syncLocationState = useCallback(() => {
    setActiveApp(resolveAppFromLocation());
    setJoinInviteCode(resolveJoinCodeFromLocation());
    const params = new URLSearchParams(window.location.search);
    setHubRequestedTab(params.get('tab') === 'registrations' ? 'registrations' : null);
  }, []);

  useEffect(() => {
    window.addEventListener('popstate', syncLocationState);
    return () => window.removeEventListener('popstate', syncLocationState);
  }, [syncLocationState]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    if (!orgDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (orgDropdownRef.current && !orgDropdownRef.current.contains(e.target as Node)) {
        setOrgDropdownOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOrgDropdownOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [orgDropdownOpen]);

  // Auth & Profile Listener
  useEffect(() => {
    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (!fbUser || fbUser.isAnonymous) {
        setCurrentUser(null);
        setUserEmail('');
        setUserRole('public');
        setPrimaryOrgId(null);
        setJoinedOrgs([]);
        setActiveOrgId(DEFAULT_ORG_ID);
        setAuthReady(true);
        return;
      }

      const now = new Date().toISOString();
      const provider = detectAuthProvider(fbUser);
      const displayName = (
        fbUser.displayName ||
        fbUser.email?.split('@')[0] ||
        'สมาชิก Change makers'
      ).slice(0, 100);
      const safeEmail = fbUser.email ? fbUser.email.slice(0, 160) : '';
      const safePhoto =
        typeof fbUser.photoURL === 'string' && fbUser.photoURL.length <= 500
          ? fbUser.photoURL
          : undefined;

      try {
        const pubRef = doc(db, 'users_public', fbUser.uid);
        const pubSnap = await getDoc(pubRef);
        const existingPrimary = pubSnap.exists()
          ? (pubSnap.data().primaryOrgId as string | null | undefined) ?? null
          : null;

        const publicProfile: UserPublic = {
          uid: fbUser.uid,
          displayName,
          ...(safePhoto ? { photoURL: safePhoto } : {}),
          primaryOrgId: existingPrimary,
          authProvider: provider,
          updatedAt: now,
        };

        setCurrentUser(publicProfile);
        setUserEmail(safeEmail);
        setPrimaryOrgId(existingPrimary);

        await setDoc(
          pubRef,
          stripUndefined({
            uid: fbUser.uid,
            displayName,
            photoURL: safePhoto,
            primaryOrgId: existingPrimary,
            authProvider: provider,
            updatedAt: now,
          })
        );

        await setDoc(
          doc(db, 'users_private', fbUser.uid),
          stripUndefined({
            uid: fbUser.uid,
            email: safeEmail || undefined,
            updatedAt: now,
          }),
          { merge: true }
        );

        const isBootstrappedAdmin =
          safeEmail.toLowerCase() === ADMIN_EMAIL && Boolean(fbUser.emailVerified);

        const roleRef = doc(db, 'org_roles', fbUser.uid);
        const roleSnap = await getDoc(roleRef);

        if (isBootstrappedAdmin) {
          if (!roleSnap.exists() || roleSnap.data().role !== 'admin') {
            await setDoc(
              roleRef,
              stripUndefined({
                uid: fbUser.uid,
                role: 'admin',
                displayName,
                email: safeEmail,
                updatedAt: now,
              })
            );
          }
          setUserRole('admin');
          await bootstrapStarterDataIfNeeded(fbUser.uid, displayName, safeEmail);
        } else if (roleSnap.exists()) {
          const loadedRole = (roleSnap.data().role as OrgRoleType) || 'public';
          setUserRole(loadedRole);
          // Ensure non-public main-org staff appear in main org members if not already added
          if (loadedRole !== 'public') {
            const mainMemberRef = doc(db, 'organizations', DEFAULT_ORG_ID, 'members', fbUser.uid);
            const mainMemberSnap = await getDoc(mainMemberRef);
            if (!mainMemberSnap.exists() && loadedRole !== 'admin') {
              // No-op: member record can be synced by lead/admin; main role still works
            }
          }
        } else {
          await setDoc(
            roleRef,
            stripUndefined({
              uid: fbUser.uid,
              role: 'public',
              displayName,
              email: safeEmail || undefined,
              updatedAt: now,
            })
          );
          setUserRole('public');
        }
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, `users/${fbUser.uid}`);
        } catch (logged) {
          console.error('Auth profile sync note:', logged);
        }
      } finally {
        if (active) setAuthReady(true);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Listen to user's primaryOrgId live
  useEffect(() => {
    if (!currentUser) return;
    const unsub = onSnapshot(
      doc(db, 'users_public', currentUser.uid),
      (snap) => {
        if (snap.exists()) {
          const pOrg = (snap.data().primaryOrgId as string | null | undefined) ?? null;
          setPrimaryOrgId(pOrg);
        }
      },
      () => {}
    );
    return () => unsub();
  }, [currentUser]);

  // Listen to all organizations the current user belongs to (Multi-Org Membership)
  useEffect(() => {
    if (!currentUser) {
      setJoinedOrgs([]);
      return;
    }

    const q = query(collectionGroup(db, 'members'), where('uid', '==', currentUser.uid));
    const unsub = onSnapshot(
      q,
      async (snap) => {
        const orgMemberships = snap.docs
          .filter((d) => d.ref.parent.parent?.parent.id === 'organizations')
          .map((d) => d.data() as OrgMember);

        const entries: JoinedOrgEntry[] = [];
        for (const member of orgMemberships) {
          try {
            const orgSnap = await getDoc(doc(db, 'organizations', member.orgId));
            if (orgSnap.exists()) {
              entries.push({
                org: { ...(orgSnap.data() as Organization), id: orgSnap.id },
                member,
              });
            } else {
              entries.push({
                org: {
                  id: member.orgId,
                  name: member.orgName || member.orgId,
                  ownerUid: member.uid,
                  createdAt: member.joinedAt,
                  updatedAt: member.joinedAt,
                },
                member,
              });
            }
          } catch {
            // Skip unreadable org
          }
        }

        // Ensure default org appears if user has global staff/editor role in org_roles
        if (
          userRole !== 'public' &&
          !entries.some((e) => e.org.id === DEFAULT_ORG_ID)
        ) {
          try {
            const mainSnap = await getDoc(doc(db, 'organizations', DEFAULT_ORG_ID));
            const fallbackOrg = mainSnap.exists()
              ? ({ ...(mainSnap.data() as Organization), id: mainSnap.id } as Organization)
              : STARTER_ORG;
            entries.unshift({
              org: fallbackOrg,
              member: {
                uid: currentUser.uid,
                orgId: DEFAULT_ORG_ID,
                orgName: fallbackOrg.name,
                role: userRole,
                displayName: currentUser.displayName,
                joinedVia: 'direct_add',
                joinedAt: currentUser.updatedAt,
              },
            });
          } catch {
            entries.unshift({
              org: STARTER_ORG,
              member: {
                uid: currentUser.uid,
                orgId: DEFAULT_ORG_ID,
                orgName: STARTER_ORG.name,
                role: userRole,
                displayName: currentUser.displayName,
                joinedVia: 'direct_add',
                joinedAt: currentUser.updatedAt,
              },
            });
          }
        }

        // Sort Primary Org first, then Main Org, then alphabetical
        entries.sort((a, b) => {
          if (a.org.id === primaryOrgId) return -1;
          if (b.org.id === primaryOrgId) return 1;
          if (a.org.id === DEFAULT_ORG_ID) return -1;
          if (b.org.id === DEFAULT_ORG_ID) return 1;
          return a.org.name.localeCompare(b.org.name);
        });

        setJoinedOrgs(entries);
        if (entries.length > 0) {
          setActiveOrgId((prev) =>
            entries.some((e) => e.org.id === prev) ? prev : entries[0].org.id
          );
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'organizations/*/members');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => unsub();
  }, [currentUser, userRole, primaryOrgId]);

  // Load invite metadata when visiting /join/{inviteCode}
  useEffect(() => {
    if (!joinInviteCode || !currentUser) {
      setInviteDoc(null);
      setInviteError('');
      return;
    }

    let active = true;
    setInviteLoading(true);
    setInviteError('');

    getDoc(doc(db, 'org_invites', joinInviteCode))
      .then((snap) => {
        if (!active) return;
        if (!snap.exists()) {
          setInviteError('ไม่พบลิงก์เชิญนี้ หรือรหัสเชิญไม่ถูกต้อง');
          setInviteDoc(null);
          return;
        }
        const data = snap.data() as OrgInvite;
        if (!data.isActive) {
          setInviteError('ลิงก์เชิญนี้ถูกปิดใช้งานแล้ว');
          setInviteDoc(null);
          return;
        }
        if (data.expiresAt && Date.parse(data.expiresAt) < Date.now()) {
          setInviteError('ลิงก์เชิญนี้หมดอายุแล้ว กรุณาขอลิงก์ใหม่จากหัวหน้าองค์กร');
          setInviteDoc(null);
          return;
        }
        setInviteDoc(data);
      })
      .catch((err) => {
        if (active) {
          setInviteError(
            err instanceof Error ? err.message : 'ไม่สามารถตรวจสอบลิงก์เชิญได้'
          );
        }
      })
      .finally(() => {
        if (active) setInviteLoading(false);
      });

    return () => {
      active = false;
    };
  }, [joinInviteCode, currentUser]);

  const activeOrgEntry = useMemo(
    () => joinedOrgs.find((e) => e.org.id === activeOrgId) || null,
    [joinedOrgs, activeOrgId]
  );

  const effectiveRole: OrgRoleType = useMemo(() => {
    if (!currentUser) return 'public';
    if (activeOrgEntry) {
      if (activeOrgEntry.org.id === DEFAULT_ORG_ID && userRole === 'admin') {
        return 'admin';
      }
      return activeOrgEntry.member.role;
    }
    return userRole;
  }, [currentUser, activeOrgEntry, userRole]);

  const navigateTo = (app: AppKey, options?: { tab?: 'registrations' | null }) => {
    setJoinInviteCode(null);
    if (!isSubdomainRouted()) {
      const targetPath =
        app === 'portal'
          ? '/'
          : app === 'hub'
          ? options?.tab === 'registrations'
            ? '/hub?tab=registrations'
            : '/hub'
          : '/vault';
      if (`${window.location.pathname}${window.location.search}` !== targetPath) {
        window.history.pushState(null, '', targetPath);
      }
    }
    setActiveApp(app);
    setHubRequestedTab(options?.tab ?? null);
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleCreatePrimaryOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !newOrgName.trim()) return;
    if (primaryOrgId) {
      setCreateOrgError('บัญชีของคุณมีองค์กรหลักอยู่แล้ว (1 คนสร้าง Primary Org ได้ 1 แห่งเท่านั้น)');
      return;
    }

    setCreatingOrg(true);
    setCreateOrgError('');
    const newOrgId = `org_${Date.now()}`;
    const now = new Date().toISOString();
    const cleanName = newOrgName.trim().slice(0, 120);
    const cleanDesc = newOrgDesc.trim().slice(0, 500);

    try {
      await runTransaction(db, async (tx) => {
        const pubRef = doc(db, 'users_public', currentUser.uid);
        const pubSnap = await tx.get(pubRef);
        if (pubSnap.exists() && pubSnap.data().primaryOrgId) {
          throw new Error('บัญชีของคุณมีองค์กรหลักอยู่แล้ว (1 คนสร้างได้ 1 แห่งเท่านั้น)');
        }

        const roleRef = doc(db, 'org_roles', currentUser.uid);
        const roleSnap = await tx.get(roleRef);

        tx.set(
          doc(db, 'organizations', newOrgId),
          stripUndefined({
            id: newOrgId,
            name: cleanName,
            description: cleanDesc || undefined,
            ownerUid: currentUser.uid,
            googleCalendarId: 'primary',
            createdAt: now,
            updatedAt: now,
          })
        );

        tx.set(
          doc(db, 'organizations', newOrgId, 'members', currentUser.uid),
          stripUndefined({
            uid: currentUser.uid,
            orgId: newOrgId,
            orgName: cleanName,
            role: 'admin',
            displayName: currentUser.displayName,
            email: userEmail || undefined,
            joinedVia: 'owner',
            joinedAt: now,
          })
        );

        tx.update(pubRef, {
          primaryOrgId: newOrgId,
          updatedAt: now,
        });

        if (roleSnap.exists() && roleSnap.data().role === 'public') {
          tx.update(roleRef, {
            role: 'member',
            updatedAt: now,
          });
        }
      });

      setPrimaryOrgId(newOrgId);
      setActiveOrgId(newOrgId);
      if (userRole === 'public') setUserRole('member');
      setNewOrgName('');
      setNewOrgDesc('');
      setShowCreateOrgModal(false);
      navigateTo('hub');
    } catch (err) {
      setCreateOrgError(
        err instanceof Error ? err.message : 'ไม่สามารถสร้างองค์กรหลักได้'
      );
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleJoinViaInvite = async () => {
    if (!currentUser || !inviteDoc || !joinInviteCode) return;
    setJoiningInvite(true);
    setInviteError('');
    const now = new Date().toISOString();

    try {
      await runTransaction(db, async (tx) => {
        const memberRef = doc(
          db,
          'organizations',
          inviteDoc.orgId,
          'members',
          currentUser.uid
        );
        const existingMember = await tx.get(memberRef);
        const roleRef = doc(db, 'org_roles', currentUser.uid);
        const roleSnap = await tx.get(roleRef);

        if (!existingMember.exists()) {
          tx.set(
            memberRef,
            stripUndefined({
              uid: currentUser.uid,
              orgId: inviteDoc.orgId,
              orgName: inviteDoc.orgName,
              role: inviteDoc.defaultRole || 'member',
              displayName: currentUser.displayName,
              email: userEmail || undefined,
              joinedVia: 'invite_link',
              inviteCode: joinInviteCode,
              joinedAt: now,
            })
          );
        }

        if (roleSnap.exists() && roleSnap.data().role === 'public') {
          tx.update(roleRef, {
            role: 'member',
            inviteCode: joinInviteCode,
            updatedAt: now,
          });
        }
      });

      setActiveOrgId(inviteDoc.orgId);
      if (userRole === 'public') setUserRole('member');
      setJoinInviteCode(null);
      window.history.pushState(null, '', '/hub');
      setActiveApp('hub');
    } catch (err) {
      setInviteError(
        err instanceof Error ? err.message : 'ไม่สามารถเข้าร่วมองค์กรได้'
      );
    } finally {
      setJoiningInvite(false);
    }
  };

  const initials = currentUser?.displayName
    ? currentUser.displayName.trim().slice(0, 2).toUpperCase()
    : 'CH';

  return (
    <ErrorBoundary>
      <div className="min-h-screen w-full overflow-x-clip flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
        {/* Top Sticky Bar (48px mobile / 56px desktop — within 15% mobile sticky cap) */}
        <header className="sticky top-0 z-30 h-12 md:h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
          <div className="max-w-7xl mx-auto h-full px-2.5 sm:px-6 flex items-center justify-between gap-2 md:gap-6">
            {/* Left: Brand & Org Switcher Dropdown */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1 md:flex-initial">
              <button
                type="button"
                onClick={() => navigateTo('portal')}
                className="text-sm sm:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 min-h-[44px] inline-flex items-center"
              >
                Change makers
              </button>

              {currentUser && (
                <div ref={orgDropdownRef} className="relative min-w-0 flex-1 max-w-[140px] sm:max-w-[220px]">
                  <button
                    type="button"
                    onClick={() => setOrgDropdownOpen((o) => !o)}
                    aria-expanded={orgDropdownOpen}
                    aria-label="สลับองค์กร"
                    className="w-full min-w-0 min-h-[40px] px-2 sm:px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 sm:gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors duration-150"
                  >
                    <Building2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span className="truncate flex-1 text-left">
                      {activeOrgEntry?.org.name || 'เลือกองค์กร'}
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>

                  {orgDropdownOpen && (
                    <div className="fixed inset-x-3 top-[52px] md:top-full md:inset-x-auto md:left-0 md:mt-1.5 md:absolute z-50 md:w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-lg p-2 space-y-1.5">
                      <p className="px-2.5 pt-1 text-[11px] font-medium text-slate-500">
                        องค์กรของคุณ ({joinedOrgs.length})
                      </p>

                      <div className="max-h-56 overflow-y-auto space-y-1">
                        {joinedOrgs.map((entry) => {
                          const isSelected = entry.org.id === activeOrgId;
                          const isPrimary = entry.org.id === primaryOrgId;
                          return (
                            <button
                              key={entry.org.id}
                              type="button"
                              onClick={() => {
                                setActiveOrgId(entry.org.id);
                                setOrgDropdownOpen(false);
                              }}
                              className={`w-full min-h-[44px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 transition-colors ${
                                isSelected
                                  ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold truncate">
                                  {entry.org.name}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                  {entry.member.role}
                                  {isPrimary ? ' · องค์กรหลัก' : ''}
                                </p>
                              </div>
                              {isSelected && <Check className="w-4 h-4 shrink-0" />}
                            </button>
                          );
                        })}

                        {joinedOrgs.length === 0 && (
                          <p className="px-2.5 py-2 text-xs text-slate-400">
                            ยังไม่ได้สังกัดองค์กรภายใน
                          </p>
                        )}
                      </div>

                      <div className="border-t border-slate-100 dark:border-slate-800 pt-1.5">
                        {!primaryOrgId ? (
                          <button
                            type="button"
                            onClick={() => {
                              setOrgDropdownOpen(false);
                              setCreateOrgError('');
                              setShowCreateOrgModal(true);
                            }}
                            className="w-full min-h-[44px] px-2.5 py-2 rounded-xl text-xs font-medium text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 flex items-center gap-2"
                          >
                            <Plus className="w-4 h-4" />
                            สร้างองค์กรหลักของฉัน (1 แห่ง)
                          </button>
                        ) : (
                          <p className="px-2.5 py-1.5 text-[11px] text-slate-400">
                            ใช้สิทธิ์สร้าง Primary Org แล้ว (1 คน 1 องค์กร)
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Desktop Primary Navigation — Clean Typographic Links */}
            <nav className="hidden md:flex items-center gap-5 lg:gap-7" aria-label="เมนูหลัก">
              <button
                type="button"
                onClick={() => navigateTo('portal')}
                title="เว็บข่าว (Portal)"
                className={`min-h-[44px] px-1 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors duration-150 ${
                  activeApp === 'portal' && !joinInviteCode
                    ? 'border-blue-600 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <Home className="w-3.5 h-3.5" />
                <span>เว็บข่าว</span>
                <span className="hidden xl:inline">(Portal)</span>
              </button>
              <button
                type="button"
                onClick={() => navigateTo('hub', { tab: null })}
                title="เว็บบริหารกลุ่ม (Org)"
                className={`min-h-[44px] px-1 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors duration-150 ${
                  activeApp === 'hub' && hubRequestedTab !== 'registrations'
                    ? 'border-blue-600 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <Kanban className="w-3.5 h-3.5" />
                <span>เว็บบริหารกลุ่ม</span>
                <span className="hidden xl:inline">(Org)</span>
              </button>
              <button
                type="button"
                onClick={() => navigateTo('hub', { tab: 'registrations' })}
                title="เช็กอินหน้างาน — เว็บบริหารกลุ่ม (Org)"
                className={`min-h-[44px] px-1 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors duration-150 ${
                  activeApp === 'hub' && hubRequestedTab === 'registrations'
                    ? 'border-blue-600 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" />
                เช็กอิน
              </button>
              <button
                type="button"
                onClick={() => navigateTo('vault')}
                title="เว็บจัดเก็บแอคเคาท์ (Vault)"
                className={`min-h-[44px] px-1 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors duration-150 ${
                  activeApp === 'vault'
                    ? 'border-blue-600 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                <span>จัดเก็บแอคเคาท์</span>
                <span className="hidden xl:inline">(Vault)</span>
              </button>
            </nav>

            {/* Right: Theme Toggle & Avatar / Login */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label="สลับโหมดสี"
                className="min-h-[40px] min-w-[40px] sm:min-h-[44px] sm:min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              {!authReady ? (
                <span className="text-xs text-slate-400 whitespace-nowrap">กำลังตรวจสอบ...</span>
              ) : currentUser ? (
                <button
                  type="button"
                  onClick={handleSignOut}
                  title={`ออกจากระบบ (${currentUser.displayName} · ${effectiveRole})`}
                  className="min-h-[40px] sm:min-h-[44px] pl-1 sm:pl-1.5 pr-2 sm:pr-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0"
                >
                  {currentUser.photoURL ? (
                    <img
                      src={currentUser.photoURL}
                      alt={currentUser.displayName}
                      referrerPolicy="no-referrer"
                      className="w-7 h-7 rounded-full object-cover"
                    />
                  ) : (
                    <span className="w-7 h-7 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center">
                      {initials}
                    </span>
                  )}
                  <span className="hidden sm:inline max-w-[100px] truncate">
                    {currentUser.displayName}
                  </span>
                  <span className="hidden sm:inline text-blue-600">{effectiveRole}</span>
                  <LogOut className="w-3.5 h-3.5 text-slate-400" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="min-h-[40px] sm:min-h-[44px] px-2.5 sm:px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  เข้าสู่ระบบ
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Auto-Invite Join Page (/join/{inviteCode}) */}
        {joinInviteCode ? (
          <main className="flex-1 flex items-center justify-center px-4 py-10 pb-24 md:pb-12">
            <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center shrink-0">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                    คำเชิญเข้าร่วมองค์กร
                  </h1>
                  <p className="text-xs text-slate-500 font-mono">รหัสเชิญ: {joinInviteCode}</p>
                </div>
              </div>

              {!currentUser ? (
                <div className="space-y-4">
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    กรุณาเข้าสู่ระบบด้วย LINE, Google หรือ Email เพื่อตอบรับคำเชิญเข้าร่วมองค์กรอัตโนมัติ (องค์กรหลักเดิมของคุณจะยังคงอยู่ตามเดิม)
                  </p>
                  <button
                    type="button"
                    onClick={() => setAuthModalOpen(true)}
                    className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
                  >
                    เข้าสู่ระบบเพื่อเข้าร่วมองค์กร
                  </button>
                </div>
              ) : inviteLoading ? (
                <p className="text-sm text-slate-500">กำลังตรวจสอบลิงก์เชิญ...</p>
              ) : inviteError ? (
                <div className="space-y-4">
                  <p className="text-sm text-red-600 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-3">
                    {inviteError}
                  </p>
                  <button
                    type="button"
                    onClick={() => navigateTo('portal')}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium"
                  >
                    กลับหน้าแรก
                  </button>
                </div>
              ) : inviteDoc ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5">
                    <p className="text-xs text-slate-500">ชื่อองค์กร</p>
                    <p className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {inviteDoc.orgName}
                    </p>
                    <p className="text-xs text-slate-500">
                      บทบาทที่ได้รับ: <span className="font-mono font-semibold">{inviteDoc.defaultRole}</span> · คงองค์กรหลักเดิมไว้
                    </p>
                  </div>
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      disabled={joiningInvite}
                      onClick={() => void handleJoinViaInvite()}
                      className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
                    >
                      {joiningInvite ? 'กำลังเข้าร่วม...' : 'ยืนยันเข้าร่วมองค์กรทันที'}
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateTo('portal')}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
                    >
                      ยกเลิก
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </main>
        ) : (
          /* Active App Viewport */
          <main className="flex-1 pb-[68px] md:pb-0">
            {activeApp === 'portal' && (
              <PortalApp
                currentUser={currentUser}
                userEmail={userEmail}
                userRole={effectiveRole}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {activeApp === 'hub' && (
              <HubApp
                currentUser={currentUser}
                userRole={effectiveRole}
                userEmail={userEmail}
                activeOrgId={activeOrgId}
                activeOrg={activeOrgEntry?.org || null}
                primaryOrgId={primaryOrgId}
                requestedTab={hubRequestedTab}
                onClearRequestedTab={() => setHubRequestedTab(null)}
                onOpenCreatePrimaryOrg={() => {
                  setCreateOrgError('');
                  setShowCreateOrgModal(true);
                }}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {activeApp === 'vault' && (
              <VaultApp
                currentUser={currentUser}
                userRole={effectiveRole}
                activeOrgId={activeOrgId}
                activeOrg={activeOrgEntry?.org || null}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
          </main>
        )}

        {/* Mobile Bottom Nav Bar (56px / h-14) — 4 Tabs */}
        <nav
          aria-label="แถบนำทางล่าง"
          className="md:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 px-1"
        >
          {[
            {
              id: 'portal',
              label: 'เว็บข่าว',
              ariaLabel: 'เว็บข่าว (Portal)',
              icon: Home,
              active: activeApp === 'portal' && !joinInviteCode,
              onClick: () => navigateTo('portal'),
            },
            {
              id: 'hub',
              label: 'บริหารกลุ่ม',
              ariaLabel: 'เว็บบริหารกลุ่ม (Org)',
              icon: Kanban,
              active: activeApp === 'hub' && hubRequestedTab !== 'registrations',
              onClick: () => navigateTo('hub', { tab: null }),
            },
            {
              id: 'checkin',
              label: 'เช็กอิน',
              ariaLabel: 'เช็กอินหน้างาน (Org)',
              icon: ClipboardList,
              active: activeApp === 'hub' && hubRequestedTab === 'registrations',
              onClick: () => navigateTo('hub', { tab: 'registrations' }),
            },
            {
              id: 'vault',
              label: 'แอคเคาท์',
              ariaLabel: 'เว็บจัดเก็บแอคเคาท์ (Vault)',
              icon: Lock,
              active: activeApp === 'vault',
              onClick: () => navigateTo('vault'),
            },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                aria-label={tab.ariaLabel}
                onClick={tab.onClick}
                className={`min-h-[44px] min-w-0 px-1 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                  tab.active
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5 shrink-0" />
                <span className="truncate max-w-full">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Create Primary Org Modal (1 Person = 1 Primary Org) */}
        {showCreateOrgModal && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4">
            <div className="w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    สร้างองค์กรหลักของคุณ (1 บัญชี / 1 แห่ง)
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    คุณจะเป็น Admin ขององค์กรนี้ และสามารถสร้างลิงก์เชิญเพื่อนร่วมทีมเข้ามาทำงานร่วมกันได้
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateOrgModal(false)}
                  aria-label="ปิด"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleCreatePrimaryOrg} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    ชื่อองค์กร / กลุ่มอาสา <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={newOrgName}
                    onChange={(e) => setNewOrgName(e.target.value)}
                    placeholder="เช่น เครือข่ายเยาวชนเพื่อเมืองสะอาด"
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    คำอธิบายสั้นๆ (ไม่บังคับ)
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={newOrgDesc}
                    onChange={(e) => setNewOrgDesc(e.target.value)}
                    placeholder="บทบาทหรือพื้นที่ทำงานขององค์กร"
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                {createOrgError && (
                  <p className="text-xs text-red-600 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-2.5">
                    {createOrgError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={creatingOrg || Boolean(primaryOrgId)}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
                >
                  {creatingOrg ? 'กำลังสร้างองค์กร...' : 'ยืนยันสร้างองค์กรหลัก'}
                </button>
              </form>
            </div>
          </div>
        )}

        <AuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} />
      </div>
    </ErrorBoundary>
  );
}
