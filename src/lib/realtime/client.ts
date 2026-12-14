'use client';

import type { RealtimeEvent } from './types';

const REALTIME_WS_URL = process.env.NEXT_PUBLIC_REALTIME_WS_URL?.trim() || null;

const PING_INTERVAL_MS = 25_000;
const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000] as const;

type EventListener = (event: RealtimeEvent) => void;
type StatusListener = (connected: boolean) => void;

type TokenResponse = {
  enabled?: boolean;
  wsUrl?: string | null;
  token?: string | null;
};

/**
 * Shared per-tab WebSocket client for Cloudflare Durable Object realtime events.
 * Falls back cleanly to polling when NEXT_PUBLIC_REALTIME_WS_URL is unset or unreachable.
 */
class RealtimeClient {
  private viewerId: string | null = null;
  private ws: WebSocket | null = null;
  private connected = false;
  private attempt = 0;
  private connectSeq = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private listeningBrowser = false;
  private eventListeners = new Set<EventListener>();
  private statusListeners = new Set<StatusListener>();

  isEnabled(): boolean {
    return Boolean(REALTIME_WS_URL) && typeof window !== 'undefined' && typeof WebSocket !== 'undefined';
  }

  isConnected(): boolean {
    return this.connected;
  }

  subscribe(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  subscribeStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.connected);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  start(viewerId: string | null): void {
    if (!viewerId || !this.isEnabled()) {
      this.stop();
      return;
    }
    if (this.viewerId === viewerId && (this.ws || this.reconnectTimer !== null)) {
      return;
    }
    this.stop();
    this.viewerId = viewerId;
    this.attachBrowserListeners();
    void this.connect();
  }

  stop(): void {
    this.connectSeq++;
    this.viewerId = null;
    this.attempt = 0;
    this.clearTimers();
    this.detachBrowserListeners();
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      try {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) {
          socket.close(1000, 'client_stop');
        }
      } catch {
        // Ignore already closed socket
      }
    }
    this.setConnected(false);
  }

  sendTyping(peerId: string, typing: boolean): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ type: 'dm:typing', peerId, typing }));
    } catch {
      // Ignore transient send failure
    }
  }

  private setConnected(next: boolean): void {
    if (this.connected === next) return;
    this.connected = next;
    for (const listener of this.statusListeners) {
      try {
        listener(next);
      } catch {
        // Isolate subscriber failures
      }
    }
  }

  private emitEvent(event: RealtimeEvent): void {
    for (const listener of this.eventListeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber failures
      }
    }
  }

  private clearTimers(): void {
    if (typeof window === 'undefined') return;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private handleVisibilityOrOnline = (): void => {
    if (!this.viewerId || !this.isEnabled()) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
      this.attempt = 0;
      this.clearTimers();
      void this.connect();
    }
  };

  private attachBrowserListeners(): void {
    if (this.listeningBrowser || typeof window === 'undefined') return;
    this.listeningBrowser = true;
    document.addEventListener('visibilitychange', this.handleVisibilityOrOnline);
    window.addEventListener('online', this.handleVisibilityOrOnline);
  }

  private detachBrowserListeners(): void {
    if (!this.listeningBrowser || typeof window === 'undefined') return;
    this.listeningBrowser = false;
    document.removeEventListener('visibilitychange', this.handleVisibilityOrOnline);
    window.removeEventListener('online', this.handleVisibilityOrOnline);
  }

  private scheduleReconnect(expectedSeq: number): void {
    if (!this.viewerId || !this.isEnabled() || this.connectSeq !== expectedSeq) return;
    if (this.reconnectTimer !== null) return;
    const base = RECONNECT_DELAYS_MS[Math.min(this.attempt, RECONNECT_DELAYS_MS.length - 1)];
    const jitter = Math.floor(Math.random() * Math.max(250, base * 0.25));
    this.attempt = Math.min(this.attempt + 1, RECONNECT_DELAYS_MS.length - 1);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.connectSeq === expectedSeq && this.viewerId) {
        void this.connect();
      }
    }, base + jitter);
  }

  private async connect(): Promise<void> {
    if (!this.viewerId || !REALTIME_WS_URL || !this.isEnabled()) return;
    const seq = ++this.connectSeq;
    if (this.ws) return;

    let tokenData: TokenResponse | null = null;
    try {
      const res = await fetch('/api/realtime/token', { cache: 'no-store' });
      if (res.ok) {
        tokenData = (await res.json()) as TokenResponse;
      }
    } catch {
      // Network error; fall back to scheduled reconnect.
    }

    if (this.connectSeq !== seq || !this.viewerId) return;
    if (!tokenData?.enabled || !tokenData.token) {
      this.setConnected(false);
      this.scheduleReconnect(seq);
      return;
    }

    const wsTarget = tokenData.wsUrl?.trim() || REALTIME_WS_URL;
    let socket: WebSocket;
    try {
      // Short-lived WS token is sent in Sec-WebSocket-Protocol, never in URL query strings.
      socket = new WebSocket(wsTarget, ['cnh.v1', `cnh.tok.${tokenData.token}`]);
    } catch {
      this.setConnected(false);
      this.scheduleReconnect(seq);
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      if (this.connectSeq !== seq || this.ws !== socket) {
        socket.close(1000, 'stale');
        return;
      }
      this.attempt = 0;
      this.setConnected(true);
      this.pingTimer = window.setInterval(() => {
        if (this.ws === socket && socket.readyState === WebSocket.OPEN) {
          try {
            socket.send(JSON.stringify({ type: 'ping' }));
          } catch {
            // Ignore transient heartbeat error
          }
        }
      }, PING_INTERVAL_MS);
    };

    socket.onmessage = (msg) => {
      if (this.connectSeq !== seq || typeof msg.data !== 'string') return;
      try {
        const parsed = JSON.parse(msg.data) as RealtimeEvent;
        if (parsed && typeof parsed.type === 'string') {
          this.emitEvent(parsed);
        }
      } catch {
        // Ignore malformed frames
      }
    };

    socket.onerror = () => {
      // onclose handles cleanup and reconnect backoff.
    };

    socket.onclose = () => {
      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (this.ws === socket) {
        this.ws = null;
      }
      this.setConnected(false);
      if (this.connectSeq === seq && this.viewerId) {
        this.scheduleReconnect(seq);
      }
    };
  }
}

export const realtimeClient = new RealtimeClient();

