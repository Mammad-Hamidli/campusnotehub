'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Contact, Loader2, MapPin, Navigation, ShieldOff, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';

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
  contactsSynced: boolean;
};

type ContactsManager = {
  select?: (props: string[], options?: { multiple?: boolean }) => Promise<{ tel?: string[] }[]>;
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
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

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
          toast.success(t('search.locationSaved'));
          await load();
        } catch {
          toast.error(t('errors.generic'));
        } finally {
          setLocating(false);
        }
      },
      () => {
        setLocating(false);
        toast.error(t('search.locationDenied'));
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  }

  async function syncPhones(phones: string[]) {
    if (phones.length === 0) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/search/recommendations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phones: phones.slice(0, 200) }),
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
        const picked = await contactsApi.select(['tel'], { multiple: true });
        const numbers = picked.flatMap((c) => c.tel ?? []).filter(Boolean);
        if (numbers.length > 0) {
          await syncPhones(numbers);
          return;
        }
      } catch {
        // User cancelled or Contact Picker failed -> fall back to manual modal.
      }
    }
    setManualModal(true);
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
          <h2 id="nearby-row-title" className="flex items-center gap-1.5 text-sm font-semibold text-fg">
            <MapPin className="h-4 w-4 text-accent" aria-hidden="true" />
            {t('search.nearbyTitle')}
          </h2>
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
          <p className="mt-2 text-xs text-fg-muted">{t('search.locationPrompt')}</p>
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
                onSelectUser={onSelectUser}
              />
            ))}
          </div>
        )}
      </section>

      {/* Row 2: From Contacts */}
      <section className="card p-4" aria-labelledby="contacts-row-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="contacts-row-title" className="flex items-center gap-1.5 text-sm font-semibold text-fg">
            <Contact className="h-4 w-4 text-accent" aria-hidden="true" />
            {t('search.contactsTitle')}
          </h2>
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

        {data.contacts.length === 0 ? (
          <p className="mt-2 text-xs text-fg-muted">
            {t(data.contactsSynced ? 'search.contactsEmpty' : 'search.contactsPrompt')}
          </p>
        ) : (
          <div className="-mx-1 mt-3 flex gap-3 overflow-x-auto px-1 pb-1">
            {data.contacts.map((person) => (
              <AvatarTile
                key={person.id}
                person={person}
                sublabel={person.universityCode ?? undefined}
                onSelectUser={onSelectUser}
              />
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
            <textarea
              rows={4}
              value={phonesText}
              onChange={(e) => setPhonesText(e.target.value)}
              placeholder="+994501234567&#10;0551234567"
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
                  const list = phonesText
                    .split(/[\n,;]+/)
                    .map((s) => s.trim())
                    .filter(Boolean);
                  void syncPhones(list);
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

function AvatarTile({
  person,
  sublabel,
  onSelectUser,
}: {
  person: RecommendedUser;
  sublabel?: string;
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
