import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { updateUser } from '@/lib/firebase/repositories/users';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.union([
  z.object({ clear: z.literal(true) }),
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

  const roundedLat = Math.round(parsed.data.lat * 100) / 100;
  const roundedLng = Math.round(parsed.data.lng * 100) / 100;
  const city = parsed.data.city ? parsed.data.city.slice(0, 80) : null;

  await updateUser(userId, {
    locationLat: roundedLat,
    locationLng: roundedLng,
    locationCity: city,
    locationUpdatedAt: new Date(),
  });

  return NextResponse.json(
    { ok: true, lat: roundedLat, lng: roundedLng, city },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
