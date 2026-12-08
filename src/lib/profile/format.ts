/**
 * Sanitizes optional profile strings so missing/null/stringified-"null" values
 * never leak into rendered UI labels (e.g. "ADA · null").
 */
export function cleanProfilePart(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'null' || lower === 'undefined') return null;
  return trimmed;
}

/**
 * Joins non-empty profile metadata parts with `separator`, returning `fallback`
 * when no valid parts remain.
 */
export function joinProfileParts(
  parts: ReadonlyArray<unknown>,
  separator = ' · ',
  fallback = '',
): string {
  const cleaned: string[] = [];
  for (const part of parts) {
    const val = cleanProfilePart(part);
    if (val) cleaned.push(val);
  }
  return cleaned.length > 0 ? cleaned.join(separator) : fallback;
}
