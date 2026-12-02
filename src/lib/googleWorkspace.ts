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

export const WORKSPACE_SCOPES = [...DRIVE_SCOPES, ...CALENDAR_SCOPES] as const;

const firebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
const workspaceAuth = getAuth(firebaseApp);

const workspaceProvider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  workspaceProvider.addScope(scope);
}

// Keep OAuth access token strictly in memory (never in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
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

export const connectGoogleWorkspace = async (): Promise<{
  user: User;
  accessToken: string;
}> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(workspaceAuth, workspaceProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'ไม่ได้รับ Access Token สำหรับ Google Workspace กรุณาลองอนุญาตสิทธิ์อีกครั้ง'
      );
    }
    cachedAccessToken = credential.accessToken;
    notifyWorkspaceListeners();
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getWorkspaceAccessToken = (): string | null => cachedAccessToken;

export const getWorkspaceCurrentUser = (): User | null => workspaceAuth.currentUser;

export const clearWorkspaceAccessToken = (): void => {
  cachedAccessToken = null;
  notifyWorkspaceListeners();
};

export const disconnectGoogleWorkspace = async (): Promise<void> => {
  cachedAccessToken = null;
  await signOut(workspaceAuth);
  notifyWorkspaceListeners();
};
