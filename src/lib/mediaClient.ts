import { getFirebaseIdToken } from './firebase';
import { validateAndProcessImageFile } from './sanitize';

export interface UploadMediaOptions {
  orgId: string;
  file: File;
  /** cover = 16:9 crop (post cover), inline = max 800px (body images) */
  mode?: 'cover' | 'inline';
}

/** True for legacy inline/cover images stored as base64 data URLs. */
export function isDataImageUrl(value?: string | null): boolean {
  return (
    typeof value === 'string' &&
    /^data:image\/(?:jpeg|png|webp);base64,/i.test(value.trim())
  );
}

async function postMedia(orgId: string, dataUrl: string): Promise<string> {
  const token = await getFirebaseIdToken();
  if (!token) throw new Error('กรุณาเข้าสู่ระบบก่อนอัปโหลดรูป');

  const res = await fetch('/api/media/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ orgId, dataUrl }),
  });

  let data: { url?: string; error?: string; message?: string } = {};
  try {
    data = (await res.json()) as typeof data;
  } catch {
    // Non-JSON error (e.g. 413 from the body limit) falls through below.
  }

  if (!res.ok || !data.url) {
    throw new Error(data.message || data.error || 'อัปโหลดรูปไม่สำเร็จ');
  }
  return data.url;
}

/**
 * Uploads a personal profile avatar. Any signed-in user may do this (no org
 * membership needed); the server stores it under media/avatars/{uid}/.
 */
export async function uploadAvatarImage(file: File): Promise<string> {
  const token = await getFirebaseIdToken();
  if (!token) throw new Error('กรุณาเข้าสู่ระบบก่อนอัปโหลดรูป');

  const dataUrl = await validateAndProcessImageFile(file, 'inline');
  const res = await fetch('/api/media/avatar', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ dataUrl }),
  });

  let data: { url?: string; error?: string; message?: string } = {};
  try {
    data = (await res.json()) as typeof data;
  } catch {
    // Non-JSON error falls through below.
  }

  if (!res.ok || !data.url) {
    throw new Error(data.message || data.error || 'อัปโหลดรูปโปรไฟล์ไม่สำเร็จ');
  }
  return data.url;
}

/**
 * Compresses/validates the image in the browser, then uploads it through the
 * Express media endpoint. The browser never writes to Firebase Storage directly
 * (Storage Rules deny client writes). Returns the public download URL.
 */
export async function uploadMediaImage({
  orgId,
  file,
  mode = 'cover',
}: UploadMediaOptions): Promise<string> {
  const dataUrl = await validateAndProcessImageFile(file, mode);
  return postMedia(orgId, dataUrl);
}

/**
 * Uploads an already-processed image data URL (used to migrate legacy posts
 * that stored base64 images inside Firestore before Storage was enabled).
 */
export async function uploadMediaDataUrl({
  orgId,
  dataUrl,
}: {
  orgId: string;
  dataUrl: string;
}): Promise<string> {
  if (!isDataImageUrl(dataUrl)) {
    throw new Error('ข้อมูลรูปภาพไม่ถูกต้อง (ต้องเป็น data URL ของ JPEG/PNG/WebP)');
  }
  return postMedia(orgId, dataUrl);
}
