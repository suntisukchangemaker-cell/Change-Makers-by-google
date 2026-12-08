import React, { useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  OAuthProvider,
  createUserWithEmailAndPassword,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { KeyRound, Mail, ShieldCheck, X } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  reauthOnly?: boolean;
  onReauthSuccess?: () => void;
}

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/popup-closed-by-user') {
    return 'ปิดหน้าต่างเข้าสู่ระบบก่อนดำเนินการเสร็จสิ้น';
  }
  if (code === 'auth/popup-blocked') {
    return 'เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาต Pop-ups สำหรับเว็บไซต์นี้';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'ยังไม่ได้เปิดใช้งานวิธีเข้าสู่ระบบนี้ใน Firebase Console';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
  }
  if (code === 'auth/email-already-in-use') {
    return 'อีเมลนี้ถูกใช้งานแล้ว กรุณาเข้าสู่ระบบแทน';
  }
  if (code === 'auth/invalid-email') {
    return 'รูปแบบอีเมลไม่ถูกต้อง';
  }
  if (code === 'auth/weak-password') {
    return 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร';
  }
  return err instanceof Error ? err.message : 'ไม่สามารถยืนยันตัวตนได้';
}

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  onClose,
  title,
  reauthOnly = false,
  onReauthSuccess,
}) => {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState(auth.currentUser?.email || '');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const finishSuccess = async () => {
    // The sign-in already succeeded; a failed token refresh must not turn it
    // into an error or keep the modal open.
    if (auth.currentUser) {
      try {
        await auth.currentUser.getIdToken(true);
      } catch {
        // Best effort: the SDK keeps the existing session token.
      }
    }
    if (reauthOnly && onReauthSuccess) {
      onReauthSuccess();
    }
    onClose();
  };

  const handleGoogleLogin = async () => {
    setErrorMsg('');
    setLoading(true);
    try {
      if (reauthOnly && auth.currentUser) {
        await reauthenticateWithPopup(auth.currentUser, googleProvider);
      } else {
        await signInWithPopup(auth, googleProvider);
      }
      await finishSuccess();
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleLineLogin = async () => {
    setErrorMsg('');
    setLoading(true);
    try {
      const lineProvider = new OAuthProvider('oidc.line');
      lineProvider.addScope('openid');
      lineProvider.addScope('profile');
      lineProvider.addScope('email');
      if (reauthOnly && auth.currentUser) {
        await reauthenticateWithPopup(auth.currentUser, lineProvider);
      } else {
        await signInWithPopup(auth, lineProvider);
      }
      await finishSuccess();
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setLoading(true);
    try {
      if (reauthOnly && auth.currentUser) {
        const userEmail = auth.currentUser.email || email.trim();
        const cred = EmailAuthProvider.credential(userEmail, password);
        await reauthenticateWithCredential(auth.currentUser, cred);
        await finishSuccess();
        return;
      }

      if (mode === 'login') {
        await signInWithEmailAndPassword(auth, email.trim(), password);
        await finishSuccess();
      } else {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        const name = displayName.trim() || email.trim().split('@')[0];
        await updateProfile(cred.user, { displayName: name });
        await finishSuccess();
      }
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        className="max-h-[90vh] w-full space-y-5 overflow-y-auto rounded-t-3xl border border-slate-200 bg-white p-6 sm:max-w-md sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mx-auto h-1 w-10 rounded-full bg-slate-300 sm:hidden dark:bg-slate-700" />
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="auth-modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {title ||
                (reauthOnly
                  ? 'ยืนยันตัวตนซ้ำเพื่อความปลอดภัย (Vault)'
                  : 'เข้าสู่ระบบบัญชีกลาง Change makers')}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {reauthOnly
                ? 'เซสชันเข้าสู่ระบบเกิน 5 นาที กรุณายืนยันตัวตนซ้ำก่อนเปิดดูรหัสผ่าน'
                : 'ใช้บัญชีเดียวเข้าถึงทั้งเว็บข่าวสาร · CMS องค์กร · MICE · Vault'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGoogleLogin()}
            className="flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <ShieldCheck className="h-4 w-4 text-blue-600" />
            {reauthOnly ? 'ยืนยันตัวตนด้วย Google' : 'เข้าสู่ระบบด้วย Google'}
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void handleLineLogin()}
            className="flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-xl bg-[#06C755] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#05b34c] disabled:opacity-50"
          >
            <KeyRound className="h-4 w-4" />
            {reauthOnly ? 'ยืนยันตัวตนด้วย LINE' : 'เข้าสู่ระบบด้วย LINE'}
          </button>
        </div>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
          <span className="mx-3 shrink text-xs text-slate-400">หรือใช้อีเมล</span>
          <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
        </div>

        {!reauthOnly && (
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex min-h-[44px] flex-1 items-center justify-center rounded-lg px-3 text-xs font-medium transition sm:min-h-[36px] ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              เข้าสู่ระบบ
            </button>
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`flex min-h-[44px] flex-1 items-center justify-center rounded-lg px-3 text-xs font-medium transition sm:min-h-[36px] ${
                mode === 'signup'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              สมัครด้วยอีเมล
            </button>
          </div>
        )}

        <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3">
          {!reauthOnly && mode === 'signup' && (
            <div>
              <label htmlFor="auth-display-name" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                ชื่อ-นามสกุล
              </label>
              <input
                id="auth-display-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="เช่น สันติสุข ใจดี"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              อีเมล
            </label>
            <input
              id="auth-email"
              type="email"
              required
              readOnly={reauthOnly && Boolean(auth.currentUser?.email)}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              รหัสผ่าน
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="อย่างน้อย 6 ตัวอักษร"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          {errorMsg && (
            <p className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-600 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-blue-700 disabled:opacity-60"
          >
            <Mail className="h-4 w-4" />
            {loading
              ? 'กำลังดำเนินการ...'
              : reauthOnly
              ? 'ยืนยันรหัสผ่าน'
              : mode === 'login'
              ? 'เข้าสู่ระบบด้วยอีเมล'
              : 'สมัครสมาชิกด้วยอีเมล'}
          </button>
        </form>
      </div>
    </div>
  );
};
