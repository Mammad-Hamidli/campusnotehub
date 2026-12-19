'use client';

export type HapticStyle = 'light' | 'medium' | 'success';

/**
 * Subtle tactile feedback for touch devices that support the Vibration API.
 * Gracefully no-ops on desktop and iOS Safari with zero network or runtime cost.
 */
export function haptic(style: HapticStyle = 'light'): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  const pattern = style === 'light' ? 8 : style === 'medium' ? 14 : [10, 30, 12];
  try {
    navigator.vibrate(pattern);
  } catch {
    // Ignore blocked/unsupported vibration calls.
  }
}
