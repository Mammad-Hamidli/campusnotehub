'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { BackLink } from '@/components/ui/BackLink';
import { useSearchParams } from 'next/navigation';
import {
  AtSign,
  BadgeCheck,
  Check,
  ChevronRight,
  Download,
  KeyRound,
  Loader2,
  LogOut,
  MapPin,
  Monitor,
  Moon,
  Palette,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import { Logo } from '@/components/ui/Logo';
import { useLocale, useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import { useTheme, type ThemePreference } from '@/lib/theme/ThemeProvider';
import { LOCALES, LOCALE_META } from '@/lib/i18n/dictionaries';
import { VISIBILITY_OPTIONS, VisibilitySelect, type Visibility } from './VisibilitySelect';
import { UNIVERSITIES } from '@/lib/universities';
import { VerificationSection, type IdentityState } from './VerificationSection';
import { DeletionRequestCard } from './DeletionRequestCard';
import { DevicesPanel } from './DevicesPanel';
import { AvatarUploader } from '@/components/profile/AvatarUploader';
import { CountrySelect } from '@/components/ui/CountrySelect';
import { CourseTeacherSettings } from './CourseTeacherSettings';
import { getLocationDeniedMessageKey } from '@/lib/push/client';
import { AZ_NEIGHBOURHOODS, formatLocationLabel } from '@/lib/location/reverse-geocode';
import { PushSettingsCard } from './PushSettingsCard';
import { BiometricPanel } from './BiometricPanel';

type Section = 'profile' | 'verification' | 'privacy' | 'appearance' | 'account';

export type SettingsData = {
  nickname: string;
  mentorType: 'INDIVIDUAL' | 'COURSE' | null;
  /** Saved the moment it is uploaded (POST /api/me/avatar), never by the Save bar. */
  avatarUrl: string | null;
  fullName: string;
  email: string;
  phone: string;
  headline: string;
  bio: string;
  universityId: string;
  exchangeCountry: string;
  exchangeUniversity: string;
  graduationYear: string;
  graduationMonth: string;
  isVerified: boolean;
  showLocation: boolean;
  hasLocation?: boolean;
  locationCity?: string | null;
  discoverableByContacts: boolean;
  allowMentionsFrom: 'EVERYONE' | 'FOLLOWING' | 'NONE';
  showComments: boolean;
  showLikedPosts: boolean;
  privacy: {
    showAvatar: Visibility;
    showRealName: Visibility;
    showEmail: Visibility;
    showPhone: Visibility;
    showUniversity: Visibility;
    showFaculty: Visibility;
    showGraduationYear: Visibility;
  };
};

/**
 * Backed by GET /api/me and PATCH /api/me.
 *
 * There is no separate /api/me/settings, and there should not be: an account
 * screen edits the same columns the profile does, with the same authorization
 * ("are you signed in as this person"). A second endpoint would mean a second
 * copy of the field allow-list that keeps `role` and `accountStatus`
 * un-editable, and the copy is where a privilege-escalation bug appears.
 *
 * NOT editable here, by design:
 *   email / phone - both carry unique HMAC companion columns documented as
 *     surviving account deletion so a banned identity cannot be recycled.
 *     Changing one without the other corrupts that pairing, so an address
 *     change needs its own verified flow.
 *   nickname      - case-insensitively unique at the database level; changing
 *     it also rewrites every shared surface that renders it.
 */
/**
 * An EMPTY record, not sample content.
 *
 * This was a literal profile for "aysel_m" - a name, an email and a phone
 * number that belonged to nobody, shown identically to every signed-in user
 * until they typed over it. The blank shape below exists only to hold the form
 * for the moment before GET /api/me resolves; nothing here is ever displayed
 * as if it were the viewer's data.
 */
const EMPTY: SettingsData = {
  nickname: '',
  mentorType: null,
  avatarUrl: null,
  fullName: '',
  email: '',
  phone: '',
  headline: '',
  bio: '',
  universityId: '',
  exchangeCountry: '',
  exchangeUniversity: '',
  graduationYear: '',
  graduationMonth: '',
  isVerified: false,
  showLocation: true,
  hasLocation: false,
  locationCity: null,
  discoverableByContacts: true,
  allowMentionsFrom: 'EVERYONE',
  showComments: false,
  showLikedPosts: false,
  privacy: {
    showAvatar: 'PUBLIC',
    showRealName: 'VERIFIED_ONLY',
    showEmail: 'PRIVATE',
    showPhone: 'PRIVATE',
    showUniversity: 'PUBLIC',
    showFaculty: 'VERIFIED_ONLY',
    showGraduationYear: 'VERIFIED_ONLY',
  },
};

/**
 * A user document written outside createUser (bootstrap-admin, seed-e2e) can
 * lack a privacy field, and /api/me passes it through as undefined. Rendered
 * as-is, VisibilitySelect looks up an icon for `undefined` and React throws
 * "Element type is invalid". Fall back to the registration default instead.
 */
function asVisibility(value: unknown, fallback: Visibility): Visibility {
  return VISIBILITY_OPTIONS.includes(value as Visibility) ? (value as Visibility) : fallback;
}

const SECTIONS: { id: Section; icon: typeof User }[] = [
  { id: 'profile', icon: User },
  { id: 'verification', icon: BadgeCheck },
  { id: 'privacy', icon: ShieldCheck },
  { id: 'appearance', icon: Palette },
  { id: 'account', icon: KeyRound },
];

const isSection = (value: string | null): value is Section =>
  SECTIONS.some(({ id }) => id === value);

export function SettingsView() {
  const t = useT();
  const toast = useToast();

  /**
   * The open section lives in the URL (?tab=verification), not in state, so
   * the verification banner and the gated-feature messages can link straight
   * to it, and so reload and back/forward keep the user where they were.
   * Switching uses history.replaceState, which Next keeps in sync with
   * useSearchParams without a server round trip.
   */
  const searchParams = useSearchParams();
  const requested = searchParams.get('tab');
  const section: Section = isSection(requested) ? requested : 'profile';
  const setSection = (next: Section) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', next);
    window.history.replaceState(null, '', `?${params.toString()}`);
  };

  /** Role and verification status: read-only here, and not part of the form. */
  const [identity, setIdentity] = useState<IdentityState | null>(null);
  const [data, setData] = useState<SettingsData>(EMPTY);
  const [baseline, setBaseline] = useState<SettingsData>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  /**
   * The real account, from GET /api/me. Both `data` and `baseline` are set
   * from it so the dirty check compares against what is actually stored rather
   * than against a placeholder, which would have marked an untouched form as
   * having unsaved changes the moment it loaded.
   */
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/me', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!body?.user) return;
        const u = body.user;
        const next: SettingsData = {
          nickname: u.nickname ?? '',
          mentorType: u.mentorType === 'COURSE' || u.mentorType === 'INDIVIDUAL' ? u.mentorType : null,
          avatarUrl: u.avatarUrl ?? null,
          fullName: u.fullName ?? '',
          email: u.email ?? '',
          phone: u.phone ?? '',
          headline: u.headline ?? '',
          bio: u.bio ?? '',
          universityId: u.university?.code ?? '',
          exchangeCountry: u.exchangeCountry ?? '',
          exchangeUniversity: u.exchangeUniversity ?? '',
          graduationYear: u.graduationYear ? String(u.graduationYear) : '',
          graduationMonth: u.graduationMonth ? String(u.graduationMonth) : '',
          isVerified: Boolean(u.isVerified),
          showLocation: u.showLocation !== false,
          hasLocation: Boolean(u.hasLocation),
          locationCity: typeof u.locationCity === 'string' ? u.locationCity : null,
          discoverableByContacts: u.discoverableByContacts !== false,
          allowMentionsFrom:
            u.allowMentionsFrom === 'FOLLOWING' || u.allowMentionsFrom === 'NONE'
              ? u.allowMentionsFrom
              : 'EVERYONE',
          showComments: u.showComments === true,
          showLikedPosts: u.showLikedPosts === true,
          privacy: {
            showAvatar: asVisibility(u.showAvatar, EMPTY.privacy.showAvatar),
            showRealName: asVisibility(u.showRealName, EMPTY.privacy.showRealName),
            showEmail: asVisibility(u.showEmail, EMPTY.privacy.showEmail),
            showPhone: asVisibility(u.showPhone, EMPTY.privacy.showPhone),
            showUniversity: asVisibility(u.showUniversity, EMPTY.privacy.showUniversity),
            showFaculty: asVisibility(u.showFaculty, EMPTY.privacy.showFaculty),
            showGraduationYear: asVisibility(u.showGraduationYear, EMPTY.privacy.showGraduationYear),
          },
        };
        setData(next);
        setBaseline(next);
        setIdentity({
          role: u.role,
          verificationStatus: u.verificationStatus,
          verifiedAt: u.verifiedAt ?? null,
        });
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
    return () => controller.abort();
  }, []);

  const dirty = useMemo(
    () => JSON.stringify(data) !== JSON.stringify(baseline),
    [data, baseline],
  );


  /**
   * Persists the form through PATCH /api/me.
   *
   * This used to be a commented-out fetch followed by
   * `await new Promise(r => setTimeout(r, 500))` - a simulated round trip. The
   * form therefore ALWAYS reported success: it cleared the dirty flag and
   * showed the green tick while nothing was written, so every change was gone
   * on the next reload. That is the same simulated-success pattern the
   * composer had, and it is the reason this screen looked finished.
   *
   * Only the fields /api/me actually accepts are sent. `email` and `phone`
   * are deliberately NOT among them - see the allow-list note on that route:
   * both have unique HMAC companion columns that must change together and need
   * a verified flow.
   *
   * Nickname, university and graduation date used to be editable here but were
   * never sent: a change to only those took the "nothing to send" branch below,
   * reported "Saved", and was gone on the next reload. Every editable input on
   * this form now has a field in the patch.
   */
  async function save() {
    if (!dirty || saving) return;
    setSaving(true);
    setSaveError(null);

    try {
      /**
       * Only the fields that actually CHANGED are sent.
       *
       * Sending the whole form every time looks harmless and is not. The
       * server validates each field it receives, so an account whose stored
       * value no longer satisfies the current rules - a `fullName` containing
       * a digit, say, which the name regex rejects because names on an ID
       * document do not have them - would fail validation on a save the user
       * made to something else entirely. The effect is a settings page that
       * refuses every change with an opaque "validation failed" and no way to
       * find out which field is at fault, for a value the user never touched.
       *
       * A diff also means a privacy-only change cannot trip a name rule, and
       * it keeps the audit surface honest: the request describes what the user
       * did, not everything the form happened to be holding.
       */
      const patch: Record<string, unknown> = {};

      if (data.nickname.trim() !== baseline.nickname.trim()) patch.nickname = data.nickname.trim();
      if (data.universityId !== baseline.universityId && data.universityId) patch.universityId = data.universityId;
      if (data.exchangeCountry !== baseline.exchangeCountry) {
        patch.exchangeCountry = data.universityId === 'EXCHANGE' && data.exchangeCountry ? data.exchangeCountry : null;
      }
      if (data.exchangeUniversity !== baseline.exchangeUniversity) {
        patch.exchangeUniversity =
          data.universityId === 'EXCHANGE' && data.exchangeUniversity.trim()
            ? data.exchangeUniversity.trim()
            : null;
      }
      if (data.graduationYear !== baseline.graduationYear) {
        patch.graduationYear = data.graduationYear ? Number(data.graduationYear) : null;
      }
      if (data.graduationMonth !== baseline.graduationMonth) {
        patch.graduationMonth = data.graduationMonth ? Number(data.graduationMonth) : null;
      }
      if (data.fullName.trim() !== baseline.fullName.trim()) patch.fullName = data.fullName.trim();
      if (data.headline.trim() !== baseline.headline.trim()) patch.headline = data.headline.trim();
      if (data.bio.trim() !== baseline.bio.trim()) patch.bio = data.bio.trim();
      if (data.showLocation !== baseline.showLocation) patch.showLocation = data.showLocation;
      if (data.discoverableByContacts !== baseline.discoverableByContacts) {
        patch.discoverableByContacts = data.discoverableByContacts;
      }
      if (data.allowMentionsFrom !== baseline.allowMentionsFrom) {
        patch.allowMentionsFrom = data.allowMentionsFrom;
      }
      if (data.showComments !== baseline.showComments) {
        patch.showComments = data.showComments;
      }
      if (data.showLikedPosts !== baseline.showLikedPosts) {
        patch.showLikedPosts = data.showLikedPosts;
      }

      for (const key of [
        'showAvatar',
        'showRealName',
        'showEmail',
        'showPhone',
        'showUniversity',
        'showFaculty',
        'showGraduationYear',
      ] as const) {
        if (data.privacy[key] !== baseline.privacy[key]) patch[key] = data.privacy[key];
      }

      // `dirty` is computed over the whole object, which includes fields this
      // form cannot submit (email, phone). If none of the editable
      // ones moved there is nothing to send, and PATCH would 400 on an empty
      // body.
      if (Object.keys(patch).length === 0) {
        setBaseline(data);
        toast.success(t('settings.saved'));
        return;
      }

      const response = await fetch('/api/me', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });

      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        // The baseline is left alone, so the form stays dirty and the user can
        // retry without retyping. Reporting success here is what the previous
        // version did unconditionally.
        //
        // The server returns per-field errors; naming the offending field is
        // the difference between a fixable message and a dead end.
        const fields = payload?.fields as Record<string, string[]> | undefined;
        const firstField = fields ? Object.keys(fields)[0] : undefined;
        setSaveError(firstField ? fields![firstField][0] : (payload?.error ?? 'errors.generic'));
        return;
      }

      // The form now holds what was stored (trimmed the way the server trims),
      // so a reload shows exactly this and the dirty check starts clean.
      const saved: SettingsData = {
        ...data,
        nickname: data.nickname.trim(),
        fullName: data.fullName.trim(),
        headline: data.headline.trim(),
        bio: data.bio.trim(),
      };
      setData(saved);
      setBaseline(saved);
      toast.success(t('settings.saved'));
    } catch {
      setSaveError('errors.generic');
    } finally {
      setSaving(false);
    }
  }

  const patch = (next: Partial<SettingsData>) => setData((prev) => ({ ...prev, ...next }));
  const patchPrivacy = (next: Partial<SettingsData['privacy']>) =>
    setData((prev) => ({ ...prev, privacy: { ...prev.privacy, ...next } }));

  return (
    <div className="min-h-dvh overflow-x-clip">
      <header className="sticky top-0 z-30 border-b border-edge bg-surface/90 pt-[env(safe-area-inset-top,0px)] backdrop-blur">
        <div className="mx-auto flex min-h-14 max-w-shell items-center justify-between gap-3 px-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <Logo href="/dashboard" />
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
            <span className="truncate text-sm font-medium text-fg">{t('settings.title')}</span>
          </div>
          <BackLink fallbackHref="/dashboard" />
        </div>
      </header>

      <div className="mx-auto max-w-shell px-3 py-5 sm:px-6 sm:py-8 lg:px-8">
        {/* minmax(0,1fr), not 1fr: a grid track defaults to min-content, so a
            wide child (a table, a long unbroken string) stretches the column
            past the viewport instead of scrolling inside it. */}
        <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
          {/* Section nav. Horizontal scroll pills on mobile, vertical rail on desktop. */}
          <nav aria-label={t('settings.title')} className="min-w-0 lg:sticky lg:top-20 lg:self-start">
            <ul className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] lg:flex-col lg:gap-1 lg:overflow-visible">
              {SECTIONS.map(({ id, icon: Icon }) => (
                <li key={id} className="shrink-0 lg:w-full">
                  <button
                    type="button"
                    onClick={() => setSection(id)}
                    aria-current={section === id ? 'page' : undefined}
                    className={`flex w-full items-center gap-2 rounded-full border px-3.5 py-2 text-sm
                                transition-colors duration-150 lg:rounded-lg lg:border-0 lg:px-3 ${
                                  section === id
                                    ? 'border-mark bg-mark font-medium text-mark-fg lg:bg-surface-inset lg:text-fg'
                                    : 'border-edge bg-surface text-fg-muted hover:bg-surface-muted hover:text-fg lg:bg-transparent'
                                }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {t(`settings.nav.${id}`)}
                    {/* The section's state at a glance, from any tab. Paired
                        with a text alternative so it is not colour alone. */}
                    {id === 'verification' && identity && (
                      <span
                        className={`ml-auto h-2 w-2 shrink-0 rounded-full ${
                          identity.verificationStatus === 'VERIFIED' ? 'bg-verified' : 'bg-warn'
                        }`}
                      >
                        <span className="sr-only">
                          {t(
                            identity.verificationStatus === 'VERIFIED'
                              ? 'settings.verification.status.verified'
                              : 'settings.verification.status.unverified',
                          )}
                        </span>
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          <div className="min-w-0 space-y-6">
            {section === 'profile' && (
              <>
                <ProfileSection
                  data={data}
                  universityLocked={baseline.isVerified && Boolean(baseline.universityId)}
                  nameLocked={baseline.isVerified}
                  onChange={patch}
                  onAvatarChange={(avatarUrl) => {
                    // Already persisted by the upload - move the baseline too, so
                    // a new picture never shows up as an unsaved change.
                    setData((prev) => ({ ...prev, avatarUrl }));
                    setBaseline((prev) => ({ ...prev, avatarUrl }));
                  }}
                />
                {data.mentorType === 'COURSE' && <CourseTeacherSettings />}
              </>
            )}
            {section === 'verification' && (
              <VerificationSection
                identity={identity}
                loadFailed={loaded && !identity}
                onStatusChange={(verificationStatus) =>
                  setIdentity((prev) => (prev ? { ...prev, verificationStatus } : prev))
                }
              />
            )}
            {section === 'privacy' && (
              <PrivacySection
                privacy={data.privacy}
                showLocation={data.showLocation}
                hasLocation={Boolean(data.hasLocation)}
                locationCity={data.locationCity ?? null}
                discoverableByContacts={data.discoverableByContacts}
                allowMentionsFrom={data.allowMentionsFrom}
                showComments={data.showComments}
                showLikedPosts={data.showLikedPosts}
                onChange={patchPrivacy}
                onToggleLocation={(next) => patch({ showLocation: next })}
                onToggleDiscoverable={(next) => patch({ discoverableByContacts: next })}
                onChangeMentions={(next) => patch({ allowMentionsFrom: next })}
                onToggleComments={(next) => patch({ showComments: next })}
                onToggleLikedPosts={(next) => patch({ showLikedPosts: next })}
                onLocationSaved={(city) => {
                  setData((prev) => ({ ...prev, hasLocation: true, locationCity: city ?? null }));
                  setBaseline((prev) => ({ ...prev, hasLocation: true, locationCity: city ?? null }));
                }}
                onLocationCleared={() => {
                  setData((prev) => ({ ...prev, hasLocation: false, locationCity: null }));
                  setBaseline((prev) => ({ ...prev, hasLocation: false, locationCity: null }));
                }}
              />
            )}
            {section === 'appearance' && <AppearanceSection />}
            {section === 'account' && <AccountSection />}
          </div>
        </div>
      </div>

      {/*
        Save bar appears only when something changed, and it is sticky at the
        bottom. A permanently visible Save button on a settings page trains
        people to hunt for it; one that appears on the first edit tells them
        there is something to save without them having to look.
      */}
      {(dirty || saveError !== null) &&
        section !== 'appearance' &&
        section !== 'verification' && (
        <div className="sticky bottom-0 z-30 border-t border-edge bg-surface/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur">
          <div className="mx-auto flex max-w-shell flex-wrap items-center justify-between gap-3 px-3 py-3 sm:px-6 lg:px-8">
            <p className="text-xs text-fg-muted" aria-live="polite">
              {saveError ? (
                // A failure must be visible. The previous version could not
                // fail, so there was nowhere for this to go.
                <span className="text-danger">{t(saveError)}</span>
              ) : (
                t('common.saveChanges')
              )}
            </p>
            {dirty && (
              <div className="flex gap-2">
                <button type="button" onClick={() => setData(baseline)} className="btn-secondary h-8 text-xs">
                  {t('common.discard')}
                </button>
                <button type="button" onClick={save} disabled={saving} className="btn-primary h-8 text-xs">
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {t('common.saveChanges')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function ProfileSection({
  data,
  universityLocked,
  nameLocked,
  onChange,
  onAvatarChange,
}: {
  data: SettingsData;
  /**
   * Verified against a student card from the stored university, so moving
   * elsewhere is refused. An account with NO university (a quick-login or
   * older signup) can always add one.
   */
  universityLocked: boolean;
  /** Verified accounts keep the legal name from their verified ID card. */
  nameLocked: boolean;
  onChange: (patch: Partial<SettingsData>) => void;
  onAvatarChange: (avatarUrl: string | null) => void;
}) {
  const t = useT();

  return (
    <>
      <Card title={t('settings.profile.title')} description={t('settings.profile.description')}>
        {/* This was an initials circle next to a button with no onClick. The
            uploader is the same one /profile uses. */}
        <Row label={t('settings.profile.avatar')} hint={t('settings.profile.avatarHint')}>
          <div className="flex justify-start">
            <AvatarUploader
              nickname={data.nickname}
              avatarUrl={data.avatarUrl}
              verified={data.isVerified}
              onChange={onAvatarChange}
            />
          </div>
        </Row>

        <Row label={t('auth.register.nickname')} hint={t('auth.register.nicknameHint')} htmlFor="nickname">
          <div className="relative">
            <AtSign
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle"
              aria-hidden="true"
            />
            <input
              id="nickname"
              value={data.nickname}
              maxLength={24}
              onChange={(e) => onChange({ nickname: e.target.value.replace(/\s/g, '') })}
              className="input pl-8"
            />
          </div>
        </Row>

        <Row label={t('settings.profile.headline')} htmlFor="headline">
          <input
            id="headline"
            value={data.headline}
            maxLength={160}
            placeholder={t('settings.profile.headlinePlaceholder')}
            onChange={(e) => onChange({ headline: e.target.value })}
            className="input"
          />
        </Row>

        <Row label={t('settings.profile.bio')} htmlFor="bio">
          <textarea
            id="bio"
            rows={3}
            value={data.bio}
            maxLength={1000}
            onChange={(e) => onChange({ bio: e.target.value })}
            className="input resize-none"
          />
        </Row>
      </Card>

      <Card title={t('settings.academic.title')} description={t('settings.academic.description')}>
        <Row
          label={t('auth.register.university')}
          hint={
            universityLocked
              ? t('settings.academic.universityLocked')
              : data.universityId
                ? undefined
                : t('settings.academic.universityMissing')
          }
          htmlFor="university"
        >
          <select
            id="university"
            value={data.universityId}
            disabled={universityLocked}
            onChange={(e) => {
              const nextUni = e.target.value;
              onChange({
                universityId: nextUni,
                ...(nextUni !== 'EXCHANGE' ? { exchangeCountry: '', exchangeUniversity: '' } : {}),
              });
            }}
            className="input appearance-none disabled:cursor-not-allowed disabled:opacity-70"
          >
            {/* Without a blank option an account with no university showed the
                FIRST one as if it were stored. */}
            <option value="" disabled>
              —
            </option>
            {UNIVERSITIES.map((uni) => (
              <option key={uni.id} value={uni.id}>
                {uni.id === 'EXCHANGE' ? 'International' : `${uni.id} — ${uni.az}`}
              </option>
            ))}
          </select>
        </Row>

        {data.universityId === 'EXCHANGE' && (
          <>
            <Row label={t('auth.register.country')} htmlFor="exchangeCountry">
              <CountrySelect
                id="exchangeCountry"
                value={data.exchangeCountry}
                disabled={universityLocked}
                onChange={(code) => onChange({ exchangeCountry: code })}
              />
            </Row>
            <Row label={t('auth.register.internationalUniversity')} htmlFor="exchangeUniversity">
              <input
                id="exchangeUniversity"
                value={data.exchangeUniversity}
                disabled={universityLocked}
                maxLength={120}
                onChange={(e) => onChange({ exchangeUniversity: e.target.value })}
                placeholder={t('auth.register.internationalUniversityPlaceholder')}
                className="input disabled:cursor-not-allowed disabled:opacity-70"
              />
            </Row>
          </>
        )}

        <Row label={t('auth.register.graduationDate')} htmlFor="gradYear">
          <div className="grid grid-cols-2 gap-2">
            <input
              id="gradYear"
              type="number"
              value={data.graduationYear}
              onChange={(e) => onChange({ graduationYear: e.target.value })}
              className="input tabular"
            />
            <select
              aria-label={t('auth.register.graduationMonth')}
              value={data.graduationMonth}
              onChange={(e) => onChange({ graduationMonth: e.target.value })}
              className="input appearance-none"
            >
              <option value="">—</option>
              {Array.from({ length: 12 }, (_, i) => String(i + 1)).map((m) => (
                <option key={m} value={m}>
                  {m.padStart(2, '0')}
                </option>
              ))}
            </select>
          </div>
        </Row>

        {/* Editing the legal name is what reopens verification, so it lives
            here with an explicit warning rather than silently among the rest. */}
        <Row
          label={t('settings.privacy.realName')}
          hint={nameLocked ? t('settings.privacy.nameLocked') : t('settings.privacy.realNameHint')}
          htmlFor="fullName"
        >
          <input
            id="fullName"
            value={data.fullName}
            disabled={nameLocked}
            onChange={(e) => onChange({ fullName: e.target.value })}
            className="input disabled:cursor-not-allowed disabled:opacity-60"
          />
        </Row>
      </Card>
    </>
  );
}

function PrivacySection({
  privacy,
  showLocation,
  hasLocation,
  locationCity,
  discoverableByContacts,
  allowMentionsFrom,
  showComments,
  showLikedPosts,
  onChange,
  onToggleLocation,
  onToggleDiscoverable,
  onChangeMentions,
  onToggleComments,
  onToggleLikedPosts,
  onLocationSaved,
  onLocationCleared,
}: {
  privacy: SettingsData['privacy'];
  showLocation: boolean;
  hasLocation: boolean;
  locationCity: string | null;
  discoverableByContacts: boolean;
  allowMentionsFrom: 'EVERYONE' | 'FOLLOWING' | 'NONE';
  showComments: boolean;
  showLikedPosts: boolean;
  onChange: (patch: Partial<SettingsData['privacy']>) => void;
  onToggleLocation: (next: boolean) => void;
  onToggleDiscoverable: (next: boolean) => void;
  onChangeMentions: (next: 'EVERYONE' | 'FOLLOWING' | 'NONE') => void;
  onToggleComments: (next: boolean) => void;
  onToggleLikedPosts: (next: boolean) => void;
  onLocationSaved: (city?: string | null) => void;
  onLocationCleared: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [locating, setLocating] = useState(false);
  const [clearingLocation, setClearingLocation] = useState(false);

  function shareLocation() {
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
            body: JSON.stringify({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
          });
          if (!res.ok) throw new Error('failed');
          const body = (await res.json()) as { label?: string | null; city?: string | null };
          const label = body.label ?? body.city ?? null;
          onLocationSaved(label);
          toast.success(label ? t('search.locationSavedLabel', { label }) : t('search.locationSaved'));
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
      { enableHighAccuracy: false, timeout: 10_000 },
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
      const label = body.label ?? body.city ?? null;
      onLocationSaved(label);
      toast.success(label ? t('search.locationSavedLabel', { label }) : t('search.locationSaved'));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setLocating(false);
    }
  }

  async function clearLocation() {
    setClearingLocation(true);
    try {
      const res = await fetch('/api/me/location', { method: 'DELETE' });
      if (!res.ok) throw new Error('failed');
      onLocationCleared();
      toast.success(t('settings.privacy.locationCleared'));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setClearingLocation(false);
    }
  }

  const fields = [
    { key: 'showAvatar', labelKey: 'settings.privacy.avatar', hintKey: 'settings.privacy.avatarHint' },
    { key: 'showRealName', labelKey: 'settings.privacy.realName', hintKey: 'settings.privacy.realNameHint' },
    { key: 'showEmail', labelKey: 'settings.privacy.email' },
    { key: 'showPhone', labelKey: 'settings.privacy.phone' },
    { key: 'showUniversity', labelKey: 'settings.privacy.university' },
    { key: 'showFaculty', labelKey: 'settings.privacy.faculty' },
    { key: 'showGraduationYear', labelKey: 'settings.privacy.graduationYear' },
  ] as const;

  return (
    <>
      <Card title={t('settings.privacy.locationTitle')} description={t('settings.privacy.locationDescription')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-fg">{t('settings.privacy.showLocation')}</p>
            <p className="mt-0.5 text-xs text-fg-muted">{t('settings.privacy.showLocationHint')}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={showLocation}
            onClick={() => onToggleLocation(!showLocation)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              showLocation ? 'bg-accent' : 'bg-surface-inset'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                showLocation ? 'translate-x-5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        <div className="flex flex-col items-stretch justify-between gap-3 border-t border-edge pt-4 sm:flex-row sm:items-center">
          <span className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            {hasLocation
              ? locationCity
                ? `📍 ${locationCity}`
                : t('settings.privacy.locationOnFile')
              : t('settings.privacy.locationNotSet')}
          </span>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <select
              aria-label={t('search.locationManualSelect')}
              defaultValue=""
              disabled={locating}
              onChange={(e) => {
                const v = e.target.value;
                if (v) void saveManualArea(v);
              }}
              className="h-9 rounded-lg border border-edge bg-surface px-2.5 text-xs text-fg sm:h-8"
            >
              <option value="">{t('search.locationManualSelect')}</option>
              {AZ_NEIGHBOURHOODS.map((area) => (
                <option key={area.name} value={area.name}>
                  {formatLocationLabel(area.name, area.city)}
                </option>
              ))}
            </select>
            {hasLocation && (
              <button
                type="button"
                onClick={() => void clearLocation()}
                disabled={clearingLocation}
                className="btn-secondary h-9 w-full justify-center text-xs sm:h-8 sm:w-auto"
              >
                {clearingLocation && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                {t('settings.privacy.clearLocation')}
              </button>
            )}
            <button
              type="button"
              onClick={shareLocation}
              disabled={locating}
              className="btn-secondary h-9 w-full justify-center text-xs sm:h-8 sm:w-auto"
            >
              {locating && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {t(hasLocation ? 'search.refreshLocation' : 'search.enableLocation')}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-edge pt-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-fg">{t('settings.privacy.discoverableByContacts')}</p>
            <p className="mt-0.5 text-xs text-fg-muted">{t('settings.privacy.discoverableByContactsHint')}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={discoverableByContacts}
            onClick={() => onToggleDiscoverable(!discoverableByContacts)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              discoverableByContacts ? 'bg-accent' : 'bg-surface-inset'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                discoverableByContacts ? 'translate-x-5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-edge pt-4">
          <div className="min-w-0 flex-1">
            <label htmlFor="allow-mentions-select" className="text-sm font-medium text-fg">
              {t('settings.privacy.allowMentions')}
            </label>
            <p className="mt-0.5 text-xs text-fg-muted">{t('settings.privacy.allowMentionsHint')}</p>
          </div>
          <select
            id="allow-mentions-select"
            value={allowMentionsFrom}
            onChange={(e) => onChangeMentions(e.target.value as 'EVERYONE' | 'FOLLOWING' | 'NONE')}
            className="h-9 rounded-lg border border-edge bg-surface px-2.5 text-xs font-medium text-fg"
          >
            <option value="EVERYONE">{t('settings.privacy.mentionsEveryone')}</option>
            <option value="FOLLOWING">{t('settings.privacy.mentionsFollowing')}</option>
            <option value="NONE">{t('settings.privacy.mentionsNone')}</option>
          </select>
        </div>
      </Card>

      <Card
        title={t('settings.privacy.activityTitle')}
        description={t('settings.privacy.activityDescription')}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-fg">{t('settings.privacy.showComments')}</p>
            <p className="mt-0.5 text-xs text-fg-muted">{t('settings.privacy.showCommentsHint')}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={showComments}
            onClick={() => onToggleComments(!showComments)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              showComments ? 'bg-accent' : 'bg-surface-inset'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                showComments ? 'translate-x-5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-edge pt-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-fg">{t('settings.privacy.showLikedPosts')}</p>
            <p className="mt-0.5 text-xs text-fg-muted">{t('settings.privacy.showLikedPostsHint')}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={showLikedPosts}
            onClick={() => onToggleLikedPosts(!showLikedPosts)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              showLikedPosts ? 'bg-accent' : 'bg-surface-inset'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                showLikedPosts ? 'translate-x-5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>
      </Card>

      <Card title={t('settings.privacy.title')} description={t('settings.privacy.description')}>
      <p className="rounded-lg bg-surface-muted px-3 py-2.5 text-xs leading-relaxed text-fg-muted">
        {t('settings.privacy.note')}
      </p>

      <ul className="divide-y divide-edge">
        {fields.map(({ key, labelKey, ...rest }) => (
          <li
            key={key}
            className="flex flex-col items-stretch gap-2.5 py-3.5 first:pt-1 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p id={`privacy-${key}`} className="text-sm font-medium text-fg">
                {t(labelKey)}
              </p>
              {'hintKey' in rest && rest.hintKey && (
                <p className="mt-0.5 text-xs text-fg-muted">{t(rest.hintKey)}</p>
              )}
            </div>
            <VisibilitySelect
              value={privacy[key]}
              labelledBy={`privacy-${key}`}
              onChange={(next) => onChange({ [key]: next })}
            />
          </li>
        ))}
      </ul>
    </Card>
    </>
  );
}

function AppearanceSection() {
  const t = useT();
  const { preference, setPreference } = useTheme();
  const { locale, setLocale } = useLocale();

  const themes: { value: ThemePreference; icon: typeof Sun }[] = [
    { value: 'light', icon: Sun },
    { value: 'dark', icon: Moon },
    { value: 'system', icon: Monitor },
  ];

  return (
    <>
      <Card title={t('settings.theme.label')} description={t('settings.theme.description')}>
        {/* Radio cards rather than a dropdown: three mutually exclusive
            options that the user wants to preview, and previewing means
            clicking one and seeing the page change immediately. */}
        <fieldset>
          <legend className="sr-only">{t('settings.theme.label')}</legend>
          <div className="grid grid-cols-3 gap-2">
            {themes.map(({ value, icon: Icon }) => {
              const active = preference === value;
              return (
                <label
                  key={value}
                  className={`flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-lg
                              border p-3 text-center transition-colors duration-150 sm:p-4 ${
                                active
                                  ? 'border-accent bg-accent-soft'
                                  : 'border-edge hover:border-edge-strong hover:bg-surface-muted'
                              }`}
                >
                  <input
                    type="radio"
                    name="theme"
                    value={value}
                    checked={active}
                    onChange={() => setPreference(value)}
                    className="sr-only"
                  />
                  <Icon
                    className={`h-5 w-5 ${active ? 'text-accent' : 'text-fg-subtle'}`}
                    aria-hidden="true"
                  />
                  {/* break-anywhere: "Системная" does not fit a ~95px column
                      at 360px and would otherwise widen the grid track. */}
                  <span
                    className={`break-anywhere text-xs ${
                      active ? 'font-medium text-fg' : 'text-fg-muted'
                    }`}
                  >
                    {t(`settings.theme.${value}`)}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      </Card>

      <Card title={t('settings.language.title')} description={t('settings.language.description')}>
        <fieldset>
          <legend className="sr-only">{t('settings.language.title')}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {LOCALES.map((code) => {
              const active = locale === code;
              return (
                <label
                  key={code}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg
                              border px-3 py-2.5 transition-colors duration-150 ${
                                active
                                  ? 'border-accent bg-accent-soft'
                                  : 'border-edge hover:border-edge-strong hover:bg-surface-muted'
                              }`}
                >
                  <input
                    type="radio"
                    name="locale"
                    value={code}
                    checked={active}
                    onChange={() => setLocale(code)}
                    className="sr-only"
                  />
                  {/* Labelled in its own language — someone looking for
                      Russian is scanning for "Русский", not "Rusca". */}
                  <span lang={code} className={`text-sm ${active ? 'font-medium text-fg' : 'text-fg-muted'}`}>
                    {LOCALE_META[code].native}
                  </span>
                  {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />}
                </label>
              );
            })}
          </div>
        </fieldset>
      </Card>
    </>
  );
}

function AccountSection() {
  const t = useT();

  const actions = [
    { icon: ShieldCheck, labelKey: 'settings.account.security', hintKey: 'settings.account.securityHint', href: '/settings/security' },
    { icon: KeyRound, labelKey: 'settings.account.changePassword', href: '/settings/security#password' },
    { icon: Download, labelKey: 'settings.account.exportData', hintKey: 'settings.account.exportHint', href: '/settings/data' },
  ] as const;

  return (
    <>
      <PushSettingsCard />
      <BiometricPanel embedded />

      <Card title={t('settings.account.title')} description={t('settings.account.description')}>
        <ul className="divide-y divide-edge">
          {actions.map(({ icon: Icon, labelKey, href, ...rest }) => (
            <li key={labelKey}>
              <Link
                href={href}
                className="flex items-center gap-3 py-3.5 transition-colors hover:text-accent"
              >
                <Icon className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-fg">{t(labelKey)}</span>
                  {'hintKey' in rest && rest.hintKey && (
                    <span className="mt-0.5 block text-xs text-fg-muted">{t(rest.hintKey)}</span>
                  )}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
              </Link>
            </li>
          ))}
          <li>
            <a
              href="/logout"
              className="flex items-center gap-3 py-3.5 text-danger transition-opacity hover:opacity-80"
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 text-sm font-medium">{t('nav.logout')}</span>
              <ChevronRight className="h-4 w-4 shrink-0 opacity-70" aria-hidden="true" />
            </a>
          </li>
        </ul>
      </Card>

      <DevicesPanel />

      {/* Destructive actions get their own card with a danger border, well
          away from everything else. It files a request an administrator
          reviews; see DeletionRequestCard. */}
      <DeletionRequestCard />
    </>
  );
}

// ---------------------------------------------------------------------------

function Card({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="card p-4 sm:p-6">
      <div className="mb-4 sm:mb-5">
        <h2 className="text-md font-medium tracking-tight text-fg">{title}</h2>
        {description && <p className="mt-1 text-xs text-fg-muted">{description}</p>}
      </div>
      <div className="space-y-4 sm:space-y-5">{children}</div>
    </section>
  );
}

function Row({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-start sm:gap-4">
      <label htmlFor={htmlFor} className="text-sm font-medium text-fg sm:pt-2">
        {label}
      </label>
      <div className="min-w-0">
        {children}
        {hint && <p className="mt-1.5 text-xs leading-snug text-fg-muted">{hint}</p>}
      </div>
    </div>
  );
}
