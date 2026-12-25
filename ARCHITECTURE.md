# Architecture — Krikbuzz Live

This document covers the system diagram, PostgreSQL data model, realtime replay protocol, AI grounding pipeline, key engineering trade-offs, and scaling bottlenecks at 100,000+ concurrent fans.

---

## 1. System Diagram

```mermaid
flowchart LR
    subgraph Clients["Clients (Web & Installed PWA)"]
        WEB["React 19 PWA\n(Mobile-First · Offline Cache · Voice)"]
    end

    subgraph App["Node.js + Express + ws (Single-Origin Container)"]
        A1["Instance 1 (api-1 / render-1)\nREST API + /ws Hub + DemoSimulator"]
        A2["Instance 2 (api-2)\nREST API + /ws Hub (G1 Horizontal Scale)"]
    end

    subgraph Data["Persistent & Realtime Infrastructure"]
        PG[("PostgreSQL 16\nUsers · Matches · Balls\nPredictions · Chat · Summaries")]
        R[("Redis 7\nPub/Sub Fan-out · Rate Limits")]
    end

    subgraph Async["Non-Blocking Side Effects"]
        LLM["Multi-Provider LLM Chain\nGemini 3.5 Flash Lite → Groq → OpenRouter\n→ Grounded Deterministic Fallback"]
        PUSH["Web Push (VAPID)\nWicket Alerts"]
    end

    WEB <-->|HTTPS /api/* & WSS /ws| A1
    WEB <-->|HTTPS /api/* & WSS /ws| A2
    A1 <-->|Publish / Subscribe| R
    A2 <-->|Publish / Subscribe| R
    A1 <--> PG
    A2 <--> PG
    A1 -.->|Async after broadcast| LLM
    A1 -.->|Async on wicket| PUSH
```

### Runtime Separation
- **Hot path (sub-second):** Transactional PostgreSQL insert (`SELECT ... FOR UPDATE` on `matches`, assign monotonic `seq`, insert `balls`, score pending predictions if over ended, commit) → publish event to Redis pub/sub → fan out to every subscribed WebSocket client.
- **Cold / async path (never blocks live feed):** One-line AI ball commentary, AI innings summaries (3 highlights), and Web Push wicket notifications run asynchronously after the ball is committed and broadcast.

---

## 2. Reconnect Replay Protocol (`?since=<seq>`)

A classic WebSocket bug occurs when a live ball lands *while* the server is reading missed balls from PostgreSQL — causing either a gap or an out-of-order frame. `WsHub` (`server/src/realtime/wsHub.ts`) eliminates that race condition with per-socket buffering:

```mermaid
sequenceDiagram
    participant C as Reconnecting Client
    participant W as WsHub (/ws)
    participant R as Redis Pub/Sub
    participant DB as PostgreSQL

    C->>W: Connect /ws?matchId=demo&since=42
    Note over W: replaying = true, buffer = [], lastSentSeq = 42
    W->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 42 ORDER BY seq ASC (pages of 500)
    R-->>W: Live ball seq=46 arrives during DB query
    Note over W: Client is replaying -> append seq=46 to buffer
    DB-->>W: Returns [43, 44, 45, 46]
    W-->>C: { type: "ball", seq: 43, ... }
    W-->>C: { type: "ball", seq: 44, ... }
    W-->>C: { type: "ball", seq: 45, ... }
    W-->>C: { type: "ball", seq: 46, ... } (lastSentSeq = 46)
    Note over W: Flush buffer: skip seq=46 (<= lastSentSeq) -> no duplicate!
    Note over W: replaying = false -> live mode
    R-->>W: Live ball seq=47
    W-->>C: { type: "ball", seq: 47, ... }
```

This guarantees **zero gaps, zero duplicates, and strict ascending `seq` order**, with every replayed ball matching the required contract `{ "type": "ball", "seq": <int>, ... }`.

---

## 3. Data Model (PostgreSQL 16)

Schema source: [`server/src/db/schema.sql`](./server/src/db/schema.sql) (idempotent DDL with strict `CHECK` constraints).

```mermaid
erDiagram
    users ||--o{ predictions : places
    users ||--o{ chat_messages : sends
    users ||--o{ push_subscriptions : owns
    matches ||--o{ balls : contains
    matches ||--o{ predictions : tracks
    matches ||--o{ chat_messages : hosts
    matches ||--o{ innings_summaries : summarizes

    users {
        uuid id PK
        text email UK "lower(email) unique index"
        text password_hash "crypto.scrypt"
        text name
        text role "fan | admin"
        timestamptz created_at
    }

    matches {
        text id PK "demo, csk-kkr, dc-rr"
        text title
        text team_a
        text team_b
        int overs_per_innings
        text status "upcoming | live | completed"
        int cycle "increments on match loop"
        int current_innings "1 | 2"
        text batting_team
        text bowling_team
        bigint last_seq "strictly monotonic forever"
    }

    balls {
        bigint id PK
        text match_id FK
        bigint seq "UNIQUE (match_id, seq)"
        int cycle
        int innings "1 | 2"
        int over_number "1-indexed"
        int ball_in_over "0..6"
        boolean legal_ball
        int runs_bat "0..6"
        text extras_type "wide|noball|bye|legbye|null"
        int extras_runs
        int total_runs "CHECK = runs_bat + extras_runs"
        boolean is_wicket
        text wicket_type
        text batter
        text bowler
        text commentary
    }

    predictions {
        uuid id PK
        uuid user_id FK
        text match_id FK
        int cycle
        int innings "1 | 2"
        int over_number
        text bucket "0-5 | 6-10 | 11+"
        int points "0 | 3 | 10"
        int actual_runs
        boolean scored
    }

    chat_messages {
        uuid id PK
        text match_id FK
        uuid user_id FK
        text user_name
        text text "1..500 chars"
        timestamptz created_at
    }

    innings_summaries {
        uuid id PK
        text match_id FK
        int cycle
        int innings "1 | 2"
        text summary
        jsonb highlights "3 grounded highlights"
        jsonb stats
    }

    push_subscriptions {
        uuid id PK
        uuid user_id FK "nullable"
        text endpoint UK
        text p256dh
        text auth
    }
```

### Key Constraints & Indexes
- `UNIQUE (match_id, seq)` on `balls` guarantees monotonic uniqueness and directly serves `GET /api/matches/:id/balls?since=<seq>` via index scan.
- `idx_balls_match_cycle_innings_seq` accelerates active-cycle scorecard aggregation.
- `CHECK (total_runs = runs_bat + extras_runs)` enforces run-accounting integrity at the database layer.
- `UNIQUE (user_id, match_id, cycle, innings, over_number)` on `predictions` enforces **one prediction per fan per over** without colliding across looped simulator cycles.
- Partial index `idx_predictions_unscored_over (WHERE NOT scored)` keeps end-of-over scoring constant-time.
- Partial covering index `idx_predictions_match_user_scored (INCLUDE (points) WHERE scored)` speeds up `SUM(points)` leaderboard queries.

---

## 4. AI Grounding & Safety Architecture

1. **Multi-provider fallback (`server/src/ai/llm.ts`):** Gemini (`gemini-3.5-flash-lite`) → Groq → OpenRouter → deterministic grounded fallback. Any `429`, `5xx`, or timeout places that provider on a short cooldown (`LLM_COOLDOWN_MS`) so live updates never stall.
2. **Non-blocking commentary:** Generated *once per ball* globally (never per viewer) in the background after the delivery is persisted and broadcast. When an LLM produces a refined line, it updates the row and emits `commentary_updated`.
3. **Zero hallucinated stats (`server/src/ai/matchQa.ts`):** Server computes verified facts from PostgreSQL first (top scorer, wicket taker, economy, extras, run rate, target, last ball, per-player stats). Out-of-scope questions (weather, salary, history, umpires, predictions) are refused *before* calling the LLM. Valid questions pass only the verified JSON facts to Gemini with a strict no-invention prompt.
4. **Two-stage chat moderation (`server/src/ai/moderation.ts`):** Fast deterministic local abuse/leetspeak filter runs first, followed by an LLM moderation check for nuanced harassment — rejecting abusive messages with **HTTP `422`** before persistence or broadcast.

---

## 5. Key Engineering Trade-Offs

| Decision | Trade-off Chosen | Why |
| --- | --- | --- |
| **Monotonic `seq` + `cycle` column** | `seq` never resets when the demo match loops; `cycle` separates each match replay | Prevents reconnecting clients holding old `since=<seq>` from getting stuck while keeping scorecards & predictions cleanly isolated per match loop. |
| **Single-origin Docker deployment (Render)** | Serve `client/dist`, `/api/*`, and `/ws` from one container instead of splitting CDN + API | Eliminates CORS/WebSocket origin mismatch issues and simplifies PWA/Service Worker/Web Push testing to one HTTPS URL. |
| **Render free tier (web + Postgres + Redis)** | Free hosting sleeps after ~15 min of inactivity (~30–50s cold start) | Zero hosting cost for evaluation while preserving full state in PostgreSQL so matches resume seamlessly right where they paused. |
| **Pure computed scorecard vs. materialized row** | Recompute active-cycle scorecard from cycle balls (30–60 rows max for 5-over matches) | Guarantees 100% consistency with the ball log and avoids dual-write bugs; trivial to snapshot in Redis/DB for longer formats. |
| **Redis pub/sub + in-process fallback** | Uses Redis when `REDIS_URL` is healthy, gracefully falls back to `EventEmitter`/local map | Enables horizontal scaling across `api-1` and `api-2` (G1) while letting unit tests and local single-node dev run cleanly with zero hard failure. |
| **Async commentary & grounded fallback** | Initial delivery carries a deterministic line; LLM upgrades it asynchronously | Protects sub-second WebSocket fan-out from LLM latency and free-tier `429` limits while keeping commentary grounded. |
| **Lock prediction on *any* delivery in over** | Checks `MAX(over_number)` across all deliveries (including wides/no-balls) | Prevents predicting an over after a wide or no-ball has already revealed information about that over. |
| **Network-first PWA Service Worker (`v5`)** | Tries network before cache for app shell & `/api/matches` | Online users always see new deployments immediately while disconnected users still get cached scorecard access. |

---

## 6. What Breaks First at 100,000 Concurrent Fans

1. **Single-node WebSocket fan-out (sockets, memory & CPU)**
   - Holding 100k concurrent TLS/WS connections on one Node.js process hits file-descriptor, RAM, and event-loop serialization limits.
   - *Next step:* Scale horizontally across multiple stateless WS instances behind an L7 load balancer using Redis pub/sub (already verified across 2 instances for G1), serialize each broadcast JSON payload **once** per event instead of per socket, and tune `ulimit`/kernel socket buffers.
2. **Reconnect storms against PostgreSQL**
   - A network hiccup on a wicket causing 50k simultaneous `?since=<seq>` reconnects floods Postgres with identical replay queries and scorecard computations.
   - *Next step:* Cache the latest 500 balls and the current scorecard snapshot in Redis so >99% of replays hit memory, add jitter to client exponential backoff, and maintain incremental scorecard snapshots.
3. **LLM API rate limits & cost**
   - Already bounded to *one* commentary call per ball globally (not per viewer).
   - *Next step:* Queue commentary behind a rate-limited worker, cache repeated Ask the Match questions briefly by `(matchId, lastSeq, normalizedQuestion)`, and keep the deterministic fallback as a permanent safety net.
