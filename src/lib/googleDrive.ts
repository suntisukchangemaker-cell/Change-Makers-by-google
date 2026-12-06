import {
  clearWorkspaceAccessToken,
  connectGoogleWorkspace,
  disconnectGoogleWorkspace,
  DRIVE_SCOPES,
  getWorkspaceAccessToken,
  hasFullWorkspaceScope,
  initWorkspaceAuth,
} from './googleWorkspace';

export { DRIVE_SCOPES };
export const initDriveAuth = (
  onAuthSuccess?: Parameters<typeof initWorkspaceAuth>[0],
  onAuthFailure?: Parameters<typeof initWorkspaceAuth>[1]
) =>
  initWorkspaceAuth(
    (user, token) => {
      if (hasFullWorkspaceScope()) {
        onAuthSuccess?.(user, token);
      } else {
        onAuthFailure?.();
      }
    },
    onAuthFailure
  );
export const connectGoogleDrive = () => connectGoogleWorkspace({ portalCalendarOnly: false });
export const getDriveAccessToken = (): string | null =>
  hasFullWorkspaceScope() ? getWorkspaceAccessToken() : null;
export const disconnectGoogleDrive = disconnectGoogleWorkspace;

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  iconLink?: string;
  parents?: string[];
  lastModifyingUser?: {
    displayName?: string;
    emailAddress?: string;
  };
}

function assertToken(): string {
  const token = getWorkspaceAccessToken();
  if (!token) {
    throw new Error('SESSION_EXPIRED');
  }
  return token;
}

export async function listDriveFiles(params: {
  folderId?: string;
  search?: string;
  pageSize?: number;
}): Promise<DriveFileItem[]> {
  const token = assertToken();
  const clauses = ['trashed = false'];
  if (params.folderId) {
    const safeFolderId = params.folderId.replace(/'/g, "\\'");
    clauses.push(`'${safeFolderId}' in parents`);
  }
  if (params.search?.trim()) {
    const safeSearch = params.search.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    clauses.push(`name contains '${safeSearch}'`);
  }

  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('q', clauses.join(' and '));
  url.searchParams.set('pageSize', String(params.pageSize || 50));
  url.searchParams.set('orderBy', 'folder,modifiedTime desc');
  url.searchParams.set(
    'fields',
    'files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink,parents,lastModifyingUser(displayName,emailAddress))'
  );

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`ไม่สามารถโหลดไฟล์จาก Google Drive (${res.status}): ${errText}`);
  }
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return data.files || [];
}

export async function createDriveFolder(
  name: string,
  parentId?: string
): Promise<DriveFileItem> {
  const token = assertToken();
  const body: Record<string, unknown> = {
    name: name.trim(),
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId && parentId !== 'root') {
    body.parents = [parentId];
  }

  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,modifiedTime,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(`ไม่สามารถสร้างโฟลเดอร์ได้ (${res.status})`);
  }
  return (await res.json()) as DriveFileItem;
}

export async function uploadDriveFile(
  file: File,
  parentId?: string
): Promise<DriveFileItem> {
  const token = assertToken();
  const metadata: Record<string, unknown> = {
    name: file.name,
  };
  if (parentId && parentId !== 'root') {
    metadata.parents = [parentId];
  }

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', file);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: form,
    }
  );
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(`อัปโหลดไฟล์เข้า Google Drive ไม่สำเร็จ (${res.status})`);
  }
  return (await res.json()) as DriveFileItem;
}

export async function renameDriveFile(
  fileId: string,
  newName: string
): Promise<DriveFileItem> {
  const token = assertToken();
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,modifiedTime,webViewLink`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: newName.trim() }),
    }
  );
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(`เปลี่ยนชื่อไฟล์ไม่สำเร็จ (${res.status})`);
  }
  return (await res.json()) as DriveFileItem;
}

export async function deleteDriveFile(fileId: string): Promise<void> {
  const token = assertToken();
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(`ลบไฟล์ไม่สำเร็จ (${res.status})`);
  }
}
