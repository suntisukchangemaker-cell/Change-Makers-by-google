import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  QrCode,
  RefreshCw,
  Ticket,
  XCircle,
} from 'lucide-react';
import {
  collectionGroup,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  where,
} from 'firebase/firestore';
import type { CivicEvent, EventRegistration } from '../types';
import { db } from '../lib/firebase';
import { formatThaiShortDateTime, toBangkokDayKey } from '../lib/dateFormat';
import {
  buildGoogleCalendarUrl,
  canSelfCancelRegistration,
  getSafeActiveCount,
} from '../lib/eventUtils';
import { tryDeleteFromGoogleCalendar } from '../lib/googleClient';
import { isSafeHttpUrl } from '../lib/sanitize';
import {
  buildMyEventItems,
  countMyEventBuckets,
  filterMyEventItems,
  filterMyEventsBySearch,
  formatMyEventFee,
  formatMyEventTimeRange,
  formatThaiDayNumber,
  formatThaiMonthShort,
  formatThaiScheduleDayHeader,
  formatThaiWeekdayShort,
  getMyEventStatusLabel,
  groupMyEventsByDay,
  isMyEventToday,
  type MyEventItem,
  type MyEventsFilter,
} from '../lib/myEvents';

interface MyEventsPageProps {
  events: CivicEvent[];
  currentUid: string | null;
  onNavigateEventDetail: (eventId: string) => void;
  onNavigateEventPass: (eventId: string) => void;
  onNavigateEventsList: () => void;
  onRequireLogin: (returnPath: string) => void;
  /** Fixed "now" for deterministic tests. */
  nowMs?: number;
}

const FILTERS: Array<{ key: MyEventsFilter; label: string }> = [
  { key: 'upcoming', label: 'กำลังจะมาถึง' },
  { key: 'all', label: 'ทั้งหมด' },
  { key: 'past', label: 'ที่ผ่านมา' },
  { key: 'cancelled', label: 'ยกเลิกแล้ว' },
];

function eventIdFromRegistrationDoc(
  data: EventRegistration,
  ref: { parent?: { parent?: { id?: string } } } | undefined
): string {
  if (data.eventId) return data.eventId;
  return ref?.parent?.parent?.id || '';
}

export const MyEventsPage: React.FC<MyEventsPageProps> = ({
  events,
  currentUid,
  onNavigateEventDetail,
  onNavigateEventPass,
  onNavigateEventsList,
  onRequireLogin,
  nowMs,
}) => {
  const [now] = useState(() => nowMs ?? Date.now());
  const [registrations, setRegistrations] = useState<EventRegistration[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [filter, setFilter] = useState<MyEventsFilter>('upcoming');
  const [searchQuery, setSearchQuery] = useState('');
  const [extraEvents, setExtraEvents] = useState<Record<string, CivicEvent>>({});
  const fetchedExtraRef = useRef<Set<string>>(new Set());
  // Self-cancel from a schedule card: confirm popup + outcome banner.
  const [cancelTarget, setCancelTarget] = useState<MyEventItem | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelFeedback, setCancelFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  // Load every registration belonging to the signed-in user. The collection
  // group query only matches documents whose uid is the caller (Firestore
  // rules enforce this too), then we join each registration with its event.
  useEffect(() => {
    if (!currentUid) {
      setRegistrations([]);
      setLoading(false);
      setLoadError(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    let cancelled = false;

    const fallbackLoad = async () => {
      // Used only if the collection-group subscription itself fails:
      // check the registration the user owns under each listed event.
      const hits: EventRegistration[] = [];
      let failures = 0;
      for (const ev of events) {
        try {
          const snap = await getDoc(doc(db, 'events', ev.id, 'registrations', currentUid));
          if (!cancelled && snap.exists()) {
            hits.push(snap.data() as EventRegistration);
          }
        } catch {
          // No access to that event's registration: skip it.
          failures += 1;
        }
      }
      if (!cancelled) {
        setRegistrations(hits);
        setLoading(false);
        if (events.length > 0 && failures === events.length && hits.length === 0) {
          setLoadError(
            'โหลดกิจกรรมของฉันไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองโหลดใหม่'
          );
        }
      }
    };

    const q = query(
      collectionGroup(db, 'registrations'),
      where('uid', '==', currentUid),
      limit(200)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (cancelled) return;
        const list = snap.docs
          .map((d) => {
            const data = d.data() as EventRegistration;
            const eventId = eventIdFromRegistrationDoc(
              data,
              d.ref as unknown as { parent?: { parent?: { id?: string } } }
            );
            return { ...data, eventId: eventId || data.eventId };
          })
          .filter((r) => r.eventId);
        setRegistrations(list);
        setLoading(false);
        setLoadError(null);
      },
      () => {
        if (!cancelled) void fallbackLoad();
      }
    );
    return () => {
      cancelled = true;
      unsub();
    };
    // `events` is intentionally read only for the fallback path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUid, retryNonce]);

  // Registrations can point at events that are not in the (visibility-filtered,
  // capped) list handed to this page. Fetch those event documents directly so
  // the schedule still shows the title and time.
  useEffect(() => {
    if (!currentUid) return;
    const known = new Set(events.map((e) => e.id));
    const missing = Array.from(
      new Set(registrations.map((r) => r.eventId).filter((id) => id && !known.has(id)))
    ).filter((id) => !fetchedExtraRef.current.has(id));
    if (missing.length === 0) return;
    missing.forEach((id) => fetchedExtraRef.current.add(id));
    let cancelled = false;
    void (async () => {
      const found: Record<string, CivicEvent> = {};
      for (const id of missing) {
        try {
          const snap = await getDoc(doc(db, 'events', id));
          if (!cancelled && snap.exists()) {
            found[id] = { ...(snap.data() as CivicEvent), id };
          }
        } catch {
          // Event unreadable (e.g. membership changed): the card still
          // shows the registration, just without schedule details.
        }
      }
      if (!cancelled && Object.keys(found).length > 0) {
        setExtraEvents((prev) => ({ ...prev, ...found }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUid, registrations, events]);

  const allKnownEvents = useMemo(() => {
    const map = new Map(events.map((e) => [e.id, e]));
    for (const [id, ev] of Object.entries(extraEvents)) {
      if (!map.has(id)) map.set(id, ev);
    }
    return Array.from(map.values());
  }, [events, extraEvents]);

  const items = useMemo(
    () => buildMyEventItems(registrations, allKnownEvents, now),
    [registrations, allKnownEvents, now]
  );
  const counts = useMemo(() => countMyEventBuckets(items), [items]);
  const visibleItems = useMemo(
    () => filterMyEventItems(filterMyEventsBySearch(items, searchQuery), filter),
    [items, filter, searchQuery]
  );
  const groups = useMemo(() => groupMyEventsByDay(visibleItems, now), [visibleItems, now]);
  const todayKey = toBangkokDayKey(now);
  const hasToday = visibleItems.some((item) => isMyEventToday(item, now));

  const scrollToToday = () => {
    const el = document.getElementById(`my-events-day-${todayKey}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleConfirmCancel = async () => {
    const item = cancelTarget;
    if (!currentUid || !item?.event) return;
    const event = item.event;
    setCancelBusy(true);
    setCancelError(null);
    try {
      const nowIso = new Date().toISOString();
      await runTransaction(db, async (tx) => {
        const evRef = doc(db, 'events', event.id);
        const regRef = doc(db, 'events', event.id, 'registrations', currentUid);
        const evSnap = await tx.get(evRef);
        const regSnap = await tx.get(regRef);
        if (!evSnap.exists() || !regSnap.exists()) {
          throw new Error('ไม่พบข้อมูลการลงทะเบียน');
        }
        const liveEv = evSnap.data() as CivicEvent;
        const liveReg = regSnap.data() as EventRegistration;
        if (liveReg.status !== 'registered') {
          throw new Error('ไม่สามารถยกเลิกสถานะปัจจุบันได้');
        }
        tx.update(regRef, { status: 'cancelled', cancelledAt: nowIso });
        tx.update(evRef, {
          activeCount: Math.max(0, getSafeActiveCount(liveEv) - 1),
          updatedAt: nowIso,
        });
      });
      const calDelete = await tryDeleteFromGoogleCalendar({
        uid: currentUid,
        eventId: event.id,
      }).catch(() => ({ deleted: false, reason: '' }));
      const calSuffix = calDelete.deleted
        ? ' และลบออกจาก Google Calendar ของท่านแล้ว'
        : calDelete.reason && !calDelete.reason.includes('ไม่มีรายการนี้')
          ? ` ลบออกจาก Google Calendar ไม่สำเร็จ (${calDelete.reason}) ท่านลบเองใน Google Calendar ได้`
          : '';
      setCancelFeedback({
        kind: 'success',
        text: `ยกเลิกการลงทะเบียน “${event.title}” แล้ว ที่นั่งถูกคืนสู่ระบบทันที${calSuffix}`,
      });
      setCancelTarget(null);
    } catch (err) {
      setCancelError(
        err instanceof Error ? err.message : 'ยกเลิกการลงทะเบียนไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setCancelBusy(false);
    }
  };

  if (!currentUid) {
    return (
      <div className="mx-auto max-w-lg px-4 py-10">
        <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
          <CalendarClock className="mx-auto h-12 w-12 text-blue-600" />
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            กิจกรรมของฉัน
          </h1>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            เข้าสู่ระบบเพื่อดูกำหนดการเวลาของกิจกรรมที่คุณลงทะเบียนไว้
            เรียงตามวันและเวลาเหมือนปฏิทิน พร้อมบัตร QR ของแต่ละกิจกรรม
          </p>
          <button
            type="button"
            onClick={() => onRequireLogin('/my-events')}
            className="min-h-[48px] w-full rounded-xl bg-blue-600 px-5 py-3 text-base font-semibold text-white hover:bg-blue-700"
          >
            เข้าสู่ระบบเพื่อดูกิจกรรมของฉัน
          </button>
          <button
            type="button"
            onClick={onNavigateEventsList}
            className="min-h-[48px] w-full rounded-xl border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            ดูกิจกรรมทั้งหมดก่อน
          </button>
        </div>
      </div>
    );
  }

  const isSearching = searchQuery.trim().length > 0;
  const emptyTitle = isSearching
    ? 'ไม่พบกิจกรรมที่ค้นหา'
    : items.length === 0
      ? 'ยังไม่มีกิจกรรมที่ลงทะเบียน'
      : filter === 'past'
        ? 'ยังไม่มีกิจกรรมที่ผ่านมา'
        : filter === 'cancelled'
          ? 'ไม่มีรายการที่ยกเลิกไว้'
          : 'ไม่มีกิจกรรมในหมวดนี้';
  const emptyHint = isSearching
    ? `ไม่พบกิจกรรมที่ตรงกับ “${searchQuery.trim()}” ลองพิมพ์ชื่อกิจกรรมหรือสถานที่ให้สั้นลง หรือล้างคำค้นหาแล้วลองใหม่`
    : items.length === 0
      ? 'เมื่อท่านลงทะเบียนเข้าร่วมกิจกรรม กำหนดการและบัตร QR จะมาแสดงที่นี่ตามวันเวลา'
      : filter === 'past'
        ? 'กิจกรรมที่จบไปแล้วจะมาแสดงในหมวดนี้'
        : filter === 'cancelled'
          ? 'รายการที่ท่านยกเลิกการลงทะเบียนจะมาแสดงในหมวดนี้'
          : 'ลองเลือกหมวด “ทั้งหมด” เพื่อดูกิจกรรมทุกช่วงเวลาครับ';

  return (
    <div className="mx-auto max-w-3xl px-4 py-5 pb-24 md:pb-10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            กิจกรรมของฉัน
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            กำหนดการเวลากิจกรรมที่ท่านลงทะเบียนไว้ เรียงตามวันและเวลาเหมือนปฏิทิน
          </p>
        </div>
        {hasToday && (
          <button
            type="button"
            onClick={scrollToToday}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-blue-300 bg-blue-50 px-3.5 text-sm font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300"
          >
            <Calendar className="h-4 w-4" />
            ไปวันนี้
          </button>
        )}
      </div>

      {items.length >= 10 && (
        <div className="mt-4">
          <label
            htmlFor="my-events-search"
            className="block text-sm font-semibold text-slate-700 dark:text-slate-200"
          >
            ค้นหากิจกรรมของฉัน
          </label>
          <input
            id="my-events-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ค้นหาชื่อกิจกรรมหรือสถานที่..."
            className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      )}

      {/* Filter tabs: large touch targets, readable Thai, counts included. */}
      <div
        role="group"
        aria-label="กรองกิจกรรมของฉัน"
        className="mt-4 flex flex-wrap gap-2"
      >
        {FILTERS.map((f) => {
          const active = filter === f.key;
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(f.key)}
              className={`inline-flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold ${
                active
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
              }`}
            >
              {f.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-xs tabular-nums ${
                  active ? 'bg-white/25 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {counts[f.key]}
              </span>
            </button>
          );
        })}
      </div>

      {loadError && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 dark:border-rose-900/60 dark:bg-rose-950/30"
        >
          <p className="text-sm font-medium text-rose-700 dark:text-rose-300">{loadError}</p>
          <button
            type="button"
            onClick={() => setRetryNonce((n) => n + 1)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white px-3.5 text-sm font-semibold text-rose-700 ring-1 ring-rose-300 hover:bg-rose-100 dark:bg-slate-900 dark:text-rose-300"
          >
            <RefreshCw className="h-4 w-4" />
            ลองโหลดใหม่
          </button>
        </div>
      )}

      {cancelFeedback && (
        <p
          role="status"
          className={`mt-4 rounded-2xl border p-3.5 text-sm font-medium ${
            cancelFeedback.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300'
              : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300'
          }`}
        >
          {cancelFeedback.text}
        </p>
      )}

      {loading ? (
        <div aria-busy="true" className="mt-6 space-y-3">
          <p className="text-sm font-medium text-slate-500">กำลังโหลดกิจกรรมของฉัน...</p>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
            />
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="mt-6 space-y-4 rounded-3xl border border-dashed border-slate-300 bg-white p-6 text-center dark:border-slate-700 dark:bg-slate-900">
          <Ticket className="mx-auto h-12 w-12 text-slate-400" />
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">{emptyTitle}</h2>
          <p className="mx-auto max-w-sm text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {emptyHint}
          </p>
          <button
            type="button"
            onClick={onNavigateEventsList}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-base font-semibold text-white hover:bg-blue-700"
          >
            <Calendar className="h-5 w-5" />
            ดูกิจกรรมทั้งหมด
          </button>
        </div>
      ) : (
        <div className="mt-2">
          {groups.map((group) => (
            <section
              key={group.dayKey || 'unknown-day'}
              id={group.dayKey ? `my-events-day-${group.dayKey}` : undefined}
              aria-label={formatThaiScheduleDayHeader(group.dayMs)}
              className="scroll-mt-20"
            >
              {/* Sticky day header, like Google Calendar's schedule view. */}
              <div className="sticky top-12 z-20 -mx-4 bg-slate-50/95 px-4 py-2.5 backdrop-blur md:top-14 dark:bg-slate-950/95">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {formatThaiScheduleDayHeader(group.dayMs)}
                  </h2>
                  {group.dayKey && group.dayKey === todayKey && (
                    <span className="rounded-full bg-blue-600 px-2.5 py-1 text-xs font-bold text-white">
                      วันนี้
                    </span>
                  )}
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {group.items.length} รายการ
                  </span>
                </div>
              </div>

              <div className="flex gap-3 sm:gap-4">
                {/* Date rail: big day number like a calendar, with the timeline. */}
                <div className="flex w-14 shrink-0 flex-col items-center pt-1 sm:w-16" aria-hidden="true">
                  <div
                    className={`flex h-16 w-14 flex-col items-center justify-center rounded-2xl border sm:w-16 ${
                      group.dayKey && group.dayKey === todayKey
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    <span className="text-xs font-semibold leading-tight">
                      {formatThaiWeekdayShort(group.dayMs)}
                    </span>
                    <span className="text-2xl font-bold leading-none tabular-nums">
                      {formatThaiDayNumber(group.dayMs)}
                    </span>
                    <span className="text-xs font-medium leading-tight">
                      {formatThaiMonthShort(group.dayMs)}
                    </span>
                  </div>
                  <div className="mt-1 w-px flex-1 bg-slate-300 dark:bg-slate-700" />
                </div>

                <div className="min-w-0 flex-1 space-y-3 pb-7 pt-1">
                  {group.items.map((item) => (
                    <MyEventScheduleCard
                      key={item.eventId}
                      item={item}
                      nowMs={now}
                      onOpenPass={() => onNavigateEventPass(item.eventId)}
                      onOpenDetail={() => onNavigateEventDetail(item.eventId)}
                      onRequestCancel={() => {
                        setCancelError(null);
                        setCancelTarget(item);
                      }}
                    />
                  ))}
                </div>
              </div>
            </section>
          ))}
        </div>
      )}

      {cancelTarget?.event && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="ยืนยันการยกเลิกการลงทะเบียน"
            className="w-full space-y-4 rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:max-w-md sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-slate-300 sm:hidden dark:bg-slate-700" />
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              ยกเลิกการลงทะเบียน?
            </h2>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              ท่านต้องการยกเลิกการลงทะเบียนกิจกรรม{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {cancelTarget.event.title}
              </strong>{' '}
              ({formatMyEventTimeRange(cancelTarget.event)}) ใช่หรือไม่
              ที่นั่งของท่านจะถูกคืนให้ผู้อื่นทันที และบัตร QR ของท่านจะใช้ไม่ได้
            </p>
            {cancelError && (
              <p
                role="alert"
                className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300"
              >
                {cancelError}
              </p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={cancelBusy}
                onClick={() => setCancelTarget(null)}
                className="min-h-[48px] rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                ไม่ยกเลิก เก็บการลงทะเบียนไว้
              </button>
              <button
                type="button"
                disabled={cancelBusy}
                onClick={() => void handleConfirmCancel()}
                className="min-h-[48px] rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {cancelBusy ? 'กำลังยกเลิก...' : 'ยืนยันยกเลิกการลงทะเบียน'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const MyEventScheduleCard: React.FC<{
  item: MyEventItem;
  nowMs: number;
  onOpenPass: () => void;
  onOpenDetail: () => void;
  onRequestCancel: () => void;
}> = ({ item, nowMs, onOpenPass, onOpenDetail, onRequestCancel }) => {
  const { event, registration } = item;
  const statusLabel = getMyEventStatusLabel(item, nowMs);
  const isMuted = registration.status === 'cancelled' || item.bucket === 'past';
  const accentClass =
    event?.status === 'cancelled' || registration.status === 'cancelled'
      ? 'border-l-rose-500'
      : registration.status === 'checked_in'
        ? 'border-l-emerald-500'
        : item.isOngoing
          ? 'border-l-amber-500'
          : 'border-l-blue-500';

  return (
    <article
      className={`rounded-2xl border border-slate-200 border-l-4 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 ${accentClass} ${
        isMuted ? 'opacity-90' : ''
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {event ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1.5 text-sm font-bold text-blue-700 tabular-nums dark:bg-blue-950/50 dark:text-blue-300">
            <Clock className="h-4 w-4 shrink-0" />
            {formatMyEventTimeRange(event)}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-sm font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            <Clock className="h-4 w-4 shrink-0" />
            ไม่ทราบเวลา
          </span>
        )}
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-bold ${
            event?.status === 'cancelled' || registration.status === 'cancelled'
              ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
              : registration.status === 'checked_in'
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                : item.isOngoing
                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
          }`}
        >
          {registration.status === 'checked_in' ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : registration.status === 'cancelled' ? (
            <XCircle className="h-3.5 w-3.5" />
          ) : (
            <Ticket className="h-3.5 w-3.5" />
          )}
          {statusLabel}
        </span>
      </div>

      {event ? (
        <>
          <h3 className="mt-2.5 text-lg font-bold leading-snug text-slate-900 dark:text-slate-100">
            <button
              type="button"
              onClick={onOpenDetail}
              className="text-left hover:text-blue-700 hover:underline dark:hover:text-blue-300"
            >
              {event.title}
            </button>
          </h3>
          <p className="mt-1.5 flex items-start gap-1.5 text-sm text-slate-600 dark:text-slate-300">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
            <span>
              {event.venueName}
              {event.venueAddress ? ` · ${event.venueAddress}` : ''}
            </span>
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            ค่าเข้าร่วม: {formatMyEventFee(event)}
            {registration.checkedInAt
              ? ` · เช็กอินเมื่อ ${formatThaiShortDateTime(registration.checkedInAt)}`
              : registration.cancelledAt
                ? ` · ยกเลิกเมื่อ ${formatThaiShortDateTime(registration.cancelledAt)}`
                : ` · ลงทะเบียนเมื่อ ${formatThaiShortDateTime(registration.createdAt)}`}
          </p>

          {event.status === 'cancelled' && (
            <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
              <strong>กิจกรรมนี้ยกเลิกแล้ว:</strong>{' '}
              {event.cancelReason || 'ผู้จัดได้ยกเลิกกิจกรรมนี้'}
            </p>
          )}
          {event.changedNoticeAt && event.status === 'scheduled' && (
            <p className="mt-3 flex items-start gap-1.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>มีการเปลี่ยนแปลงกำหนดการหรือสถานที่ กรุณาตรวจสอบรายละเอียดล่าสุดก่อนเดินทาง</span>
            </p>
          )}

          {registration.status !== 'cancelled' && (
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={onOpenPass}
                className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                <QrCode className="h-5 w-5 shrink-0" />
                ดูบัตร QR ของฉัน
              </button>
              <button
                type="button"
                onClick={onOpenDetail}
                className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                รายละเอียดกิจกรรม
              </button>
            </div>
          )}
          {registration.status === 'registered' &&
            event.status === 'scheduled' &&
            canSelfCancelRegistration(event, registration, nowMs).allowed && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={onRequestCancel}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-rose-300 px-4 py-2.5 text-sm font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/40"
                >
                  <XCircle className="h-4 w-4 shrink-0" />
                  ยกเลิกการลงทะเบียน
                </button>
              </div>
            )}
          {registration.status === 'cancelled' && event.status === 'scheduled' && (
            <div className="mt-4">
              <button
                type="button"
                onClick={onOpenDetail}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                ดูรายละเอียดและลงทะเบียนใหม่
                <ArrowLeft className="h-4 w-4 rotate-180" />
              </button>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
            <a
              href={buildGoogleCalendarUrl(event)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
            >
              <Calendar className="h-3.5 w-3.5" />
              เพิ่มลง Google Calendar
            </a>
            {event.mapUrl && isSafeHttpUrl(event.mapUrl) && (
              <a
                href={event.mapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                เปิดแผนที่สถานที่จัดงาน
              </a>
            )}
          </div>

        </>
      ) : (
        <>
          <h3 className="mt-2.5 text-lg font-bold leading-snug text-slate-900 dark:text-slate-100">
            ไม่พบรายละเอียดกิจกรรม
          </h3>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            ระบบยังเปิดข้อมูลกิจกรรมนี้ให้บัญชีของท่านไม่ได้ในขณะนี้
            {registration.status === 'cancelled'
              ? ' รายการลงทะเบียนนี้ถูกยกเลิกแล้ว'
              : ' ท่านยังเปิดบัตร QR จากหน้ารายละเอียดกิจกรรมได้หากกิจกรรมยังเปิดอยู่'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            ลงทะเบียนเมื่อ {formatThaiShortDateTime(registration.createdAt)}
          </p>
          {registration.status !== 'cancelled' && (
            <button
              type="button"
              onClick={onOpenPass}
              className="mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <QrCode className="h-5 w-5 shrink-0" />
              ดูบัตร QR ของฉัน
            </button>
          )}
        </>
      )}
    </article>
  );
};
