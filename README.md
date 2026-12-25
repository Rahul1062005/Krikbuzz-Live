# Krikbuzz Live

Real-time cricket match centre with live ball-by-ball simulation, WebSocket replay + Redis pub/sub scaling, over predictions & leaderboard, moderated fan chat, grounded AI commentary & Q&A, innings summaries, offline PWA scorecard, Web Push wicket alerts, and voice "Ask the Match".

## Architecture

- **`server/`** — Node.js, Express 4, TypeScript (ESM), PostgreSQL (`pg`), Redis pub/sub (`redis`), WebSockets (`ws`), Zod validation, JWT + `crypto.scrypt` auth, `web-push`.
  - `src/cricket/` — pure scorecard calculation & over-prediction scoring (`10` exact / `3` adjacent / `0` non-adjacent).
  - `src/db/` — idempotent PostgreSQL schema (`schema.sql`), migrations & seeding (`migrate.ts`), transactional repositories (`repositories.ts`) with monotonic `seq` across match cycles.
  - `src/realtime/` — Redis pub/sub event bus with in-process fallback + distributed rate limiting (`bus.ts`), and `/ws` WebSocket hub with gap-free, duplicate-free `?since=<seq>` replay (`wsHub.ts`).
  - `src/ai/` — multi-provider LLM fallback chain (Gemini → Groq → OpenRouter) with timeout & cooldown circuit breaker + grounded deterministic fallback (`llm.ts`), chat moderation (`moderation.ts`), and grounded Q&A (`matchQa.ts`).
  - `src/services/` — shared non-blocking ball ingestion pipeline (`ballIngestion.ts`) and Web Push wicket notifier (`webPush.ts`).
  - `src/simulator/` — always-live `demo` match engine & runner that loops forever (>= 1 ball every 3s).
  - `src/routes/` — `/api/auth`, `/api/matches`, `/api/admin`.
- **`client/`** — React 19, TypeScript, Vite mobile-first PWA with live scoreboard, ball-by-ball commentary, full batting/bowling scorecard, over run chart, AI innings summaries, predictions, leaderboard, moderated fan chat, "Ask the Match" (with Web Speech API voice input), offline scorecard caching, wicket push alerts toggle, auth modal, and admin console.

## Quick Start

1. **Environment variables** (see `.env.example`):
   ```bash
   cp .env.example .env
   ```
   - `GEMINI_API_KEY` (primary), plus optional `GROQ_API_KEY` / `OPENROUTER_API_KEY` backups. If omitted or rate-limited, grounded deterministic fallbacks keep every feature running with zero stalls.
   - Optional `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` to enable browser Web Push notifications for wickets (`npx web-push generate-vapid-keys`).

2. **Start PostgreSQL & Redis (Docker Compose):**
   ```bash
   docker compose up -d postgres redis
   ```
   Or start the full stack including **2 backend instances** (`api-1:4000`, `api-2:4001`) to test **G1 Redis pub/sub scaling**:
   ```bash
   docker compose up --build
   ```

3. **Run migrations & start dev servers:**
   ```bash
   npm run migrate
   npm run dev:server   # http://localhost:4000
   npm run dev:client   # http://localhost:5173
   ```

4. **Admin account:** seeded idempotently from `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env`.

## Required API & WebSocket Contract

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Returns `{ "status": "ok" }` |
| `POST /api/auth/signup` | `{ email, password, name }` → `{ token, user }` (alias: `/register`) |
| `POST /api/auth/login` | `{ email, password }` → `{ token, user }` |
| `GET /api/matches` | Lists matches (includes always-live `demo`) |
| `GET /api/matches/:id/balls?since=<seq>` | Returns `{ balls: [...] }` strictly after `seq`, ascending |
| `WS /ws?matchId=<id>&since=<seq>` | Emits every ball (replay & live) as `{ "type": "ball", "seq": <int>, ... }` in strict order |
| `POST /api/matches/:id/predictions` | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`), locked on over start, no duplicates (`409`) |
| `GET /api/matches/:id/leaderboard` | Ranked fan leaderboard (`10` exact / `3` adjacent) |
| `POST /api/matches/:id/chat` | `{ text }`, rate limited **5 msg / 10s** (`429`), AI moderation blocks abuse (`422`) |
| `POST /api/matches/:id/ask` | `{ question }` → `{ "answer": "..." }` grounded in stored data with refusal |
| `POST /api/matches/:id/simulate` | **Admin only** (`401`/`403` for unauth/fan) |

Additional endpoints: `GET /api/health/details`, `GET /api/auth/me`, `GET /api/matches/:id`, `GET /api/matches/:id/summaries`, `GET /api/matches/:id/predictions/me`, `GET /api/matches/:id/chat`, `GET /api/matches/:id/push-key`, `POST /api/matches/:id/push-subscribe`, `POST /api/matches/:id/push-unsubscribe`, and `/api/admin/*`.

## Verification Commands

```bash
npm run typecheck:server
npm run build:server
npm run test:server        # unit, contract, moderation, Q&A, replay ordering & 50-client WS test
npm run typecheck:client
npm run build:client
```
