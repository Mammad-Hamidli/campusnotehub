'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { clampElasticScale, computePinchTransform, touchPairMetrics } from '@/lib/ui/pinchZoom';

type PinchTransform = {
  scale: number;
  tx: number;
  ty: number;
};

const REST_TRANSFORM: PinchTransform = { scale: 1, tx: 0, ty: 0 };

/**
 * Instagram-style elastic pinch-to-zoom for photo lightboxes.
 * Supports two-finger touch pinch (in & out) and trackpad pinch, springing smoothly
 * back to 1x as soon as fingers are released.
 */
export function useElasticPinchZoom(options: {
  enabled: boolean;
  resetKey?: string | number | null;
}) {
  const { enabled, resetKey } = options;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [transform, setTransform] = useState<PinchTransform>(REST_TRANSFORM);
  const [isPinching, setIsPinching] = useState(false);

  const transformRef = useRef<PinchTransform>(REST_TRANSFORM);
  const lastPinchEndRef = useRef(0);
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reset = useCallback(() => {
    if (wheelTimerRef.current) {
      clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = null;
    }
    transformRef.current = REST_TRANSFORM;
    setIsPinching(false);
    setTransform(REST_TRANSFORM);
  }, []);

  useEffect(() => {
    reset();
  }, [enabled, resetKey, reset]);

  useEffect(() => {
    const node = stageRef.current;
    if (!enabled || !node) return;

    let activeTouchPinch = false;
    let startDist = 0;
    let startMidX = 0;
    let startMidY = 0;
    let centerX = 0;
    let centerY = 0;

    let wheelRawScale = 1;
    let wheelAnchorX = 0;
    let wheelAnchorY = 0;
    let wheelCenterX = 0;
    let wheelCenterY = 0;
    let activeWheelPinch = false;

    const getUnscaledCenter = (el: HTMLElement) => {
      const rect = el.getBoundingClientRect();
      const cur = transformRef.current;
      return {
        cx: rect.left + rect.width / 2 - cur.tx,
        cy: rect.top + rect.height / 2 - cur.ty,
      };
    };

    const endTouchPinch = () => {
      if (!activeTouchPinch) return;
      activeTouchPinch = false;
      lastPinchEndRef.current = Date.now();
      transformRef.current = REST_TRANSFORM;
      setIsPinching(false);
      setTransform(REST_TRANSFORM);
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      const metrics = touchPairMetrics(event.touches[0], event.touches[1]);
      const { cx, cy } = getUnscaledCenter(node);
      activeTouchPinch = true;
      startDist = metrics.dist;
      startMidX = metrics.midX;
      startMidY = metrics.midY;
      centerX = cx;
      centerY = cy;
      setIsPinching(true);
    };

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 2) {
        if (activeTouchPinch) endTouchPinch();
        return;
      }
      if (!activeTouchPinch) {
        onTouchStart(event);
      }
      if (event.cancelable) event.preventDefault();
      const metrics = touchPairMetrics(event.touches[0], event.touches[1]);
      const next = computePinchTransform({
        startDist,
        currentDist: metrics.dist,
        startMidX,
        startMidY,
        currentMidX: metrics.midX,
        currentMidY: metrics.midY,
        centerX,
        centerY,
      });
      transformRef.current = next;
      setTransform(next);
    };

    const onTouchEndOrCancel = (event: TouchEvent) => {
      if (activeTouchPinch && event.touches.length < 2) {
        endTouchPinch();
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();

      if (!activeWheelPinch) {
        activeWheelPinch = true;
        wheelRawScale = transformRef.current.scale || 1;
        wheelAnchorX = event.clientX;
        wheelAnchorY = event.clientY;
        const { cx, cy } = getUnscaledCenter(node);
        wheelCenterX = cx;
        wheelCenterY = cy;
        setIsPinching(true);
      }

      const factor = Math.exp(-event.deltaY * 0.01);
      wheelRawScale = Math.max(0.4, Math.min(8, wheelRawScale * factor));
      const scale = clampElasticScale(wheelRawScale);
      const focalX = wheelAnchorX - wheelCenterX;
      const focalY = wheelAnchorY - wheelCenterY;
      const next: PinchTransform = {
        scale,
        tx: focalX * (1 - scale),
        ty: focalY * (1 - scale),
      };
      transformRef.current = next;
      setTransform(next);

      if (wheelTimerRef.current) clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = setTimeout(() => {
        activeWheelPinch = false;
        wheelRawScale = 1;
        lastPinchEndRef.current = Date.now();
        transformRef.current = REST_TRANSFORM;
        setIsPinching(false);
        setTransform(REST_TRANSFORM);
      }, 180);
    };

    const onSafariGesture = (event: Event) => {
      event.preventDefault();
    };

    node.addEventListener('touchstart', onTouchStart, { passive: true });
    node.addEventListener('touchmove', onTouchMove, { passive: false });
    node.addEventListener('touchend', onTouchEndOrCancel, { passive: true });
    node.addEventListener('touchcancel', onTouchEndOrCancel, { passive: true });
    node.addEventListener('wheel', onWheel, { passive: false });
    node.addEventListener('gesturestart', onSafariGesture, { passive: false });
    node.addEventListener('gesturechange', onSafariGesture, { passive: false });

    return () => {
      if (wheelTimerRef.current) {
        clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = null;
      }
      node.removeEventListener('touchstart', onTouchStart);
      node.removeEventListener('touchmove', onTouchMove);
      node.removeEventListener('touchend', onTouchEndOrCancel);
      node.removeEventListener('touchcancel', onTouchEndOrCancel);
      node.removeEventListener('wheel', onWheel);
      node.removeEventListener('gesturestart', onSafariGesture);
      node.removeEventListener('gesturechange', onSafariGesture);
    };
  }, [enabled, resetKey]);

  const wasRecentlyPinching = useCallback(() => {
    return isPinching || Date.now() - lastPinchEndRef.current < 260;
  }, [isPinching]);

  const isZoomed =
    isPinching || transform.scale !== 1 || transform.tx !== 0 || transform.ty !== 0;

  const style: CSSProperties = {
    transform: `translate3d(${transform.tx}px, ${transform.ty}px, 0) scale(${transform.scale})`,
    transformOrigin: 'center center',
    transition: isPinching ? 'none' : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
    willChange: isZoomed ? 'transform' : undefined,
    touchAction: 'none',
  };

  return {
    stageRef,
    transform,
    isPinching,
    isZoomed,
    wasRecentlyPinching,
    reset,
    style,
  };
}
