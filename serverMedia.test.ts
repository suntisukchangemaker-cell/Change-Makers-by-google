// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  MAX_MEDIA_BYTES,
  buildMediaObjectPath,
  buildMediaPublicUrl,
  parseImageDataUrl,
  uploadMediaObject,
} from './serverMedia';

const JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const WEBP_HEADER = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.from([0x56, 0x50, 0x38]),
]);

const dataUrl = (mime: string, buf: Buffer) => `data:${mime};base64,${buf.toString('base64')}`;

describe('Server media upload helpers', () => {
  it('accepts real JPEG / PNG / WebP payloads and detects the extension', () => {
    const jpg = parseImageDataUrl(dataUrl('image/jpeg', JPEG_HEADER));
    expect(jpg.contentType).toBe('image/jpeg');
    expect(jpg.ext).toBe('jpg');

    const png = parseImageDataUrl(dataUrl('image/png', PNG_HEADER));
    expect(png.contentType).toBe('image/png');
    expect(png.ext).toBe('png');

    const webp = parseImageDataUrl(dataUrl('image/webp', WEBP_HEADER));
    expect(webp.contentType).toBe('image/webp');
    expect(webp.ext).toBe('webp');
  });

  it('rejects non-image, malformed, empty and unsupported data URLs', () => {
    expect(() => parseImageDataUrl(undefined)).toThrow();
    expect(() => parseImageDataUrl('')).toThrow();
    expect(() => parseImageDataUrl('https://example.com/a.jpg')).toThrow();
    expect(() => parseImageDataUrl('data:image/gif;base64,R0lGODlhAQABAAAAACw=')).toThrow();
    expect(() => parseImageDataUrl('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==')).toThrow();
    expect(() => parseImageDataUrl('data:image/svg+xml;base64,PHN2Zy8+')).toThrow();
    expect(() => parseImageDataUrl('data:image/jpeg;base64,@@@')).toThrow();
  });

  it('rejects a declared MIME type that does not match the file magic bytes', () => {
    // Declares PNG but the bytes are JPEG.
    expect(() => parseImageDataUrl(dataUrl('image/png', JPEG_HEADER))).toThrow(/ไม่ตรงกับชนิด/);
    // Declares JPEG but the bytes are actually HTML.
    expect(() =>
      parseImageDataUrl(dataUrl('image/jpeg', Buffer.from('<html><script>alert(1)</script>')))
    ).toThrow(/ไม่ตรงกับชนิด/);
  });

  it('rejects payloads larger than the media limit', () => {
    const oversized = Buffer.concat([JPEG_HEADER, Buffer.alloc(MAX_MEDIA_BYTES)]);
    expect(() => parseImageDataUrl(dataUrl('image/jpeg', oversized))).toThrow(/ขนาด/);
  });

  it('builds an org-scoped, year-partitioned object path', () => {
    const path = buildMediaObjectPath('org_alpha', 'jpg', {
      nowMs: Date.parse('2026-12-08T00:00:00Z'),
      uniqueId: 'abc-123_XYZ',
    });
    expect(path).toBe('media/org_alpha/2026/abc123XYZ.jpg');
    expect(() => buildMediaObjectPath('../evil', 'jpg')).toThrow();
    expect(() => buildMediaObjectPath('org_alpha', 'exe')).toThrow();
  });

  it('builds an encoded public download URL', () => {
    const url = buildMediaPublicUrl('able-text-b4cnq.firebasestorage.app', 'media/org_a/2026/x y.jpg');
    expect(url).toBe(
      'https://firebasestorage.googleapis.com/v0/b/able-text-b4cnq.firebasestorage.app/o/media%2Forg_a%2F2026%2Fx%20y.jpg?alt=media'
    );
  });

  it('uploads with immutable cache metadata through the bucket interface', async () => {
    const calls: { path?: string; options?: Record<string, unknown> } = {};
    const fakeBucket = {
      file: (path: string) => ({
        save: async (_data: Buffer, options: Record<string, unknown>) => {
          calls.path = path;
          calls.options = options;
        },
      }),
    };

    await uploadMediaObject(fakeBucket, 'media/org_a/2026/abc.jpg', {
      buffer: JPEG_HEADER,
      contentType: 'image/jpeg',
    });

    expect(calls.path).toBe('media/org_a/2026/abc.jpg');
    expect(calls.options?.contentType).toBe('image/jpeg');
    expect(calls.options?.resumable).toBe(false);
    expect((calls.options?.metadata as Record<string, unknown>)?.cacheControl).toContain('immutable');
  });
});
