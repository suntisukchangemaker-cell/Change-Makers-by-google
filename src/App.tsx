/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  Building2,
  Calendar,
  Check,
  ChevronDown,
  FileText,
  FolderKanban,
  Hash,
  Home,
  Lock,
  LogIn,
  LogOut,
  Moon,
  Newspaper,
  Plus,
  Sun,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { hasCalendarPromptDismissedLocally, readUserPrivate } from './lib/googleClient';
import { formatOrgRoleThai } from './lib/roleLabels';
import { ErrorBoundary } from './components/ErrorBoundary';
import { NewsWeb } from './components/NewsWeb';

const CmsBoardsView = lazy(() =>
  import('./components/CmsBoardsView').then((m) => ({ default: m.CmsBoardsView }))
);
const CmsPostsView = lazy(() =>
  import('./components/CmsPostsView').then((m) => ({ default: m.CmsPostsView }))
);
const HubProjectsView = lazy(() =>
  import('./components/HubProjectsView').then((m) => ({ default: m.HubProjectsView }))
);
const MiceWorkspace = lazy(() =>
  import('./components/MiceWorkspace').then((m) => ({ default: m.MiceWorkspace }))
);
const MyEventsPage = lazy(() =>
  import('./components/MyEventsPage').then((m) => ({ default: m.MyEventsPage }))
);
const VaultWorkspace = lazy(() =>
  import('./components/VaultWorkspace').then((m) => ({ default: m.VaultWorkspace }))
);
const AuthModal = lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const UserProfileModal = lazy(() =>
  import('./components/UserProfileModal').then((m) => ({ default: m.UserProfileModal }))
);
const GoogleCalendarSection = lazy(() =>
  import('./components/GoogleSettingsSections').then((m) => ({
    default: m.GoogleCalendarSection,
  }))
);
const GoogleDriveSection = lazy(() =>
  import('./components/GoogleSettingsSections').then((m) => ({
    default: m.GoogleDriveSection,
  }))
);
const GoogleCalendarSignupPrompt = lazy(() =>
  import('./components/GoogleSettingsSections').then((m) => ({
    default: m.GoogleCalendarSignupPrompt,
  }))
);
import {
  auth,
  db,
  stripUndefined,
} from './lib/firebase';
import {
  DEFAULT_ORG_ID,
  STARTER_EVENTS,
  STARTER_ORG,
  STARTER_ORG_TAGS,
  STARTER_POSTS,
  ensureStarterPlatformData,
} from './lib/seedData';
import type {
  AppRouteSection,
  AuthProviderType,
  Board,
  CivicEvent,
  OrgInvite,
  OrgMember,
  OrgRoleType,
  OrgTag,
  OrgCategory,
  Organization,
  Post,
  Project,
  ProjectTask,
  UserPublic,
} from './types';

const ADMIN_EMAIL = 'suntisuk.changemaker@gmail.com';

type HubTabKey = 'boards' | 'posts' | 'events' | 'projects' | 'team';

interface JoinedOrgEntry {
  org: Organization;
  member: OrgMember;
}

interface ParsedLocation {
  section: AppRouteSection;
  newsSlug: string | null;
  newsCat: string;
  newsTag: string;
  newsQuery: string;
  eventId: string | null;
  eventPass: boolean;
  hubTab: HubTabKey;
  joinInviteCode: string | null;
}

function normalizeRole(role?: string | null): OrgRoleType {
  if (role === 'member' || role === 'editor' || role === 'lead' || role === 'admin') {
    return role;
  }
  return 'web_member';
}

function detectAuthProvider(user: FirebaseUser): AuthProviderType {
  const providerIds = user.providerData.map((p) => p.providerId);
  if (providerIds.some((id) => id.includes('line'))) return 'line';
  if (providerIds.includes('google.com')) return 'google';
  return 'email';
}

// A malformed percent-escape (e.g. "/news/%E0%A4%A") makes decodeURIComponent throw
// and used to crash the whole app. Keep the raw segment instead of failing.
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseLocation(): ParsedLocation {
  if (typeof window === 'undefined') {
    return {
      section: 'news',
      newsSlug: null,
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: null,
      eventPass: false,
      hubTab: 'boards',
      joinInviteCode: null,
    };
  }

  const hostname = window.location.hostname.toLowerCase();
  const pathname = window.location.pathname;
  const lowerPath = pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);

  const joinMatch = pathname.match(/^\/join\/([a-zA-Z0-9_-]+)/);
  if (joinMatch) {
    return {
      section: 'news',
      newsSlug: null,
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: null,
      eventPass: false,
      hubTab: 'boards',
      joinInviteCode: joinMatch[1],
    };
  }

  if (hostname.startsWith('vault.') && (lowerPath === '/' || lowerPath === '')) {
    return {
      section: 'vault',
      newsSlug: null,
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: null,
      eventPass: false,
      hubTab: 'boards',
      joinInviteCode: null,
    };
  }

  if (hostname.startsWith('hub.') && (lowerPath === '/' || lowerPath === '')) {
    return {
      section: 'hub',
      newsSlug: null,
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: null,
      eventPass: false,
      hubTab: 'boards',
      joinInviteCode: null,
    };
  }

  if (lowerPath === '/vault' || lowerPath.startsWith('/vault/')) {
    return {
      section: 'vault',
      newsSlug: null,
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: null,
      eventPass: false,
      hubTab: 'boards',
      joinInviteCode: null,
    };
  }

  if (lowerPath === '/hub/events' || lowerPath.startsWith('/hub/events/')) {
    return {
      section: 'hub',
      newsSlug: null,
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: null,
      eventPass: false,
      hubTab: 'events',
      joinInviteCode: null,
    };
  }

  if (lowerPath === '/hub' || lowerPath.startsWith('/hub/')) {
    const rawTab = params.get('tab');
    const segment = lowerPath.replace(/^\/hub\/?/, '').split('/')[0];
    const pathTab: HubTabKey | null =
      segment === 'posts' ||
      segment === 'events' ||
      segment === 'projects' ||
      segment === 'team' ||
      segment === 'boards'
        ? (segment as HubTabKey)
        : null;
    const hubTab: HubTabKey =
      rawTab === 'posts' ||
      rawTab === 'events' ||
      rawTab === 'projects' ||
      rawTab === 'team' ||
      rawTab === 'boards'
        ? rawTab
        : pathTab || 'boards';
    return {
      section: 'hub',
      newsSlug: null,
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: null,
      eventPass: false,
      hubTab,
      joinInviteCode: null,
    };
  }

  if (
    lowerPath === '/my-events' ||
    lowerPath === '/my-events/' ||
    lowerPath === '/events/mine' ||
    lowerPath === '/events/mine/'
  ) {
    return {
      section: 'my-events',
      newsSlug: null,
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: null,
      eventPass: false,
      hubTab: 'boards',
      joinInviteCode: null,
    };
  }

  const eventPassMatch = pathname.match(/^\/events\/([^/]+)\/pass\/?$/);
  if (eventPassMatch) {
    return {
      section: 'events',
      newsSlug: null,
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: safeDecode(eventPassMatch[1]),
      eventPass: true,
      hubTab: 'boards',
      joinInviteCode: null,
    };
  }

  const eventDetailMatch = pathname.match(/^\/events\/([^/]+)\/?$/);
  if (eventDetailMatch) {
    return {
      section: 'events',
      newsSlug: null,
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: safeDecode(eventDetailMatch[1]),
      eventPass: false,
      hubTab: 'boards',
      joinInviteCode: null,
    };
  }

  if (lowerPath === '/events' || lowerPath.startsWith('/events/')) {
    return {
      section: 'events',
      newsSlug: null,
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: null,
      eventPass: false,
      hubTab: 'boards',
      joinInviteCode: null,
    };
  }

  const articleMatch = pathname.match(/^\/news\/([^/]+)\/?$/);
  if (articleMatch) {
    return {
      section: 'news',
      newsSlug: safeDecode(articleMatch[1]),
      newsCat: '',
      newsTag: '',
      newsQuery: '',
      eventId: null,
      eventPass: false,
      hubTab: 'boards',
      joinInviteCode: null,
    };
  }

  return {
    section: 'news',
    newsSlug: null,
    newsCat: params.get('cat') || '',
    newsTag: params.get('tag') || '',
    newsQuery: params.get('q') || '',
    eventId: null,
    eventPass: false,
    hubTab: 'boards',
    joinInviteCode: null,
  };
}

export default function App() {
  const [route, setRoute] = useState<ParsedLocation>(() => parseLocation());
  const [darkMode, setDarkMode] = useState(false);

  // Auth & Profile State
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserPublic | null>(null);
  const [userEmail, setUserEmail] = useState('');
  const [globalRole, setGlobalRole] = useState<OrgRoleType>('web_member');
  const [primaryOrgId, setPrimaryOrgId] = useState<string | null>(null);

  // Auth / Reauth Modal & Return-to-URL
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authReauthOnly, setAuthReauthOnly] = useState(false);
  const [reauthSuccessNonce, setReauthSuccessNonce] = useState(0);
  const [pendingReturnPath, setPendingReturnPath] = useState<string | null>(null);

  // Multi-Org State
  const [joinedOrgs, setJoinedOrgs] = useState<JoinedOrgEntry[]>([]);
  const [orgsLoaded, setOrgsLoaded] = useState(false);
  const [activeOrgId, setActiveOrgId] = useState<string>('');
  const [orgDropdownOpen, setOrgDropdownOpen] = useState(false);
  const orgDropdownRef = useRef<HTMLDivElement | null>(null);

  // User menu (avatar dropdown) & profile settings popup
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);

  // Google Calendar connect prompt shown once right after signup/sign-in
  // (Members Portal and above) when no calendar is connected yet.
  const [showCalendarSignupPrompt, setShowCalendarSignupPrompt] = useState(false);
  const calendarPromptCheckedRef = useRef<Set<string>>(new Set());

  // Create Primary Org Modal (1 Person = 1 Primary Org)
  const [showCreateOrgModal, setShowCreateOrgModal] = useState(false);
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgDesc, setNewOrgDesc] = useState('');
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [createOrgError, setCreateOrgError] = useState('');

  // Auto-Invite (/join/{inviteCode})
  const [inviteDoc, setInviteDoc] = useState<OrgInvite | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [joiningInvite, setJoiningInvite] = useState(false);

  // Shared 4-System Live Data State
  const [postsMap, setPostsMap] = useState<Record<string, Post>>({});
  const [postsLoaded, setPostsLoaded] = useState(false);
  const [postsError, setPostsError] = useState<string | null>(null);
  const [postsRetryKey, setPostsRetryKey] = useState(0);

  const [eventsMap, setEventsMap] = useState<Record<string, CivicEvent>>({});
  const [eventsLoaded, setEventsLoaded] = useState(false);

  const [orgTags, setOrgTags] = useState<OrgTag[]>([]);
  const [orgCategories, setOrgCategories] = useState<OrgCategory[]>([]);
  const [orgProjects, setOrgProjects] = useState<Project[]>([]);
  const [orgTasks, setOrgTasks] = useState<ProjectTask[]>([]);
  const [orgMembers, setOrgMembers] = useState<OrgMember[]>([]);
  const [orgInvites, setOrgInvites] = useState<OrgInvite[]>([]);

  const syncLocationState = useCallback(() => {
    setRoute(parseLocation());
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

  useEffect(() => {
    if (!userMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUserMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [userMenuOpen]);

  const navigateToPath = useCallback((targetPath: string, options?: { replace?: boolean }) => {
    const currentFull = `${window.location.pathname}${window.location.search}`;
    if (currentFull !== targetPath) {
      if (options?.replace) {
        window.history.replaceState(null, '', targetPath);
      } else {
        window.history.pushState(null, '', targetPath);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setRoute(parseLocation());
  }, []);

  const handleRequireLogin = useCallback((returnPath?: string) => {
    const fallback = `${window.location.pathname}${window.location.search}`;
    setPendingReturnPath(returnPath || fallback);
    setAuthReauthOnly(false);
    setAuthModalOpen(true);
  }, []);

  const handleRequireReauth = useCallback(() => {
    setAuthReauthOnly(true);
    setAuthModalOpen(true);
  }, []);

  // Auth & Profile Listener
  useEffect(() => {
    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (!fbUser || fbUser.isAnonymous) {
        setCurrentUser(null);
        setUserEmail('');
        setGlobalRole('web_member');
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
        const existingData = pubSnap.exists()
          ? (pubSnap.data() as unknown as Record<string, unknown>)
          : {};
        const existingPrimary =
          (existingData.primaryOrgId as string | null | undefined) ?? null;

        // Never overwrite a name/photo the user set in profile settings:
        // login sync only refreshes provider-derived values when the user
        // has not customised them, and merges instead of replacing the doc
        // (replacing used to erase department and every profile field).
        const existingDisplayName =
          typeof existingData.displayName === 'string' && existingData.displayName.trim()
            ? existingData.displayName.slice(0, 100)
            : null;
        const effectiveDisplayName =
          existingData.displayNameIsCustom === true && existingDisplayName
            ? existingDisplayName
            : displayName;
        const keepCustomPhoto = existingData.photoIsCustom === true;
        const effectivePhoto = keepCustomPhoto
          ? typeof existingData.photoURL === 'string' && existingData.photoURL
            ? existingData.photoURL
            : undefined
          : safePhoto;

        const preserved: Record<string, unknown> = {};
        for (const key of ['salutation', 'customSalutation', 'firstName', 'middleName', 'lastName', 'department'] as const) {
          const v = existingData[key];
          if (typeof v === 'string' && v) preserved[key] = v;
        }
        if (existingData.displayNameIsCustom === true) preserved.displayNameIsCustom = true;
        if (keepCustomPhoto) preserved.photoIsCustom = true;

        const publicProfile: UserPublic = {
          ...(preserved as Partial<UserPublic>),
          uid: fbUser.uid,
          displayName: effectiveDisplayName,
          ...(effectivePhoto ? { photoURL: effectivePhoto } : {}),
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
            ...preserved,
            uid: fbUser.uid,
            displayName: effectiveDisplayName,
            photoURL: effectivePhoto,
            photoIsCustom: keepCustomPhoto ? true : undefined,
            primaryOrgId: existingPrimary,
            authProvider: provider,
            updatedAt: now,
          }),
          { merge: true }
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
                displayName: effectiveDisplayName,
                email: safeEmail,
                updatedAt: now,
              })
            );
          }

          await ensureStarterPlatformData(fbUser.uid, effectiveDisplayName);

          const mainMemberRef = doc(db, 'organizations', DEFAULT_ORG_ID, 'members', fbUser.uid);
          const mainMemberSnap = await getDoc(mainMemberRef);
          if (!mainMemberSnap.exists() || mainMemberSnap.data()?.role !== 'admin') {
            await setDoc(
              mainMemberRef,
              stripUndefined({
                uid: fbUser.uid,
                orgId: DEFAULT_ORG_ID,
                orgName: STARTER_ORG.name,
                role: 'admin',
                displayName,
                email: safeEmail || undefined,
                joinedVia: (mainMemberSnap.data()?.joinedVia as OrgMember['joinedVia']) || 'owner',
                joinedAt: (mainMemberSnap.data()?.joinedAt as string) || now,
              })
            ).catch(() => undefined);
          }

          setGlobalRole('admin');
        } else if (roleSnap.exists()) {
          setGlobalRole(normalizeRole(roleSnap.data().role as string | undefined));
        } else {
          await setDoc(
            roleRef,
            stripUndefined({
              uid: fbUser.uid,
              role: 'web_member',
              displayName,
              email: safeEmail || undefined,
              updatedAt: now,
            })
          );
          setGlobalRole('web_member');
        }
      } catch (err) {
        console.error('Auth profile sync warning:', err);
      } finally {
        if (active) setAuthReady(true);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Return-to-URL redirect after login
  useEffect(() => {
    if (currentUser && pendingReturnPath) {
      const target = pendingReturnPath;
      setPendingReturnPath(null);
      navigateToPath(target, { replace: true });
    }
  }, [currentUser, pendingReturnPath, navigateToPath]);

  // Live profile subscription: keeps header name/avatar and primaryOrgId
  // in sync when the user edits their profile in the settings popup.
  useEffect(() => {
    if (!currentUser) return;
    const unsub = onSnapshot(
      doc(db, 'users_public', currentUser.uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserPublic;
          setPrimaryOrgId(data.primaryOrgId ?? null);
          setCurrentUser((prev) => (prev ? { ...data, uid: prev.uid } : prev));
        }
      },
      () => undefined
    );
    return () => unsub();
    // Subscribe once per user id; profile edits arrive via the snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.uid]);

  // Calendar OAuth is asked from registration onward: every signed-in user
  // (Members Portal and above) who has not connected a calendar and has not
  // postponed sees the connect popup once per session, right after sign-in.
  // Google Drive consent is deliberately NOT asked here; it is requested at
  // the moment an Org Member actually uses a Drive feature.
  useEffect(() => {
    if (!currentUser || !authReady || authModalOpen || profileModalOpen) return;
    const uid = currentUser.uid;
    if (calendarPromptCheckedRef.current.has(uid)) return;
    calendarPromptCheckedRef.current.add(uid);
    let active = true;
    readUserPrivate(uid)
      .then((priv) => {
        if (
          active &&
          !priv?.googleCalendarId &&
          !priv?.googleCalendarPromptDismissedAt &&
          !hasCalendarPromptDismissedLocally(uid)
        ) {
          setShowCalendarSignupPrompt(true);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [currentUser?.uid, authReady, authModalOpen, profileModalOpen]);

  // Multi-org membership listener
  useEffect(() => {
    if (!currentUser) {
      setJoinedOrgs([]);
      setActiveOrgId('');
      setOrgsLoaded(true);
      return;
    }
    setOrgsLoaded(false);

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
                  activeBoardCount: 1,
                  vaultKeyVersion: 1,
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

        if (globalRole === 'admin' && !entries.some((e) => e.org.id === DEFAULT_ORG_ID)) {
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
                role: 'admin',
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
                role: 'admin',
                displayName: currentUser.displayName,
                joinedVia: 'direct_add',
                joinedAt: currentUser.updatedAt,
              },
            });
          }
        }

        entries.sort((a, b) => {
          if (a.org.id === primaryOrgId) return -1;
          if (b.org.id === primaryOrgId) return 1;
          if (a.org.id === DEFAULT_ORG_ID) return -1;
          if (b.org.id === DEFAULT_ORG_ID) return 1;
          return a.org.name.localeCompare(b.org.name);
        });

        setJoinedOrgs(entries);
        if (entries.length > 0) {
          const preferredDefault =
            entries.find((e) => e.org.id === primaryOrgId)?.org.id || entries[0].org.id;
          setActiveOrgId((prev) =>
            prev && entries.some((e) => e.org.id === prev) ? prev : preferredDefault
          );
        } else {
          setActiveOrgId('');
        }
        setOrgsLoaded(true);
      },
      () => setOrgsLoaded(true)
    );

    return () => unsub();
  }, [currentUser, globalRole, primaryOrgId]);

  const orgRoleMap = useMemo(() => {
    const map: Record<string, OrgRoleType> = {};
    for (const entry of joinedOrgs) {
      map[entry.org.id] =
        entry.org.id === DEFAULT_ORG_ID && globalRole === 'admin' ? 'admin' : entry.member.role;
    }
    return map;
  }, [joinedOrgs, globalRole]);

  const activeOrgEntry = useMemo(
    () => joinedOrgs.find((e) => e.org.id === activeOrgId) || null,
    [joinedOrgs, activeOrgId]
  );

  const activeOrg = activeOrgEntry?.org || null;

  const activeOrgRole: OrgRoleType | null = useMemo(() => {
    if (!currentUser) return null;
    if (!activeOrgEntry) return 'web_member';
    if (activeOrgEntry.org.id === DEFAULT_ORG_ID && globalRole === 'admin') return 'admin';
    return activeOrgEntry.member.role;
  }, [currentUser, activeOrgEntry, globalRole]);

  const isActiveOrgStaff = Boolean(
    currentUser &&
      activeOrg &&
      activeOrgRole &&
      activeOrgRole !== 'web_member'
  );

  // Scoped real-time subscriptions for Posts (matches firestore.rules allow list!)
  useEffect(() => {
    setPostsMap({});
    setPostsLoaded(false);
    setPostsError(null);

    const bucketDocs: Record<string, Post[]> = {};
    const syncMerged = () => {
      const merged: Record<string, Post> = {};
      for (const list of Object.values(bucketDocs)) {
        for (const p of list) {
          merged[p.id] = p;
        }
      }
      setPostsMap(merged);
      setPostsLoaded(true);
    };

    const unsubs: (() => void)[] = [];
    const registerQuery = (bucketKey: string, q: ReturnType<typeof query>) => {
      const unsub = onSnapshot(
        q,
        (snap) => {
          bucketDocs[bucketKey] = snap.docs.map((d) => ({
            ...(d.data() as Post),
            id: d.id,
          }));
          syncMerged();
        },
        (err) => {
          setPostsError(err instanceof Error ? err.message : 'ไม่สามารถโหลดบทความได้');
          setPostsLoaded(true);
        }
      );
      unsubs.push(unsub);
    };

    if (!currentUser) {
      registerQuery('public', query(collection(db, 'posts'), where('flowStage', '==', 'public'), limit(100)));
    } else {
      registerQuery(
        'portal',
        query(collection(db, 'posts'), where('flowStage', 'in', ['public', 'members_portal']), limit(100))
      );

      for (const entry of joinedOrgs) {
        const oId = entry.org.id;
        const role = orgRoleMap[oId] || entry.member.role;
        registerQuery(
          `org_${oId}`,
          query(
            collection(db, 'posts'),
            where('orgId', '==', oId),
            where('flowStage', '==', 'org_members'),
            limit(100)
          )
        );
        if (role === 'editor' || role === 'lead' || role === 'admin') {
          registerQuery(
            `draft_${oId}`,
            query(
              collection(db, 'posts'),
              where('orgId', '==', oId),
              where('flowStage', '==', 'draft'),
              limit(100)
            )
          );
        } else {
          registerQuery(
            `draft_${oId}_mine`,
            query(
              collection(db, 'posts'),
              where('orgId', '==', oId),
              where('flowStage', '==', 'draft'),
              where('authorUid', '==', currentUser.uid),
              limit(100)
            )
          );
        }
      }
    }

    return () => {
      for (const u of unsubs) u();
    };
  }, [currentUser, joinedOrgs, orgRoleMap, postsRetryKey]);

  // Scoped real-time subscriptions for Events (matches firestore.rules allow list!)
  useEffect(() => {
    setEventsMap({});
    setEventsLoaded(false);

    const bucketDocs: Record<string, CivicEvent[]> = {};
    const syncMerged = () => {
      const merged: Record<string, CivicEvent> = {};
      for (const list of Object.values(bucketDocs)) {
        for (const ev of list) {
          merged[ev.id] = ev;
        }
      }
      setEventsMap(merged);
      setEventsLoaded(true);
    };

    const unsubs: (() => void)[] = [];
    const registerQuery = (bucketKey: string, q: ReturnType<typeof query>) => {
      const unsub = onSnapshot(
        q,
        (snap) => {
          bucketDocs[bucketKey] = snap.docs.map((d) => ({
            ...(d.data() as CivicEvent),
            id: d.id,
          }));
          syncMerged();
        },
        () => {
          setEventsLoaded(true);
        }
      );
      unsubs.push(unsub);
    };

    if (!currentUser) {
      registerQuery('public', query(collection(db, 'events'), where('flowStage', '==', 'public'), limit(100)));
    } else {
      registerQuery(
        'portal',
        query(collection(db, 'events'), where('flowStage', 'in', ['public', 'members_portal']), limit(100))
      );

      for (const entry of joinedOrgs) {
        const oId = entry.org.id;
        const role = orgRoleMap[oId] || entry.member.role;
        registerQuery(
          `org_${oId}`,
          query(
            collection(db, 'events'),
            where('orgId', '==', oId),
            where('flowStage', '==', 'org_members'),
            limit(100)
          )
        );
        if (role === 'editor' || role === 'lead' || role === 'admin') {
          registerQuery(
            `draft_${oId}`,
            query(
              collection(db, 'events'),
              where('orgId', '==', oId),
              where('flowStage', '==', 'draft'),
              limit(100)
            )
          );
        } else {
          registerQuery(
            `draft_${oId}_mine`,
            query(
              collection(db, 'events'),
              where('orgId', '==', oId),
              where('flowStage', '==', 'draft'),
              where('createdByUid', '==', currentUser.uid),
              limit(100)
            )
          );
        }
      }
    }

    return () => {
      for (const u of unsubs) u();
    };
  }, [currentUser, joinedOrgs, orgRoleMap]);

  // Org-scoped Tags, Projects, Tasks, Members, Invites
  useEffect(() => {
    const targetOrgId = activeOrg?.id || DEFAULT_ORG_ID;
    const unsubTags = onSnapshot(
      query(collection(db, 'org_tags'), where('orgId', '==', targetOrgId), limit(100)),
      (snap) => {
        setOrgTags(snap.docs.map((d) => ({ ...(d.data() as OrgTag), id: d.id })));
      },
      () => setOrgTags([])
    );

    const unsubCategories = onSnapshot(
      query(collection(db, 'org_categories'), where('orgId', '==', targetOrgId), limit(100)),
      (snap) => {
        setOrgCategories(snap.docs.map((d) => ({ ...(d.data() as OrgCategory), id: d.id })));
      },
      () => setOrgCategories([])
    );

    if (!isActiveOrgStaff || !activeOrg) {
      setOrgProjects([]);
      setOrgTasks([]);
      setOrgMembers([]);
      setOrgInvites([]);
      return () => {
        unsubTags();
        unsubCategories();
      };
    }

    const unsubProjects = onSnapshot(
      query(collection(db, 'projects'), where('orgId', '==', activeOrg.id), limit(100)),
      (snap) => {
        setOrgProjects(snap.docs.map((d) => ({ ...(d.data() as Project), id: d.id })));
      },
      () => setOrgProjects([])
    );

    const unsubTasks = onSnapshot(
      query(collectionGroup(db, 'tasks'), where('orgId', '==', activeOrg.id), limit(200)),
      (snap) => {
        setOrgTasks(snap.docs.map((d) => ({ ...(d.data() as ProjectTask), id: d.id })));
      },
      () => setOrgTasks([])
    );

    const unsubMembers = onSnapshot(
      collection(db, 'organizations', activeOrg.id, 'members'),
      (snap) => {
        setOrgMembers(snap.docs.map((d) => d.data() as OrgMember));
      },
      () => setOrgMembers([])
    );

    const isLeadOrAdmin = activeOrgRole === 'lead' || activeOrgRole === 'admin';
    const unsubInvites = isLeadOrAdmin
      ? onSnapshot(
          query(collection(db, 'org_invites'), where('orgId', '==', activeOrg.id)),
          (snap) => {
            setOrgInvites(snap.docs.map((d) => d.data() as OrgInvite));
          },
          () => setOrgInvites([])
        )
      : (() => {
          setOrgInvites([]);
          return () => {};
        })();

    return () => {
      unsubTags();
      unsubCategories();
      unsubProjects();
      unsubTasks();
      unsubMembers();
      unsubInvites();
    };
  }, [activeOrg, isActiveOrgStaff, activeOrgRole]);

  // Load invite metadata when visiting /join/{inviteCode}
  useEffect(() => {
    const code = route.joinInviteCode;
    if (!code || !currentUser) {
      setInviteDoc(null);
      setInviteError('');
      return;
    }

    let active = true;
    setInviteLoading(true);
    setInviteError('');

    getDoc(doc(db, 'org_invites', code))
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
        if (
          (typeof data.expiresAtMs === 'number' && data.expiresAtMs <= Date.now()) ||
          (data.expiresAt && Date.parse(data.expiresAt) <= Date.now())
        ) {
          setInviteError('ลิงก์เชิญนี้หมดอายุแล้ว กรุณาขอลิงก์ใหม่จากหัวหน้ากลุ่ม');
          setInviteDoc(null);
          return;
        }
        setInviteDoc(data);
      })
      .catch((err) => {
        if (active) {
          setInviteError(err instanceof Error ? err.message : 'ไม่สามารถตรวจสอบลิงก์เชิญได้');
        }
      })
      .finally(() => {
        if (active) setInviteLoading(false);
      });

    return () => {
      active = false;
    };
  }, [route.joinInviteCode, currentUser]);

  const allPosts = useMemo(() => {
    const live = Object.values(postsMap);
    if (live.length > 0 || !postsLoaded) return live;
    return STARTER_POSTS;
  }, [postsMap, postsLoaded]);

  const allEvents = useMemo(() => {
    const live = Object.values(eventsMap);
    if (live.length > 0 || !eventsLoaded) return live;
    return STARTER_EVENTS;
  }, [eventsMap, eventsLoaded]);

  const effectiveTags = useMemo(() => {
    if (orgTags.length > 0) return orgTags;
    return activeOrg?.id === DEFAULT_ORG_ID ? STARTER_ORG_TAGS : [];
  }, [orgTags, activeOrg]);

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleCreatePrimaryOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !newOrgName.trim()) return;
    if (primaryOrgId) {
      setCreateOrgError('บัญชีของคุณมีกลุ่มหลักอยู่แล้ว (1 คนสร้างกลุ่มหลักได้ 1 แห่งเท่านั้น)');
      return;
    }

    setCreatingOrg(true);
    setCreateOrgError('');
    const newOrgId = `org_${Date.now()}`;
    const defaultBoardId = `board_${newOrgId}_general`;
    const now = new Date().toISOString();
    const cleanName = newOrgName.trim().slice(0, 120);
    const cleanDesc = newOrgDesc.trim().slice(0, 500);

    try {
      await runTransaction(db, async (tx) => {
        const pubRef = doc(db, 'users_public', currentUser.uid);
        const pubSnap = await tx.get(pubRef);
        if (pubSnap.exists() && pubSnap.data().primaryOrgId) {
          throw new Error('บัญชีของคุณมีกลุ่มหลักอยู่แล้ว (1 คนสร้างได้ 1 แห่งเท่านั้น)');
        }

        const roleRef = doc(db, 'org_roles', currentUser.uid);
        const roleSnap = await tx.get(roleRef);

        const orgPayload: Organization = {
          id: newOrgId,
          name: cleanName,
          description: cleanDesc || undefined,
          ownerUid: currentUser.uid,
          activeBoardCount: 1,
          vaultKeyVersion: 1,
          createdAt: now,
          updatedAt: now,
        };
        tx.set(doc(db, 'organizations', newOrgId), stripUndefined(orgPayload as unknown as Record<string, unknown>));

        const generalBoard: Board = {
          id: defaultBoardId,
          orgId: newOrgId,
          name: '#ทั่วไป',
          normalizedName: 'ทั่วไป',
          description: 'ห้องพูดคุยและประกาศกลางของทุกคนในกลุ่ม',
          isDefault: true,
          status: 'active',
          createdByUid: currentUser.uid,
          createdAt: now,
        };
        tx.set(doc(db, 'boards', defaultBoardId), stripUndefined(generalBoard as unknown as Record<string, unknown>));

        const ownerMember: OrgMember = {
          uid: currentUser.uid,
          orgId: newOrgId,
          orgName: cleanName,
          role: 'admin',
          displayName: currentUser.displayName,
          email: userEmail || undefined,
          joinedVia: 'owner',
          joinedAt: now,
        };
        tx.set(
          doc(db, 'organizations', newOrgId, 'members', currentUser.uid),
          stripUndefined(ownerMember as unknown as Record<string, unknown>)
        );

        tx.update(pubRef, {
          primaryOrgId: newOrgId,
          updatedAt: now,
        });

        if (roleSnap.exists() && (roleSnap.data().role === 'web_member' || roleSnap.data().role === 'public')) {
          tx.update(roleRef, {
            role: 'member',
            updatedAt: now,
          });
        }
      });

      setPrimaryOrgId(newOrgId);
      setActiveOrgId(newOrgId);
      if (globalRole === 'web_member') setGlobalRole('member');
      setNewOrgName('');
      setNewOrgDesc('');
      setShowCreateOrgModal(false);
      navigateToPath('/hub');
    } catch (err) {
      setCreateOrgError(err instanceof Error ? err.message : 'ไม่สามารถสร้างกลุ่มหลักได้');
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleJoinViaInvite = async () => {
    const code = route.joinInviteCode;
    if (!currentUser || !inviteDoc || !code) return;
    setJoiningInvite(true);
    setInviteError('');
    const now = new Date().toISOString();

    try {
      await runTransaction(db, async (tx) => {
        // Re-read the invite inside the transaction: a link revoked or
        // expired after the page loaded must not let anyone join.
        const inviteRef = doc(db, 'org_invites', code);
        const inviteSnap = await tx.get(inviteRef);
        if (!inviteSnap.exists()) {
          throw new Error('ลิงก์เชิญไม่ถูกต้องหรือถูกลบแล้ว');
        }
        const liveInvite = inviteSnap.data() as OrgInvite;
        if (!liveInvite.isActive) {
          throw new Error('ลิงก์เชิญนี้ถูกปิดใช้งานแล้ว');
        }
        const expiresAtMs =
          typeof liveInvite.expiresAtMs === 'number'
            ? liveInvite.expiresAtMs
            : liveInvite.expiresAt
            ? Date.parse(liveInvite.expiresAt)
            : NaN;
        if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
          throw new Error('ลิงก์เชิญนี้หมดอายุแล้ว');
        }

        const memberRef = doc(db, 'organizations', liveInvite.orgId, 'members', currentUser.uid);
        const existingMember = await tx.get(memberRef);
        const roleRef = doc(db, 'org_roles', currentUser.uid);
        const roleSnap = await tx.get(roleRef);

        if (!existingMember.exists()) {
          tx.set(
            memberRef,
            stripUndefined({
              uid: currentUser.uid,
              orgId: liveInvite.orgId,
              orgName: liveInvite.orgName,
              role: liveInvite.defaultRole || 'member',
              displayName: currentUser.displayName,
              email: userEmail || undefined,
              joinedVia: 'invite_link',
              inviteCode: code,
              joinedAt: now,
            })
          );
        }

        if (roleSnap.exists() && (roleSnap.data().role === 'web_member' || roleSnap.data().role === 'public')) {
          tx.update(roleRef, {
            role: 'member',
            inviteCode: code,
            updatedAt: now,
          });
        }
      });

      setActiveOrgId(inviteDoc.orgId);
      if (globalRole === 'web_member') setGlobalRole('member');
      navigateToPath('/hub');
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'ไม่สามารถเข้าร่วมกลุ่มได้');
    } finally {
      setJoiningInvite(false);
    }
  };

  const initials = currentUser?.displayName
    ? currentUser.displayName.trim().slice(0, 2).toUpperCase()
    : 'CM';

  const displayRoleLabel = formatOrgRoleThai(
    !currentUser ? 'guest' : activeOrgRole || globalRole
  );

  const isOrgMemberUser =
    joinedOrgs.length > 0 ||
    ['member', 'editor', 'lead', 'admin'].includes(globalRole);
  const authProviderLabelThai =
    currentUser?.authProvider === 'google'
      ? ' Google'
      : currentUser?.authProvider === 'line'
        ? ' LINE'
        : ' อีเมล';

  const orgPosts = useMemo(
    () => (activeOrg ? allPosts.filter((p) => p.orgId === activeOrg.id) : []),
    [allPosts, activeOrg]
  );

  const orgEvents = useMemo(
    () => (activeOrg ? allEvents.filter((ev) => ev.orgId === activeOrg.id) : []),
    [allEvents, activeOrg]
  );

  return (
    <ErrorBoundary>
      <div className="flex min-h-screen w-full flex-col overflow-x-clip bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        {/* Top Sticky Bar (48px mobile / 56px desktop — within 15% mobile sticky cap) */}
        <header className="sticky top-0 z-30 h-12 border-b border-slate-200 bg-white/95 backdrop-blur-md md:h-14 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-2 px-2.5 sm:px-6 md:gap-5">
            {/* Left: Brand & Multi-Org Switcher */}
            <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2.5 md:flex-initial">
              <button
                type="button"
                onClick={() => navigateToPath('/news')}
                className="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap text-sm font-bold tracking-tight text-slate-900 sm:text-lg dark:text-slate-100"
              >
                Change makers
              </button>

              {currentUser && (
                <div
                  ref={orgDropdownRef}
                  className="relative min-w-0 flex-1 max-w-[140px] sm:max-w-[220px]"
                >
                  <button
                    type="button"
                    onClick={() => setOrgDropdownOpen((o) => !o)}
                    aria-expanded={orgDropdownOpen}
                    aria-label="สลับกลุ่ม"
                    className="inline-flex min-h-[40px] w-full min-w-0 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 sm:gap-1.5 sm:px-2.5 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Building2 className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                    <span className="flex-1 truncate text-left">
                      {activeOrgEntry?.org.name || 'ยังไม่มีกลุ่ม'}
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  </button>

                  {orgDropdownOpen && (
                    <div className="fixed inset-x-3 top-[52px] z-50 space-y-1.5 rounded-2xl border border-slate-200 bg-white p-2 shadow-lg md:absolute md:inset-x-auto md:left-0 md:top-full md:mt-1.5 md:w-72 dark:border-slate-700 dark:bg-slate-900">
                      <p className="px-2.5 pt-1 text-xs font-medium text-slate-500">
                        กลุ่มของคุณ ({joinedOrgs.length})
                      </p>

                      <div className="max-h-56 space-y-1 overflow-y-auto">
                        {joinedOrgs.map((entry) => {
                          const isSelected = entry.org.id === activeOrgId;
                          const isPrimary = entry.org.id === primaryOrgId;
                          const effectiveEntryRole =
                            entry.org.id === DEFAULT_ORG_ID && globalRole === 'admin'
                              ? 'admin'
                              : entry.member.role;
                          return (
                            <button
                              key={entry.org.id}
                              type="button"
                              onClick={() => {
                                setActiveOrgId(entry.org.id);
                                setOrgDropdownOpen(false);
                              }}
                              className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                                isSelected
                                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                                  : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold">{entry.org.name}</p>
                                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                  {formatOrgRoleThai(effectiveEntryRole)}
                                  {isPrimary ? ' · กลุ่มหลัก' : ''}
                                </p>
                              </div>
                              {isSelected && <Check className="h-4 w-4 shrink-0" />}
                            </button>
                          );
                        })}

                        {joinedOrgs.length === 0 && (
                          <p className="px-2.5 py-2 text-xs text-slate-400">
                            ยังไม่ได้สังกัดกลุ่มภายใน
                          </p>
                        )}
                      </div>

                      <div className="border-t border-slate-100 pt-1.5 dark:border-slate-800">
                        {!primaryOrgId ? (
                          <button
                            type="button"
                            onClick={() => {
                              setOrgDropdownOpen(false);
                              setCreateOrgError('');
                              setShowCreateOrgModal(true);
                            }}
                            className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                          >
                            <Plus className="h-4 w-4" />
                            สร้างกลุ่มหลักของฉัน (1 แห่ง)
                          </button>
                        ) : (
                          <p className="px-2.5 py-1.5 text-xs text-slate-400">
                            ใช้สิทธิ์สร้างกลุ่มหลักแล้ว (1 คน 1 กลุ่ม)
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Desktop Primary Navigation (4 Systems) */}
            <nav className="hidden items-center gap-5 md:flex lg:gap-7" aria-label="เมนูหลัก">
              <button
                type="button"
                onClick={() => navigateToPath('/news')}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 text-xs font-medium transition-colors ${
                  route.section === 'news' && !route.joinInviteCode
                    ? 'border-blue-600 font-semibold text-slate-900 dark:text-slate-100'
                    : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:text-slate-100'
                }`}
              >
                <Newspaper className="h-3.5 w-3.5" />
                เว็บข่าว
              </button>
              <button
                type="button"
                onClick={() => navigateToPath('/events')}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 text-xs font-medium transition-colors ${
                  route.section === 'events' && !route.joinInviteCode
                    ? 'border-blue-600 font-semibold text-slate-900 dark:text-slate-100'
                    : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:text-slate-100'
                }`}
              >
                <Calendar className="h-3.5 w-3.5" />
                กิจกรรม (MICE)
              </button>
              <button
                type="button"
                onClick={() => navigateToPath('/hub')}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 text-xs font-medium transition-colors ${
                  route.section === 'hub' && !route.joinInviteCode
                    ? 'border-blue-600 font-semibold text-slate-900 dark:text-slate-100'
                    : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:text-slate-100'
                }`}
              >
                <Hash className="h-3.5 w-3.5" />
                พื้นที่ทีม
              </button>
              <button
                type="button"
                onClick={() => navigateToPath('/vault')}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 text-xs font-medium transition-colors ${
                  route.section === 'vault' && !route.joinInviteCode
                    ? 'border-blue-600 font-semibold text-slate-900 dark:text-slate-100'
                    : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:text-slate-100'
                }`}
              >
                <Lock className="h-3.5 w-3.5" />
                คลังรหัสผ่าน
              </button>
            </nav>

            {/* Right: Theme Toggle & Avatar / Login */}
            <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label="สลับโหมดสี"
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 sm:min-h-[44px] sm:min-w-[44px] dark:hover:bg-slate-800"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              {!authReady ? (
                <span className="whitespace-nowrap text-xs text-slate-400">กำลังตรวจสอบ...</span>
              ) : currentUser ? (
                <div ref={userMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setUserMenuOpen((v) => !v)}
                    aria-haspopup="menu"
                    aria-expanded={userMenuOpen}
                    aria-label="เมนูผู้ใช้"
                    title={`เมนูผู้ใช้ (${currentUser.displayName} · ${displayRoleLabel})`}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 py-1 pl-1 pr-2 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:min-h-[44px] sm:gap-2 sm:pl-1.5 sm:pr-2.5 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    {currentUser.photoURL ? (
                      <img
                        src={currentUser.photoURL}
                        alt={currentUser.displayName}
                        referrerPolicy="no-referrer"
                        className="h-7 w-7 rounded-full object-cover"
                      />
                    ) : (
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                        {initials}
                      </span>
                    )}
                    <span className="hidden max-w-[100px] truncate sm:inline">
                      {currentUser.displayName}
                    </span>
                    <span className="hidden font-mono text-blue-600 sm:inline">
                      {displayRoleLabel}
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                  </button>

                  {userMenuOpen && (
                    <div
                      role="menu"
                      aria-label="เมนูผู้ใช้"
                      className="absolute right-0 top-full z-50 mt-2 w-64 space-y-1 rounded-2xl border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-700 dark:bg-slate-900"
                    >
                      <div className="px-2.5 py-2">
                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {currentUser.displayName}
                        </p>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                          {displayRoleLabel}
                          {userEmail ? ` · ${userEmail}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setUserMenuOpen(false);
                          setProfileModalOpen(true);
                        }}
                        className="flex min-h-[48px] w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Users className="h-4 w-4 shrink-0 text-blue-600" />
                        ตั้งค่าโปรไฟล์ของฉัน
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setUserMenuOpen(false);
                          navigateToPath('/my-events');
                        }}
                        className="flex min-h-[48px] w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Calendar className="h-4 w-4 shrink-0 text-blue-600" />
                        กิจกรรมของฉัน
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => setDarkMode((d) => !d)}
                        className="flex min-h-[48px] w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        {darkMode ? <Sun className="h-4 w-4 shrink-0 text-blue-600" /> : <Moon className="h-4 w-4 shrink-0 text-blue-600" />}
                        {darkMode ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดสีเข้ม'}
                      </button>
                      <div className="border-t border-slate-100 pt-1 dark:border-slate-800">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setUserMenuOpen(false);
                            void handleSignOut();
                          }}
                          className="flex min-h-[48px] w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <LogOut className="h-4 w-4 shrink-0" />
                          ออกจากระบบ
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => handleRequireLogin()}
                  className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-blue-600 px-2.5 py-2 text-xs font-medium text-white hover:bg-blue-700 sm:min-h-[44px] sm:px-3.5"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  เข้าสู่ระบบ
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Auto-Invite Join Page (/join/{inviteCode}) */}
        {route.joinInviteCode ? (
          <main className="flex flex-1 items-center justify-center px-4 py-10 pb-24 md:pb-12">
            <div className="w-full max-w-md space-y-5 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60">
                  <UserPlus className="h-5 w-5" />
                </div>
                <div>
                  <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                    คำเชิญเข้าร่วมกลุ่ม
                  </h1>
                  <p className="break-all font-mono text-xs text-slate-500">
                    รหัสเชิญ: {route.joinInviteCode}
                  </p>
                </div>
              </div>

              {!currentUser ? (
                <div className="space-y-4">
                  <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    กรุณาเข้าสู่ระบบด้วย Google, LINE หรือ Email เพื่อตอบรับคำเชิญเข้าร่วมกลุ่มอัตโนมัติ (กลุ่มหลักเดิมของคุณจะยังคงอยู่)
                  </p>
                  <button
                    type="button"
                    onClick={() => handleRequireLogin(`/join/${route.joinInviteCode}`)}
                    className="min-h-[48px] w-full rounded-xl bg-blue-600 px-5 py-3 text-sm font-medium text-white hover:bg-blue-700"
                  >
                    เข้าสู่ระบบเพื่อเข้าร่วมกลุ่ม
                  </button>
                </div>
              ) : inviteLoading ? (
                <p className="text-sm text-slate-500">กำลังตรวจสอบลิงก์เชิญ...</p>
              ) : inviteError ? (
                <div className="space-y-4">
                  <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-600 dark:border-red-900 dark:bg-red-950/40">
                    {inviteError}
                  </p>
                  <button
                    type="button"
                    onClick={() => navigateToPath('/news')}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium dark:border-slate-700"
                  >
                    กลับหน้าเว็บข่าว
                  </button>
                </div>
              ) : inviteDoc ? (
                <div className="space-y-4">
                  <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/70">
                    <p className="text-xs text-slate-500">ชื่อกลุ่ม</p>
                    <p className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {inviteDoc.orgName}
                    </p>
                    <p className="text-xs text-slate-500">
                      บทบาทที่ได้รับ:{' '}
                      <span className="font-mono font-semibold">{inviteDoc.defaultRole}</span> ·
                      คงกลุ่มหลักเดิมไว้
                    </p>
                  </div>
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      disabled={joiningInvite}
                      onClick={() => void handleJoinViaInvite()}
                      className="min-h-[48px] w-full rounded-xl bg-blue-600 px-5 py-3 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                    >
                      {joiningInvite ? 'กำลังเข้าร่วม...' : 'ยืนยันเข้าร่วมกลุ่มทันที'}
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateToPath('/news')}
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-medium dark:border-slate-700"
                    >
                      ยกเลิก
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </main>
        ) : (
          <main className="flex-1 pb-[68px] md:pb-8">
            {/* System 1: เว็บข่าว (/ | /news | /news/:slug) */}
            {route.section === 'news' && (
              <NewsWeb
                posts={allPosts}
                events={allEvents}
                loading={!postsLoaded}
                error={postsError}
                onRetry={() => setPostsRetryKey((k) => k + 1)}
                currentUid={currentUser?.uid || null}
                currentDisplayName={currentUser?.displayName || ''}
                orgRoleMap={orgRoleMap}
                activeSlug={route.newsSlug}
                initialCategory={route.newsCat}
                initialTag={route.newsTag}
                initialQuery={route.newsQuery}
                onNavigateNewsFeed={(filters) => {
                  const params = new URLSearchParams();
                  if (filters?.cat) params.set('cat', filters.cat);
                  if (filters?.tag) params.set('tag', filters.tag);
                  if (filters?.q) params.set('q', filters.q);
                  const qs = params.toString();
                  navigateToPath(qs ? `/news?${qs}` : '/news');
                }}
                onNavigateArticle={(slug) => navigateToPath(`/news/${encodeURIComponent(slug)}`)}
                onNavigateEvents={(eventId) =>
                  navigateToPath(eventId ? `/events/${encodeURIComponent(eventId)}` : '/events')
                }
                onRequireLogin={(returnPath) => handleRequireLogin(returnPath)}
              />
            )}

            {/* System 3 (Public): MICE Events (/events | /events/:id | /events/:id/pass) */}
            {route.section === 'events' && (
              <Suspense fallback={<div className="mx-auto max-w-7xl px-4 py-10 text-sm text-slate-500">กำลังโหลดหน้ากิจกรรม...</div>}>
                <MiceWorkspace
                  mode="public"
                  events={allEvents}
                  posts={allPosts}
                  currentUid={currentUser?.uid || null}
                  currentDisplayName={currentUser?.displayName || ''}
                  orgRoleMap={orgRoleMap}
                  activeOrg={activeOrg}
                  activeOrgRole={activeOrgRole}
                  activeOrgMembers={orgMembers}
                  selectedEventId={route.eventId}
                  isPassView={route.eventPass}
                  onNavigateEventsList={() => navigateToPath('/events')}
                  onNavigateEventDetail={(eventId) =>
                    navigateToPath(`/events/${encodeURIComponent(eventId)}`)
                  }
                  onNavigateEventPass={(eventId) =>
                    navigateToPath(`/events/${encodeURIComponent(eventId)}/pass`)
                  }
                  onNavigateArticle={(slug) => navigateToPath(`/news/${encodeURIComponent(slug)}`)}
                  onNavigateMyEvents={() => navigateToPath('/my-events')}
                  onRequireLogin={(returnPath) => handleRequireLogin(returnPath)}
                />
              </Suspense>
            )}

            {/* My Events schedule (/my-events): the signed-in user's registrations as a calendar-style timeline */}
            {route.section === 'my-events' && (
              <Suspense fallback={<div className="mx-auto max-w-3xl px-4 py-10 text-sm text-slate-500">กำลังโหลดกิจกรรมของฉัน...</div>}>
                <MyEventsPage
                  events={allEvents}
                  currentUid={currentUser?.uid || null}
                  onNavigateEventDetail={(eventId) =>
                    navigateToPath(`/events/${encodeURIComponent(eventId)}`)
                  }
                  onNavigateEventPass={(eventId) =>
                    navigateToPath(`/events/${encodeURIComponent(eventId)}/pass`)
                  }
                  onNavigateEventsList={() => navigateToPath('/events')}
                  onRequireLogin={(returnPath) => handleRequireLogin(returnPath)}
                />
              </Suspense>
            )}

            {/* System 2 & 3 (Org Manage): CMS Multi-ORG Workspace (/hub | /hub/events) */}
            {route.section === 'hub' && (
              <section className="mx-auto max-w-7xl px-3 py-5 sm:px-6">
                {!currentUser ? (
                  <div className="mx-auto max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
                    <Hash className="mx-auto h-10 w-10 text-blue-600" />
                    <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                      พื้นที่ทำงานกลุ่ม Change makers
                    </h1>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      กรุณาเข้าสู่ระบบเพื่อเข้าถึงกระดานพูดคุย (Boards) การเขียนบทความ และการจัดการอีเวนต์ของกลุ่ม
                    </p>
                    <button
                      type="button"
                      onClick={() => handleRequireLogin('/hub')}
                      className="min-h-[44px] rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
                    >
                      เข้าสู่ระบบ
                    </button>
                  </div>
                ) : !isActiveOrgStaff || !activeOrg || !activeOrgRole ? (
                  <div className="mx-auto max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
                    <Building2 className="mx-auto h-10 w-10 text-blue-600" />
                    <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                      คุณยังไม่ได้สังกัดกลุ่มภายใน
                    </h1>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      บัญชีปัจจุบันของคุณเป็นสมาชิกเว็บทั่วไป (web_member) คุณสามารถสร้างกลุ่มหลักของตัวเอง (1 บัญชีต่อ 1 แห่ง) หรือกดลิงก์เชิญจากหัวหน้ากลุ่มเพื่อเข้าร่วมทีม
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {!primaryOrgId && (
                        <button
                          type="button"
                          onClick={() => {
                            setCreateOrgError('');
                            setShowCreateOrgModal(true);
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
                        >
                          <Plus className="h-4 w-4" />
                          สร้างกลุ่มหลักของฉัน
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => navigateToPath('/news')}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
                      >
                        <Home className="h-4 w-4" />
                        กลับเว็บข่าว
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Org Context Header & 5-Tab Workspace Navigation */}
                    <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h1 className="truncate text-base font-bold text-slate-900 sm:text-lg dark:text-slate-100">
                            {activeOrg.name}
                          </h1>
                          <span className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {activeOrgRole}
                          </span>
                        </div>
                        {activeOrg.description && (
                          <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                            {activeOrg.description}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                        {[
                          { id: 'boards' as HubTabKey, label: 'กระดานพูดคุย', icon: Hash, path: '/hub?tab=boards' },
                          { id: 'posts' as HubTabKey, label: 'บทความ & แท็ก', icon: FileText, path: '/hub?tab=posts' },
                          { id: 'events' as HubTabKey, label: 'จัดการอีเวนต์', icon: Calendar, path: '/hub/events' },
                          { id: 'projects' as HubTabKey, label: 'โปรเจกต์', icon: FolderKanban, path: '/hub?tab=projects' },
                          { id: 'team' as HubTabKey, label: 'ทีม & เชิญ', icon: Users, path: '/hub?tab=team' },
                        ].map((tab) => {
                          const Icon = tab.icon;
                          const active = route.hubTab === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => navigateToPath(tab.path)}
                              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                                active
                                  ? 'bg-blue-600 text-white'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5 shrink-0" />
                              {tab.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <Suspense fallback={<div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">กำลังโหลดพื้นที่ทำงาน...</div>}>
                      {route.hubTab === 'boards' && (
                        <CmsBoardsView
                          activeOrg={activeOrg}
                          orgRole={activeOrgRole}
                          currentUid={currentUser.uid}
                          currentDisplayName={currentUser.displayName}
                          currentPhotoURL={currentUser.photoURL}
                          orgPosts={orgPosts}
                          orgEvents={orgEvents}
                          orgTasks={orgTasks}
                          orgProjects={orgProjects}
                          onNavigateLinkedPost={(slug) =>
                            navigateToPath(`/news/${encodeURIComponent(slug)}`)
                          }
                          onNavigateLinkedEvent={(eventId) =>
                            navigateToPath(`/events/${encodeURIComponent(eventId)}`)
                          }
                          onNavigateToProjects={() => navigateToPath('/hub/projects')}
                        />
                      )}

                      {route.hubTab === 'posts' && (
                        <CmsPostsView
                          activeOrg={activeOrg}
                          orgRole={activeOrgRole}
                          currentUid={currentUser.uid}
                          currentDisplayName={currentUser.displayName}
                          posts={allPosts}
                          orgTags={effectiveTags}
                          orgCategories={orgCategories}
                          orgEvents={orgEvents}
                        />
                      )}

                      {route.hubTab === 'events' && (
                        <MiceWorkspace
                          mode="manage"
                          events={allEvents}
                          posts={allPosts}
                          currentUid={currentUser.uid}
                          currentDisplayName={currentUser.displayName}
                          orgRoleMap={orgRoleMap}
                          activeOrg={activeOrg}
                          activeOrgRole={activeOrgRole}
                          activeOrgMembers={orgMembers}
                          selectedEventId={null}
                          isPassView={false}
                          onNavigateEventsList={() => navigateToPath('/events')}
                          onNavigateEventDetail={(eventId) =>
                            navigateToPath(`/events/${encodeURIComponent(eventId)}`)
                          }
                          onNavigateEventPass={(eventId) =>
                            navigateToPath(`/events/${encodeURIComponent(eventId)}/pass`)
                          }
                          onNavigateArticle={(slug) =>
                            navigateToPath(`/news/${encodeURIComponent(slug)}`)
                          }
                          onRequireLogin={(returnPath) => handleRequireLogin(returnPath)}
                        />
                      )}

                      {(route.hubTab === 'projects' || route.hubTab === 'team') && (
                        <HubProjectsView
                          section={route.hubTab}
                          activeOrg={activeOrg}
                          orgRole={activeOrgRole}
                          currentUid={currentUser.uid}
                          currentDisplayName={currentUser.displayName}
                          projects={orgProjects}
                          tasks={orgTasks}
                          orgMembers={orgMembers}
                          orgInvites={orgInvites}
                        />
                      )}
                    </Suspense>
                  </div>
                )}
              </section>
            )}

            {/* System 4: Vault (/vault) */}
            {route.section === 'vault' && (
              <Suspense fallback={<div className="mx-auto max-w-7xl px-4 py-10 text-sm text-slate-500">กำลังโหลด Vault...</div>}>
                <VaultWorkspace
                  currentUid={currentUser?.uid || null}
                  currentDisplayName={currentUser?.displayName || ''}
                  activeOrg={activeOrg}
                  orgRole={activeOrgRole}
                  activeOrgMembers={orgMembers}
                  onRequireLogin={(returnPath) => handleRequireLogin(returnPath)}
                  onRequireReauth={handleRequireReauth}
                  onAutoIdleSignOut={() => void handleSignOut()}
                  orgsLoading={!orgsLoaded}
                  reauthSuccessNonce={reauthSuccessNonce}
                />
              </Suspense>
            )}
          </main>
        )}

        {/* Mobile Fixed Bottom Navigation (56px / h-14, 4 items <= max 4) */}
        <nav
          aria-label="แถบนำทางล่าง"
          className="fixed inset-x-0 bottom-0 z-30 grid h-14 grid-cols-4 border-t border-slate-200 bg-white/95 px-1 backdrop-blur-md md:hidden dark:border-slate-800 dark:bg-slate-900/95"
        >
          {[
            {
              id: 'news',
              label: 'เว็บข่าว',
              icon: Newspaper,
              active: route.section === 'news' && !route.joinInviteCode,
              path: '/news',
            },
            {
              id: 'events',
              label: 'กิจกรรม',
              icon: Calendar,
              active: route.section === 'events' && !route.joinInviteCode,
              path: '/events',
            },
            {
              id: 'hub',
              label: 'พื้นที่ทีม',
              icon: Hash,
              active: route.section === 'hub' && !route.joinInviteCode,
              path: '/hub',
            },
            {
              id: 'vault',
              label: 'คลังรหัสผ่าน',
              icon: Lock,
              active: route.section === 'vault' && !route.joinInviteCode,
              path: '/vault',
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateToPath(item.path)}
                className={`flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-xs font-medium transition-colors ${
                  item.active
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="max-w-full truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Create Primary Org Modal (1 Person = 1 Primary Org) */}
        {showCreateOrgModal && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 p-0 backdrop-blur-sm sm:items-center sm:p-4">
            <div className="w-full space-y-4 rounded-t-3xl border border-slate-200 bg-white p-6 sm:max-w-md sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
              <div className="mx-auto h-1 w-10 rounded-full bg-slate-300 sm:hidden dark:bg-slate-700" />
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    สร้างกลุ่มหลักของคุณ (1 บัญชี / 1 แห่ง)
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    คุณจะเป็น Admin ของกลุ่มนี้ พร้อมกระดาน #ทั่วไป และสามารถเชิญสมาชิกได้
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateOrgModal(false)}
                  aria-label="ปิด"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={(e) => void handleCreatePrimaryOrg(e)} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    ชื่อกลุ่ม <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={newOrgName}
                    onChange={(e) => setNewOrgName(e.target.value)}
                    placeholder="เช่น เครือข่ายเยาวชนเพื่อเมืองสะอาด"
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    คำอธิบายสั้นๆ (ไม่บังคับ)
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={newOrgDesc}
                    onChange={(e) => setNewOrgDesc(e.target.value)}
                    placeholder="บทบาทหรือพื้นที่ทำงานของกลุ่ม"
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>

                {createOrgError && (
                  <p className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-600 dark:border-red-900 dark:bg-red-950/40">
                    {createOrgError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={creatingOrg || Boolean(primaryOrgId)}
                  className="min-h-[48px] w-full rounded-xl bg-blue-600 px-5 py-3 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {creatingOrg ? 'กำลังสร้างกลุ่ม...' : 'ยืนยันสร้างกลุ่มหลัก'}
                </button>
              </form>
            </div>
          </div>
        )}

        {authModalOpen && (
          <Suspense fallback={null}>
            <AuthModal
              open={authModalOpen}
          onClose={() => {
            setAuthModalOpen(false);
            setAuthReauthOnly(false);
          }}
          reauthOnly={authReauthOnly}
              onReauthSuccess={() => {
                setAuthReauthOnly(false);
                setReauthSuccessNonce((n) => n + 1);
              }}
            />
          </Suspense>
        )}

        {currentUser && profileModalOpen && (
          <Suspense fallback={null}>
            <UserProfileModal
              open={profileModalOpen}
            onClose={() => setProfileModalOpen(false)}
            currentUser={currentUser}
            loginEmail={userEmail}
            authProviderLabel={authProviderLabelThai}
            roleLabel={displayRoleLabel}
            isOrgMember={isOrgMemberUser}
            darkMode={darkMode}
            onToggleDarkMode={() => setDarkMode((d) => !d)}
            onNavigateMyEvents={() => navigateToPath('/my-events')}
            onSignOut={() => void handleSignOut()}
            onUserUpdated={(u) => setCurrentUser(u)}
            >
              <Suspense fallback={null}>
                <GoogleCalendarSection uid={currentUser.uid} />
                <GoogleDriveSection uid={currentUser.uid} isOrgMember={isOrgMemberUser} />
              </Suspense>
            </UserProfileModal>
          </Suspense>
        )}

        {currentUser && showCalendarSignupPrompt && (
          <Suspense fallback={null}>
            <GoogleCalendarSignupPrompt
              uid={currentUser.uid}
              open={showCalendarSignupPrompt}
              onClose={() => setShowCalendarSignupPrompt(false)}
            />
          </Suspense>
        )}
      </div>
    </ErrorBoundary>
  );
}
