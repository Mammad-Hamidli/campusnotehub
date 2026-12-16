import { describe, expect, it } from 'vitest';
import {
  clampElasticScale,
  computePinchTransform,
  MAX_ELASTIC_SCALE,
  MIN_ELASTIC_SCALE,
  SOFT_MAX_SCALE,
  touchPairMetrics,
} from './pinchZoom';

describe('pinchZoom utilities', () => {
  it('returns neutral transform when distance and midpoint are unchanged', () => {
    const result = computePinchTransform({
      startDist: 120,
      currentDist: 120,
      startMidX: 250,
      startMidY: 320,
      currentMidX: 250,
      currentMidY: 320,
      centerX: 200,
      centerY: 300,
    });
    expect(result).toEqual({ scale: 1, tx: 0, ty: 0 });
  });

  it('keeps the pinched focal point fixed on screen when zooming in 2x', () => {
    // Focal point is (60, -40) relative to element center.
    // Under T(x) = scale * x + translate, T(60) = 2*60 + (-60) = 60 and T(-40) = 2*(-40) + 40 = -40.
    const result = computePinchTransform({
      startDist: 100,
      currentDist: 200,
      startMidX: 260,
      startMidY: 260,
      currentMidX: 260,
      currentMidY: 260,
      centerX: 200,
      centerY: 300,
    });
    expect(result).toEqual({ scale: 2, tx: -60, ty: 40 });
  });

  it('tracks 1:1 two-finger panning alongside pinch scale', () => {
    const result = computePinchTransform({
      startDist: 100,
      currentDist: 100,
      startMidX: 200,
      startMidY: 300,
      currentMidX: 235,
      currentMidY: 280,
      centerX: 200,
      centerY: 300,
    });
    expect(result).toEqual({ scale: 1, tx: 35, ty: -20 });
  });

  it('applies elastic resistance when zooming out and clamps at MIN_ELASTIC_SCALE', () => {
    const mildZoomOut = clampElasticScale(0.6);
    expect(mildZoomOut).toBeCloseTo(1 - 0.4 * 0.45, 5);
    expect(mildZoomOut).toBeLessThan(1);
    expect(mildZoomOut).toBeGreaterThan(MIN_ELASTIC_SCALE);

    const extremeZoomOut = clampElasticScale(0.05);
    expect(extremeZoomOut).toBe(MIN_ELASTIC_SCALE);
  });

  it('applies elastic resistance above SOFT_MAX_SCALE and clamps at MAX_ELASTIC_SCALE', () => {
    const softOver = clampElasticScale(SOFT_MAX_SCALE + 1);
    expect(softOver).toBeCloseTo(SOFT_MAX_SCALE + 0.35, 5);
    expect(softOver).toBeLessThan(SOFT_MAX_SCALE + 1);

    const extremeOver = clampElasticScale(20);
    expect(extremeOver).toBe(MAX_ELASTIC_SCALE);
  });

  it('handles invalid or zero distances safely', () => {
    expect(clampElasticScale(0)).toBe(1);
    expect(clampElasticScale(-2)).toBe(1);
    expect(clampElasticScale(Number.NaN)).toBe(1);

    const metrics = touchPairMetrics({ clientX: 10, clientY: 20 }, { clientX: 10, clientY: 20 });
    expect(metrics).toEqual({ dist: 10, midX: 10, midY: 20 });
  });
});
