import { DurableObject, type DurableObjectState } from 'cloudflare:workers';
import type { Env } from './env';
import { computeSlidingWindow } from './logic';

export interface RateCheckInput {
  limit: number;
  windowMs: number;
  consume: boolean;
}

export interface RateCheckResult {
  ok: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Per-bucket SQLite-backed sliding-window rate limiter (`getByName(bucketKey)`).
 */
export class RateLimiter extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS hits (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_hits_ts ON hits(ts);
        CREATE INDEX IF NOT EXISTS idx_hits_exp ON hits(expires_at);
      `);
    });
  }

  async check(input: RateCheckInput): Promise<RateCheckResult> {
    const now = Date.now();
    const cutoff = now - input.windowMs;

    this.ctx.storage.sql.exec('DELETE FROM hits WHERE ts <= ?', cutoff);
    const rows = this.ctx.storage.sql
      .exec<{ ts: number }>('SELECT ts FROM hits ORDER BY ts ASC')
      .toArray();

    const outcome = computeSlidingWindow(
      rows.map((r) => r.ts),
      now,
      input.limit,
      input.windowMs,
      input.consume,
    );

    if (input.consume && outcome.ok) {
      this.ctx.storage.sql.exec(
        'INSERT INTO hits (ts, expires_at) VALUES (?, ?)',
        now,
        now + input.windowMs,
      );
      const nextExp = this.ctx.storage.sql
        .exec<{ min_exp: number | null }>('SELECT MIN(expires_at) AS min_exp FROM hits')
        .one().min_exp;
      if (nextExp) {
        await this.ctx.storage.setAlarm(nextExp + 1000);
      }
    }

    return {
      ok: outcome.ok,
      remaining: outcome.remaining,
      retryAfterSeconds: outcome.retryAfterSeconds,
    };
  }

  async reset(): Promise<void> {
    this.ctx.storage.sql.exec('DELETE FROM hits');
    await this.ctx.storage.deleteAlarm();
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    this.ctx.storage.sql.exec('DELETE FROM hits WHERE expires_at <= ?', now);
    const nextExp = this.ctx.storage.sql
      .exec<{ min_exp: number | null }>('SELECT MIN(expires_at) AS min_exp FROM hits')
      .one().min_exp;
    if (nextExp) {
      await this.ctx.storage.setAlarm(nextExp + 1000);
    }
  }
}

