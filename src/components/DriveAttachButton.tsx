import React, { useRef, useState } from 'react';
import { HardDrive, ImagePlus, Search, Upload, X } from 'lucide-react';
import {
  DRIVE_READ_SCOPES,
  DRIVE_SCOPES,
  downloadDriveFile,
  driveViewUrl,
  ensureDriveFolderForUser,
  friendlyGoogleError,
  listDriveFiles,
  requestGoogleTokenWithConsent,
  uploadFileToDriveFolder,
  type DriveFileSummary,
} from '../lib/googleClient';
import { uploadMediaImage } from '../lib/mediaClient';
import type { DriveAttachmentRef } from '../types';

export interface DriveAttachButtonProps {
  uid: string | null;
  isOrgMember: boolean;
  /** Org whose system media library receives a copy of picked images. */
  orgId?: string;
  label?: string;
  /** 'image' = pictures only (covers/inline); 'any' = images too, documents go to onSelectAttachment. */
  kind?: 'image' | 'any';
  compact?: boolean;
  disabled?: boolean;
  onSelectImage?: (imageUrl: string, attachment: DriveAttachmentRef) => void | Promise<void>;
  onSelectAttachment?: (attachment: DriveAttachmentRef) => void;
  className?: string;
}

const MAX_DRIVE_UPLOAD_BYTES = 20 * 1024 * 1024;
const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

const triggerCls =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200';
const primaryCls =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60';

/**
 * Org Members attach button backed by the user's own Google Drive.
 * The Drive consent screen is asked only when the popup action is pressed
 * (at the moment of use), never on page load. Images are additionally
 * copied into the system media library so every reader can see them;
 * documents are referenced by their Drive link.
 */
export const DriveAttachButton: React.FC<DriveAttachButtonProps> = ({
  uid,
  isOrgMember,
  orgId,
  label = 'แนบไฟล์จาก Google Drive',
  kind = 'any',
  compact = false,
  disabled = false,
  onSelectImage,
  onSelectAttachment,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<DriveFileSummary[] | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [popupError, setPopupError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!uid || !isOrgMember) return null;

  const showError = (err: unknown) => {
    const text = friendlyGoogleError(err);
    setPopupError(text);
    setStatus({ kind: 'error', text });
  };

  const finishWith = async (ok: () => void | Promise<void>, fileName: string) => {
    await ok();
    setStatus({ kind: 'success', text: `แนบไฟล์ “${fileName}” จาก Google Drive เรียบร้อยแล้ว` });
    setPopupError(null);
    setOpen(false);
    setFiles(null);
    setQuery('');
  };

  const deliverImageOrAttachment = async (att: DriveAttachmentRef, imageFile: File) => {
    const isImage = IMAGE_MIMES.includes(imageFile.type || att.mimeType || '');
    if (isImage && orgId && onSelectImage) {
      const url = await uploadMediaImage({ orgId, file: imageFile, mode: 'inline' });
      await onSelectImage(url, att);
    } else if (onSelectAttachment) {
      onSelectAttachment(att);
    } else if (onSelectImage && isImage && orgId) {
      const url = await uploadMediaImage({ orgId, file: imageFile, mode: 'inline' });
      await onSelectImage(url, att);
    } else {
      throw new Error('ไฟล์นี้ยังแนบเข้าเนื้อหาไม่ได้ กรุณาลองเลือกรูปภาพอีกครั้ง');
    }
  };

  const handleLocalFile = async (file: File | undefined) => {
    if (!file || busy) return;
    setPopupError(null);
    setStatus(null);
    if (file.size > MAX_DRIVE_UPLOAD_BYTES) {
      showError(new Error('ไฟล์มีขนาดใหญ่เกิน 20 MB กรุณาเลือกไฟล์ที่เล็กลง'));
      return;
    }
    if (kind === 'image' && !IMAGE_MIMES.includes(file.type)) {
      showError(new Error('รองรับเฉพาะรูป JPEG, PNG หรือ WebP เท่านั้น'));
      return;
    }
    setBusy(true);
    try {
      const token = await requestGoogleTokenWithConsent(DRIVE_SCOPES);
      const folder = await ensureDriveFolderForUser(uid, token);
      const fileId = await uploadFileToDriveFolder(token, folder.id, file.name, file, file.type || 'application/octet-stream');
      const att: DriveAttachmentRef = {
        fileId,
        name: file.name,
        mimeType: file.type || undefined,
        url: driveViewUrl(fileId),
      };
      await finishWith(() => deliverImageOrAttachment(att, file), file.name);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleLoadFiles = async () => {
    if (busy) return;
    setPopupError(null);
    setStatus(null);
    setBusy(true);
    try {
      const token = await requestGoogleTokenWithConsent(DRIVE_READ_SCOPES);
      const list = await listDriveFiles(token, { imageOnly: kind === 'image' });
      setFiles(list);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const handlePick = async (file: DriveFileSummary) => {
    if (busy) return;
    setPopupError(null);
    setStatus(null);
    setBusy(true);
    try {
      const att: DriveAttachmentRef = {
        fileId: file.id,
        name: file.name,
        mimeType: file.mimeType,
        url: file.webViewLink && file.webViewLink.startsWith('https://') ? file.webViewLink : driveViewUrl(file.id),
      };
      const isImage = Boolean(file.mimeType && IMAGE_MIMES.includes(file.mimeType));
      if (isImage && orgId && onSelectImage) {
        const token = await requestGoogleTokenWithConsent(DRIVE_READ_SCOPES);
        const blob = await downloadDriveFile(token, file.id);
        const imageFile = new File([blob], file.name, { type: file.mimeType || blob.type || 'image/jpeg' });
        await finishWith(() => deliverImageOrAttachment(att, imageFile), file.name);
      } else if (onSelectAttachment) {
        await finishWith(() => onSelectAttachment(att), file.name);
      } else {
        showError(new Error('ไฟล์นี้ยังแนบเข้าเนื้อหาไม่ได้ กรุณาลองเลือกรูปภาพอีกครั้ง'));
      }
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const visibleFiles = (files || []).filter((f) =>
    f.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <span className={`inline-flex flex-col gap-1.5 ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setPopupError(null);
          setOpen(true);
        }}
        className={compact ? `${triggerCls} min-w-[44px] px-2` : triggerCls}
        aria-label={label}
        title={label}
      >
        <HardDrive className="h-4 w-4 shrink-0" />
        {!compact && label}
      </button>

      {status && (
        <span
          role="status"
          className={
            status.kind === 'success'
              ? 'text-xs font-medium text-emerald-700 dark:text-emerald-400'
              : 'text-xs font-medium text-rose-600 dark:text-rose-400'
          }
        >
          {status.text}
        </span>
      )}

      {open && (
        <span className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-3 sm:items-center">
          <span
            role="dialog"
            aria-modal="true"
            aria-label="แนบไฟล์จาก Google Drive"
            className="block max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-4 shadow-xl dark:bg-slate-900"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
                <HardDrive className="h-5 w-5 text-blue-600" /> แนบไฟล์จาก Google Drive ของฉัน
              </span>
              <button
                type="button"
                aria-label="ปิดหน้าต่างแนบไฟล์"
                disabled={busy}
                onClick={() => setOpen(false)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </span>

            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              สำหรับสมาชิกองค์กร (Org Members) เท่านั้น ระบบจะขออนุญาตเข้าถึง Google Drive
              เฉพาะตอนท่านกดใช้งาน ไฟล์รูปภาพจะถูกสำเนาเข้าระบบเพื่อให้ผู้อ่านทุกคนเห็นได้
              ส่วนเอกสารจะแนบเป็นลิงก์ไปยังไฟล์ใน Drive ของท่าน
              ผู้อื่นจะเปิดเอกสารได้ตามสิทธิ์แชร์ไฟล์นั้นใน Google Drive
            </p>

            {popupError && (
              <p role="status" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {popupError}
              </p>
            )}

            <span className="mt-4 block rounded-xl border border-slate-200 p-3 dark:border-slate-700">
              <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                อัปโหลดไฟล์จากเครื่องนี้ขึ้น Drive ของฉัน
              </span>
              <p className="mt-1 text-xs text-slate-500">ไฟล์จะถูกเก็บในโฟลเดอร์ “Change makers” ใน Google Drive ของท่าน</p>
              <label className={`${primaryCls} mt-3 w-full ${busy ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
                <Upload className="h-4 w-4" />
                {busy ? 'กำลังดำเนินการ...' : 'เลือกไฟล์จากเครื่องนี้'}
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  disabled={busy}
                  accept={kind === 'image' ? 'image/jpeg,image/png,image/webp' : 'image/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt'}
                  onChange={(e) => void handleLocalFile(e.target.files?.[0])}
                />
              </label>
            </span>

            <span className="mt-3 block rounded-xl border border-slate-200 p-3 dark:border-slate-700">
              <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                เลือกไฟล์ที่มีอยู่แล้วใน Drive ของฉัน
              </span>
              {files === null ? (
                <button type="button" disabled={busy} onClick={() => void handleLoadFiles()} className={`${primaryCls} mt-3 w-full`}>
                  <Search className="h-4 w-4" />
                  {busy ? 'กำลังโหลดรายการไฟล์...' : 'โหลดรายการไฟล์จาก Drive ของฉัน'}
                </button>
              ) : (
                <span className="mt-3 block space-y-2">
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="ค้นหาชื่อไฟล์..."
                    aria-label="ค้นหาชื่อไฟล์ใน Drive"
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                  {visibleFiles.length === 0 ? (
                    <p className="text-sm text-slate-500">ไม่พบไฟล์ที่ตรงกับการค้นหา</p>
                  ) : (
                    visibleFiles.map((f) => (
                      <span key={f.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700">
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-slate-900 dark:text-slate-100">{f.name}</span>
                          <span className="block text-xs text-slate-500">
                            {f.mimeType?.startsWith('image/') ? 'รูปภาพ' : 'เอกสาร/ไฟล์'}
                            {f.size ? ` · ${(Number(f.size) / 1024).toLocaleString(undefined, { maximumFractionDigits: 0 })} KB` : ''}
                          </span>
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handlePick(f)}
                          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
                        >
                          <ImagePlus className="h-4 w-4" />
                          {busy ? 'กำลังแนบ...' : 'ใช้ไฟล์นี้'}
                        </button>
                      </span>
                    ))
                  )}
                </span>
              )}
            </span>
          </span>
        </span>
      )}
    </span>
  );
};
