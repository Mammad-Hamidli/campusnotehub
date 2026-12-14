/**
 * Phone number normalization: ONE normaliser, shared by the form and the
 * server schema.
 *
 * Accepts Azerbaijani local/E.164 mobile formats ('+994 50 123 45 67',
 * '050 123 45 67', '501234567', '994501234567') as well as any valid global
 * E.164 phone number ('+1 415 555 2671', '+90 555 123 45 67', etc.).
 */

/**
 * Mobile operator codes issued in Azerbaijan. Landline ranges (012 Baku, 018,
 * 020…) are excluded when normalizing AZ numbers.
 */
const MOBILE_PREFIXES = ['10', '40', '50', '51', '55', '60', '70', '77', '99'] as const;

const E164_AZ = new RegExp(`^994(${MOBILE_PREFIXES.join('|')})\\d{7}$`);

/**
 * Returns the number in E.164 ('+994501234567'), or null if it is not a valid
 * Azerbaijani mobile number.
 */
export function normalizeAzPhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, '');

  // '00994…' -> '994…'
  if (digits.startsWith('00')) digits = digits.slice(2);
  // Local trunk form '050 123 45 67' -> '994501234567'
  if (digits.length === 10 && digits.startsWith('0')) digits = `994${digits.slice(1)}`;
  // Bare subscriber form '501234567' -> '994501234567'
  if (digits.length === 9) digits = `994${digits}`;

  return E164_AZ.test(digits) ? `+${digits}` : null;
}

/**
 * Normalizes a phone number to E.164.
 * Accepts Azerbaijani mobile formats as well as any valid international E.164 number.
 */
export function normalizePhone(raw: string, allowInternational = true): string | null {
  const az = normalizeAzPhone(raw);
  if (az) return az;
  if (!allowInternational) return null;

  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  // Keep strict validation for Azerbaijan (+994) numbers so malformed AZ typos don't slip through.
  if (digits.startsWith('994')) return null;

  return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
}
