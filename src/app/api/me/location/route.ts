import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { updateUser } from '@/lib/firebase/repositories/users';
import {
  AZ_NEIGHBOURHOODS,
  formatLocationLabel,
  reverseGeocodeLocation,
} from '@/lib/location/reverse-geocode';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.union([
  z.object({ clear: z.literal(true) }),
  z.object({ areaName: z.string().trim().min(1).max(80) }),
  z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    city: z.string().trim().max(80).optional(),
  }),
]);

/**
 * POST /api/me/location
 *
 * Stores approximate coordinates (rounded to 2 decimal places, ~1.1 km) for
 * nearby student recommendations. Respects the `showLocation` privacy toggle.
 */
export async function POST(request: NextRequest) {
  let userId: string;
  try {
    ({ userId } = await requireSession(request));
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const rate = await rateLimit('search', { userId, ip: clientIp(request.headers) });
  if (!rate.ok) return NextResponse.json({ error: 'errors.rateLimited' }, { status: 429 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }

  if ('clear' in parsed.data) {
    await updateUser(userId, {
      locationLat: null,
      locationLng: null,
      locationCity: null,
      locationUpdatedAt: null,
    });
    return NextResponse.json({ ok: true, cleared: true }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if ('areaName' in parsed.data) {
    const areaName = parsed.data.areaName.toLowerCase();
    const match = AZ_NEIGHBOURHOODS.find((n) => n.name.toLowerCase() === areaName);
    if (!match) {
      return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
    }
    const roundedLat = Math.round(match.lat * 100) / 100;
    const roundedLng = Math.round(match.lng * 100) / 100;
    const label = formatLocationLabel(match.name, match.city) ?? match.name;
    await updateUser(userId, {
      locationLat: roundedLat,
      locationLng: roundedLng,
      locationCity: label,
      locationUpdatedAt: new Date(),
    });
    return NextResponse.json(
      { ok: true, lat: roundedLat, lng: roundedLng, city: label, label },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const roundedLat = Math.round(parsed.data.lat * 100) / 100;
  const roundedLng = Math.round(parsed.data.lng * 100) / 100;
  const resolved = await reverseGeocodeLocation(parsed.data.lat, parsed.data.lng);
  const city = (resolved ?? parsed.data.city ?? null)?.slice(0, 80) ?? null;

  await updateUser(userId, {
    locationLat: roundedLat,
    locationLng: roundedLng,
    locationCity: city,
    locationUpdatedAt: new Date(),
  });

  return NextResponse.json(
    { ok: true, lat: roundedLat, lng: roundedLng, city, label: city },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * DELETE /api/me/location
 *
 * Clears the user's stored approximate location and label.
 */
export async function DELETE(request: NextRequest) {
  let userId: string;
  try {
    ({ userId } = await requireSession(request));
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  await updateUser(userId, {
    locationLat: null,
    locationLng: null,
    locationCity: null,
    locationUpdatedAt: null,
  });

  return NextResponse.json({ ok: true, cleared: true }, { headers: { 'Cache-Control': 'no-store' } });
}
