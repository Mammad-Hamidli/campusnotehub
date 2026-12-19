'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Bookmark, BookOpenText, Clock, Download, FileText, Loader2, Plus, Search, Share2, Star, Trash2, UserRound, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useConfirm, useToast } from '@/components/ui/Feedback';
import { SectionHeading } from '@/components/ui/SectionHeading';
import { BackLink } from '@/components/ui/BackLink';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';
import { fetchWithSwr, invalidateClientCache } from '@/lib/cache/client-swr';
import { haptic } from '@/lib/ui/haptics';
import { FileChip } from './FileChip';
import { CreatorHandle, type CreatorStats } from './CreatorHandle';
import { StarRating } from './StarRating';

type Note = {
  id: string;
  title: string;
  description?: string;
  subject: string;
  courseCode: string | null;
  status?: string;
  isAnonymous?: boolean;
  ratingAvg: number;
  /** Unique reviewers. */
  ratingCount: number;
  downloadCount: number;
  publishedAt: string | null;
  universities: { id: string; code: string }[];
  seller: { nickname: string; isVerified: boolean; isAnonymous?: boolean; exchangeCountry?: string | null; stats: CreatorStats | null } | null;
  attachment: { fileName: string; mime: string; sizeBytes: number } | null;
  viewerIsSeller: boolean;
  viewerCanDownload: boolean;
  viewerSaved: boolean;
  viewerRating: number | null;
};

/** Cross-component bookmark sync (listing <-> Saved Items) within the tab. */
export const SAVED_EVENT = 'campusnotehub:note-saved';
type SavedDetail = { noteId: string; saved: boolean };

/**
 * The UniNotes listing, and (source="saved") the dashboard's Saved Items.
 *
 * Notes are free: every signed-in reader can download and rate. The flags
 * come from the server and are only UI hints; the file and review routes
 * re-check the session on each request.
 */
export function NotesList({
  canUpload = false,
  embedded = false,
  source = 'all',
  backHref = '/dashboard',
}: {
  canUpload?: boolean;
  embedded?: boolean;
  source?: 'all' | 'saved';
  /** Standalone page only: where Back leads when there is no in-app history. */
  backHref?: string;
} = {}) {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const Heading = embedded ? 'h2' : 'h1';
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [pendingNotes, setPendingNotes] = useState<Note[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);

  const patch = (noteId: string, change: Partial<Note>) =>
    setNotes((prev) => prev?.map((n) => (n.id === noteId ? { ...n, ...change } : n)) ?? prev);

  const load = useCallback(
    (signal?: AbortSignal) => {
      if (source === 'saved') {
        const applySaved = (body: { notes?: Note[]; pendingNotes?: Note[] }) => {
          if (signal?.aborted) return;
          setNotes(body.notes ?? []);
          setPendingNotes(Array.isArray(body.pendingNotes) ? body.pendingNotes : []);
        };
        return fetchWithSwr<{ notes?: Note[]; pendingNotes?: Note[] }>({
          key: 'notes:saved',
          scope: 'user:current',
          ttlMs: 60_000,
          swrMs: 15 * 60_000,
          fetcher: async () => {
            const res = await fetch('/api/notes/saved', { signal });
            if (!res.ok) throw new Error(String(res.status));
            return (await res.json()) as { notes?: Note[]; pendingNotes?: Note[] };
          },
          onUpdate: applySaved,
        })
          .then(applySaved)
          .catch((e) => {
            if ((e as Error)?.name !== 'AbortError') {
              setNotes([]);
              setPendingNotes([]);
            }
          });
      }

      const apply = (body: { notes?: Note[]; pendingNotes?: Note[] }) => {
        if (signal?.aborted) return;
        setNotes(body.notes ?? []);
        setPendingNotes(Array.isArray(body.pendingNotes) ? body.pendingNotes : []);
      };

      return fetchWithSwr<{ notes?: Note[]; pendingNotes?: Note[] }>({
        key: 'notes:recent:50',
        scope: 'user:current',
        ttlMs: 90_000,
        swrMs: 5 * 60_000,
        fetcher: async () => {
          const res = await fetch('/api/notes?sort=recent&limit=50');
          if (!res.ok) throw new Error(String(res.status));
          return (await res.json()) as { notes?: Note[]; pendingNotes?: Note[] };
        },
        onUpdate: apply,
      })
        .then(apply)
        .catch(() => {
          if (!signal?.aborted) {
            setNotes([]);
            setPendingNotes([]);
          }
        });
    },
    [source],
  );

  async function withdrawNote(note: Note) {
    const ok = await confirm({
      title: t('notes.withdrawTitle'),
      body: t('notes.withdrawConfirm', { title: note.title }),
      confirmLabel: t('notes.withdrawButton'),
    });
    if (!ok) return;
    setWithdrawingId(note.id);
    try {
      const res = await fetch(`/api/notes/${encodeURIComponent(note.id)}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(t(body.error ?? 'errors.generic'));
        return;
      }
      setPendingNotes((prev) => prev.filter((n) => n.id !== note.id));
      invalidateClientCache('notes:recent:50', 'user:current');
      toast.success(t('notes.withdrawn'));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setWithdrawingId(null);
    }
  }

  const filteredNotes = useMemo(() => {
    if (!notes) return null;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((n) => {
      const hay = [
        n.title,
        n.subject,
        n.courseCode ?? '',
        n.description ?? '',
        ...n.universities.map((u) => u.code),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [notes, searchQuery]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Instant sync: another list toggled a bookmark.
  useEffect(() => {
    const onSaved = (event: Event) => {
      const { noteId, saved } = (event as CustomEvent<SavedDetail>).detail;
      if (source === 'saved') {
        if (saved) void load();
        else setNotes((prev) => prev?.filter((n) => n.id !== noteId) ?? prev);
      } else {
        setNotes((prev) => prev?.map((n) => (n.id === noteId ? { ...n, viewerSaved: saved } : n)) ?? prev);
      }
    };
    window.addEventListener(SAVED_EVENT, onSaved);
    return () => window.removeEventListener(SAVED_EVENT, onSaved);
  }, [source, load]);

  async function shareNote(note: Note) {
    haptic('light');
    const url = `${window.location.origin}/notes`;
    const title = note.title;
    const text = `${note.title} — ${note.subject} · CampusNoteHub`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text, url });
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('notes.linkCopied'));
    } catch {
      toast.error(t('errors.generic'));
    }
  }

  async function toggleSaved(note: Note) {
    const next = !note.viewerSaved;
    const broadcast = (saved: boolean) =>
      window.dispatchEvent(new CustomEvent<SavedDetail>(SAVED_EVENT, { detail: { noteId: note.id, saved } }));
    broadcast(next); // optimistic
    try {
      const res = await fetch(`/api/notes/${note.id}/save`, { method: next ? 'PUT' : 'DELETE' });
      if (!res.ok) {
        broadcast(!next);
        toast.error(t('notes.saved.failed'));
        return;
      }
      invalidateClientCache('notes:recent:50', 'user:current');
      invalidateClientCache('notes:saved', 'user:current');
      toast.success(t(next ? 'notes.saved.added' : 'notes.saved.removed'));
    } catch {
      broadcast(!next);
      toast.error(t('notes.saved.failed'));
    }
  }

  return (
    <div className={embedded ? 'w-full' : 'mx-auto w-full max-w-3xl px-4 py-8 sm:px-6'}>
      {!embedded && <BackLink fallbackHref={backHref} className="mb-3" />}
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <SectionHeading
          as={Heading}
          icon={source === 'saved' ? Bookmark : BookOpenText}
          title={t(source === 'saved' ? 'notes.saved.title' : 'notes.title')}
          subtitle={t(source === 'saved' ? 'notes.saved.subtitle' : 'notes.subtitle')}
        />
        <div className="flex items-center gap-2">
          {canUpload && source === 'all' && (
            <Link href="/notes/new" className="btn-primary">
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {t('notes.upload.title')}
            </Link>
          )}
        </div>
      </header>

      {source === 'all' && (
        <div className="relative mb-4">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('notes.searchPlaceholder')}
            aria-label={t('notes.searchPlaceholder')}
            className="input w-full py-2 pl-10 pr-9 text-sm"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={t('common.close')}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-fg-subtle hover:text-fg"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {source === 'all' && pendingNotes.length > 0 && (
        <section className="mb-5 space-y-2.5" aria-labelledby="pending-notes-heading">
          <h2 id="pending-notes-heading" className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-muted">
            <Clock className="h-3.5 w-3.5 text-warn" aria-hidden="true" />
            {t('notes.pendingSectionTitle')}
          </h2>
          <ul className="space-y-2.5">
            {pendingNotes.map((note) => (
              <li key={note.id} className="card border border-warn/35 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-fg">{note.title}</span>
                      <span className="rounded-full bg-warn-soft px-2 py-0.5 text-2xs font-medium text-warn-fg">
                        {t('notes.pendingBadge')}
                      </span>
                    </div>
                    <p className="mt-0.5 text-2xs text-fg-muted">
                      {note.subject}
                      {note.courseCode ? ` · ${note.courseCode}` : ''}
                      {note.universities.length > 0 ? ` · ${note.universities.map((u) => u.code).join(', ')}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void withdrawNote(note)}
                    disabled={withdrawingId === note.id}
                    className="btn-secondary h-8 shrink-0 gap-1.5 border-danger/40 px-3 text-xs text-danger hover:bg-danger-soft"
                  >
                    {withdrawingId === note.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {t('notes.withdrawButton')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {filteredNotes === null && (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-fg-subtle" aria-hidden="true" />
        </div>
      )}

      {filteredNotes?.length === 0 && (
        <div className="card flex flex-col items-center p-10 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent-soft">
            {source === 'saved' ? (
              <Bookmark className="h-6 w-6 text-accent" aria-hidden="true" />
            ) : (
              <BookOpenText className="h-6 w-6 text-accent" aria-hidden="true" />
            )}
          </span>
          <p className="mt-3 text-sm text-fg-muted">
            {searchQuery.trim()
              ? t('notes.searchEmpty')
              : t(source === 'saved' ? 'notes.saved.empty' : 'notes.empty')}
          </p>
        </div>
      )}

      <ul className="space-y-3">
        {filteredNotes?.map((note) => (
          <li key={note.id} className="card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <FileText className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-semibold text-fg">{note.title}</h2>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-1 break-words text-2xs text-fg-muted">
                  <span>
                    {note.subject}
                    {note.courseCode ? ` · ${note.courseCode}` : ''}
                    {note.universities.length > 0 ? ` · ${note.universities.map((u) => u.code).join(', ')}` : ''}
                  </span>
                  {(note.isAnonymous || note.seller?.isAnonymous) ? (
                    <span className="inline-flex items-center gap-1 text-fg-subtle">
                      {' · '}
                      <UserRound className="h-3 w-3" aria-hidden="true" />
                      {t('notes.anonymousStudent')}
                    </span>
                  ) : note.seller ? (
                    <>
                      <span>{' · '}</span>
                      <CreatorHandle nickname={note.seller.nickname} stats={note.seller.stats} />
                      <ExchangeBadge countryCode={note.seller.exchangeCountry} />
                    </>
                  ) : null}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void shareNote(note)}
                  aria-label={t('notes.share')}
                  title={t('notes.share')}
                  className="rounded-lg p-1.5 text-fg-subtle transition hover:bg-surface-inset hover:text-fg"
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void toggleSaved(note)}
                  aria-pressed={note.viewerSaved}
                  aria-label={t(note.viewerSaved ? 'notes.saved.remove' : 'notes.saved.add')}
                  title={t(note.viewerSaved ? 'notes.saved.remove' : 'notes.saved.add')}
                  className={`rounded-lg p-1.5 transition hover:bg-surface-inset ${
                    note.viewerSaved ? 'text-accent' : 'text-fg-subtle hover:text-fg'
                  }`}
                >
                  <Bookmark className={`h-4 w-4 ${note.viewerSaved ? 'fill-current' : ''}`} aria-hidden="true" />
                </button>
              </div>
            </div>

            {note.attachment && (
              <div className="mt-3">
                <FileChip
                  noteId={note.id}
                  fileName={note.attachment.fileName}
                  mime={note.attachment.mime}
                  sizeBytes={note.attachment.sizeBytes}
                  downloadLabel={t('notes.download')}
                  locked={!note.viewerCanDownload}
                  lockedLabel={t('notes.signInToDownload')}
                />
              </div>
            )}

            <div className="mt-2 flex flex-wrap items-center gap-3">
              <p className="flex items-center gap-3 text-2xs tabular-nums text-fg-subtle">
                <span className="inline-flex items-center gap-1">
                  <Download className="h-3 w-3" aria-hidden="true" />
                  {t('notes.stats.downloads', { n: note.downloadCount })}
                </span>
                {note.ratingCount > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Star className="h-3 w-3 fill-current text-warn" aria-hidden="true" />
                    {t('notes.reviews.summary', { avg: note.ratingAvg.toFixed(1), count: note.ratingCount })}
                  </span>
                )}
              </p>

              <div className="ml-auto flex items-center gap-2">
                {!note.viewerIsSeller && note.viewerCanDownload && (
                  <StarRating
                    noteId={note.id}
                    initial={note.viewerRating}
                    onRated={(r) =>
                      patch(note.id, { viewerRating: r.rating, ratingAvg: r.ratingAvg, ratingCount: r.ratingCount })
                    }
                  />
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
