import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CalendarPlus,
  Clock,
  Download,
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
  formatCampaignDateDisplay,
  formatDateDDMMYYYY,
  formatDateTimeDDMMYYYY,
  formatTimeHHMM,
} from '../lib/dateFormat';
import {
  buildCampaignCalendarInput,
  buildGoogleCalendarTemplateUrl,
  createCalendarEvent,
  deleteCalendarEvent,
  downloadCalendarIcs,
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
  formatGoogleWorkspaceAuthError,
  getWorkspaceAccessToken,
  getWorkspaceCurrentUser,
  initWorkspaceAuth,
} from '../lib/googleWorkspace';
import {
  formatTaskAssigneesLabel,
  formatTaskCapacityLabel,
  formatTaskDateRangeLabel,
  formatTaskPricingLabel,
  getSafeMeetingUrl,
} from '../lib/projectEvents';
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
    const startLabel = formatDateDDMMYYYY(event.start.date);
    return `${startLabel} · ตลอดทั้งวัน`;
  }
  if (event.start?.dateTime) {
    const datePart = formatDateDDMMYYYY(event.start.dateTime);
    const startTime = formatTimeHHMM(event.start.dateTime);
    const endTime = event.end?.dateTime ? formatTimeHHMM(event.end.dateTime) : '';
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
      const { user } = await connectGoogleWorkspace({
        portalCalendarOnly: mode === 'portal',
      });
      setGoogleUser(user);
      setNeedsAuth(false);
      await loadCalendarData('primary', searchText);
    } catch (err) {
      setErrorMsg(formatGoogleWorkspaceAuthError(err, 'Google Calendar'));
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
    const startStr =
      task.startDate || task.endDate || task.dueDate || new Date().toISOString().slice(0, 10);
    const endStr =
      task.endDate && task.endDate >= startStr ? task.endDate : startStr;
    const safeLink = getSafeMeetingUrl(task.meetingLink);
    openCreateModal({
      summary: `[กิจกรรม/อีเว้นท์] ${task.title}`,
      location: task.location || '',
      description: `${
        task.description || 'กิจกรรม/อีเว้นท์จากโครงการในเว็บบริหารกลุ่ม (Org)'
      }\n${formatTaskAssigneesLabel(task)}\n${formatTaskCapacityLabel(task)}\n${formatTaskPricingLabel(task)}${
        safeLink ? `\nลิงก์ประชุม: ${safeLink}` : ''
      }`,
      allDay: true,
      startDate: startStr,
      endDate: endStr,
      startDateTimeLocal: `${startStr}T09:00`,
      endDateTimeLocal: `${endStr}T17:00`,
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
    if (mode !== 'hub' || !pendingDeleteEvent) return;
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
    () => tasks.filter((t) => Boolean(t.startDate || t.endDate || t.dueDate)),
    [tasks]
  );

  if (needsAuth) {
    if (mode === 'portal') {
      return (
        <section className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 flex items-center justify-center shrink-0">
                  <CalendarIcon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
                    ปฏิทินกิจกรรมเว็บข่าว
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    เพิ่มกิจกรรมลง Google Calendar หรือดาวน์โหลดไฟล์ .ics ได้ทันทีสำหรับทุกบัญชี (ไม่ต้องยืนยันสิทธิ์ OAuth)
                  </p>
                </div>
              </div>
              <a
                href="https://calendar.google.com/calendar/render?action=TEMPLATE"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                เปิด Google Calendar
              </a>
            </div>

            {campaigns.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                ยังไม่มีกิจกรรมที่มีกำหนดการในขณะนี้
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                {campaigns.map((camp) => {
                  const calInput = buildCampaignCalendarInput(camp);
                  const templateUrl = buildGoogleCalendarTemplateUrl(calInput);
                  return (
                    <div
                      key={camp.id}
                      className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-blue-600 dark:text-blue-400 font-medium">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>{formatCampaignDateDisplay(camp, 'รอแจ้งกำหนดการ')}</span>
                        </div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {camp.title}
                        </h3>
                        {camp.location && (
                          <p className="text-xs text-slate-500 flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 shrink-0" />
                            <span>{camp.location}</span>
                          </p>
                        )}
                        {camp.summary && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 max-w-2xl">
                            {camp.summary}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <a
                          href={templateUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                          เพิ่มลง Google Calendar
                        </a>
                        <button
                          type="button"
                          onClick={() => downloadCalendarIcs(calInput, `${camp.id || 'event'}.ics`)}
                          className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" />
                          ไฟล์ .ics
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <details
              open={Boolean(errorMsg)}
              className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300"
            >
              <summary className="cursor-pointer select-none font-medium text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
                สำหรับทีมงาน / Test users: เชื่อมต่อบัญชี Google Calendar API เพื่อดูนัดหมายส่วนตัวในหน้านี้
              </summary>
              <div className="mt-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-center space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  หมายเหตุ: บัญชีทั่วไปที่ยังไม่อยู่ใน Test users ของโปรเจกต์ Google Cloud ให้ใช้ปุ่ม &quot;เพิ่มลง Google Calendar&quot; ด้านบนได้ทันที (ไม่ติดข้อผิดพลาด 403 access_denied)
                </p>
                {errorMsg && (
                  <p className="max-w-lg mx-auto text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-3 text-left leading-relaxed">
                    {errorMsg}
                  </p>
                )}
                <div className="flex justify-center">
                  <GoogleWorkspaceSignInButton
                    busy={connecting}
                    onClick={() => void handleConnect()}
                  />
                </div>
              </div>
            </details>
          </div>
        </section>
      );
    }

    return (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 text-center space-y-5">
        <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 flex items-center justify-center mx-auto">
          <CalendarIcon className="w-6 h-6" />
        </div>
        <div className="max-w-lg mx-auto space-y-2">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            เชื่อมต่อ Google Calendar ทีมงาน (เว็บบริหารกลุ่ม (Org))
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            ดูตารางกิจกรรมทีม ซิงก์วันจัดแคมเปญและกำหนดการกิจกรรม/อีเว้นท์ในโครงการ ลง Google Calendar พร้อมจัดการนัดหมายได้ในที่เดียว
          </p>
        </div>

        {errorMsg && (
          <p className="max-w-lg mx-auto text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-3 text-left leading-relaxed">
            {errorMsg}
          </p>
        )}

        <div className="flex justify-center">
          <GoogleWorkspaceSignInButton
            busy={connecting}
            onClick={() => void handleConnect()}
          />
        </div>

        <div className="max-w-xl mx-auto pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            หรือเพิ่มลง Google Calendar ผ่านเว็บโดยตรง (ใช้งานได้ทันทีแม้ยังไม่ผ่านสิทธิ์ OAuth):
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {campaigns.slice(0, 4).map((camp) => {
              const templateUrl = buildGoogleCalendarTemplateUrl(buildCampaignCalendarInput(camp));
              return (
                <a
                  key={camp.id}
                  href={templateUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-blue-950/30 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-900/40 inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate max-w-[220px]">{camp.title}</span>
                </a>
              );
            })}
            {tasksWithDueDate.slice(0, 3).map((t) => {
              const startStr =
                t.startDate || t.endDate || t.dueDate || new Date().toISOString().slice(0, 10);
              const endStr = t.endDate && t.endDate >= startStr ? t.endDate : startStr;
              const safeLink = getSafeMeetingUrl(t.meetingLink);
              const templateUrl = buildGoogleCalendarTemplateUrl({
                summary: `[กิจกรรม/อีเว้นท์] ${t.title}`,
                location: t.location || '',
                description: `${
                  t.description || 'กิจกรรม/อีเว้นท์จากโครงการในเว็บบริหารกลุ่ม (Org)'
                }\n${formatTaskAssigneesLabel(t)}\n${formatTaskCapacityLabel(t)}\n${formatTaskPricingLabel(t)}${
                  safeLink ? `\nลิงก์ประชุม: ${safeLink}` : ''
                }`,
                allDay: true,
                startDate: startStr,
                endDate: endStr,
              });
              return (
                <a
                  key={t.id}
                  href={templateUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                  <span className="truncate max-w-[220px]">
                    {t.title} ({formatTaskDateRangeLabel(t)})
                  </span>
                </a>
              );
            })}
            <a
              href="https://calendar.google.com/calendar/render?action=TEMPLATE"
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              เปิดสร้างนัดหมายบนเว็บ Google Calendar
            </a>
          </div>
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
                  {mode === 'portal'
                    ? ' · สิทธิ์เว็บข่าว (Portal): Read / Edit / Write เท่านั้น'
                    : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadCalendarData(selectedCalendarId, searchText)}
              className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap active:scale-[0.98] transition-transform duration-150"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              รีเฟรช
            </button>
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="min-h-[44px] sm:min-h-[40px] px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5 whitespace-nowrap active:scale-[0.98] transition-transform duration-150"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              สร้างนัดหมายใหม่
            </button>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap active:scale-[0.98] transition-transform duration-150"
            >
              <LogOut className="w-3.5 h-3.5" />
              ออก
            </button>
          </div>
        </div>

        {/* Calendar Selector & Search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2 min-w-0 w-full sm:w-auto">
            <label className="text-xs font-medium text-slate-500 shrink-0">เลือกปฏิทิน:</label>
            <select
              value={selectedCalendarId}
              onChange={(e) => setSelectedCalendarId(e.target.value)}
              aria-label="เลือกปฏิทิน Google Calendar"
              className="w-full sm:w-auto max-w-full sm:max-w-xs min-w-0 px-3 py-1.5 text-xs font-medium rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
            className="flex items-center gap-2 w-full sm:w-auto min-w-0"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="ค้นหานัดหมาย..."
                className="min-h-[44px] sm:min-h-[40px] pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 w-full sm:w-52 min-w-0"
              />
            </div>
            <button
              type="submit"
              className="min-h-[44px] sm:min-h-[40px] px-3.5 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap shrink-0"
            >
              ค้นหา
            </button>
          </form>
        </div>

        {/* Quick Sync Bar for Change makers Campaigns / Org Tasks */}
        {(campaigns.length > 0 || (mode === 'hub' && tasksWithDueDate.length > 0)) && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <p className="text-xs font-medium text-slate-500">
              {mode === 'portal'
                ? 'ดึงกิจกรรมที่เปิดรับสมัครบนเว็บข่าว (Portal) มาเพิ่มลงปฏิทินด่วน:'
                : 'ซิงก์แคมเปญหรือกิจกรรม/อีเว้นท์ในเว็บบริหารกลุ่ม (Org) ลง Google Calendar:'}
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
                    <span className="truncate max-w-[220px]">
                      กิจกรรม/อีเว้นท์: {t.title} ({formatTaskDateRangeLabel(t)})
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

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {isSafeExternalUrl(ev.htmlLink) && (
                <a
                  href={ev.htmlLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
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
                    className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Pencil className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                  </button>
                  {mode === 'hub' && (
                    <button
                      type="button"
                      onClick={() => setPendingDeleteEvent(ev)}
                      aria-label="ลบนัดหมาย"
                      className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    </button>
                  )}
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
              className="min-h-[44px] px-3 text-blue-600 font-medium hover:underline inline-flex items-center"
            >
              + สร้างนัดหมายแรกของคุณ
            </button>
          </div>
        )}
      </div>

      {/* Create / Edit Event Form Modal */}
      {formModalMode && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 min-w-0">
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
                aria-label="ปิดหน้าต่างนัดหมาย"
                className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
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
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
                  className="w-full min-h-[44px] px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer min-h-[36px]">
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
                      className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
                      className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
                      className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
                      className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
                  className="w-full min-h-[44px] px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
                  className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 active:scale-[0.98] transition-all duration-150"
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
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {pendingWriteConfirm.action === 'create'
                ? 'ยืนยันเพิ่มนัดหมายลง Google Calendar'
                : 'ยืนยันการแก้ไขนัดหมายใน Google Calendar'}
            </h3>
            <dl className="border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              <div className="py-2 flex items-start justify-between gap-3">
                <dt className="text-slate-500 shrink-0">ปฏิทิน</dt>
                <dd className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                  {pendingWriteConfirm.calendarLabel}
                </dd>
              </div>
              <div className="py-2 flex items-start justify-between gap-3">
                <dt className="text-slate-500 shrink-0">หัวข้อ</dt>
                <dd className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                  {pendingWriteConfirm.payload.summary}
                </dd>
              </div>
              <div className="py-2 flex items-start justify-between gap-3">
                <dt className="text-slate-500 shrink-0">วันเวลา</dt>
                <dd className="font-mono-tabular text-slate-800 dark:text-slate-200 text-right">
                  {pendingWriteConfirm.payload.allDay
                    ? `${formatDateDDMMYYYY(pendingWriteConfirm.payload.startDate)} ถึง ${formatDateDDMMYYYY(pendingWriteConfirm.payload.endDate)} (ทั้งวัน)`
                    : `${formatDateTimeDDMMYYYY(pendingWriteConfirm.payload.startDateTimeLocal)} → ${formatDateTimeDDMMYYYY(pendingWriteConfirm.payload.endDateTimeLocal)}`}
                </dd>
              </div>
              {pendingWriteConfirm.payload.location && (
                <div className="py-2 flex items-start justify-between gap-3">
                  <dt className="text-slate-500 shrink-0">สถานที่</dt>
                  <dd className="text-slate-800 dark:text-slate-200 text-right">
                    {pendingWriteConfirm.payload.location}
                  </dd>
                </div>
              )}
            </dl>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingWriteConfirm(null)}
                className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                ย้อนกลับไปแก้ไข
              </button>
              <button
                type="button"
                disabled={mutationBusy}
                onClick={() => void handleConfirmWrite()}
                className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 active:scale-[0.98] disabled:opacity-60 transition-all duration-150"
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

      {/* Mandatory Explicit Confirmation Modal: Delete Event (เว็บบริหารกลุ่ม (Org) เท่านั้น) */}
      {mode === 'hub' && pendingDeleteEvent && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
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
                className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={mutationBusy}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-medium hover:bg-red-700 active:scale-[0.98] disabled:opacity-60 transition-all duration-150"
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
