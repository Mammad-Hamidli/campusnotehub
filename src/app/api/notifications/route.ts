import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  countUnread,
  listSeenNotifications,
  listUnreadNotifications,
  markAllRead,
  markRead,
} from '@/lib/firebase/repositories/notifications';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { enrichNotifications } from '@/lib/notifications/serialize';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The notification list.
 *
 * ---------------------------------------------------------------------------
 * THESE ARE REAL EVENTS, NOT A DEMO LIST
 * ---------------------------------------------------------------------------
 * Rows come from the `notifications` table, which is written by the code paths
 * that actually happen: a comment on your post, a like, a verification
 * decision, an admin action against your account. Nothing here invents a
 * notification, and there is deliberately no seeded placeholder - an empty
 * list is the truth about a new account and rendering fiction into it is how a
 * "feature" that never worked comes to look finished.
 *
 * ---------------------------------------------------------------------------
 * WHY THE ROWS ARE KEYS AND PARAMETERS RATHER THAN SENTENCES
 * ---------------------------------------------------------------------------
 * This is the existing convention from src/lib/notifications/dispatch.ts and
 * it is preserved here: a row stores `titleKey`, `bodyKey` and `params`, and
 * the CLIENT renders them through the active locale. On a trilingual product,
 * storing rendered text would leave a student who switches language with a
 * permanently mixed-language history.
 */

const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  seenLimit: z.coerce.number().int().min(1).max(50).default(10),
  unreadLimit: z.coerce.number().int().min(1).max(200).default(200),
  cursor: z.string().optional(),
  /** `unread` narrows to new notifications; `seen` paginates past ones 10-by-10. */
  filter: z.enum(['all', 'unread', 'seen']).default('all'),
});

/** GET /api/notifications */
export async function GET(request: NextRequest) {
  let userId: string;
  try {
    ({ userId } = await requireSession(request));
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const parsed = listSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }
  const { limit, seenLimit, unreadLimit, cursor, filter } = parsed.data;

  let cursorDate: Date | null = null;
  if (cursor) {
    const [cursorTime] = cursor.split('_');
    const parsedDate = cursorTime ? new Date(cursorTime) : new Date(NaN);
    if (Number.isNaN(parsedDate.getTime())) {
      return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
    }
    cursorDate = parsedDate;
  }

  // Load-more for past/seen notifications (both filter=seen and cursor-paginated filter=all)
  if (filter === 'seen' || (filter === 'all' && cursorDate !== null)) {
    const [seenResult, unreadCount] = await Promise.all([
      listSeenNotifications(userId, { limit, before: cursorDate }),
      countUnread(userId),
    ]);
    const enrichedSeen = await enrichNotifications(seenResult.items);

    return NextResponse.json(
      {
        notifications: enrichedSeen,
        unread: [],
        seen: enrichedSeen,
        unreadCount,
        hasMoreSeen: seenResult.hasMore,
        seenNextCursor: seenResult.nextCursor,
        nextCursor: seenResult.nextCursor,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (filter === 'unread') {
    const unreadRows = await listUnreadNotifications(userId, { limit: unreadLimit, before: cursorDate });
    const unreadCount =
      !cursorDate && unreadRows.length < unreadLimit ? unreadRows.length : await countUnread(userId);
    const enrichedUnread = await enrichNotifications(unreadRows);

    return NextResponse.json(
      {
        notifications: enrichedUnread,
        unread: enrichedUnread,
        seen: [],
        unreadCount,
        hasMoreSeen: false,
        seenNextCursor: null,
        nextCursor: null,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Initial filter=all load: fetch all unread together + only the first page (10) of seen notifications.
  const unreadRows = await listUnreadNotifications(userId, { limit: unreadLimit });
  const [seenResult, countedUnread] = await Promise.all([
    listSeenNotifications(userId, { limit: seenLimit, unreadHint: unreadRows.length }),
    unreadRows.length >= unreadLimit ? countUnread(userId) : Promise.resolve(unreadRows.length),
  ]);

  const enrichedAll = await enrichNotifications([...unreadRows, ...seenResult.items]);
  const enrichedUnread = enrichedAll.slice(0, unreadRows.length);
  const enrichedSeen = enrichedAll.slice(unreadRows.length);

  return NextResponse.json(
    {
      notifications: enrichedAll,
      unread: enrichedUnread,
      seen: enrichedSeen,
      unreadCount: countedUnread,
      hasMoreSeen: seenResult.hasMore,
      seenNextCursor: seenResult.nextCursor,
      nextCursor: seenResult.nextCursor,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

const patchSchema = z.discriminatedUnion('op', [
  // Firestore document ids, not cuids: `.cuid()` here would reject every id
  // the application itself minted. The ownership check in markRead() is what
  // actually protects this endpoint; the shape check only bounds the input.
  z.object({
    op: z.literal('read'),
    ids: z.array(z.string().trim().min(1).max(128)).min(1).max(100),
  }),
  z.object({ op: z.literal('readAll') }),
]);

/**
 * PATCH /api/notifications - mark read.
 *
 * Both operations scope their WHERE to the caller's own userId. That is the
 * whole authorization story and it must stay in the WHERE clause rather than
 * in a preceding ownership check: an id list supplied by the client would
 * otherwise let anyone mark a stranger's notifications read, which is a
 * denial-of-service against someone else's inbox.
 */
export async function PATCH(request: NextRequest) {
  let userId: string;
  try {
    ({ userId } = await requireSession(request));
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }

  /**
   * Both repository functions scope to the caller's own userId internally, and
   * markRead() re-reads each id to confirm ownership before writing. That
   * check is not optional here: Firestore updates a document by id alone, so
   * the `WHERE userId = :me` the SQL carried has to be performed explicitly or
   * a client could mark a stranger's inbox read by guessing ids.
   *
   * Already-read rows keep their original timestamp in both paths.
   */
  const updated =
    parsed.data.op === 'read'
      ? await markRead(userId, parsed.data.ids)
      : await markAllRead(userId);

  const unreadCount = await countUnread(userId);

  return NextResponse.json(
    { updated, unreadCount },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
