import { doc, getDoc, setDoc } from 'firebase/firestore';
import type { CivicEvent, UserPrivate } from '../types';
import { db, stripUndefined } from './firebase';
import firebaseConfig from '../../firebase-applet-config.json';

/**
 * Google Calendar / Drive access from the browser via Google Identity
 * Services (GIS) OAuth2 access tokens.
 *
 * Security invariants:
 * - Access tokens live only in memory for this page session; they are NEVER
 *   written to Firestore or localStorage.
 * - Calendar scopes are the least-privilege pair (read calendar list, manage
 *   events). Drive uses drive.file, which only allows files this app created,
 *   so Vault secrets can never be synced by design.
 */

export const CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events',
] as const;

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

/**
 * Scopes asked only when an Org Member actually uses the Drive file picker
 * (pick an existing file to reference in a board post, project, event or
 * news article). drive.readonly lets the picker list/read their files;
 * drive.file keeps uploads limited to files this app creates.
 */
export const DRIVE_READ_SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
] as const;

export const DRIVE_FOLDER_NAME = 'Change makers';

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken: (overrides?: { prompt?: string }) => void;
}

interface GoogleAccountsOauth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (resp: GoogleTokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => TokenClient;
}

declare global {
  interface Window {
    google?: { accounts: { oauth2: GoogleAccountsOauth2 } };
  }
}

let scriptPromise: Promise<void> | null = null;
let cachedToken: { token: string; expiresAtMs: number; scopes: string[] } | null = null;

export function friendlyGoogleError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (raw.includes('access_denied') || raw.includes('user_cancelled') || raw.includes('popup_closed')) {
    return 'คุณยกเลิกการเชื่อมต่อกับ Google กรุณากดเชื่อมต่ออีกครั้งเมื่อพร้อม';
  }
  if (raw.includes('popup_blocked')) {
    return 'เบราว์เซอร์บล็อกหน้าต่างเชื่อมต่อ Google กรุณาอนุญาต Pop-ups สำหรับเว็บไซต์นี้';
  }
  if (raw.includes('origin_mismatch') || raw.includes('invalid_client') || raw.includes('idpiframe')) {
    return 'เว็บไซต์นี้ยังไม่ได้ตั้งค่าโดเมนกับ Google ให้เชื่อมต่อปฏิทิน/ไดรฟ์ได้ กรุณาแจ้งผู้ดูแลระบบ';
  }
  if (raw.includes('GoodCalendar') || raw.includes('goodcalendar')) return raw;
  if (raw.includes('ไม่สามารถเชื่อมต่อ Google')) return raw;
  if (err instanceof Error && err.message) return err.message;
  return 'ไม่สามารถเชื่อมต่อ Google ได้ กรุณาลองใหม่';
}

function loadGoogleScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('ไม่สามารถเชื่อมต่อ Google ได้ในขณะนี้'));
  }
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        scriptPromise = null;
        reject(new Error('ไม่สามารถโหลดเครื่องมือเชื่อมต่อ Google ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่'));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

/** Test hook: pretend GIS is already loaded. */
export function __setGoogleForTest(accounts: { oauth2: GoogleAccountsOauth2 } | undefined): void {
  if (typeof window !== 'undefined') {
    window.google = accounts ? { accounts } : undefined;
  }
  scriptPromise = null;
  cachedToken = null;
}

export interface RequestTokenOptions {
  /** 'consent' shows the consent screen (connect flows); '' is silent. */
  prompt?: string;
  forceFresh?: boolean;
}

export async function requestGoogleAccessToken(
  scopes: readonly string[],
  options: RequestTokenOptions = {}
): Promise<string> {
  const prompt = options.prompt ?? '';
  const nowMs = Date.now();
  if (
    !options.forceFresh &&
    cachedToken &&
    cachedToken.expiresAtMs - nowMs > 120_000 &&
    scopes.every((s) => cachedToken!.scopes.includes(s))
  ) {
    return cachedToken.token;
  }

  await loadGoogleScript();
  const clientId = (firebaseConfig as { oAuthClientId?: string }).oAuthClientId || '';
  if (!clientId) {
    throw new Error('เว็บไซต์นี้ยังไม่ได้ตั้งค่า Google ให้เชื่อมต่อปฏิทิน/ไดรฟ์ได้ กรุณาแจ้งผู้ดูแลระบบ');
  }
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('ไม่สามารถโหลดเครื่องมือเชื่อมต่อ Google ได้ กรุณาลองใหม่อีกครั้ง');
  }

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: scopes.join(' '),
      callback: (resp) => {
        if (settled) return;
        settled = true;
        if (resp.access_token) {
          cachedToken = {
            token: resp.access_token,
            expiresAtMs: Date.now() + (resp.expires_in ?? 3600) * 1000,
            scopes: [...scopes],
          };
          resolve(resp.access_token);
        } else {
          reject(new Error(resp.error_description || resp.error || 'ไม่สามารถเชื่อมต่อ Google ได้'));
        }
      },
      error_callback: (err) => {
        if (settled) return;
        settled = true;
        reject(new Error(err.message || err.type || 'ไม่สามารถเชื่อมต่อ Google ได้'));
      },
    });
    try {
      tokenClient.requestAccessToken({ prompt });
    } catch (err) {
      if (!settled) {
        settled = true;
        reject(err instanceof Error ? err : new Error('ไม่สามารถเชื่อมต่อ Google ได้'));
      }
    }
  });
}

/**
 * Requests a token silently first; when Google has not granted these scopes
 * yet (the usual case when a feature is used for the first time), retries
 * with the consent screen. Used at the moment of use, never on page load.
 */
export async function requestGoogleTokenWithConsent(scopes: readonly string[]): Promise<string> {
  try {
    return await requestGoogleAccessToken(scopes, { prompt: '' });
  } catch {
    return requestGoogleAccessToken(scopes, { prompt: 'consent', forceFresh: true });
  }
}

async function googleFetch(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}

async function googleJson<T>(token: string, url: string, init: RequestInit = {}): Promise<T> {
  const res = await googleFetch(token, url, init);
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Google API ไม่สำเร็จ (รหัส ${res.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`);
  }
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Google Calendar
// ---------------------------------------------------------------------------

export interface GoogleCalendarSummary {
  id: string;
  summary: string;
  primary?: boolean;
  timeZone?: string;
}

export function buildGoogleCalendarEventBody(event: CivicEvent) {
  const location = [event.venueName, event.venueAddress].filter(Boolean).join(', ');
  return {
    summary: event.title,
    description: event.description || event.title,
    ...(location ? { location } : {}),
    start: { dateTime: event.startAt, timeZone: 'Asia/Bangkok' },
    end: { dateTime: event.endAt, timeZone: 'Asia/Bangkok' },
  };
}

export async function listGoogleCalendars(token: string): Promise<GoogleCalendarSummary[]> {
  const data = await googleJson<{ items?: Array<{ id: string; summary: string; primary?: boolean; timeZone?: string }> }>(
    token,
    'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250'
  );
  return (data.items || []).map((c) => ({
    id: c.id,
    summary: c.summary,
    primary: c.primary,
    timeZone: c.timeZone,
  }));
}

export async function createGoogleCalendarEvent(
  token: string,
  calendarId: string,
  event: CivicEvent
): Promise<string> {
  const data = await googleJson<{ id: string }>(
    token,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
    { method: 'POST', body: JSON.stringify(buildGoogleCalendarEventBody(event)) }
  );
  if (!data.id) throw new Error('Google ไม่คืนรหัสกิจกรรมกลับมา');
  return data.id;
}

export async function deleteGoogleCalendarEvent(
  token: string,
  calendarId: string,
  googleEventId: string
): Promise<void> {
  const res = await googleFetch(
    token,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      calendarId
    )}/events/${encodeURIComponent(googleEventId)}`,
    { method: 'DELETE' }
  );
  // 204 = deleted, 404 = already gone on Google's side; both are success here.
  if (!res.ok && res.status !== 404) {
    throw new Error(`ลบรายการใน Google Calendar ไม่สำเร็จ (รหัส ${res.status})`);
  }
}

// ---------------------------------------------------------------------------
// Google Drive (drive.file scope: only files this app created)
// ---------------------------------------------------------------------------

export async function findOrCreateDriveFolder(token: string): Promise<{ id: string; name: string }> {
  const q = encodeURIComponent(
    `name = '${DRIVE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const data = await googleJson<{ files?: Array<{ id: string; name: string }> }>(
    token,
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=10`
  );
  const existing = (data.files || [])[0];
  if (existing) return { id: existing.id, name: existing.name };
  const created = await googleJson<{ id: string; name: string }>(
    token,
    'https://www.googleapis.com/drive/v3/files?fields=id,name',
    {
      method: 'POST',
      body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
    }
  );
  return { id: created.id, name: created.name };
}

/**
 * Converts a data: URL (e.g. the QR PNG generated in-page) to a Blob without
 * fetching it: the site CSP blocks `fetch(data:...)`, so decode base64 here.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('รูปแบบข้อมูลรูปภาพไม่ถูกต้อง');
  const head = dataUrl.slice(0, comma);
  const mime = /:(.*?);/.exec(head)?.[1] || 'application/octet-stream';
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function uploadFileToDriveFolder(
  token: string,
  folderId: string,
  fileName: string,
  blob: Blob,
  mimeType: string
): Promise<string> {
  const boundary = `cm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const metadata = { name: fileName, parents: [folderId] };
  const parts = [
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
  ];
  const body = await new Blob([...parts.map((p) => new Blob([p])), blob, new Blob([`\r\n--${boundary}--\r\n`])]).arrayBuffer();
  const res = await googleFetch(token, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
    method: 'POST',
    body,
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`อัปโหลดขึ้น Google Drive ไม่สำเร็จ (รหัส ${res.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`);
  }
  const data = (await res.json().catch(() => ({}))) as { id?: string; name?: string };
  return data.id || '';
}

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType?: string;
  /** Size in bytes as a string (Drive API quirk); undefined for Google Docs. */
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export function driveViewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${fileId}/view`;
}

/** Lists the user's own recent Drive files (picker). Needs DRIVE_READ_SCOPES. */
export async function listDriveFiles(
  token: string,
  options: { imageOnly?: boolean } = {}
): Promise<DriveFileSummary[]> {
  const parts = ['trashed = false', "mimeType != 'application/vnd.google-apps.folder'"];
  if (options.imageOnly) parts.push("mimeType contains 'image/'");
  const q = encodeURIComponent(parts.join(' and '));
  const data = await googleJson<{ files?: DriveFileSummary[] }>(
    token,
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)&orderBy=modifiedTime%20desc&pageSize=30`
  );
  return data.files || [];
}

/** Downloads a file the user picked (needs DRIVE_READ_SCOPES). */
export async function downloadDriveFile(token: string, fileId: string): Promise<Blob> {
  const res = await googleFetch(
    token,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`
  );
  if (!res.ok) {
    throw new Error(`โหลดไฟล์จาก Google Drive ไม่สำเร็จ (รหัส ${res.status}) กรุณาลองใหม่อีกครั้ง`);
  }
  return res.blob();
}

/**
 * Returns the user's saved "Change makers" Drive folder id, creating the
 * folder (and saving the preference) on first use.
 */
export async function ensureDriveFolderForUser(
  uid: string,
  token: string
): Promise<{ id: string; name: string }> {
  const priv = await readUserPrivate(uid).catch(() => null);
  if (priv?.googleDriveFolderId) {
    return { id: priv.googleDriveFolderId, name: priv.googleDriveFolderName || DRIVE_FOLDER_NAME };
  }
  const folder = await findOrCreateDriveFolder(token);
  await updateUserPrivate(uid, {
    googleDriveEnabled: true,
    googleDriveFolderId: folder.id,
    googleDriveFolderName: folder.name,
  });
  return folder;
}

// ---------------------------------------------------------------------------
// Firestore preference helpers (tokens are never persisted)
// ---------------------------------------------------------------------------

export async function readUserPrivate(uid: string): Promise<UserPrivate | null> {
  const snap = await getDoc(doc(db, 'users_private', uid));
  return snap.exists() ? (snap.data() as UserPrivate) : null;
}

/**
 * Local fallback for the signup Calendar prompt dismissal: if the Firestore
 * write is unavailable, the user must still not be nagged on every load on
 * this browser. The server field remains the cross-device source of truth.
 */
const CALENDAR_PROMPT_DISMISSED_PREFIX = 'cm-calendar-prompt-dismissed:';

export function hasCalendarPromptDismissedLocally(uid: string): boolean {
  try {
    return typeof window !== 'undefined' && !!window.localStorage.getItem(CALENDAR_PROMPT_DISMISSED_PREFIX + uid);
  } catch {
    return false;
  }
}

export function markCalendarPromptDismissedLocally(uid: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(CALENDAR_PROMPT_DISMISSED_PREFIX + uid, new Date().toISOString());
    }
  } catch {
    // Private browsing / blocked storage: the server field still applies.
  }
}

export async function updateUserPrivate(uid: string, patch: Partial<UserPrivate>): Promise<void> {
  const now = new Date().toISOString();
  await setDoc(
    doc(db, 'users_private', uid),
    stripUndefined({ uid, ...patch, updatedAt: now } as Record<string, unknown>),
    { merge: true }
  );
}

export type CalendarSyncOutcome =
  | { status: 'created'; googleEventId: string }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; reason: string };

/**
 * After a successful registration: if the user enabled auto-sync, silently
 * add the event to their chosen Google Calendar and remember the Google
 * event id so a later cancellation can delete it remotely.
 * Never throws; returns a Thai outcome the caller shows immediately.
 */
export async function tryAutoAddToGoogleCalendar(params: {
  uid: string;
  event: CivicEvent;
}): Promise<CalendarSyncOutcome> {
  const { uid, event } = params;
  let priv: UserPrivate | null = null;
  try {
    priv = await readUserPrivate(uid);
  } catch {
    return { status: 'skipped', reason: 'อ่านค่าตั้งค่าปฏิทินไม่ได้' };
  }
  if (!priv || priv.googleCalendarAutoSync !== true) {
    return { status: 'skipped', reason: 'ยังไม่ได้เปิดเพิ่มลงปฏิทินอัตโนมัติ' };
  }
  const calendarId = priv.googleCalendarId || 'primary';
  try {
    const token = await requestGoogleAccessToken(CALENDAR_SCOPES, { prompt: '' });
    const googleEventId = await createGoogleCalendarEvent(token, calendarId, event);
    const nextIds = { ...(priv.googleCalendarEventIds || {}), [event.id]: googleEventId };
    try {
      await updateUserPrivate(uid, { googleCalendarEventIds: nextIds });
    } catch {
      // The remote event exists but we could not remember its id, so a later
      // cancellation could never delete it. Roll the remote event back.
      await deleteGoogleCalendarEvent(token, calendarId, googleEventId).catch(() => undefined);
      return {
        status: 'failed',
        reason: 'บันทึกการเชื่อมโยงกับ Google Calendar ไม่สำเร็จ รายการที่เพิ่งเพิ่มจึงถูกลบออกแล้ว',
      };
    }
    return { status: 'created', googleEventId };
  } catch (err) {
    return { status: 'failed', reason: friendlyGoogleError(err) };
  }
}

/**
 * After a cancellation: delete the remotely-created calendar event if one
 * was recorded. Never throws.
 */
export async function tryDeleteFromGoogleCalendar(params: {
  uid: string;
  eventId: string;
}): Promise<{ deleted: boolean; reason: string }> {
  const { uid, eventId } = params;
  let priv: UserPrivate | null = null;
  try {
    priv = await readUserPrivate(uid);
  } catch {
    return { deleted: false, reason: 'อ่านค่าตั้งค่าปฏิทินไม่ได้' };
  }
  const googleEventId = priv?.googleCalendarEventIds?.[eventId];
  if (!priv || !googleEventId) {
    return { deleted: false, reason: 'ไม่มีรายการนี้ใน Google Calendar' };
  }
  const nextIds = { ...(priv.googleCalendarEventIds || {}) };
  delete nextIds[eventId];
  try {
    const token = await requestGoogleAccessToken(CALENDAR_SCOPES, { prompt: '' });
    await deleteGoogleCalendarEvent(token, priv.googleCalendarId || 'primary', googleEventId);
    await updateUserPrivate(uid, { googleCalendarEventIds: nextIds }).catch(() => undefined);
    return { deleted: true, reason: 'ลบออกจาก Google Calendar แล้ว' };
  } catch (err) {
    return { deleted: false, reason: friendlyGoogleError(err) };
  }
}
