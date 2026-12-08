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
  // Allow safe relative image paths/filenames (e.g. "03-1.jpg", "news-images/03-1.jpg")
  // used by manual/legacy content. Block traversal, schemes, and non-image extensions.
  if (!trimmed.includes(':') && !trimmed.startsWith('//') && !trimmed.includes('..') && !trimmed.includes('\\')) {
    if (/\.(jpe?g|png|webp|gif|avif)(\?.*)?$/i.test(trimmed)) return true;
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
/**
 * Some exporters write PNG files whose alpha channel is zero for every pixel
 * while the RGB channels still hold the picture. Browsers premultiply alpha, so
 * the canvas looks empty. This decodes the PNG payload directly and returns the
 * RGB content as fully opaque pixels.
 * Supports non-interlaced 8-bit truecolor PNGs (with or without alpha).
 */
async function recoverRgbFromPng(file: File): Promise<ImageData | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null;
    let pos = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    const idat: Uint8Array[] = [];
    while (pos + 8 <= buf.length) {
      const len =
        ((buf[pos] << 24) | (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3]) >>> 0;
      const type = String.fromCharCode(buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]);
      const data = buf.subarray(pos + 8, pos + 8 + len);
      if (type === 'IHDR') {
        width = ((data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]) >>> 0;
        height = ((data[4] << 24) | (data[5] << 16) | (data[6] << 8) | data[7]) >>> 0;
        bitDepth = data[8];
        colorType = data[9];
        interlace = data[12];
      } else if (type === 'IDAT') {
        idat.push(data);
      } else if (type === 'IEND') {
        break;
      }
      pos += 12 + len;
    }
    if (!width || !height || bitDepth !== 8 || interlace !== 0) return null;
    const bpp = colorType === 6 ? 4 : colorType === 4 ? 2 : colorType === 2 ? 3 : 0;
    if (!bpp) return null;
    const total = idat.reduce((n, d) => n + d.length, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const d of idat) {
      merged.set(d, offset);
      offset += d.length;
    }
    const stream = new DecompressionStream('deflate');
    const writer = stream.writable.getWriter();
    void writer.write(merged);
    void writer.close();
    const chunks: Uint8Array[] = [];
    const reader = stream.readable.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    const inflated = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let o = 0;
    for (const c of chunks) {
      inflated.set(c, o);
      o += c.length;
    }
    const stride = width * bpp;
    if (inflated.length < height * (stride + 1)) return null;
    const out = new Uint8ClampedArray(width * height * 4);
    let prev = new Uint8Array(stride);
    for (let y = 0; y < height; y++) {
      const filter = inflated[y * (stride + 1)];
      const row = inflated.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
      const cur = new Uint8Array(stride);
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? cur[x - bpp] : 0;
        const b = prev[x];
        const c = x >= bpp ? prev[x - bpp] : 0;
        let v = row[x];
        if (filter === 1) v += a;
        else if (filter === 2) v += b;
        else if (filter === 3) v += (a + b) >> 1;
        else if (filter === 4) {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        cur[x] = v & 0xff;
      }
      for (let x = 0; x < width; x++) {
        const si = x * bpp;
        const di = (y * width + x) * 4;
        out[di] = cur[si];
        out[di + 1] = cur[si + 1];
        out[di + 2] = cur[si + 2];
        out[di + 3] = 255;
      }
      prev = cur;
    }
    return new ImageData(out, width, height);
  } catch {
    return null;
  }
}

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

        const drawSource = (
          source: CanvasImageSource,
          sourceWidth: number,
          sourceHeight: number
        ) => {
          if (mode === 'cover') {
            // Enforce 16:9 aspect ratio crop (FR-POST-07)
            const targetWidth = Math.min(960, Math.max(480, sourceWidth));
            const targetHeight = Math.round((targetWidth * 9) / 16);
            canvas.width = targetWidth;
            canvas.height = targetHeight;

            const srcRatio = sourceWidth / sourceHeight;
            const targetRatio = 16 / 9;
            let sx = 0;
            let sy = 0;
            let sw = sourceWidth;
            let sh = sourceHeight;
            if (srcRatio > targetRatio) {
              sw = sourceHeight * targetRatio;
              sx = (sourceWidth - sw) / 2;
            } else if (srcRatio < targetRatio) {
              sh = sourceWidth / targetRatio;
              sy = (sourceHeight - sh) / 2;
            }
            ctx.drawImage(source, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
          } else {
            const maxWidth = 800;
            const scale = sourceWidth > maxWidth ? maxWidth / sourceWidth : 1;
            canvas.width = Math.round(sourceWidth * scale);
            canvas.height = Math.round(sourceHeight * scale);
            ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
          }
        };

        void (async () => {
          drawSource(img, img.width, img.height);
          if (!canvas.width || !canvas.height) {
            reject(new Error('ไม่สามารถอ่านขนาดรูปภาพได้'));
            return;
          }
          let pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let hasVisiblePixel = false;
          for (let i = 3; i < pixels.length; i += 4) {
            if (pixels[i] !== 0) {
              hasVisiblePixel = true;
              break;
            }
          }
          if (!hasVisiblePixel) {
            // Alpha is zero everywhere. Some exporters keep the picture in the
            // RGB channels only; recover it from the PNG payload when possible.
            const recovered =
              file.type === 'image/png' || /\.png$/i.test(file.name)
                ? await recoverRgbFromPng(file)
                : null;
            if (recovered) {
              const tmp = document.createElement('canvas');
              tmp.width = recovered.width;
              tmp.height = recovered.height;
              tmp.getContext('2d')?.putImageData(recovered, 0, 0);
              drawSource(tmp, recovered.width, recovered.height);
              pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
              for (let i = 0; i < pixels.length; i += 4) {
                if (pixels[i] || pixels[i + 1] || pixels[i + 2]) {
                  hasVisiblePixel = true;
                  break;
                }
              }
            }
          }
          if (!hasVisiblePixel) {
            reject(new Error('รูปภาพโปร่งใสทั้งหมด ไม่มีเนื้อหาให้แสดง'));
            return;
          }
          // JPEG has no alpha channel: place white behind the content so
          // partially transparent images keep their visible pixels.
          ctx.globalCompositeOperation = 'destination-over';
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.globalCompositeOperation = 'source-over';

          // Re-encoding via canvas strips all EXIF/GPS metadata automatically
          const maxChars = mode === 'cover' ? 160_000 : 70_000;
          let quality = 0.82;
          let dataUrl = canvas.toDataURL('image/jpeg', quality);
          while (dataUrl.length > maxChars && quality > 0.35) {
            quality -= 0.1;
            dataUrl = canvas.toDataURL('image/jpeg', quality);
          }
          resolve(dataUrl);
        })();
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
