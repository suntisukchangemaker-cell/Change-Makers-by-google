import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.apps.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.meet.readonly',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
] as const;

export const CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.acls',
  'https://www.googleapis.com/auth/calendar.acls.readonly',
  'https://www.googleapis.com/auth/calendar.app.created',
  'https://www.googleapis.com/auth/calendar.calendarlist',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.calendars',
  'https://www.googleapis.com/auth/calendar.calendars.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.events.freebusy',
  'https://www.googleapis.com/auth/calendar.events.owned',
  'https://www.googleapis.com/auth/calendar.events.owned.readonly',
  'https://www.googleapis.com/auth/calendar.events.public.readonly',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.settings.readonly',
] as const;

export const PORTAL_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events',
] as const;

export const WORKSPACE_SCOPES = [...DRIVE_SCOPES, ...CALENDAR_SCOPES] as const;

const firebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
const workspaceAuth = getAuth(firebaseApp);

const workspaceProvider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  workspaceProvider.addScope(scope);
}

const portalCalendarProvider = new GoogleAuthProvider();
for (const scope of PORTAL_CALENDAR_SCOPES) {
  portalCalendarProvider.addScope(scope);
}

// Keep OAuth access token strictly in memory (never in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedScopeMode: 'portal_calendar' | 'full_workspace' | null = null;
const tokenListeners = new Set<(user: User | null, token: string | null) => void>();

function notifyWorkspaceListeners() {
  const currentUser = workspaceAuth.currentUser;
  for (const listener of tokenListeners) {
    listener(currentUser, cachedAccessToken);
  }
}

export const initWorkspaceAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  const handleState = (user: User | null, token: string | null) => {
    if (user && token) {
      onAuthSuccess?.(user, token);
    } else if (!isSigningIn) {
      onAuthFailure?.();
    }
  };

  tokenListeners.add(handleState);

  const unsubFirebase = onAuthStateChanged(workspaceAuth, (user) => {
    if (!user) {
      cachedAccessToken = null;
      cachedScopeMode = null;
    }
    handleState(user, cachedAccessToken);
  });

  if (workspaceAuth.currentUser && cachedAccessToken) {
    onAuthSuccess?.(workspaceAuth.currentUser, cachedAccessToken);
  }

  return () => {
    tokenListeners.delete(handleState);
    unsubFirebase();
  };
};

export const connectGoogleWorkspace = async (options?: {
  portalCalendarOnly?: boolean;
}): Promise<{
  user: User;
  accessToken: string;
}> => {
  const portalOnly = Boolean(options?.portalCalendarOnly);
  try {
    isSigningIn = true;
    const provider = portalOnly ? portalCalendarProvider : workspaceProvider;
    const result = await signInWithPopup(workspaceAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'ไม่ได้รับ Access Token สำหรับ Google Workspace กรุณาลองอนุญาตสิทธิ์อีกครั้ง'
      );
    }
    cachedAccessToken = credential.accessToken;
    cachedScopeMode = portalOnly ? 'portal_calendar' : 'full_workspace';
    notifyWorkspaceListeners();
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getWorkspaceAccessToken = (): string | null => cachedAccessToken;

export const hasFullWorkspaceScope = (): boolean =>
  Boolean(cachedAccessToken && cachedScopeMode === 'full_workspace');

export const getWorkspaceCurrentUser = (): User | null => workspaceAuth.currentUser;

export const clearWorkspaceAccessToken = (): void => {
  cachedAccessToken = null;
  cachedScopeMode = null;
  notifyWorkspaceListeners();
};

export const disconnectGoogleWorkspace = async (): Promise<void> => {
  cachedAccessToken = null;
  cachedScopeMode = null;
  await signOut(workspaceAuth);
  notifyWorkspaceListeners();
};

export function formatGoogleWorkspaceAuthError(
  err: unknown,
  contextLabel = 'Google Workspace'
): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const normalized = `${code} ${rawMessage}`.toLowerCase();

  if (code === 'auth/popup-blocked' || normalized.includes('popup-blocked')) {
    return 'เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป (Pop-up) กรุณาอนุญาตป๊อปอัปสำหรับเว็บไซต์นี้แล้วลองใหม่อีกครั้ง';
  }

  if (
    normalized.includes('access_denied') ||
    normalized.includes('verification') ||
    normalized.includes('has not completed') ||
    normalized.includes('access blocked')
  ) {
    return `บัญชีอีเมลนี้ยังไม่สามารถเชื่อมต่อ ${contextLabel} ผ่าน OAuth ได้ (ข้อผิดพลาด 403: access_denied / Google อยู่ระหว่างรอ App Verification ในโหมด Testing) สำหรับผู้ใช้ทั่วไปสามารถกด "เพิ่มลง Google Calendar ทันที" หรือดาวน์โหลดไฟล์ .ics ได้เลยโดยไม่ต้องเชื่อมต่อ OAuth ส่วนผู้ดูแลสามารถเพิ่มอีเมลใน Test users ของโปรเจกต์ able-text-b4cnq บน Google Cloud Console`;
  }

  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    normalized.includes('popup-closed-by-user')
  ) {
    return `หน้าต่างลงชื่อเข้าใช้ Google ถูกปิดก่อนอนุญาตสิทธิ์ — หากหน้า Google แสดง "ข้อผิดพลาด 403: access_denied" หรือ "Access blocked" ให้ใช้ปุ่ม "เพิ่มลง Google Calendar ทันที" หรือดาวน์โหลดไฟล์ .ics แทนได้ทันที (สำหรับทีมงาน: ต้องเพิ่มอีเมลใน Audience > Test users ของโปรเจกต์ able-text-b4cnq)`;
  }

  if (code === 'auth/unauthorized-domain' || normalized.includes('unauthorized-domain')) {
    return 'โดเมนของหน้าเว็บนี้ยังไม่ได้รับอนุญาตใน Firebase Authentication (Authorized domains) กรุณาติดต่อผู้ดูแลระบบ';
  }

  return rawMessage || `ไม่สามารถเชื่อมต่อ ${contextLabel} ได้`;
}
