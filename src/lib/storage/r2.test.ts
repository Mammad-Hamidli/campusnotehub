import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteR2Object,
  downloadR2Object,
  isR2Configured,
  r2PublicUrlFor,
  uploadR2Object,
} from './r2';

const ORIGINAL_ENV = { ...process.env };

function setR2Env() {
  process.env.R2_ACCOUNT_ID = 'acc123';
  process.env.R2_ACCESS_KEY_ID = 'key123';
  process.env.R2_SECRET_ACCESS_KEY = 'secret456';
  process.env.R2_BUCKET = 'campus-media';
}

describe('r2 storage adapter', () => {
  beforeEach(() => {
    delete process.env.R2_ACCOUNT_ID;
    delete process.env.R2_ACCESS_KEY_ID;
    delete process.env.R2_SECRET_ACCESS_KEY;
    delete process.env.R2_BUCKET;
    delete process.env.R2_PUBLIC_URL;
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('reports configured only when all required env vars are present', () => {
    expect(isR2Configured()).toBe(false);
    process.env.R2_ACCOUNT_ID = 'acc123';
    process.env.R2_ACCESS_KEY_ID = 'key123';
    expect(isR2Configured()).toBe(false);
    setR2Env();
    expect(isR2Configured()).toBe(true);
  });

  it('builds https public URLs and rejects non-https URLs', () => {
    expect(r2PublicUrlFor('media/abc.webp')).toBeNull();

    process.env.R2_PUBLIC_URL = 'https://media.campusnotehub.com///';
    expect(r2PublicUrlFor('/media/abc.webp')).toBe('https://media.campusnotehub.com/media/abc.webp');

    process.env.R2_PUBLIC_URL = 'http://media.campusnotehub.com';
    expect(r2PublicUrlFor('media/abc.webp')).toBeNull();
  });

  it('signs PUT upload requests with AWS4-HMAC-SHA256', async () => {
    setR2Env();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));

    const bytes = Buffer.from('webp-bytes');
    await uploadR2Object('media/a1.webp', bytes, 'image/webp');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://acc123.r2.cloudflarestorage.com/campus-media/media/a1.webp');
    expect(init?.method).toBe('PUT');
    const headers = init?.headers as Record<string, string>;
    expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=key123\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=/);
    expect(headers['x-amz-content-sha256']).toMatch(/^[a-f0-9]{64}$/);
    expect(headers['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/);
    expect(headers['content-type']).toBe('image/webp');
    expect(headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('signs GET download requests and returns bytes', async () => {
    setR2Env();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(Buffer.from('hello-r2'), { status: 200 }));

    const buf = await downloadR2Object('media/a1.webp');
    expect(buf.toString('utf8')).toBe('hello-r2');

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://acc123.r2.cloudflarestorage.com/campus-media/media/a1.webp');
    expect(init?.method).toBe('GET');
    const headers = init?.headers as Record<string, string>;
    expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /);
    expect(headers['x-amz-content-sha256']).toMatch(/^[a-f0-9]{64}$/);
    expect(headers['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/);
  });

  it('treats 200, 204, and 404 as successful DELETE and throws on other errors', async () => {
    setR2Env();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));

    await expect(deleteR2Object('media/a1.webp')).resolves.toBeUndefined();
    await expect(deleteR2Object('media/missing.webp')).resolves.toBeUndefined();
    await expect(deleteR2Object('media/broken.webp')).rejects.toThrow('R2 delete failed: HTTP 500');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});
