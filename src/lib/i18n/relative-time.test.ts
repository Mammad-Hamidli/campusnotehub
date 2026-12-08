import { describe, expect, it } from 'vitest';
import { formatRelativeTime } from './relative-time';

const BASE = new Date('2026-10-10T12:00:00Z').getTime();
const ago = (ms: number) => new Date(BASE - ms);

describe('formatRelativeTime', () => {
  it('returns "now" under 60 seconds in az/en/ru', () => {
    expect(formatRelativeTime(ago(0), 'az', BASE)).toBe('indi');
    expect(formatRelativeTime(ago(45_000), 'en', BASE)).toBe('just now');
    expect(formatRelativeTime(ago(59_000), 'ru', BASE)).toBe('только что');
    // Future timestamps clamp to now.
    expect(formatRelativeTime(new Date(BASE + 10_000), 'az', BASE)).toBe('indi');
  });

  it('formats minutes, hours, days, months, and years in Azerbaijani', () => {
    expect(formatRelativeTime(ago(5 * 60_000), 'az', BASE)).toBe('5 dəqiqə əvvəl');
    expect(formatRelativeTime(ago(1 * 3600_000), 'az', BASE)).toBe('1 saat əvvəl');
    expect(formatRelativeTime(ago(3 * 86400_000), 'az', BASE)).toBe('3 gün əvvəl');
    expect(formatRelativeTime(ago(45 * 86400_000), 'az', BASE)).toBe('1 ay əvvəl');
    expect(formatRelativeTime(ago(400 * 86400_000), 'az', BASE)).toBe('1 il əvvəl');
  });

  it('formats singular and plural forms in English', () => {
    expect(formatRelativeTime(ago(60_000), 'en', BASE)).toBe('1 minute ago');
    expect(formatRelativeTime(ago(5 * 60_000), 'en', BASE)).toBe('5 minutes ago');
    expect(formatRelativeTime(ago(3600_000), 'en', BASE)).toBe('1 hour ago');
    expect(formatRelativeTime(ago(4 * 3600_000), 'en', BASE)).toBe('4 hours ago');
    expect(formatRelativeTime(ago(86400_000), 'en', BASE)).toBe('1 day ago');
    expect(formatRelativeTime(ago(3 * 86400_000), 'en', BASE)).toBe('3 days ago');
    expect(formatRelativeTime(ago(35 * 86400_000), 'en', BASE)).toBe('1 month ago');
    expect(formatRelativeTime(ago(95 * 86400_000), 'en', BASE)).toBe('3 months ago');
    expect(formatRelativeTime(ago(365 * 86400_000), 'en', BASE)).toBe('1 year ago');
    expect(formatRelativeTime(ago(800 * 86400_000), 'en', BASE)).toBe('2 years ago');
  });

  it('applies Russian plural rules correctly (1, 2-4, 5-20, 21, 22)', () => {
    expect(formatRelativeTime(ago(1 * 60_000), 'ru', BASE)).toBe('1 минуту назад');
    expect(formatRelativeTime(ago(2 * 60_000), 'ru', BASE)).toBe('2 минуты назад');
    expect(formatRelativeTime(ago(5 * 60_000), 'ru', BASE)).toBe('5 минут назад');
    expect(formatRelativeTime(ago(11 * 60_000), 'ru', BASE)).toBe('11 минут назад');
    expect(formatRelativeTime(ago(21 * 60_000), 'ru', BASE)).toBe('21 минуту назад');
    expect(formatRelativeTime(ago(24 * 60_000), 'ru', BASE)).toBe('24 минуты назад');

    expect(formatRelativeTime(ago(1 * 3600_000), 'ru', BASE)).toBe('1 час назад');
    expect(formatRelativeTime(ago(3 * 3600_000), 'ru', BASE)).toBe('3 часа назад');
    expect(formatRelativeTime(ago(12 * 3600_000), 'ru', BASE)).toBe('12 часов назад');

    expect(formatRelativeTime(ago(1 * 86400_000), 'ru', BASE)).toBe('1 день назад');
    expect(formatRelativeTime(ago(4 * 86400_000), 'ru', BASE)).toBe('4 дня назад');
    expect(formatRelativeTime(ago(15 * 86400_000), 'ru', BASE)).toBe('15 дней назад');

    expect(formatRelativeTime(ago(365 * 86400_000), 'ru', BASE)).toBe('1 год назад');
    expect(formatRelativeTime(ago(3 * 365 * 86400_000), 'ru', BASE)).toBe('3 года назад');
    expect(formatRelativeTime(ago(5 * 365 * 86400_000), 'ru', BASE)).toBe('5 лет назад');
  });

  it('returns empty string for invalid dates and falls back to English for unknown locales', () => {
    expect(formatRelativeTime('not-a-date', 'az', BASE)).toBe('');
    expect(formatRelativeTime(ago(2 * 60_000), 'fr-FR', BASE)).toBe('2 minutes ago');
  });
});
