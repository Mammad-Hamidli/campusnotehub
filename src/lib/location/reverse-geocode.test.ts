import { describe, expect, it } from 'vitest';
import { formatLocationLabel, nearestNeighbourhood } from './reverse-geocode';

describe('nearestNeighbourhood (Baku & Azerbaijan)', () => {
  it('resolves Baku neighbourhoods and districts', () => {
    expect(nearestNeighbourhood(40.4005, 49.851)?.name).toBe('Gənclik');
    expect(nearestNeighbourhood(40.425, 49.826)?.name).toBe('Nəsimi');
    expect(nearestNeighbourhood(40.448, 49.755)?.name).toBe('Xırdalan');
  });

  it('resolves Sumqayıt and Corat', () => {
    expect(nearestNeighbourhood(40.585, 49.632)?.name).toBe('Sumqayıt');
    expect(nearestNeighbourhood(40.574, 49.687)?.name).toBe('Corat');
  });

  it('returns null when coordinates are outside Azerbaijan fallback radius', () => {
    expect(nearestNeighbourhood(51.5074, -0.1278)).toBeNull();
  });

  it('formats area and city cleanly without duplication', () => {
    expect(formatLocationLabel('Gənclik', 'Bakı')).toBe('Gənclik, Bakı');
    expect(formatLocationLabel('Sumqayıt', 'Sumqayıt')).toBe('Sumqayıt');
    expect(formatLocationLabel(null, 'Bakı')).toBe('Bakı');
  });
});
