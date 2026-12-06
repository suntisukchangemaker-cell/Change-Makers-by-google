import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Calendar,
  CalendarPlus,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  MapPin,
  QrCode,
  Search,
  Share2,
  ShieldCheck,
  Ticket,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  formatCampaignDateDisplay,
  formatDateDDMMYYYY,
  formatDateTimeDDMMYYYY,
  formatTimeHHMM,
} from '../lib/dateFormat';
import {
  db,
  handleFirestoreError,
  OperationType,
  stripUndefined,
} from '../lib/firebase';
import {
  buildCampaignCalendarInput,
  buildGoogleCalendarTemplateUrl,
  createCalendarEvent,
  downloadCalendarIcs,
  listCalendars,
  type CalendarListEntry,
} from '../lib/googleCalendar';
import {
  connectGoogleWorkspace,
  formatGoogleWorkspaceAuthError,
  getWorkspaceAccessToken,
  initWorkspaceAuth,
} from '../lib/googleWorkspace';
import {
  canSelfCancelRegistration,
  encodeCheckInQrPayload,
  generateCheckInToken,
  generateParticipantCode,
} from '../lib/registrationUtils';
import {
  computeCampaignCountsFromRegistrations,
  getCampaignAttendanceDisplay,
  needsCampaignCountReconciliation,
} from '../lib/campaignStats';
import { HERO_CIVIC_IMG, STARTER_ARTICLES, STARTER_CAMPAIGNS } from '../lib/seedData';
import type {
  Article,
  Campaign,
  CampaignRegistration,
  OrgRoleType,
  UserPrivate,
  UserPublic,
} from '../types';
import { CalendarWorkspace } from './CalendarWorkspace';
import { GoogleWorkspaceSignInButton } from './GoogleWorkspaceSignInButton';

interface PortalAppProps {
  currentUser: UserPublic | null;
  userEmail: string;
  userRole?: OrgRoleType;
  onRequireAuth: () => void;
}

const ResilientCoverImage: React.FC<{
  src?: string;
  alt: string;
  className?: string;
}> = ({ src, alt, className = 'w-full h-full object-cover' }) => {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        role="img"
        aria-label={alt}
        className="w-full h-full flex flex-col items-center justify-center gap-2 p-6 bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-800 dark:to-slate-900 text-slate-500 dark:text-slate-400 text-center"
      >
        <FileText className="w-7 h-7 opacity-60" />
        <span className="text-xs font-medium line-clamp-2 max-w-[22ch]">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};

function formatFeedTimestamp(iso?: string): string {
  if (!iso) return 'ล่าสุด';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'ล่าสุด';
  const now = new Date();
  const diffMs = now.getTime() - ts;
  if (diffMs >= 0 && diffMs < 60 * 60 * 1000) {
    const mins = Math.max(1, Math.floor(diffMs / 60000));
    return `${mins} นาทีที่แล้ว`;
  }
  if (formatDateDDMMYYYY(ts) === formatDateDDMMYYYY(now)) {
    return `วันนี้ · ${formatTimeHHMM(ts)} น.`;
  }
  return formatDateDDMMYYYY(ts);
}

function getAvatarInitials(name?: string): string {
  const clean = (name || 'CM').trim();
  if (!clean) return 'CM';
  if (/^[A-Za-z]/.test(clean)) {
    const parts = clean.split(/\s+/);
    return parts.length > 1 ? `${parts[0][0]}${parts[1][0]}`.toUpperCase() : clean.slice(0, 2).toUpperCase();
  }
  return clean.slice(0, 2);
}

type FeedPost =
  | {
      key: string;
      kind: 'article';
      category: string;
      createdAt: string;
      orderWeight: number;
      article: Article;
    }
  | {
      key: string;
      kind: 'campaign';
      category: string;
      createdAt: string;
      orderWeight: number;
      campaign: Campaign;
    };

export const PortalApp: React.FC<PortalAppProps> = ({
  currentUser,
  userEmail,
  userRole = 'public',
  onRequireAuth,
}) => {
  const isTeamStaff =
    Boolean(currentUser) &&
    (userRole === 'member' ||
      userRole === 'editor' ||
      userRole === 'lead' ||
      userRole === 'admin');
  const [campaigns, setCampaigns] = useState<Campaign[]>(STARTER_CAMPAIGNS);
  const [articles, setArticles] = useState<Article[]>(STARTER_ARTICLES);
  const [myRegistrations, setMyRegistrations] = useState<Record<string, CampaignRegistration>>({});
  const [userPrivate, setUserPrivate] = useState<UserPrivate | null>(null);
  const [loading, setLoading] = useState(true);
  const [applicantModalCampaign, setApplicantModalCampaign] = useState<Campaign | null>(null);
  const [loadedRosterCampaignId, setLoadedRosterCampaignId] = useState<string>('');
  const [applicantRoster, setApplicantRoster] = useState<CampaignRegistration[]>([]);
  const [applicantRosterFilter, setApplicantRosterFilter] = useState<
    'all' | 'confirmed' | 'checked_in' | 'cancelled'
  >('all');
  const [applicantRosterLoading, setApplicantRosterLoading] = useState(false);
  const [applicantRosterError, setApplicantRosterError] = useState('');

  const [activeFilter, setActiveFilter] = useState<
    'all' | 'campaigns' | 'news' | 'calendar' | 'mine'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [copiedPostId, setCopiedPostId] = useState<string | null>(null);
  const [selectedArticle, setSelectedArticle] = useState<Article | null>(null);
  const [checkoutCampaign, setCheckoutCampaign] = useState<Campaign | null>(null);

  // Google Calendar quick-add modal state
  const [workspaceConnected, setWorkspaceConnected] = useState(() =>
    Boolean(getWorkspaceAccessToken())
  );
  const [workspaceConnecting, setWorkspaceConnecting] = useState(false);
  const [portalCalendars, setPortalCalendars] = useState<CalendarListEntry[]>([]);
  const [pendingCalendarCampaign, setPendingCalendarCampaign] = useState<Campaign | null>(null);
  const [calTargetId, setCalTargetId] = useState('primary');
  const [calDraftTitle, setCalDraftTitle] = useState('');
  const [calDraftStart, setCalDraftStart] = useState('');
  const [calDraftEnd, setCalDraftEnd] = useState('');
  const [calDraftLocation, setCalDraftLocation] = useState('');
  const [calDraftNotes, setCalDraftNotes] = useState('');
  const [calSaving, setCalSaving] = useState(false);
  const [calError, setCalError] = useState('');
  const [calSuccessLink, setCalSuccessLink] = useState<string | null>(null);
  const [calSuccessMsg, setCalSuccessMsg] = useState('');

  // Free Registration Form & PDPA Consent state
  const [fullName, setFullName] = useState('');
  const [lineUserId, setLineUserId] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [checkoutSuccess, setCheckoutSuccess] = useState('');

  // PDPA Modal state
  const [showPdpaModal, setShowPdpaModal] = useState(false);
  const [pdpaChecked, setPdpaChecked] = useState(false);
  const [pdpaSaving, setPdpaSaving] = useState(false);

  // Digital QR Check-in Pass & Self-Cancellation state
  const [passQrUrl, setPassQrUrl] = useState<string>('');
  const [fullscreenPass, setFullscreenPass] = useState<{
    title: string;
    code: string;
    fullName: string;
    qrUrl: string;
  } | null>(null);
  const [confirmCancelCampaignId, setConfirmCancelCampaignId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [mineNotice, setMineNotice] = useState('');
  const [mineError, setMineError] = useState('');

  useEffect(() => {
    const unsub = initWorkspaceAuth(
      () => setWorkspaceConnected(true),
      () => setWorkspaceConnected(Boolean(getWorkspaceAccessToken()))
    );
    return () => unsub();
  }, []);

  // Load current user's private profile (PDPA + saved contact details)
  useEffect(() => {
    if (!currentUser) {
      setUserPrivate(null);
      return;
    }

    const unsub = onSnapshot(
      doc(db, 'users_private', currentUser.uid),
      (snap) => {
        if (snap.exists()) {
          const priv = snap.data() as UserPrivate;
          setUserPrivate(priv);
          if (priv.lineUserId) setLineUserId((prev) => prev || priv.lineUserId || '');
          if (priv.phone) setContactPhone((prev) => prev || priv.phone || '');
          if (priv.email) setContactEmail((prev) => prev || priv.email || '');
        } else {
          setUserPrivate(null);
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, `users_private/${currentUser.uid}`);
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => unsub();
  }, [currentUser]);

  useEffect(() => {
    if (currentUser) {
      setFullName((prev) => prev || currentUser.displayName);
    }
    if (userEmail) {
      setContactEmail((prev) => prev || userEmail);
    }
  }, [currentUser, userEmail]);

  // Listen to published campaigns and articles via Firestore Realtime
  useEffect(() => {
    const campQ = query(
      collection(db, 'campaigns'),
      where('status', 'in', ['published', 'closed', 'completed'])
    );
    const artQ = query(collection(db, 'articles'), where('published', '==', true));

    const unsubCamps = onSnapshot(
      campQ,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Campaign), id: d.id }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setCampaigns(list.length > 0 ? list : STARTER_CAMPAIGNS);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        try {
          handleFirestoreError(err, OperationType.LIST, 'campaigns');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    const unsubArts = onSnapshot(
      artQ,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Article), id: d.id }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setArticles(list.length > 0 ? list : STARTER_ARTICLES);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'articles');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => {
      unsubCamps();
      unsubArts();
    };
  }, []);

  // Subscribe to current user's registration docs per campaign
  useEffect(() => {
    if (!currentUser) {
      setMyRegistrations({});
      return;
    }

    const unsubs: Unsubscribe[] = [];
    for (const camp of campaigns) {
      const regRef = doc(db, 'campaigns', camp.id, 'registrations', currentUser.uid);
      const unsub = onSnapshot(
        regRef,
        (snap) => {
          setMyRegistrations((prev) => {
            const next = { ...prev };
            if (snap.exists()) {
              next[camp.id] = snap.data() as CampaignRegistration;
            } else {
              delete next[camp.id];
            }
            return next;
          });
        },
        (err) => {
          try {
            handleFirestoreError(
              err,
              OperationType.GET,
              `campaigns/${camp.id}/registrations/${currentUser.uid}`
            );
          } catch (logged) {
            console.error(logged);
          }
        }
      );
      unsubs.push(unsub);
    }

    return () => {
      for (const u of unsubs) u();
    };
  }, [currentUser, campaigns]);

  // Subscribe to applicant roster when team staff opens the applicants modal for a campaign
  useEffect(() => {
    if (!applicantModalCampaign || !isTeamStaff) {
      setApplicantRoster([]);
      setLoadedRosterCampaignId('');
      setApplicantRosterError('');
      setApplicantRosterLoading(false);
      return;
    }

    const activeCampId = applicantModalCampaign.id;
    setApplicantRosterFilter('all');
    setApplicantRosterLoading(true);
    setApplicantRosterError('');
    const unsub = onSnapshot(
      collection(db, 'campaigns', activeCampId, 'registrations'),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as CampaignRegistration)
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setApplicantRoster(list);
        setLoadedRosterCampaignId(activeCampId);
        setApplicantRosterLoading(false);
      },
      (err) => {
        setLoadedRosterCampaignId('');
        setApplicantRosterLoading(false);
        setApplicantRosterError(err instanceof Error ? err.message : 'ไม่สามารถโหลดรายชื่อผู้สมัครได้');
        try {
          handleFirestoreError(
            err,
            OperationType.LIST,
            `campaigns/${activeCampId}/registrations`
          );
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => unsub();
  }, [applicantModalCampaign, isTeamStaff]);

  // Reconcile campaign applicant & attendee counters with actual registrations when roster is loaded
  useEffect(() => {
    if (
      !applicantModalCampaign ||
      !isTeamStaff ||
      loadedRosterCampaignId !== applicantModalCampaign.id
    ) {
      return;
    }
    const diff = needsCampaignCountReconciliation(applicantModalCampaign, applicantRoster);
    if (!diff.needsSync && applicantModalCampaign.checkedInCount !== undefined) return;
    void updateDoc(doc(db, 'campaigns', applicantModalCampaign.id), {
      confirmedCount: diff.nextConfirmedCount,
      checkedInCount: diff.nextCheckedInCount,
      updatedAt: new Date().toISOString(),
    }).catch(() => {
      // Ignore silent reconciliation failures if campaign doc is starter-only
    });
  }, [applicantModalCampaign, applicantRoster, loadedRosterCampaignId, isTeamStaff]);

  const currentCheckoutReg = checkoutCampaign ? myRegistrations[checkoutCampaign.id] : undefined;

  // Generate QR Code Data URL whenever viewing an active pass
  useEffect(() => {
    if (
      !checkoutCampaign ||
      !currentCheckoutReg ||
      (currentCheckoutReg.status !== 'confirmed' && currentCheckoutReg.status !== 'checked_in')
    ) {
      setPassQrUrl('');
      return;
    }

    const code =
      currentCheckoutReg.participantCode ||
      `CH-${currentCheckoutReg.uid.slice(0, 6).toUpperCase()}`;
    const token =
      currentCheckoutReg.checkInToken || currentCheckoutReg.uid.slice(0, 12).toUpperCase();
    const payload = encodeCheckInQrPayload(
      checkoutCampaign.id,
      currentCheckoutReg.uid,
      code,
      token
    );

    let active = true;
    QRCode.toDataURL(payload, { width: 240, margin: 2 })
      .then((url) => {
        if (active) setPassQrUrl(url);
      })
      .catch(() => {
        if (active) setPassQrUrl('');
      });

    return () => {
      active = false;
    };
  }, [checkoutCampaign, currentCheckoutReg]);

  const unifiedFeed = useMemo<FeedPost[]>(() => {
    const articlePosts: FeedPost[] = articles.map((art, index) => ({
      key: `art_${art.id}`,
      kind: 'article',
      category: (art.category || 'ข่าวสาร').trim(),
      createdAt: art.createdAt || '',
      // Interleave articles & campaigns cleanly when created at the same starter timestamp
      orderWeight: index * 2,
      article: art,
    }));

    const campaignPosts: FeedPost[] = campaigns.map((camp, index) => ({
      key: `camp_${camp.id}`,
      kind: 'campaign',
      category: (camp.category || 'กิจกรรมภาคพลเมือง').trim(),
      createdAt: camp.createdAt || '',
      orderWeight: index * 2 + 1,
      campaign: camp,
    }));

    return [...articlePosts, ...campaignPosts].sort((a, b) => {
      const timeDiff = (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
      if (Math.abs(timeDiff) > 2000) return timeDiff;
      return a.orderWeight - b.orderWeight;
    });
  }, [articles, campaigns]);

  const { availableCategories, categoryCounts } = useMemo(() => {
    const counts: Record<string, number> = { all: unifiedFeed.length };
    const ordered: string[] = [];

    for (const post of unifiedFeed) {
      const cat = post.category || 'ทั่วไป';
      if (counts[cat] === undefined) {
        ordered.push(cat);
        counts[cat] = 0;
      }
      counts[cat] += 1;
    }

    return { availableCategories: ordered, categoryCounts: counts };
  }, [unifiedFeed]);

  // Reset selectedCategory back to 'all' if category disappears on live Firestore updates
  useEffect(() => {
    if (selectedCategory !== 'all' && !availableCategories.includes(selectedCategory)) {
      setSelectedCategory('all');
    }
  }, [availableCategories, selectedCategory]);

  const filteredFeed = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return unifiedFeed.filter((post) => {
      if (activeFilter === 'campaigns' && post.kind !== 'campaign') return false;
      if (activeFilter === 'news' && post.kind !== 'article') return false;
      if (selectedCategory !== 'all' && post.category !== selectedCategory) return false;

      if (!q) return true;

      if (post.kind === 'article') {
        const a = post.article;
        const haystack = [a.title, a.excerpt, a.content, a.category, a.authorName]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      }

      const c = post.campaign;
      const haystack = [c.title, c.summary, c.content, c.category, c.location, c.eventDate]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [unifiedFeed, activeFilter, selectedCategory, searchQuery]);

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    if (activeFilter === 'calendar' || activeFilter === 'mine') {
      setActiveFilter('all');
    }
  };

  const handleSelectCategory = (category: string) => {
    setSelectedCategory(category);
    if (activeFilter === 'calendar' || activeFilter === 'mine') {
      setActiveFilter('all');
    }
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedCategory('all');
    if (activeFilter === 'calendar' || activeFilter === 'mine') {
      setActiveFilter('all');
    }
  };

  const handleSharePost = async (postKey: string, title: string, summary: string) => {
    const shareText = `${title}\n${summary}\n— Change makers`;
    try {
      await navigator.clipboard.writeText(shareText);
      setCopiedPostId(postKey);
      window.setTimeout(() => {
        setCopiedPostId((prev) => (prev === postKey ? null : prev));
      }, 2000);
    } catch {
      // Clipboard fallback ignored silently if blocked by browser permissions
    }
  };

  const loadPortalCalendars = useCallback(async () => {
    if (!getWorkspaceAccessToken()) return;
    try {
      const list = await listCalendars();
      const writable = list.filter(
        (c) => !c.accessRole || c.accessRole === 'owner' || c.accessRole === 'writer'
      );
      setPortalCalendars(writable);
      const primary = writable.find((c) => c.primary)?.id || writable[0]?.id || 'primary';
      setCalTargetId(primary);
    } catch {
      // Fall back to 'primary'
    }
  }, []);

  const openAddCampaignToCalendar = async (camp: Campaign) => {
    const prefill = buildCampaignCalendarInput(camp);
    setPendingCalendarCampaign(camp);
    setCalDraftTitle(prefill.summary);
    setCalDraftStart(prefill.startDateTimeLocal || '');
    setCalDraftEnd(prefill.endDateTimeLocal || '');
    setCalDraftLocation(prefill.location || '');
    setCalDraftNotes(prefill.description || '');
    setCalError('');
    setCalSuccessMsg('');
    setCalSuccessLink(null);
    if (getWorkspaceAccessToken()) {
      setWorkspaceConnected(true);
      await loadPortalCalendars();
    }
  };

  const handleConnectCalendarInModal = async () => {
    setWorkspaceConnecting(true);
    setCalError('');
    try {
      await connectGoogleWorkspace({ portalCalendarOnly: true });
      setWorkspaceConnected(true);
      await loadPortalCalendars();
    } catch (err) {
      setCalError(formatGoogleWorkspaceAuthError(err, 'Google Calendar'));
    } finally {
      setWorkspaceConnecting(false);
    }
  };

  const handleConfirmAddCampaignToCalendar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!calDraftTitle.trim() || !calDraftStart || !calDraftEnd) return;
    setCalSaving(true);
    setCalError('');
    setCalSuccessMsg('');
    setCalSuccessLink(null);
    try {
      const created = await createCalendarEvent(calTargetId, {
        summary: calDraftTitle.trim(),
        location: calDraftLocation.trim(),
        description: calDraftNotes.trim(),
        allDay: false,
        startDateTimeLocal: calDraftStart,
        endDateTimeLocal: calDraftEnd,
      });
      setCalSuccessMsg('เพิ่มกิจกรรมลงใน Google Calendar ของคุณเรียบร้อยแล้ว');
      if (created.htmlLink) {
        try {
          const parsedUrl = new URL(created.htmlLink);
          if (parsedUrl.protocol === 'https:') {
            setCalSuccessLink(created.htmlLink);
          }
        } catch {
          // Ignore malformed URL
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'บันทึกกิจกรรมลงปฏิทินไม่สำเร็จ';
      if (msg === 'SESSION_EXPIRED') {
        setWorkspaceConnected(false);
        setCalError('เซสชัน Google Calendar หมดอายุ กรุณาเชื่อมต่อใหม่อีกครั้ง');
      } else {
        setCalError(msg);
      }
    } finally {
      setCalSaving(false);
    }
  };

  const openCheckout = (campaign: Campaign) => {
    setCheckoutError('');
    setCheckoutSuccess('');
    setConfirmCancelCampaignId(null);
    setCheckoutCampaign(campaign);
  };

  const openFullscreenQrForCampaign = async (
    camp: Campaign,
    reg: CampaignRegistration,
    precomputedQrUrl?: string
  ) => {
    const code = reg.participantCode || `CH-${reg.uid.slice(0, 6).toUpperCase()}`;
    if (precomputedQrUrl) {
      setFullscreenPass({
        title: camp.title,
        code,
        fullName: reg.fullName,
        qrUrl: precomputedQrUrl,
      });
      return;
    }
    const token = reg.checkInToken || reg.uid.slice(0, 12).toUpperCase();
    const payload = encodeCheckInQrPayload(camp.id, reg.uid, code, token);
    try {
      const url = await QRCode.toDataURL(payload, { width: 360, margin: 2 });
      setFullscreenPass({
        title: camp.title,
        code,
        fullName: reg.fullName,
        qrUrl: url,
      });
    } catch {
      openCheckout(camp);
    }
  };

  const executeFreeRegistration = async () => {
    if (!checkoutCampaign || !currentUser) return;

    setSubmitting(true);
    setCheckoutError('');
    setCheckoutSuccess('');

    try {
      const campRef = doc(db, 'campaigns', checkoutCampaign.id);
      const regRef = doc(db, 'campaigns', checkoutCampaign.id, 'registrations', currentUser.uid);
      const participantCode = generateParticipantCode();
      const checkInToken = generateCheckInToken();

      await runTransaction(db, async (tx) => {
        const campSnap = await tx.get(campRef);
        if (!campSnap.exists()) {
          throw new Error(
            'กิจกรรมนี้ยังเป็นข้อมูลตัวอย่างเริ่มต้น กรุณาให้ทีมงานเผยแพร่กิจกรรมลง Firestore ก่อน'
          );
        }

        const campData = campSnap.data() as Campaign;
        if (campData.status !== 'published') {
          throw new Error('กิจกรรมนี้ปิดรับสมัครแล้ว');
        }

        const taken = campData.confirmedCount || 0;
        if (campData.capacityMode === 'limited' && taken >= campData.maxParticipants) {
          throw new Error('ที่นั่งสำหรับกิจกรรมนี้เต็มแล้ว');
        }

        const regSnap = await tx.get(regRef);
        const existingReg = regSnap.exists()
          ? (regSnap.data() as CampaignRegistration)
          : null;
        if (existingReg && existingReg.status !== 'cancelled') {
          throw new Error('คุณได้ลงทะเบียนกิจกรรมนี้แล้ว');
        }

        const now = new Date().toISOString();
        const regPayload: CampaignRegistration = stripUndefined({
          uid: currentUser.uid,
          campaignId: checkoutCampaign.id,
          fullName: fullName.trim().slice(0, 120),
          lineUserId: lineUserId.trim().slice(0, 128),
          contactEmail: (contactEmail.trim() || userEmail || '').slice(0, 160) || undefined,
          contactPhone: contactPhone.trim().slice(0, 40) || undefined,
          note: note.trim().slice(0, 500) || undefined,
          registrationSource: 'self' as const,
          participantCode,
          checkInToken,
          status: 'confirmed' as const,
          paymentChannel: 'free' as const,
          paymentStatus: 'not_required' as const,
          amountDue: 0,
          createdAt: existingReg?.createdAt || now,
          updatedAt: now,
        });

        tx.set(regRef, regPayload);
        tx.update(campRef, {
          confirmedCount: taken + 1,
          updatedAt: now,
        });
      });

      // Save LINE ID / contact details to user's private profile for convenience next time
      const privNow = new Date().toISOString();
      await setDoc(
        doc(db, 'users_private', currentUser.uid),
        stripUndefined({
          uid: currentUser.uid,
          lineUserId: lineUserId.trim().slice(0, 128),
          phone: contactPhone.trim().slice(0, 32) || undefined,
          email: (contactEmail.trim() || userEmail || '').slice(0, 160) || undefined,
          createdAt: userPrivate?.createdAt || privNow,
          updatedAt: privNow,
        }),
        { merge: true }
      );

      setCheckoutSuccess(
        `ลงทะเบียนเข้าร่วมกิจกรรมเรียบร้อยแล้ว! รหัสตั๋วของคุณคือ ${participantCode} (ไม่ต้องส่งข้อความยืนยันเพิ่มเติม)`
      );
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการสมัคร');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutCampaign) return;
    if (!currentUser) {
      onRequireAuth();
      return;
    }

    if (!fullName.trim()) {
      setCheckoutError('กรุณากรอกชื่อ-นามสกุลผู้เข้าร่วม');
      return;
    }
    if (!lineUserId.trim()) {
      setCheckoutError('กรุณากรอก LINE ID สำหรับติดต่อหน้างาน');
      return;
    }

    setCheckoutError('');

    if (!userPrivate?.pdpaAccepted) {
      setPdpaChecked(false);
      setShowPdpaModal(true);
      return;
    }

    await executeFreeRegistration();
  };

  const handleAcceptPdpaAndRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !pdpaChecked) return;

    setPdpaSaving(true);
    setCheckoutError('');
    try {
      const now = new Date().toISOString();
      await setDoc(
        doc(db, 'users_private', currentUser.uid),
        stripUndefined({
          uid: currentUser.uid,
          email: (contactEmail.trim() || userEmail || '').slice(0, 160) || undefined,
          phone: contactPhone.trim().slice(0, 32) || undefined,
          lineUserId: lineUserId.trim().slice(0, 128),
          pdpaAccepted: true,
          pdpaVersion: '1.0',
          pdpaAcceptedAt: now,
          createdAt: userPrivate?.createdAt || now,
          updatedAt: now,
        }),
        { merge: true }
      );

      setShowPdpaModal(false);
      await executeFreeRegistration();
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'ไม่สามารถบันทึกความยินยอม PDPA ได้');
    } finally {
      setPdpaSaving(false);
    }
  };

  const handleSelfCancelRegistration = async (campaign: Campaign) => {
    if (!currentUser) return;
    const reg = myRegistrations[campaign.id];
    if (!reg) return;

    const check = canSelfCancelRegistration(campaign, reg);
    if (!check.allowed) {
      setCheckoutError(check.reason || 'ไม่สามารถยกเลิกสิทธิ์ได้');
      setMineError(check.reason || 'ไม่สามารถยกเลิกสิทธิ์ได้');
      return;
    }

    setCancellingId(campaign.id);
    setCheckoutError('');
    setCheckoutSuccess('');
    setMineNotice('');
    setMineError('');

    try {
      const campRef = doc(db, 'campaigns', campaign.id);
      const regRef = doc(db, 'campaigns', campaign.id, 'registrations', currentUser.uid);

      await runTransaction(db, async (tx) => {
        const campSnap = await tx.get(campRef);
        const regSnap = await tx.get(regRef);
        if (!campSnap.exists() || !regSnap.exists()) {
          throw new Error('ไม่พบข้อมูลการลงทะเบียน');
        }

        const campData = campSnap.data() as Campaign;
        const regData = regSnap.data() as CampaignRegistration;

        const serverCheck = canSelfCancelRegistration(campData, regData);
        if (!serverCheck.allowed) {
          throw new Error(serverCheck.reason || 'ไม่สามารถยกเลิกสิทธิ์ได้');
        }

        const now = new Date().toISOString();
        tx.update(regRef, {
          status: 'cancelled',
          cancelledAt: now,
          updatedAt: now,
        });
        tx.update(campRef, {
          confirmedCount: Math.max(0, (campData.confirmedCount || 0) - 1),
          updatedAt: now,
        });
      });

      setConfirmCancelCampaignId(null);
      setCheckoutSuccess('ยกเลิกการเข้าร่วมกิจกรรมเรียบร้อยแล้ว ที่นั่งได้ถูกคืนกลับสู่ระบบ');
      setMineNotice(`ยกเลิกสิทธิ์กิจกรรม "${campaign.title}" เรียบร้อยแล้ว`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ยกเลิกการลงทะเบียนไม่สำเร็จ';
      setCheckoutError(msg);
      setMineError(msg);
    } finally {
      setCancellingId(null);
    }
  };

  const renderRegStatusText = (reg: CampaignRegistration) => {
    if (reg.status === 'checked_in') return 'เช็กอินเข้าร่วมงานแล้ว';
    if (reg.status === 'confirmed') return 'ยืนยันสิทธิ์แล้ว (ฟรี)';
    if (reg.status === 'cancelled') return 'ยกเลิกสิทธิ์แล้ว';
    return 'รอตรวจสอบ';
  };

  const registeredCampaigns = useMemo(() => {
    return campaigns.filter((c) => Boolean(myRegistrations[c.id]));
  }, [campaigns, myRegistrations]);

  const activeRegisteredCount = useMemo(() => {
    return registeredCampaigns.filter((c) => {
      const st = myRegistrations[c.id]?.status;
      return st === 'confirmed' || st === 'checked_in';
    }).length;
  }, [registeredCampaigns, myRegistrations]);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-6 pb-24 md:pb-12">
      {/* TOP SEARCH + CATEGORY FILTER + FEED TABS BAR */}
      <section
        aria-label="ค้นหาและกรองข่าวสารและกิจกรรม"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="space-y-0.5">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              ฟีดข่าวสารและกิจกรรม · Change makers
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              อัปเดตข่าวองค์กร สรุปผลโครงการ และกิจกรรมอาสาสมัครล่าสุด
            </p>
          </div>
          <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
            แสดง {filteredFeed.length} / {unifiedFeed.length} โพสต์
          </span>
        </div>

        {/* Search Field + Category Dropdown Filter */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search
              aria-hidden="true"
              className="w-4 h-4 text-slate-400 pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="ค้นหาข่าว กิจกรรม สถานที่ หรือเนื้อหา..."
              aria-label="ค้นหาข่าวและกิจกรรม"
              className="w-full min-h-[44px] pl-10 pr-10 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => handleSearchChange('')}
                aria-label="ล้างคำค้นหา"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-0 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="sm:w-60 shrink-0">
            <select
              value={selectedCategory}
              onChange={(e) => handleSelectCategory(e.target.value)}
              aria-label="กรองตามหมวดหมู่ในการค้นหา"
              className="w-full min-h-[44px] px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">ทุกหมวดหมู่ ({categoryCounts.all || 0})</option>
              {availableCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat} ({categoryCounts[cat] || 0})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Clickable Category Filter Buttons */}
        <div
          role="tablist"
          aria-label="เลือกหมวดหมู่ข่าวและกิจกรรม"
          className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl overflow-x-auto max-w-full scroll-px-1 no-scrollbar"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === 'all'}
            onClick={() => handleSelectCategory('all')}
            className={`min-h-[44px] px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1 tabular-nums ${
              selectedCategory === 'all'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <span>ทุกหมวดหมู่</span>
            <span>({categoryCounts.all || 0})</span>
          </button>

          {availableCategories.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectCategory(active ? 'all' : cat)}
                className={`min-h-[44px] px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1 tabular-nums ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span>{cat}</span>
                <span>({categoryCounts[cat] || 0})</span>
              </button>
            );
          })}
        </div>

        {/* Feed Scope Tabs */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="หมวดหมู่กิจกรรม"
            className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl overflow-x-auto max-w-full scroll-px-1 no-scrollbar"
          >
            {[
              { id: 'all' as const, label: 'ทั้งหมด' },
              { id: 'campaigns' as const, label: 'กิจกรรมเปิดรับสมัคร' },
              { id: 'news' as const, label: 'ข่าวและสรุปผลโครงการ' },
              { id: 'calendar' as const, label: 'ปฏิทินกิจกรรม' },
              { id: 'mine' as const, label: 'กิจกรรมของฉัน', count: activeRegisteredCount },
            ].map((tab) => {
              const isSelected = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveFilter(tab.id)}
                  className={`min-h-[44px] px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center justify-center ${
                    tab.count !== undefined ? 'gap-1 tabular-nums ' : ''
                  }${
                    isSelected
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.count !== undefined && <span>({tab.count})</span>}
                </button>
              );
            })}
          </div>

          {(searchQuery || selectedCategory !== 'all') && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="min-h-[44px] sm:min-h-[36px] px-3 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
            >
              ล้างตัวกรอง
            </button>
          )}
        </div>
      </section>

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-4">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-80 rounded-2xl bg-slate-200/60 dark:bg-slate-800/60 animate-pulse"
              />
            ))}
          </div>
          <div className="lg:col-span-4 h-64 rounded-2xl bg-slate-200/60 dark:bg-slate-800/60 animate-pulse" />
        </div>
      ) : null}

      {/* Google Calendar Workspace Section */}
      {activeFilter === 'calendar' && (
        <CalendarWorkspace mode="portal" campaigns={campaigns} />
      )}

      {/* My Registered Activities Section */}
      {activeFilter === 'mine' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              บัตรเข้าร่วมและสถานะกิจกรรมของฉัน
            </h2>
            <span className="text-xs text-slate-500">
              ยกเลิกสิทธิ์ได้ล่วงหน้าอย่างน้อย 24 ชั่วโมง (1 วัน) ก่อนเริ่มกิจกรรม
            </span>
          </div>

          {mineNotice && (
            <p className="text-xs text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 rounded-xl p-3">
              {mineNotice}
            </p>
          )}
          {mineError && (
            <p className="text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-3">
              {mineError}
            </p>
          )}

          {!currentUser ? (
            <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
              <p className="text-sm text-slate-600 dark:text-slate-400">
                เข้าสู่ระบบเพื่อดูบัตรเข้าร่วม QR Code รหัสตั๋ว และจัดการการลงทะเบียนของคุณ
              </p>
              <button
                type="button"
                onClick={onRequireAuth}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
              >
                เข้าสู่ระบบ
              </button>
            </div>
          ) : registeredCampaigns.length === 0 ? (
            <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
              <p className="text-sm text-slate-600 dark:text-slate-400">
                คุณยังไม่ได้สมัครเข้าร่วมกิจกรรมใดๆ ในขณะนี้
              </p>
              <button
                type="button"
                onClick={() => setActiveFilter('campaigns')}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
              >
                เลือกดูกิจกรรมที่เปิดรับ
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {registeredCampaigns.map((camp) => {
                const reg = myRegistrations[camp.id];
                const cancelCheck = canSelfCancelRegistration(camp, reg);
                const isConfirming = confirmCancelCampaignId === camp.id;
                const isCancelled = reg.status === 'cancelled';

                return (
                  <div
                    key={camp.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span>{formatCampaignDateDisplay(camp)}</span>
                          <span aria-hidden="true">·</span>
                          <span>สมัครฟรี</span>
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {camp.title}
                        </h3>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap shrink-0 ${
                          reg.status === 'checked_in'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : reg.status === 'confirmed'
                            ? 'text-teal-700 dark:text-teal-400'
                            : reg.status === 'cancelled'
                            ? 'text-slate-500 dark:text-slate-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {reg.status === 'checked_in' || reg.status === 'confirmed' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : reg.status === 'cancelled' ? (
                          <X className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        {renderRegStatusText(reg)}
                      </span>
                    </div>

                    <dl className="border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {reg.participantCode && !isCancelled && (
                        <div className="py-2 flex items-center justify-between gap-2">
                          <dt className="text-slate-500">รหัสตั๋วเช็กอิน</dt>
                          <dd className="font-mono-tabular font-bold text-sm text-blue-600 dark:text-blue-400">
                            {reg.participantCode}
                          </dd>
                        </div>
                      )}
                      <div className="py-2 flex items-center justify-between gap-2">
                        <dt className="text-slate-500">ชื่อผู้สมัคร</dt>
                        <dd className="font-medium text-slate-800 dark:text-slate-100 truncate">
                          {reg.fullName}
                        </dd>
                      </div>
                      {reg.lineUserId && (
                        <div className="py-2 flex items-center justify-between gap-2">
                          <dt className="text-slate-500">LINE ID หน้างาน</dt>
                          <dd className="font-mono text-slate-700 dark:text-slate-200 truncate">
                            {reg.lineUserId}
                          </dd>
                        </div>
                      )}
                      {reg.checkedInAt && (
                        <div className="py-2 flex items-center justify-between gap-2">
                          <dt className="text-slate-500">เวลาเช็กอิน</dt>
                          <dd className="font-mono-tabular text-emerald-700 dark:text-emerald-400">
                            {formatDateTimeDDMMYYYY(reg.checkedInAt)}
                          </dd>
                        </div>
                      )}
                    </dl>

                    {isConfirming && (
                      <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 space-y-2.5">
                        <p className="text-xs text-red-700 dark:text-red-300 font-medium">
                          ยืนยันยกเลิกการเข้าร่วมกิจกรรม "{camp.title}" ใช่หรือไม่? ที่นั่งจะถูกคืนสู่ระบบทันที
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={cancellingId === camp.id}
                            onClick={() => void handleSelfCancelRegistration(camp)}
                            className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-60"
                          >
                            {cancellingId === camp.id ? 'กำลังยกเลิก...' : 'ยืนยันยกเลิกสิทธิ์'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCancelCampaignId(null)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                          >
                            เก็บสิทธิ์ไว้
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5">
                      {!isCancelled ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void openFullscreenQrForCampaign(camp, reg)}
                            className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5"
                          >
                            <QrCode className="w-4 h-4" />
                            ขยาย QR เต็มจอ
                          </button>
                          <button
                            type="button"
                            onClick={() => openCheckout(camp)}
                            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                          >
                            <Ticket className="w-3.5 h-3.5" />
                            ดูรายละเอียดบัตร
                          </button>
                          <button
                            type="button"
                            onClick={() => void openAddCampaignToCalendar(camp)}
                            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                          >
                            <CalendarPlus className="w-3.5 h-3.5 text-blue-600" />
                            เพิ่มลงปฏิทิน
                          </button>
                          {reg.status === 'confirmed' && cancelCheck.allowed && !isConfirming && (
                            <button
                              type="button"
                              onClick={() => setConfirmCancelCampaignId(camp.id)}
                              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-red-200 dark:border-red-900 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                            >
                              ยกเลิกการเข้าร่วม
                            </button>
                          )}
                          {reg.status === 'confirmed' && !cancelCheck.allowed && (
                            <span className="text-[11px] text-slate-500">
                              {cancelCheck.reason}
                            </span>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openCheckout(camp)}
                          className="min-h-[42px] px-4 py-2 rounded-xl border border-blue-600 text-blue-600 text-xs font-medium hover:bg-blue-50 dark:hover:bg-blue-950/30"
                        >
                          สมัครเข้าร่วมใหม่อีกครั้ง
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SOCIAL FEED STREAM (Facebook / Twitter Post Layout) + COMPANION SIDEBAR */}
      {(activeFilter === 'all' || activeFilter === 'campaigns' || activeFilter === 'news') && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Main Social Feed Stream */}
          <section aria-label="ฟีดโพสต์ข่าวและกิจกรรม" className="lg:col-span-8 space-y-4">
            {filteredFeed.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  ไม่พบข่าวหรือกิจกรรมที่ตรงกับคำค้นหาหรือหมวดหมู่ที่เลือก
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  ลองเปลี่ยนคำค้นหา หรือเลือกดูโพสต์จากทุกหมวดหมู่
                </p>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 active:scale-[0.98] transition-all duration-150"
                >
                  ล้างตัวกรองทั้งหมด
                </button>
              </div>
            ) : (
              filteredFeed.map((post) => {
                if (post.kind === 'article') {
                  const art = post.article;
                  const typeLabel =
                    art.articleType === 'project_recap'
                      ? 'สรุปผลโครงการ'
                      : art.articleType === 'campaign_promo'
                      ? 'ประชาสัมพันธ์กิจกรรม'
                      : 'ข่าวสารองค์กร';
                  const isCopied = copiedPostId === post.key;

                  return (
                    <article
                      key={post.key}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden"
                    >
                      {/* Post Header (Facebook / Twitter style) */}
                      <div className="p-4 sm:px-5 sm:pt-5 sm:pb-3 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            aria-hidden="true"
                            className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center justify-center shrink-0"
                          >
                            {getAvatarInitials(art.authorName)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
                              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {art.authorName || 'กองบรรณาธิการ Change makers'}
                              </span>
                              <span aria-hidden="true" className="text-slate-400">
                                ·
                              </span>
                              <span className="text-xs font-medium text-blue-600 dark:text-blue-400">
                                {typeLabel}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              <time dateTime={art.createdAt} className="font-mono-tabular">
                                {formatFeedTimestamp(art.createdAt)}
                              </time>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                onClick={() => handleSelectCategory(post.category)}
                                className="hover:text-blue-600 dark:hover:text-blue-400 hover:underline font-medium"
                              >
                                {post.category}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Post Copy */}
                      <div className="px-4 sm:px-5 pb-3.5 space-y-2">
                        <h2
                          onClick={() => setSelectedArticle(art)}
                          className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 leading-snug cursor-pointer hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                        >
                          {art.title}
                        </h2>
                        <p className="text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed">
                          {art.excerpt}
                        </p>
                        {art.content && art.content !== art.excerpt && (
                          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                            {art.content}
                          </p>
                        )}
                      </div>

                      {/* Attached Post Media */}
                      {art.coverImage && (
                        <button
                          type="button"
                          onClick={() => setSelectedArticle(art)}
                          aria-label={`เปิดอ่านบทความ: ${art.title}`}
                          className="block w-full aspect-[16/9] bg-slate-100 dark:bg-slate-800 overflow-hidden border-y border-slate-100 dark:border-slate-800 group"
                        >
                          <ResilientCoverImage
                            src={art.coverImage || HERO_CIVIC_IMG}
                            alt={art.title}
                            className="w-full h-full object-cover group-hover:scale-[1.01] transition-transform duration-200"
                          />
                        </button>
                      )}

                      {/* Post Action Footer */}
                      <div className="px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => setSelectedArticle(art)}
                          className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <FileText className="w-4 h-4" />
                          อ่านเรื่องราวฉบับเต็ม
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            void handleSharePost(post.key, art.title, art.excerpt)
                          }
                          className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          {isCopied ? (
                            <>
                              <Check className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                              คัดลอกแล้ว
                            </>
                          ) : (
                            <>
                              <Share2 className="w-4 h-4" />
                              แชร์โพสต์
                            </>
                          )}
                        </button>
                      </div>
                    </article>
                  );
                }

                // Campaign / Event Feed Post
                const camp = post.campaign;
                const reg = myRegistrations[camp.id];
                const isActiveReg =
                  reg && (reg.status === 'confirmed' || reg.status === 'checked_in');
                const attendance = getCampaignAttendanceDisplay(camp);
                const isFull = camp.status !== 'published' || attendance.isFull;
                const isCopied = copiedPostId === post.key;

                return (
                  <article
                    key={post.key}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden"
                  >
                    {/* Post Header */}
                    <div className="p-4 sm:px-5 sm:pt-5 sm:pb-3 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          aria-hidden="true"
                          className="w-10 h-10 rounded-full bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold text-xs flex items-center justify-center shrink-0"
                        >
                          CM
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
                            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              Change makers · กิจกรรมอาสา
                            </span>
                            <span aria-hidden="true" className="text-slate-400">
                              ·
                            </span>
                            <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
                              สมัครฟรีไม่มีค่าใช้จ่าย
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            <time dateTime={camp.createdAt} className="font-mono-tabular">
                              {formatFeedTimestamp(camp.createdAt)}
                            </time>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={() => handleSelectCategory(post.category)}
                              className="hover:text-blue-600 dark:hover:text-blue-400 hover:underline font-medium"
                            >
                              {post.category}
                            </button>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums font-medium text-slate-700 dark:text-slate-200">
                              {attendance.combinedFeedLabel}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Post Copy + Inline Event Details */}
                    <div className="px-4 sm:px-5 pb-3.5 space-y-2.5">
                      <h2
                        onClick={() => openCheckout(camp)}
                        className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 leading-snug cursor-pointer hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                      >
                        {camp.title}
                      </h2>
                      <p className="text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed">
                        {camp.summary}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-xs text-slate-600 dark:text-slate-300">
                        {formatCampaignDateDisplay(camp, '') && (
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>{formatCampaignDateDisplay(camp)}</span>
                          </span>
                        )}
                        {camp.location && (
                          <span className="inline-flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>{camp.location}</span>
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                          <Users className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                          <span>{attendance.applicantLabel}</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                          <UserCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>{attendance.attendeeLabel}</span>
                        </span>
                      </div>
                    </div>

                    {/* Attached Event Media */}
                    <button
                      type="button"
                      onClick={() => openCheckout(camp)}
                      aria-label={`เปิดรายละเอียดกิจกรรม: ${camp.title}`}
                      className="block w-full aspect-[16/9] bg-slate-100 dark:bg-slate-800 overflow-hidden border-y border-slate-100 dark:border-slate-800 group"
                    >
                      <ResilientCoverImage
                        src={camp.coverImage || HERO_CIVIC_IMG}
                        alt={camp.title}
                        className="w-full h-full object-cover group-hover:scale-[1.01] transition-transform duration-200"
                      />
                    </button>

                    {/* Post Action Footer */}
                    <div className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 dark:border-slate-800">
                      <div className="text-xs">
                        {isActiveReg ? (
                          <span className="font-medium text-teal-700 dark:text-teal-400">
                            {renderRegStatusText(reg)}
                            {reg.participantCode ? ` (${reg.participantCode})` : ''}
                          </span>
                        ) : reg?.status === 'cancelled' ? (
                          <span className="text-slate-500">เคยยกเลิกสิทธิ์ (สมัครใหม่ได้)</span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">
                            {camp.status !== 'published'
                              ? 'ปิดรับสมัครแล้ว'
                              : isFull
                              ? 'ที่นั่งเต็มแล้ว'
                              : 'เปิดรับลงทะเบียน'}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 ml-auto">
                        {isTeamStaff && (
                          <button
                            type="button"
                            onClick={() => setApplicantModalCampaign(camp)}
                            className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums"
                          >
                            <Users className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                            รายชื่อผู้สมัคร/ผู้เข้าร่วม ({attendance.applicantCount})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void handleSharePost(post.key, camp.title, camp.summary)
                          }
                          className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          {isCopied ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                              คัดลอกแล้ว
                            </>
                          ) : (
                            <>
                              <Share2 className="w-3.5 h-3.5" />
                              แชร์
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void openAddCampaignToCalendar(camp)}
                          title="เพิ่มกิจกรรมนี้ลง Google Calendar"
                          className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <CalendarPlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                          เพิ่มลงปฏิทิน
                        </button>
                        <button
                          type="button"
                          disabled={!isActiveReg && isFull}
                          onClick={() => openCheckout(camp)}
                          className={`min-h-[44px] sm:min-h-[38px] px-4 py-1.5 rounded-xl text-xs sm:text-sm font-medium active:scale-[0.98] transition-all duration-150 whitespace-nowrap ${
                            isActiveReg
                              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90'
                              : isFull
                              ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 cursor-not-allowed'
                              : 'bg-blue-600 text-white hover:bg-blue-700'
                          }`}
                        >
                          {isActiveReg ? 'ดูบัตร QR' : 'สมัครเข้าร่วมกิจกรรม'}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </section>

          {/* Desktop Companion Sidebar (Right Rail) */}
          <aside className="lg:col-span-4 space-y-4 lg:sticky lg:top-20">
            {/* Category Quick Directory */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                หมวดหมู่ข่าวและกิจกรรม
              </h2>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                <button
                  type="button"
                  onClick={() => handleSelectCategory('all')}
                  className={`w-full min-h-[44px] sm:min-h-[38px] py-2 flex items-center justify-between gap-2 text-xs text-left transition-colors ${
                    selectedCategory === 'all'
                      ? 'font-semibold text-blue-600 dark:text-blue-400'
                      : 'text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400'
                  }`}
                >
                  <span>ทั้งหมด</span>
                  <span className="font-mono-tabular text-slate-400">
                    {categoryCounts.all || 0}
                  </span>
                </button>
                {availableCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => handleSelectCategory(selectedCategory === cat ? 'all' : cat)}
                    className={`w-full min-h-[44px] sm:min-h-[38px] py-2 flex items-center justify-between gap-2 text-xs text-left transition-colors ${
                      selectedCategory === cat
                        ? 'font-semibold text-blue-600 dark:text-blue-400'
                        : 'text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400'
                    }`}
                  >
                    <span className="truncate">{cat}</span>
                    <span className="font-mono-tabular text-slate-400">
                      {categoryCounts[cat] || 0}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Upcoming Open Campaigns Snapshot */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  กิจกรรมเปิดรับเร็วๆ นี้
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveFilter('campaigns')}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  ดูทั้งหมด
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {campaigns.slice(0, 3).map((camp) => {
                  const sidebarAttendance = getCampaignAttendanceDisplay(camp);
                  return (
                    <button
                      key={camp.id}
                      type="button"
                      onClick={() => openCheckout(camp)}
                      className="w-full py-3 first:pt-1 last:pb-1 text-left space-y-1 hover:opacity-80 transition-opacity"
                    >
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug line-clamp-2">
                        {camp.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{formatCampaignDateDisplay(camp)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular text-teal-700 dark:text-teal-400">
                          {sidebarAttendance.applicantShortLabel} · {sidebarAttendance.attendeeLabel}
                        </span>
                      </div>
                    </button>
                  );
                })}
                {campaigns.length === 0 && (
                  <p className="py-4 text-xs text-slate-400">ยังไม่มีกิจกรรมที่เปิดรับ</p>
                )}
              </div>
            </div>

            {/* Quick Ticket Access */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                บัตรเข้าร่วมกิจกรรมของฉัน
              </h2>
              {currentUser ? (
                <div className="space-y-2.5">
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    คุณมีสิทธิ์เข้าร่วมกิจกรรมที่ยืนยันแล้ว{' '}
                    <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                      {activeRegisteredCount}
                    </span>{' '}
                    รายการ
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveFilter('mine')}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                  >
                    <Ticket className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    เปิดบัตร QR และจัดการสิทธิ์
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    เข้าสู่ระบบเพื่อสมัครเข้าร่วมกิจกรรมฟรีและรับบัตร QR เช็กอินหน้างานได้ทันที
                  </p>
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 active:scale-[0.98] transition-all duration-150"
                  >
                    เข้าสู่ระบบ
                  </button>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Article Reader Modal */}
      {selectedArticle && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="relative h-52 sm:h-64 bg-slate-200 dark:bg-slate-800 shrink-0">
              <ResilientCoverImage
                src={selectedArticle.coverImage || HERO_CIVIC_IMG}
                alt={selectedArticle.title}
                className="w-full h-full object-cover"
              />
              <button
                type="button"
                onClick={() => setSelectedArticle(null)}
                aria-label="ปิดบทความ"
                className="absolute top-3 right-3 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-slate-900/70 text-white hover:bg-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 overflow-y-auto">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>
                  {selectedArticle.articleType === 'project_recap'
                    ? 'ข่าวสรุปผลโครงการ'
                    : 'ข่าวประชาสัมพันธ์'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{selectedArticle.category}</span>
                <span aria-hidden="true">·</span>
                <span>{selectedArticle.authorName}</span>
              </div>
              <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 leading-snug">
                {selectedArticle.title}
              </h2>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300 leading-relaxed max-w-prose">
                {selectedArticle.excerpt}
              </p>
              <div className="border-t border-slate-200 dark:border-slate-800 pt-5 text-[15px] text-slate-700 dark:text-slate-300 leading-[1.8] whitespace-pre-line max-w-prose">
                {selectedArticle.content}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Free Registration & Digital Check-in Pass Modal */}
      {checkoutCampaign && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
                  ลงทะเบียนเข้าร่วมฟรี (ไม่มีค่าใช้จ่าย)
                </p>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {checkoutCampaign.title}
                </h2>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  {formatCampaignDateDisplay(checkoutCampaign, '') && (
                    <span>{formatCampaignDateDisplay(checkoutCampaign)}</span>
                  )}
                  <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                    <Users className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    {getCampaignAttendanceDisplay(checkoutCampaign).combinedFeedLabel}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutCampaign(null)}
                aria-label="ปิดหน้าต่างสมัคร"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!currentUser ? (
              <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-center space-y-3">
                <p className="text-sm text-slate-700 dark:text-slate-200">
                  กรุณาเข้าสู่ระบบด้วย Google, Email หรือ LINE ก่อนสมัครเข้าร่วมกิจกรรม
                </p>
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
                >
                  เข้าสู่ระบบทันที
                </button>
              </div>
            ) : currentCheckoutReg && currentCheckoutReg.status !== 'cancelled' ? (
              <div className="space-y-4">
                {/* Digital Check-in Pass (Single-Elevation Surface + Hairline Dividers) */}
                <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-5 h-5 text-teal-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-semibold text-teal-800 dark:text-teal-300">
                        {renderRegStatusText(currentCheckoutReg)}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        แสดง QR Code หรือรหัสตั๋วด้านล่างเพื่อเช็กอินหน้างาน (ไม่ต้องส่งยืนยันทางแชท/อีเมล)
                      </p>
                    </div>
                  </div>

                  {passQrUrl && (
                    <div className="flex flex-col items-center gap-3 bg-white dark:bg-slate-950 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
                      <img
                        src={passQrUrl}
                        alt="Digital Check-in QR Pass"
                        className="w-44 h-44 object-contain bg-white rounded-lg p-1"
                      />
                      <div className="text-center space-y-0.5">
                        <p className="text-[11px] text-slate-500">รหัสตั๋วเช็กอิน (Ticket Code)</p>
                        <p className="text-xl font-bold font-mono-tabular tracking-wider text-slate-900 dark:text-slate-100">
                          {currentCheckoutReg.participantCode ||
                            `CH-${currentCheckoutReg.uid.slice(0, 6).toUpperCase()}`}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2 w-full">
                        <button
                          type="button"
                          onClick={() =>
                            void openFullscreenQrForCampaign(
                              checkoutCampaign,
                              currentCheckoutReg,
                              passQrUrl
                            )
                          }
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 active:scale-[0.98] transition-all duration-150 inline-flex items-center gap-1.5"
                        >
                          <QrCode className="w-4 h-4" />
                          ขยาย QR เต็มจอสำหรับสแกนหน้างาน
                        </button>
                        <a
                          href={passQrUrl}
                          download={`changemakers-pass-${
                            currentCheckoutReg.participantCode || checkoutCampaign.id
                          }.png`}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          บันทึกภาพ QR
                        </a>
                      </div>
                    </div>
                  )}

                  <dl className="border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    <div className="py-2 flex items-center justify-between gap-2">
                      <dt className="text-slate-500">ชื่อผู้สมัคร</dt>
                      <dd className="font-medium text-slate-900 dark:text-slate-100">
                        {currentCheckoutReg.fullName}
                      </dd>
                    </div>
                    {currentCheckoutReg.lineUserId && (
                      <div className="py-2 flex items-center justify-between gap-2">
                        <dt className="text-slate-500">LINE ID หน้างาน</dt>
                        <dd className="font-mono text-slate-800 dark:text-slate-200">
                          {currentCheckoutReg.lineUserId}
                        </dd>
                      </div>
                    )}
                    {currentCheckoutReg.contactPhone && (
                      <div className="py-2 flex items-center justify-between gap-2">
                        <dt className="text-slate-500">เบอร์โทร</dt>
                        <dd className="font-mono-tabular text-slate-800 dark:text-slate-200">
                          {currentCheckoutReg.contactPhone}
                        </dd>
                      </div>
                    )}
                    {currentCheckoutReg.checkedInAt && (
                      <div className="py-2 flex items-center justify-between gap-2">
                        <dt className="text-slate-500">เช็กอินเมื่อ</dt>
                        <dd className="font-mono-tabular text-emerald-700 dark:text-emerald-400">
                          {formatDateTimeDDMMYYYY(currentCheckoutReg.checkedInAt)}
                        </dd>
                      </div>
                    )}
                  </dl>

                  <button
                    type="button"
                    onClick={() => void openAddCampaignToCalendar(checkoutCampaign)}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                  >
                    <CalendarPlus className="w-4 h-4 text-blue-600" />
                    เพิ่มกิจกรรมนี้ลง Google Calendar ของฉัน
                  </button>
                </div>

                {/* Self-Cancellation Card */}
                {(() => {
                  const cancelCheck = canSelfCancelRegistration(
                    checkoutCampaign,
                    currentCheckoutReg
                  );
                  if (currentCheckoutReg.status === 'checked_in') {
                    return null;
                  }
                  return (
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          จัดการสิทธิ์เข้าร่วมกิจกรรม
                        </span>
                        <span className="text-[11px] text-slate-500">
                          ยกเลิกได้ไม่เกิน 1 วันก่อนงาน
                        </span>
                      </div>

                      {!cancelCheck.allowed ? (
                        <p className="text-xs text-amber-700 dark:text-amber-300 flex items-start gap-1.5">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{cancelCheck.reason}</span>
                        </p>
                      ) : confirmCancelCampaignId === checkoutCampaign.id ? (
                        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 space-y-2.5">
                          <p className="text-xs text-red-700 dark:text-red-300 font-medium">
                            ยืนยันการยกเลิกสิทธิ์เข้าร่วมกิจกรรมนี้ใช่หรือไม่?
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={cancellingId === checkoutCampaign.id}
                              onClick={() => void handleSelfCancelRegistration(checkoutCampaign)}
                              className="min-h-[44px] sm:min-h-[38px] px-4 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-60"
                            >
                              {cancellingId === checkoutCampaign.id
                                ? 'กำลังยกเลิก...'
                                : 'ยืนยันยกเลิกสิทธิ์'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmCancelCampaignId(null)}
                              className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                            >
                              ไม่ยกเลิก
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmCancelCampaignId(checkoutCampaign.id)}
                          className="w-full min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-red-200 dark:border-red-900 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          ยกเลิกการเข้าร่วมกิจกรรม
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>
            ) : (
              <form onSubmit={handleRegisterSubmit} className="space-y-4">
                {currentCheckoutReg?.status === 'cancelled' && (
                  <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs text-slate-600 dark:text-slate-300">
                    คุณเคยยกเลิกรายการสมัครก่อนหน้านี้ สามารถกรอกข้อมูลเพื่อสมัครเข้าร่วมใหม่ได้
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      ชื่อ-นามสกุลผู้เข้าร่วม <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="เช่น สมชาย ใจดี"
                      className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      LINE ID สำหรับติดต่อหน้างาน <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={lineUserId}
                      onChange={(e) => setLineUserId(e.target.value)}
                      placeholder="เช่น @somchai หรือ line_id"
                      className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      เบอร์โทรติดต่อ (ไม่บังคับ)
                    </label>
                    <input
                      type="tel"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="08X-XXX-XXXX"
                      className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      อีเมลติดต่อ (ไม่บังคับ)
                    </label>
                    <input
                      type="email"
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    หมายเหตุถึงทีมงาน (ถ้ามี)
                  </label>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="เช่น ข้อจำกัดด้านอาหาร หรือความต้องการพิเศษ"
                    className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2">
                  <Ticket className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <span>
                    เมื่อกดยืนยัน ระบบจะออกบัตร QR Code และรหัสตั๋วเช็กอินให้ทันทีโดยไม่ต้องยืนยันทางอีเมลหรือส่งข้อความกลับทาง LINE
                  </span>
                </div>

                {checkoutError && (
                  <p className="text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg p-2.5">
                    {checkoutError}
                  </p>
                )}
                {checkoutSuccess && (
                  <p className="text-xs text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-900 rounded-lg p-2.5">
                    {checkoutSuccess}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 active:scale-[0.98] disabled:opacity-60 transition-all duration-150 inline-flex items-center justify-center gap-2"
                >
                  <Users className="w-4 h-4" />
                  {submitting ? 'กำลังลงทะเบียน...' : 'ยืนยันสมัครเข้าร่วมกิจกรรมฟรี'}
                </button>
              </form>
            )}

            {checkoutError && currentCheckoutReg && currentCheckoutReg.status !== 'cancelled' && (
              <p className="text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg p-2.5">
                {checkoutError}
              </p>
            )}
            {checkoutSuccess && currentCheckoutReg && currentCheckoutReg.status !== 'cancelled' && (
              <p className="text-xs text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-900 rounded-lg p-2.5">
                {checkoutSuccess}
              </p>
            )}
          </div>
        </div>
      )}

      {/* First-Time PDPA Consent Modal */}
      {showPdpaModal && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <ShieldCheck className="w-5 h-5 text-blue-600 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    ความยินยอมคุ้มครองข้อมูลส่วนบุคคล (PDPA)
                  </h3>
                  <p className="text-xs text-slate-500">
                    กรุณายอมรับก่อนสมัครเข้าร่วมกิจกรรมครั้งแรก (เวอร์ชัน 1.0)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPdpaModal(false)}
                aria-label="ปิดหน้าต่าง PDPA"
                className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed max-h-56 overflow-y-auto">
              <p>
                Change makers เก็บรวบรวมและใช้ข้อมูลส่วนบุคคลของคุณ ได้แก่ ชื่อ-นามสกุล, LINE ID สำหรับติดต่อหน้างาน รวมถึงเบอร์โทรศัพท์และอีเมล (หากระบุ) เพื่อวัตถุประสงค์ดังต่อไปนี้:
              </p>
              <ul className="list-disc pl-4 space-y-1">
                <li>ออกบัตรเช็กอิน QR Code และรหัสตั๋วเข้าร่วมกิจกรรม</li>
                <li>ติดต่อประสานงานหน้างานหรือแจ้งเปลี่ยนแปลงกำหนดการกิจกรรม</li>
                <li>ตรวจสอบรายชื่อและเช็กอินผู้เข้าร่วม ณ วันจัดกิจกรรม</li>
              </ul>
              <p>
                ข้อมูลของคุณจะถูกจัดเก็บอย่างปลอดภัยในระบบขององค์กรและไม่นำไปเผยแพร่ต่อบุคคลภายนอกโดยไม่ได้รับอนุญาต
              </p>
            </div>

            <form onSubmit={handleAcceptPdpaAndRegister} className="space-y-4">
              <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={pdpaChecked}
                  onChange={(e) => setPdpaChecked(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>
                  ข้าพเจ้ารับทราบและยินยอมให้จัดเก็บข้อมูลส่วนบุคคลตามนโยบาย PDPA ขององค์กร
                </span>
              </label>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPdpaModal(false)}
                  className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={!pdpaChecked || pdpaSaving}
                  className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 active:scale-[0.98] disabled:opacity-50 transition-all duration-150"
                >
                  {pdpaSaving ? 'กำลังบันทึก...' : 'ยินยอมและสมัครเข้าร่วมทันที'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Campaign to Calendar Modal (No OAuth required for general public users) */}
      {pendingCalendarCampaign && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <CalendarPlus className="w-5 h-5 text-blue-600 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    เพิ่มกิจกรรมลงปฏิทินส่วนตัว
                  </h3>
                  <p className="text-xs text-slate-500">
                    ตรวจสอบวันเวลาและรายละเอียด แล้วเลือกเพิ่มลง Google Calendar หรือดาวน์โหลดไฟล์ .ics ได้ทันที
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingCalendarCampaign(null)}
                aria-label="ปิดหน้าต่างเพิ่มลงปฏิทิน"
                className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmAddCampaignToCalendar} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  ชื่อนัดหมาย
                </label>
                <input
                  type="text"
                  required
                  value={calDraftTitle}
                  onChange={(e) => setCalDraftTitle(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    เวลาเริ่ม (เวลาไทย)
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={calDraftStart}
                    onChange={(e) => setCalDraftStart(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    เวลาสิ้นสุด (เวลาไทย)
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={calDraftEnd}
                    onChange={(e) => setCalDraftEnd(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  สถานที่จัดกิจกรรม
                </label>
                <input
                  type="text"
                  value={calDraftLocation}
                  onChange={(e) => setCalDraftLocation(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  รายละเอียด
                </label>
                <textarea
                  rows={2}
                  value={calDraftNotes}
                  onChange={(e) => setCalDraftNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              {/* Universal 1-Click Actions for All Users (Never blocked by 403 access_denied) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <a
                  href={buildGoogleCalendarTemplateUrl({
                    summary: calDraftTitle || pendingCalendarCampaign.title,
                    description: calDraftNotes,
                    location: calDraftLocation,
                    allDay: false,
                    startDateTimeLocal: calDraftStart,
                    endDateTimeLocal: calDraftEnd,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  เพิ่มลง Google Calendar ทันที
                </a>
                <button
                  type="button"
                  onClick={() =>
                    downloadCalendarIcs(
                      {
                        summary: calDraftTitle || pendingCalendarCampaign.title,
                        description: calDraftNotes,
                        location: calDraftLocation,
                        allDay: false,
                        startDateTimeLocal: calDraftStart,
                        endDateTimeLocal: calDraftEnd,
                      },
                      `${pendingCalendarCampaign.id || 'event'}.ics`
                    )
                  }
                  className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-700 inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  ดาวน์โหลดไฟล์ปฏิทิน (.ics)
                </button>
              </div>

              {/* Optional OAuth API Sync (For allowlisted Test Users / Team) */}
              {workspaceConnected ? (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  {portalCalendars.length > 0 && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        บันทึกผ่าน API ไปยังปฏิทิน
                      </label>
                      <select
                        value={calTargetId}
                        onChange={(e) => setCalTargetId(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      >
                        {portalCalendars.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.summary}
                            {c.primary ? ' (หลัก)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {calError && (
                    <p className="text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-2.5">
                      {calError}
                    </p>
                  )}

                  {calSuccessMsg && (
                    <div className="p-3 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 text-xs text-teal-800 dark:text-teal-200 flex items-center justify-between gap-2">
                      <span>{calSuccessMsg}</span>
                      {calSuccessLink && (
                        <a
                          href={calSuccessLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-700 font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3 h-3" />
                          เปิดดู
                        </a>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPendingCalendarCampaign(null)}
                      className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
                    >
                      ปิด
                    </button>
                    <button
                      type="submit"
                      disabled={calSaving}
                      className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 active:scale-[0.98] disabled:opacity-60 transition-all duration-150"
                    >
                      {calSaving ? 'กำลังบันทึก...' : 'บันทึกผ่าน API ลงปฏิทิน'}
                    </button>
                  </div>
                </div>
              ) : (
                <details
                  open={Boolean(calError)}
                  className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300"
                >
                  <summary className="cursor-pointer select-none font-medium text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
                    สำหรับทีมงาน / Test users: เชื่อมต่อบัญชี Google Calendar API โดยตรง
                  </summary>
                  <div className="mt-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-3 text-center">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      บัญชีทั่วไปแนะนำให้ใช้ปุ่มสีน้ำเงิน &quot;เพิ่มลง Google Calendar ทันที&quot; ด้านบน (ไม่ต้องขอสิทธิ์ OAuth และไม่ติด 403 access_denied)
                    </p>
                    <div className="flex justify-center">
                      <GoogleWorkspaceSignInButton
                        busy={workspaceConnecting}
                        onClick={() => void handleConnectCalendarInModal()}
                      />
                    </div>
                    {calError && (
                      <p className="text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-3 text-left leading-relaxed">
                        {calError}
                      </p>
                    )}
                  </div>
                </details>
              )}
            </form>
          </div>
        </div>
      )}

      {/* 1-Tap Fullscreen QR Overlay for Onsite Scanning */}
      {fullscreenPass && (
        <div className="fixed inset-0 z-[80] bg-white dark:bg-slate-950 flex flex-col justify-between p-6">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
              บัตรเช็กอินหน้างาน (Digital Pass)
            </span>
            <button
              type="button"
              onClick={() => setFullscreenPass(null)}
              aria-label="ปิดหน้าจอ QR เต็มจอ"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex flex-col items-center justify-center text-center space-y-5 my-auto">
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 max-w-sm leading-snug">
              {fullscreenPass.title}
            </h2>
            <div className="p-4 rounded-3xl bg-white border-2 border-slate-200 shadow-sm">
              <img
                src={fullscreenPass.qrUrl}
                alt="QR Code เต็มจอสำหรับสแกนหน้างาน"
                className="w-72 h-72 object-contain"
              />
            </div>
            <div className="space-y-1">
              <p className="text-xs text-slate-500">รหัสตั๋วเช็กอิน</p>
              <p className="text-3xl font-bold font-mono tracking-widest text-blue-600 dark:text-blue-400">
                {fullscreenPass.code}
              </p>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300 pt-1">
                {fullscreenPass.fullName}
              </p>
            </div>
          </div>

          <div className="pt-4">
            <button
              type="button"
              onClick={() => setFullscreenPass(null)}
              className="w-full min-h-[48px] px-6 py-3 rounded-2xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold"
            >
              ปิดหน้าจอ QR เต็มจอ
            </button>
          </div>
        </div>
      )}

      {/* Team Staff Applicant & Attendee Roster Modal */}
      {applicantModalCampaign && isTeamStaff && (() => {
        const liveLoaded = loadedRosterCampaignId === applicantModalCampaign.id;
        const modalAttendance = getCampaignAttendanceDisplay(
          applicantModalCampaign,
          liveLoaded ? applicantRoster : undefined
        );
        const rosterStats = computeCampaignCountsFromRegistrations(applicantRoster);
        const visibleRoster = applicantRoster.filter((reg) => {
          if (applicantRosterFilter === 'all') return true;
          return reg.status === applicantRosterFilter;
        });

        return (
          <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4">
            <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 space-y-4 max-h-[88vh] flex flex-col">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden shrink-0" />
              <div className="flex items-start justify-between gap-3 shrink-0">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                    รายชื่อผู้สมัครและผู้เข้าร่วมจริง
                  </p>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {applicantModalCampaign.title}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    {modalAttendance.combinedFeedLabel}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setApplicantModalCampaign(null)}
                  aria-label="ปิดรายชื่อผู้สมัคร"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {!applicantRosterLoading && !applicantRosterError && (
                <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl overflow-x-auto shrink-0">
                  {[
                    { id: 'all' as const, label: 'ทั้งหมด', count: applicantRoster.length },
                    { id: 'confirmed' as const, label: 'รอเช็กอิน', count: rosterStats.pendingCheckInCount },
                    { id: 'checked_in' as const, label: 'ผู้เข้าร่วมแล้ว', count: rosterStats.checkedInCount },
                    { id: 'cancelled' as const, label: 'ยกเลิก', count: rosterStats.cancelledCount },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setApplicantRosterFilter(tab.id)}
                      className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap tabular-nums transition-colors ${
                        applicantRosterFilter === tab.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  ))}
                </div>
              )}

              {applicantRosterLoading ? (
                <p className="py-8 text-center text-xs text-slate-500">กำลังโหลดรายชื่อผู้สมัคร...</p>
              ) : applicantRosterError ? (
                <p className="text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-3">
                  {applicantRosterError}
                </p>
              ) : visibleRoster.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  ยังไม่มีรายชื่อในหมวดนี้สำหรับกิจกรรมนี้ในฐานข้อมูล
                </p>
              ) : (
                <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {visibleRoster.map((reg) => (
                    <div key={reg.uid} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {reg.fullName}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                          {reg.participantCode && (
                            <span className="font-mono font-medium text-blue-600 dark:text-blue-400">
                              {reg.participantCode}
                            </span>
                          )}
                          <span>
                            {reg.registrationSource === 'walk_in' ? 'Walk-in' : 'สมัครผ่านเว็บ'}
                          </span>
                          {reg.lineUserId && <span className="font-mono">LINE: {reg.lineUserId}</span>}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-medium ${
                          reg.status === 'checked_in'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : reg.status === 'confirmed'
                            ? 'text-teal-700 dark:text-teal-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {reg.status === 'checked_in'
                          ? 'ผู้เข้าร่วม (เช็กอินแล้ว)'
                          : reg.status === 'confirmed'
                          ? 'ผู้สมัคร (รอเช็กอิน)'
                          : reg.status === 'cancelled'
                          ? 'ยกเลิกแล้ว'
                          : reg.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
};
