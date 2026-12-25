<div align="center">

# Krikbuzz Live

### Real-time cricket match centre with live ball-by-ball streaming, predictions, moderated fan chat, and grounded AI

[![Live Demo](https://img.shields.io/badge/LIVE%20DEMO-krikbuzz--live--3vd5.onrender.com-DC2626?style=for-the-badge&logo=render&logoColor=white)](https://krikbuzz-live-3vd5.onrender.com)

![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![Node.js](https://img.shields.io/badge/Node.js-Express%20%2B%20ws-007A53?style=for-the-badge&logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791?style=for-the-badge&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7%20Pub%2FSub-DC382D?style=for-the-badge&logo=redis&logoColor=white)
![Gemini](https://img.shields.io/badge/AI-Gemini%203.5%20Flash%20Lite-8E75B2?style=for-the-badge&logo=google&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-Offline%20%2B%20Push-008A5E?style=for-the-badge)
![Tests](https://img.shields.io/badge/Tests-33%20Passing-16A34A?style=for-the-badge)

<p>
  <a href="https://krikbuzz-live-3vd5.onrender.com"><strong>Live Demo</strong></a> •
  <a href="./ARCHITECTURE.md"><strong>Architecture</strong></a> •
  <a href="#how-i-built-it--phase-by-phase">Build Journey</a> •
  <a href="#api--websocket-contract">API Contract</a> •
  <a href="#ai-design--guardrails">AI Guardrails</a> •
  <a href="#test-logins">Test Logins</a> •
  <a href="#quick-start">Quick Start</a> •
  <a href="#ai-usage-log">AI Usage Log</a>
</p>

</div>

---

## Why I Built This

When a cricket match is live, millions of fans watch the exact same screen at the exact same second. I built **Krikbuzz Live** to solve the hard parts behind that experience:

- **Sub-second live updates:** every ball reaches every connected client in milliseconds (verified **22–24 ms** across 50 concurrent WebSocket clients split over 2 server instances).
- **Zero missed balls on reconnect:** every delivery gets a strictly increasing integer sequence number (`seq`) stored in PostgreSQL. Reconnecting clients send `?since=<seq>` and get every missed ball in strict order **before** live frames — with zero gaps and zero duplicates.
- **Always-live demo matches:** 3 independent 5-over simulated matches (`demo`, `csk-kkr`, and `dc-rr`) loop forever at one ball every **2.5 seconds**, complete with live fan chat reactions and dynamic over-prediction leaderboards.
- **Grounded, non-blocking AI:** live ball commentary, chat moderation, **Ask the Match** Q&A (with voice input!), and 3-highlight innings summaries powered by **Gemini** with automatic fallback so the feed never stalls or invents numbers.

---

## Feature Checklist

| Requirement | Status | Highlights |
| --- | :---: | --- |
| **M1 · Auth & Roles** | ✅ | `POST /api/auth/signup` & `/login`, JWT Bearer auth, `crypto.scrypt` hashing, server-enforced `fan` & `admin` roles |
| **M2 · Live Feed & Scorecard** | ✅ | Sequenced balls, legal-ball-only overs, accurate CRR, Target, Need, RRR, Extras, batter SR & bowler economy |
| **M3 · Realtime & Replay** | ✅ | `/ws?matchId=<id>&since=<seq>`, buffered ascending-`seq` replay, zero duplicates, **50 clients in 22–24 ms** |
| **M4 · Predictions & Leaderboard** | ✅ | `0-5`, `6-10`, `11+` buckets, locked on first delivery of the over, no duplicates (`409`), **`10` exact / `3` adjacent / `0` opposite**, live leaderboard |
| **M5 · Fan Chat** | ✅ | Realtime broadcast, **5 messages / 10 seconds** rate limit (`429`), local + Gemini AI moderation blocking abuse (**HTTP `422`**) |
| **M6 · Grounded AI** | ✅ | Non-blocking per-ball commentary + **Ask the Match** from computed stats only (refuses out-of-scope questions) |
| **M7 · Product Quality** | ✅ | Crisp light sports broadcast UI, sticky emerald header, mobile sticky bottom nav, ARIA live regions, loading/empty/error states |
| **G1 · Redis 2-Instance Scaling** | ✅ | Redis pub/sub fanning out events identically across `api-1:4000` and `api-2:4001` |
| **G2 · AI Innings Summaries** | ✅ | Automatically generated when an innings ends with a concise summary + **3 highlights** |
| **Bonus · Web Push Wicket Alerts** | ✅ | VAPID-signed browser push notifications fired whenever a wicket falls + header **Alerts** toggle |
| **Bonus · Offline PWA Scorecard** | ✅ | `manifest.webmanifest`, network-first service worker (`sw.js`), and `localStorage` fallback scorecard |
| **Bonus · Voice "Ask the Match"** | ✅ | Microphone button via Web Speech API feeding straight into grounded match Q&A |

---

## Architecture

> See **[`ARCHITECTURE.md`](./ARCHITECTURE.md)** for the full reconnect replay sequence diagram, PostgreSQL ER diagram, engineering trade-offs, and 100k-fan scaling plan.

```mermaid
flowchart LR
    C["React 19 PWA Client\n(Mobile-First · Offline Cache · Voice)"]
    LB["HTTP + WebSocket\n(/api/* & /ws)"]
    A1["API Instance 1 (:4000)\n+ Always-Live Simulator"]
    A2["API Instance 2 (:4001)\n(SIMULATOR_ENABLED=false)"]
    R[("Redis 7\nPub/Sub & Rate Limits")]
    PG[("PostgreSQL 16\nUsers · Matches · Balls\nPredictions · Chat · Summaries")]
    AI["Multi-Provider LLM Chain\nGemini → Groq → OpenRouter\n→ Grounded Fallback"]
    WP["Web Push\n(Wicket Alerts)"]

    C <-->|REST + WS| LB
    LB --> A1
    LB --> A2
    A1 <-->|Pub/Sub| R
    A2 <-->|Pub/Sub| R
    A1 <--> PG
    A2 <--> PG
    A1 -.->|Async, Non-Blocking| AI
    A1 -.->|On Wicket| WP
```

---

## How I Built It — Phase by Phase

### Phase 1 · Monorepo Setup, Postgres Schema & Cricket Scorecard Engine
I structured the project cleanly into `server/`, `client/`, and `docker-compose.yml` (PostgreSQL 16, Redis 7, and two backend instances `api-1` and `api-2`). I designed an idempotent PostgreSQL schema with strict `CHECK` constraints, `UNIQUE (match_id, seq)` for guaranteed replay order, cycle-scoped prediction uniqueness, partial indexes for fast over scoring and leaderboard aggregation, and FK indexes. On top of that, I built a pure, unit-tested cricket scorecard engine that counts **legal balls only** for overs, excludes byes/leg-byes from bowler figures, excludes run-outs from bowler wickets, and isolates match replay cycles while keeping `seq` monotonically increasing forever.

### Phase 2 · Auth, Password Security & Server-Side Role Enforcement
I implemented `POST /api/auth/signup` (plus `/register` as a backwards-compatible alias), `POST /api/auth/login`, and `GET /api/auth/me` using `crypto.scrypt` password hashing and JWT Bearer tokens. Every privileged route enforces roles on the server (`fan` vs `admin`), returning `401` for unauthenticated requests and `403` for non-admin users — including `POST /api/matches/:id/simulate` and `/api/admin/*`. The admin account is seeded idempotently from `.env` and automatically syncs if `ADMIN_PASSWORD` changes.

### Phase 3 · Ball Simulator, WebSocket Hub & Gap-Free Replay (+ G1 Redis Pub/Sub)
I built a stateless cricket simulator that drives the required always-live **`demo`** match (*Mumbai Mavericks vs Bengaluru Blasters*) every **2.5 seconds** (comfortably beating the 3-second requirement), looping indefinitely while keeping `seq` strictly increasing. In `wsHub.ts`, I implemented **live event buffering during DB replay**: when a client reconnects with `?since=<seq>`, incoming live balls are buffered while missed balls are streamed individually as `{ "type": "ball", "seq": <int>, ... }` in ascending order, deduplicated by `seq`, and then flushed seamlessly into live updates. I wired the entire realtime event bus through **Redis pub/sub** with automatic in-process fallback so `api-1:4000` and `api-2:4001` broadcast identically to clients connected to either server.

### Phase 4 · Over Predictions & Live Leaderboard
Before an over starts, fans predict **`0-5`**, **`6-10`**, or **`11+`** runs. Predictions lock the moment **any** delivery (including wides or no-balls) is bowled in that over, past innings are rejected, and duplicate predictions return **HTTP `409`** via a database unique constraint. When an over finishes, pending predictions are scored transactionally (`+10` exact, `+3` adjacent, `0` opposite), and the recalculated leaderboard is pushed live over WebSocket.

### Phase 5 · Moderated Fan Chat & Distributed Rate Limiting
I wired realtime match chat backed by a **5 messages per 10 seconds** rate limiter (`HTTP 429`) stored in Redis (so limits hold across both server instances). Before any message is saved or broadcast, it passes through a two-layer moderation check: a fast local abuse/leetspeak filter followed by a live **Gemini** moderation call for nuanced harassment — rejecting abusive messages with **HTTP `422`**.

### Phase 6 · Grounded AI Commentary, "Ask the Match" & Innings Summaries (G2)
I built a thin, free-tier-friendly **multi-provider LLM fallback chain** (**Gemini → Groq → OpenRouter → deterministic grounded fallback**) with timeouts and automatic `429` cooldown circuit breakers so live updates **never** stall or throw errors:
- **Ball Commentary (M6a):** runs *asynchronously after* DB insert and WebSocket broadcast, fed strictly with that delivery's facts.
- **Ask the Match (M6b):** computes exact match facts in code first (top scorer, wicket taker, economy, extras, run rate, target, last ball, per-player stats), passes only those verified JSON facts to Gemini, and explicitly refuses out-of-scope questions (weather, salaries, future predictions, umpire info, etc.).
- **Innings Summary (G2):** generated asynchronously when an innings finishes with a concise summary and **3 grounded highlights**.

### Phase 7 · Bonus Features, Crisp Light Broadcast UI & Mobile Navigation
I redesigned the client into a crisp **light sports broadcast** interface inspired by Cricbuzz — sticky emerald green header (`#007a53`), clean white elevated scoreboard card with a live **"At the crease"** batters & bowler strip, dynamic crimson wicket border flash, color-coded ball pills, gold/silver/bronze leaderboard medals, and a **sticky bottom navigation bar** (`Live`, `Card`, `Predict`, `Chat`, `Ask AI`) on mobile screens. I also implemented all three bonus features:
- **Web Push Wicket Alerts** (`web-push` + VAPID keys + `sw.js` push handler + header **Alerts** toggle)
- **Offline PWA Scorecard** (`manifest.webmanifest`, network-first `sw.js`, and `localStorage` cache fallback)
- **Voice "Ask the Match"** (Web Speech API microphone input in `AskMatchPanel.tsx`)

### Phase 8 · Contract Fixes, Live End-to-End Verification & Polish
I audited every file against the required test contract and verified the entire stack live against real PostgreSQL, Redis, Gemini, and a real browser. Along the way, I caught and fixed real-world issues that would trip up production apps:
- Fixed `npm run dev:server` missing the root `.env` (loaded both local and repo-root `.env` in `config.ts`).
- Fixed `ensureAdminUser()` so changing `ADMIN_PASSWORD` in `.env` syncs cleanly on startup.
- Updated the default Gemini model from retired `gemini-2.0-flash` (`404`) to live **`gemini-3.5-flash-lite`** (`200 OK`).
- Upgraded `sw.js` to `krikbuzz-live-v2` with **network-first** caching so online users always receive UI updates immediately while keeping offline fallback intact.
- Fixed the header match selector focus contrast and added **2 extra live matches** (`csk-kkr` and `dc-rr`) with full 11-player squads plus ambient fan personas (`demoFans.ts`) so fan chat and leaderboards feel organically alive.
- Reset the target over selector and stale notices when switching matches or starting a new cycle.

---

## API & WebSocket Contract

| Endpoint | Description | Auth |
| --- | --- | :---: |
| `GET /api/health` | Returns `{ "status": "ok" }` | Public |
| `POST /api/auth/signup` | `{ email, password, name }` → `{ token, user }` (alias: `/register`) | Public |
| `POST /api/auth/login` | `{ email, password }` → `{ token, user }` | Public |
| `GET /api/matches` | Lists live matches (`demo`, `csk-kkr`, `dc-rr`) | Public |
| `GET /api/matches/:id/balls?since=<seq>` | Returns `{ balls: [...] }` strictly after `seq`, ordered ascending | Public |
| `WS /ws?matchId=<id>&since=<seq>` | Streams every ball (replay & live) as `{ "type": "ball", "seq": <int>, ... }` | Public |
| `POST /api/matches/:id/predictions` | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`), locked on start, `409` on dup | Bearer |
| `GET /api/matches/:id/leaderboard` | Ranked fan leaderboard (`10` exact / `3` adjacent) | Public |
| `POST /api/matches/:id/chat` | `{ text }` — rate limited `5 / 10s` (`429`), AI moderation (`422`) | Bearer |
| `POST /api/matches/:id/ask` | `{ question }` → `{ "answer": "..." }` grounded in stored match stats | Optional |
| `POST /api/matches/:id/simulate` | Simulates/records a delivery (`401` unauth, `403` fan, `201` admin) | Admin |

<details>
<summary><strong>Click to expand additional helper endpoints</strong></summary>

- `GET /api/health/details` — DB status, Redis status, `instanceId`, uptime
- `GET /api/auth/me` — current authenticated user
- `GET /api/matches/:id` — match metadata, full computed scorecard, recent balls, innings summaries
- `GET /api/matches/:id/summaries` — stored AI innings summaries
- `GET /api/matches/:id/predictions/me` — current user's predictions
- `GET /api/matches/:id/chat` — recent chat history
- `GET /api/matches/:id/push-key` · `POST /api/matches/:id/push-subscribe` · `POST /api/matches/:id/push-unsubscribe`
- `POST /api/admin/matches` · `POST /api/admin/matches/:id/status` · `POST /api/admin/matches/:id/next-cycle` · `POST /api/admin/matches/:id/balls`

</details>

<details>
<summary><strong>Click to expand PostgreSQL schema overview</strong></summary>

- `users` — UUID PK, lowercase-unique email index, `scrypt` password hash, `role` (`fan` | `admin`)
- `matches` — string PK (`demo`, `csk-kkr`, `dc-rr`), `cycle`, `current_innings`, monotonic `last_seq`
- `balls` — `UNIQUE (match_id, seq)`, `cycle`, `innings`, `over_number`, `legal_ball`, bat/extras accounting check `total_runs = runs_bat + extras_runs`, commentary
- `predictions` — `UNIQUE (user_id, match_id, cycle, innings, over_number)`, partial indexes for unscored overs & leaderboard aggregation
- `chat_messages` — match-indexed chat history (`<= 500` chars)
- `innings_summaries` — `UNIQUE (match_id, cycle, innings)`, summary text + `jsonb` highlights & stats
- `push_subscriptions` — unique endpoint, `p256dh`, `auth`, optional `user_id`

</details>

---

## AI Design & Guardrails

1. **Multi-provider fallback:** `GEMINI_API_KEY` (primary, `gemini-3.5-flash-lite`) → optional `GROQ_API_KEY` → optional `OPENROUTER_API_KEY` → deterministic grounded fallback.
2. **Automatic cooldown:** On `429`, `5xx`, or timeout, a provider rests briefly (`LLM_COOLDOWN_MS`) while the next provider takes over seamlessly.
3. **Never blocks the live feed:** Ball persistence and WebSocket fan-out happen *first*; AI commentary runs asynchronously in the background and emits a `commentary_updated` frame when ready.
4. **Zero hallucinated stats:** `matchQa.ts` computes exact figures from PostgreSQL first and refuses out-of-scope questions outright (*"not available in the match data"*).
5. **No leaked secrets:** `.env` is strictly gitignored. Configure keys in `.env` locally or in your hosting platform's environment variables dashboard when deploying.

---

## Quick Start

### 1. Configure environment variables
```bash
cp .env.example .env
```
<details>
<summary><strong>Key environment variables (click to view)</strong></summary>

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `REDIS_URL` | Redis URL for G1 pub/sub & distributed rate limiting |
| `JWT_SECRET` | Secret for signing Bearer JWTs |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Seeded server-side admin account |
| `DEMO_BALL_INTERVAL_MS` | Ball interval (default `2500` ms) |
| `DEMO_AMBIENT_FANS` | Toggle match-reactive demo fan chat & predictions (`true`/`false`) |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Primary LLM (`gemini-3.5-flash-lite`) |
| `GROQ_API_KEY` / `OPENROUTER_API_KEY` | Optional free-tier backup LLMs |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Optional Web Push wicket alerts (`npx web-push generate-vapid-keys`) |

</details>

### 2. Start PostgreSQL & Redis (Docker Compose)
```bash
docker compose up -d postgres redis
```
To run the **full 2-instance Redis pub/sub stack** (`api-1:4000` + `api-2:4001`):
```bash
docker compose up --build
```

### 3. Run migrations & dev servers
```bash
npm run migrate
npm run dev:server   # http://localhost:4000
npm run dev:client   # http://localhost:5173
```

---

## Verification & Benchmarks

```bash
npm run typecheck:server
npm run build:server
npm run test:server        # 33 tests across 13 suites
npm run typecheck:client
npm run build:client
```

| Check | Result |
| --- | --- |
| Server unit, contract, moderation, Q&A & replay tests | **33 / 33 passed** |
| **G1 2-instance Redis pub/sub (50 concurrent WS clients)** | **25/25 on `:4000` + 25/25 on `:4001` in 22–24 ms** (target: `< 1,000 ms`) |
| Reconnect replay (`?since=<seq>`) | Strictly ascending, gap-free, duplicate-free into live frames |
| Live Gemini (`gemini-3.5-flash-lite`) | Commentary, nuanced `422` moderation & grounded Q&A verified live |
| Browser QA (Desktop `1440×900` & Mobile `390×844`) | **0 console errors**, **0 failed requests**, zero horizontal overflow |

---

## Test Logins

- **Fan account (self-signup):** Click **Sign in → Create account** in the UI, or call `POST /api/auth/signup` with any email, password (`>= 6` chars), and display name. New signups always receive the `fan` role on the server.
- **Admin account (seeded on startup):**
  - Default email: `admin@krikbuzz.live` (configurable via `ADMIN_EMAIL`)
  - Password: set via `ADMIN_PASSWORD` in `.env` (local) or Render environment variables (production) — **intentionally not committed to this repository**.
  - Required for `POST /api/matches/:id/simulate`, `/api/admin/*`, and the **Admin** tab in the UI.
  - Note: For automated evaluation against the live link, sign up a fresh fan account via `POST /api/auth/signup` to verify `403` enforcement on `/simulate` and `401` when unauthenticated.

---

## AI Usage Log

### Runtime AI (inside Krikbuzz Live)
| Feature | Provider / Model | Grounding & Fallback |
| --- | --- | --- |
| Ball-by-ball commentary (`M6a`) | Gemini (`gemini-3.5-flash-lite`) → Groq → OpenRouter | Async, non-blocking after DB insert & WS broadcast; fed only that delivery's data; deterministic grounded fallback on `429`/timeout |
| Chat moderation (`M5`) | Local abuse/leetspeak filter + Gemini (`gemini-3.5-flash-lite`) | Blocks profanity/threats/harassment with **HTTP `422`** before saving or broadcasting |
| Ask the Match Q&A (`M6b`) | Gemini (`gemini-3.5-flash-lite`) → Groq → OpenRouter | Server computes exact stats JSON from PostgreSQL first; out-of-scope questions are refused before calling the LLM; deterministic exact-stats fallback |
| Innings Summary (`G2`) | Gemini (`gemini-3.5-flash-lite`) → Groq → OpenRouter | Generates summary + 3 highlights from the completed innings' computed stats |

### Development AI Assistance
I used **Antigravity** (AI coding assistant) iteratively as a pair-programmer during development for scaffolding, refactoring, test generation, and debugging:
- **What AI helped with:** Express/TypeScript boilerplate, PostgreSQL schema & indexes, React/CSS layout, writing unit/contract tests (`33/33` passing), and preparing the Dockerfile/Render Blueprint.
- **What I verified & caught during testing:** audited every endpoint against the required contract (fixing `/register` → `/signup`, adding `/ask` and admin-only `/simulate`, enforcing `5/10s` chat rate limit + `422` moderation, enforcing non-duplicate predictions), fixed `wsHub.ts` replay buffering race conditions, updated retired `gemini-2.0-flash` (`404`) to live `gemini-3.5-flash-lite`, fixed `sw.js` caching (`v1` → `v5` network-first), fixed root `.env` loading and admin password sync, fixed mobile `360px` layout/commentary height/tap-selection issues, and ran live end-to-end checks on PostgreSQL, Redis (50 WS clients across 2 instances), Gemini, and Render.

---

## Live Deployment

**Krikbuzz Live** is deployed live on **Render** at **[https://krikbuzz-live-3vd5.onrender.com](https://krikbuzz-live-3vd5.onrender.com)** using a single-origin Blueprint ([`render.yaml`](./render.yaml) + [`Dockerfile`](./Dockerfile)):

- **Web Service (`krikbuzz-live`):** Dockerized Node.js + Express + `ws` server that also serves the built React 19 PWA on the **same HTTPS origin** (`/`, `/api/*`, and `wss://.../ws`) — zero CORS issues and instant WebSocket/PWA/Web Push support.
- **Database (`krikbuzz-postgres`):** Managed PostgreSQL 16 (`DATABASE_URL` auto-wired).
- **Cache & Pub/Sub (`krikbuzz-redis`):** Managed Redis Key Value (`REDIS_URL` auto-wired).
- **CI/CD:** Auto-deploys on every push to `master`. Secret keys (`GEMINI_API_KEY`, `ADMIN_PASSWORD`, `VAPID_*`, generated `JWT_SECRET`) live strictly in Render's environment variables dashboard — never in Git.
- **Verified Live:** `/api/health` (`ok`), `/api/health/details` (`db: connected`, `redis: connected`), all 3 live matches (`demo`, `csk-kkr`, `dc-rr`), `wss://` replay (`[54, 55, 56]`), Web Push (`enabled: true`), and Ask the Match grounding/refusal.

> **Free-tier note:** Render spins down free instances after ~15 minutes of inactivity, so the very first visit may take ~30–50 seconds to wake up before turning green **`LIVE`**.

### Install as an App (Optional PWA)

**Krikbuzz Live** works in any browser with zero download required, and can also be installed to run full-screen with offline scorecard support and wicket push alerts:

- **One-tap Install button:** click the **`Install`** button in the top header on **[krikbuzz-live-3vd5.onrender.com](https://krikbuzz-live-3vd5.onrender.com)** (uses the native browser `beforeinstallprompt` dialog and automatically hides once installed).
- **Desktop fallback (Chrome / Edge):** click the **Install** icon in the address bar.
- **Android fallback (Chrome):** tap **`⋮`** (top right) → **Install app** (or **Add to Home screen**) → **Install**.
- **iPhone (Safari):** tap **Share** → **Add to Home Screen** → **Add**.

<div align="center">
  <sub>Built with TypeScript, React 19, Express, WebSockets, PostgreSQL, Redis, and Gemini AI.</sub>
</div>
