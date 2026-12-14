import { describe, expect, it } from 'vitest';
import { COUNTRIES, findCountry, isValidCountryCode } from './countries';

describe('countries catalogue', () => {
  it('includes Palestine (PS) and a comprehensive global set without duplicate codes', () => {
    const palestine = findCountry('PS');
    expect(palestine).toEqual({
      code: 'PS',
      name: 'Palestine',
      flag: '🇵🇸',
    });
    expect(isValidCountryCode('PS')).toBe(true);
    expect(isValidCountryCode('ps')).toBe(true);

    const codes = COUNTRIES.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(COUNTRIES.length).toBeGreaterThanOrEqual(190);
  });
});

