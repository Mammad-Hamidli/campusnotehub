import { describe, expect, it } from 'vitest';
import { cleanProfilePart, joinProfileParts } from './format';

describe('cleanProfilePart', () => {
  it('filters out null, undefined, empty, and stringified null/undefined', () => {
    expect(cleanProfilePart(null)).toBeNull();
    expect(cleanProfilePart(undefined)).toBeNull();
    expect(cleanProfilePart('')).toBeNull();
    expect(cleanProfilePart('   ')).toBeNull();
    expect(cleanProfilePart('null')).toBeNull();
    expect(cleanProfilePart('NULL')).toBeNull();
    expect(cleanProfilePart('undefined')).toBeNull();
    expect(cleanProfilePart(123)).toBeNull();
  });

  it('trims valid non-empty strings', () => {
    expect(cleanProfilePart('  ADA  ')).toBe('ADA');
    expect(cleanProfilePart('Computer Science')).toBe('Computer Science');
  });
});

describe('joinProfileParts', () => {
  it('omits empty and "null" parts so "ADA · null" never happens', () => {
    expect(joinProfileParts(['ADA', null, undefined, 'null', 'Computer Science'])).toBe(
      'ADA · Computer Science',
    );
    expect(joinProfileParts(['ADA', null], ' · ', '—')).toBe('ADA');
  });

  it('returns fallback when all parts are empty', () => {
    expect(joinProfileParts([null, '', 'null'], ' · ', '—')).toBe('—');
  });
});
