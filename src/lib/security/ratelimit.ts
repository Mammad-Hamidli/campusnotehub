import { hashIpForRateLimit } from '@/lib/crypto/hash';
import { adminDb } from '@/lib/firebase/admin.core';

export type RateLimitResult = { ok: boolean; remaining: number; retryAfterSeconds: number };

/**
 * Sliding-window limiter, on Firestore.
 *
 * ===========================================================================
 * WHY A SLIDING WINDOW, STILL
 * ===========================================================================
 * A fixed window lets an attacker send 2x the limit across a window boundary,
 * which matters most on exactly the endpoints we care about: login and
 * document upload. The bucket therefore stores the TIMESTAMPS of recent
 * requests rather than a counter, and each check prunes anything older than
 * the window before it decides. Same algorithm as the Redis sorted set it
 * replaces.
 *
 * ===========================================================================
 * WHAT THE REDIS LUA SCRIPT GAVE US, AND WHAT REPLACES IT
 * ===========================================================================
 * The old implementation ran ZREMRANGEBYSCORE + ZCARD + ZADD as ONE Lua
 * script, which Redis executes atomically - so two simultaneous requests could
 * not both read a count of 9 and both append.
 *
 * A Firestore transaction gives the same property by a different mechanism:
 * the read and the write are one commit, and if the bucket document changes in
 * between, the transaction aborts and re-runs. Optimistic instead of
 * single-threaded, identical outcome.
 *
 * The cost is real and worth stating: this is a transaction (one read, one
 * write) per limited request, where Redis needed one round trip. It is spent
 * only on endpoints that are explicitly rate-limited - login, registration,
 * uploads, bookings - and never on ordinary reads. peekRateLimit() does not
 * pay it at all, being a plain document read.
 *
 * ===========================================================================
 * BUCKETS EXPIRE THEMSELVES
 * ===========================================================================
 * Redis dropped an idle key when its PEXPIRE elapsed. Firestore does not
 * garbage-collect, so every bucket carries `expiresAt` and the deployment
 * declares a FIRESTORE TTL POLICY on that field for this collection:
 *
 *     gcloud firestore fields ttls update expiresAt \
 *       --collection-group=rateLimits --enable-ttl
 *
 * Without that policy nothing breaks and no limit is wrong - a stale bucket is
 * pruned on its next read regardless - it simply accumulates documents nobody
 * looks at. The policy is hygiene, not correctness, which is why its absence
 * is not something this module tries to detect.
 */

export const LIMITS = {
  /**
   * FAILED login attempts per (address + email), not per address.
   *
   * This was 5 per 15 minutes keyed on the hashed IP alone, and it counted
   * every attempt including the successful ones. Two consequences:
   *
   *   - signing in correctly five times in a quarter of an hour locked you out
   *     of your own account, which is what produced 429s on ordinary logins;
   *   - one address is one bucket, so a university NAT or a carrier CGNAT put
   *     thousands of students in the same five attempts. That is the exact
   *     collective punishment this codebase refuses to accept for IP BANS
   *     (see BlocklistType, which deliberately has no IP member) - the login
   *     limiter simply had not been brought in line with it.
   *
   * Ten failures against one email from one address is comfortably beyond
   * fat-fingering a password and well short of useful brute force, especially
   * with the account-level lockout in the route (8 failures -> 15 minutes)
   * sitting behind it.
   */
  'auth:login': { limit: 10, windowMs: 15 * 60_000 },
  /**
   * A wider ceiling on the same address across ALL emails, which is what
   * credential stuffing actually looks like: many accounts, few tries each.
   * Generous enough that a shared campus address never reaches it in normal
   * use, low enough that a scripted run does.
   */
  'auth:login:ip': { limit: 60, windowMs: 15 * 60_000 },
  'auth:register': { limit: 3, windowMs: 60 * 60_000 },
  /**
   * Forgotten password. Three buckets, because they stop three different
   * things:
   *
   *   `auth:password-reset`        per ACCOUNT, consumed per email actually
   *                                sent. Each one lands in a real inbox, so
   *                                this is what stops a stranger flooding
   *                                someone with reset mail from many
   *                                addresses. Charged in the background, after
   *                                the response: a 429 here would reveal that
   *                                the account exists.
   *   `auth:password-reset:ip`     per address, consumed per request, known or
   *                                unknown email alike - bounds how fast one
   *                                machine can drive the endpoint at all.
   *   `auth:password-reset:redeem` per address, per submitted token. Tokens
   *                                are 256-bit, so this stops noise and the
   *                                argon2id cost of it, not guessing.
   */
  'auth:password-reset': { limit: 3, windowMs: 60 * 60_000 },
  'auth:password-reset:ip': { limit: 20, windowMs: 60 * 60_000 },
  'auth:password-reset:redeem': { limit: 10, windowMs: 15 * 60_000 },
  /** Changing the password while signed in; failed current-password checks share `auth:reauth`. */
  'auth:password-change': { limit: 10, windowMs: 60 * 60_000 },
  /**
   * Second factor. Charged on FAILED codes only, like the login buckets.
   *
   * These sit in front of - not instead of - the hard lockout in
   * repositories/mfa.ts (10 wrong codes -> 15 minutes, across every address).
   * `auth:mfa` is per account, for the signed-in step-up endpoints;
   * `auth:mfa:ip` is per address across all tickets, which is what a script
   * cycling through stolen passwords' tickets looks like. A login ticket also
   * dies after five wrong codes on its own.
   */
  'auth:mfa': { limit: 5, windowMs: 15 * 60_000 },
  'auth:mfa:ip': { limit: 30, windowMs: 15 * 60_000 },
  /** Generating secrets is cheap but each one is a vault write; consumed per call. */
  'auth:mfa:setup': { limit: 10, windowMs: 60 * 60_000 },
  /**
   * Social sign-in, per address. `start` creates a state document per call;
   * `callback` is charged on every arrival, since a flood of forged callbacks
   * costs a transaction and a token-endpoint round trip each.
   */
  'auth:oauth:start': { limit: 30, windowMs: 15 * 60_000 },
  'auth:oauth:callback': { limit: 30, windowMs: 15 * 60_000 },
  /**
   * Verification emails. Per account, consumed per send: each one is a real
   * email to a real inbox, and a flood of them is harassment of whoever owns
   * the address. Per address as a backstop across accounts.
   */
  'email:verify:send': { limit: 3, windowMs: 60 * 60_000 },
  'email:verify:send:ip': { limit: 10, windowMs: 60 * 60_000 },
  /** Redeem attempts per account; tokens are 256-bit, this only stops noise. */
  'email:verify:redeem': { limit: 10, windowMs: 15 * 60_000 },
  /** Re-entering the password before a sensitive change; failures only. */
  'auth:reauth': { limit: 5, windowMs: 15 * 60_000 },
  // Document uploads are expensive downstream (OCR + model inference).
  'verification:submit': { limit: 3, windowMs: 24 * 60 * 60_000 },
  // Payment receipt uploads (Cloudinary + a nightly model call each).
  'mentors:receipt': { limit: 5, windowMs: 24 * 60 * 60_000 },
  'verification:presign': { limit: 20, windowMs: 60 * 60_000 },
  // Content endpoints: generous enough that a real user never sees them.
  'feed:post': { limit: 20, windowMs: 60 * 60_000 },
  'feed:comment': { limit: 60, windowMs: 60 * 60_000 },
  'notes:upload': { limit: 10, windowMs: 24 * 60 * 60_000 },
  // Its own bucket: uploading notes must never use up the right to apply.
  'mentors:apply': { limit: 5, windowMs: 24 * 60 * 60_000 },
  'notes:review': { limit: 30, windowMs: 60 * 60_000 },
  'mentors:review': { limit: 30, windowMs: 60 * 60_000 },
  // Checks a password, so it is kept tight like the auth buckets.
  'account:deletion': { limit: 5, windowMs: 24 * 60 * 60_000 },
  // Same reasoning: it also checks a password, and a handful a day is plenty.
  'account:export': { limit: 5, windowMs: 24 * 60 * 60_000 },
  'notes:save': { limit: 120, windowMs: 60 * 60_000 },
  'notes:download': { limit: 60, windowMs: 60 * 60_000 },
  'mentors:schedule': { limit: 60, windowMs: 60 * 60_000 },
  'bookings:create': { limit: 10, windowMs: 24 * 60 * 60_000 },
  // A mentor answering requests; generous, it only stops a scripted loop.
  'bookings:respond': { limit: 60, windowMs: 60 * 60_000 },
  // Each join may call Google once to finish a Meet room that is not ready yet.
  'bookings:join': { limit: 30, windowMs: 15 * 60_000 },
  'search': { limit: 120, windowMs: 60_000 },
  /**
   * "Translate" on a post, signed in or not. Every request is a call to the
   * LibreTranslate instance, which has its own limits or a per-character bill,
   * so this keeps one reader - or one script - from spending them for
   * everyone. Two a minute, sustained, is far beyond reading a feed.
   */
  'translate': { limit: 120, windowMs: 60 * 60_000 },
  /**
   * Direct messages. Sending is generous - a conversation is bursty - and only
   * stops a script. STARTING a message request to someone who does not follow
   * you back is the spam vector, so new requests have their own daily cap;
   * the per-request message cap is enforced in the conversation itself.
   */
  'messages:send': { limit: 60, windowMs: 60_000 },
  'messages:request': { limit: 20, windowMs: 24 * 60 * 60_000 },
  // Finishing a quick-login profile: a handful of attempts covers typos and
  // taken nicknames without letting the form probe which handles exist.
  'profile:complete': { limit: 20, windowMs: 60 * 60_000 },
  'profile:avatar': { limit: 20, windowMs: 60 * 60_000 },
  // Renaming frees the old handle for anyone to take, so a rename is rare by
  // design: enough to fix a typo, not enough to cycle through handles.
  'profile:rename': { limit: 5, windowMs: 24 * 60 * 60_000 },
  /**
   * Follow requests themselves are NOT limited - a rejected requester may ask
   * again at once. Only the EMAIL is: one per (requester, target) per hour, so
   * request-cancel-request cannot turn someone's inbox into a spam channel.
   * The in-app notification is always written.
   */
  'email:followRequest': { limit: 1, windowMs: 60 * 60_000 },
  /**
   * Starting an email change mails the NEW address, so it is bounded like any
   * other outbound mail an account can trigger.
   */
  'email:change': { limit: 5, windowMs: 60 * 60_000 },
  'email:change:redeem': { limit: 10, windowMs: 15 * 60_000 },
  /**
   * QR sign-in. Issuing is per account (each code is a re-authenticated
   * session-in-waiting); redeeming is charged per address on FAILURE only,
   * so cycling random codes is bounded without slowing a real scan.
   */
  'auth:deviceLink:create': { limit: 10, windowMs: 60 * 60_000 },
  'auth:deviceLink:ip': { limit: 30, windowMs: 15 * 60_000 },
  /** Revoking one's own sessions: generous, it only protects the write path. */
  'sessions:revoke': { limit: 60, windowMs: 60 * 60_000 },
  /** Saving and removing hashtag templates. */
  'profile:templates': { limit: 60, windowMs: 60 * 60_000 },
  /**
   * The public /contact form, per address, charged per VALID message. Each one
   * is an email to the team's inbox, so this is what keeps the form from
   * becoming a way to flood it.
   */
  'contact:send': { limit: 5, windowMs: 60 * 60_000 },
} as const;

export type LimitKey = keyof typeof LIMITS;

export type RateLimitIdentity = {
  userId?: string;
  ip: string;
  /**
   * Narrows the bucket below the address. Login passes the email here so one
   * person failing to sign in cannot spend everyone else's attempts.
   */
  subject?: string;
};

const COLLECTION = 'rateLimits';

/**
 * The bucket document id.
 *
 * `/` is the one character a Firestore document id may not contain, and none
 * of the pieces here can produce one: the key is a literal from LIMITS, and
 * everything else is a hex digest or an id. The replacement is kept anyway,
 * because an id that silently became a path would put rate-limit state in a
 * subcollection and quietly stop limiting anything.
 */
function bucketKey(key: LimitKey, identity: RateLimitIdentity): string {
  if (identity.subject) {
    return `${key}:s:${hashIpForRateLimit(`${identity.ip}|${identity.subject}`)}`.replace(/\//g, '_');
  }
  const subject = identity.userId ? `u:${identity.userId}` : `i:${hashIpForRateLimit(identity.ip)}`;
  return `${key}:${subject}`.replace(/\//g, '_');
}

/** Drops timestamps that have fallen out of the window. */
function prune(hits: number[], now: number, windowMs: number): number[] {
  return hits.filter((at) => at > now - windowMs);
}

const RATELIMIT_TIMEOUT_MS = 1200;

function getCloudflareRateLimitConfig(): { baseUrl: string; secret: string } | null {
  if (process.env.VITEST === 'true' && process.env.CLOUDFLARE_RATELIMIT_IN_TEST !== '1') {
    return null;
  }
  const baseUrl =
    process.env.CLOUDFLARE_RATELIMIT_URL?.trim() || process.env.CLOUDFLARE_REALTIME_URL?.trim();
  const secret = process.env.CLOUDFLARE_REALTIME_SECRET?.trim();
  if (!baseUrl || !secret) return null;
  return { baseUrl: baseUrl.replace(/\/+$/, ''), secret };
}

/**
 * True when rate limiting is offloaded to the Cloudflare Durable Object Worker
 * instead of executing per-request Firestore transactions.
 */
export function isCloudflareRateLimitConfigured(): boolean {
  return getCloudflareRateLimitConfig() !== null;
}

async function callCloudflareRateLimit(
  body:
    | { op: 'consume' | 'peek'; bucket: string; limit: number; windowMs: number }
    | { op: 'reset'; bucket: string },
): Promise<RateLimitResult | null> {
  const cfg = getCloudflareRateLimitConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.baseUrl}/ratelimit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.secret}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(RATELIMIT_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<RateLimitResult> | null;
    if (!data || typeof data.ok !== 'boolean') return null;
    if (body.op === 'reset') {
      return { ok: true, remaining: 0, retryAfterSeconds: 0 };
    }
    if (typeof data.remaining !== 'number' || typeof data.retryAfterSeconds !== 'number') {
      return null;
    }
    return {
      ok: data.ok,
      remaining: data.remaining,
      retryAfterSeconds: data.retryAfterSeconds,
    };
  } catch {
    return null;
  }
}

export async function rateLimit(
  key: LimitKey,
  identity: RateLimitIdentity,
): Promise<RateLimitResult> {
  const { limit, windowMs } = LIMITS[key];
  const bucket = bucketKey(key, identity);

  const edge = await callCloudflareRateLimit({ op: 'consume', bucket, limit, windowMs });
  if (edge) return edge;

  // Authenticated traffic is limited per user; anonymous traffic per hashed IP.
  // Both are needed: per-IP alone punishes a whole NAT'd campus, per-user alone
  // is defeated by registering more accounts.
  const ref = adminDb().collection(COLLECTION).doc(bucket);

  return adminDb().runTransaction(async (tx) => {
    const now = Date.now();
    const snap = await tx.get(ref);
    const stored = (snap.data()?.hits as number[] | undefined) ?? [];
    const hits = prune(stored, now, windowMs);

    if (hits.length >= limit) {
      const oldest = Math.min(...hits);
      return {
        ok: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
      };
    }

    hits.push(now);
    tx.set(ref, { hits, expiresAt: new Date(now + windowMs) });

    return { ok: true, remaining: limit - hits.length, retryAfterSeconds: 0 };
  });
}

/**
 * Read-only variant of the sliding window.
 *
 * A plain read with no write, so asking "am I allowed?" genuinely does not
 * mutate the bucket. This is what lets the login route check the limit BEFORE
 * verifying a password and then charge a token only when the password turns
 * out to be wrong.
 *
 * No transaction, deliberately: nothing is written, so there is nothing to
 * make atomic, and a peek must not cost a commit on every login attempt.
 */
export async function peekRateLimit(
  key: LimitKey,
  identity: RateLimitIdentity,
): Promise<RateLimitResult> {
  const { limit, windowMs } = LIMITS[key];
  const bucket = bucketKey(key, identity);

  const edge = await callCloudflareRateLimit({ op: 'peek', bucket, limit, windowMs });
  if (edge) return edge;

  const snap = await adminDb().collection(COLLECTION).doc(bucket).get();

  const now = Date.now();
  const hits = prune((snap.data()?.hits as number[] | undefined) ?? [], now, windowMs);

  if (hits.length >= limit) {
    const oldest = Math.min(...hits);
    return {
      ok: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
    };
  }

  return { ok: true, remaining: limit - hits.length, retryAfterSeconds: 0 };
}

/**
 * Clears a bucket. Called on a SUCCESSFUL login, mirroring what the route
 * already does with failedLoginCount and lockedUntil: proving you own the
 * account forgives the earlier fumbles. Without this the two counters
 * disagree, and this one silently outlives the reason it exists.
 */
export async function resetRateLimit(
  key: LimitKey,
  identity: RateLimitIdentity,
): Promise<void> {
  const bucket = bucketKey(key, identity);
  const edge = await callCloudflareRateLimit({ op: 'reset', bucket });
  if (edge) return;
  await adminDb().collection(COLLECTION).doc(bucket).delete();
}

/**
 * Extracts the client IP from the header the hosting platform sets.
 *
 * Production is served by Vercel directly (www.campusnotehub.com has no
 * Cloudflare proxy in front of it). Vercel overwrites x-vercel-forwarded-for,
 * x-real-ip and x-forwarded-for, but passes CF-Connecting-IP through untouched,
 * so reading it first let any client choose its own IP - a fresh rate-limit
 * bucket per request and a way around IP blocklist entries.
 *
 * CF-Connecting-IP is honoured only when TRUST_CF_CONNECTING_IP=1, which is
 * correct only if Cloudflare proxies every request AND the *.vercel.app origin
 * is unreachable directly.
 */
export function clientIp(headers: Headers): string {
  const first = (value: string | null) => value?.split(',')[0]?.trim() || null;
  if (process.env.TRUST_CF_CONNECTING_IP === '1') {
    const cf = first(headers.get('cf-connecting-ip'));
    if (cf) return cf;
  }
  return (
    first(headers.get('x-vercel-forwarded-for')) ??
    first(headers.get('x-real-ip')) ??
    first(headers.get('x-forwarded-for')) ??
    '0.0.0.0'
  );
}
