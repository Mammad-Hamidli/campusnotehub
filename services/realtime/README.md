# CampusNoteHub Realtime & Rate-Limiter Worker

Cloudflare Worker + SQLite Durable Objects handling:
- **`UserRealtime`:** WebSocket Hibernation API (`wss://realtime.campusnotehub.com/ws`) for instant notifications, DMs, read sync, and typing indicators (`$0` idle duration).
- **`RateLimiter`:** SQLite-backed sliding-window rate limiting (`POST /ratelimit`), removing hot rate-limit write transactions from Firestore.

## Setup & Deployment

1. Install dependencies in `services/realtime`:
   ```bash
   cd services/realtime
   npm install
   ```

2. Set secrets (never commit real secrets):
   ```bash
   # Same Ed25519 public key PEM configured in Vercel's JWT_PUBLIC_KEY_PEM
   npx wrangler secret put JWT_PUBLIC_KEY_PEM < /path/to/jwt_public.pem

   # High-entropy shared secret (e.g. openssl rand -hex 32) — also set as
   # CLOUDFLARE_REALTIME_SECRET in Vercel
   npx wrangler secret put CLOUDFLARE_REALTIME_SECRET
   ```

3. Deploy the Worker & Durable Object migrations:
   ```bash
   npm run deploy
   ```

4. Bind a custom domain (recommended) in Cloudflare Dashboard -> Workers & Pages -> `campusnotehub-realtime` -> Settings -> Domains & Routes -> Add `realtime.campusnotehub.com`.

5. Set in Vercel environment variables:
   - `NEXT_PUBLIC_REALTIME_WS_URL=wss://realtime.campusnotehub.com/ws`
   - `CLOUDFLARE_REALTIME_URL=https://realtime.campusnotehub.com`
   - `CLOUDFLARE_REALTIME_SECRET=<same secret>`

