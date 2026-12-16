'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';

const PULL_THRESHOLD = 68;
const MAX_PULL = 110;
const REFRESH_HOLD = 52;

/**
 * Instagram-style pull-to-refresh wrapper for touch devices (iOS Safari/PWA & Android).
 * Only applies CSS `transform` while actively pulling or refreshing so `position: fixed`
 * descendants inside the feed remain anchored to the viewport at rest.
 */
export function PullToRefresh({
  enabled,
  onRefresh,
  children,
}: {
  enabled: boolean;
  onRefresh: () => Promise<void>;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const pullRef = useRef(0);
  const refreshingRef = useRef(false);

  useEffect(() => {
    const node = containerRef.current;
    if (!node || !enabled) return;

    let active = false;
    let decided = false;
    let isPulling = false;
    let startX = 0;
    let startY = 0;
    let crossedThreshold = false;

    const getScrollTop = () => window.scrollY || document.documentElement.scrollTop || 0;

    const onTouchStart = (event: TouchEvent) => {
      if (refreshingRef.current || event.touches.length !== 1 || getScrollTop() > 2) {
        active = false;
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.closest('[role="dialog"], input, textarea, select')) {
        active = false;
        return;
      }
      active = true;
      decided = false;
      isPulling = false;
      crossedThreshold = false;
      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!active || refreshingRef.current || event.touches.length !== 1) return;
      const dx = event.touches[0].clientX - startX;
      const dy = event.touches[0].clientY - startY;

      if (!decided) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        decided = true;
        if (Math.abs(dx) > Math.abs(dy) || dy <= 0 || getScrollTop() > 2) {
          active = false;
          return;
        }
        isPulling = true;
      }

      if (!isPulling) return;

      if (dy <= 0) {
        pullRef.current = 0;
        setPullDistance(0);
        return;
      }

      if (event.cancelable) event.preventDefault();
      const damped = Math.min(MAX_PULL, Math.round(dy * 0.48));
      pullRef.current = damped;
      setPullDistance(damped);

      if (damped >= PULL_THRESHOLD && !crossedThreshold) {
        crossedThreshold = true;
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(10);
          } catch {
            // Ignore unsupported vibration calls
          }
        }
      } else if (damped < PULL_THRESHOLD) {
        crossedThreshold = false;
      }
    };

    const finishGesture = async () => {
      if (!active) return;
      active = false;
      const pulled = pullRef.current;
      isPulling = false;
      decided = false;

      if (pulled >= PULL_THRESHOLD && !refreshingRef.current) {
        refreshingRef.current = true;
        setRefreshing(true);
        pullRef.current = REFRESH_HOLD;
        setPullDistance(REFRESH_HOLD);
        try {
          await Promise.all([
            onRefreshRef.current().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 450)),
          ]);
        } finally {
          refreshingRef.current = false;
          setRefreshing(false);
          pullRef.current = 0;
          setPullDistance(0);
        }
      } else {
        pullRef.current = 0;
        setPullDistance(0);
      }
    };

    node.addEventListener('touchstart', onTouchStart, { passive: true });
    node.addEventListener('touchmove', onTouchMove, { passive: false });
    node.addEventListener('touchend', finishGesture, { passive: true });
    node.addEventListener('touchcancel', finishGesture, { passive: true });

    return () => {
      node.removeEventListener('touchstart', onTouchStart);
      node.removeEventListener('touchmove', onTouchMove);
      node.removeEventListener('touchend', finishGesture);
      node.removeEventListener('touchcancel', finishGesture);
    };
  }, [enabled]);

  const progress = Math.min(1, pullDistance / PULL_THRESHOLD);
  const showIndicator = refreshing || pullDistance > 6;

  return (
    <div ref={containerRef} className="relative">
      {showIndicator && (
        <div
          className="pointer-events-none absolute inset-x-0 top-1 z-20 flex justify-center transition-opacity duration-150"
          style={{ opacity: refreshing ? 1 : progress }}
          aria-hidden="true"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full border border-edge bg-surface text-fg shadow-md">
            {refreshing ? (
              <Loader2 className="h-5 w-5 animate-spin text-accent" />
            ) : (
              <RefreshCw
                className="h-5 w-5 text-fg-muted transition-transform duration-75"
                style={{
                  transform: `rotate(${Math.round(progress * 270)}deg) scale(${0.8 + progress * 0.2})`,
                }}
              />
            )}
          </span>
        </div>
      )}

      <div
        className={pullDistance === 0 || refreshing ? 'transition-transform duration-200 ease-out' : undefined}
        style={pullDistance > 0 ? { transform: `translateY(${pullDistance}px)` } : undefined}
      >
        {children}
      </div>
    </div>
  );
}
