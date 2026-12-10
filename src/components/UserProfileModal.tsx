import React, { useEffect, useRef, useState } from 'react';
import { deleteField, doc, getDoc, setDoc } from 'firebase/firestore';
import { Bell, CalendarDays, Camera, Download, HardDrive, Moon, Phone, ShieldCheck, Sun, Trash2, User, X } from 'lucide-react';
import { db, stripUndefined } from '../lib/firebase';
import { PDPA_CONSENT_VERSION } from '../lib/eventUtils';
import { uploadAvatarImage } from '../lib/mediaClient';
import { formatDateTimeDDMMYYYY } from '../lib/dateFormat';
import type { UserPrivate, UserPublic } from '../types';

export interface UserProfileModalProps {
  open: boolean;
  onClose: () => void;
  currentUser: UserPublic;
  loginEmail: string;
  authProviderLabel: string;
  roleLabel: string;
  isOrgMember: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onNavigateMyEvents: () => void;
  onSignOut: () => void;
  onUserUpdated?: (user: UserPublic) => void;
  /** Phase 2/3 sections rendered by the parent once those features ship. */
  children?: React.ReactNode;
}

type EditSection = 'personal' | 'contact' | 'photo' | 'notifications' | 'privacy' | null;

const SALUTATIONS = ['', 'นาย', 'นาง', 'นางสาว', 'อื่นๆ'] as const;

function fullNameOf(u: UserPublic): string {
  const prefix = u.salutation === 'อื่นๆ' ? u.customSalutation || '' : u.salutation || '';
  const parts = [prefix, u.firstName, u.middleName, u.lastName].filter((p) => p && p.trim());
  return parts.join(' ').trim();
}

function errText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.includes('ไม่สามารถ') || err instanceof Error && /[\u0E00-\u0E7F]/.test(err.message)
    ? err.message
    : fallback;
}

const inputCls =
  'min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:border-slate-700 dark:bg-slate-800';
const labelCls = 'mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300';
const primaryBtnCls =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60';
const secondaryBtnCls =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  open,
  onClose,
  currentUser,
  loginEmail,
  authProviderLabel,
  roleLabel,
  isOrgMember,
  darkMode,
  onToggleDarkMode,
  onNavigateMyEvents,
  onSignOut,
  onUserUpdated,
  children,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const [editSection, setEditSection] = useState<EditSection>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [statusKind, setStatusKind] = useState<'success' | 'error'>('success');
  const [busy, setBusy] = useState(false);
  const [privateData, setPrivateData] = useState<UserPrivate | null>(null);
  const [privateLoaded, setPrivateLoaded] = useState(false);
  const [confirmWithdrawPdpa, setConfirmWithdrawPdpa] = useState(false);

  // Personal form
  const [salutation, setSalutation] = useState('');
  const [customSalutation, setCustomSalutation] = useState('');
  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [lastName, setLastName] = useState('');
  const [displayName, setDisplayName] = useState('');

  // Contact form
  const [phone, setPhone] = useState('');
  const [lineContactId, setLineContactId] = useState('');
  const [contactEmail, setContactEmail] = useState('');

  // Notification preferences
  const [notifyOnRegistration, setNotifyOnRegistration] = useState(false);
  const [notifyOnCancellation, setNotifyOnCancellation] = useState(false);
  const [notifyBeforeEvent, setNotifyBeforeEvent] = useState(false);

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

  useEffect(() => {
    if (!open) return;
    setEditSection(null);
    setStatusMsg(null);
    setConfirmWithdrawPdpa(false);
    setSalutation(currentUser.salutation || '');
    setCustomSalutation(currentUser.customSalutation || '');
    setFirstName(currentUser.firstName || '');
    setMiddleName(currentUser.middleName || '');
    setLastName(currentUser.lastName || '');
    setDisplayName(currentUser.displayName || '');
    setPrivateLoaded(false);
    let active = true;
    getDoc(doc(db, 'users_private', currentUser.uid))
      .then((snap) => {
        if (!active) return;
        const data = snap.exists() ? (snap.data() as UserPrivate) : null;
        setPrivateData(data);
        setPhone(data?.phone || '');
        setLineContactId(data?.lineContactId || '');
        setContactEmail(data?.contactEmail || data?.email || '');
        setNotifyOnRegistration(data?.notifyOnRegistration === true);
        setNotifyOnCancellation(data?.notifyOnCancellation === true);
        setNotifyBeforeEvent(data?.notifyBeforeEvent === true);
      })
      .catch(() => {
        if (active) setPrivateData(null);
      })
      .finally(() => {
        if (active) setPrivateLoaded(true);
      });
    return () => {
      active = false;
    };
    // Re-initialise the forms each time the modal opens with the latest profile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currentUser.uid]);

  if (!open) return null;

  const showSuccess = (text: string) => {
    setStatusKind('success');
    setStatusMsg(text);
  };
  const showError = (text: string) => {
    setStatusKind('error');
    setStatusMsg(text);
  };

  const savePrivatePatch = async (patch: Record<string, unknown>) => {
    const now = new Date().toISOString();
    await setDoc(
      doc(db, 'users_private', currentUser.uid),
      stripUndefined({ uid: currentUser.uid, ...patch, updatedAt: now } as Record<string, unknown>),
      { merge: true }
    );
    // deleteField() sentinels must never enter React state: they would be
    // rendered as objects and crash the page. Drop those keys locally too.
    setPrivateData((prev) => {
      const next: Record<string, unknown> = {
        ...(prev || { uid: currentUser.uid, updatedAt: now }),
      };
      for (const [key, value] of Object.entries(patch)) {
        const isDeleteSentinel =
          value !== null &&
          typeof value === 'object' &&
          ('_methodName' in (value as Record<string, unknown>) ||
            '__deleteField' in (value as Record<string, unknown>));
        if (isDeleteSentinel) {
          delete next[key];
        } else {
          next[key] = value;
        }
      }
      next.updatedAt = now;
      return next as unknown as UserPrivate;
    });
  };

  const handleSavePersonal = async (e: React.FormEvent) => {
    e.preventDefault();
    const dn = displayName.trim();
    if (!dn) {
      showError('กรุณากรอกชื่อที่แสดงในระบบ');
      return;
    }
    if (dn.length > 100) {
      showError('ชื่อที่แสดงในระบบต้องไม่เกิน 100 ตัวอักษร');
      return;
    }
    if (salutation === 'อื่นๆ' && !customSalutation.trim()) {
      showError('กรุณากรอกคำนำหน้าชื่ออื่นๆ');
      return;
    }
    for (const [label, value] of [
      ['ชื่อ', firstName],
      ['ชื่อกลาง', middleName],
      ['นามสกุล', lastName],
    ] as const) {
      if (value.trim().length > 60) {
        showError(`${label}ต้องไม่เกิน 60 ตัวอักษร`);
        return;
      }
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const now = new Date().toISOString();
      const payload: Record<string, unknown> = {
        uid: currentUser.uid,
        displayName: dn.slice(0, 100),
        displayNameIsCustom: true,
        salutation: salutation || deleteField(),
        customSalutation: salutation === 'อื่นๆ' ? customSalutation.trim().slice(0, 20) : deleteField(),
        firstName: firstName.trim() ? firstName.trim().slice(0, 60) : deleteField(),
        middleName: middleName.trim() ? middleName.trim().slice(0, 60) : deleteField(),
        lastName: lastName.trim() ? lastName.trim().slice(0, 60) : deleteField(),
        updatedAt: now,
      };
      await setDoc(doc(db, 'users_public', currentUser.uid), payload, { merge: true });
      const updated: UserPublic = {
        ...currentUser,
        displayName: dn.slice(0, 100),
        displayNameIsCustom: true,
        ...(salutation ? { salutation } : { salutation: undefined }),
        ...(salutation === 'อื่นๆ' && customSalutation.trim()
          ? { customSalutation: customSalutation.trim().slice(0, 20) }
          : { customSalutation: undefined }),
        ...(firstName.trim() ? { firstName: firstName.trim().slice(0, 60) } : { firstName: undefined }),
        ...(middleName.trim() ? { middleName: middleName.trim().slice(0, 60) } : { middleName: undefined }),
        ...(lastName.trim() ? { lastName: lastName.trim().slice(0, 60) } : { lastName: undefined }),
        updatedAt: now,
      };
      onUserUpdated?.(updated);
      setEditSection(null);
      showSuccess('บันทึกข้อมูลส่วนตัวเรียบร้อยแล้ว');
    } catch (err) {
      showError(errText(err, 'บันทึกข้อมูลส่วนตัวไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    const phoneClean = phone.trim();
    if (phoneClean) {
      const digits = phoneClean.replace(/\D/g, '');
      if (digits.length < 9 || digits.length > 15) {
        showError('เบอร์โทรศัพท์ต้องมีตัวเลข 9–15 หลัก');
        return;
      }
    }
    const emailClean = contactEmail.trim();
    if (emailClean && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailClean)) {
      showError('อีเมลสำหรับติดต่อไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง');
      return;
    }
    if (lineContactId.trim().includes(' ')) {
      showError('LINE ID สำหรับติดต่อต้องไม่มีช่องว่าง');
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      await savePrivatePatch({
        phone: phoneClean ? phoneClean.slice(0, 32) : deleteField(),
        lineContactId: lineContactId.trim() ? lineContactId.trim().slice(0, 128) : deleteField(),
        contactEmail: emailClean ? emailClean.slice(0, 160) : deleteField(),
      });
      setEditSection(null);
      showSuccess('บันทึกข้อมูลติดต่อเรียบร้อยแล้ว');
    } catch (err) {
      showError(errText(err, 'บันทึกข้อมูลติดต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'));
    } finally {
      setBusy(false);
    }
  };

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const url = await uploadAvatarImage(file);
      const now = new Date().toISOString();
      await setDoc(
        doc(db, 'users_public', currentUser.uid),
        stripUndefined({ photoURL: url.slice(0, 500), photoIsCustom: true, updatedAt: now } as Record<string, unknown>),
        { merge: true }
      );
      onUserUpdated?.({ ...currentUser, photoURL: url.slice(0, 500), photoIsCustom: true, updatedAt: now });
      setEditSection(null);
      showSuccess('เปลี่ยนรูปโปรไฟล์เรียบร้อยแล้ว');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'เปลี่ยนรูปโปรไฟล์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setBusy(false);
    }
  };

  const handleRemovePhoto = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const now = new Date().toISOString();
      await setDoc(
        doc(db, 'users_public', currentUser.uid),
        { photoURL: deleteField(), photoIsCustom: true, updatedAt: now },
        { merge: true }
      );
      const updated = { ...currentUser, photoIsCustom: true, updatedAt: now } as UserPublic;
      delete updated.photoURL;
      onUserUpdated?.(updated);
      setEditSection(null);
      showSuccess('ลบรูปโปรไฟล์เรียบร้อยแล้ว');
    } catch (err) {
      showError(errText(err, 'ลบรูปโปรไฟล์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveNotifications = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      await savePrivatePatch({
        notifyOnRegistration,
        notifyOnCancellation,
        notifyBeforeEvent,
      });
      setEditSection(null);
      showSuccess('บันทึกการตั้งค่าการแจ้งเตือนเรียบร้อยแล้ว');
    } catch (err) {
      showError(errText(err, 'บันทึกการแจ้งเตือนไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'));
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptPdpa = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const now = new Date().toISOString();
      await savePrivatePatch({
        pdpaAccepted: true,
        pdpaVersion: PDPA_CONSENT_VERSION,
        pdpaAcceptedAt: now,
      });
      showSuccess(`ยินยอมตามนโยบายความเป็นส่วนตัว (เวอร์ชัน ${PDPA_CONSENT_VERSION}) เรียบร้อยแล้ว`);
    } catch (err) {
      showError(errText(err, 'บันทึกความยินยอมไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'));
    } finally {
      setBusy(false);
    }
  };

  const handleWithdrawPdpa = async () => {
    if (!confirmWithdrawPdpa) {
      setConfirmWithdrawPdpa(true);
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      await savePrivatePatch({ pdpaAccepted: false });
      setConfirmWithdrawPdpa(false);
      showSuccess('ถอนความยินยอมเรียบร้อยแล้ว ระบบจะขอความยินยอมใหม่ก่อนลงทะเบียนกิจกรรมครั้งต่อไป');
    } catch (err) {
      showError(errText(err, 'ถอนความยินยอมไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'));
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadMyData = () => {
    const payload = {
      ส่งออกเมื่อ: new Date().toISOString(),
      ข้อมูลส่วนตัว: currentUser,
      ข้อมูลติดต่อและความยินยอม: privateData,
      อีเมลที่ใช้เข้าสู่ระบบ: loginEmail,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'change-makers-my-data.json';
    a.click();
    URL.revokeObjectURL(url);
    showSuccess('ดาวน์โหลดข้อมูลของฉันเรียบร้อยแล้ว');
  };

  const pdpaAccepted = privateLoaded && privateData?.pdpaAccepted === true && privateData?.pdpaVersion === PDPA_CONSENT_VERSION;
  const fullName = fullNameOf(currentUser);
  const initials = (currentUser.displayName || '?').trim().charAt(0).toUpperCase() || '?';

  const sectionCard =
    'rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/60';
  const sectionTitle = 'flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-modal-title"
        className="max-h-[92vh] w-full space-y-4 overflow-y-auto rounded-t-3xl border border-slate-200 bg-white p-5 sm:max-w-lg sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mx-auto h-1 w-10 rounded-full bg-slate-300 sm:hidden dark:bg-slate-700" />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="profile-modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              ตั้งค่าโปรไฟล์ของฉัน
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              แก้ไขข้อมูลของท่านได้ที่นี่ โดยไม่ต้องเปลี่ยนหน้าจอ
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างตั้งค่าโปรไฟล์"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex items-center gap-3 rounded-2xl border border-slate-200 p-3 dark:border-slate-700">
          {currentUser.photoURL ? (
            <img src={currentUser.photoURL} alt={currentUser.displayName} referrerPolicy="no-referrer" className="h-12 w-12 rounded-full object-cover" />
          ) : (
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-600 text-base font-bold text-white">{initials}</span>
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{currentUser.displayName}</p>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {roleLabel} · เข้าสู่ระบบด้วย{authProviderLabel}
              {loginEmail ? ` · ${loginEmail}` : ''}
            </p>
          </div>
        </div>

        {statusMsg && (
          <p
            role="status"
            className={
              statusKind === 'success'
                ? 'rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-600 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
            }
          >
            {statusMsg}
          </p>
        )}

        {/* ข้อมูลส่วนตัว */}
        <section className={sectionCard} aria-label="ข้อมูลส่วนตัว">
          <div className="flex items-center justify-between gap-2">
            <h3 className={sectionTitle}>
              <User className="h-4 w-4 text-blue-600" /> ข้อมูลส่วนตัว
            </h3>
            {editSection !== 'personal' && (
              <button type="button" onClick={() => { setEditSection('personal'); setStatusMsg(null); }} className={secondaryBtnCls}>
                แก้ไขข้อมูลส่วนตัว
              </button>
            )}
          </div>
          {editSection === 'personal' ? (
            <form onSubmit={(e) => void handleSavePersonal(e)} className="mt-3 space-y-3">
              <div>
                <label htmlFor="profile-salutation" className={labelCls}>คำนำหน้าชื่อ</label>
                <select id="profile-salutation" value={salutation} onChange={(e) => setSalutation(e.target.value)} className={inputCls}>
                  {SALUTATIONS.map((s) => (
                    <option key={s || 'empty'} value={s}>{s || '— ไม่ระบุ —'}</option>
                  ))}
                </select>
              </div>
              {salutation === 'อื่นๆ' && (
                <div>
                  <label htmlFor="profile-custom-salutation" className={labelCls}>คำนำหน้าชื่ออื่นๆ โปรดระบุ *</label>
                  <input id="profile-custom-salutation" type="text" maxLength={20} value={customSalutation} onChange={(e) => setCustomSalutation(e.target.value)} placeholder="เช่น ดร." className={inputCls} />
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="profile-first-name" className={labelCls}>ชื่อ</label>
                  <input id="profile-first-name" type="text" maxLength={60} value={firstName} onChange={(e) => setFirstName(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label htmlFor="profile-middle-name" className={labelCls}>ชื่อกลาง</label>
                  <input id="profile-middle-name" type="text" maxLength={60} value={middleName} onChange={(e) => setMiddleName(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label htmlFor="profile-last-name" className={labelCls}>นามสกุล</label>
                  <input id="profile-last-name" type="text" maxLength={60} value={lastName} onChange={(e) => setLastName(e.target.value)} className={inputCls} />
                </div>
              </div>
              <div>
                <label htmlFor="profile-display-name" className={labelCls}>ชื่อที่แสดงในระบบ *</label>
                <input id="profile-display-name" type="text" required maxLength={100} value={displayName} onChange={(e) => setDisplayName(e.target.value)} className={inputCls} />
                <p className="mt-1 text-[11px] text-slate-500">ชื่อนี้จะแสดงในกระดานพูดคุย รายชื่อผู้ลงทะเบียน และการกล่าวถึง (@)</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy} className={primaryBtnCls}>{busy ? 'กำลังบันทึก...' : 'บันทึกข้อมูลส่วนตัว'}</button>
                <button type="button" disabled={busy} onClick={() => setEditSection(null)} className={secondaryBtnCls}>ยกเลิก</button>
              </div>
            </form>
          ) : (
            <dl className="mt-2 space-y-1 text-sm text-slate-700 dark:text-slate-200">
              <div className="flex flex-wrap gap-x-2"><dt className="text-slate-500">ชื่อ-นามสกุล:</dt><dd>{fullName || '— ยังไม่ได้กรอก —'}</dd></div>
              <div className="flex flex-wrap gap-x-2"><dt className="text-slate-500">ชื่อที่แสดงในระบบ:</dt><dd className="font-medium">{currentUser.displayName}</dd></div>
              {currentUser.department && (
                <div className="flex flex-wrap gap-x-2"><dt className="text-slate-500">หน่วยงาน/แผนก:</dt><dd>{currentUser.department}</dd></div>
              )}
            </dl>
          )}
        </section>

        {/* รูปโปรไฟล์ */}
        <section className={sectionCard} aria-label="รูปโปรไฟล์">
          <div className="flex items-center justify-between gap-2">
            <h3 className={sectionTitle}>
              <Camera className="h-4 w-4 text-blue-600" /> รูปโปรไฟล์
            </h3>
            {editSection !== 'photo' && (
              <button type="button" onClick={() => { setEditSection('photo'); setStatusMsg(null); }} className={secondaryBtnCls}>
                เปลี่ยนรูปโปรไฟล์
              </button>
            )}
          </div>
          {editSection === 'photo' ? (
            <div className="mt-3 space-y-3">
              <p className="text-xs text-slate-500">เลือกไฟล์รูปภาพ JPEG, PNG หรือ WebP จากเครื่องของท่าน ระบบจะย่อขนาดให้โดยอัตโนมัติ</p>
              <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,image/webp" aria-label="เลือกรูปโปรไฟล์จากเครื่อง" className="hidden" onChange={(e) => void handlePhotoSelected(e)} />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => photoInputRef.current?.click()} className={primaryBtnCls}>
                  {busy ? 'กำลังอัปโหลด...' : 'เลือกรูปจากเครื่อง'}
                </button>
                {currentUser.photoURL && (
                  <button type="button" disabled={busy} onClick={() => void handleRemovePhoto()} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-red-300 px-4 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-60 dark:border-red-900 dark:hover:bg-red-950/40">
                    <Trash2 className="h-4 w-4" /> ลบรูปโปรไฟล์
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => setEditSection(null)} className={secondaryBtnCls}>ยกเลิก</button>
              </div>
            </div>
          ) : (
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">
              {currentUser.photoURL ? 'ท่านมีรูปโปรไฟล์แสดงในระบบแล้ว' : 'ยังไม่มีรูปโปรไฟล์ ระบบแสดงอักษรย่อชื่อแทน'}
            </p>
          )}
        </section>

        {/* ข้อมูลติดต่อ */}
        <section className={sectionCard} aria-label="ข้อมูลติดต่อ">
          <div className="flex items-center justify-between gap-2">
            <h3 className={sectionTitle}>
              <Phone className="h-4 w-4 text-blue-600" /> ข้อมูลติดต่อ
            </h3>
            {editSection !== 'contact' && (
              <button type="button" onClick={() => { setEditSection('contact'); setStatusMsg(null); }} className={secondaryBtnCls}>
                แก้ไขข้อมูลติดต่อ
              </button>
            )}
          </div>
          {editSection === 'contact' ? (
            <form onSubmit={(e) => void handleSaveContact(e)} className="mt-3 space-y-3">
              <div>
                <label htmlFor="profile-phone" className={labelCls}>เบอร์โทรศัพท์</label>
                <input id="profile-phone" type="tel" inputMode="tel" maxLength={32} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="เช่น 0812345678" className={inputCls} />
              </div>
              <div>
                <label htmlFor="profile-line-id" className={labelCls}>LINE ID สำหรับติดต่อ</label>
                <input id="profile-line-id" type="text" maxLength={128} value={lineContactId} onChange={(e) => setLineContactId(e.target.value)} placeholder="เช่น @yourlineid" className={inputCls} />
              </div>
              <div>
                <label htmlFor="profile-contact-email" className={labelCls}>อีเมลสำหรับติดต่อ</label>
                <input id="profile-contact-email" type="email" maxLength={160} value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="name@example.com" className={inputCls} />
                <p className="mt-1 text-[11px] text-slate-500">อีเมลนี้แยกจากอีเมลที่ใช้เข้าสู่ระบบ{loginEmail ? ` (${loginEmail})` : ''} ข้อมูลติดต่อเห็นเฉพาะท่านและผู้ดูแลระบบ</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy} className={primaryBtnCls}>{busy ? 'กำลังบันทึก...' : 'บันทึกข้อมูลติดต่อ'}</button>
                <button type="button" disabled={busy} onClick={() => setEditSection(null)} className={secondaryBtnCls}>ยกเลิก</button>
              </div>
            </form>
          ) : !privateLoaded ? (
            <p className="mt-2 text-sm text-slate-500">กำลังโหลดข้อมูลติดต่อ...</p>
          ) : (
            <dl className="mt-2 space-y-1 text-sm text-slate-700 dark:text-slate-200">
              <div className="flex flex-wrap gap-x-2"><dt className="text-slate-500">เบอร์โทรศัพท์:</dt><dd>{privateData?.phone || '— ยังไม่ได้กรอก —'}</dd></div>
              <div className="flex flex-wrap gap-x-2"><dt className="text-slate-500">LINE ID:</dt><dd>{privateData?.lineContactId || '— ยังไม่ได้กรอก —'}</dd></div>
              <div className="flex flex-wrap gap-x-2"><dt className="text-slate-500">อีเมลสำหรับติดต่อ:</dt><dd>{privateData?.contactEmail || privateData?.email || '— ยังไม่ได้กรอก —'}</dd></div>
            </dl>
          )}
        </section>

        {/* ปฏิทินและไฟล์ Google: Phase 2/3 supply sections via children */}
        {children}

        {/* การแจ้งเตือน */}
        <section className={sectionCard} aria-label="การแจ้งเตือน">
          <div className="flex items-center justify-between gap-2">
            <h3 className={sectionTitle}>
              <Bell className="h-4 w-4 text-blue-600" /> การแจ้งเตือน
            </h3>
            {editSection !== 'notifications' && (
              <button type="button" onClick={() => { setEditSection('notifications'); setStatusMsg(null); }} className={secondaryBtnCls}>
                แก้ไขการแจ้งเตือน
              </button>
            )}
          </div>
          {editSection === 'notifications' ? (
            <form onSubmit={(e) => void handleSaveNotifications(e)} className="mt-3 space-y-2">
              {[
                { label: 'แจ้งเตือนเมื่อลงทะเบียนสำเร็จ', value: notifyOnRegistration, set: setNotifyOnRegistration },
                { label: 'แจ้งเตือนเมื่อกิจกรรมถูกยกเลิกหรือมีการเปลี่ยนแปลง', value: notifyOnCancellation, set: setNotifyOnCancellation },
                { label: 'เตือนก่อนถึงวันกิจกรรม', value: notifyBeforeEvent, set: setNotifyBeforeEvent },
              ].map((row) => (
                <label key={row.label} className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                  <input type="checkbox" checked={row.value} onChange={(e) => row.set(e.target.checked)} className="h-5 w-5 shrink-0" />
                  {row.label}
                </label>
              ))}
              <p className="text-[11px] text-slate-500">ขณะนี้ระบบบันทึกค่าที่ท่านเลือกไว้ก่อน การส่งอีเมลแจ้งเตือนจริงจะเปิดใช้ในขั้นตอนถัดไป</p>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy} className={primaryBtnCls}>{busy ? 'กำลังบันทึก...' : 'บันทึกการแจ้งเตือน'}</button>
                <button type="button" disabled={busy} onClick={() => setEditSection(null)} className={secondaryBtnCls}>ยกเลิก</button>
              </div>
            </form>
          ) : (
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">
              ลงทะเบียนสำเร็จ: {notifyOnRegistration ? 'เปิด' : 'ปิด'} · ยกเลิก/เปลี่ยนแปลง: {notifyOnCancellation ? 'เปิด' : 'ปิด'} · เตือนก่อนงาน: {notifyBeforeEvent ? 'เปิด' : 'ปิด'}
            </p>
          )}
        </section>

        {/* ความเป็นส่วนตัวและความยินยอม */}
        <section className={sectionCard} aria-label="ความเป็นส่วนตัวและความยินยอม">
          <div className="flex items-center justify-between gap-2">
            <h3 className={sectionTitle}>
              <ShieldCheck className="h-4 w-4 text-blue-600" /> ความเป็นส่วนตัวและความยินยอม (PDPA)
            </h3>
            {editSection !== 'privacy' && (
              <button type="button" onClick={() => { setEditSection('privacy'); setStatusMsg(null); setConfirmWithdrawPdpa(false); }} className={secondaryBtnCls}>
                จัดการความยินยอม
              </button>
            )}
          </div>
          {!privateLoaded ? (
            <p className="mt-2 text-sm text-slate-500">กำลังโหลดสถานะความยินยอม...</p>
          ) : pdpaAccepted ? (
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">
              ยินยอมแล้ว (เวอร์ชัน {privateData?.pdpaVersion})
              {privateData?.pdpaAcceptedAt ? ` เมื่อ ${formatDateTimeDDMMYYYY(privateData.pdpaAcceptedAt)}` : ''}
            </p>
          ) : (
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">ยังไม่ได้ให้ความยินยอมตามนโยบายความเป็นส่วนตัวเวอร์ชันปัจจุบัน</p>
          )}
          {editSection === 'privacy' && (
            <div className="mt-3 space-y-3">
              {!pdpaAccepted ? (
                <button type="button" disabled={busy} onClick={() => void handleAcceptPdpa()} className={primaryBtnCls}>
                  {busy ? 'กำลังบันทึก...' : 'ยินยอมตามนโยบายความเป็นส่วนตัว'}
                </button>
              ) : confirmWithdrawPdpa ? (
                <div className="space-y-2">
                  <p className="text-sm text-red-600">ท่านแน่ใจหรือไม่? การถอนความยินยอมอาจทำให้ต้องยินยอมใหม่ก่อนลงทะเบียนกิจกรรม</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => void handleWithdrawPdpa()} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60">
                      {busy ? 'กำลังบันทึก...' : 'ยืนยันถอนความยินยอม'}
                    </button>
                    <button type="button" disabled={busy} onClick={() => setConfirmWithdrawPdpa(false)} className={secondaryBtnCls}>ยกเลิก</button>
                  </div>
                </div>
              ) : (
                <button type="button" disabled={busy} onClick={() => void handleWithdrawPdpa()} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-red-300 px-4 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-60 dark:border-red-900 dark:hover:bg-red-950/40">
                  ถอนความยินยอม
                </button>
              )}
              <button type="button" disabled={busy} onClick={() => setEditSection(null)} className={secondaryBtnCls}>ปิดหมวดนี้</button>
            </div>
          )}
          <div className="mt-3 space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
            <button type="button" onClick={handleDownloadMyData} className={secondaryBtnCls}>
              <Download className="h-4 w-4" /> ดาวน์โหลดข้อมูลของฉัน (JSON)
            </button>
            <p className="text-[11px] leading-relaxed text-slate-500">
              ต้องการลบบัญชีหรือข้อสงสัยเรื่องข้อมูลส่วนตัว กรุณาติดต่อผู้ดูแลระบบ
              {isOrgMember ? ' ผ่านหัวหน้าองค์กรของท่าน' : 'ผ่านหน้าเข้าสู่ระบบ'} เพื่อดำเนินการให้ปลอดภัย
            </p>
          </div>
        </section>

        {/* ตัวเลือกด่วน */}
        <section className={sectionCard} aria-label="ตัวเลือกด่วน">
          <h3 className={sectionTitle}>
            <CalendarDays className="h-4 w-4 text-blue-600" /> ตัวเลือกด่วน
          </h3>
          <div className="mt-3 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => { onClose(); onNavigateMyEvents(); }}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
            >
              <HardDrive className="h-4 w-4" /> บัตรกิจกรรมของฉัน
            </button>
            <button type="button" onClick={onToggleDarkMode} className={secondaryBtnCls}>
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              {darkMode ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดสีเข้ม'}
            </button>
            <button type="button" onClick={() => { onClose(); onSignOut(); }} className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-red-300 px-4 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950/40">
              ออกจากระบบ
            </button>
          </div>
        </section>

        <button type="button" onClick={onClose} className={`${secondaryBtnCls} w-full`}>
          ปิดหน้าต่างนี้
        </button>
      </div>
    </div>
  );
};
