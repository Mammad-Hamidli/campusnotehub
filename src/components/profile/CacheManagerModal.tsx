'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  Database,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Mail,
  MessageSquare,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useConfirm, useToast } from '@/components/ui/Feedback';
import {
  clearUnnecessaryCache,
  formatBytes,
  inspectAppCache,
  type CacheCategoryId,
  type CacheSummary,
} from '@/lib/cache/storage-manager';

const CATEGORY_META: Record<CacheCategoryId, { icon: typeof HardDrive; labelKey: string }> = {
  media: { icon: ImageIcon, labelKey: 'profile.cache.categories.media' },
  feed: { icon: MessageSquare, labelKey: 'profile.cache.categories.feed' },
  notifications: { icon: Bell, labelKey: 'profile.cache.categories.notifications' },
  messages: { icon: Mail, labelKey: 'profile.cache.categories.messages' },
  other: { icon: Database, labelKey: 'profile.cache.categories.other' },
};

export function CacheManagerModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const [summary, setSummary] = useState<CacheSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await inspectAppCache();
      setSummary(next);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void refresh();
  }, [open, refresh]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !clearing) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, clearing, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const visibleCategories = summary?.categories.filter((c) => c.items > 0) ?? [];
  const totalBytes = summary?.totalBytes ?? 0;
  const totalItems = summary?.totalItems ?? 0;

  async function handleClear() {
    if (clearing || totalItems === 0) return;
    const confirmed = await confirm({
      title: t('profile.cache.confirmTitle'),
      body: t('profile.cache.confirmBody', { size: formatBytes(totalBytes) }),
      confirmLabel: t('profile.cache.clearButton'),
    });
    if (!confirmed) return;

    setClearing(true);
    try {
      const { clearedBytes } = await clearUnnecessaryCache();
      await refresh();
      toast.success(t('profile.cache.clearedToast', { size: formatBytes(clearedBytes) }));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setClearing(false);
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('profile.cache.title')}
      className="fixed inset-0 z-[105] flex items-end justify-center bg-black/60 p-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] backdrop-blur-xs sm:items-center sm:p-4"
      onClick={() => !clearing && onClose()}
    >
      <div
        className="w-full max-w-md rounded-3xl border border-edge bg-surface p-5 shadow-overlay"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <HardDrive className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-fg">{t('profile.cache.title')}</h2>
              <p className="text-xs text-fg-muted">{t('profile.cache.description')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={clearing}
            aria-label={t('common.close')}
            className="rounded-full p-1.5 text-fg-subtle transition hover:bg-surface-muted hover:text-fg"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between rounded-2xl border border-edge bg-canvas px-4 py-3">
          <div>
            <p className="text-xs font-medium text-fg-muted">{t('profile.cache.totalLabel')}</p>
            <p className="mt-0.5 text-2xs text-fg-subtle">
              {t('profile.cache.itemsCount', { count: totalItems })}
            </p>
          </div>
          <p className="text-xl font-bold tabular-nums text-fg">
            {loading && !summary ? '…' : formatBytes(totalBytes)}
          </p>
        </div>

        <div className="mt-3 max-h-56 space-y-1.5 overflow-y-auto">
          {loading && !summary ? (
            <div className="flex justify-center py-6">
              <Loader2 className="h-5 w-5 animate-spin text-fg-subtle" aria-hidden="true" />
            </div>
          ) : visibleCategories.length === 0 ? (
            <p className="rounded-xl bg-surface-muted px-4 py-6 text-center text-xs text-fg-muted">
              {t('profile.cache.empty')}
            </p>
          ) : (
            visibleCategories.map((cat) => {
              const meta = CATEGORY_META[cat.id];
              const Icon = meta.icon;
              return (
                <div
                  key={cat.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-edge/80 bg-canvas/60 px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-fg">{t(meta.labelKey)}</p>
                      <p className="text-2xs text-fg-subtle">
                        {t('profile.cache.itemsCount', { count: cat.items })}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-xs font-semibold tabular-nums text-fg">
                    {formatBytes(cat.bytes)}
                  </span>
                </div>
              );
            })
          )}
        </div>

        <div className="mt-3 flex items-start gap-2 rounded-xl border border-verified/30 bg-verified-soft/70 p-3 text-xs leading-relaxed text-verified-fg">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>{t('profile.cache.protectedNote')}</p>
        </div>

        <button
          type="button"
          onClick={() => void handleClear()}
          disabled={clearing || loading || totalItems === 0}
          className="btn-primary mt-4 w-full justify-center gap-2 py-2.5 text-sm disabled:opacity-50"
        >
          {clearing ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          )}
          {t('profile.cache.clearButton')}
        </button>
      </div>
    </div>,
    document.body,
  );
}
