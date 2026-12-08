import 'server-only';
import type { TargetLang } from '@/lib/i18n/translatable';
import { normalizeTargetLang } from '@/lib/i18n/translatable';
import { TranslationError } from './errors';
import { splitForTranslation } from './libretranslate';

/**
 * Keyless fallback provider, used when LIBRETRANSLATE_URL is not configured
 * (or the configured instance is down). Google's public `gtx` endpoint,
 * called from the SERVER only, with a strict timeout. Unofficial and
 * best-effort: any failure is a plain TranslationError.
 */

const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const TIMEOUT_MS = 6_000;
const MAX_PIECE = 1500;

const GTX_TARGET: Record<TargetLang, string> = {
  az: 'az',
  en: 'en',
  ru: 'ru',
  zh: 'zh-CN',
  ar: 'ar',
  de: 'de',
};

/** Response shape: [[[translated, original, ...], ...], null, detectedLang, ...]. */
export function parseGtx(data: unknown): { text: string; detected: string | null } | null {
  if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
  let text = '';
  for (const part of data[0] as unknown[]) {
    if (Array.isArray(part) && typeof part[0] === 'string') text += part[0];
  }
  if (!text.trim()) return null;
  return { text, detected: typeof data[2] === 'string' ? data[2] : null };
}

async function requestPiece(q: string, target: TargetLang) {
  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: new URLSearchParams({ client: 'gtx', sl: 'auto', tl: GTX_TARGET[target], dt: 't', q }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch {
    throw new TranslationError('unavailable');
  }
  if (response.status === 429) throw new TranslationError('quota');
  if (!response.ok) throw new TranslationError(response.status >= 500 ? 'unavailable' : 'failed');
  const parsed = parseGtx(await response.json().catch(() => null));
  if (!parsed) throw new TranslationError('failed');
  return parsed;
}

export async function translateWithFallback(text: string, target: TargetLang): Promise<string> {
  const source = text.trim();
  if (!source) throw new TranslationError('empty');
  const key = `${target}\u0000${source}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const joined = await translateUncached(source, target);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, joined);
  return joined;
}

const cache = new Map<string, string>();
const CACHE_MAX = 500;

async function translateUncached(source: string, target: TargetLang): Promise<string> {
  const pieces = splitForTranslation(source, MAX_PIECE);
  const results = await Promise.all(pieces.map((p) => (p.text ? requestPiece(p.text, target) : null)));

  const first = results.find(Boolean);
  if (first && normalizeTargetLang(first.detected) === target) throw new TranslationError('sameLanguage');

  return pieces.map((p, i) => p.lead + (results[i]?.text ?? '') + p.trail).join('');
}
