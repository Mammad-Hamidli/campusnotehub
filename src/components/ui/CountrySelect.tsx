'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { COUNTRIES, findCountry } from '@/lib/countries';
import { useT } from '@/lib/i18n/LocaleProvider';

/**
 * Searchable country dropdown used when a student selects "Exchange".
 * Stores and returns the 2-letter ISO code (e.g. 'TR', 'DE', 'US').
 */
export function CountrySelect({
  id,
  value,
  onChange,
  hasError = false,
  disabled = false,
}: {
  id?: string;
  value: string;
  onChange: (code: string) => void;
  hasError?: boolean;
  disabled?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selected = findCountry(value);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COUNTRIES;
    return COUNTRIES.filter(
      (c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q),
    );
  }, [query]);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onPointer = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={boxRef} className="relative">
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`input flex items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-70 ${
          hasError ? 'input-invalid' : ''
        }`}
      >
        <span className={`truncate ${selected ? 'text-fg' : 'text-fg-subtle'}`}>
          {selected
            ? `${selected.flag} ${selected.name} (${selected.code})`
            : t('auth.register.countryPlaceholder')}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
      </button>

      {open && (
        <div className="overlay absolute left-0 right-0 z-50 mt-1.5 border border-edge p-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle"
              aria-hidden="true"
            />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('common.search')}
              className="input py-1.5 pl-8 text-sm"
            />
          </div>
          <ul
            role="listbox"
            className="mt-1.5 max-h-56 overflow-y-auto overscroll-contain"
          >
            {filtered.length === 0 ? (
              <li className="px-3 py-4 text-center text-xs text-fg-muted">
                {t('auth.register.noCountryMatch')}
              </li>
            ) : (
              filtered.map((country) => {
                const active = country.code === selected?.code;
                return (
                  <li key={country.code} role="option" aria-selected={active}>
                    <button
                      type="button"
                      onClick={() => {
                        onChange(country.code);
                        setOpen(false);
                        setQuery('');
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition ${
                        active
                          ? 'bg-accent-soft font-medium text-accent'
                          : 'text-fg hover:bg-surface-muted'
                      }`}
                    >
                      <span aria-hidden="true">{country.flag}</span>
                      <span className="min-w-0 flex-1 truncate">{country.name}</span>
                      <span className="text-xs text-fg-subtle">{country.code}</span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
