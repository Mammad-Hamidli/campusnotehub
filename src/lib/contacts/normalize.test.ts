import { describe, expect, it } from 'vitest';
import {
  hashContactsClientSide,
  normalizeContactEmail,
  normalizeContactPhone,
  parseContactsText,
  sha256Hex,
} from './normalize';

describe('contact normalization & hashing', () => {
  it('normalizes Azerbaijani and international phone numbers to E.164', () => {
    expect(normalizeContactPhone('050 123 45 67')).toBe('+994501234567');
    expect(normalizeContactPhone('+994 (55) 987-65-43')).toBe('+994559876543');
    expect(normalizeContactPhone('00994701112233')).toBe('+994701112233');
    expect(normalizeContactPhone('+1 415 555 2671')).toBe('+14155552671');
    expect(normalizeContactPhone('123')).toBeNull();
  });

  it('normalizes emails by trimming and lowercasing', () => {
    expect(normalizeContactEmail('  Aysel.M@ada.edu.az  ')).toBe('aysel.m@ada.edu.az');
    expect(normalizeContactEmail('not-an-email')).toBeNull();
  });

  it('produces identical SHA-256 digests for equivalent phone formats', async () => {
    const h1 = await sha256Hex(normalizeContactPhone('050 123 45 67')!);
    const h2 = await sha256Hex(normalizeContactPhone('+994501234567')!);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
  });

  it('parses vCard (.vcf) and CSV/text contact lists client-side', () => {
    const vcf = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Aysel',
      'TEL;TYPE=CELL:+994 50 123 45 67',
      'EMAIL;TYPE=INTERNET:Aysel@ada.edu.az',
      'END:VCARD',
    ].join('\n');

    expect(parseContactsText(vcf)).toEqual({
      phones: ['+994501234567'],
      emails: ['aysel@ada.edu.az'],
    });

    const csv = '0551112233, murad@example.com\n+994772223344';
    expect(parseContactsText(csv)).toEqual({
      phones: ['+994551112233', '+994772223344'],
      emails: ['murad@example.com'],
    });
  });

  it('deduplicates and caps client-side hashed contacts', async () => {
    const hashes = await hashContactsClientSide(
      ['0501234567', '+994 50 123 45 67', 'bad'],
      ['USER@ADA.EDU.AZ', 'user@ada.edu.az'],
      500,
    );
    expect(hashes).toHaveLength(2);
    for (const h of hashes) expect(h).toMatch(/^[a-f0-9]{64}$/);
  });
});
