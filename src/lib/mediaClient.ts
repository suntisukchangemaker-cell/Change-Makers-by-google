import { getFirebaseIdToken } from './firebase';
import { validateAndProcessImageFile } from './sanitize';

export interface UploadMediaOptions {
  orgId: string;
  file: File;
  /** cover = 16:9 crop (post cover), inline = max 800px (body images) */
  mode?: 'cover' | 'inline';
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
