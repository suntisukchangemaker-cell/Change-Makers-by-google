import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  MapPin,
  QrCode,
  ShieldCheck,
  Ticket,
  Users,
  X,
} from 'lucide-react';
import {
  db,
  handleFirestoreError,
  OperationType,
  stripUndefined,
} from '../lib/firebase';
import {
  createCalendarEvent,
  listCalendars,
  parseCampaignDateRange,
  toLocalDateTimeInput,
  type CalendarListEntry,
} from '../lib/googleCalendar';
import {
  connectGoogleWorkspace,
  getWorkspaceAccessToken,
  initWorkspaceAuth,
} from '../lib/googleWorkspace';
import {
  canSelfCancelRegistration,
  encodeCheckInQrPayload,
  generateCheckInToken,
  generateParticipantCode,
} from '../lib/registrationUtils';
import { HERO_CIVIC_IMG, STARTER_ARTICLES, STARTER_CAMPAIGNS } from '../lib/seedData';
import type {
  Article,
  Campaign,
  CampaignRegistration,
  UserPrivate,
  UserPublic,
} from '../types';
import { CalendarWorkspace } from './CalendarWorkspace';
import { GoogleWorkspaceSignInButton } from './GoogleWorkspaceSignInButton';

interface PortalAppProps {
  currentUser: UserPublic | null;
  userEmail: string;
  onRequireAuth: () => void;
}

export const PortalApp: React.FC<PortalAppProps> = ({
  currentUser,
  userEmail,
  onRequireAuth,
}) => {
  const [campaigns, setCampaigns] = useState<Campaign[]>(STARTER_CAMPAIGNS);
  const [articles, setArticles] = useState<Article[]>(STARTER_ARTICLES);
  const [myRegistrations, setMyRegistrations] = useState<Record<string, CampaignRegistration>>({});
  const [userPrivate, setUserPrivate] = useState<UserPrivate | null>(null);
  const [loading, setLoading] = useState(true);

  const [activeFilter, setActiveFilter] = useState<
    'all' | 'campaigns' | 'news' | 'calendar' | 'mine'
  >('all');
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

  const leadArticle = useMemo(() => {
    return articles[0] || STARTER_ARTICLES[0];
  }, [articles]);

  const secondaryArticles = useMemo(() => {
    return articles.slice(1);
  }, [articles]);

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
    const parsed = parseCampaignDateRange(camp.eventDate);
    let startLocal = parsed.startDateTimeLocal;
    let endLocal = parsed.endDateTimeLocal;
    if (camp.eventStartAt) {
      const exactStart = toLocalDateTimeInput(camp.eventStartAt);
      if (exactStart) {
        startLocal = exactStart;
        const startMs = Date.parse(camp.eventStartAt);
        if (Number.isFinite(startMs)) {
          const threeHoursLater = new Date(startMs + 3 * 60 * 60 * 1000).toISOString();
          endLocal = toLocalDateTimeInput(threeHoursLater) || endLocal;
        }
      }
    }

    setPendingCalendarCampaign(camp);
    setCalDraftTitle(camp.title);
    setCalDraftStart(startLocal);
    setCalDraftEnd(endLocal);
    setCalDraftLocation(camp.location || '');
    setCalDraftNotes(
      `${camp.summary}${camp.eventDate ? `\nกำหนดการ: ${camp.eventDate}` : ''}`
    );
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
      await connectGoogleWorkspace();
      setWorkspaceConnected(true);
      await loadPortalCalendars();
    } catch (err) {
      setCalError(err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อ Google Calendar ได้');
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

  const renderRegStatusBadgeClass = (reg: CampaignRegistration) => {
    if (reg.status === 'checked_in') {
      return 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
    }
    if (reg.status === 'confirmed') {
      return 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800';
    }
    if (reg.status === 'cancelled') {
      return 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700';
    }
    return 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800';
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
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8 pb-24 md:pb-12">
      {/* Editorial Hero Section */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="lg:col-span-7 relative min-h-[240px] sm:min-h-[320px] bg-slate-200 dark:bg-slate-800">
          <img
            src={leadArticle.coverImage || HERO_CIVIC_IMG}
            alt={leadArticle.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
        <div className="lg:col-span-5 p-6 sm:p-8 flex flex-col justify-between gap-5">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>{leadArticle.category}</span>
              <span aria-hidden="true">·</span>
              <span>
                {leadArticle.articleType === 'project_recap' ? 'สรุปผลโครงการ' : 'ข่าวสารหลัก'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{leadArticle.authorName}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 leading-tight [text-wrap:balance]">
              {leadArticle.title}
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              {leadArticle.excerpt}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSelectedArticle(leadArticle)}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors whitespace-nowrap"
            >
              อ่านเรื่องราวฉบับเต็ม
            </button>
            <button
              type="button"
              onClick={() => setActiveFilter('campaigns')}
              className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              ดูกิจกรรมที่เปิดรับ
            </button>
          </div>
        </div>
      </section>

      {/* Segmented Filter Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl overflow-x-auto max-w-full">
          {[
            { id: 'all', label: 'ทั้งหมด' },
            { id: 'campaigns', label: 'กิจกรรมเปิดรับสมัคร' },
            { id: 'news', label: 'ข่าวและสรุปผลโครงการ' },
            { id: 'calendar', label: 'ปฏิทินกิจกรรม' },
            { id: 'mine', label: `กิจกรรมของฉัน (${activeRegisteredCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveFilter(tab.id as typeof activeFilter)}
              className={`min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeFilter === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {[1, 2].map((i) => (
            <div
              key={i}
              className="h-80 rounded-2xl bg-slate-200/60 dark:bg-slate-800/60 animate-pulse"
            />
          ))}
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
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span>{camp.eventDate || 'ตามกำหนดการ'}</span>
                          <span aria-hidden="true">·</span>
                          <span>สมัครฟรี</span>
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {camp.title}
                        </h3>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap ${renderRegStatusBadgeClass(
                          reg
                        )}`}
                      >
                        {renderRegStatusText(reg)}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs space-y-1.5">
                      {reg.participantCode && !isCancelled && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">รหัสตั๋วเช็กอิน</span>
                          <span className="font-mono font-bold text-sm text-blue-600 dark:text-blue-400">
                            {reg.participantCode}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">ชื่อผู้สมัคร</span>
                        <span className="font-medium text-slate-800 dark:text-slate-100">
                          {reg.fullName}
                        </span>
                      </div>
                      {reg.lineUserId && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">LINE ID หน้างาน</span>
                          <span className="font-mono text-slate-700 dark:text-slate-200">
                            {reg.lineUserId}
                          </span>
                        </div>
                      )}
                      {reg.checkedInAt && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">เวลาเช็กอิน</span>
                          <span className="font-mono text-emerald-700 dark:text-emerald-400">
                            {new Date(reg.checkedInAt).toLocaleString('th-TH')}
                          </span>
                        </div>
                      )}
                    </div>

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

      {/* Active Campaigns Grid */}
      {(activeFilter === 'all' || activeFilter === 'campaigns') && (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              โครงการและกิจกรรมที่เปิดรับสมัคร
            </h2>
            <span className="text-xs text-slate-500 tabular-nums">
              {campaigns.length} กิจกรรม
            </span>
          </div>

          {campaigns.length === 0 ? (
            <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-sm text-slate-500">
              ยังไม่มีกิจกรรมที่เผยแพร่ในขณะนี้
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {campaigns.map((camp) => {
                const reg = myRegistrations[camp.id];
                const isActiveReg =
                  reg && (reg.status === 'confirmed' || reg.status === 'checked_in');
                const totalTaken = camp.confirmedCount || 0;
                const remaining =
                  camp.capacityMode === 'limited'
                    ? Math.max(0, camp.maxParticipants - totalTaken)
                    : null;
                const isFull =
                  camp.status !== 'published' ||
                  (camp.capacityMode === 'limited' && remaining === 0);

                return (
                  <article
                    key={camp.id}
                    className="flex flex-col justify-between bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden"
                  >
                    <div>
                      <div className="aspect-[16/9] bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <img
                          src={camp.coverImage || HERO_CIVIC_IMG}
                          alt={camp.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="p-5 sm:p-6 space-y-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span>{camp.category || 'กิจกรรมภาคพลเมือง'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-teal-700 dark:text-teal-400">
                            สมัครฟรีไม่มีค่าใช้จ่าย
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {camp.capacityMode === 'unlimited'
                              ? `ผู้สมัคร ${totalTaken} คน (ไม่จำกัดจำนวน)`
                              : `เหลือ ${remaining} / ${camp.maxParticipants} ที่นั่ง`}
                          </span>
                        </div>

                        <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                          {camp.title}
                        </h3>
                        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {camp.summary}
                        </p>

                        <div className="pt-1 space-y-1 text-xs text-slate-500 dark:text-slate-400">
                          {camp.eventDate && (
                            <div className="flex items-center gap-2">
                              <Calendar className="w-3.5 h-3.5 shrink-0" />
                              <span>{camp.eventDate}</span>
                            </div>
                          )}
                          {camp.location && (
                            <div className="flex items-center gap-2">
                              <MapPin className="w-3.5 h-3.5 shrink-0" />
                              <span>{camp.location}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="px-5 sm:px-6 pb-5 sm:pb-6 pt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 dark:border-slate-800">
                      {isActiveReg ? (
                        <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
                          {renderRegStatusText(reg)}
                          {reg.participantCode ? ` (${reg.participantCode})` : ''}
                        </span>
                      ) : reg?.status === 'cancelled' ? (
                        <span className="text-xs text-slate-500">
                          เคยยกเลิกสิทธิ์ (สมัครใหม่ได้)
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500">
                          {camp.status !== 'published'
                            ? 'ปิดรับสมัครแล้ว'
                            : isFull
                            ? 'ที่นั่งเต็มแล้ว'
                            : 'เปิดรับลงทะเบียน'}
                        </span>
                      )}

                      <div className="flex items-center gap-2 ml-auto">
                        <button
                          type="button"
                          onClick={() => void openAddCampaignToCalendar(camp)}
                          title="เพิ่มกิจกรรมนี้ลง Google Calendar"
                          className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <CalendarPlus className="w-3.5 h-3.5 text-blue-600" />
                          เพิ่มลงปฏิทิน
                        </button>
                        <button
                          type="button"
                          disabled={!isActiveReg && isFull}
                          onClick={() => openCheckout(camp)}
                          className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                            isActiveReg
                              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90'
                              : isFull
                              ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 cursor-not-allowed'
                              : 'bg-blue-600 text-white hover:bg-blue-700'
                          }`}
                        >
                          {isActiveReg ? 'ดูบัตร QR / จัดการสิทธิ์' : 'สมัครเข้าร่วมกิจกรรม'}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* News & Post-Project Recap Section */}
      {(activeFilter === 'all' || activeFilter === 'news') && (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              ข่าวสารประชาสัมพันธ์และสรุปผลหลังจบโครงการ
            </h2>
            <span className="text-xs text-slate-500 tabular-nums">
              {articles.length} บทความ
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {(activeFilter === 'news' ? articles : secondaryArticles).map((art) => (
              <article
                key={art.id}
                onClick={() => setSelectedArticle(art)}
                className="cursor-pointer group bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col sm:flex-row"
              >
                <div className="sm:w-44 h-44 sm:h-auto shrink-0 bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <img
                    src={art.coverImage || HERO_CIVIC_IMG}
                    alt={art.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                  />
                </div>
                <div className="p-5 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>
                        {art.articleType === 'project_recap'
                          ? 'สรุปผลโครงการ (จาก Web 2)'
                          : 'ข่าวสาร'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{art.category}</span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 transition-colors">
                      {art.title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                      {art.excerpt}
                    </p>
                  </div>
                  <span className="text-xs font-medium text-blue-600 inline-flex items-center gap-1">
                    <FileText className="w-3.5 h-3.5" />
                    อ่านต่อ
                  </span>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Article Reader Modal */}
      {selectedArticle && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="relative h-52 sm:h-64 bg-slate-200 dark:bg-slate-800 shrink-0">
              <img
                src={selectedArticle.coverImage || HERO_CIVIC_IMG}
                alt={selectedArticle.title}
                referrerPolicy="no-referrer"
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
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300 leading-relaxed">
                {selectedArticle.excerpt}
              </p>
              <div className="border-t border-slate-200 dark:border-slate-800 pt-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line max-w-prose">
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
              <div>
                <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
                  ลงทะเบียนเข้าร่วมฟรี (ไม่มีค่าใช้จ่าย)
                </p>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {checkoutCampaign.title}
                </h2>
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
                {/* Digital Check-in Pass Card */}
                <div className="p-5 rounded-2xl border border-teal-200 dark:border-teal-900 bg-teal-50/60 dark:bg-teal-950/30 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <CheckCircle2 className="w-6 h-6 text-teal-600 shrink-0" />
                      <div>
                        <p className="text-sm font-semibold text-teal-900 dark:text-teal-200">
                          {renderRegStatusText(currentCheckoutReg)}
                        </p>
                        <p className="text-xs text-teal-700 dark:text-teal-300">
                          แสดง QR Code หรือรหัสตั๋วด้านล่างเพื่อเช็กอินหน้างาน (ไม่ต้องส่งยืนยันทางแชท/อีเมล)
                        </p>
                      </div>
                    </div>
                  </div>

                  {passQrUrl && (
                    <div className="flex flex-col items-center gap-3 bg-white p-4 rounded-xl border border-slate-200">
                      <img
                        src={passQrUrl}
                        alt="Digital Check-in QR Pass"
                        className="w-44 h-44 object-contain"
                      />
                      <div className="text-center space-y-0.5">
                        <p className="text-[11px] text-slate-500">รหัสตั๋วเช็กอิน (Ticket Code)</p>
                        <p className="text-xl font-bold font-mono tracking-wider text-slate-900">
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
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5"
                        >
                          <QrCode className="w-4 h-4" />
                          ขยาย QR เต็มจอสำหรับสแกนหน้างาน
                        </button>
                        <a
                          href={passQrUrl}
                          download={`civichub-pass-${
                            currentCheckoutReg.participantCode || checkoutCampaign.id
                          }.png`}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          บันทึกภาพ QR
                        </a>
                      </div>
                    </div>
                  )}

                  <div className="p-3.5 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-teal-200/70 dark:border-teal-900 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">ชื่อผู้สมัคร</span>
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {currentCheckoutReg.fullName}
                      </span>
                    </div>
                    {currentCheckoutReg.lineUserId && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">LINE ID หน้างาน</span>
                        <span className="font-mono text-slate-800 dark:text-slate-200">
                          {currentCheckoutReg.lineUserId}
                        </span>
                      </div>
                    )}
                    {currentCheckoutReg.contactPhone && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">เบอร์โทร</span>
                        <span className="font-mono text-slate-800 dark:text-slate-200">
                          {currentCheckoutReg.contactPhone}
                        </span>
                      </div>
                    )}
                    {currentCheckoutReg.checkedInAt && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">เช็กอินเมื่อ</span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          {new Date(currentCheckoutReg.checkedInAt).toLocaleString('th-TH')}
                        </span>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void openAddCampaignToCalendar(checkoutCampaign)}
                    className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-800 text-xs font-medium text-teal-800 dark:text-teal-200 hover:bg-teal-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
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
                              className="min-h-[38px] px-4 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-60"
                            >
                              {cancellingId === checkoutCampaign.id
                                ? 'กำลังยกเลิก...'
                                : 'ยืนยันยกเลิกสิทธิ์'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmCancelCampaignId(null)}
                              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                            >
                              ไม่ยกเลิก
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmCancelCampaignId(checkoutCampaign.id)}
                          className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-red-200 dark:border-red-900 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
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
                  <p className="text-xs text-red-600 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg p-2.5">
                    {checkoutError}
                  </p>
                )}
                {checkoutSuccess && (
                  <p className="text-xs text-teal-700 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-900 rounded-lg p-2.5">
                    {checkoutSuccess}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Users className="w-4 h-4" />
                  {submitting ? 'กำลังลงทะเบียน...' : 'ยืนยันสมัครเข้าร่วมกิจกรรมฟรี'}
                </button>
              </form>
            )}

            {checkoutError && currentCheckoutReg && currentCheckoutReg.status !== 'cancelled' && (
              <p className="text-xs text-red-600 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg p-2.5">
                {checkoutError}
              </p>
            )}
            {checkoutSuccess && currentCheckoutReg && currentCheckoutReg.status !== 'cancelled' && (
              <p className="text-xs text-teal-700 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-900 rounded-lg p-2.5">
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
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-blue-600 shrink-0" />
                <div>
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
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed max-h-56 overflow-y-auto">
              <p>
                CivicHub เก็บรวบรวมและใช้ข้อมูลส่วนบุคคลของคุณ ได้แก่ ชื่อ-นามสกุล, LINE ID สำหรับติดต่อหน้างาน รวมถึงเบอร์โทรศัพท์และอีเมล (หากระบุ) เพื่อวัตถุประสงค์ดังต่อไปนี้:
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
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={!pdpaChecked || pdpaSaving}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
                >
                  {pdpaSaving ? 'กำลังบันทึก...' : 'ยินยอมและสมัครเข้าร่วมทันที'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Campaign to Google Calendar Preview & Confirmation Modal */}
      {pendingCalendarCampaign && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <CalendarPlus className="w-5 h-5 text-blue-600 shrink-0" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    เพิ่มกิจกรรมลง Google Calendar
                  </h3>
                  <p className="text-xs text-slate-500">
                    ตรวจสอบวันเวลาและรายละเอียดก่อนบันทึกลงปฏิทินของคุณ
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingCalendarCampaign(null)}
                aria-label="ปิดหน้าต่างเพิ่มลงปฏิทิน"
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!workspaceConnected ? (
              <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-center space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  เชื่อมต่อบัญชี Google เพื่อเพิ่มกิจกรรม{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    "{pendingCalendarCampaign.title}"
                  </span>{' '}
                  ลงใน Google Calendar ของคุณได้โดยตรง
                </p>
                <div className="flex justify-center">
                  <GoogleWorkspaceSignInButton
                    busy={workspaceConnecting}
                    onClick={() => void handleConnectCalendarInModal()}
                  />
                </div>
                {calError && <p className="text-xs text-red-600">{calError}</p>}
              </div>
            ) : (
              <form onSubmit={handleConfirmAddCampaignToCalendar} className="space-y-3.5">
                {portalCalendars.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      บันทึกไปยังปฏิทิน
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

                {calError && (
                  <p className="text-xs text-red-600 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-2.5">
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
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-teal-300 font-medium inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <ExternalLink className="w-3 h-3" />
                        เปิดดู
                      </a>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setPendingCalendarCampaign(null)}
                    className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
                  >
                    ปิด
                  </button>
                  <button
                    type="submit"
                    disabled={calSaving}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-60"
                  >
                    {calSaving ? 'กำลังบันทึก...' : 'ยืนยันเพิ่มลง Google Calendar'}
                  </button>
                </div>
              </form>
            )}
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
    </div>
  );
};
