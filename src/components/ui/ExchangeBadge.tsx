import { findCountry } from '@/lib/countries';

/**
 * Renders the country flag + 2-letter ISO code (e.g. `🇹🇷 TR`) next to an
 * Exchange student's handle wherever a user is shown. Renders nothing for
 * non-exchange users.
 */
export function ExchangeBadge({
  countryCode,
  className = '',
}: {
  countryCode?: string | null;
  className?: string;
}) {
  const country = findCountry(countryCode);
  if (!country) return null;

  return (
    <span
      title={country.name}
      aria-label={`${country.name} (${country.code})`}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-soft px-1.5 py-0.5 text-2xs font-semibold leading-none text-accent ${className}`}
    >
      <span aria-hidden="true">{country.flag}</span>
      <span>{country.code}</span>
    </span>
  );
}
