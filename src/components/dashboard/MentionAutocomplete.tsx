'use client';

import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import Link from 'next/link';
import { UserAvatar } from '@/components/ui/UserAvatar';

export type MentionCandidate = {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  isVerified: boolean;
  universityCode?: string | null;
};

type MentionTrigger = {
  start: number;
  end: number;
  query: string;
};

function findMentionTrigger(value: string, caret: number): MentionTrigger | null {
  const before = value.slice(0, caret);
  const match = /(?:^|[\s(])@([a-zA-Z0-9_]{1,24})$/.exec(before);
  if (!match) return null;
  const query = match[1]!;
  const start = caret - query.length - 1;
  return { start, end: caret, query };
}

export function useMentionAutocomplete<T extends HTMLTextAreaElement | HTMLInputElement>({
  value,
  setValue,
  inputRef,
}: {
  value: string;
  setValue: (next: string) => void;
  inputRef: RefObject<T | null>;
}) {
  const [trigger, setTrigger] = useState<MentionTrigger | null>(null);
  const [suggestions, setSuggestions] = useState<MentionCandidate[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  const checkCaret = (nextValue?: string) => {
    const el = inputRef.current;
    const text = nextValue ?? value;
    const caret = el?.selectionStart ?? text.length;
    const found = findMentionTrigger(text, caret);
    setTrigger(found);
    if (!found) setSuggestions([]);
  };

  useEffect(() => {
    if (!trigger) {
      setSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await fetch(
          `/api/search/users?q=${encodeURIComponent(trigger.query.toLowerCase())}&limit=6`,
          { signal: ctrl.signal },
        );
        if (!res.ok) return;
        const data = (await res.json()) as { users?: MentionCandidate[] };
        setSuggestions(data.users ?? []);
        setActiveIndex(0);
      } catch {
        // Ignore abort / network errors
      }
    }, 160);

    return () => window.clearTimeout(timer);
  }, [trigger]);

  function selectUser(nickname: string) {
    if (!trigger) return;
    const before = value.slice(0, trigger.start);
    const after = value.slice(trigger.end);
    const inserted = `@${nickname} `;
    const next = `${before}${inserted}${after.startsWith(' ') ? after.slice(1) : after}`;
    setValue(next);
    setTrigger(null);
    setSuggestions([]);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      const pos = before.length + inserted.length;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  }

  function handleKeyDown(e: KeyboardEvent<T>): boolean {
    if (suggestions.length === 0 || !trigger) return false;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % suggestions.length);
      return true;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + suggestions.length) % suggestions.length);
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      const chosen = suggestions[activeIndex];
      if (chosen) {
        e.preventDefault();
        selectUser(chosen.nickname);
        return true;
      }
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setTrigger(null);
      setSuggestions([]);
      return true;
    }
    return false;
  }

  return {
    open: Boolean(trigger && suggestions.length > 0),
    suggestions,
    activeIndex,
    checkCaret,
    selectUser,
    handleKeyDown,
    dismiss: () => {
      setTrigger(null);
      setSuggestions([]);
    },
  };
}

export function MentionDropdown({
  suggestions,
  activeIndex,
  onSelect,
  placement = 'below',
}: {
  suggestions: MentionCandidate[];
  activeIndex: number;
  onSelect: (nickname: string) => void;
  placement?: 'above' | 'below';
}) {
  if (suggestions.length === 0) return null;

  return (
    <ul
      role="listbox"
      className={`absolute left-0 right-0 z-[70] max-h-52 overflow-y-auto rounded-xl border border-edge bg-surface p-1 shadow-overlay ${
        placement === 'above' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
      }`}
    >
      {suggestions.map((u, idx) => (
        <li key={u.id}>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              onSelect(u.nickname);
            }}
            className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
              idx === activeIndex ? 'bg-surface-muted text-fg' : 'text-fg hover:bg-surface-muted'
            }`}
          >
            <UserAvatar nickname={u.nickname} src={u.avatarUrl} verified={u.isVerified} size="sm" />
            <span className="truncate font-semibold">@{u.nickname}</span>
            {u.universityCode && (
              <span className="ml-auto shrink-0 text-2xs text-fg-subtle">{u.universityCode}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

const MENTION_TOKEN = /(@[a-zA-Z0-9_]{3,24})/g;

export function renderTextWithMentions(text: string) {
  const segments = text.split(MENTION_TOKEN);
  return segments.map((seg, i) => {
    if (seg.startsWith('@') && /^@[a-zA-Z0-9_]{3,24}$/.test(seg)) {
      const nick = seg.slice(1);
      return (
        <Link
          key={i}
          href={`/u/${encodeURIComponent(nick)}`}
          className="font-medium text-accent hover:underline"
        >
          {seg}
        </Link>
      );
    }
    return <Fragment key={i}>{seg}</Fragment>;
  });
}
