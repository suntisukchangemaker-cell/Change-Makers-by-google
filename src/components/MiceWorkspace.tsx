import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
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
  generateOpaqueQrToken,
  getEventPhase,
  isWithinCheckInWindow,
  parseScannedQrToken,
  validateEventInput,
} from '../lib/eventUtils';
import { canViewPostOnNewsWeb, getAllowedFlowStagesForRole } from '../lib/postUtils';
import { isSafeHttpUrl, isSafeImageUrl, sanitizePlainText } from '../lib/sanitize';
import { buildEventShareUrl, shareOrCopyLink } from '../lib/shareUtils';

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
  onRequireLogin,
}) => {
  const [myRegistration, setMyRegistration] = useState<EventRegistration | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Staff Roster & Check-in Desk state
  const [roster, setRoster] = useState<EventRegistration[]>([]);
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
  const [evOpenLocal, setEvOpenLocal] = useState('');
  const [evCloseLocal, setEvCloseLocal] = useState('');
  const [evFlowStage, setEvFlowStage] = useState<FlowStage>('draft');
  const [evStaffUids, setEvStaffUids] = useState<string[]>([]);
  const [evFormErrors, setEvFormErrors] = useState<Record<string, string>>({});
  const [confirmScheduleEditModal, setConfirmScheduleEditModal] = useState(false);
  const [cancelEventTarget, setCancelEventTarget] = useState<CivicEvent | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState('');
  const [manageRosterEventId, setManageRosterEventId] = useState<string | null>(null);
  const [sharedEventId, setSharedEventId] = useState<string | null>(null);
  const [pdpaPromptEvent, setPdpaPromptEvent] = useState<CivicEvent | null>(null);
  const [pdpaBusy, setPdpaBusy] = useState(false);
  const [pdpaError, setPdpaError] = useState<string | null>(null);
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
        setActionError('ไม่สามารถเข้าถึงกล้องได้ กรุณากรอกรหัส QR หรือค้นหาชื่อผู้เข้าร่วม');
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
  const performRegistration = async (event: CivicEvent) => {
    if (!currentUid) return;
    setActionBusy(true);
    setActionError(null);
    setActionMsg(null);
    try {
      const qrToken = generateOpaqueQrToken(event.id);
      const now = new Date().toISOString();
      await runTransaction(db, async (tx) => {
        const evRef = doc(db, 'events', event.id);
        const regRef = doc(db, 'events', event.id, 'registrations', currentUid);
        const evSnap = await tx.get(evRef);
        const regSnap = await tx.get(regRef);

        if (!evSnap.exists()) throw new Error('ไม่พบกิจกรรมนี้');
        const liveEv = evSnap.data() as CivicEvent;
        const phase = getEventPhase(liveEv);
        if (!phase.canRegister) {
          throw new Error(phase.reason || 'ไม่สามารถลงทะเบียนได้ในขณะนี้');
        }
        if (regSnap.exists()) {
          const prev = regSnap.data() as EventRegistration;
          if (prev.status !== 'cancelled') {
            throw new Error('คุณได้ลงทะเบียนกิจกรรมนี้แล้ว (1 คนต่อ 1 อีเวนต์)');
          }
        }
        if (liveEv.activeCount >= liveEv.capacity) {
          throw new Error('ที่นั่งเต็มแล้ว');
        }

        const nextReg: EventRegistration = {
          eventId: liveEv.id,
          orgId: liveEv.orgId,
          uid: currentUid,
          displayName: currentDisplayName,
          status: 'registered',
          qrToken,
          createdAt: now,
        };
        tx.set(regRef, stripUndefined(nextReg as unknown as Record<string, unknown>));
        tx.update(evRef, {
          activeCount: liveEv.activeCount + 1,
          updatedAt: now,
        });
      });

      setActionMsg('ลงทะเบียนสำเร็จ! กำลังแสดงบัตร QR Pass');
      onNavigateEventPass(event.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'ลงทะเบียนไม่สำเร็จ');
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
      if (!privSnap.exists() || privSnap.data()?.pdpaAccepted !== true) {
        setPdpaError(null);
        setPdpaPromptEvent(event);
        return;
      }
    } catch {
      // Proceed to PDPA prompt if unable to read prior consent
      setPdpaError(null);
      setPdpaPromptEvent(event);
      return;
    }

    await performRegistration(event);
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
          pdpaVersion: '2026-12-v1',
          pdpaAcceptedAt: now,
          updatedAt: now,
        }),
        { merge: true }
      );
      const targetEvent = pdpaPromptEvent;
      setPdpaPromptEvent(null);
      await performRegistration(targetEvent);
    } catch (err) {
      setPdpaError(err instanceof Error ? err.message : 'บันทึกความยินยอมไม่สำเร็จ');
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
          activeCount: Math.max(0, liveEv.activeCount - 1),
          updatedAt: now,
        });
      });
      setActionMsg('ยกเลิกการลงทะเบียนแล้ว ที่นั่งถูกคืนสู่ระบบทันที');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'ยกเลิกการลงทะเบียนไม่สำเร็จ');
    } finally {
      setActionBusy(false);
    }
  };

  // Staff Check-in (FR-MICE-08, TC-MICE-09)
  const handleProcessQrCheckIn = async (event: CivicEvent, rawQrOrUid: string, byUid = false) => {
    if (!currentUid) return;
    if (!canUserStaffCheckIn(event, currentUid, orgRoleMap[event.orgId] || null)) {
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
      await setDoc(
        doc(db, 'events', event.id, 'registrations', matchedReg.uid),
        stripUndefined({
          ...matchedReg,
          status: 'checked_in',
          checkedInAt: now,
          checkedInByUid: currentUid,
        })
      );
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
        activeCount: Math.max(0, Math.min(event.capacity, actualCount)),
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
    setEvStartLocal('');
    setEvEndLocal('');
    setEvVenueName('');
    setEvVenueAddress('');
    setEvMapUrl('');
    setEvCapacity('50');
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
    setEvStartLocal(toBangkokDateTimeLocalInput(ev.startAt));
    setEvEndLocal(toBangkokDateTimeLocalInput(ev.endAt));
    setEvVenueName(ev.venueName);
    setEvVenueAddress(ev.venueAddress || '');
    setEvMapUrl(ev.mapUrl || '');
    setEvCapacity(String(ev.capacity));
    setEvOpenLocal(toBangkokDateTimeLocalInput(ev.registrationOpenAt));
    setEvCloseLocal(toBangkokDateTimeLocalInput(ev.registrationCloseAt));
    setEvFlowStage(ev.flowStage);
    setEvStaffUids(ev.staffUids || []);
    setEvFormErrors({});
  };

  const handleSaveEvent = async (confirmedNotice = false) => {
    if (!activeOrg || !currentUid) return;
    const startAt = fromBangkokDateTimeLocalInput(evStartLocal);
    const endAt = fromBangkokDateTimeLocalInput(evEndLocal);
    const registrationOpenAt = fromBangkokDateTimeLocalInput(evOpenLocal) || new Date().toISOString();
    const registrationCloseAt = fromBangkokDateTimeLocalInput(evCloseLocal) || startAt;
    const capacityNum = Number(evCapacity);

    const validation = validateEventInput({
      title: evTitle,
      description: evDesc,
      startAt,
      endAt,
      venueName: evVenueName,
      venueAddress: evVenueAddress,
      mapUrl: evMapUrl,
      capacity: capacityNum,
      registrationOpenAt,
      registrationCloseAt,
      existingActiveCount: editingEvent?.activeCount,
    });

    if (!validation.valid) {
      setEvFormErrors(validation.errors);
      return;
    }

    const scheduleOrVenueChanged =
      editingEvent &&
      editingEvent.activeCount > 0 &&
      (editingEvent.startAt !== startAt ||
        editingEvent.endAt !== endAt ||
        editingEvent.venueName !== sanitizePlainText(evVenueName));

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
        startAt,
        endAt,
        startAtMs: Date.parse(startAt),
        endAtMs: Date.parse(endAt),
        venueName: sanitizePlainText(evVenueName),
        venueAddress: sanitizePlainText(evVenueAddress) || undefined,
        mapUrl: evMapUrl.trim() || undefined,
        capacity: capacityNum,
        activeCount: editingEvent?.activeCount ?? 0,
        registrationOpenAt,
        registrationCloseAt,
        registrationOpenAtMs: Date.parse(registrationOpenAt),
        registrationCloseAtMs: Date.parse(registrationCloseAt),
        flowStage: targetStage,
        status: editingEvent?.status || 'scheduled',
        cancelReason: editingEvent?.cancelReason,
        changedNoticeAt: scheduleOrVenueChanged ? now : editingEvent?.changedNoticeAt,
        coverImage: editingEvent?.coverImage || '/src/assets/images/hero_civic_forum_1796070059994.jpg',
        staffUids: evStaffUids,
        createdByUid: editingEvent?.createdByUid || currentUid,
        createdAt: editingEvent?.createdAt || now,
        updatedAt: now,
      };

      await setDoc(doc(db, 'events', id), stripUndefined(payload as unknown as Record<string, unknown>));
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
          <button
            type="button"
            onClick={() => onNavigateEventDetail(selectedEvent.id)}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-blue-600 dark:text-slate-400"
          >
            <ArrowLeft className="h-4 w-4" />
            กลับหน้ารายละเอียดกิจกรรม
          </button>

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
      const remaining = Math.max(0, selectedEvent.capacity - selectedEvent.activeCount);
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
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                    {selectedEvent.description}
                  </p>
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
                          onClick={() => onNavigateArticle(p.slug || p.id)}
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
                <p className="text-xs font-semibold text-slate-500">ที่นั่งคงเหลือ</p>
                <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
                  เหลือ {remaining}/{selectedEvent.capacity}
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
                          ? 'ลงทะเบียนเข้าร่วมฟรี'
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
                  เหลือ {remaining}/{selectedEvent.capacity}
                </p>
                <p className="truncate text-slate-500">{phase.badgeText}</p>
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
                  {phase.canRegister ? 'ลงทะเบียน' : phase.badgeText}
                </button>
              )}
            </div>
          </div>

          {/* PDPA Consent Bottom Sheet / Modal before first registration */}
          {pdpaPromptEvent && (
            <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 p-0 backdrop-blur-sm sm:items-center sm:p-4">
              <div className="w-full space-y-4 rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:max-w-md sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
                <div className="mx-auto h-1 w-10 rounded-full bg-slate-300 sm:hidden dark:bg-slate-700" />
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  ความยินยอมคุ้มครองข้อมูลส่วนบุคคล (PDPA)
                </h2>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  Change makers จะบันทึกชื่อแสดงผลและข้อมูลการเข้าร่วมกิจกรรมของคุณเพื่อออกบัตร QR Pass และตรวจสอบสิทธิ์หน้างานตามนโยบาย PDPA เวอร์ชัน 2026-12-v1 (สามารถยกเลิกการลงทะเบียนได้ก่อนเวลาเริ่มงาน)
                </p>
                {pdpaError && (
                  <p className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
                    {pdpaError}
                  </p>
                )}
                <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    disabled={pdpaBusy}
                    onClick={() => setPdpaPromptEvent(null)}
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
          )}
        </div>
      );
    }

    // Events List (/events)
    const visibleEvents = events
      .filter((e) => canViewEvent(e, currentUid, orgRoleMap[e.orgId] || null))
      .sort((a, b) => a.startAt.localeCompare(b.startAt));

    return (
      <div className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-5">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            กิจกรรมและอีเวนต์ (MICE Events)
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            ลงทะเบียนเข้าร่วมกิจกรรม รับบัตร QR Pass ทันที พร้อมเพิ่มกำหนดการลงปฏิทิน
          </p>
        </div>

        {visibleEvents.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            ยังไม่มีกิจกรรมที่เปิดเผยแพร่ในขณะนี้
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {visibleEvents.map((ev) => {
              const phase = getEventPhase(ev);
              const remaining = Math.max(0, ev.capacity - ev.activeCount);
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
                          เหลือ {remaining}/{ev.capacity}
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
                  <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => onNavigateEventDetail(ev.id)}
                      className="min-h-[36px] text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
                    >
                      ดูรายละเอียด
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleShareEvent(ev)}
                      aria-label={`แชร์ลิงก์กิจกรรม: ${ev.title}`}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300"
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
                </article>
              );
            })}
          </div>
        )}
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
  const canViewRoster = canPublishEvent || (targetManageEvent ? targetManageEvent.staffUids.includes(currentUid || '') : false);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            จัดการอีเวนต์องค์กร & เช็กอิน (MICE Event-ORG)
          </h2>
          <p className="text-xs text-slate-500">องค์กร: {activeOrg.name}</p>
        </div>
        <button
          type="button"
          onClick={openCreateEventForm}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="h-4 w-4" />
          สร้างอีเวนต์ใหม่
        </button>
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
              <label className="block text-xs font-semibold">ชื่อกิจกรรม (5–140 ตัวอักษร) *</label>
              <input
                type="text"
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {evFormErrors.title && <p className="mt-1 text-xs text-rose-600">{evFormErrors.title}</p>}
            </div>

            <div>
              <label className="block text-xs font-semibold">จำนวนที่นั่งสูงสุด (1–5,000) *</label>
              <input
                type="number"
                value={evCapacity}
                onChange={(e) => setEvCapacity(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {evFormErrors.capacity && (
                <p className="mt-1 text-xs text-rose-600">{evFormErrors.capacity}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold">เวลาเริ่มกิจกรรม (เวลาไทย) *</label>
              <input
                type="datetime-local"
                value={evStartLocal}
                onChange={(e) => setEvStartLocal(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold">เวลาสิ้นสุดกิจกรรม *</label>
              <input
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
              <label className="block text-xs font-semibold">เปิดรับลงทะเบียนตั้งแต่</label>
              <input
                type="datetime-local"
                value={evOpenLocal}
                onChange={(e) => setEvOpenLocal(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold">ปิดรับลงทะเบียนภายใน (ไม่เกินเวลาเริ่ม)</label>
              <input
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
              <label className="block text-xs font-semibold">สถานที่ *</label>
              <input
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
              <label className="block text-xs font-semibold">ลิงก์แผนที่ (https://...)</label>
              <input
                type="url"
                value={evMapUrl}
                onChange={(e) => setEvMapUrl(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {evFormErrors.mapUrl && <p className="mt-1 text-xs text-rose-600">{evFormErrors.mapUrl}</p>}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold">รายละเอียด</label>
            <textarea
              rows={3}
              value={evDesc}
              onChange={(e) => setEvDesc(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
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
              <label className="block text-xs font-semibold">ทีมเช็กอินหน้างานเพิ่มเติม (staffUids)</label>
              <div className="mt-1 flex flex-wrap gap-2">
                {activeOrgMembers.map((m) => {
                  const checked = evStaffUids.includes(m.uid);
                  return (
                    <label key={m.uid} className="inline-flex min-h-[36px] items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setEvStaffUids((prev) =>
                            e.target.checked ? [...prev, m.uid] : prev.filter((x) => x !== m.uid)
                          );
                        }}
                      />
                      {m.displayName || m.uid}
                    </label>
                  );
                })}
              </div>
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
        const countMismatch = actualActiveCount !== targetManageEvent.activeCount;
        return (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div>
              <h3 className="text-base font-bold">
                รายชื่อผู้ลงทะเบียน & เช็กอิน: {targetManageEvent.title}
              </h3>
              <p className="text-xs text-slate-500">
                ลงทะเบียน {targetManageEvent.activeCount}/{targetManageEvent.capacity} คน · รายชื่อใช้งานจริง {actualActiveCount} คน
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

          {canUserStaffCheckIn(targetManageEvent, currentUid, activeOrgRole) && (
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
                  placeholder="วาง QR Token หรือ JSON payload เพื่อเช็กอิน..."
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => void handleProcessQrCheckIn(targetManageEvent, manualQrInput)}
                  className="min-h-[44px] rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white"
                >
                  ตรวจเช็กอิน
                </button>
              </div>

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
                  placeholder="ค้นหาชื่อผู้ลงทะเบียน..."
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {roster
                  .filter((r) =>
                    r.displayName.toLowerCase().includes(rosterSearch.trim().toLowerCase())
                  )
                  .map((r) => (
                    <div
                      key={r.uid}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                          {r.displayName}
                        </p>
                        <p className="text-xs text-slate-500">
                          สถานะ: {r.status} · ลงทะเบียน {formatDateTimeDDMMYYYY(r.createdAt)}
                        </p>
                      </div>
                      {canUserStaffCheckIn(targetManageEvent, currentUid, activeOrgRole) &&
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
            <p className="text-xs text-slate-500">เฉพาะ editor ขึ้นไปหรือ staffUids เท่านั้นที่ดูรายชื่อผู้ลงทะเบียนได้</p>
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
                  {ev.activeCount}/{ev.capacity} ที่นั่ง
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
              {(canPublishEvent || ev.staffUids.includes(currentUid || '')) && (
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
              )}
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
            </div>
          </div>
        ))}
      </div>

      {/* Confirm Schedule/Venue Change Modal (FR-MICE-10) */}
      {confirmScheduleEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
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
          <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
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
    </div>
  );
};
