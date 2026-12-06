import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ChevronRight,
  ExternalLink,
  File,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  LogOut,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  connectGoogleDrive,
  createDriveFolder,
  deleteDriveFile,
  disconnectGoogleDrive,
  getDriveAccessToken,
  initDriveAuth,
  listDriveFiles,
  renameDriveFile,
  uploadDriveFile,
  type DriveFileItem,
} from '../lib/googleDrive';
import { formatDateDDMMYYYY } from '../lib/dateFormat';
import { formatGoogleWorkspaceAuthError } from '../lib/googleWorkspace';

interface BreadcrumbNode {
  id: string;
  name: string;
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

function formatFileSize(bytesStr?: string): string {
  if (!bytesStr) return '-';
  const bytes = Number(bytesStr);
  if (!Number.isFinite(bytes) || bytes <= 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DriveWorkspace: React.FC = () => {
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [needsAuth, setNeedsAuth] = useState(() => !getDriveAccessToken());
  const [connecting, setConnecting] = useState(false);

  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbNode[]>([
    { id: 'root', name: 'My Drive' },
  ]);

  const [newFolderName, setNewFolderName] = useState('');
  const [showFolderForm, setShowFolderForm] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Mandatory explicit confirmation state for mutating/destructive actions
  const [pendingDeleteFile, setPendingDeleteFile] = useState<DriveFileItem | null>(null);
  const [pendingRenameFile, setPendingRenameFile] = useState<DriveFileItem | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [mutationBusy, setMutationBusy] = useState(false);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1];

  const loadFiles = useCallback(
    async (folderId?: string, search?: string) => {
      if (!getDriveAccessToken()) {
        setNeedsAuth(true);
        return;
      }
      setLoadingFiles(true);
      setErrorMsg('');
      try {
        const list = await listDriveFiles({
          folderId: search?.trim() ? undefined : folderId || currentFolder.id,
          search,
        });
        setFiles(list);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'ไม่สามารถโหลดรายการไฟล์ได้';
        if (msg === 'SESSION_EXPIRED') {
          setNeedsAuth(true);
          setFiles([]);
        } else {
          setErrorMsg(msg);
        }
      } finally {
        setLoadingFiles(false);
      }
    },
    [currentFolder.id]
  );

  useEffect(() => {
    const unsub = initDriveAuth(
      (user) => {
        setDriveUser(user);
        setNeedsAuth(false);
      },
      () => {
        if (!getDriveAccessToken()) {
          setDriveUser(null);
          setNeedsAuth(true);
        }
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!needsAuth && getDriveAccessToken()) {
      void loadFiles(currentFolder.id, searchText);
    }
  }, [needsAuth, currentFolder.id, loadFiles]);

  const handleConnect = async () => {
    setConnecting(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const { user } = await connectGoogleDrive();
      setDriveUser(user);
      setNeedsAuth(false);
      await loadFiles(currentFolder.id, searchText);
    } catch (err) {
      setErrorMsg(formatGoogleWorkspaceAuthError(err, 'Google Drive'));
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    await disconnectGoogleDrive();
    setDriveUser(null);
    setFiles([]);
    setNeedsAuth(true);
    setStatusMsg('');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void loadFiles(currentFolder.id, searchText);
  };

  const handleOpenFolder = (folder: DriveFileItem) => {
    setSearchText('');
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const handleBreadcrumbClick = (index: number) => {
    setSearchText('');
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setErrorMsg('');
    setStatusMsg('');
    try {
      const created = await createDriveFolder(newFolderName.trim(), currentFolder.id);
      setNewFolderName('');
      setShowFolderForm(false);
      setStatusMsg(`สร้างโฟลเดอร์ "${created.name}" ใน Google Drive แล้ว`);
      await loadFiles(currentFolder.id, searchText);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'สร้างโฟลเดอร์ไม่สำเร็จ');
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const uploaded = await uploadDriveFile(file, currentFolder.id);
      setStatusMsg(`อัปโหลดไฟล์ "${uploaded.name}" เข้า Google Drive สำเร็จ`);
      await loadFiles(currentFolder.id, searchText);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'อัปโหลดไฟล์ไม่สำเร็จ');
    } finally {
      setUploading(false);
    }
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingRenameFile || !renameDraft.trim()) return;
    setMutationBusy(true);
    setErrorMsg('');
    try {
      const updated = await renameDriveFile(pendingRenameFile.id, renameDraft.trim());
      setStatusMsg(`เปลี่ยนชื่อไฟล์เป็น "${updated.name}" สำเร็จ`);
      setPendingRenameFile(null);
      setRenameDraft('');
      await loadFiles(currentFolder.id, searchText);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'เปลี่ยนชื่อไฟล์ไม่สำเร็จ');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteFile) return;
    setMutationBusy(true);
    setErrorMsg('');
    try {
      await deleteDriveFile(pendingDeleteFile.id);
      setStatusMsg(`ลบไฟล์ "${pendingDeleteFile.name}" ออกจาก Google Drive แล้ว`);
      setPendingDeleteFile(null);
      await loadFiles(currentFolder.id, searchText);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ลบไฟล์ไม่สำเร็จ');
    } finally {
      setMutationBusy(false);
    }
  };

  const renderFileIcon = (mimeType: string) => {
    if (mimeType === 'application/vnd.google-apps.folder') {
      return <Folder className="w-4 h-4 text-amber-500 shrink-0" />;
    }
    if (mimeType.includes('spreadsheet') || mimeType.includes('excel')) {
      return <FileSpreadsheet className="w-4 h-4 text-teal-600 shrink-0" />;
    }
    if (mimeType.startsWith('image/')) {
      return <ImageIcon className="w-4 h-4 text-blue-500 shrink-0" />;
    }
    if (mimeType.includes('document') || mimeType.includes('pdf') || mimeType.includes('text')) {
      return <FileText className="w-4 h-4 text-blue-600 shrink-0" />;
    }
    return <File className="w-4 h-4 text-slate-500 shrink-0" />;
  };

  if (needsAuth) {
    return (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-5">
        <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 flex items-center justify-center mx-auto">
          <HardDrive className="w-6 h-6" />
        </div>
        <div className="max-w-md mx-auto space-y-2">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            เชื่อมต่อ Google Drive ในเว็บบริหารกลุ่ม (Org)
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            เปิดดู ค้นหา อัปโหลด และจัดการเอกสารโครงการของทีมจาก Google Drive ได้โดยตรงในพื้นที่ทำงานเว็บบริหารกลุ่ม (Org)
            (สิทธิ์จะถูกขอเฉพาะเมื่อคุณอนุญาตเท่านั้น)
          </p>
        </div>

        {errorMsg && (
          <p className="max-w-md mx-auto text-xs text-red-600 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-3">
            {errorMsg}
          </p>
        )}

        {/* Official Google Sign-In Button Style */}
        <div className="flex justify-center">
          <button
            type="button"
            disabled={connecting}
            onClick={() => void handleConnect()}
            className="gsi-material-button inline-flex items-center justify-center gap-3 min-h-[44px] px-5 py-2.5 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-medium shadow-sm hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 transition-colors"
          >
            <span className="w-5 h-5 inline-block shrink-0" aria-hidden="true">
              <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" className="block w-full h-full">
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
            </span>
            <span>{connecting ? 'กำลังเชื่อมต่อ...' : 'Sign in with Google'}</span>
          </button>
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
            <HardDrive className="w-5 h-5 text-blue-600 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                เอกสารโครงการใน Google Drive
              </h2>
              {driveUser && (
                <p className="text-xs text-slate-500">
                  เชื่อมต่อแล้ว: {driveUser.displayName || driveUser.email}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadFiles(currentFolder.id, searchText)}
              className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap active:scale-[0.98] transition-transform duration-150"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
              รีเฟรช
            </button>
            <button
              type="button"
              onClick={() => setShowFolderForm((v) => !v)}
              className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap active:scale-[0.98] transition-transform duration-150"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              สร้างโฟลเดอร์
            </button>
            <label className="min-h-[44px] sm:min-h-[40px] px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap active:scale-[0.98] transition-transform duration-150">
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'กำลังอัปโหลด...' : 'อัปโหลดไฟล์'}
              <input
                type="file"
                disabled={uploading}
                className="hidden"
                onChange={(e) => void handleUploadFile(e)}
              />
            </label>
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

        {/* Search + Breadcrumbs */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <nav className="flex flex-wrap items-center gap-1 text-xs">
            {breadcrumbs.map((node, idx) => (
              <React.Fragment key={node.id}>
                {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
                <button
                  type="button"
                  onClick={() => handleBreadcrumbClick(idx)}
                  className={`px-2 py-1 rounded-lg font-medium ${
                    idx === breadcrumbs.length - 1
                      ? 'text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {node.name}
                </button>
              </React.Fragment>
            ))}
          </nav>

          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 w-full sm:w-auto min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="ค้นหาชื่อไฟล์ใน Drive..."
                className="min-h-[44px] sm:min-h-[40px] pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 w-full sm:w-56 min-w-0"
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

        {showFolderForm && (
          <form onSubmit={handleCreateFolder} className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-2">
            <input
              type="text"
              required
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="ชื่อโฟลเดอร์ใหม่ใน Google Drive..."
              className="flex-1 min-w-0 px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <button
              type="submit"
              className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium whitespace-nowrap"
            >
              สร้างโฟลเดอร์
            </button>
          </form>
        )}
      </div>

      {statusMsg && (
        <p className="text-xs text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 rounded-xl p-3">
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <p className="text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-3">
          {errorMsg}
        </p>
      )}

      {/* Files List (Mobile Cards + Desktop Table) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
          {files.map((file) => {
            const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
            return (
              <div key={file.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    {isFolder ? (
                      <button
                        type="button"
                        onClick={() => handleOpenFolder(file)}
                        className="inline-flex items-center gap-2.5 font-medium text-sm text-slate-900 dark:text-slate-100 hover:text-blue-600 text-left break-words min-h-[44px]"
                      >
                        {renderFileIcon(file.mimeType)}
                        <span>{file.name}</span>
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-2.5 font-medium text-sm text-slate-900 dark:text-slate-100 break-words py-1">
                        {renderFileIcon(file.mimeType)}
                        <span>{file.name}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
                      <span className="font-mono-tabular">
                        {isFolder ? 'โฟลเดอร์' : formatFileSize(file.size)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {file.modifiedTime ? formatDateDDMMYYYY(file.modifiedTime) : '-'}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1.5 pt-1">
                  {isSafeExternalUrl(file.webViewLink) && (
                    <a
                      href={file.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      เปิด
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPendingRenameFile(file);
                      setRenameDraft(file.name);
                    }}
                    aria-label="เปลี่ยนชื่อไฟล์"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDeleteFile(file)}
                    aria-label="ลบไฟล์"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
          {!loadingFiles && files.length === 0 && (
            <p className="px-4 py-12 text-center text-xs text-slate-500">
              ไม่พบไฟล์ในโฟลเดอร์นี้
            </p>
          )}
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">ชื่อไฟล์ / โฟลเดอร์</th>
                <th className="px-4 py-3 font-medium">ขนาด</th>
                <th className="px-4 py-3 font-medium">แก้ไขล่าสุด</th>
                <th className="px-4 py-3 font-medium text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {files.map((file) => {
                const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
                return (
                  <tr key={file.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      {isFolder ? (
                        <button
                          type="button"
                          onClick={() => handleOpenFolder(file)}
                          className="inline-flex items-center gap-2.5 font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 text-left"
                        >
                          {renderFileIcon(file.mimeType)}
                          <span>{file.name}</span>
                        </button>
                      ) : (
                        <div className="inline-flex items-center gap-2.5 font-medium text-slate-900 dark:text-slate-100">
                          {renderFileIcon(file.mimeType)}
                          <span>{file.name}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs font-mono-tabular text-slate-500">
                      {isFolder ? 'โฟลเดอร์' : formatFileSize(file.size)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      <span className="font-mono-tabular">
                        {file.modifiedTime ? formatDateDDMMYYYY(file.modifiedTime) : '-'}
                      </span>
                      {file.lastModifyingUser?.displayName && (
                        <span className="ml-2 text-slate-400">
                          · {file.lastModifyingUser.displayName}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        {isSafeExternalUrl(file.webViewLink) && (
                          <a
                            href={file.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            เปิด
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setPendingRenameFile(file);
                            setRenameDraft(file.name);
                          }}
                          aria-label="เปลี่ยนชื่อไฟล์"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteFile(file)}
                          aria-label="ลบไฟล์"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loadingFiles && files.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-12 text-center text-xs text-slate-500">
                    ไม่พบไฟล์ในโฟลเดอร์นี้
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Explicit Confirmation Modal: Rename File */}
      {pendingRenameFile && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 min-w-0">
                ยืนยันการเปลี่ยนชื่อใน Google Drive
              </h3>
              <button
                type="button"
                onClick={() => setPendingRenameFile(null)}
                aria-label="ปิดหน้าต่างเปลี่ยนชื่อ"
                className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              ไฟล์เดิม: <span className="font-semibold break-all">{pendingRenameFile.name}</span>
            </p>
            <form onSubmit={handleConfirmRename} className="space-y-4">
              <input
                type="text"
                required
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingRenameFile(null)}
                  className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={mutationBusy}
                  className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 active:scale-[0.98] disabled:opacity-60 transition-all duration-150"
                >
                  {mutationBusy ? 'กำลังบันทึก...' : 'ยืนยันเปลี่ยนชื่อ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Explicit Confirmation Modal: Delete File */}
      {pendingDeleteFile && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  ยืนยันการลบไฟล์จาก Google Drive
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  คุณแน่ใจหรือไม่ว่าต้องการลบ{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100 break-all">
                    "{pendingDeleteFile.name}"
                  </span>{' '}
                  ออกจาก Google Drive? การดำเนินการนี้ไม่สามารถย้อนกลับได้
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingDeleteFile(null)}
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
                {mutationBusy ? 'กำลังลบ...' : 'ยืนยันลบไฟล์'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
