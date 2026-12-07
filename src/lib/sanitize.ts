import type { PostBlock } from '../types';

export const MAX_IMAGE_BYTES = 5_242_880; // 5 MiB exact boundary (B5)
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const BLOCKED_EXTENSIONS = /\.(exe|bat|cmd|sh|js|mjs|html|htm|svg|php|dll|msi)$/i;
const ALLOWED_EXTENSIONS = /\.(jpe?g|png|webp)$/i;

export function isSafeHttpUrl(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSafeImageUrl(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  if (trimmed.startsWith('data:image/jpeg;base64,') || trimmed.startsWith('data:image/png;base64,') || trimmed.startsWith('data:image/webp;base64,')) {
    return true;
  }
  return isSafeHttpUrl(trimmed);
}

/**
 * Strips dangerous HTML tags, script payloads, event handlers (e.g. onerror=),
 * and javascript:/data: URLs from user text while preserving readable text.
 */
export function sanitizePlainText(input?: string | null): string {
  if (!input || typeof input !== 'string') return '';
  let clean = input;
  // Remove <script>...</script> and <style>...</style> blocks completely
  clean = clean.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  clean = clean.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  // Strip any remaining HTML tags
  clean = clean.replace(/<[^>]*>/g, '');
  // Neutralize dangerous URI schemes
  clean = clean.replace(/\b(javascript|vbscript|data:text\/html)\s*:/gi, '');
  return clean.replace(/\u0000/g, '').trim();
}

export function sanitizePostBlocks(blocks: PostBlock[]): PostBlock[] {
  return blocks.map((block) => {
    const safeType = block.type;
    if (safeType === 'bullet_list' || safeType === 'numbered_list') {
      const items = (block.items || [])
        .map((item) => sanitizePlainText(item))
        .filter((item) => item.length > 0);
      return { id: block.id, type: safeType, items };
    }
    if (safeType === 'link') {
      const safeUrl = isSafeHttpUrl(block.url) ? block.url!.trim() : '';
      return {
        id: block.id,
        type: 'link',
        url: safeUrl,
        linkLabel: sanitizePlainText(block.linkLabel) || safeUrl,
      };
    }
    if (safeType === 'image') {
      return {
        id: block.id,
        type: 'image',
        imageUrl: isSafeImageUrl(block.imageUrl) ? block.imageUrl!.trim() : '',
        altText: sanitizePlainText(block.altText).slice(0, 125),
        isDecorative: Boolean(block.isDecorative),
      };
    }
    return {
      id: block.id,
      type: safeType,
      text: sanitizePlainText(block.text),
    };
  });
}

export function validateImageFileMetadata(file: { name: string; size: number; type: string }): {
  valid: boolean;
  error?: string;
} {
  if (!file) {
    return { valid: false, error: 'ไม่พบไฟล์รูปภาพ' };
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return { valid: false, error: 'ไฟล์รูปต้องมีขนาดไม่เกิน 5 MB (5,242,880 ไบต์)' };
  }
  if (BLOCKED_EXTENSIONS.test(file.name)) {
    return { valid: false, error: 'ชนิดไฟล์ไม่ปลอดภัย กรุณาเลือกเฉพาะ .jpg, .png หรือ .webp' };
  }
  if (!ALLOWED_MIME_TYPES.has(file.type) && !ALLOWED_EXTENSIONS.test(file.name)) {
    return { valid: false, error: 'รองรับเฉพาะไฟล์รูป .jpg, .png หรือ .webp เท่านั้น' };
  }
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
    return { valid: false, error: 'ไม่อนุญาตให้อัปโหลดไฟล์ SVG' };
  }
  return { valid: true };
}

/**
 * Validates file type/size (B5), strips EXIF metadata (including GPS coordinates)
 * by re-encoding on HTML Canvas, applies 16:9 crop for cover images, and compresses
 * cleanly so Firestore document payloads remain fast and well below 1 MiB.
 */
export async function validateAndProcessImageFile(
  file: File,
  mode: 'cover' | 'inline' = 'cover'
): Promise<string> {
  const check = validateImageFileMetadata({ name: file.name, size: file.size, type: file.type });
  if (!check.valid) {
    throw new Error(check.error || 'ไฟล์รูปไม่ถูกต้อง');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ไฟล์ที่เลือกไม่สามารถถอดรหัสเป็นรูปภาพได้'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('ไม่สามารถประมวลผลรูปภาพได้'));
          return;
        }

        if (mode === 'cover') {
          // Enforce 16:9 aspect ratio crop (FR-POST-07)
          const targetWidth = Math.min(960, Math.max(480, img.width));
          const targetHeight = Math.round((targetWidth * 9) / 16);
          canvas.width = targetWidth;
          canvas.height = targetHeight;

          const srcRatio = img.width / img.height;
          const targetRatio = 16 / 9;
          let sx = 0;
          let sy = 0;
          let sw = img.width;
          let sh = img.height;
          if (srcRatio > targetRatio) {
            sw = img.height * targetRatio;
            sx = (img.width - sw) / 2;
          } else if (srcRatio < targetRatio) {
            sh = img.width / targetRatio;
            sy = (img.height - sh) / 2;
          }
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
        } else {
          const maxWidth = 800;
          const scale = img.width > maxWidth ? maxWidth / img.width : 1;
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        }

        // Re-encoding via canvas strips all EXIF/GPS metadata automatically
        const maxChars = mode === 'cover' ? 160_000 : 70_000;
        let quality = 0.82;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > maxChars && quality > 0.35) {
          quality -= 0.1;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
