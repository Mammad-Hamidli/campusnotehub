export type Country = {
  /** ISO 3166-1 alpha-2 code (e.g. 'TR', 'DE', 'US'). */
  code: string;
  name: string;
  flag: string;
};

/** Converts an ISO alpha-2 country code (e.g. 'TR') into its regional-indicator flag emoji. */
export function countryFlag(code: string): string {
  const upper = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return '🌐';
  return String.fromCodePoint(
    0x1f1e6 + upper.charCodeAt(0) - 65,
    0x1f1e6 + upper.charCodeAt(1) - 65,
  );
}

const RAW_COUNTRIES: [string, string][] = [
  ['TR', 'Turkey'],
  ['DE', 'Germany'],
  ['US', 'United States'],
  ['GB', 'United Kingdom'],
  ['IT', 'Italy'],
  ['FR', 'France'],
  ['ES', 'Spain'],
  ['NL', 'Netherlands'],
  ['PL', 'Poland'],
  ['HU', 'Hungary'],
  ['CZ', 'Czechia'],
  ['AT', 'Austria'],
  ['CH', 'Switzerland'],
  ['SE', 'Sweden'],
  ['NO', 'Norway'],
  ['FI', 'Finland'],
  ['DK', 'Denmark'],
  ['BE', 'Belgium'],
  ['PT', 'Portugal'],
  ['GR', 'Greece'],
  ['RO', 'Romania'],
  ['BG', 'Bulgaria'],
  ['LT', 'Lithuania'],
  ['LV', 'Latvia'],
  ['EE', 'Estonia'],
  ['GE', 'Georgia'],
  ['RU', 'Russia'],
  ['UA', 'Ukraine'],
  ['KZ', 'Kazakhstan'],
  ['UZ', 'Uzbekistan'],
  ['AE', 'United Arab Emirates'],
  ['SA', 'Saudi Arabia'],
  ['QA', 'Qatar'],
  ['JP', 'Japan'],
  ['KR', 'South Korea'],
  ['CN', 'China'],
  ['SG', 'Singapore'],
  ['MY', 'Malaysia'],
  ['IN', 'India'],
  ['PK', 'Pakistan'],
  ['CA', 'Canada'],
  ['AU', 'Australia'],
  ['NZ', 'New Zealand'],
  ['BR', 'Brazil'],
  ['MX', 'Mexico'],
  ['AR', 'Argentina'],
  ['EG', 'Egypt'],
  ['MA', 'Morocco'],
  ['IL', 'Israel'],
  ['IE', 'Ireland'],
  ['SK', 'Slovakia'],
  ['SI', 'Slovenia'],
  ['HR', 'Croatia'],
  ['RS', 'Serbia'],
  ['AZ', 'Azerbaijan'],
  ['AF', 'Afghanistan'],
  ['AL', 'Albania'],
  ['DZ', 'Algeria'],
  ['AM', 'Armenia'],
  ['BD', 'Bangladesh'],
  ['BY', 'Belarus'],
  ['BA', 'Bosnia and Herzegovina'],
  ['CL', 'Chile'],
  ['CO', 'Colombia'],
  ['CY', 'Cyprus'],
  ['ID', 'Indonesia'],
  ['IR', 'Iran'],
  ['IQ', 'Iraq'],
  ['JO', 'Jordan'],
  ['KE', 'Kenya'],
  ['KW', 'Kuwait'],
  ['KG', 'Kyrgyzstan'],
  ['LB', 'Lebanon'],
  ['LU', 'Luxembourg'],
  ['MD', 'Moldova'],
  ['MN', 'Mongolia'],
  ['ME', 'Montenegro'],
  ['NP', 'Nepal'],
  ['NG', 'Nigeria'],
  ['MK', 'North Macedonia'],
  ['OM', 'Oman'],
  ['PE', 'Peru'],
  ['PH', 'Philippines'],
  ['ZA', 'South Africa'],
  ['LK', 'Sri Lanka'],
  ['TW', 'Taiwan'],
  ['TJ', 'Tajikistan'],
  ['TH', 'Thailand'],
  ['TN', 'Tunisia'],
  ['TM', 'Turkmenistan'],
  ['VN', 'Vietnam'],
];

export const COUNTRIES: Country[] = RAW_COUNTRIES
  .map(([code, name]) => ({ code, name, flag: countryFlag(code) }))
  .sort((a, b) => a.name.localeCompare(b.name));

const COUNTRY_MAP = new Map(COUNTRIES.map((c) => [c.code, c]));

export function findCountry(code: string | null | undefined): Country | null {
  if (!code) return null;
  const upper = code.trim().toUpperCase();
  const known = COUNTRY_MAP.get(upper);
  if (known) return known;
  if (/^[A-Z]{2}$/.test(upper)) return { code: upper, name: upper, flag: countryFlag(upper) };
  return null;
}

export function isValidCountryCode(code: string): boolean {
  return COUNTRY_MAP.has(code.trim().toUpperCase());
}
