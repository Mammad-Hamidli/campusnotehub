import { describe, expect, it } from 'vitest';
import { clampCropOffset } from './crop';

describe('clampCropOffset', () => {
  it('returns zero offset when image has no dimensions', () => {
    expect(clampCropOffset({ x: 50, y: -50 }, { width: 0, height: 0 }, { width: 280, height: 280 }, 1)).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('clamps pan offsets within zoom bounds', () => {
    expect(clampCropOffset({ x: 200, y: -200 }, { width: 500, height: 500 }, { width: 280, height: 280 }, 2)).toEqual({
      x: 140,
      y: -140,
    });
    expect(clampCropOffset({ x: 40, y: -30 }, { width: 500, height: 500 }, { width: 280, height: 280 }, 2)).toEqual({
      x: 40,
      y: -30,
    });
  });
});
