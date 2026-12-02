import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CalendarPlus,
  Clock,
  ExternalLink,
  LogOut,
  MapPin,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  createCalendarEvent,
  deleteCalendarEvent,
  listCalendarEvents,
  listCalendars,
  parseCampaignDateRange,
  subtractOneDay,
  toLocalDateTimeInput,
  updateCalendarEvent,
  type CalendarEventInput,
  type CalendarEventItem,
  type CalendarListEntry,
} from '../lib/googleCalendar';
import {
  connectGoogleWorkspace,
  disconnectGoogleWorkspace,
  getWorkspaceAccessToken,
  getWorkspaceCurrentUser,
  initWorkspaceAuth,
} from '../lib/googleWorkspace';
import type { Campaign, ProjectTask } from '../types';
import { GoogleWorkspaceSignInButton } from './GoogleWorkspaceSignInButton';

interface CalendarWorkspaceProps {
  mode?: 'hub' | 'portal';
  campaigns?: Campaign[];
  tasks?: ProjectTask[];
}

function isSafeExternalUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function formatEventTimeLabel(event: CalendarEventItem): string {
  if (event.start?.date) {
    const startLabel = new Date(`${event.start.date}T00:00:00`).toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    return `${startLabel} · ตลอดทั้งวัน`;
  }
  if (event.start?.dateTime) {
    const start = new Date(event.start.dateTime);
    const end = event.end?.dateTime ? new Date(event.end.dateTime) : null;
    const datePart = start.toLocaleDateString('th-TH', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const startTime = start.toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const endTime = end
      ? end.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
      : '';
    return endTime ? `${datePart} · ${startTime} - ${endTime} น.` : `${datePart} · ${startTime} น.`;
  }
  return 'ไม่ระบุเวลา';
}

function getDefaultDraft(): CalendarEventInput {
  const { startDateTimeLocal, endDateTimeLocal } = parseCampaignDateRange();
  return {
    summary: '',
    description: '',
    location: '',
    allDay: false,
    startDateTimeLocal,
    endDateTimeLocal,
    startDate: startDateTimeLocal.slice(0, 10),
    endDate: startDateTimeLocal.slice(0, 10),
  };
}

export const CalendarWorkspace: React.FC<CalendarWorkspaceProps> = ({
  mode = 'hub',
  campaigns = [],
  tasks = [],
}) => {
  const [googleUser, setGoogleUser] = useState<User | null>(() => getWorkspaceCurrentUser());
  const [needsAuth, setNeedsAuth] = useState(() => !getWorkspaceAccessToken());
  const [connecting, setConnecting] = useState(false);

  const [calendars, setCalendars] = useState<CalendarListEntry[]>([]);
  const [selectedCalendarId, setSelectedCalendarId] = useState<string>('primary');
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchText, setSearchText] = useState('');

  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Create / Edit Form modal state
  const [formModalMode, setFormModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingEvent, setEditingEvent] = useState<CalendarEventItem | null>(null);
  const [draft, setDraft] = useState<CalendarEventInput>(() => getDefaultDraft());
  const [targetCalendarId, setTargetCalendarId] = useState<string>('primary');

  // Mandatory explicit confirmation modals for create, update, and delete
  const [pendingWriteConfirm, setPendingWriteConfirm] = useState<{
    action: 'create' | 'edit';
    calendarId: string;
    calendarLabel: string;
    eventId?: string;
    payload: CalendarEventInput;
  } | null>(null);
  const [pendingDeleteEvent, setPendingDeleteEvent] = useState<CalendarEventItem | null>(null);
  const [mutationBusy, setMutationBusy] = useState(false);

  const activeCalendar = useMemo(
    () => calendars.find((c) => c.id === selectedCalendarId) || calendars.find((c) => c.primary),
    [calendars, selectedCalendarId]
  );

  const canWriteSelectedCalendar =
    !activeCalendar?.accessRole ||
    activeCalendar.accessRole === 'owner' ||
    activeCalendar.accessRole === 'writer';

  const writableCalendars = useMemo(
    () =>
      calendars.filter(
        (c) => !c.accessRole || c.accessRole === 'owner' || c.accessRole === 'writer'
      ),
    [calendars]
  );

  const loadCalendarData = useCallback(
    async (calId?: string, query?: string) => {
      if (!getWorkspaceAccessToken()) {
        setNeedsAuth(true);
        return;
      }
      setLoading(true);
      setErrorMsg('');
      try {
        const list = await listCalendars();
        setCalendars(list);

        const resolvedCalId =
          calId && (calId === 'primary' || list.some((c) => c.id === calId))
            ? calId
            : list.find((c) => c.primary)?.id || list[0]?.id || 'primary';

        if (resolvedCalId !== selectedCalendarId) {
          setSelectedCalendarId(resolvedCalId);
        }

        const eventList = await listCalendarEvents({
          calendarId: resolvedCalId,
          q: query,
        });
        setEvents(eventList);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูล Google Calendar ได้';
        if (msg === 'SESSION_EXPIRED') {
          setNeedsAuth(true);
          setEvents([]);
        } else {
          setErrorMsg(msg);
        }
      } finally {
        setLoading(false);
      }
    },
    [selectedCalendarId]
  );

  useEffect(() => {
    const unsub = initWorkspaceAuth(
      (user) => {
        setGoogleUser(user);
        setNeedsAuth(false);
      },
      () => {
        if (!getWorkspaceAccessToken()) {
          setGoogleUser(null);
          setNeedsAuth(true);
        }
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!needsAuth && getWorkspaceAccessToken()) {
      void loadCalendarData(selectedCalendarId, searchText);
    }
  }, [needsAuth, selectedCalendarId]);

  const handleConnect = async () => {
    setConnecting(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const { user } = await connectGoogleWorkspace();
      setGoogleUser(user);
      setNeedsAuth(false);
      await loadCalendarData('primary', searchText);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อ Google Calendar ได้'
      );
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    await disconnectGoogleWorkspace();
    setGoogleUser(null);
    setCalendars([]);
    setEvents([]);
    setNeedsAuth(true);
    setStatusMsg('');
  };

  const openCreateModal = (prefill?: Partial<CalendarEventInput>) => {
    const base = getDefaultDraft();
    setDraft({ ...base, ...prefill });
    setTargetCalendarId(
      writableCalendars.some((c) => c.id === selectedCalendarId)
        ? selectedCalendarId
        : writableCalendars[0]?.id || 'primary'
    );
    setEditingEvent(null);
    setFormModalMode('create');
  };

  const openEditModal = (ev: CalendarEventItem) => {
    const isAllDay = Boolean(ev.start?.date && !ev.start?.dateTime);
    const startDate = ev.start?.date || toLocalDateTimeInput(ev.start?.dateTime).slice(0, 10);
    const rawEndDate = ev.end?.date ? subtractOneDay(ev.end.date) : startDate;
    const { startDateTimeLocal: fallbackStart, endDateTimeLocal: fallbackEnd } =
      parseCampaignDateRange();

    setDraft({
      summary: ev.summary || '',
      description: ev.description || '',
      location: ev.location || '',
      allDay: isAllDay,
      startDate: startDate || fallbackStart.slice(0, 10),
      endDate: rawEndDate && rawEndDate >= startDate ? rawEndDate : startDate,
      startDateTimeLocal: toLocalDateTimeInput(ev.start?.dateTime) || fallbackStart,
      endDateTimeLocal: toLocalDateTimeInput(ev.end?.dateTime) || fallbackEnd,
    });
    setTargetCalendarId(selectedCalendarId);
    setEditingEvent(ev);
    setFormModalMode('edit');
  };

  const handlePrefillFromCampaign = (camp: Campaign) => {
    const parsed = parseCampaignDateRange(camp.eventDate);
    openCreateModal({
      summary: camp.title,
      location: camp.location || '',
      description: `${camp.summary}${
        camp.pricingType === 'paid' ? `\nค่าดำเนินการ: ฿${camp.feeAmount}` : '\nกิจกรรมเปิดรับสมัครฟรี'
      }`,
      allDay: false,
      startDateTimeLocal: parsed.startDateTimeLocal,
      endDateTimeLocal: parsed.endDateTimeLocal,
    });
  };

  const handlePrefillFromTask = (task: ProjectTask) => {
    const dateStr = task.dueDate || new Date().toISOString().slice(0, 10);
    openCreateModal({
      summary: `[กำหนดส่งงาน] ${task.title}`,
      description: `${task.description || 'งานจากบอร์ดโครงการ Web 2'}\nผู้รับผิดชอบ: ${
        task.assigneeName || 'ทีมงาน'
      }`,
      allDay: true,
      startDate: dateStr,
      endDate: dateStr,
      startDateTimeLocal: `${dateStr}T09:00`,
      endDateTimeLocal: `${dateStr}T10:00`,
    });
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.summary.trim() || !formModalMode) return;
    const calEntry = calendars.find((c) => c.id === targetCalendarId);
    const calLabel = calEntry?.summary || (targetCalendarId === 'primary' ? 'ปฏิทินหลัก' : targetCalendarId);
    setPendingWriteConfirm({
      action: formModalMode,
      calendarId: targetCalendarId,
      calendarLabel: calLabel,
      eventId: editingEvent?.id,
      payload: { ...draft },
    });
  };

  const handleConfirmWrite = async () => {
    if (!pendingWriteConfirm) return;
    setMutationBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      if (pendingWriteConfirm.action === 'create') {
        const created = await createCalendarEvent(
          pendingWriteConfirm.calendarId,
          pendingWriteConfirm.payload
        );
        setStatusMsg(`เพิ่มนัดหมาย "${created.summary || pendingWriteConfirm.payload.summary}" ลง Google Calendar เรียบร้อยแล้ว`);
      } else if (pendingWriteConfirm.eventId) {
        const updated = await updateCalendarEvent(
          pendingWriteConfirm.calendarId,
          pendingWriteConfirm.eventId,
          pendingWriteConfirm.payload
        );
        setStatusMsg(`อัปเดตนัดหมาย "${updated.summary || pendingWriteConfirm.payload.summary}" เรียบร้อยแล้ว`);
      }
      setPendingWriteConfirm(null);
      setFormModalMode(null);
      setEditingEvent(null);
      await loadCalendarData(pendingWriteConfirm.calendarId, searchText);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'บันทึกนัดหมายใน Google Calendar ไม่สำเร็จ');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteEvent) return;
    setMutationBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await deleteCalendarEvent(selectedCalendarId, pendingDeleteEvent.id);
      setStatusMsg(
        `ลบนัดหมาย "${pendingDeleteEvent.summary || 'ไม่มีชื่อ'}" ออกจาก Google Calendar แล้ว`
      );
      setPendingDeleteEvent(null);
      await loadCalendarData(selectedCalendarId, searchText);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ลบนัดหมายไม่สำเร็จ');
    } finally {
      setMutationBusy(false);
    }
  };

  const tasksWithDueDate = useMemo(
    () => tasks.filter((t) => Boolean(t.dueDate)),
    [tasks]
  );

  if (needsAuth) {
    return (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 text-center space-y-5">
        <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 flex items-center justify-center mx-auto">
          <CalendarIcon className="w-6 h-6" />
        </div>
        <div className="max-w-lg mx-auto space-y-2">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            {mode === 'portal'
              ? 'เชื่อมต่อ Google Calendar ของคุณ (Web 1)'
              : 'เชื่อมต่อ Google Calendar ทีมงาน (Web 2)'}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {mode === 'portal'
              ? 'ดูตารางนัดหมายและเพิ่มกิจกรรมรณรงค์จาก CivicHub ลงใน Google Calendar ส่วนตัวของคุณได้โดยตรง'
              : 'ดูตารางกิจกรรมทีม ซิงก์วันจัดแคมเปญและกำหนดส่งงานจากบอร์ด Asana ลง Google Calendar พร้อมจัดการนัดหมายได้ในที่เดียว'}
          </p>
        </div>

        {errorMsg && (
          <p className="max-w-md mx-auto text-xs text-red-600 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-3">
            {errorMsg}
          </p>
        )}

        <div className="flex justify-center">
          <GoogleWorkspaceSignInButton
            busy={connecting}
            onClick={() => void handleConnect()}
          />
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarIcon className="w-5 h-5 text-blue-600 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {mode === 'portal'
                  ? 'ปฏิทิน Google Calendar ของฉัน'
                  : 'ปฏิทินกิจกรรมและนัดหมายทีม (Google Calendar)'}
              </h2>
              {googleUser && (
                <p className="text-xs text-slate-500">
                  เชื่อมต่อแล้ว: {googleUser.displayName || googleUser.email}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadCalendarData(selectedCalendarId, searchText)}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              รีเฟรช
            </button>
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              สร้างนัดหมายใหม่
            </button>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              ออก
            </button>
          </div>
        </div>

        {/* Calendar Selector & Search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-medium text-slate-500">เลือกปฏิทิน:</label>
            <select
              value={selectedCalendarId}
              onChange={(e) => setSelectedCalendarId(e.target.value)}
              aria-label="เลือกปฏิทิน Google Calendar"
              className="px-3 py-1.5 text-xs font-medium rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 max-w-xs"
            >
              {calendars.length === 0 && <option value="primary">ปฏิทินหลัก (Primary)</option>}
              {calendars.map((cal) => (
                <option key={cal.id} value={cal.id}>
                  {cal.summary}
                  {cal.primary ? ' (หลัก)' : ''}
                  {cal.accessRole === 'reader' || cal.accessRole === 'freeBusyReader'
                    ? ' [อ่านอย่างเดียว]'
                    : ''}
                </option>
              ))}
            </select>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadCalendarData(selectedCalendarId, searchText);
            }}
            className="flex items-center gap-2"
          >
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="ค้นหานัดหมาย..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 w-52"
              />
            </div>
            <button
              type="submit"
              className="min-h-[34px] px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
            >
              ค้นหา
            </button>
          </form>
        </div>

        {/* Quick Sync Bar for CivicHub Campaigns / Web 2 Tasks */}
        {(campaigns.length > 0 || (mode === 'hub' && tasksWithDueDate.length > 0)) && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <p className="text-xs font-medium text-slate-500">
              {mode === 'portal'
                ? 'ดึงกิจกรรมที่เปิดรับสมัครบน Web 1 มาเพิ่มลงปฏิทินด่วน:'
                : 'ซิงก์แคมเปญหรือกำหนดส่งงานใน Web 2 ลง Google Calendar:'}
            </p>
            <div className="flex flex-wrap gap-2">
              {campaigns.slice(0, 4).map((camp) => (
                <button
                  key={camp.id}
                  type="button"
                  onClick={() => handlePrefillFromCampaign(camp)}
                  className="px-3 py-1.5 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-blue-950/30 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-900/40 inline-flex items-center gap-1.5"
                >
                  <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate max-w-[220px]">{camp.title}</span>
                </button>
              ))}
              {mode === 'hub' &&
                tasksWithDueDate.slice(0, 3).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handlePrefillFromTask(t)}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 inline-flex items-center gap-1.5"
                  >
                    <Clock className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                    <span className="truncate max-w-[200px]">
                      งาน: {t.title} ({t.dueDate})
                    </span>
                  </button>
                ))}
            </div>
          </div>
        )}
      </div>

      {statusMsg && (
        <p className="text-xs text-teal-700 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 rounded-xl p-3">
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <p className="text-xs text-red-600 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-3">
          {errorMsg}
        </p>
      )}

      {/* Upcoming Events List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
        {events.map((ev) => (
          <div
            key={ev.id}
            className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
          >
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-blue-600 dark:text-blue-400 font-medium">
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span className="font-mono-tabular">{formatEventTimeLabel(ev)}</span>
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {ev.summary || '(ไม่มีหัวข้อนัดหมาย)'}
              </h3>
              {ev.location && (
                <p className="text-xs text-slate-500 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  <span>{ev.location}</span>
                </p>
              )}
              {ev.description && (
                <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 max-w-2xl whitespace-pre-line">
                  {ev.description}
                </p>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isSafeExternalUrl(ev.htmlLink) && (
                <a
                  href={ev.htmlLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  เปิดใน Calendar
                </a>
              )}
              {canWriteSelectedCalendar && (
                <>
                  <button
                    type="button"
                    onClick={() => openEditModal(ev)}
                    aria-label="แก้ไขนัดหมาย"
                    className="p-2 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDeleteEvent(ev)}
                    aria-label="ลบนัดหมาย"
                    className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>
        ))}

        {!loading && events.length === 0 && (
          <div className="px-4 py-12 text-center text-xs text-slate-500 space-y-2">
            <p>ไม่พบนัดหมายในช่วงเวลานี้</p>
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="text-blue-600 font-medium hover:underline"
            >
              + สร้างนัดหมายแรกของคุณ
            </button>
          </div>
        )}
      </div>

      {/* Create / Edit Event Form Modal */}
      {formModalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {formModalMode === 'create'
                  ? 'สร้างนัดหมายใหม่ใน Google Calendar'
                  : 'แก้ไขนัดหมายใน Google Calendar'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setFormModalMode(null);
                  setEditingEvent(null);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleFormSubmit} className="space-y-3.5">
              {formModalMode === 'create' && writableCalendars.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    บันทึกไปยังปฏิทิน
                  </label>
                  <select
                    value={targetCalendarId}
                    onChange={(e) => setTargetCalendarId(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {writableCalendars.map((c) => (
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
                  ชื่อกิจกรรม / นัดหมาย
                </label>
                <input
                  type="text"
                  required
                  value={draft.summary}
                  onChange={(e) => setDraft((d) => ({ ...d, summary: e.target.value }))}
                  placeholder="เช่น ประชุมทีมอาสาสมัคร หรือ เวิร์กชอปชุมชน"
                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draft.allDay)}
                  onChange={(e) => setDraft((d) => ({ ...d, allDay: e.target.checked }))}
                  className="rounded border-slate-300"
                />
                กิจกรรมตลอดทั้งวัน (All-day)
              </label>

              {draft.allDay ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      วันที่เริ่มต้น
                    </label>
                    <input
                      type="date"
                      required
                      value={draft.startDate || ''}
                      onChange={(e) => setDraft((d) => ({ ...d, startDate: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      ถึงวันที่
                    </label>
                    <input
                      type="date"
                      required
                      value={draft.endDate || draft.startDate || ''}
                      onChange={(e) => setDraft((d) => ({ ...d, endDate: e.target.value }))}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      เวลาเริ่มต้น (เวลาไทย)
                    </label>
                    <input
                      type="datetime-local"
                      required
                      value={draft.startDateTimeLocal || ''}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, startDateTimeLocal: e.target.value }))
                      }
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
                      value={draft.endDateTimeLocal || ''}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, endDateTimeLocal: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  สถานที่ / ลิงก์ห้องประชุม
                </label>
                <input
                  type="text"
                  value={draft.location || ''}
                  onChange={(e) => setDraft((d) => ({ ...d, location: e.target.value }))}
                  placeholder="เช่น สวนชุมชนคลองสาน หรือ Google Meet"
                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  รายละเอียดเพิ่มเติม
                </label>
                <textarea
                  rows={3}
                  value={draft.description || ''}
                  onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setFormModalMode(null);
                    setEditingEvent(null);
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
                >
                  ตรวจสอบและยืนยัน
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mandatory Explicit Confirmation Modal: Create / Update Event */}
      {pendingWriteConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {pendingWriteConfirm.action === 'create'
                ? 'ยืนยันเพิ่มนัดหมายลง Google Calendar'
                : 'ยืนยันการแก้ไขนัดหมายใน Google Calendar'}
            </h3>
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs space-y-1.5">
              <p>
                <span className="text-slate-500">ปฏิทิน:</span>{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {pendingWriteConfirm.calendarLabel}
                </span>
              </p>
              <p>
                <span className="text-slate-500">หัวข้อ:</span>{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {pendingWriteConfirm.payload.summary}
                </span>
              </p>
              <p>
                <span className="text-slate-500">วันเวลา:</span>{' '}
                <span className="font-mono-tabular">
                  {pendingWriteConfirm.payload.allDay
                    ? `${pendingWriteConfirm.payload.startDate} ถึง ${pendingWriteConfirm.payload.endDate} (ทั้งวัน)`
                    : `${pendingWriteConfirm.payload.startDateTimeLocal?.replace('T', ' ')} → ${pendingWriteConfirm.payload.endDateTimeLocal?.replace('T', ' ')}`}
                </span>
              </p>
              {pendingWriteConfirm.payload.location && (
                <p>
                  <span className="text-slate-500">สถานที่:</span>{' '}
                  {pendingWriteConfirm.payload.location}
                </p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingWriteConfirm(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                ย้อนกลับไปแก้ไข
              </button>
              <button
                type="button"
                disabled={mutationBusy}
                onClick={() => void handleConfirmWrite()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-60"
              >
                {mutationBusy
                  ? 'กำลังบันทึก...'
                  : pendingWriteConfirm.action === 'create'
                  ? 'ยืนยันเพิ่มลงปฏิทิน'
                  : 'ยืนยันบันทึกการแก้ไข'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Explicit Confirmation Modal: Delete Event */}
      {pendingDeleteEvent && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  ยืนยันการลบนัดหมายจาก Google Calendar
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  คุณแน่ใจหรือไม่ว่าต้องการลบนัดหมาย{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    "{pendingDeleteEvent.summary || '(ไม่มีชื่อ)'}"
                  </span>{' '}
                  ({formatEventTimeLabel(pendingDeleteEvent)}) ออกจาก Google Calendar?
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingDeleteEvent(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={mutationBusy}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-60"
              >
                {mutationBusy ? 'กำลังลบ...' : 'ยืนยันลบนัดหมาย'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
