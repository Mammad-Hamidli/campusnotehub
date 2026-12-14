import type { Env } from './env';
import { verifyEdgeJwt } from './auth';
import { extractWebSocketAuth, timingSafeEqualStrings } from './logic';

export { UserRealtime } from './userRealtime';
export { RateLimiter } from './rateLimiter';

const MAX_EMIT_TARGETS = 200;

function isAuthorizedInternal(request: Request, secret: string): boolean {
  if (!secret) return false;
  const auth = request.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return false;
  return timingSafeEqualStrings(auth.slice(7).trim(), secret);
}

const worker = {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    try {
      if (request.method === 'GET' && url.pathname === '/health') {
        return Response.json({ ok: true });
      }

      if (request.method === 'GET' && url.pathname === '/ws') {
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
          return new Response('Expected WebSocket upgrade', { status: 426 });
        }

        const candidate = extractWebSocketAuth(request.headers);
        if (!candidate) {
          return new Response('Unauthorized', { status: 401 });
        }

        const verified = await verifyEdgeJwt(
          candidate.token,
          candidate.mode,
          env.JWT_PUBLIC_KEY_PEM,
        );
        if (!verified) {
          return new Response('Unauthorized', { status: 401 });
        }

        // Strip any client-supplied internal headers before forwarding to the DO.
        const forwardHeaders = new Headers(request.headers);
        forwardHeaders.delete('x-cnh-uid');
        forwardHeaders.delete('x-cnh-sid');
        forwardHeaders.delete('x-cnh-subprotocol');
        forwardHeaders.set('x-cnh-uid', verified.userId);
        forwardHeaders.set('x-cnh-sid', verified.sessionId);
        if (candidate.subprotocol) {
          forwardHeaders.set('x-cnh-subprotocol', candidate.subprotocol);
        }

        const stub = env.USER_REALTIME.getByName(verified.userId);
        return stub.fetch(new Request(request.url, { headers: forwardHeaders }));
      }

      if (request.method === 'POST' && url.pathname === '/emit') {
        if (!isAuthorizedInternal(request, env.CLOUDFLARE_REALTIME_SECRET)) {
          return Response.json({ error: 'unauthorized' }, { status: 401 });
        }

        const body = (await request.json().catch(() => null)) as {
          userId?: string;
          targets?: string[];
          event?: unknown;
        } | null;

        if (!body || !body.event || typeof body.event !== 'object') {
          return Response.json({ error: 'invalid_payload' }, { status: 400 });
        }

        const rawTargets = Array.isArray(body.targets)
          ? body.targets
          : typeof body.userId === 'string'
            ? [body.userId]
            : [];
        const targets = [...new Set(rawTargets.filter((t): t is string => typeof t === 'string' && t.length > 0))].slice(
          0,
          MAX_EMIT_TARGETS,
        );

        if (targets.length === 0) {
          return Response.json({ ok: true, delivered: 0 });
        }

        const results = await Promise.allSettled(
          targets.map((id) => env.USER_REALTIME.getByName(id).broadcast(body.event)),
        );
        const delivered = results.reduce(
          (sum, r) => (r.status === 'fulfilled' ? sum + r.value : sum),
          0,
        );

        return Response.json({ ok: true, delivered });
      }

      if (request.method === 'POST' && url.pathname === '/ratelimit') {
        if (!isAuthorizedInternal(request, env.CLOUDFLARE_REALTIME_SECRET)) {
          return Response.json({ error: 'unauthorized' }, { status: 401 });
        }

        const body = (await request.json().catch(() => null)) as {
          op?: 'consume' | 'peek' | 'reset';
          bucket?: string;
          limit?: number;
          windowMs?: number;
        } | null;

        if (!body || typeof body.bucket !== 'string' || !body.bucket) {
          return Response.json({ error: 'invalid_payload' }, { status: 400 });
        }

        const stub = env.RATE_LIMITER.getByName(body.bucket);
        if (body.op === 'reset') {
          await stub.reset();
          return Response.json({ ok: true });
        }

        if (
          (body.op !== 'consume' && body.op !== 'peek') ||
          typeof body.limit !== 'number' ||
          typeof body.windowMs !== 'number' ||
          body.limit <= 0 ||
          body.windowMs <= 0
        ) {
          return Response.json({ error: 'invalid_payload' }, { status: 400 });
        }

        const result = await stub.check({
          limit: body.limit,
          windowMs: body.windowMs,
          consume: body.op === 'consume',
        });
        return Response.json(result);
      }

      return new Response('Not Found', { status: 404 });
    } catch (error) {
      console.error('[realtime-worker] error:', error instanceof Error ? error.message : error);
      return Response.json({ error: 'internal_error' }, { status: 500 });
    }
  },
};

export default worker;
