'use client';

import { useSyncExternalStore } from 'react';

const TICK_MS = 60_000;

let currentTick = Math.floor(Date.now() / TICK_MS);
let intervalId: number | null = null;
const listeners = new Set<() => void>();

function notify() {
  currentTick = Math.floor(Date.now() / TICK_MS);
  for (const listener of listeners) listener();
}

function startTimer() {
  if (intervalId !== null || typeof window === 'undefined') return;
  if (document.visibilityState !== 'visible') return;
  intervalId = window.setInterval(notify, TICK_MS);
}

function stopTimer() {
  if (intervalId === null || typeof window === 'undefined') return;
  window.clearInterval(intervalId);
  intervalId = null;
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    notify();
    startTimer();
  } else {
    stopTimer();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
    startTimer();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof document !== 'undefined') {
      stopTimer();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}

function getSnapshot(): number {
  return currentTick;
}

function getServerSnapshot(): number {
  return 0;
}

/**
 * Shared 60-second ticking store for relative timestamps.
 * Runs a single interval only while at least one subscriber is mounted and the document is visible.
 */
export function useRelativeTimeTick(): number {
  const tick = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return tick === 0 ? Date.now() : tick * TICK_MS;
}
