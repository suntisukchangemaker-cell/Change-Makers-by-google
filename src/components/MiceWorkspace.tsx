import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bold,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  ExternalLink,
  Heading2,
  ImagePlus,
  Link2,
  List,
  ListOrdered,
  MapPin,
  Plus,
  QrCode,
  Search,
  Share2,
  Ticket,
  Users,
  XCircle,
} from 'lucide-react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import type {
  CivicEvent,
  EventRegistration,
  FlowStage,
  OrgMember,
  OrgRoleType,
  Organization,
  Post,
  UserPrivate,
  UserPublic,
} from '../types';
import { db, stripUndefined } from '../lib/firebase';
import {
  formatDateDDMMYYYY,
  formatDateTimeDDMMYYYY,
  formatTimeHHMM,
  fromBangkokDateTimeLocalInput,
  toBangkokDateTimeLocalInput,
} from '../lib/dateFormat';
import {
  buildGoogleCalendarUrl,
  buildIcsContent,
  buildRegistrationsCsv,
  canSelfCancelRegistration,
  canUserStaffCheckIn,
  canViewEvent,
  formatSeatSummary,
  formatThaiBaht,
  generateOpaqueQrToken,
  getEventFee,
  getEventPhase,
  getRegisterCtaLabel,
  getSafeActiveCount,
  hasUnlimitedCapacity,
  isWithinCheckInWindow,
  parseScannedQrToken,
  registrationMatchesSearch,
  type RegistrationSearchContact,
  PDPA_CONSENT_VERSION,
  validateEventInput,
} from '../lib/eventUtils';
import { canViewPostOnNewsWeb, getAllowedFlowStagesForRole, addTagToList, normalizeTagInput, MAX_POST_TAGS } from '../lib/postUtils';
import { isSafeHttpUrl, isSafeImageUrl, sanitizePlainText } from '../lib/sanitize';
import { buildEventShareUrl, shareOrCopyLink } from '../lib/shareUtils';
import { uploadMediaImage } from '../lib/mediaClient';
import { parseArticleTextToBlocks } from '../lib/postContentParser';
import { calendarOutcomeNote, friendlyRegistrationError, registerForEvent } from '../lib/eventRegistration';
import { tryDeleteFromGoogleCalendar } from '../lib/googleClient';
import { EventGoogleActions } from './GoogleSettingsSections';
import { DriveAttachButton } from './DriveAttachButton';
import { PostBodyRenderer } from './PostBodyRenderer';
import { MentionInput } from './MentionInput';

interface MiceWorkspaceProps {
  mode: 'public' | 'manage';
  events: CivicEvent[];
  posts: Post[];
  currentUid: string | null;
  currentDisplayName: string;
  orgRoleMap: Record<string, OrgRoleType>;
  activeOrg?: Organization | null;
  activeOrgRole?: OrgRoleType | null;
  activeOrgMembers?: OrgMember[];
  selectedEventId: string | null;
  isPassView: boolean;
  onNavigateEventsList: () => void;
  onNavigateEventDetail: (eventId: string) => void;
  onNavigateEventPass: (eventId: string) => void;
  onNavigateArticle: (slug: string) => void;
  /** Optional: link the signed-in reader to their /my-events schedule. */
  onNavigateMyEvents?: () => void;
  onRequireLogin: (returnPath: string) => void;
}

const FLOW_LABEL: Record<FlowStage, string> = {
  draft: 'ร่าง (Draft)',
  members_portal: 'สมาชิกเว็บ (Members Portal)',
  org_members: 'สมาชิกองค์กร (Org Members)',
  public: 'สาธารณะ (Public)',
};

export const MiceWorkspace: React.FC<MiceWorkspaceProps> = ({
  mode,
  events,
  posts,
  currentUid,
  currentDisplayName,
  orgRoleMap,
  activeOrg,
  activeOrgRole,
  activeOrgMembers = [],
  selectedEventId,
  isPassView,
  onNavigateEventsList,
  onNavigateEventDetail,
  onNavigateEventPass,
  onNavigateArticle,
  onNavigateMyEvents,
  onRequireLogin,
}) => {
  const [myRegistration, setMyRegistration] = useState<EventRegistration | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Staff Roster & Check-in Desk state
  const [roster, setRoster] = useState<EventRegistration[]>([]);
  // Live name/contact lookup per attendee, merged over the registration
  // snapshot for the check-in desk search (private doc reads fail silently
  // for staff who may not open it; the snapshot still covers the search).
  const [rosterContacts, setRosterContacts] = useState<Record<string, RegistrationSearchContact>>({});
  const [rosterSearch, setRosterSearch] = useState('');
  const [manualQrInput, setManualQrInput] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Manage mode Event Form state
  const [editingEvent, setEditingEvent] = useState<CivicEvent | null>(null);
  const [isCreatingEvent, setIsCreatingEvent] = useState(false);
  const [evTitle, setEvTitle] = useState('');
  const [evDesc, setEvDesc] = useState('');
  const [evStartLocal, setEvStartLocal] = useState('');
  const [evEndLocal, setEvEndLocal] = useState('');
  const [evVenueName, setEvVenueName] = useState('');
  const [evVenueAddress, setEvVenueAddress] = useState('');
  const [evMapUrl, setEvMapUrl] = useState('');
  const [evCapacity, setEvCapacity] = useState('50');
  const [evFee, setEvFee] = useState('0');
  const [evOpenLocal, setEvOpenLocal] = useState('');
  const [evCloseLocal, setEvCloseLocal] = useState('');
  const [evFlowStage, setEvFlowStage] = useState<FlowStage>('draft');
  const [evStaffUids, setEvStaffUids] = useState<string[]>([]);
  const [evFormErrors, setEvFormErrors] = useState<Record<string, string>>({});
  const [evTags, setEvTags] = useState<string[]>([]);
  const [evTagInput, setEvTagInput] = useState('');
  const [evCoverImage, setEvCoverImage] = useState('');
  const [evCoverUploading, setEvCoverUploading] = useState(false);
  const [evInlineUploading, setEvInlineUploading] = useState(false);
  const [showEvLinkInserter, setShowEvLinkInserter] = useState(false);
  const [evLinkUrl, setEvLinkUrl] = useState('');
  const [evLinkLabel, setEvLinkLabel] = useState('');
  const [evLinkError, setEvLinkError] = useState<string | null>(null);
  const [evSearch, setEvSearch] = useState('');
  const [evTagFilter, setEvTagFilter] = useState('');
  const evDescRef = useRef<HTMLTextAreaElement | null>(null);
  const evCoverInputRef = useRef<HTMLInputElement | null>(null);
  const evInlineInputRef = useRef<HTMLInputElement | null>(null);
  const [confirmScheduleEditModal, setConfirmScheduleEditModal] = useState(false);
  const [cancelEventTarget, setCancelEventTarget] = useState<CivicEvent | null>(null);
  const [permDeleteEventTarget, setPermDeleteEventTarget] = useState<CivicEvent | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState('');
  const [manageRosterEventId, setManageRosterEventId] = useState<string | null>(null);
  const [sharedEventId, setSharedEventId] = useState<string | null>(null);
  const [pdpaPromptEvent, setPdpaPromptEvent] = useState<CivicEvent | null>(null);
  const [pdpaBusy, setPdpaBusy] = useState(false);
  const [pdpaError, setPdpaError] = useState<string | null>(null);
  // List-card registration: per-card busy/feedback and whether the PDPA
  // prompt was opened from a card (stay on the list) or the detail page.
  const [cardBusyId, setCardBusyId] = useState<string | null>(null);
  const [cardFeedback, setCardFeedback] = useState<
    Record<string, { kind: 'success' | 'error'; text: string }>
  >({});
  const [cardRegisteredIds, setCardRegisteredIds] = useState<string[]>([]);
  const [pdpaViaCard, setPdpaViaCard] = useState(false);
  const processQrCheckInRef = useRef<
    (event: CivicEvent, rawQrOrUid: string, byUid?: boolean) => Promise<void>
  >(async () => {});

  const handleShareEvent = async (event: CivicEvent) => {
    const url = buildEventShareUrl(event.id);
    try {
      await shareOrCopyLink({
        url,
        title: event.title,
        text: `${event.title} · ${formatDateDDMMYYYY(event.startAt)} ${formatTimeHHMM(event.startAt)}`,
      });
      setSharedEventId(event.id);
      window.setTimeout(() => setSharedEventId((prev) => (prev === event.id ? null : prev)), 2500);
    } catch {
      // User cancelled native share sheet
    }
  };

  const selectedEvent = useMemo(
    () => (selectedEventId ? events.find((e) => e.id === selectedEventId) : undefined),
    [events, selectedEventId]
  );

  // Google Drive saving is an Org Members (and above) feature.
  const isDriveEligibleUser = Boolean(
    currentUid &&
      (Object.values(orgRoleMap).some((r) => r && r !== 'web_member') ||
        (activeOrgRole && activeOrgRole !== 'web_member'))
  );

  // Subscribe to current user's registration on selected event
  useEffect(() => {
    if (!selectedEventId || !currentUid) {
      setMyRegistration(null);
      return;
    }
    const regRef = doc(db, 'events', selectedEventId, 'registrations', currentUid);
    return onSnapshot(
      regRef,
      (snap) => {
        setMyRegistration(snap.exists() ? (snap.data() as EventRegistration) : null);
      },
      () => setMyRegistration(null)
    );
  }, [selectedEventId, currentUid]);

  // Remember which listed events this reader already joined, so list cards
  // can show "ลงทะเบียนแล้ว" instead of inviting a duplicate registration.
  useEffect(() => {
    if (mode !== 'public' || !currentUid) return;
    let cancelled = false;
    void (async () => {
      const hits: string[] = [];
      for (const ev of events) {
        try {
          const snap = await getDoc(doc(db, 'events', ev.id, 'registrations', currentUid));
          if (!cancelled && snap.exists() && snap.data().status !== 'cancelled') {
            hits.push(ev.id);
          }
        } catch {
          // No access to this registration (e.g. org-only event): skip it.
        }
      }
      if (!cancelled && hits.length > 0) {
        setCardRegisteredIds((prev) => Array.from(new Set([...prev, ...hits])));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, currentUid, events]);

  // Generate QR code image >= 240px when viewing QR Pass
  useEffect(() => {
    if (!isPassView || !myRegistration || myRegistration.status === 'cancelled') {
      setQrDataUrl('');
      return;
    }
    const payload = JSON.stringify({
      eventId: myRegistration.eventId,
      qrToken: myRegistration.qrToken,
    });
    void QRCode.toDataURL(payload, { width: 280, margin: 2 }).then(setQrDataUrl);
  }, [isPassView, myRegistration]);

  // Subscribe to event registrations in Manage mode when Roster / Check-in Desk is open
  const targetManageEvent = useMemo(
    () => (manageRosterEventId ? events.find((e) => e.id === manageRosterEventId) : undefined),
    [events, manageRosterEventId]
  );

  useEffect(() => {
    if (!manageRosterEventId) {
      setRoster([]);
      return;
    }
    const q = collection(db, 'events', manageRosterEventId, 'registrations');
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as EventRegistration)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setRoster(list);
      },
      () => setRoster([])
    );
  }, [manageRosterEventId]);

  // Look up live profile/contact details for everyone on the roster so the
  // check-in search can match first/last name, display name, phone, LINE ID
  // and email even when the registration snapshot predates those fields.
  const rosterUidKey = useMemo(
    () => Array.from(new Set(roster.map((r) => r.uid))).sort().join(','),
    [roster]
  );
  useEffect(() => {
    if (!manageRosterEventId || !rosterUidKey) {
      setRosterContacts({});
      return;
    }
    let cancelled = false;
    const uids = rosterUidKey.split(',');
    void (async () => {
      const entries = await Promise.all(
        uids.map(async (uid) => {
          const contact: RegistrationSearchContact = {};
          try {
            const pubSnap = await getDoc(doc(db, 'users_public', uid));
            if (pubSnap.exists()) {
              const pub = pubSnap.data() as UserPublic;
              contact.firstName = pub.firstName;
              contact.middleName = pub.middleName;
              contact.lastName = pub.lastName;
              contact.displayName = pub.displayName;
            }
          } catch {
            // Public profile unreadable: snapshot fields still apply.
          }
          try {
            const privSnap = await getDoc(doc(db, 'users_private', uid));
            if (privSnap.exists()) {
              const priv = privSnap.data() as UserPrivate;
              contact.phone = priv.phone;
              contact.lineContactId = priv.lineContactId;
              contact.lineUserId = priv.lineUserId;
              contact.email = priv.email;
              contact.contactEmail = priv.contactEmail;
            }
          } catch {
            // Private profile is owner/admin-only by design; the snapshot
            // taken at registration time covers phone/LINE/email instead.
          }
          return [uid, contact] as const;
        })
      );
      if (!cancelled) setRosterContacts(Object.fromEntries(entries));
    })();
    return () => {
      cancelled = true;
    };
  }, [manageRosterEventId, rosterUidKey]);

  // Trigger login redirect when visiting QR pass directly as guest (avoid setState during render)
  useEffect(() => {
    if (
      mode === 'public' &&
      selectedEventId &&
      isPassView &&
      selectedEvent &&
      canViewEvent(selectedEvent, currentUid, orgRoleMap[selectedEvent.orgId] || null) &&
      !currentUid
    ) {
      onRequireLogin(`/events/${selectedEvent.id}/pass`);
    }
  }, [mode, selectedEventId, isPassView, selectedEvent, currentUid, orgRoleMap, onRequireLogin]);

  // Camera QR scanner loop via jsQR
  useEffect(() => {
    if (!cameraActive || !targetManageEvent) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;

    const startScan = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (videoRef.current && !cancelled) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const tick = () => {
          if (cancelled || !videoRef.current || !canvasRef.current) return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (v.readyState === v.HAVE_ENOUGH_DATA) {
            c.width = v.videoWidth;
            c.height = v.videoHeight;
            const ctx = c.getContext('2d');
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height);
              const imgData = ctx.getImageData(0, 0, c.width, c.height);
              const code = jsQR(imgData.data, imgData.width, imgData.height);
              if (code?.data) {
                setCameraActive(false);
                void processQrCheckInRef.current(targetManageEvent, code.data);
                return;
              }
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        setActionError('ไม่สามารถเข้าถึงกล้องได้ กรุณากรอกรหัสเช็กอิน หรือค้นหาด้วยชื่อ นามสกุล เบอร์โทร LINE ID หรืออีเมล');
        setCameraActive(false);
      }
    };

    void startScan();
    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [cameraActive, targetManageEvent?.id]);

  // Atomic Register Transaction (FR-MICE-04, FR-MICE-05, TC-MICE-06)
  const performRegistration = async (event: CivicEvent, viaCard = false) => {
    if (!currentUid) return;
    setActionBusy(true);
    setActionError(null);
    setActionMsg(null);
    try {
      const { calendarOutcome } = await registerForEvent({
        event,
        uid: currentUid,
        displayName: currentDisplayName,
      });
      const calNote = calendarOutcomeNote(calendarOutcome);
      if (viaCard) {
        // Stay on the list: the card itself shows the new status right away.
        setCardRegisteredIds((prev) =>
          prev.includes(event.id) ? prev : [...prev, event.id]
        );
        setCardFeedback((prev) => ({
          ...prev,
          [event.id]: {
            kind: 'success',
            text: `ลงทะเบียนสำเร็จแล้ว ขอบคุณที่เข้าร่วม${calNote} กดปุ่มด้านบนเพื่อดูบัตร QR ของคุณ`,
          },
        }));
      } else {
        setActionMsg(`ลงทะเบียนสำเร็จ!${calNote} กำลังแสดงบัตร QR Pass`);
        onNavigateEventPass(event.id);
      }
    } catch (err) {
      if (viaCard) {
        setCardFeedback((prev) => ({
          ...prev,
          [event.id]: { kind: 'error', text: friendlyRegistrationError(err) },
        }));
      } else {
        setActionError(friendlyRegistrationError(err));
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleRegister = async (event: CivicEvent) => {
    if (!currentUid) {
      onRequireLogin(`/events/${event.id}`);
      return;
    }
    if (event.flowStage === 'org_members' && (!orgRoleMap[event.orgId] || orgRoleMap[event.orgId] === 'web_member')) {
      setActionError('กิจกรรมนี้จำกัดเฉพาะสมาชิกขององค์กรเท่านั้น');
      return;
    }

    setActionError(null);
    try {
      const privSnap = await getDoc(doc(db, 'users_private', currentUid));
      const consent = privSnap.exists() ? privSnap.data() : null;
      if (
        !consent ||
        consent.pdpaAccepted !== true ||
        consent.pdpaVersion !== PDPA_CONSENT_VERSION
      ) {
        setPdpaError(null);
        setPdpaViaCard(false);
        setPdpaPromptEvent(event);
        return;
      }
    } catch {
      // Proceed to PDPA prompt if unable to read prior consent
      setPdpaError(null);
      setPdpaViaCard(false);
      setPdpaPromptEvent(event);
      return;
    }

    await performRegistration(event);
  };

  // Register button on a public list card: keeps the reader on the list and
  // reports success or the exact problem on that card immediately.
  const handleCardRegister = async (event: CivicEvent) => {
    setCardFeedback((prev) => {
      const next = { ...prev };
      delete next[event.id];
      return next;
    });
    if (!currentUid) {
      onRequireLogin(`/events/${event.id}`);
      return;
    }
    if (
      event.flowStage === 'org_members' &&
      (!orgRoleMap[event.orgId] || orgRoleMap[event.orgId] === 'web_member')
    ) {
      setCardFeedback((prev) => ({
        ...prev,
        [event.id]: {
          kind: 'error',
          text: 'กิจกรรมนี้จำกัดเฉพาะสมาชิกขององค์กรเท่านั้น',
        },
      }));
      return;
    }
    try {
      const privSnap = await getDoc(doc(db, 'users_private', currentUid));
      const consent = privSnap.exists() ? privSnap.data() : null;
      if (
        !consent ||
        consent.pdpaAccepted !== true ||
        consent.pdpaVersion !== PDPA_CONSENT_VERSION
      ) {
        setPdpaError(null);
        setPdpaViaCard(true);
        setPdpaPromptEvent(event);
        return;
      }
    } catch {
      setPdpaError(null);
      setPdpaViaCard(true);
      setPdpaPromptEvent(event);
      return;
    }
    setCardBusyId(event.id);
    try {
      await performRegistration(event, true);
    } finally {
      setCardBusyId(null);
    }
  };

  const handleAcceptPdpaAndRegister = async () => {
    if (!currentUid || !pdpaPromptEvent) return;
    setPdpaBusy(true);
    setPdpaError(null);
    try {
      const now = new Date().toISOString();
      await setDoc(
        doc(db, 'users_private', currentUid),
        stripUndefined({
          uid: currentUid,
          pdpaAccepted: true,
          pdpaVersion: PDPA_CONSENT_VERSION,
          pdpaAcceptedAt: now,
          updatedAt: now,
        }),
        { merge: true }
      );
      const targetEvent = pdpaPromptEvent;
      const viaCard = pdpaViaCard;
      setPdpaPromptEvent(null);
      setPdpaViaCard(false);
      if (viaCard) {
        setCardBusyId(targetEvent.id);
        try {
          await performRegistration(targetEvent, true);
        } finally {
          setCardBusyId(null);
        }
      } else {
        await performRegistration(targetEvent);
      }
    } catch (err) {
      setPdpaError(friendlyRegistrationError(err));
    } finally {
      setPdpaBusy(false);
    }
  };

  // Atomic Self-Cancel Transaction (FR-MICE-07, TC-MICE-07)
  const handleCancelMyRegistration = async (event: CivicEvent) => {
    if (!currentUid || !myRegistration) return;
    const cancelCheck = canSelfCancelRegistration(event, myRegistration);
    if (!cancelCheck.allowed) {
      setActionError(cancelCheck.reason || 'ไม่สามารถยกเลิกได้');
      return;
    }

    setActionBusy(true);
    setActionError(null);
    try {
      const now = new Date().toISOString();
      await runTransaction(db, async (tx) => {
        const evRef = doc(db, 'events', event.id);
        const regRef = doc(db, 'events', event.id, 'registrations', currentUid);
        const evSnap = await tx.get(evRef);
        const regSnap = await tx.get(regRef);
        if (!evSnap.exists() || !regSnap.exists()) throw new Error('ไม่พบข้อมูลการลงทะเบียน');
        const liveEv = evSnap.data() as CivicEvent;
        const liveReg = regSnap.data() as EventRegistration;
        if (liveReg.status !== 'registered') {
          throw new Error('ไม่สามารถยกเลิกสถานะปัจจุบันได้');
        }
        tx.update(regRef, {
          status: 'cancelled',
          cancelledAt: now,
        });
        tx.update(evRef, {
          activeCount: Math.max(0, getSafeActiveCount(liveEv) - 1),
          updatedAt: now,
        });
      });
      // If this registration had been auto-added to the user's Google
      // Calendar, remove it there too and say so immediately.
      const calDelete = await tryDeleteFromGoogleCalendar({
        uid: currentUid,
        eventId: event.id,
      }).catch(() => ({ deleted: false, reason: '' }));
      const calSuffix = calDelete.deleted
        ? ' และลบออกจาก Google Calendar ของท่านแล้ว'
        : calDelete.reason && !calDelete.reason.includes('ไม่มีรายการนี้')
          ? ` ลบออกจาก Google Calendar ไม่สำเร็จ (${calDelete.reason}) ท่านลบเองใน Google Calendar ได้`
          : '';
      setActionMsg(`ยกเลิกการลงทะเบียนแล้ว ที่นั่งถูกคืนสู่ระบบทันที${calSuffix}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'ยกเลิกการลงทะเบียนไม่สำเร็จ');
    } finally {
      setActionBusy(false);
    }
  };

  // Staff Check-in (FR-MICE-08, TC-MICE-09)
  const handleProcessQrCheckIn = async (
    event: CivicEvent,
    rawQrOrUid: string,
    byUid = false,
    allowSearchFallback = false
  ) => {
    if (!currentUid) return;
    if (!canUserStaffCheckIn(event, currentUid, orgRoleMap[event.orgId] || activeOrgRole || null)) {
      setActionError('ไม่มีสิทธิ์เช็กอินผู้เข้าร่วม');
      return;
    }
    const windowCheck = isWithinCheckInWindow(event);
    if (!windowCheck.allowed) {
      setActionError(windowCheck.reason || 'อยู่นอกช่วงเวลาเช็กอิน');
      return;
    }

    let matchedReg: EventRegistration | undefined;
    if (byUid) {
      matchedReg = roster.find((r) => r.uid === rawQrOrUid);
    } else {
      const parsed = parseScannedQrToken(rawQrOrUid, event.id);
      if (!parsed.valid || !parsed.token) {
        setActionError(parsed.error || 'QR Code ไม่ถูกต้อง');
        return;
      }
      matchedReg = roster.find((r) => r.qrToken === parsed.token);
      if (!matchedReg && allowSearchFallback) {
        // Typed (not scanned) input may be a check-in code, name, phone,
        // LINE ID or email: check in only when it identifies one person.
        const hits = roster.filter((r) =>
          registrationMatchesSearch(r, rosterContacts[r.uid], rawQrOrUid)
        );
        if (hits.length === 1) {
          matchedReg = hits[0];
        } else if (hits.length > 1) {
          setRosterSearch(rawQrOrUid.trim());
          setActionError(
            `พบ ${hits.length} คนจากคำค้นหา กรุณากดปุ่ม “เช็กอิน” ของคนที่ถูกต้องในรายชื่อด้านล่าง`
          );
          return;
        }
      }
    }

    if (!matchedReg) {
      setActionError('ไม่พบบัตรลงทะเบียนนี้ในกิจกรรมปัจจุบัน (หรือ QR ของอีเวนต์อื่น)');
      return;
    }
    if (matchedReg.status === 'cancelled') {
      setActionError('บัตรนี้ถูกยกเลิกแล้ว ไม่สามารถเช็กอินได้');
      return;
    }
    if (matchedReg.status === 'checked_in') {
      setActionError(
        `เช็กอินแล้วเมื่อ ${formatDateTimeDDMMYYYY(matchedReg.checkedInAt || matchedReg.createdAt)}`
      );
      return;
    }

    const now = new Date().toISOString();
    try {
      // Transaction: two staff scanning the same pass at once must not both
      // succeed from a stale roster snapshot.
      await runTransaction(db, async (tx) => {
        const regRef = doc(db, 'events', event.id, 'registrations', matchedReg.uid);
        const regSnap = await tx.get(regRef);
        if (!regSnap.exists()) {
          throw new Error('ไม่พบบัตรลงทะเบียนนี้ในระบบ');
        }
        const liveReg = regSnap.data() as EventRegistration;
        if (liveReg.status === 'cancelled') {
          throw new Error('บัตรนี้ถูกยกเลิกแล้ว ไม่สามารถเช็กอินได้');
        }
        if (liveReg.status === 'checked_in') {
          throw new Error(
            `เช็กอินแล้วเมื่อ ${formatDateTimeDDMMYYYY(
              liveReg.checkedInAt || liveReg.createdAt
            )}`
          );
        }
        tx.update(regRef, {
          status: 'checked_in',
          checkedInAt: now,
          checkedInByUid: currentUid,
        });
      });
      setManualQrInput('');
      setActionError(null);
      setActionMsg(`เช็กอินสำเร็จ: ${matchedReg.displayName} (${formatDateTimeDDMMYYYY(now)})`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'บันทึกการเช็กอินไม่สำเร็จ');
    }
  };

  processQrCheckInRef.current = handleProcessQrCheckIn;

  const handleReconcileActiveCount = async (event: CivicEvent, actualCount: number) => {
    if (activeOrgRole !== 'admin') return;
    setActionBusy(true);
    setActionError(null);
    setActionMsg(null);
    try {
      await updateDoc(doc(db, 'events', event.id), {
        activeCount: hasUnlimitedCapacity(event)
          ? Math.max(0, actualCount)
          : Math.max(0, Math.min(event.capacity, actualCount)),
        updatedAt: new Date().toISOString(),
      });
      setActionMsg(`ปรับปรุงยอดผู้ลงทะเบียนให้ตรงกับรายชื่อจริง (${actualCount} คน) แล้ว`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'ปรับปรุงยอดผู้ลงทะเบียนไม่สำเร็จ');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDownloadIcs = (event: CivicEvent) => {
    const ics = buildIcsContent(event);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${event.id}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = (event: CivicEvent) => {
    const csv = buildRegistrationsCsv(roster, event.title);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `registrations_${event.id}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  // Manage Mode Form helpers
  const openCreateEventForm = () => {
    setEditingEvent(null);
    setIsCreatingEvent(true);
    setEvTitle('');
    setEvDesc('');
    setEvTags([]);
    setEvTagInput('');
    setEvCoverImage('');
    setEvStartLocal('');
    setEvEndLocal('');
    setEvVenueName('');
    setEvVenueAddress('');
    setEvMapUrl('');
    setEvCapacity('50');
    setEvFee('0');
    setEvOpenLocal('');
    setEvCloseLocal('');
    setEvFlowStage('draft');
    setEvStaffUids([]);
    setEvFormErrors({});
  };

  const openEditEventForm = (ev: CivicEvent) => {
    setIsCreatingEvent(false);
    setEditingEvent(ev);
    setEvTitle(ev.title);
    setEvDesc(ev.description || '');
    setEvTags(ev.tags || []);
    setEvTagInput('');
    setEvCoverImage(ev.coverImage || '');
    setEvStartLocal(toBangkokDateTimeLocalInput(ev.startAt));
    setEvEndLocal(toBangkokDateTimeLocalInput(ev.endAt));
    setEvVenueName(ev.venueName);
    setEvVenueAddress(ev.venueAddress || '');
    setEvMapUrl(ev.mapUrl || '');
    setEvCapacity(String(ev.capacity));
    setEvFee(String(ev.feeTHB ?? 0));
    setEvOpenLocal(toBangkokDateTimeLocalInput(ev.registrationOpenAt));
    setEvCloseLocal(toBangkokDateTimeLocalInput(ev.registrationCloseAt));
    setEvFlowStage(ev.flowStage);
    setEvStaffUids(ev.staffUids || []);
    setEvFormErrors({});
  };

  // ---- Event description editor (same writing model as post content) ----
  const insertIntoEvDesc = (snippet: string) => {
    const el = evDescRef.current;
    if (!el) {
      setEvDesc((prev) => prev + snippet);
      return;
    }
    const start = el.selectionStart ?? evDesc.length;
    const end = el.selectionEnd ?? evDesc.length;
    const next = evDesc.slice(0, start) + snippet + evDesc.slice(end);
    setEvDesc(next);
    window.setTimeout(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    }, 0);
  };

  const applyEvHeadingCycle = () => {
    const el = evDescRef.current;
    if (!el) return;
    const pos = el.selectionStart ?? 0;
    const lineStart = evDesc.lastIndexOf('\n', pos - 1) + 1;
    const lineEndIdx = evDesc.indexOf('\n', pos);
    const lineEnd = lineEndIdx === -1 ? evDesc.length : lineEndIdx;
    const line = evDesc.slice(lineStart, lineEnd);
    const stripped = line.replace(/^#{2,3}\s+/, '');
    const prefix = line.startsWith('## ') ? '### ' : line.startsWith('### ') ? '' : '## ';
    const nextLine = prefix + stripped;
    setEvDesc(evDesc.slice(0, lineStart) + nextLine + evDesc.slice(lineEnd));
  };

  const applyEvBold = () => {
    const el = evDescRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const selected = evDesc.slice(start, end) || 'ข้อความ';
    const next = evDesc.slice(0, start) + `**${selected}**` + evDesc.slice(end);
    setEvDesc(next);
  };

  const applyEvListToggle = (kind: 'bullet' | 'numbered') => {
    const el = evDescRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const lineStart = evDesc.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = evDesc.indexOf('\n', end);
    const lineEnd = lineEndIdx === -1 ? evDesc.length : lineEndIdx;
    const lines = evDesc.slice(lineStart, lineEnd).split('\n');
    const isApplied = lines.every((l) =>
      kind === 'bullet' ? /^[•\-*]\s+/.test(l) : /^\d+[.)]\s+/.test(l)
    );
    const nextLines = lines.map((line, i) => {
      const stripped = line.replace(/^[•\-*]\s+/, '').replace(/^\d+[.)]\s+/, '');
      if (isApplied) return stripped;
      return kind === 'bullet' ? `• ${stripped}` : `${i + 1}. ${stripped}`;
    });
    setEvDesc(evDesc.slice(0, lineStart) + nextLines.join('\n') + evDesc.slice(lineEnd));
  };

  const confirmInsertEvLink = () => {
    const url = evLinkUrl.trim();
    if (!isSafeHttpUrl(url)) {
      setEvLinkError('ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://');
      return;
    }
    const label = evLinkLabel.trim();
    insertIntoEvDesc(label ? `[${label}](${url})` : url);
    setShowEvLinkInserter(false);
    setEvLinkUrl('');
    setEvLinkLabel('');
    setEvLinkError(null);
  };

  const handleEvInlineImageUpload = async (file: File | undefined) => {
    if (!file || !activeOrg) return;
    setEvInlineUploading(true);
    try {
      const url = await uploadMediaImage({ orgId: activeOrg.id, file, mode: 'inline' });
      insertIntoEvDesc(`\n![รูปประกอบกิจกรรม](${url})\n`);
    } catch (err) {
      setEvFormErrors((prev) => ({
        ...prev,
        description: err instanceof Error ? err.message : 'อัปโหลดรูปไม่สำเร็จ',
      }));
    } finally {
      setEvInlineUploading(false);
      if (evInlineInputRef.current) evInlineInputRef.current.value = '';
    }
  };

  const handleEvCoverUpload = async (file: File | undefined) => {
    if (!file || !activeOrg) return;
    setEvCoverUploading(true);
    setEvFormErrors((prev) => ({ ...prev, coverImage: '' }));
    try {
      const url = await uploadMediaImage({ orgId: activeOrg.id, file, mode: 'cover' });
      setEvCoverImage(url);
    } catch (err) {
      setEvFormErrors((prev) => ({
        ...prev,
        coverImage: err instanceof Error ? err.message : 'อัปโหลดรูปหน้าปกไม่สำเร็จ',
      }));
    } finally {
      setEvCoverUploading(false);
      if (evCoverInputRef.current) evCoverInputRef.current.value = '';
    }
  };

  const handleAddEvTag = (raw: string) => {
    const result = addTagToList(evTags, raw);
    if (!result.ok) {
      setEvFormErrors((prev) => ({ ...prev, tags: result.error || 'แท็กไม่ถูกต้อง' }));
      return;
    }
    setEvTags(result.tags);
    setEvTagInput('');
    setEvFormErrors((prev) => ({ ...prev, tags: '' }));
  };

  const handleSaveEvent = async (confirmedNotice = false) => {
    if (!activeOrg || !currentUid) return;
    if (
      !activeOrgRole ||
      (activeOrgRole !== 'editor' && activeOrgRole !== 'lead' && activeOrgRole !== 'admin')
    ) {
      setEvFormErrors({ general: 'เฉพาะ editor ขึ้นไปเท่านั้นที่สร้างหรือแก้ไขอีเวนต์ได้' });
      return;
    }
    const startAt = fromBangkokDateTimeLocalInput(evStartLocal);
    const endAt = fromBangkokDateTimeLocalInput(evEndLocal);
    const registrationOpenAt = fromBangkokDateTimeLocalInput(evOpenLocal) || new Date().toISOString();
    const registrationCloseAt = fromBangkokDateTimeLocalInput(evCloseLocal) || startAt;
    const capacityNum = evCapacity.trim() === '' ? Number.NaN : Number(evCapacity);
    const feeNum = Number(evFee || 0);
    const existingActiveCount = editingEvent ? getSafeActiveCount(editingEvent) : undefined;

    const validation = validateEventInput({
      title: evTitle,
      description: evDesc,
      startAt,
      endAt,
      venueName: evVenueName,
      venueAddress: evVenueAddress,
      mapUrl: evMapUrl,
      capacity: capacityNum,
      feeTHB: feeNum,
      registrationOpenAt,
      registrationCloseAt,
      staffUids: evStaffUids,
      existingActiveCount,
    });

    if (!validation.valid) {
      setEvFormErrors(validation.errors);
      return;
    }

    const sameMoment = (a?: string, b?: string) => {
      const aMs = a ? Date.parse(a) : NaN;
      const bMs = b ? Date.parse(b) : NaN;
      if (Number.isFinite(aMs) && Number.isFinite(bMs)) return aMs === bMs;
      return (a || '') === (b || '');
    };
    const scheduleOrVenueChanged =
      Boolean(editingEvent) &&
      (existingActiveCount || 0) > 0 &&
      (!sameMoment(editingEvent!.startAt, startAt) ||
        !sameMoment(editingEvent!.endAt, endAt) ||
        !sameMoment(editingEvent!.registrationOpenAt, registrationOpenAt) ||
        !sameMoment(editingEvent!.registrationCloseAt, registrationCloseAt) ||
        sanitizePlainText(editingEvent!.venueName) !== sanitizePlainText(evVenueName) ||
        sanitizePlainText(editingEvent!.venueAddress || '') !==
          sanitizePlainText(evVenueAddress || ''));

    if (scheduleOrVenueChanged && !confirmedNotice) {
      setConfirmScheduleEditModal(true);
      return;
    }

    setActionBusy(true);
    try {
      const now = new Date().toISOString();
      const id = editingEvent?.id || `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const canPublish =
        activeOrgRole === 'editor' || activeOrgRole === 'lead' || activeOrgRole === 'admin';
      const targetStage: FlowStage = canPublish ? evFlowStage : 'draft';

      const payload: CivicEvent = {
        id,
        orgId: activeOrg.id,
        title: sanitizePlainText(evTitle),
        description: sanitizePlainText(evDesc) || undefined,
        tags: evTags.length > 0 ? evTags : undefined,
        startAt,
        endAt,
        startAtMs: Date.parse(startAt),
        endAtMs: Date.parse(endAt),
        venueName: sanitizePlainText(evVenueName),
        venueAddress: sanitizePlainText(evVenueAddress) || undefined,
        mapUrl: evMapUrl.trim() || undefined,
        capacity: capacityNum,
        feeTHB: feeNum,
        activeCount: existingActiveCount ?? 0,
        registrationOpenAt,
        registrationCloseAt,
        registrationOpenAtMs: Date.parse(registrationOpenAt),
        registrationCloseAtMs: Date.parse(registrationCloseAt),
        flowStage: targetStage,
        status: editingEvent?.status || 'scheduled',
        cancelReason: editingEvent?.cancelReason,
        changedNoticeAt: scheduleOrVenueChanged ? now : editingEvent?.changedNoticeAt,
        coverImage: evCoverImage || undefined,
        staffUids: evStaffUids,
        createdByUid: editingEvent?.createdByUid || currentUid,
        createdAt: editingEvent?.createdAt || now,
        updatedAt: now,
      };

      if (editingEvent) {
        // Update only editable fields: a full setDoc from an old snapshot
        // would overwrite remote changes such as activeCount or status.
        const {
          activeCount: _activeCount,
          status: _status,
          createdAt: _createdAt,
          createdByUid: _createdByUid,
          cancelReason: _cancelReason,
          ...editablePayload
        } = payload;
        await updateDoc(
          doc(db, 'events', id),
          stripUndefined(editablePayload as unknown as Record<string, unknown>)
        );
      } else {
        await setDoc(
          doc(db, 'events', id),
          stripUndefined(payload as unknown as Record<string, unknown>)
        );
      }
      setIsCreatingEvent(false);
      setEditingEvent(null);
      setConfirmScheduleEditModal(false);
    } catch (err) {
      setEvFormErrors({ general: err instanceof Error ? err.message : 'บันทึกกิจกรรมไม่สำเร็จ' });
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancelWholeEvent = async () => {
    if (!cancelEventTarget || !cancelReasonInput.trim()) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const now = new Date().toISOString();
      await setDoc(
        doc(db, 'events', cancelEventTarget.id),
        stripUndefined({
          ...cancelEventTarget,
          status: 'cancelled',
          cancelReason: sanitizePlainText(cancelReasonInput).slice(0, 300),
          updatedAt: now,
        })
      );
      setCancelEventTarget(null);
      setCancelReasonInput('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'ยกเลิกกิจกรรมไม่สำเร็จ');
    } finally {
      setActionBusy(false);
    }
  };

  const handlePermanentDeleteEvent = async () => {
    if (!permDeleteEventTarget) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await deleteDoc(doc(db, 'events', permDeleteEventTarget.id));
      setPermDeleteEventTarget(null);
      setActionMsg(`ลบกิจกรรม "${permDeleteEventTarget.title}" ถาวรแล้ว`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'ลบกิจกรรมไม่สำเร็จ');
    } finally {
      setActionBusy(false);
    }
  };

  // PDPA consent popup, shared by the detail page and the list cards.
  const pdpaConsentModal = pdpaPromptEvent ? (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div role="dialog" aria-modal="true" className="w-full space-y-4 rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:max-w-md sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto h-1 w-10 rounded-full bg-slate-300 sm:hidden dark:bg-slate-700" />
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
          ความยินยอมคุ้มครองข้อมูลส่วนบุคคล (PDPA)
        </h2>
        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          Change makers จะบันทึกชื่อแสดงผลและข้อมูลการเข้าร่วมกิจกรรมของคุณเพื่อออกบัตร QR Pass และตรวจสอบสิทธิ์หน้างานตามนโยบาย PDPA เวอร์ชัน {PDPA_CONSENT_VERSION} (สามารถยกเลิกการลงทะเบียนได้ก่อนเวลาเริ่มงาน)
        </p>
        {pdpaError && (
          <p role="alert" className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
            {pdpaError}
          </p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={pdpaBusy}
            onClick={() => {
              setPdpaPromptEvent(null);
              setPdpaViaCard(false);
            }}
            className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
          >
            ไม่ยินยอม / ปิด
          </button>
          <button
            type="button"
            disabled={pdpaBusy}
            onClick={() => void handleAcceptPdpaAndRegister()}
            className="min-h-[44px] rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {pdpaBusy ? 'กำลังบันทึก...' : 'ยินยอมและลงทะเบียนต่อ'}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  // =========================================================================
  // RENDER MODE 1: PUBLIC / REGISTRANT VIEW (/events, /events/:id, /events/:id/pass)
  // =========================================================================
  if (mode === 'public') {
    // Pass View (/events/{id}/pass, FR-MICE-06)
    if (selectedEventId && isPassView) {
      if (!selectedEvent || !canViewEvent(selectedEvent, currentUid, orgRoleMap[selectedEvent.orgId] || null)) {
        return (
          <div className="mx-auto max-w-lg px-4 py-12 text-center">
            <h1 className="text-xl font-bold">ไม่พบบัตรกิจกรรม</h1>
            <button
              type="button"
              onClick={onNavigateEventsList}
              className="mt-4 min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white"
            >
              กลับหน้ารายการกิจกรรม
            </button>
          </div>
        );
      }
      if (!currentUid) {
        return null;
      }
      if (!myRegistration || myRegistration.uid !== currentUid) {
        return (
          <div className="mx-auto max-w-lg px-4 py-12 text-center">
            <h1 className="text-xl font-bold">ยังไม่มีบัตรสำหรับกิจกรรมนี้</h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              กรุณาลงทะเบียนเข้าร่วมกิจกรรมเพื่อรับ QR Pass ส่วนตัว
            </p>
            <button
              type="button"
              onClick={() => onNavigateEventDetail(selectedEvent.id)}
              className="mt-4 min-h-[44px] rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white"
            >
              ไปหน้าลงทะเบียนกิจกรรม
            </button>
          </div>
        );
      }

      const selfCancel = canSelfCancelRegistration(selectedEvent, myRegistration);

      return (
        <div className="mx-auto max-w-lg px-4 py-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onNavigateEventDetail(selectedEvent.id)}
              className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-blue-600 dark:text-slate-400"
            >
              <ArrowLeft className="h-4 w-4" />
              กลับหน้ารายละเอียดกิจกรรม
            </button>
            {onNavigateMyEvents && (
              <button
                type="button"
                onClick={onNavigateMyEvents}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-blue-300 bg-blue-50 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300"
              >
                <Calendar className="h-4 w-4" />
                กิจกรรมของฉัน
              </button>
            )}
          </div>

          <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-4 dark:border-slate-800 dark:bg-slate-950">
              <p className="text-xs font-semibold uppercase tracking-wide text-blue-600">
                Change makers QR Pass · บัตรของฉัน
              </p>
              <h1 className="mt-1 text-lg font-bold text-slate-900 dark:text-slate-100">
                {selectedEvent.title}
              </h1>
              <p className="mt-1 text-xs text-slate-500">
                {formatDateDDMMYYYY(selectedEvent.startAt)} {formatTimeHHMM(selectedEvent.startAt)}–
                {formatTimeHHMM(selectedEvent.endAt)} · {selectedEvent.venueName}
              </p>
            </div>

            {selectedEvent.status === 'cancelled' && (
              <div className="border-b border-rose-200 bg-rose-50 px-5 py-3 text-sm text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
                <strong>ยกเลิกกิจกรรมแล้ว:</strong> {selectedEvent.cancelReason || 'ผู้จัดได้ยกเลิกกิจกรรมนี้'}
              </div>
            )}

            {selectedEvent.changedNoticeAt && selectedEvent.status === 'scheduled' && (
              <div className="border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-xs font-medium text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
                มีการเปลี่ยนแปลงกำหนดการหรือสถานที่ กรุณาตรวจสอบรายละเอียดล่าสุด
              </div>
            )}

            <div className="flex flex-col items-center p-6 text-center">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                ผู้ถือบัตร: {myRegistration.displayName}
              </p>
              <p className="mt-1 text-xs font-medium text-slate-500">
                สถานะ:{' '}
                {myRegistration.status === 'checked_in'
                  ? `เช็กอินแล้วเมื่อ ${formatDateTimeDDMMYYYY(myRegistration.checkedInAt)}`
                  : myRegistration.status === 'cancelled'
                  ? 'ยกเลิกการลงทะเบียนแล้ว'
                  : 'ลงทะเบียนสำเร็จ (พร้อมเช็กอิน)'}
              </p>

              {myRegistration.status !== 'cancelled' && selectedEvent.status === 'scheduled' && qrDataUrl && (
                <div className="mt-5 rounded-xl border border-slate-200 bg-white p-3">
                  {/* FR-MICE-14: QR Pass min 240px width */}
                  <img
                    src={qrDataUrl}
                    alt="Event QR Pass"
                    className="h-60 w-60 min-w-[240px]"
                  />
                </div>
              )}

              {actionMsg && (
                <p className="mt-4 text-xs font-medium text-emerald-600">{actionMsg}</p>
              )}
              {actionError && (
                <p className="mt-4 text-xs font-medium text-rose-600">{actionError}</p>
              )}

              <div className="mt-6 flex w-full flex-col gap-2">
                {selectedEvent.status === 'scheduled' && myRegistration.status !== 'cancelled' && (
                  <>
                    {qrDataUrl && (
                      <a
                        href={qrDataUrl}
                        download={`qr-pass-${selectedEvent.id}.png`}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700"
                      >
                        <Download className="h-4 w-4" />
                        ดาวน์โหลดบัตร QR (PNG)
                      </a>
                    )}
                    <a
                      href={buildGoogleCalendarUrl(selectedEvent)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                    >
                      <Calendar className="h-4 w-4" />
                      เพิ่มลง Google Calendar
                    </a>
                    <EventGoogleActions
                      event={selectedEvent}
                      uid={currentUid}
                      isOrgMember={isDriveEligibleUser}
                      qrDataUrl={qrDataUrl}
                      showDrive
                    />
                    <button
                      type="button"
                      onClick={() => handleDownloadIcs(selectedEvent)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                    >
                      <Download className="h-4 w-4" />
                      ดาวน์โหลดไฟล์ปฏิทิน (.ics)
                    </button>
                  </>
                )}

                {selfCancel.allowed && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleCancelMyRegistration(selectedEvent)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-rose-300 px-4 text-sm font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900"
                  >
                    <XCircle className="h-4 w-4" />
                    ยกเลิกการลงทะเบียน (คืนที่นั่งทันที)
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    }

    // Event Detail View (/events/{id}, FR-MICE-03 & FR-MICE-14)
    if (selectedEventId) {
      if (!selectedEvent || !canViewEvent(selectedEvent, currentUid, orgRoleMap[selectedEvent.orgId] || null)) {
        return (
          <div className="mx-auto max-w-lg px-4 py-12 text-center">
            <h1 className="text-xl font-bold">ไม่พบกิจกรรม (404)</h1>
            <button
              type="button"
              onClick={onNavigateEventsList}
              className="mt-4 min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white"
            >
              กลับหน้ารายการกิจกรรม
            </button>
          </div>
        );
      }

      const phase = getEventPhase(selectedEvent);
      const seatSummary = formatSeatSummary(selectedEvent);
      const eventFee = getEventFee(selectedEvent);
      const isAlreadyRegistered =
        myRegistration && myRegistration.status !== 'cancelled';
      const linkedPosts = posts.filter(
        (p) =>
          p.linkedEventId === selectedEvent.id &&
          canViewPostOnNewsWeb(p, Boolean(currentUid))
      );

      return (
        <div className="mx-auto max-w-5xl px-4 py-6 pb-28 md:pb-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={onNavigateEventsList}
              className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-blue-600 dark:text-slate-400"
            >
              <ArrowLeft className="h-4 w-4" />
              กลับหน้ารายการกิจกรรม
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {!isAlreadyRegistered && (
                <button
                  type="button"
                  disabled={!phase.canRegister || actionBusy}
                  onClick={() => void handleRegister(selectedEvent)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 dark:disabled:bg-slate-700"
                >
                  <Ticket className="h-4 w-4" />
                  {phase.canRegister ? getRegisterCtaLabel(selectedEvent) : phase.badgeText}
                </button>
              )}
              {isAlreadyRegistered && (
                <button
                  type="button"
                  onClick={() => onNavigateEventPass(selectedEvent.id)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <QrCode className="h-4 w-4" />
                  บัตรของฉัน
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleShareEvent(selectedEvent)}
                aria-label={`แชร์ลิงก์กิจกรรม: ${selectedEvent.title}`}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                {sharedEventId === selectedEvent.id ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-600" />
                    คัดลอกลิงก์แล้ว
                  </>
                ) : (
                  <>
                    <Share2 className="h-4 w-4" />
                    แชร์ลิงก์กิจกรรม
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-6 md:grid-cols-3">
            {/* Left Details Column */}
            <div className="space-y-4 md:col-span-2">
              {isSafeImageUrl(selectedEvent.coverImage) && (
                <div className="aspect-video overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
                  <img
                    src={selectedEvent.coverImage}
                    alt={selectedEvent.title}
                    className="h-full w-full object-cover"
                  />
                </div>
              )}

              {selectedEvent.status === 'cancelled' && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
                  <strong>ยกเลิกกิจกรรมแล้ว:</strong> {selectedEvent.cancelReason || 'กิจกรรมถูกยกเลิก'}
                </div>
              )}

              {selectedEvent.changedNoticeAt && selectedEvent.status === 'scheduled' && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>มีการเปลี่ยนแปลงกำหนดการหรือสถานที่ (อัปเดตล่าสุด {formatDateTimeDDMMYYYY(selectedEvent.changedNoticeAt)})</span>
                </div>
              )}

              <div>
                <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                  {phase.badgeText} · {FLOW_LABEL[selectedEvent.flowStage]}
                </p>
                <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
                  {selectedEvent.title}
                </h1>
              </div>

              <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm dark:border-slate-800 dark:bg-slate-900">
                <p className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <Calendar className="h-4 w-4 shrink-0 text-blue-600" />
                  <span>
                    {formatDateDDMMYYYY(selectedEvent.startAt)} {formatTimeHHMM(selectedEvent.startAt)}–
                    {formatTimeHHMM(selectedEvent.endAt)} (เวลาประเทศไทย)
                  </span>
                </p>
                <p className="flex items-start gap-2 text-slate-700 dark:text-slate-300">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                  <span>
                    {selectedEvent.venueName}
                    {selectedEvent.venueAddress ? ` · ${selectedEvent.venueAddress}` : ''}
                  </span>
                </p>
                {selectedEvent.mapUrl && isSafeHttpUrl(selectedEvent.mapUrl) && (
                  <a
                    href={selectedEvent.mapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-blue-600 hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    เปิดแผนที่สถานที่จัดงาน
                  </a>
                )}
              </div>

              {selectedEvent.description && (
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">รายละเอียดกิจกรรม</h2>
                  <div className="mt-2">
                    <PostBodyRenderer blocks={parseArticleTextToBlocks(selectedEvent.description)} />
                  </div>
                  {(selectedEvent.tags || []).length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                      {(selectedEvent.tags || []).map((t) => (
                        <span
                          key={t}
                          className="rounded-lg border border-slate-200 px-2 py-0.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Linked Posts (FR-MICE-13) */}
              {linkedPosts.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    บทความและข่าวที่เกี่ยวข้อง
                  </h2>
                  <ul className="mt-2 space-y-2">
                    {linkedPosts.map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          onClick={() => onNavigateArticle(p.id)}
                          className="text-left text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
                        >
                          {p.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Right Seat / Pass Column */}
            <aside className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <p className="text-xs font-semibold text-slate-500">
                  {selectedEvent.capacity > 0 ? 'ที่นั่งคงเหลือ' : 'จำนวนที่นั่ง'}
                </p>
                <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
                  {seatSummary}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  ค่าเข้าร่วม: {eventFee > 0 ? formatThaiBaht(eventFee) : 'ฟรี'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  ปิดรับสมัคร: {formatDateTimeDDMMYYYY(selectedEvent.registrationCloseAt)}
                </p>

                {actionError && (
                  <p className="mt-3 rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
                    {actionError}
                  </p>
                )}

                <div className="mt-4 hidden space-y-2 md:block">
                  {isAlreadyRegistered ? (
                    <button
                      type="button"
                      onClick={() => onNavigateEventPass(selectedEvent.id)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700"
                    >
                      <QrCode className="h-4 w-4" />
                      ดูบัตร QR Pass ของฉัน
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!phase.canRegister || actionBusy}
                      onClick={() => void handleRegister(selectedEvent)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 dark:disabled:bg-slate-700"
                    >
                      <Ticket className="h-4 w-4" />
                      {actionBusy
                        ? 'กำลังลงทะเบียน...'
                        : phase.canRegister
                        ? currentUid
                          ? getRegisterCtaLabel(selectedEvent)
                          : 'เข้าสู่ระบบเพื่อลงทะเบียน'
                        : phase.badgeText}
                    </button>
                  )}

                  {!phase.canRegister && phase.reason && !isAlreadyRegistered && (
                    <p className="text-xs text-amber-600 dark:text-amber-400">{phase.reason}</p>
                  )}

                  <a
                    href={buildGoogleCalendarUrl(selectedEvent)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                  >
                    <Calendar className="h-4 w-4" />
                    เพิ่มลง Google Calendar
                  </a>
                  <EventGoogleActions
                    event={selectedEvent}
                    uid={currentUid}
                    isOrgMember={isDriveEligibleUser}
                  />
                  <button
                    type="button"
                    onClick={() => handleDownloadIcs(selectedEvent)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                  >
                    <Download className="h-4 w-4" />
                    ดาวน์โหลด .ics
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShareEvent(selectedEvent)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                  >
                    {sharedEventId === selectedEvent.id ? (
                      <>
                        <Check className="h-4 w-4 text-emerald-600" />
                        คัดลอกลิงก์แล้ว
                      </>
                    ) : (
                      <>
                        <Share2 className="h-4 w-4" />
                        แชร์ลิงก์กิจกรรม
                      </>
                    )}
                  </button>
                </div>
              </div>
            </aside>
          </div>

          {/* Mobile Sticky Register Bar above Bottom Nav (FR-MICE-14) */}
          <div className="fixed inset-x-0 bottom-[56px] z-30 border-t border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur md:hidden dark:border-slate-800 dark:bg-slate-900/95">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 text-xs">
                <p className="font-bold text-slate-900 tabular-nums dark:text-slate-100">
                  {seatSummary}
                </p>
                <p className="truncate text-slate-500">
                  {eventFee > 0 ? formatThaiBaht(eventFee) : 'ฟรี'} · {phase.badgeText}
                </p>
              </div>
              {isAlreadyRegistered ? (
                <button
                  type="button"
                  onClick={() => onNavigateEventPass(selectedEvent.id)}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white"
                >
                  <QrCode className="h-4 w-4" />
                  บัตรของฉัน
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!phase.canRegister || actionBusy}
                  onClick={() => void handleRegister(selectedEvent)}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white disabled:bg-slate-300"
                >
                  {phase.canRegister ? getRegisterCtaLabel(selectedEvent) : phase.badgeText}
                </button>
              )}
            </div>
          </div>

          {/* PDPA Consent Bottom Sheet / Modal before first registration */}
          {pdpaConsentModal}
        </div>
      );
    }

    // Events List (/events): the public list never shows drafts or cancelled
    // events (staff manage those from the CMS events tab).
    const publicEvents = events.filter(
      (e) =>
        e.status !== 'cancelled' &&
        e.flowStage !== 'draft' &&
        canViewEvent(e, currentUid, orgRoleMap[e.orgId] || null)
    );
    const allEventTags = (() => {
      const map = new Map<string, string>();
      for (const ev of publicEvents) {
        for (const tag of ev.tags || []) {
          const norm = normalizeTagInput(tag).normalized;
          if (norm && !map.has(norm)) map.set(norm, tag);
        }
      }
      return Array.from(map.entries()).map(([normalized, display]) => ({ normalized, display }));
    })();
    const evQuery = evSearch.trim();
    const evHashtag = evQuery.startsWith('#')
      ? normalizeTagInput(evQuery.slice(1)).normalized
      : '';
    const evTextQuery = !evHashtag && evQuery.length >= 2 ? evQuery.toLowerCase() : '';
    const visibleEvents = publicEvents
      .filter((e) => {
        const norms = (e.tags || []).map((t) => normalizeTagInput(t).normalized);
        if (evTagFilter && !norms.includes(evTagFilter)) return false;
        if (evHashtag && !norms.includes(evHashtag)) return false;
        if (evTextQuery) {
          const haystack = [e.title, e.description || '', e.venueName, ...norms]
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(evTextQuery)) return false;
        }
        return true;
      })
      .sort((a, b) => a.startAt.localeCompare(b.startAt));

    return (
      <div className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
              กิจกรรมและอีเวนต์ (MICE Events)
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              ลงทะเบียนเข้าร่วมกิจกรรม รับบัตร QR Pass ทันที พร้อมเพิ่มกำหนดการลงปฏิทิน
            </p>
          </div>
          {currentUid && onNavigateMyEvents && (
            <button
              type="button"
              onClick={onNavigateMyEvents}
              className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
            >
              <Calendar className="h-4 w-4 shrink-0" />
              ดูกิจกรรมของฉัน
            </button>
          )}
        </div>

        <div className="mb-4 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <label
            htmlFor="events-search"
            className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            ค้นหากิจกรรมและอีเวนต์
          </label>
          <div className="relative mt-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="events-search"
              type="search"
              value={evSearch}
              onChange={(e) => setEvSearch(e.target.value)}
              placeholder="ค้นหาชื่อ สถานที่ รายละเอียด หรือ #แท็ก..."
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          {evQuery.length === 1 && (
            <p className="mt-1.5 text-xs text-amber-600 dark:text-amber-400">
              กรุณาพิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา
            </p>
          )}
          {allEventTags.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">แฮชแท็ก:</span>
              {allEventTags.map((t) => {
                const active = evTagFilter === t.normalized;
                return (
                  <button
                    key={t.normalized}
                    type="button"
                    onClick={() => setEvTagFilter((prev) => (prev === t.normalized ? '' : t.normalized))}
                    className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'border-slate-200 text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    #{t.display}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {visibleEvents.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            {evQuery || evTagFilter
              ? 'ไม่พบกิจกรรมที่ตรงกับคำค้นหา'
              : 'ยังไม่มีกิจกรรมที่เปิดเผยแพร่ในขณะนี้'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {visibleEvents.map((ev) => {
              const phase = getEventPhase(ev);
              const fee = getEventFee(ev);
              return (
                <article
                  key={ev.id}
                  className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition hover:border-blue-500 dark:border-slate-800 dark:bg-slate-900"
                >
                  <button
                    type="button"
                    onClick={() => onNavigateEventDetail(ev.id)}
                    className="flex flex-1 flex-col text-left"
                  >
                    <div className="aspect-video w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                      {isSafeImageUrl(ev.coverImage) && (
                        <img
                          src={ev.coverImage}
                          alt={ev.title}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      )}
                    </div>
                    <div className="flex flex-1 flex-col p-4 pb-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-blue-600 dark:text-blue-400">
                          {phase.badgeText}
                        </span>
                        <span className="text-slate-500 tabular-nums">
                          {fee > 0 ? formatThaiBaht(fee) : 'ฟรี'} · {formatSeatSummary(ev)}
                        </span>
                      </div>
                      <h2 className="mt-1.5 line-clamp-2 text-base font-bold text-slate-900 dark:text-slate-100">
                        {ev.title}
                      </h2>
                      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                        {formatDateDDMMYYYY(ev.startAt)} {formatTimeHHMM(ev.startAt)}–
                        {formatTimeHHMM(ev.endAt)}
                      </p>
                      <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
                        {ev.venueName}
                      </p>
                    </div>
                  </button>
                  <div className="space-y-2 border-t border-slate-100 px-4 py-3 dark:border-slate-800">
                    <div className="flex gap-2">
                      {cardRegisteredIds.includes(ev.id) ? (
                        <button
                          type="button"
                          onClick={() => onNavigateEventPass(ev.id)}
                          aria-label={`ลงทะเบียนแล้ว ดูบัตร QR: ${ev.title}`}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-700 dark:hover:bg-emerald-600"
                        >
                          <QrCode className="h-4 w-4 shrink-0" />
                          ลงทะเบียนแล้ว ดูบัตร QR
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!phase.canRegister || cardBusyId === ev.id}
                          onClick={() => void handleCardRegister(ev)}
                          aria-label={`${currentUid ? getRegisterCtaLabel(ev) : 'เข้าสู่ระบบเพื่อลงทะเบียน'}: ${ev.title}`}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 dark:disabled:bg-slate-700 dark:disabled:text-slate-300"
                        >
                          <Ticket className="h-4 w-4 shrink-0" />
                          {cardBusyId === ev.id
                            ? 'กำลังลงทะเบียน...'
                            : phase.canRegister
                            ? currentUid
                              ? getRegisterCtaLabel(ev)
                              : 'เข้าสู่ระบบเพื่อลงทะเบียน'
                            : phase.badgeText}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleShareEvent(ev)}
                        aria-label={`แชร์ลิงก์กิจกรรม: ${ev.title}`}
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-medium text-slate-700 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300"
                      >
                        {sharedEventId === ev.id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            คัดลอกแล้ว
                          </>
                        ) : (
                          <>
                            <Share2 className="h-3.5 w-3.5" />
                            แชร์ลิงก์
                          </>
                        )}
                      </button>
                    </div>
                    {cardFeedback[ev.id] && (
                      <p
                        role={cardFeedback[ev.id].kind === 'success' ? 'status' : 'alert'}
                        className={`rounded-lg p-2.5 text-sm font-medium ${
                          cardFeedback[ev.id].kind === 'success'
                            ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                        }`}
                      >
                        {cardFeedback[ev.id].text}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => onNavigateEventDetail(ev.id)}
                      className="inline-flex min-h-[44px] w-full items-center gap-1 text-sm font-semibold text-blue-600 hover:underline dark:text-blue-400"
                    >
                      ดูรายละเอียด
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {pdpaConsentModal}
      </div>
    );
  }

  // =========================================================================
  // RENDER MODE 2: ORG MICE MANAGEMENT (/hub/events)
  // =========================================================================
  if (!activeOrg || !activeOrgRole || activeOrgRole === 'web_member') {
    return null;
  }

  const orgEvents = events
    .filter((e) => e.orgId === activeOrg.id)
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
  const canPublishEvent =
    activeOrgRole === 'editor' || activeOrgRole === 'lead' || activeOrgRole === 'admin';
  const canExportCsv = activeOrgRole === 'lead' || activeOrgRole === 'admin';
  const canViewRoster = Boolean(activeOrgRole);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            จัดการอีเวนต์องค์กร & เช็กอิน (MICE Event-ORG)
          </h2>
          <p className="text-xs text-slate-500">องค์กร: {activeOrg.name}</p>
        </div>
        {canPublishEvent && (
          <button
            type="button"
            onClick={openCreateEventForm}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            สร้างอีเวนต์ใหม่
          </button>
        )}
      </div>

      {/* Create / Edit Event Form */}
      {(isCreatingEvent || editingEvent) && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold">
              {editingEvent ? `แก้ไขอีเวนต์: ${editingEvent.title}` : 'สร้างอีเวนต์ใหม่'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setIsCreatingEvent(false);
                setEditingEvent(null);
              }}
              className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
            >
              ปิด
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="ev-title" className="block text-xs font-semibold">ชื่อกิจกรรม (5–140 ตัวอักษร) *</label>
              <input
                id="ev-title"
                type="text"
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {evFormErrors.title && <p className="mt-1 text-xs text-rose-600">{evFormErrors.title}</p>}
            </div>

            <div>
              <label htmlFor="ev-capacity" className="block text-xs font-semibold">
                จำนวนที่นั่งสูงสุด (0 = ไม่จำกัด, สูงสุด 5,000)
              </label>
              <input
                id="ev-capacity"
                type="number"
                min={0}
                max={5000}
                value={evCapacity}
                onChange={(e) => setEvCapacity(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {evFormErrors.capacity && (
                <p className="mt-1 text-xs text-rose-600">{evFormErrors.capacity}</p>
              )}
            </div>

            <div>
              <label htmlFor="ev-fee" className="block text-xs font-semibold">
                ค่าเข้าร่วม (บาท, 0 = ฟรี)
              </label>
              <input
                id="ev-fee"
                type="number"
                min={0}
                max={1000000}
                value={evFee}
                onChange={(e) => setEvFee(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                {Number(evFee) > 0
                  ? `ปุ่มลงทะเบียนจะแสดง "ลงทะเบียน" · ${formatThaiBaht(Number(evFee))}`
                  : 'ปุ่มลงทะเบียนจะแสดง "ลงทะเบียนฟรี"'}
                {' '}ยังไม่มีการชำระเงินในระบบ
              </p>
              {evFormErrors.feeTHB && (
                <p className="mt-1 text-xs text-rose-600">{evFormErrors.feeTHB}</p>
              )}
            </div>

            <div>
              <label htmlFor="ev-start" className="block text-xs font-semibold">เวลาเริ่มกิจกรรม (เวลาไทย) *</label>
              <input
                id="ev-start"
                type="datetime-local"
                value={evStartLocal}
                onChange={(e) => setEvStartLocal(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div>
              <label htmlFor="ev-end" className="block text-xs font-semibold">เวลาสิ้นสุดกิจกรรม *</label>
              <input
                id="ev-end"
                type="datetime-local"
                value={evEndLocal}
                onChange={(e) => setEvEndLocal(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {evFormErrors.schedule && (
                <p className="mt-1 text-xs text-rose-600">{evFormErrors.schedule}</p>
              )}
            </div>

            <div>
              <label htmlFor="ev-open" className="block text-xs font-semibold">เปิดรับลงทะเบียนตั้งแต่</label>
              <input
                id="ev-open"
                type="datetime-local"
                value={evOpenLocal}
                onChange={(e) => setEvOpenLocal(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div>
              <label htmlFor="ev-close" className="block text-xs font-semibold">ปิดรับลงทะเบียนภายใน (ไม่เกินเวลาเริ่ม)</label>
              <input
                id="ev-close"
                type="datetime-local"
                value={evCloseLocal}
                onChange={(e) => setEvCloseLocal(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {evFormErrors.registrationWindow && (
                <p className="mt-1 text-xs text-rose-600">{evFormErrors.registrationWindow}</p>
              )}
            </div>

            <div>
              <label htmlFor="ev-venue" className="block text-xs font-semibold">สถานที่ *</label>
              <input
                id="ev-venue"
                type="text"
                value={evVenueName}
                onChange={(e) => setEvVenueName(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {evFormErrors.venueName && (
                <p className="mt-1 text-xs text-rose-600">{evFormErrors.venueName}</p>
              )}
            </div>

            <div>
              <label htmlFor="ev-map" className="block text-xs font-semibold">ลิงก์แผนที่ (https://...)</label>
              <input
                id="ev-map"
                type="url"
                value={evMapUrl}
                onChange={(e) => setEvMapUrl(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {evFormErrors.mapUrl && <p className="mt-1 text-xs text-rose-600">{evFormErrors.mapUrl}</p>}
            </div>
          </div>

          <div>
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  รูปหน้าปกอีเวนต์ 16:9 (jpg/png/webp ไม่เกิน 5 MB)
                </span>
                <div className="flex items-center gap-2">
                  <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200">
                    <ImagePlus className="h-4 w-4" />
                    {evCoverUploading ? 'กำลังอัปโหลด…' : 'เลือกรูปหน้าปก'}
                    <input
                      ref={evCoverInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={evCoverUploading}
                      onChange={(e) => void handleEvCoverUpload(e.target.files?.[0])}
                      className="hidden"
                    />
                  </label>
                  <DriveAttachButton
                    uid={currentUid}
                    isOrgMember={isDriveEligibleUser}
                    orgId={activeOrg?.id}
                    kind="image"
                    label="รูปหน้าปกจาก Google Drive"
                    disabled={evCoverUploading}
                    onSelectImage={(url) => {
                      setEvCoverImage(url);
                      setEvFormErrors((prev) => ({ ...prev, coverImage: '' }));
                    }}
                  />
                  {evCoverImage && (
                    <button
                      type="button"
                      onClick={() => setEvCoverImage('')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-900/60 dark:bg-slate-950 dark:text-rose-300"
                    >
                      เอารูปออก
                    </button>
                  )}
                </div>
              </div>
              {evFormErrors.coverImage && (
                <p className="mt-1.5 text-xs text-rose-600">{evFormErrors.coverImage}</p>
              )}
              {evCoverImage && (
                <img
                  src={evCoverImage}
                  alt="ตัวอย่างรูปหน้าปกอีเวนต์"
                  className="mt-2 aspect-video w-full rounded-lg object-cover"
                />
              )}
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                รายละเอียดกิจกรรม (เขียนแบบเดียวกับเนื้อหาบทความ)
              </label>
              <span className="text-xs text-slate-400">
                {evDesc.length.toLocaleString()}/5,000 ตัวอักษร
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1.5 dark:border-slate-800 dark:bg-slate-950">
              <button
                type="button"
                onClick={applyEvHeadingCycle}
                title="สลับหัวข้อใหญ่ / หัวข้อย่อย / ข้อความปกติ"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <Heading2 className="h-4 w-4" />
                หัวข้อ
              </button>
              <button
                type="button"
                onClick={applyEvBold}
                title="ทำตัวหนา"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <Bold className="h-4 w-4" />
                ตัวหนา
              </button>
              <button
                type="button"
                onClick={() => applyEvListToggle('bullet')}
                title="ทำรายการจุด"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <List className="h-4 w-4" />
                รายการ
              </button>
              <button
                type="button"
                onClick={() => applyEvListToggle('numbered')}
                title="ทำรายการเลขลำดับ"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <ListOrdered className="h-4 w-4" />
                1. 2.
              </button>
              <button
                type="button"
                onClick={() => setShowEvLinkInserter((prev) => !prev)}
                title="แทรกลิงก์"
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium ${
                  showEvLinkInserter
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                }`}
              >
                <Link2 className="h-4 w-4" />
                ใส่ลิงก์
              </button>
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                <ImagePlus className="h-4 w-4" />
                {evInlineUploading ? 'กำลังอัปโหลด…' : 'แทรกรูป'}
                <input
                  ref={evInlineInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={evInlineUploading}
                  onChange={(e) => void handleEvInlineImageUpload(e.target.files?.[0])}
                  className="hidden"
                />
              </label>
            </div>

            {showEvLinkInserter && (
              <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/70 p-3 dark:border-blue-900/50 dark:bg-blue-950/30">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="url"
                    value={evLinkUrl}
                    onChange={(e) => {
                      setEvLinkUrl(e.target.value);
                      setEvLinkError(null);
                    }}
                    placeholder="วางลิงก์ https://..."
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    type="text"
                    value={evLinkLabel}
                    onChange={(e) => setEvLinkLabel(e.target.value)}
                    placeholder="ข้อความที่แสดง (ไม่บังคับ)"
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                {evLinkError && <p className="text-xs text-rose-600">{evLinkError}</p>}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowEvLinkInserter(false)}
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    onClick={confirmInsertEvLink}
                    className="min-h-[44px] rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    แทรกลิงก์
                  </button>
                </div>
              </div>
            )}

            <textarea
              ref={evDescRef}
              rows={8}
              maxLength={5000}
              value={evDesc}
              onChange={(e) => setEvDesc(e.target.value)}
              placeholder={
                'พิมพ์รายละเอียดกิจกรรมได้เลย...\n\n• กด Enter 2 ครั้งเพื่อขึ้นย่อหน้าใหม่\n• วางลิงก์ https://... ระบบแปลงเป็นลิงก์กดได้อัตโนมัติ\n• ใช้ปุ่มด้านบนใส่หัวข้อ ตัวหนา รายการ ลิงก์ หรือแทรกรูป'
              }
              aria-label="รายละเอียดกิจกรรม"
              className="min-h-[180px] w-full rounded-lg border border-slate-300 bg-white p-3 text-base leading-7 text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {evFormErrors.description && (
              <p className="text-xs text-rose-600">{evFormErrors.description}</p>
            )}

            {evDesc.trim() && (
              <details className="rounded-lg border border-slate-200 dark:border-slate-800">
                <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  ตัวอย่างการแสดงผล
                </summary>
                <div className="border-t border-slate-200 p-3 dark:border-slate-800">
                  <PostBodyRenderer blocks={parseArticleTextToBlocks(evDesc)} />
                </div>
              </details>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              แท็ก / แฮชแท็ก ({evTags.length}/{MAX_POST_TAGS})
            </label>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={evTagInput}
                onChange={(e) => setEvTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddEvTag(evTagInput);
                  }
                }}
                placeholder="พิมพ์แท็ก 2–30 ตัวอักษร แล้วกดเพิ่ม"
                className="min-h-[44px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="button"
                onClick={() => handleAddEvTag(evTagInput)}
                className="min-h-[44px] rounded-lg bg-slate-800 px-4 text-sm font-medium text-white hover:bg-slate-900 dark:bg-slate-700"
              >
                เพิ่มแท็ก
              </button>
            </div>
            {evFormErrors.tags && <p className="mt-1 text-xs text-rose-600">{evFormErrors.tags}</p>}
            {evTags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {evTags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                  >
                    #{t}
                    <button
                      type="button"
                      onClick={() => setEvTags((prev) => prev.filter((x) => x !== t))}
                      className="ml-1 text-blue-600 hover:text-rose-600"
                      aria-label={`ลบแท็ก ${t}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold">Flow Stage</label>
              <select
                value={evFlowStage}
                onChange={(e) => setEvFlowStage(e.target.value as FlowStage)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                {getAllowedFlowStagesForRole(activeOrgRole).map((st) => (
                  <option key={st} value={st}>
                    {FLOW_LABEL[st]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <MentionInput
                id="ev-staff"
                label="ผู้รับผิดชอบกิจกรรม"
                hint="พิมพ์ @ ตามด้วยชื่อหรืออีเมลของสมาชิก แล้วเลือกจากรายการ (สูงสุด 50 คน)"
                members={activeOrgMembers}
                value={evStaffUids}
                onChange={setEvStaffUids}
                max={50}
                error={evFormErrors.staffUids}
              />
            </div>
          </div>

          {evFormErrors.general && <p className="text-xs text-rose-600">{evFormErrors.general}</p>}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => void handleSaveEvent(false)}
              className="min-h-[44px] rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white"
            >
              {actionBusy ? 'กำลังบันทึก...' : 'บันทึกอีเวนต์'}
            </button>
          </div>
        </div>
      )}

      {/* Roster & Check-In Desk Panel */}
      {targetManageEvent && (() => {
        const actualActiveCount = roster.filter(
          (r) => r.status === 'registered' || r.status === 'checked_in'
        ).length;
        const countMismatch = actualActiveCount !== getSafeActiveCount(targetManageEvent);
        const visibleRoster = roster.filter((r) =>
          registrationMatchesSearch(r, rosterContacts[r.uid], rosterSearch)
        );
        const panelCanCheckIn = canUserStaffCheckIn(
          targetManageEvent,
          currentUid,
          orgRoleMap[targetManageEvent.orgId] || activeOrgRole || null
        );
        return (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div>
              <h3 className="text-base font-bold">
                รายชื่อผู้ลงทะเบียน & เช็กอิน: {targetManageEvent.title}
              </h3>
              <p className="text-xs text-slate-500">
                ลงทะเบียน {getSafeActiveCount(targetManageEvent)}/
                {hasUnlimitedCapacity(targetManageEvent)
                  ? 'ไม่จำกัด'
                  : targetManageEvent.capacity}{' '}
                คน · รายชื่อใช้งานจริง {actualActiveCount} คน
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {activeOrgRole === 'admin' && countMismatch && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleReconcileActiveCount(targetManageEvent, actualActiveCount)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
                >
                  ปรับยอดที่นั่งให้ตรงจริง ({actualActiveCount})
                </button>
              )}
              {canExportCsv && (
                <button
                  type="button"
                  onClick={() => handleExportCsv(targetManageEvent)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-semibold"
                >
                  <Download className="h-4 w-4" />
                  ส่งออก CSV
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setManageRosterEventId(null);
                  setCameraActive(false);
                }}
                className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-xs"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>

          {canUserStaffCheckIn(targetManageEvent, currentUid, orgRoleMap[targetManageEvent.orgId] || activeOrgRole || null) && (
            <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/60 p-4 dark:border-blue-900/50 dark:bg-blue-950/20">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCameraActive((v) => !v)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white"
                >
                  <Camera className="h-4 w-4" />
                  {cameraActive ? 'หยุดกล้องสแกน QR' : 'เปิดกล้องสแกน QR'}
                </button>

                <input
                  type="text"
                  value={manualQrInput}
                  onChange={(e) => setManualQrInput(e.target.value)}
                  placeholder="วาง QR / รหัสเช็กอิน หรือพิมพ์ชื่อ เบอร์โทร LINE ID อีเมลเพื่อค้นหา..."
                  aria-label="รหัสเช็กอินหรือคำค้นหาผู้เข้าร่วม"
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => void handleProcessQrCheckIn(targetManageEvent, manualQrInput, false, true)}
                  className="min-h-[44px] rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white"
                >
                  ตรวจเช็กอิน
                </button>
              </div>

              <p className="text-xs text-slate-500">
                สแกนบัตร QR ด้วยกล้อง หรือค้นหาด้วยรหัสเช็กอิน ชื่อ นามสกุล ชื่อแสดงผล เบอร์โทร LINE ID หรืออีเมล แล้วกด “ตรวจเช็กอิน” (ถ้าพบหลายคน ระบบจะกรองรายชื่อด้านล่างให้กดเลือก)
              </p>

              {cameraActive && (
                <div className="mt-2">
                  <video ref={videoRef} className="max-h-64 w-full rounded-lg bg-black object-cover" />
                  <canvas ref={canvasRef} className="hidden" />
                </div>
              )}

              {actionMsg && <p className="text-xs font-semibold text-emerald-700">{actionMsg}</p>}
              {actionError && <p className="text-xs font-semibold text-rose-700">{actionError}</p>}
            </div>
          )}

          {canViewRoster ? (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                  placeholder="ค้นหาด้วยรหัสเช็กอิน ชื่อ นามสกุล ชื่อแสดงผล เบอร์โทร LINE ID หรืออีเมล..."
                  aria-label="ค้นหาผู้ลงทะเบียน"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              {visibleRoster.length === 0 && (
                <p className="text-sm text-slate-500">
                  {rosterSearch.trim()
                    ? `ไม่พบผู้ลงทะเบียนที่ตรงกับ “${rosterSearch.trim()}” กรุณาตรวจสอบรหัสเช็กอิน ชื่อ เบอร์โทร LINE ID หรืออีเมลอีกครั้ง`
                    : 'ยังไม่มีผู้ลงทะเบียนในกิจกรรมนี้'}
                </p>
              )}
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleRoster
                  .map((r) => (
                    <div
                      key={r.uid}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                          {r.displayName || r.uid}
                        </p>
                        <p className="text-xs text-slate-500">
                          สถานะ: {r.status} · ลงทะเบียน {formatDateTimeDDMMYYYY(r.createdAt)}
                        </p>
                        {panelCanCheckIn && (() => {
                          const c = rosterContacts[r.uid];
                          const parts: string[] = [];
                          const fullName = [r.firstName || c?.firstName, r.middleName || c?.middleName, r.lastName || c?.lastName]
                            .filter(Boolean)
                            .join(' ');
                          if (fullName && fullName !== r.displayName) parts.push(fullName);
                          const phone = r.phone || c?.phone;
                          if (phone) parts.push(`โทร ${phone}`);
                          const line = r.lineContactId || c?.lineContactId || c?.lineUserId;
                          if (line) parts.push(`LINE ID: ${line}`);
                          const email = r.contactEmail || r.email || c?.contactEmail || c?.email;
                          if (email) parts.push(`อีเมล ${email}`);
                          if (parts.length === 0) return null;
                          return <p className="text-xs text-slate-500">{parts.join(' · ')}</p>;
                        })()}
                      </div>
                      {canUserStaffCheckIn(targetManageEvent, currentUid, orgRoleMap[targetManageEvent.orgId] || activeOrgRole || null) &&
                        r.status === 'registered' && (
                          <button
                            type="button"
                            onClick={() => void handleProcessQrCheckIn(targetManageEvent, r.uid, true)}
                            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            เช็กอิน
                          </button>
                        )}
                    </div>
                  ))}
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">ทุกสมาชิกองค์กรดูรายชื่อผู้ลงทะเบียนและเช็กอินหน้างานได้</p>
          )}
        </div>
        );
      })()}

      {/* Org Events List */}
      <div className="space-y-3">
        {orgEvents.map((ev) => (
          <div
            key={ev.id}
            className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-semibold text-blue-600">{FLOW_LABEL[ev.flowStage]}</span>
                <span>·</span>
                <span>{ev.status === 'cancelled' ? 'ยกเลิกแล้ว' : 'ตามกำหนด'}</span>
                <span>·</span>
                <span className="tabular-nums">
                  {getSafeActiveCount(ev)}/
                  {hasUnlimitedCapacity(ev) ? 'ไม่จำกัด' : ev.capacity} ที่นั่ง
                </span>
              </div>
              <h3 className="mt-1 truncate text-base font-bold text-slate-900 dark:text-slate-100">
                {ev.title}
              </h3>
              <p className="text-xs text-slate-500">
                {formatDateTimeDDMMYYYY(ev.startAt)} · {ev.venueName}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap gap-2">
              {(ev.flowStage === 'public' || ev.flowStage === 'members_portal') && (
                <button
                  type="button"
                  onClick={() => void handleShareEvent(ev)}
                  aria-label={`แชร์ลิงก์กิจกรรม: ${ev.title}`}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:text-slate-200"
                >
                  {sharedEventId === ev.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      คัดลอกแล้ว
                    </>
                  ) : (
                    <>
                      <Share2 className="h-3.5 w-3.5" />
                      แชร์ลิงก์
                    </>
                  )}
                </button>
              )}
              {(canPublishEvent || (ev.createdByUid === currentUid && ev.flowStage === 'draft')) && (
                <button
                  type="button"
                  onClick={() => openEditEventForm(ev)}
                  className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-xs font-semibold"
                >
                  แก้ไข
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setManageRosterEventId(ev.id);
                  setActionError(null);
                  setActionMsg(null);
                }}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-slate-800 px-3 text-xs font-semibold text-white dark:bg-slate-700"
              >
                <Users className="h-3.5 w-3.5" />
                รายชื่อ & เช็กอิน
              </button>
              {canPublishEvent && ev.status === 'scheduled' && (
                <button
                  type="button"
                  onClick={() => {
                    setCancelEventTarget(ev);
                    setCancelReasonInput('');
                  }}
                  className="min-h-[44px] rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-600"
                >
                  ยกเลิกอีเวนต์
                </button>
              )}
              {activeOrgRole === 'admin' &&
                (ev.status === 'cancelled' || ev.flowStage === 'draft') && (
                  <button
                    type="button"
                    onClick={() => {
                      setPermDeleteEventTarget(ev);
                      setActionError(null);
                    }}
                    className="min-h-[44px] rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white"
                  >
                    ลบถาวร
                  </button>
                )}
            </div>
          </div>
        ))}
      </div>

      {/* Confirm Schedule/Venue Change Modal (FR-MICE-10) */}
      {confirmScheduleEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold">ยืนยันการแก้ไขกำหนดการ</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              กิจกรรมนี้มีผู้ลงทะเบียนอยู่แล้ว ระบบจะแสดงป้าย “มีการเปลี่ยนแปลง” บนหน้ากิจกรรมและบัตร QR Pass ของผู้สมัคร
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmScheduleEditModal(false)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => void handleSaveEvent(true)}
                className="min-h-[44px] rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white"
              >
                ยืนยันบันทึกการเปลี่ยนแปลง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Whole Event Modal (FR-MICE-10) */}
      {cancelEventTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold text-rose-700">ยกเลิกกิจกรรม</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              ระบุเหตุผลการยกเลิกเพื่อแสดงให้ผู้ลงทะเบียนเห็นในหน้า “บัตรของฉัน”
            </p>
            <input
              type="text"
              value={cancelReasonInput}
              onChange={(e) => setCancelReasonInput(e.target.value)}
              placeholder="เช่น เลื่อนจัดงานเนื่องจากสภาพอากาศ"
              className="mt-3 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelEventTarget(null)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                ปิด
              </button>
              <button
                type="button"
                disabled={!cancelReasonInput.trim()}
                onClick={() => void handleCancelWholeEvent()}
                className="min-h-[44px] rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white disabled:opacity-40"
              >
                ยืนยันยกเลิกกิจกรรม
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permanent Delete Event Modal (admin only) */}
      {permDeleteEventTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900"
          >
            <h3 className="text-base font-bold text-rose-700">ลบกิจกรรมถาวร</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              กิจกรรม <strong>{permDeleteEventTarget.title}</strong> จะถูกลบถาวรและกู้คืนไม่ได้
              รายการลงทะเบียนที่ผูกอยู่จะไม่ถูกลบตามอัตโนมัติ
            </p>
            {actionError && (
              <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {actionError}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => {
                  setPermDeleteEventTarget(null);
                  setActionError(null);
                }}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handlePermanentDeleteEvent()}
                className="min-h-[44px] rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white disabled:opacity-40"
              >
                {actionBusy ? 'กำลังลบ...' : 'ยืนยันลบถาวร'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
