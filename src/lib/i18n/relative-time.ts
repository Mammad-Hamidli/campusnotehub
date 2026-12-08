/**
 * Pure relative-time formatter for az / en / ru without Intl.RelativeTimeFormat.
 *
 * Uses explicit plural rules so output is deterministic across Node, Chrome,
 * Safari, and WebView2 (which lacks Azerbaijani ICU data).
 */

type Lang = 'az' | 'en' | 'ru';

function langOf(locale: string): Lang {
  const base = locale.slice(0, 2).toLowerCase();
  return base === 'az' || base === 'ru' ? base : 'en';
}

/** East Slavic plural form index: 0 = 1/21, 1 = 2-4/22-24, 2 = 0/5-20/25-30. */
function ruPluralIndex(n: number): 0 | 1 | 2 {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 0;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return 1;
  return 2;
}

const RU_UNITS = {
  minute: ['минуту', 'минуты', 'минут'],
  hour: ['час', 'часа', 'часов'],
  day: ['день', 'дня', 'дней'],
  month: ['месяц', 'месяца', 'месяцев'],
  year: ['год', 'года', 'лет'],
} as const;

const EN_UNITS = {
  minute: ['minute', 'minutes'],
  hour: ['hour', 'hours'],
  day: ['day', 'days'],
  month: ['month', 'months'],
  year: ['year', 'years'],
} as const;

const AZ_UNITS = {
  minute: 'dəqiqə',
  hour: 'saat',
  day: 'gün',
  month: 'ay',
  year: 'il',
} as const;

type Unit = keyof typeof AZ_UNITS;

function formatUnit(n: number, unit: Unit, lang: Lang): string {
  if (lang === 'az') {
    return `${n} ${AZ_UNITS[unit]} əvvəl`;
  }
  if (lang === 'ru') {
    const word = RU_UNITS[unit][ruPluralIndex(n)];
    return `${n} ${word} назад`;
  }
  const word = EN_UNITS[unit][n === 1 ? 0 : 1];
  return `${n} ${word} ago`;
}

const NOW_TEXT: Record<Lang, string> = {
  az: 'indi',
  en: 'just now',
  ru: 'только что',
};

/**
 * Formats `value` relative to `now` (defaults to `Date.now()`).
 * Returns `''` for invalid dates; future timestamps clamp to "now".
 */
export function formatRelativeTime(
  value: Date | string | number,
  locale: string,
  now: Date | number = Date.now(),
): string {
  const dateMs = value instanceof Date ? value.getTime() : new Date(value).getTime();
  const nowMs = now instanceof Date ? now.getTime() : now;
  if (Number.isNaN(dateMs) || Number.isNaN(nowMs)) return '';

  const lang = langOf(locale);
  const diffSec = Math.max(0, Math.floor((nowMs - dateMs) / 1000));
  if (diffSec < 60) return NOW_TEXT[lang];

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return formatUnit(diffMin, 'minute', lang);

  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return formatUnit(diffHour, 'hour', lang);

  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return formatUnit(diffDay, 'day', lang);

  if (diffDay < 365) {
    const diffMonth = Math.min(11, Math.max(1, Math.floor(diffDay / 30)));
    return formatUnit(diffMonth, 'month', lang);
  }

  const diffYear = Math.max(1, Math.floor(diffDay / 365));
  return formatUnit(diffYear, 'year', lang);
}
