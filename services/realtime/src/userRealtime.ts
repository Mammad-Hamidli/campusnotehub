import { DurableObject, type DurableObjectState } from 'cloudflare:workers';
import type { Env } from './env';
import { validateClientWsMessage } from './logic';

interface SocketAttachment {
  userId: string;
  sessionId: string;
  connectedAt: number;
}

const TYPING_THROTTLE_MS = 1000;

/**
 * Per-user WebSocket Hibernation Durable Object (`getByName(userId)`).
 * Idle sockets incur $0 duration while sleeping; server writes call `broadcast()`.
 */
export class UserRealtime extends DurableObject<Env> {
  private lastTypingSent = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const userId = request.headers.get('x-cnh-uid')?.trim() ?? '';
    const sessionId = request.headers.get('x-cnh-sid')?.trim() || 'ws';
    if (!userId) {
      return new Response('Unauthorized', { status: 401 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.ctx.acceptWebSocket(server, [userId, sessionId]);
    (server as unknown as { serializeAttachment(val: SocketAttachment): void }).serializeAttachment({
      userId,
      sessionId,
      connectedAt: Date.now(),
    });

    const headers = new Headers();
    const subprotocol = request.headers.get('x-cnh-subprotocol')?.trim();
    if (subprotocol) {
      headers.set('Sec-WebSocket-Protocol', subprotocol);
    }

    return new Response(null, { status: 101, webSocket: client, headers });
  }

  /** RPC called by Worker `/emit` or peer DOs to push an event to all active tabs. */
  async broadcast(event: unknown): Promise<number> {
    const serialized = JSON.stringify(event);
    const sockets = this.ctx.getWebSockets();
    let delivered = 0;

    for (const ws of sockets) {
      try {
        ws.send(serialized);
        delivered++;
      } catch {
        try {
          ws.close(1011, 'send_failed');
        } catch {
          // Ignore already-closed sockets
        }
      }
    }

    return delivered;
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    const parsed = validateClientWsMessage(message);
    if (!parsed) return;

    if (parsed.type === 'ping') {
      try {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      } catch {
        // Ignore closed socket
      }
      return;
    }

    if (parsed.type === 'dm:typing') {
      const attachment = (ws as unknown as { deserializeAttachment(): SocketAttachment | null }).deserializeAttachment();
      const senderId = attachment?.userId || this.ctx.getTags(ws)[0] || '';
      if (!senderId || senderId === parsed.peerId) return;

      const now = Date.now();
      if (parsed.typing) {
        const prev = this.lastTypingSent.get(parsed.peerId) ?? 0;
        if (now - prev < TYPING_THROTTLE_MS) return;
        this.lastTypingSent.set(parsed.peerId, now);
      } else {
        this.lastTypingSent.delete(parsed.peerId);
      }

      const peerStub = this.env.USER_REALTIME.getByName(parsed.peerId);
      await peerStub.broadcast({
        type: 'dm:typing',
        payload: { peerId: senderId, typing: parsed.typing },
      });
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code || 1000, reason || 'closed');
    } catch {
      // Ignore already-closed socket
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'socket_error');
    } catch {
      // Ignore already-closed socket
    }
  }
}

