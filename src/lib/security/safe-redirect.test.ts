import { describe, expect, it } from 'vitest';
import { isSafeInternalPath, safeInternalPath } from './safe-redirect';

describe('safeInternalPath', () => {
  it('keeps ordinary same-origin paths', () => {
    for (const ok of ['/', '/dashboard', '/notes?tab=mine&page=2', '/u/someone#posts', '/mentors/dashboard']) {
      expect(safeInternalPath(ok, '/fallback')).toBe(ok);
    }
  });

  it('refuses everything that resolves off-origin', () => {
    const bad = [
      '//evil.example',
      '/\\evil.example',
      '/\t/evil.example', // the URL parser strips tab -> //evil.example
      '/\n/evil.example', // ...and LF
      '/\r/evil.example', // ...and CR
      '/%09/evil.example'.replace('%09', '\t'),
      'https://evil.example',
      'javascript:alert(1)',
      'dashboard',
      '',
      ' /dashboard',
      '/' + 'a'.repeat(600),
    ];
    for (const value of bad) {
      expect(isSafeInternalPath(value), JSON.stringify(value)).toBe(false);
      expect(safeInternalPath(value, '/fallback')).toBe('/fallback');
    }
  });

  it('refuses non-strings', () => {
    for (const value of [null, undefined, 42, {}, ['/dashboard']]) {
      expect(isSafeInternalPath(value)).toBe(false);
    }
  });
});
