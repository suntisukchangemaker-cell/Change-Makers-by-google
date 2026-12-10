import React, { useCallback, useEffect, useState } from 'react';
import { deleteField } from 'firebase/firestore';
import { CalendarDays, FolderSync, HardDrive, Lock, Plus, Trash2 } from 'lucide-react';
import { db } from '../lib/firebase';
import {
  CALENDAR_SCOPES,
  DRIVE_SCOPES,
  createGoogleCalendarEvent,
  dataUrlToBlob,
  deleteGoogleCalendarEvent,
  findOrCreateDriveFolder,
  friendlyGoogleError,
  listGoogleCalendars,
  markCalendarPromptDismissedLocally,
  readUserPrivate,
  requestGoogleAccessToken,
  updateUserPrivate,
  uploadFileToDriveFolder,
  type GoogleCalendarSummary,
} from '../lib/googleClient';
import type { CivicEvent, UserPrivate } from '../types';

const sectionCard =
  'rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/60';
const sectionTitle = 'flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100';
const primaryBtnCls =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60';
const secondaryBtnCls =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';
const dangerBtnCls =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-red-300 px-4 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-60 dark:border-red-900 dark:hover:bg-red-950/40';
const inputCls =
  'min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:border-slate-700 dark:bg-slate-800';

function StatusBox({ kind, text }: { kind: 'success' | 'error'; text: string }) {
  return (
    <p
      role="status"
      className={
        kind === 'success'
          ? 'mt-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
          : 'mt-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-600 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
      }
    >
      {text}
    </p>
  );
}

async function tokenWithConsentFallback(scopes: readonly string[]): Promise<string> {
  try {
    return await requestGoogleAccessToken(scopes, { prompt: '' });
  } catch {
    return requestGoogleAccessToken(scopes, { prompt: 'consent', forceFresh: true });
  }
}

// ---------------------------------------------------------------------------
// Google Calendar settings (Members Portal and above: any signed-in user)
// ---------------------------------------------------------------------------

export const GoogleCalendarSection: React.FC<{ uid: string }> = ({ uid }) => {
  const [priv, setPriv] = useState<UserPrivate | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [calendars, setCalendars] = useState<GoogleCalendarSummary[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [autoSync, setAutoSync] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [msgKind, setMsgKind] = useState<'success' | 'error'>('success');

  useEffect(() => {
    let active = true;
    readUserPrivate(uid)
      .then((data) => {
        if (!active) return;
        setPriv(data);
        setSelectedId(data?.googleCalendarId || '');
        setAutoSync(data?.googleCalendarAutoSync === true);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [uid]);

  const connected = Boolean(priv?.googleCalendarId);

  const loadCalendarList = useCallback(async () => {
    const token = await tokenWithConsentFallback(CALENDAR_SCOPES);
    const list = await listGoogleCalendars(token);
    setCalendars(list);
    return list;
  }, []);

  const handleConnect = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const list = await loadCalendarList();
      const primary = list.find((c) => c.primary) || list[0];
      if (!primary) {
        setMsgKind('error');
        setMsg('ไม่พบปฏิทินในบัญชี Google ของท่าน กรุณาตรวจสอบบัญชี Google อีกครั้ง');
        return;
      }
      setSelectedId(primary.id);
      await updateUserPrivate(uid, {
        googleCalendarId: primary.id,
        googleCalendarSummary: primary.summary,
        googleCalendarAutoSync: false,
      });
      setPriv((p) => ({ ...(p || { uid, updatedAt: new Date().toISOString() }), googleCalendarId: primary.id, googleCalendarSummary: primary.summary, googleCalendarAutoSync: false }));
      setMsgKind('success');
      setMsg(`เชื่อมต่อ Google Calendar เรียบร้อยแล้ว ปฏิทินเริ่มต้นคือ “${primary.summary}” ท่านเปลี่ยนปฏิทินและเปิดการเพิ่มอัตโนมัติได้ด้านล่าง`);
    } catch (err) {
      setMsgKind('error');
      setMsg(friendlyGoogleError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    if (!selectedId) {
      setMsgKind('error');
      setMsg('กรุณาเลือกปฏิทินก่อนบันทึก');
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const chosen = calendars.find((c) => c.id === selectedId);
      await updateUserPrivate(uid, {
        googleCalendarId: selectedId,
        googleCalendarSummary: chosen?.summary || priv?.googleCalendarSummary || selectedId,
        googleCalendarAutoSync: autoSync,
      });
      setPriv((p) => ({ ...(p || { uid, updatedAt: new Date().toISOString() }), googleCalendarId: selectedId, googleCalendarSummary: chosen?.summary || selectedId, googleCalendarAutoSync: autoSync }));
      setMsgKind('success');
      setMsg(autoSync ? 'บันทึกแล้ว ระบบจะเพิ่มกิจกรรมลงปฏิทินนี้อัตโนมัติเมื่อท่านลงทะเบียน และลบออกเมื่อท่านยกเลิก' : 'บันทึกแล้ว ปิดการเพิ่มลงปฏิทินอัตโนมัติไว้ ท่านเพิ่มรายการเองได้จากหน้าบัตรกิจกรรม');
    } catch (err) {
      setMsgKind('error');
      setMsg(friendlyGoogleError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshList = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await loadCalendarList();
      setMsgKind('success');
      setMsg('โหลดรายชื่อปฏิทินเรียบร้อยแล้ว');
    } catch (err) {
      setMsgKind('error');
      setMsg(friendlyGoogleError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await updateUserPrivate(uid, {
        googleCalendarAutoSync: false,
        googleCalendarId: deleteField() as unknown as string,
        googleCalendarSummary: deleteField() as unknown as string,
      });
      setPriv((p) => {
        if (!p) return p;
        const next = { ...p, googleCalendarAutoSync: false };
        delete next.googleCalendarId;
        delete next.googleCalendarSummary;
        return next;
      });
      setAutoSync(false);
      setMsgKind('success');
      setMsg('ตัดการเชื่อมต่อ Google Calendar แล้ว รายการที่เพิ่มไว้ก่อนหน้าจะยังอยู่ใน Google Calendar ของท่าน ท่านลบเองได้ที่นั่น');
    } catch (err) {
      setMsgKind('error');
      setMsg(friendlyGoogleError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={sectionCard} aria-label="Google Calendar ของฉัน">
      <h3 className={sectionTitle}>
        <CalendarDays className="h-4 w-4 text-blue-600" /> Google Calendar ของฉัน
      </h3>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">
        สำหรับสมาชิกเว็บ (Members Portal) ขึ้นไป เชื่อมต่อครั้งเดียวเพื่อเลือกปฏิทินปลายทาง เปิด “เพิ่มอัตโนมัติ” แล้วระบบจะเพิ่มกิจกรรมเมื่อท่านลงทะเบียนและลบออกเมื่อท่านยกเลิก
      </p>
      {!loaded ? (
        <p className="mt-2 text-sm text-slate-500">กำลังโหลดการตั้งค่าปฏิทิน...</p>
      ) : connected ? (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-slate-700 dark:text-slate-200">
            ปฏิทินปัจจุบัน: <span className="font-medium">{priv?.googleCalendarSummary || priv?.googleCalendarId}</span>
            {' '}· เพิ่มอัตโนมัติ: <span className="font-medium">{priv?.googleCalendarAutoSync === true ? 'เปิด' : 'ปิด'}</span>
          </p>
          {calendars.length > 0 ? (
            <div>
              <label htmlFor="google-calendar-select" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                เลือกปฏิทินปลายทาง
              </label>
              <select id="google-calendar-select" value={selectedId} onChange={(e) => setSelectedId(e.target.value)} className={inputCls}>
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.summary}{c.primary ? ' (ปฏิทินหลักของฉัน)' : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <button type="button" disabled={busy} onClick={() => void handleRefreshList()} className={secondaryBtnCls}>
              {busy ? 'กำลังโหลด...' : 'โหลดรายชื่อปฏิทินของฉัน'}
            </button>
          )}
          <label className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
            <input type="checkbox" checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} className="h-5 w-5 shrink-0" />
            เพิ่มลงปฏิทินอัตโนมัติเมื่อลงทะเบียน และลบเมื่อยกเลิก
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void handleSave()} className={primaryBtnCls}>
              {busy ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่าปฏิทิน'}
            </button>
            <button type="button" disabled={busy} onClick={() => void handleDisconnect()} className={dangerBtnCls}>
              ตัดการเชื่อมต่อปฏิทิน
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <p className="text-sm text-slate-700 dark:text-slate-200">ยังไม่ได้เชื่อมต่อ Google Calendar</p>
          <button type="button" disabled={busy} onClick={() => void handleConnect()} className={primaryBtnCls}>
            {busy ? 'กำลังเชื่อมต่อ...' : 'เชื่อมต่อ Google Calendar'}
          </button>
        </div>
      )}
      {msg && <StatusBox kind={msgKind} text={msg} />}
    </section>
  );
};

// ---------------------------------------------------------------------------
// Google Drive settings (Org Members and above only)
// ---------------------------------------------------------------------------

export const GoogleDriveSection: React.FC<{ uid: string; isOrgMember: boolean }> = ({ uid, isOrgMember }) => {
  const [priv, setPriv] = useState<UserPrivate | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [msgKind, setMsgKind] = useState<'success' | 'error'>('success');

  useEffect(() => {
    if (!isOrgMember) {
      setLoaded(true);
      return;
    }
    let active = true;
    readUserPrivate(uid)
      .then((data) => {
        if (!active) return;
        setPriv(data);
        setEnabled(data?.googleDriveEnabled === true);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [uid, isOrgMember]);

  if (!isOrgMember) {
    return (
      <section className={sectionCard} aria-label="Google Drive ของฉัน">
        <h3 className={sectionTitle}>
          <HardDrive className="h-4 w-4 text-blue-600" /> Google Drive ของฉัน
        </h3>
        <p className="mt-2 flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
          <span>Google Drive เปิดใช้สำหรับสมาชิกองค์กร (Org Members) ขึ้นไป บัญชีของท่านขณะนี้ยังเป็นสมาชิกเว็บ จึงยังบันทึกไฟล์ลง Drive ผ่านระบบนี้ไม่ได้</span>
        </p>
      </section>
    );
  }

  const handleConnect = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const token = await requestGoogleAccessToken(DRIVE_SCOPES, { prompt: 'consent', forceFresh: true });
      const folder = await findOrCreateDriveFolder(token);
      await updateUserPrivate(uid, {
        googleDriveEnabled: true,
        googleDriveFolderId: folder.id,
        googleDriveFolderName: folder.name,
      });
      setEnabled(true);
      setPriv((p) => ({ ...(p || { uid, updatedAt: new Date().toISOString() }), googleDriveEnabled: true, googleDriveFolderId: folder.id, googleDriveFolderName: folder.name }));
      setMsgKind('success');
      setMsg(`เชื่อมต่อ Google Drive เรียบร้อยแล้ว ไฟล์ที่ท่านกดบันทึกเองจะไปอยู่ในโฟลเดอร์ “${folder.name}” ใน Drive ของท่าน`);
    } catch (err) {
      setMsgKind('error');
      setMsg(friendlyGoogleError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSave = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await updateUserPrivate(uid, { googleDriveEnabled: enabled });
      setMsgKind('success');
      setMsg(enabled ? 'เปิดการบันทึกไฟล์ลง Google Drive แล้ว' : 'ปิดการบันทึกไฟล์ลง Google Drive แล้ว ไฟล์เดิมใน Drive ของท่านยังคงอยู่');
    } catch (err) {
      setMsgKind('error');
      setMsg(friendlyGoogleError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={sectionCard} aria-label="Google Drive ของฉัน">
      <h3 className={sectionTitle}>
        <HardDrive className="h-4 w-4 text-blue-600" /> Google Drive ของฉัน
      </h3>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">
        สำหรับสมาชิกองค์กร (Org Members) ขึ้นไป บันทึกเฉพาะไฟล์ที่ท่านกดบันทึกเอง เช่น บัตร QR ลงโฟลเดอร์ใน Drive ของท่าน ระบบไม่มีวันนำรหัสผ่านจาก Vault ขึ้น Drive ไฟล์แนบในกระดานพูดคุย โครงการ อีเวนต์ และข่าวสาร ใช้ปุ่ม “แนบไฟล์จาก Google Drive” ในแต่ละหน้า ระบบจะขออนุญาต Drive อีกครั้งตอนท่านกดใช้งานเท่านั้น
      </p>
      {!loaded ? (
        <p className="mt-2 text-sm text-slate-500">กำลังโหลดการตั้งค่า Drive...</p>
      ) : priv?.googleDriveFolderId ? (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-slate-700 dark:text-slate-200">
            โฟลเดอร์ปลายทาง: <span className="font-medium">{priv.googleDriveFolderName || 'Change makers'}</span>
            {' '}· สถานะ: <span className="font-medium">{enabled ? 'เปิดใช้' : 'ปิดอยู่'}</span>
          </p>
          <label className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-5 w-5 shrink-0" />
            เปิดการบันทึกไฟล์ลง Google Drive
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void handleToggleSave()} className={primaryBtnCls}>
              {busy ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า Drive'}
            </button>
            <button type="button" disabled={busy} onClick={() => void handleConnect()} className={secondaryBtnCls}>
              <FolderSync className="h-4 w-4" /> เชื่อมต่อ Drive อีกครั้ง
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3">
          <button type="button" disabled={busy} onClick={() => void handleConnect()} className={primaryBtnCls}>
            {busy ? 'กำลังเชื่อมต่อ...' : 'เชื่อมต่อ Google Drive'}
          </button>
        </div>
      )}
      {msg && <StatusBox kind={msgKind} text={msg} />}
    </section>
  );
};

// ---------------------------------------------------------------------------
// Signup prompt: ask Members Portal users to connect Google Calendar right
// after they register / first sign in. Shown once; "ภายหลัง" is remembered.
// ---------------------------------------------------------------------------

export const GoogleCalendarSignupPrompt: React.FC<{
  uid: string;
  open: boolean;
  onClose: () => void;
}> = ({ uid, open, onClose }) => {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [msgKind, setMsgKind] = useState<'success' | 'error'>('success');
  const [done, setDone] = useState(false);

  if (!open) return null;

  const handleLater = async () => {
    if (busy) return;
    setBusy(true);
    markCalendarPromptDismissedLocally(uid);
    try {
      await updateUserPrivate(uid, { googleCalendarPromptDismissedAt: new Date().toISOString() });
    } catch (err) {
      console.error('Calendar prompt dismissal save failed (local fallback kept):', err);
    } finally {
      setBusy(false);
      onClose();
    }
  };

  const handleConnect = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const token = await tokenWithConsentFallback(CALENDAR_SCOPES);
      const list = await listGoogleCalendars(token);
      const primary = list.find((c) => c.primary) || list[0];
      if (!primary) {
        setMsgKind('error');
        setMsg('ไม่พบปฏิทินในบัญชี Google ของท่าน กรุณาตรวจสอบบัญชี Google อีกครั้ง');
        return;
      }
      markCalendarPromptDismissedLocally(uid);
      await updateUserPrivate(uid, {
        googleCalendarId: primary.id,
        googleCalendarSummary: primary.summary,
        googleCalendarAutoSync: false,
        googleCalendarPromptDismissedAt: new Date().toISOString(),
      });
      setDone(true);
      setMsgKind('success');
      setMsg(`เชื่อมต่อ Google Calendar เรียบร้อยแล้ว ปฏิทินเริ่มต้นคือ “${primary.summary}” ท่านเปลี่ยนปฏิทินหรือเปิดการเพิ่มอัตโนมัติได้ภายหลังในหน้าโปรไฟล์ของฉัน`);
    } catch (err) {
      setMsgKind('error');
      setMsg(friendlyGoogleError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/50 p-3 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="เชื่อมต่อ Google Calendar"
        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl dark:bg-slate-900"
      >
        <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
          <CalendarDays className="h-5 w-5 text-blue-600" /> เชื่อมต่อ Google Calendar ของท่าน
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          ผู้ใช้ที่สมัครสมาชิกเว็บ (Members Portal) ขึ้นไปเชื่อมต่อปฏิทินได้ตั้งแต่ตอนสมัคร
          ปฏิทินเริ่มต้นคือ “My calendar” ของบัญชี Google ของท่านเอง เปลี่ยนปฏิทินที่ต้องการได้ภายหลัง
          และเปิด “เพิ่มอัตโนมัติ” ได้ในหน้าโปรไฟล์ของฉัน
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
          หากท่านเข้าสู่ระบบด้วย LINE หรืออีเมล ปุ่มนี้จะเปิดหน้าต่าง Google ให้ท่านเลือกบัญชี Google เพื่อเชื่อมต่อปฏิทิน
        </p>
        {msg && <StatusBox kind={msgKind} text={msg} />}
        <div className="mt-4 flex flex-col gap-2">
          {done ? (
            <button type="button" onClick={onClose} className={primaryBtnCls}>
              เรียบร้อย ปิดหน้าต่าง
            </button>
          ) : (
            <>
              <button type="button" disabled={busy} onClick={() => void handleConnect()} className={primaryBtnCls}>
                {busy ? 'กำลังเชื่อมต่อ...' : 'เชื่อมต่อ Google Calendar เลย'}
              </button>
              <button type="button" disabled={busy} onClick={() => void handleLater()} className={secondaryBtnCls}>
                ภายหลัง (เชื่อมต่อเองได้ในโปรไฟล์ของฉัน)
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Per-event actions on the pass/detail pages
// ---------------------------------------------------------------------------

export interface EventGoogleActionsProps {
  event: CivicEvent;
  uid: string | null;
  isOrgMember: boolean;
  /** QR PNG data URL from the pass view; enables the Drive save button. */
  qrDataUrl?: string | null;
  showDrive?: boolean;
}

export const EventGoogleActions: React.FC<EventGoogleActionsProps> = ({
  event,
  uid,
  isOrgMember,
  qrDataUrl,
  showDrive = false,
}) => {
  const [priv, setPriv] = useState<UserPrivate | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [msgKind, setMsgKind] = useState<'success' | 'error'>('success');

  const refresh = useCallback(async () => {
    if (!uid) return;
    try {
      setPriv(await readUserPrivate(uid));
    } catch {
      setPriv(null);
    } finally {
      setLoaded(true);
    }
  }, [uid]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!uid || !loaded) return null;

  const googleEventId = priv?.googleCalendarEventIds?.[event.id];
  const calendarConnected = Boolean(priv?.googleCalendarId);
  const driveReady = showDrive && isOrgMember && Boolean(qrDataUrl);
  if (!googleEventId && !calendarConnected && !driveReady) return null;

  const handleAddToCalendar = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const token = await tokenWithConsentFallback(CALENDAR_SCOPES);
      const newId = await createGoogleCalendarEvent(token, priv?.googleCalendarId || 'primary', event);
      const nextIds = { ...(priv?.googleCalendarEventIds || {}), [event.id]: newId };
      try {
        await updateUserPrivate(uid, { googleCalendarEventIds: nextIds });
      } catch {
        // Never leave a remote event we cannot remember (and thus cannot delete).
        await deleteGoogleCalendarEvent(token, priv?.googleCalendarId || 'primary', newId).catch(() => undefined);
        throw new Error('บันทึกการเชื่อมโยงกับ Google Calendar ไม่สำเร็จ รายการที่เพิ่งเพิ่มจึงถูกลบออกแล้ว กรุณาลองใหม่อีกครั้ง');
      }
      setPriv((p) => (p ? { ...p, googleCalendarEventIds: nextIds } : p));
      setMsgKind('success');
      setMsg('เพิ่มกิจกรรมลง Google Calendar ของท่านเรียบร้อยแล้ว');
    } catch (err) {
      setMsgKind('error');
      setMsg(friendlyGoogleError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveFromCalendar = async () => {
    if (!googleEventId) return;
    setBusy(true);
    setMsg(null);
    try {
      const token = await tokenWithConsentFallback(CALENDAR_SCOPES);
      await deleteGoogleCalendarEvent(token, priv?.googleCalendarId || 'primary', googleEventId);
      const nextIds = { ...(priv?.googleCalendarEventIds || {}) };
      delete nextIds[event.id];
      await updateUserPrivate(uid, { googleCalendarEventIds: nextIds });
      setPriv((p) => (p ? { ...p, googleCalendarEventIds: nextIds } : p));
      setMsgKind('success');
      setMsg('ลบออกจาก Google Calendar ของท่านเรียบร้อยแล้ว');
    } catch (err) {
      setMsgKind('error');
      setMsg(friendlyGoogleError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveQrToDrive = async () => {
    if (!qrDataUrl) return;
    setBusy(true);
    setMsg(null);
    try {
      const token = await tokenWithConsentFallback(DRIVE_SCOPES);
      let folderId = priv?.googleDriveEnabled === true ? priv.googleDriveFolderId : undefined;
      let folderName = priv?.googleDriveFolderName;
      if (!folderId) {
        const folder = await findOrCreateDriveFolder(token);
        folderId = folder.id;
        folderName = folder.name;
        await updateUserPrivate(uid, {
          googleDriveEnabled: true,
          googleDriveFolderId: folder.id,
          googleDriveFolderName: folder.name,
        });
      }
      const blob = dataUrlToBlob(qrDataUrl);
      const fileId = await uploadFileToDriveFolder(token, folderId!, `qr-pass-${event.id}.png`, blob, 'image/png');
      setPriv((p) => (p ? { ...p, googleDriveEnabled: true, googleDriveFolderId: folderId, googleDriveFolderName: folderName } : p));
      setMsgKind('success');
      setMsg(`บันทึกบัตร QR ลง Google Drive แล้ว (โฟลเดอร์ “${folderName || 'Change makers'}”)${fileId ? '' : ''}`);
    } catch (err) {
      setMsgKind('error');
      setMsg(friendlyGoogleError(err));
    } finally {
      setBusy(false);
    }
  };

  const btnBase =
    'inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border px-4 text-sm font-medium';

  return (
    <div className="w-full space-y-2">
      {googleEventId ? (
        <>
          <p className="text-center text-xs font-medium text-emerald-600 dark:text-emerald-400">
            กิจกรรมนี้อยู่ใน Google Calendar ของท่านแล้ว
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRemoveFromCalendar()}
            className={`${btnBase} border-red-300 text-red-600 hover:bg-red-50 disabled:opacity-60 dark:border-red-900 dark:hover:bg-red-950/40`}
          >
            <Trash2 className="h-4 w-4" />
            {busy ? 'กำลังดำเนินการ...' : 'ลบออกจาก Google Calendar ของฉัน'}
          </button>
        </>
      ) : calendarConnected ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleAddToCalendar()}
          className={`${btnBase} border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800`}
        >
          <Plus className="h-4 w-4" />
          {busy ? 'กำลังดำเนินการ...' : 'เพิ่มเข้าปฏิทินที่เลือกของฉัน'}
        </button>
      ) : null}

      {driveReady && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSaveQrToDrive()}
          className={`${btnBase} border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800`}
        >
          <HardDrive className="h-4 w-4" />
          {busy ? 'กำลังบันทึก...' : 'บันทึกบัตร QR ลง Google Drive'}
        </button>
      )}

      {msg && <StatusBox kind={msgKind} text={msg} />}
    </div>
  );
};
