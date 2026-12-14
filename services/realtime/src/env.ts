import type { UserRealtime } from './userRealtime';
import type { RateLimiter } from './rateLimiter';

export interface Env {
  USER_REALTIME: DurableObjectNamespace<UserRealtime>;
  RATE_LIMITER: DurableObjectNamespace<RateLimiter>;
  JWT_PUBLIC_KEY_PEM: string;
  CLOUDFLARE_REALTIME_SECRET: string;
}
