export const MIN_ELASTIC_SCALE = 0.65;
export const SOFT_MAX_SCALE = 3.5;
export const MAX_ELASTIC_SCALE = 4.5;

/**
 * Applies Instagram-like elastic resistance when pinching below 1x or beyond SOFT_MAX_SCALE.
 */
export function clampElasticScale(rawScale: number): number {
  if (!Number.isFinite(rawScale) || rawScale <= 0) return 1;
  if (rawScale < 1) {
    return Math.max(MIN_ELASTIC_SCALE, 1 - (1 - rawScale) * 0.45);
  }
  if (rawScale > SOFT_MAX_SCALE) {
    return Math.min(MAX_ELASTIC_SCALE, SOFT_MAX_SCALE + (rawScale - SOFT_MAX_SCALE) * 0.35);
  }
  return rawScale;
}

/**
 * Returns distance and midpoint coordinates for a pair of touch points.
 */
export function touchPairMetrics(
  p1: { clientX: number; clientY: number },
  p2: { clientX: number; clientY: number },
): { dist: number; midX: number; midY: number } {
  const dist = Math.max(10, Math.hypot(p1.clientX - p2.clientX, p1.clientY - p2.clientY));
  const midX = (p1.clientX + p2.clientX) / 2;
  const midY = (p1.clientY + p2.clientY) / 2;
  return { dist, midX, midY };
}

/**
 * Computes CSS transform values centered around the initial pinch focal point
 * while following two-finger pan movement.
 */
export function computePinchTransform(input: {
  startDist: number;
  currentDist: number;
  startMidX: number;
  startMidY: number;
  currentMidX: number;
  currentMidY: number;
  centerX: number;
  centerY: number;
}): { scale: number; tx: number; ty: number } {
  const scale = clampElasticScale(input.currentDist / Math.max(10, input.startDist));
  const focalX = input.startMidX - input.centerX;
  const focalY = input.startMidY - input.centerY;
  const tx = input.currentMidX - input.startMidX + focalX * (1 - scale);
  const ty = input.currentMidY - input.startMidY + focalY * (1 - scale);
  return { scale, tx, ty };
}
