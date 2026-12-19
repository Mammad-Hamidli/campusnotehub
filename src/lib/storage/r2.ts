import { createHash, createHmac } from 'node:crypto';

/**
 * Zero-dependency Cloudflare R2 object storage adapter (S3-compatible API).
 *
 * Uses pure `node:crypto` AWS Signature V4 + native `fetch`, so activating R2
 * requires zero extra npm packages and zero client-bundle impact.
 *
 * Note: intentionally does not import `'server-only'` so standalone `tsx`
 * scripts can reuse it, matching `src/lib/cloudinary/server.ts`.
 *
 * Required env vars to activate:
 *   - R2_ACCOUNT_ID
 *   - R2_ACCESS_KEY_ID
 *   - R2_SECRET_ACCESS_KEY
 *   - R2_BUCKET
 *
 * Optional:
 *   - R2_PUBLIC_URL (e.g. https://media.campusnotehub.com) for direct CDN delivery
 */

type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

function readConfig(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() ?? '';
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() ?? '';
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() ?? '';
  const bucket = process.env.R2_BUCKET?.trim() ?? '';
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket };
}

export function isR2Configured(): boolean {
  return readConfig() !== null;
}

export function r2PublicUrlFor(key: string): string | null {
  const raw = process.env.R2_PUBLIC_URL?.trim();
  if (!raw) return null;
  const base = raw.replace(/\/+$/, '');
  if (!base.startsWith('https://')) return null;
  const normalizedKey = key.replace(/^\/+/, '');
  if (!normalizedKey) return null;
  return `${base}/${normalizedKey}`;
}

function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

function encodeR2Path(path: string): string {
  return path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function amzTimestamps(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

function signR2Request(params: {
  config: R2Config;
  method: 'GET' | 'PUT' | 'DELETE';
  key: string;
  body?: Buffer;
  extraHeaders?: Record<string, string>;
  now?: Date;
}): { url: string; headers: Record<string, string> } {
  const { config, method, key, body, extraHeaders = {}, now = new Date() } = params;
  const region = 'auto';
  const service = 's3';
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const normalizedKey = key.replace(/^\/+/, '');
  const canonicalUri = `/${encodeURIComponent(config.bucket)}/${encodeR2Path(normalizedKey)}`;
  const url = `https://${host}${canonicalUri}`;
  const payloadHash = sha256Hex(body ?? Buffer.alloc(0));
  const { amzDate, dateStamp } = amzTimestamps(now);

  const rawHeaders: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  for (const [k, v] of Object.entries(extraHeaders)) {
    if (v !== undefined && v !== '') {
      rawHeaders[k.toLowerCase()] = v.trim();
    }
  }

  const sortedNames = Object.keys(rawHeaders).sort();
  const canonicalHeaders = sortedNames.map((n) => `${n}:${rawHeaders[n]}\n`).join('');
  const signedHeaders = sortedNames.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders: Record<string, string> = {};
  for (const name of sortedNames) {
    if (name === 'host') continue;
    outHeaders[name] = rawHeaders[name];
  }
  outHeaders.authorization = authorization;

  return { url, headers: outHeaders };
}

function requireConfig(): R2Config {
  const cfg = readConfig();
  if (!cfg) {
    throw new Error(
      'Cloudflare R2 is not configured: set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET.',
    );
  }
  return cfg;
}

export async function uploadR2Object(
  key: string,
  bytes: Buffer,
  contentType: string,
  cacheControl = 'public, max-age=31536000, immutable',
): Promise<void> {
  const config = requireConfig();
  const { url, headers } = signR2Request({
    config,
    method: 'PUT',
    key,
    body: bytes,
    extraHeaders: {
      'content-type': contentType,
      'cache-control': cacheControl,
    },
  });

  const response = await fetch(url, {
    method: 'PUT',
    headers,
    body: new Uint8Array(bytes),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`R2 upload failed: HTTP ${response.status}`);
  }
}

export async function downloadR2Object(key: string): Promise<Buffer> {
  const config = requireConfig();
  const { url, headers } = signR2Request({
    config,
    method: 'GET',
    key,
  });

  const response = await fetch(url, {
    method: 'GET',
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`R2 download failed: HTTP ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export async function deleteR2Object(key: string): Promise<void> {
  const config = requireConfig();
  const { url, headers } = signR2Request({
    config,
    method: 'DELETE',
    key,
  });

  const response = await fetch(url, {
    method: 'DELETE',
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 200 || response.status === 204 || response.status === 404) {
    return;
  }
  if (!response.ok) {
    throw new Error(`R2 delete failed: HTTP ${response.status}`);
  }
}
