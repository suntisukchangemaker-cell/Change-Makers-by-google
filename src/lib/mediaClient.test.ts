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

import { uploadMediaImage } from './mediaClient';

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
