import { afterEach, describe, expect, it, vi } from 'vitest';
import { TranslationError } from './errors';

vi.mock('server-only', () => ({}));

const { parseGtx, translateWithFallback } = await import('./fallback');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parseGtx', () => {
  it('joins translated segments and extracts detected language', () => {
    const parsed = parseGtx([
      [
        ['Hello ', 'Salam '],
        ['world', 'dünya'],
      ],
      null,
      'az',
    ]);
    expect(parsed).toEqual({ text: 'Hello world', detected: 'az' });
  });

  it('returns null for malformed or empty payloads', () => {
    expect(parseGtx(null)).toBeNull();
    expect(parseGtx([])).toBeNull();
    expect(parseGtx([[['   ', '   ']]])).toBeNull();
  });
});

describe('translateWithFallback', () => {
  it('translates text and caches repeated requests', async () => {
    const fetchMock = vi.fn(async () => Response.json([[['Good morning', 'Sabahınız xeyir']], null, 'az']));
    vi.stubGlobal('fetch', fetchMock);

    const first = await translateWithFallback('Sabahınız xeyir', 'en');
    const second = await translateWithFallback('Sabahınız xeyir', 'en');

    expect(first).toBe('Good morning');
    expect(second).toBe('Good morning');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws empty for whitespace-only input', async () => {
    await expect(translateWithFallback('   ', 'en')).rejects.toMatchObject({
      code: 'empty',
    });
  });

  it('throws sameLanguage when detected language matches target', async () => {
    vi.stubGlobal('fetch', async () => Response.json([[['Hello world', 'Hello world']], null, 'en']));
    await expect(translateWithFallback('Hello world unique', 'en')).rejects.toBeInstanceOf(TranslationError);
    await expect(translateWithFallback('Hello world unique 2', 'en')).rejects.toMatchObject({
      code: 'sameLanguage',
    });
  });

  it('maps 429 to quota and network error to unavailable', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 429 }));
    await expect(translateWithFallback('Test quota message', 'az')).rejects.toMatchObject({
      code: 'quota',
    });

    vi.stubGlobal('fetch', async () => {
      throw new Error('network down');
    });
    await expect(translateWithFallback('Test offline message', 'az')).rejects.toMatchObject({
      code: 'unavailable',
    });
  });
});
