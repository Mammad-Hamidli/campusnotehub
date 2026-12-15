export type NeighbourhoodEntry = {
  name: string;
  city: string;
  lat: number;
  lng: number;
};

/**
 * Built-in centroids for Baku districts/neighbourhoods and nearby Azerbaijani
 * cities/towns, used as an offline/timeout fallback when Nominatim is
 * unreachable or rate-limited.
 */
export const AZ_NEIGHBOURHOODS: readonly NeighbourhoodEntry[] = [
  // Baku central & metro areas
  { name: 'Gənclik', city: 'Bakı', lat: 40.4000, lng: 49.8506 },
  { name: 'Nərimanov', city: 'Bakı', lat: 40.4027, lng: 49.8706 },
  { name: '28 May', city: 'Bakı', lat: 40.3797, lng: 49.8487 },
  { name: 'İçərişəhər', city: 'Bakı', lat: 40.3661, lng: 49.8352 },
  { name: 'Sahil', city: 'Bakı', lat: 40.3712, lng: 49.8442 },
  { name: 'Nizami', city: 'Bakı', lat: 40.3793, lng: 49.8296 },
  { name: 'Elmlər Akademiyası', city: 'Bakı', lat: 40.3749, lng: 49.8152 },
  { name: 'Yasamal', city: 'Bakı', lat: 40.3820, lng: 49.8050 },
  { name: 'İnşaatçılar', city: 'Bakı', lat: 40.3886, lng: 49.8022 },
  { name: '20 Yanvar', city: 'Bakı', lat: 40.4044, lng: 49.8075 },
  { name: 'Memar Əcəmi', city: 'Bakı', lat: 40.4112, lng: 49.8141 },
  { name: 'Nəsimi', city: 'Bakı', lat: 40.4254, lng: 49.8261 },
  { name: 'Azadlıq prospekti', city: 'Bakı', lat: 40.4275, lng: 49.8425 },
  { name: 'Dərnəgül', city: 'Bakı', lat: 40.4255, lng: 49.8632 },
  { name: 'Koroğlu', city: 'Bakı', lat: 40.4207, lng: 49.9181 },
  { name: 'Qara Qarayev', city: 'Bakı', lat: 40.4178, lng: 49.9344 },
  { name: 'Neftçilər', city: 'Bakı', lat: 40.4111, lng: 49.9428 },
  { name: 'Xalqlar Dostluğu', city: 'Bakı', lat: 40.3976, lng: 49.9532 },
  { name: 'Əhmədli', city: 'Bakı', lat: 40.3854, lng: 49.9542 },
  { name: 'Həzi Aslanov', city: 'Bakı', lat: 40.3731, lng: 49.9537 },
  { name: 'Xətai', city: 'Bakı', lat: 40.3829, lng: 49.8712 },
  { name: 'Bayıl', city: 'Bakı', lat: 40.3469, lng: 49.8336 },
  { name: 'Badamdar', city: 'Bakı', lat: 40.3418, lng: 49.8045 },
  { name: 'Yeni Yasamal', city: 'Bakı', lat: 40.3924, lng: 49.7915 },
  { name: 'Biləcəri', city: 'Bakı', lat: 40.4436, lng: 49.8048 },
  { name: 'Binəqədi', city: 'Bakı', lat: 40.4660, lng: 49.8278 },
  { name: 'Bakıxanov', city: 'Bakı', lat: 40.4192, lng: 49.9614 },
  { name: 'Sabunçu', city: 'Bakı', lat: 40.4441, lng: 49.9475 },
  { name: 'Suraxanı', city: 'Bakı', lat: 40.4167, lng: 50.0000 },
  { name: 'Hövsan', city: 'Bakı', lat: 40.3694, lng: 50.0750 },
  { name: 'Mərdəkan', city: 'Bakı', lat: 40.4917, lng: 50.1431 },
  { name: 'Buzovna', city: 'Bakı', lat: 40.5192, lng: 50.1142 },
  { name: 'Bilgəh', city: 'Bakı', lat: 40.5625, lng: 50.0714 },
  { name: 'Lökbatan', city: 'Bakı', lat: 40.3261, lng: 49.7317 },
  { name: 'Pirallahı', city: 'Bakı', lat: 40.4711, lng: 50.3247 },
  // Absheron & Sumgayit
  { name: 'Xırdalan', city: 'Abşeron', lat: 40.4481, lng: 49.7550 },
  { name: 'Masazır', city: 'Abşeron', lat: 40.4731, lng: 49.7567 },
  { name: 'Saray', city: 'Abşeron', lat: 40.5319, lng: 49.7186 },
  { name: 'Novxanı', city: 'Abşeron', lat: 40.5356, lng: 49.7847 },
  { name: 'Sumqayıt', city: 'Sumqayıt', lat: 40.5855, lng: 49.6317 },
  { name: 'Corat', city: 'Sumqayıt', lat: 40.5736, lng: 49.6872 },
  // Regional cities
  { name: 'Gəncə', city: 'Gəncə', lat: 40.6828, lng: 46.3606 },
  { name: 'Mingəçevir', city: 'Mingəçevir', lat: 40.7639, lng: 47.0595 },
  { name: 'Lənkəran', city: 'Lənkəran', lat: 38.7543, lng: 48.8506 },
  { name: 'Şəki', city: 'Şəki', lat: 41.1919, lng: 47.1706 },
  { name: 'Naxçıvan', city: 'Naxçıvan', lat: 39.2089, lng: 45.4122 },
  { name: 'Quba', city: 'Quba', lat: 41.3611, lng: 48.5134 },
  { name: 'Şamaxı', city: 'Şamaxı', lat: 40.6314, lng: 48.6414 },
  { name: 'Şirvan', city: 'Şirvan', lat: 39.9378, lng: 48.9290 },
];

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatLocationLabel(area: string | null | undefined, city: string | null | undefined): string | null {
  const cleanArea = area?.trim() || null;
  const cleanCity = city?.trim() || null;
  if (cleanArea && cleanCity && cleanArea.toLowerCase() !== cleanCity.toLowerCase()) {
    return `${cleanArea}, ${cleanCity}`;
  }
  return cleanArea ?? cleanCity ?? null;
}

/**
 * Finds the nearest known Azerbaijani neighbourhood/district within `maxKm`
 * (default 50 km). Returns `{ name, city, label, distanceKm }` or `null`.
 */
export function nearestNeighbourhood(
  lat: number,
  lng: number,
  maxKm = 50,
): { name: string; city: string; label: string; distanceKm: number } | null {
  let best: { entry: NeighbourhoodEntry; distanceKm: number } | null = null;
  for (const entry of AZ_NEIGHBOURHOODS) {
    const distanceKm = haversineKm(lat, lng, entry.lat, entry.lng);
    if (distanceKm <= maxKm && (!best || distanceKm < best.distanceKm)) {
      best = { entry, distanceKm };
    }
  }
  if (!best) return null;
  return {
    name: best.entry.name,
    city: best.entry.city,
    label: formatLocationLabel(best.entry.name, best.entry.city) ?? best.entry.name,
    distanceKm: Math.round(best.distanceKm * 10) / 10,
  };
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 500;
const geocodeCache = new Map<string, { label: string; expiresAt: number }>();
let lastNominatimAt = 0;

/**
 * Reverse-geocodes coordinates to a human-readable neighbourhood/district label
 * via OpenStreetMap Nominatim (zoom=14, accept-language=az, 1 req/s politeness,
 * 3.5s timeout, cached by 3-decimal lat/lng), falling back to `nearestNeighbourhood`.
 */
export async function reverseGeocodeLocation(lat: number, lng: number): Promise<string | null> {
  const lat3 = Math.round(lat * 1000) / 1000;
  const lng3 = Math.round(lng * 1000) / 1000;
  const key = `${lat3.toFixed(3)},${lng3.toFixed(3)}`;

  const cached = geocodeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.label;
  }

  let label: string | null = null;
  try {
    const waitMs = Math.max(0, 1000 - (Date.now() - lastNominatimAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastNominatimAt = Date.now();

    const url =
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat3}&lon=${lng3}` +
      `&zoom=14&addressdetails=1&accept-language=az`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'CampusNoteHub/1.0 (student-social-app)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3500),
    });
    if (res.ok) {
      const payload = (await res.json()) as {
        address?: {
          suburb?: string;
          neighbourhood?: string;
          quarter?: string;
          city_district?: string;
          town?: string;
          village?: string;
          city?: string;
          state?: string;
        };
      };
      const addr = payload.address;
      if (addr) {
        const area =
          addr.suburb ||
          addr.neighbourhood ||
          addr.quarter ||
          addr.city_district ||
          addr.town ||
          addr.village ||
          addr.city;
        const city = addr.city || addr.town || addr.state;
        label = formatLocationLabel(area, city);
      }
    }
  } catch {
    // Network error or timeout -> fall back to nearest-neighbourhood table.
  }

  if (!label) {
    label = nearestNeighbourhood(lat, lng)?.label ?? null;
  }

  if (label) {
    if (geocodeCache.size >= CACHE_MAX) {
      const firstKey = geocodeCache.keys().next().value;
      if (firstKey !== undefined) geocodeCache.delete(firstKey);
    }
    geocodeCache.set(key, { label: label.slice(0, 80), expiresAt: Date.now() + CACHE_TTL_MS });
    return label.slice(0, 80);
  }

  return null;
}
