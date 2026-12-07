/**
 * Server-side helpers for Firebase Storage media uploads (Web 2 CMS images).
 *
 * The browser never writes to Cloud Storage directly: it compresses the image,
 * sends a data URL to Express, and Express stores the bytes with the Admin SDK.
 * That keeps the Storage Security Rules read-only for clients.
 */

export const MAX_MEDIA_BYTES = 1_500_000; // ~1.43 MiB, within the 2 MB JSON body limit

export type MediaContentType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ParsedImage {
  contentType: MediaContentType;
  buffer: Buffer;
  ext: 'jpg' | 'png' | 'webp';
}

const DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/;

function detectImageType(buf: Buffer): MediaContentType | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Parses and validates a `data:image/(jpeg|png|webp);base64,...` URL.
 * Verifies the declared MIME type against the magic bytes so a renamed
 * HTML/SVG/script payload cannot be stored as an image.
 */
export function parseImageDataUrl(raw: unknown): ParsedImage {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new Error('ไม่พบข้อมูลรูปภาพ');
  }
  const match = DATA_URL_RE.exec(raw.trim());
  if (!match) {
    throw new Error('รองรับเฉพาะรูป JPEG, PNG หรือ WebP เท่านั้น');
  }
  const declared = match[1] as MediaContentType;
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0) {
    throw new Error('ไฟล์รูปภาพว่างเปล่า');
  }
  if (buffer.length > MAX_MEDIA_BYTES) {
    throw new Error(`ไฟล์รูปต้องมีขนาดไม่เกิน ${MAX_MEDIA_BYTES.toLocaleString()} ไบต์`);
  }
  const detected = detectImageType(buffer);
  if (!detected || detected !== declared) {
    throw new Error('เนื้อหาไฟล์ไม่ตรงกับชนิดรูปภาพที่ระบุ');
  }
  const ext = detected === 'image/jpeg' ? 'jpg' : detected === 'image/png' ? 'png' : 'webp';
  return { contentType: detected, buffer, ext };
}

/**
 * Object path convention: media/{orgId}/{yyyy}/{uuid}.{ext}
 * orgId has already been validated as [a-zA-Z0-9_-]{1,128}.
 */
export function buildMediaObjectPath(
  orgId: string,
  ext: string,
  options: { nowMs?: number; uniqueId?: string } = {}
): string {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(orgId)) {
    throw new Error('Invalid orgId for media path');
  }
  if (!['jpg', 'png', 'webp'].includes(ext)) {
    throw new Error('Invalid media extension');
  }
  const now = new Date(options.nowMs ?? Date.now());
  const year = now.getUTCFullYear();
  const uniqueId = options.uniqueId || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const safeUniqueId = uniqueId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24);
  if (!safeUniqueId) {
    throw new Error('Invalid media unique id');
  }
  return `media/${orgId}/${year}/${safeUniqueId}.${ext}`;
}

/** Public download URL that works with `allow read: if true` on /media/**. */
export function buildMediaPublicUrl(bucketName: string, objectPath: string): string {
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
    bucketName
  )}/o/${encodeURIComponent(objectPath)}?alt=media`;
}

export interface MediaBucketLike {
  file(objectPath: string): {
    save(
      data: Buffer,
      options: {
        contentType: string;
        resumable: boolean;
        metadata?: Record<string, unknown>;
      }
    ): Promise<unknown>;
  };
}

/** Uploads the validated image bytes. Kept bucket-agnostic for unit testing. */
export async function uploadMediaObject(
  bucket: MediaBucketLike,
  objectPath: string,
  parsed: Pick<ParsedImage, 'buffer' | 'contentType'>
): Promise<void> {
  await bucket.file(objectPath).save(parsed.buffer, {
    contentType: parsed.contentType,
    resumable: false,
    metadata: {
      cacheControl: 'public, max-age=31536000, immutable',
    },
  });
}
