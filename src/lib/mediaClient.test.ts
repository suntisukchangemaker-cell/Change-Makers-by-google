import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { tokenMock, processMock } = vi.hoisted(() => ({
  tokenMock: vi.fn(async (): Promise<string | null> => 'token_123'),
  processMock: vi.fn(
    async (..._args: unknown[]): Promise<string> => 'data:image/jpeg;base64,AAAA'
  ),
}));

vi.mock('./firebase', () => ({
  getFirebaseIdToken: () => tokenMock(),
}));

vi.mock('./sanitize', () => ({
  validateAndProcessImageFile: (...args: unknown[]) => processMock(...args),
}));

import { uploadMediaDataUrl, uploadMediaImage, isDataImageUrl } from './mediaClient';

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => {
  tokenMock.mockReset();
  tokenMock.mockResolvedValue('token_123');
  processMock.mockReset();
  processMock.mockResolvedValue('data:image/jpeg;base64,AAAA');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('uploadMediaImage (client helper)', () => {
  it('compresses the image, posts the data URL with the bearer token, and returns the storage URL', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, { ok: true, url: 'https://storage.example/media/cover.jpg' })
    );
    vi.stubGlobal('fetch', fetchMock);

    const file = new File(['raw'], 'cover.jpg', { type: 'image/jpeg' });
    const url = await uploadMediaImage({ orgId: 'org_alpha', file, mode: 'cover' });

    expect(url).toBe('https://storage.example/media/cover.jpg');
    expect(processMock).toHaveBeenCalledWith(file, 'cover');

    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe('/api/media/upload');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token_123');
    expect(JSON.parse(String(init.body))).toEqual({
      orgId: 'org_alpha',
      dataUrl: 'data:image/jpeg;base64,AAAA',
    });
  });

  it('throws when the user is not signed in', async () => {
    tokenMock.mockResolvedValueOnce(null);
    await expect(
      uploadMediaImage({ orgId: 'org_alpha', file: new File(['x'], 'a.jpg') })
    ).rejects.toThrow(/เข้าสู่ระบบ/);
  });

  it('surfaces the server error message (e.g. forbidden org)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(403, {
          error: 'FORBIDDEN',
          message: 'ไม่มีสิทธิ์อัปโหลดสื่อขององค์กรนี้',
        })
      )
    );

    await expect(
      uploadMediaImage({ orgId: 'org_beta', file: new File(['x'], 'a.jpg') })
    ).rejects.toThrow('ไม่มีสิทธิ์อัปโหลดสื่อขององค์กรนี้');
  });

  it('falls back to a generic error for non-JSON failures (e.g. 413 body limit)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Payload Too Large', { status: 413 }))
    );

    await expect(
      uploadMediaImage({ orgId: 'org_alpha', file: new File(['x'], 'a.jpg') })
    ).rejects.toThrow('อัปโหลดรูปไม่สำเร็จ');
  });
});

describe('legacy base64 image migration helpers', () => {
  it('detects only image data URLs', () => {
    expect(isDataImageUrl('data:image/jpeg;base64,/9j/4AAQ')).toBe(true);
    expect(isDataImageUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isDataImageUrl('data:image/webp;base64,UklGRg==')).toBe(true);
    expect(isDataImageUrl('https://storage.example/a.jpg')).toBe(false);
    expect(isDataImageUrl('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
    expect(isDataImageUrl(undefined)).toBe(false);
  });

  it('uploads an existing data URL through the same media endpoint', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, { ok: true, url: 'https://storage.example/migrated.jpg' })
    );
    vi.stubGlobal('fetch', fetchMock);

    const url = await uploadMediaDataUrl({
      orgId: 'org_alpha',
      dataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
    });

    expect(url).toBe('https://storage.example/migrated.jpg');
    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe('/api/media/upload');
    expect(JSON.parse(String(init.body))).toEqual({
      orgId: 'org_alpha',
      dataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
    });
  });

  it('rejects non-image data URLs before calling the API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      uploadMediaDataUrl({ orgId: 'org_alpha', dataUrl: 'data:text/html;base64,PGI+' })
    ).rejects.toThrow(/ไม่ถูกต้อง/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
