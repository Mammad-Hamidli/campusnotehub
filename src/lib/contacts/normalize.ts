import { normalizePhone } from '@/lib/auth/phone';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Normalizes a contact phone number to E.164 (`+994501234567` or international `+<digits>`).
 * Returns `null` if the value is not a valid phone number.
 */
export function normalizeContactPhone(raw: string): string | null {
  return normalizePhone(raw, true);
}

/**
 * Normalizes an email address (trimmed, lowercased) or returns `null` if invalid.
 */
export function normalizeContactEmail(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned || cleaned.length > 254 || !EMAIL_RE.test(cleaned)) return null;
  return cleaned;
}

/**
 * Computes a lowercase hex SHA-256 digest using Web Crypto (`crypto.subtle`).
 * Works in both browsers (client-side) and Node 18+ (server-side).
 */
export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Parses `.vcf` (vCard), `.csv`, or plain newline/comma-separated contact text
 * client-side and extracts normalized E.164 phones and emails.
 */
export function parseContactsText(text: string): { phones: string[]; emails: string[] } {
  const phones = new Set<string>();
  const emails = new Set<string>();

  const addCandidate = (token: string) => {
    const trimmed = token.trim().replace(/^["']|["']$/g, '');
    if (!trimmed) return;
    if (trimmed.includes('@')) {
      const email = normalizeContactEmail(trimmed);
      if (email) emails.add(email);
      return;
    }
    const phone = normalizeContactPhone(trimmed);
    if (phone) phones.add(phone);
  };

  // Unfold vCard wrapped lines (RFC 6350: CRLF + single space or tab)
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // vCard TEL / EMAIL properties (e.g. "TEL;TYPE=CELL:+994501234567" or "item1.EMAIL:a@b.com")
    const vcardMatch = /^(?:[A-Za-z0-9-]+\.)?(TEL|EMAIL)(?:;[^:]*)?:(.*)$/i.exec(trimmed);
    if (vcardMatch) {
      const kind = vcardMatch[1].toUpperCase();
      const val = vcardMatch[2].trim();
      if (kind === 'TEL') {
        const phone = normalizeContactPhone(val);
        if (phone) phones.add(phone);
      } else {
        const email = normalizeContactEmail(val);
        if (email) emails.add(email);
      }
      continue;
    }

    // Skip other vCard metadata lines
    if (/^(BEGIN|END|VERSION|FN|N|ORG|TITLE|ADR|NOTE|PHOTO|UID|REV|PRODID):/i.test(trimmed)) {
      continue;
    }

    // CSV or plain delimiter-separated lines
    for (const part of trimmed.split(/[,;\t]+/)) {
      addCandidate(part);
    }
  }

  return { phones: [...phones], emails: [...emails] };
}

/**
 * Normalizes and SHA-256 hashes a list of raw phone numbers and emails client-side.
 * Deduplicates and caps at `maxHashes` (default 500).
 */
export async function hashContactsClientSide(
  phones: string[],
  emails: string[],
  maxHashes = 500,
): Promise<string[]> {
  const normalized = new Set<string>();
  for (const raw of phones) {
    const p = normalizeContactPhone(raw);
    if (p) normalized.add(p);
  }
  for (const raw of emails) {
    const e = normalizeContactEmail(raw);
    if (e) normalized.add(e);
  }
  const items = [...normalized].slice(0, maxHashes);
  return Promise.all(items.map((item) => sha256Hex(item)));
}
