'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Contact, Loader2, MapPin, Navigation, RefreshCw, ShieldOff, Unlink, Upload, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';
import { SearchFollowButton } from '@/components/dashboard/UserSearch';
import { fetchWithSwr } from '@/lib/cache/client-swr';
import { hashContactsClientSide, parseContactsText } from '@/lib/contacts/normalize';
import { getLocationDeniedMessageKey } from '@/lib/push/client';
import { AZ_NEIGHBOURHOODS, formatLocationLabel } from '@/lib/location/reverse-geocode';

export type RecommendedUser = {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  isVerified: boolean;
  universityCode: string | null;
  exchangeCountry?: string | null;
  locationCity?: string | null;
  distanceKm?: number | null;
  following: boolean;
  requested: boolean;
  canFollow: boolean;
};

type RecommendationsResponse = {
  nearby: RecommendedUser[];
  contacts: RecommendedUser[];
  viewerShowLocation: boolean;
  viewerHasLocation: boolean;
  viewerLocationCity?: string | null;
  contactsSynced: boolean;
  googleContacts?: {
    available: boolean;
    connected: boolean;
    status: 'ACTIVE' | 'REVOKED' | null;
    accountHint: string | null;
    lastSyncedAt: string | null;
  };
};

type ContactsManager = {
  select?: (
    props: string[],
    options?: { multiple?: boolean },
  ) => Promise<{ tel?: string[]; email?: string[] }[]>;
};

export function SearchRecommendations({
  onSelectUser,
}: {
  onSelectUser?: (nickname: string) => void;
}) {
  const t = useT();
  const toast = useToast();
  const [data, setData] = useState<RecommendationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [locating, setLocating] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [manualModal, setManualModal] = useState(false);
  const [phonesText, setPhonesText] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch('/api/search/recommendations', { signal, cache: 'no-store' });
      if (!res.ok) return;
      const body = (await res.json()) as RecommendationsResponse;
      setData(body);
    } catch {
      // Ignore abort / network errors; rows stay empty.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchWithSwr<RecommendationsResponse>({
      key: 'search:recommendations',
      scope: 'user:recommendations',
      ttlMs: 3 * 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch('/api/search/recommendations', { cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        return (await res.json()) as RecommendationsResponse;
      },
      onUpdate: (body) => {
        if (active) setData(body);
      },
    })
      .then((body) => {
        if (active) setData(body);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const contactsOutcome = params.get('contacts');
    const oauthOutcome = params.get('oauth');
    if (contactsOutcome === 'connected') {
      toast.success(t('search.googleContactsConnected'));
      params.delete('contacts');
      const next = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', next);
    } else if (oauthOutcome === 'contacts_scope_missing') {
      toast.error(t('search.googleContactsScopeMissing'));
      params.delete('oauth');
      const next = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', next);
    }
  }, [toast, t]);

  function requestGeolocation() {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      toast.error(t('search.locationUnsupported'));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await fetch('/api/me/location', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
            }),
          });
          if (!res.ok) throw new Error('failed');
          const body = (await res.json()) as { label?: string | null; city?: string | null };
          const label = body.label ?? body.city;
          toast.success(
            label ? t('search.locationSavedLabel', { label }) : t('search.locationSaved'),
          );
          await load();
        } catch {
          toast.error(t('errors.generic'));
        } finally {
          setLocating(false);
        }
      },
      (err) => {
        setLocating(false);
        if (err.code === 1) {
          toast.error(t(getLocationDeniedMessageKey()));
        } else if (err.code === 3) {
          toast.error(t('search.locationTimeout'));
        } else {
          toast.error(t('search.locationUnavailable'));
        }
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  }

  async function saveManualArea(areaName: string) {
    if (!areaName) return;
    setLocating(true);
    try {
      const res = await fetch('/api/me/location', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ areaName }),
      });
      if (!res.ok) throw new Error('failed');
      const body = (await res.json()) as { label?: string | null; city?: string | null };
      const label = body.label ?? body.city;
      toast.success(
        label ? t('search.locationSavedLabel', { label }) : t('search.locationSaved'),
      );
      await load();
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setLocating(false);
    }
  }

  async function syncHashes(phones: string[], emails: string[]) {
    setSyncing(true);
    try {
      const hashes = await hashContactsClientSide(phones, emails, 500);
      if (hashes.length === 0) {
        toast.error(t('search.contactsEmpty'));
        return;
      }
      const res = await fetch('/api/me/contacts/match', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hashes }),
      });
      if (!res.ok) throw new Error('failed');
      const body = (await res.json()) as { contacts: RecommendedUser[] };
      setData((prev) =>
        prev
          ? { ...prev, contacts: body.contacts ?? [], contactsSynced: true }
          : prev,
      );
      setManualModal(false);
      setPhonesText('');
      toast.success(t('search.contactsSynced', { count: body.contacts?.length ?? 0 }));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setSyncing(false);
    }
  }

  async function handleSyncContacts() {
    const contactsApi = (navigator as Navigator & { contacts?: ContactsManager }).contacts;
    if (contactsApi && typeof contactsApi.select === 'function') {
      try {
        const picked = await contactsApi.select(['tel', 'email'], { multiple: true });
        const numbers = picked.flatMap((c) => c.tel ?? []).filter(Boolean);
        const emails = picked.flatMap((c) => c.email ?? []).filter(Boolean);
        if (numbers.length > 0 || emails.length > 0) {
          await syncHashes(numbers, emails);
          return;
        }
      } catch {
        // User cancelled or Contact Picker failed -> fall back to file/manual modal.
      }
    }
    setManualModal(true);
  }

  async function handleFileImport(file: File | undefined) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseContactsText(text);
      await syncHashes(parsed.phones, parsed.emails);
    } catch {
      toast.error(t('errors.generic'));
    }
  }

  async function handleConnectGoogleContacts() {
    setGoogleBusy(true);
    try {
      const res = await fetch('/api/integrations/google-contacts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ returnTo: window.location.pathname }),
      });
      if (!res.ok) throw new Error('failed');
      const body = (await res.json()) as { url?: string };
      if (!body.url) throw new Error('missing url');
      window.location.assign(body.url);
    } catch {
      toast.error(t('errors.generic'));
      setGoogleBusy(false);
    }
  }

  async function handleRefreshGoogleContacts() {
    setGoogleBusy(true);
    try {
      const res = await fetch('/api/integrations/google-contacts', { method: 'PATCH' });
      if (res.status === 409) {
        toast.error(t('search.googleContactsReconnect'));
        await load();
        return;
      }
      if (!res.ok) throw new Error('failed');
      const body = (await res.json()) as { contacts?: RecommendedUser[]; lastSyncedAt?: string };
      setData((prev) =>
        prev
          ? {
              ...prev,
              contacts: body.contacts ?? [],
              contactsSynced: true,
              googleContacts: prev.googleContacts
                ? { ...prev.googleContacts, lastSyncedAt: body.lastSyncedAt ?? new Date().toISOString() }
                : prev.googleContacts,
            }
          : prev,
      );
      toast.success(t('search.contactsSynced', { count: body.contacts?.length ?? 0 }));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setGoogleBusy(false);
    }
  }

  async function handleDisconnectGoogleContacts() {
    setGoogleBusy(true);
    try {
      const res = await fetch('/api/integrations/google-contacts', { method: 'DELETE' });
      if (!res.ok) throw new Error('failed');
      setData((prev) =>
        prev && prev.googleContacts
          ? {
              ...prev,
              googleContacts: {
                ...prev.googleContacts,
                connected: false,
                status: null,
                accountHint: null,
                lastSyncedAt: null,
              },
            }
          : prev,
      );
      toast.success(t('search.googleContactsDisconnected'));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setGoogleBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="card h-32 animate-pulse" />
        <div className="card h-32 animate-pulse" />
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-4">
      {/* Row 1: Nearby */}
      <section className="card p-4" aria-labelledby="nearby-row-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="nearby-row-title" className="flex items-center gap-1.5 text-sm font-semibold text-fg">
              <MapPin className="h-4 w-4 text-accent" aria-hidden="true" />
              {t('search.nearbyTitle')}
            </h2>
            {data.viewerShowLocation && data.viewerLocationCity && (
              <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-2xs font-medium text-fg-muted">
                📍 {data.viewerLocationCity}
              </span>
            )}
          </div>
          {data.viewerShowLocation && (
            <button
              type="button"
              onClick={requestGeolocation}
              disabled={locating}
              className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-3 py-1 text-xs font-medium text-accent transition hover:bg-surface-inset"
            >
              {locating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {t(data.viewerHasLocation ? 'search.refreshLocation' : 'search.enableLocation')}
            </button>
          )}
        </div>

        {!data.viewerShowLocation ? (
          <p className="mt-3 flex items-center gap-2 text-xs text-fg-muted">
            <ShieldOff className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
            <span>
              {t('search.locationHiddenHint')}{' '}
              <Link href="/settings?tab=privacy" className="font-semibold text-accent hover:underline">
                {t('nav.settings')}
              </Link>
            </span>
          </p>
        ) : !data.viewerHasLocation ? (
          <div className="mt-2 space-y-2">
            <p className="text-xs text-fg-muted">{t('search.locationPrompt')}</p>
            <select
              aria-label={t('search.locationManualSelect')}
              defaultValue=""
              disabled={locating}
              onChange={(e) => {
                const v = e.target.value;
                if (v) void saveManualArea(v);
              }}
              className="h-8 max-w-full rounded-lg border border-edge bg-surface px-2.5 text-xs text-fg"
            >
              <option value="">{t('search.locationManualSelect')}</option>
              {AZ_NEIGHBOURHOODS.map((area) => (
                <option key={area.name} value={area.name}>
                  {formatLocationLabel(area.name, area.city)}
                </option>
              ))}
            </select>
          </div>
        ) : data.nearby.length === 0 ? (
          <p className="mt-2 text-xs text-fg-muted">{t('search.nearbyEmpty')}</p>
        ) : (
          <div className="-mx-1 mt-3 flex gap-3 overflow-x-auto px-1 pb-1">
            {data.nearby.map((person) => (
              <AvatarTile
                key={person.id}
                person={person}
                sublabel={
                  typeof person.distanceKm === 'number'
                    ? `${person.distanceKm} km`
                    : person.universityCode ?? undefined
                }
                areaLabel={shortAreaName(person.locationCity)}
                onSelectUser={onSelectUser}
              />
            ))}
          </div>
        )}
      </section>

      {/* Row 2: From Contacts */}
      <section className="card p-4" aria-labelledby="contacts-row-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="contacts-row-title" className="flex items-center gap-1.5 text-sm font-semibold text-fg">
              <Contact className="h-4 w-4 text-accent" aria-hidden="true" />
              {t('search.contactsTitle')}
            </h2>
            {data.googleContacts?.connected && (
              <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-0.5 text-2xs font-medium text-fg-muted">
                <CheckCircle2 className="h-3 w-3 text-accent" aria-hidden="true" />
                {data.googleContacts.accountHint
                  ? t('search.googleContactsAutoBadgeAccount', { account: data.googleContacts.accountHint })
                  : t('search.googleContactsAutoBadge')}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {data.googleContacts?.connected ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleRefreshGoogleContacts()}
                  disabled={googleBusy}
                  title={t('search.googleContactsRefresh')}
                  aria-label={t('search.googleContactsRefresh')}
                  className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-1 text-xs font-medium text-accent transition hover:bg-surface-inset"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${googleBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDisconnectGoogleContacts()}
                  disabled={googleBusy}
                  title={t('search.googleContactsDisconnect')}
                  aria-label={t('search.googleContactsDisconnect')}
                  className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-1 text-xs font-medium text-fg-muted transition hover:bg-surface-inset hover:text-fg"
                >
                  <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </>
            ) : (
              data.googleContacts?.available && (
                <button
                  type="button"
                  onClick={() => void handleConnectGoogleContacts()}
                  disabled={googleBusy}
                  className="inline-flex items-center gap-1 rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-fg transition hover:opacity-90"
                >
                  {googleBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {t(
                    data.googleContacts.status === 'REVOKED'
                      ? 'search.googleContactsReconnectBtn'
                      : 'search.googleContactsConnect',
                  )}
                </button>
              )
            )}
            <button
              type="button"
              onClick={() => void handleSyncContacts()}
              disabled={syncing}
              className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-3 py-1 text-xs font-medium text-accent transition hover:bg-surface-inset"
            >
              {syncing && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {t('search.syncContacts')}
            </button>
          </div>
        </div>

        {data.contacts.length === 0 ? (
          <p className="mt-2 text-xs text-fg-muted">
            {t(data.contactsSynced ? 'search.contactsEmpty' : 'search.contactsPrompt')}
          </p>
        ) : (
          <div className="-mx-1 mt-3 flex gap-3 overflow-x-auto px-1 pb-1">
            {data.contacts.map((person) => (
              <div
                key={person.id}
                className="flex w-28 shrink-0 flex-col items-center rounded-xl border border-edge bg-surface p-2 text-center"
              >
                <AvatarTile
                  person={person}
                  sublabel={person.universityCode ?? undefined}
                  onSelectUser={onSelectUser}
                />
                <div className="mt-1.5">
                  <SearchFollowButton
                    user={{
                      id: person.id,
                      nickname: person.nickname,
                      avatarUrl: person.avatarUrl,
                      isVerified: person.isVerified,
                      exchangeCountry: person.exchangeCountry,
                      headline: null,
                      following: person.following,
                      requested: person.requested,
                      canFollow: person.canFollow,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {manualModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('search.syncContacts')}
          className="fixed inset-0 z-[95] flex items-end justify-center bg-black/55 p-4 backdrop-blur-xs sm:items-center"
          onClick={() => setManualModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-canvas p-5 shadow-overlay"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-fg">{t('search.syncContacts')}</h3>
              <button
                type="button"
                onClick={() => setManualModal(false)}
                aria-label={t('common.close')}
                className="rounded-full p-1 text-fg-subtle hover:bg-surface-muted hover:text-fg"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-fg-muted">{t('search.contactsManualHint')}</p>
            <p className="mt-1 text-2xs text-fg-subtle">{t('search.contactsIosHint')}</p>

            <label className="mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-edge-strong bg-surface-muted/60 px-3 py-2.5 text-xs font-medium text-fg transition hover:bg-surface-muted">
              <Upload className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span>{t('search.contactsUploadFile')}</span>
              <input
                type="file"
                accept=".vcf,.csv,text/vcard,text/csv"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleFileImport(file);
                }}
              />
            </label>

            <textarea
              rows={4}
              value={phonesText}
              onChange={(e) => setPhonesText(e.target.value)}
              placeholder="+994501234567&#10;friend@example.com"
              className="input mt-3 resize-none text-sm"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setManualModal(false)} className="btn-secondary text-xs">
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={syncing || !phonesText.trim()}
                onClick={() => {
                  const parsed = parseContactsText(phonesText);
                  void syncHashes(parsed.phones, parsed.emails);
                }}
                className="btn-primary text-xs"
              >
                {syncing && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                {t('search.findMatches')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function shortAreaName(locationCity?: string | null): string | undefined {
  if (!locationCity) return undefined;
  const first = locationCity.split(',')[0]?.trim();
  return first || undefined;
}

function AvatarTile({
  person,
  sublabel,
  areaLabel,
  onSelectUser,
}: {
  person: RecommendedUser;
  sublabel?: string;
  areaLabel?: string;
  onSelectUser?: (nickname: string) => void;
}) {
  const t = useT();
  const body = (
    <>
      <UserAvatar
        nickname={person.nickname}
        src={person.avatarUrl}
        verified={person.isVerified}
        size="md"
        verifiedLabel={t('profile.verified')}
        className="!h-14 !w-14"
      />
      <span className="mt-1.5 flex w-full items-center justify-center gap-0.5 text-xs font-medium text-fg">
        <span className="truncate">@{person.nickname}</span>
      </span>
      <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1">
        <ExchangeBadge countryCode={person.exchangeCountry} />
        {sublabel && <span className="text-2xs text-fg-muted">{sublabel}</span>}
      </div>
      {areaLabel && (
        <span className="mt-0.5 max-w-full truncate text-2xs text-fg-subtle">{areaLabel}</span>
      )}
    </>
  );

  if (onSelectUser) {
    return (
      <button
        type="button"
        onClick={() => onSelectUser(person.nickname)}
        className="flex w-20 shrink-0 flex-col items-center rounded-xl p-1.5 text-center transition hover:bg-surface-muted"
      >
        {body}
      </button>
    );
  }

  return (
    <Link
      href={`/u/${encodeURIComponent(person.nickname)}`}
      className="flex w-20 shrink-0 flex-col items-center rounded-xl p-1.5 text-center transition hover:bg-surface-muted"
    >
      {body}
    </Link>
  );
}
