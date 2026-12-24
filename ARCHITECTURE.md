# Krikbuzz System Architecture

This document describes the production architecture, runtime data flows, concurrency controls, database schema, security boundaries, and offline PWA design of **Krikbuzz** as deployed for the AccioJob AI Open Hackathon.

- **Frontend (PWA):** `https://krikk-buzz.vercel.app` (Vercel, React 18 + Vite + Tailwind CSS + Service Worker v2)
- **Backend (API + WebSocket):** `https://krikbuzz-api-wrhd.onrender.com` (Render Web Service, Node.js + Express + native `ws`)
- **Database:** Neon Serverless PostgreSQL (8 tables, idempotent schema migration on boot)
- **AI Provider Pool:** Multi-key slot pool (`llmPool.ts`) supporting Cohere, Gemini, and DeepSeek with deterministic DB fallback
- **Keep-Alive:** `cron-job.org` pings `GET /api/health` every 5 minutes to prevent Render free-tier sleep

---

## 1. High-Level System Architecture

```mermaid
flowchart TD
    subgraph Client["Client Layer (Browser / Installed PWA)"]
        UI["React 18 SPA (Mobile 5-Tab & Desktop Split-View)"]
        SW["Service Worker v2 (sw.js)"]
        WSClient["Native WebSocket Client (since=seq)"]
        Voice["Web Speech API (Mic + Auto Talkback)"]
    end

    subgraph Edge["Hosting & Keep-Alive"]
        Vercel["Vercel CDN (Static Bundle + SPA Rewrites)"]
        Cron["cron-job.org (5-min GET /api/health)"]
    end

    subgraph Backend["Render Web Service (Node.js + Express + ws)"]
        MW["Security & Rate-Limit Middleware"]
        REST["REST API Routers (/api/*)"]
        Hub["MatchWsHub (/ws)"]
        Sim["DemoSimulator (2.8s Tick, emitChain)"]
        SF["Singleflight Coalescer"]
        LLMPool["Multi-Key LLM Slot Pool"]
        Mod["Moderation Batcher (Pre-filter + Batch LLM)"]
        PushSvc["Web Push Service (VAPID)"]
    end

    subgraph External["Data & External Services"]
        PG["Neon Serverless PostgreSQL"]
        LLM["LLM APIs (Cohere / Gemini / DeepSeek)"]
        PushGw["Browser Push Services (FCM / APNs / Mozilla)"]
    end

    UI <-->|"HTTPS (HTML/JS/CSS)"| Vercel
    UI <--> SW
    SW -.->|"Offline API Fallback"| UI
    UI <-->|"HTTPS REST + Bearer JWT"| MW
    MW --> REST
    WSClient <-->|"WSS /ws?matchId=demo&since=seq"| Hub
    Voice <--> UI

    Cron -->|"GET /api/health"| REST
    REST <--> PG
    REST --> SF
    REST --> LLMPool
    REST --> Mod
    REST -->|"Broadcast chat / gift"| Hub

    Sim -->|"Serialized TX"| PG
    Sim -->|"ball + scorecard"| Hub
    Sim -->|"Async commentary"| LLMPool
    Sim -->|"4 / 6 / Wicket alert"| PushSvc

    Hub --> SF
    SF --> PG
    LLMPool --> LLM
    Mod --> LLM
    PushSvc --> PushGw
    PushGw -->|"Push event"| SW
```

### Core Architectural Decisions

| Concern | Decision | Why |
| :--- | :--- | :--- |
| Real-time transport | Native `ws` instead of Socket.IO | Lower framing overhead, explicit `maxPayload: 4 KB`, direct room fan-out, simpler replay cursor (`?since=<seq>`). |
| Per-ball client sync | Server pushes `{ type: "scorecard", scorecard }` over WS | Eliminates per-ball `GET /api/matches/demo` polling spikes across hundreds of concurrent viewers. |
| Consistency | Strictly monotonic `seq` per match with `epoch` loops | Guarantees lossless replay across reconnects and prevents rolling-deploy collisions. |
| Concurrency | `singleflight` request coalescing | Collapses identical concurrent DB replay queries and `/ask` calls into a single upstream execution. |
| AI reliability | Multi-key pool + deterministic DB fallback | Zero single-key failure; cooldown/quarantine protects latency and enforces zero-hallucination stats. |
| Offline safety | Service Worker v2 (Network-First HTML) | Prevents stale `index.html` white screens after Vercel redeploys while keeping last cached match viewable offline. |

---

## 2. Real-Time Ball Event & Broadcast Pipeline

Every ball (scheduled tick or admin `/simulate` action) passes through a serialized promise queue (`emitChain`) so concurrent triggers never race or return `500 Simulator busy`.

```mermaid
sequenceDiagram
    autonumber
    participant Sim as DemoSimulator (emitChain)
    participant DB as Neon PostgreSQL
    participant Hub as MatchWsHub
    participant C as Connected Clients
    participant LLM as Commentary / LLM Pool
    participant Pred as Predictions Scorer
    participant Push as Web Push (VAPID)

    Note over Sim: Tick every 2800ms or Admin ForceAction
    Sim->>DB: BEGIN TX (check MAX(balls.seq) + GREATEST guard)
    Sim->>DB: INSERT INTO balls (match_id, seq, epoch, ...)
    Sim->>DB: UPDATE matches SET last_seq = seq
    DB-->>Sim: COMMIT

    par Live Broadcast (Single Serialization)
        Sim->>Hub: broadcastBall(ball)
        Hub->>C: WSS JSON {"type":"ball", "seq": N, ...}
        Sim->>Hub: broadcastEvent(matchId, {type:"scorecard", scorecard})
        Hub->>C: WSS JSON {"type":"scorecard", ...}
    and Over-End Auto-Scoring (on ball 6)
        Sim->>Pred: scoreCompletedOver(matchId, epoch, innings, overNum)
        Pred->>DB: UPDATE predictions SET status, points_awarded
    and High-Impact Alerts (4, 6, Wicket)
        Sim->>Push: sendMatchAlert(title, body)
        Push->>DB: SELECT push_subscriptions
        Push-->>C: Web Push (tag: "krikbuzz-live-score")
        Note over Push,DB: Auto-delete 404 / 410 expired endpoints
    and Async AI Commentary (Non-Blocking)
        Sim->>LLM: generateCommentary(ball) [throttled on routine balls]
        LLM-->>Sim: Verified text (outcome guard)
        Sim->>DB: UPDATE balls SET commentary WHERE (match_id, seq)
        Sim->>Hub: broadcastEvent({type:"commentary_update", seq, commentary})
    end
```

### Rolling-Deploy `seq` Protection

During zero-downtime deployments, an old and new backend instance can briefly overlap on the same Neon database. To prevent primary-key duplicate rollbacks on `(match_id, seq)`:

1. `hydrateAndStart()` queries `GREATEST(matches.last_seq, COALESCE(MAX(balls.seq), 0))`.
2. Inside every tick's database transaction, `seq` is resynchronized against the current `MAX(balls.seq)` before inserting.

---

## 3. Two-Phase Lossless WebSocket Replay & `singleflight`

When a client connects or reconnects with `?matchId=demo&since=<seq>`, `MatchWsHub` guarantees zero dropped balls and zero duplicates even if a live ball fires mid-query. It also coalesces simultaneous identical replay queries to prevent a Neon thundering herd.

```mermaid
sequenceDiagram
    autonumber
    participant C1 as Client 1 (?since=0)
    participant C2 as Client 2..50 (?since=0)
    participant Hub as MatchWsHub
    participant SF as Singleflight
    participant DB as Neon PostgreSQL
    participant Sim as Live Ball Emitter

    C1->>Hub: Connect WSS /ws?matchId=demo&since=0
    C2->>Hub: Connect WSS /ws?matchId=demo&since=0
    Note over Hub: Mark sockets replaying=true, init replayBuffer=[]

    Hub->>SF: singleflight.run("ws:replay:demo:0")
    Hub->>SF: Join in-flight promise (no extra DB query)
    SF->>DB: SELECT * FROM balls WHERE seq > 0 ORDER BY seq ASC LIMIT 500

    Sim->>Hub: Live ball seq #501 arrives mid-query
    Note over Hub: Append seq #501 to replayBuffer for replaying sockets

    DB-->>SF: Return balls [1..500]
    SF-->>Hub: Shared serialized array to all 50 sockets

    Hub->>C1: Send balls [1..500], record in sentSeqs Set
    Hub->>C2: Send balls [1..500], record in sentSeqs Set
    Note over Hub: Set replaying=false, flush replayBuffer skipping any seq in sentSeqs
    Hub->>C1: Send seq #501 (exact, no gap, no dup)
    Hub->>C2: Send seq #501 (exact, no gap, no dup)
```

- **Connection Safety:** `WS_MAX_CONNECTIONS` caps total sockets (closing overflow with code `1013 Server busy`).
- **Heartbeat:** Ping/pong every `30s` terminates dead sockets and reclaims memory.
- **Unidirectional Trust:** Client-to-server WS frames are intentionally ignored; all mutations go through validated, authenticated, rate-limited REST endpoints.

---

## 4. AI Grounding, Multi-Key LLM Pool & Voice Pipeline

Krikbuzz avoids hallucinated cricket stats by grounding every `/api/matches/:id/ask` query on the live PostgreSQL match snapshot and enforcing strict guardrails before and after inference.

```mermaid
flowchart LR
    Input["User Query (Text or Web Speech Mic)"] --> Guard{"Prompt-Injection / Off-Topic Check"}
    Guard -->|"Blocked"| Refuse["Safe Refusal + Suggestions"]
    Guard -->|"Allowed"| Lang["Auto Language Detector (EN / HI / Hinglish / Regional)"]
    Lang --> Cache{"seq-Scoped Cache Hit? (15s TTL)"}
    Cache -->|"Yes"| Resp["Return Cached Answer"]
    Cache -->|"No"| SF["Singleflight Coalescer"]

    SF --> Snapshot["Load Live DB Scorecard Snapshot"]
    Snapshot --> Pool["Multi-Key LLM Slot Pool"]

    subgraph PoolLogic["Slot Pool State Machine (llmPool.ts)"]
        Pick["Per-Task Round-Robin Cursor"]
        Gap["Respect minGapMs (6s default)"]
        Timeout["AbortController Timeout"]
        Ok["HTTP 200 -> Natural Reply"]
        Cool["HTTP 429 -> 45s Exp. Cooldown / 20m RPD Bench"]
        Quar["HTTP 401/403 -> Quarantine Slot"]
        Pick --> Gap --> Timeout
        Timeout --> Ok
        Timeout --> Cool
        Timeout --> Quar
    end

    Pool --> PoolLogic
    Ok --> Grounded["Verified Response + seq Badge"]
    Cool --> Fallback["Deterministic Team-Aware / Hinglish Fallback"]
    Quar --> Fallback
    Fallback -->|"Unmatched Intent"| Unsure["Friendly 'Couldnt Understand' + Clickable suggestions[]"]
    Fallback -->|"Matched Intent"| Grounded
    Grounded --> TTS["Automatic speechSynthesis Talkback (Matched Script/Voice)"]
    Unsure --> TTS
    Resp --> TTS
```

### Content Moderation Pipeline (`POST /api/matches/:id/chat` & Gift Messages)

```mermaid
flowchart LR
    Msg["Incoming Fan Message"] --> Pre["Layer 1: <1ms Normalized Regex / Leetspeak / XSS / Scam Filter"]
    Pre -->|"Match"| Block["HTTP 422 Rejected (Zero LLM Cost)"]
    Pre -->|"Clean"| Batch["Layer 2: ModerationBatcher (80ms window, max 20 items)"]
    Batch --> LLM["Single Batched LLM Classification Call"]
    LLM -->|"Unsafe / Malformed JSON"| SafeDrop["Reject Safely (Fail-Closed)"]
    LLM -->|"Safe"| Persist["Insert chat_messages + WS Broadcast"]
```

---

## 5. Database Entity-Relationship Diagram

All 8 tables live in [schema.sql](file:///C:/Users/ASUS%20HN116WS/OneDrive/Desktop/AccioJob/server/src/db/schema.sql). UUIDv4 primary keys on user-owned entities prevent enumerable IDOR attacks.

```mermaid
erDiagram
    users {
        uuid id PK
        text email UK
        text password_hash
        text name
        text role "user | admin"
        int star_balance "CHECK >= 0"
        timestamptz created_at
    }

    matches {
        text id PK
        text title
        text team_a
        text team_b
        int total_overs "1..50"
        text status "live | completed"
        int current_epoch
        int last_seq
        timestamptz updated_at
    }

    balls {
        text match_id PK,FK
        int seq PK
        int epoch
        smallint innings "1 | 2"
        int over_num
        int ball_in_over
        text over_label
        int runs
        int extras
        int total_runs
        text extra_type "none | wide | noball"
        boolean is_legal
        boolean is_wicket
        text dismissal
        text batter
        text non_striker
        text bowler
        text commentary
        text commentary_source
        timestamptz created_at
    }

    predictions {
        uuid id PK
        uuid user_id FK
        text match_id FK
        int epoch
        smallint innings "1 | 2"
        int over_num
        text bucket "0-5 | 6-10 | 11+"
        text status "pending | won | lost"
        int points_awarded
        timestamptz created_at
    }

    chat_messages {
        uuid id PK
        uuid user_id FK
        text match_id FK
        text user_name
        text text
        int engagement_points
        timestamptz created_at
    }

    star_transactions {
        uuid id PK
        uuid user_id FK
        int amount
        text tx_type "signup_bonus | demo_topup | gift_sent"
        text idempotency_key UK
        jsonb meta
        timestamptz created_at
    }

    match_gifts {
        uuid id PK
        uuid user_id FK
        text match_id FK
        text user_name
        text gift_id
        int stars_spent "CHECK > 0"
        text message
        timestamptz created_at
    }

    push_subscriptions {
        uuid id PK
        uuid user_id FK "nullable"
        text endpoint UK
        text p256dh
        text auth
        timestamptz created_at
    }

    matches ||--o{ balls : "emits"
    matches ||--o{ predictions : "scopes"
    matches ||--o{ chat_messages : "hosts"
    matches ||--o{ match_gifts : "receives"
    users ||--o{ predictions : "places"
    users ||--o{ chat_messages : "sends"
    users ||--o{ star_transactions : "records"
    users ||--o{ match_gifts : "gifts"
    users ||--o{ push_subscriptions : "registers"
```

---

## 6. Security & Trust Boundary Architecture

```mermaid
flowchart TB
    Req["Untrusted Internet Request"] --> Edge["Helmet Headers + Strict CORS Allowlist"]
    Edge --> Size["Payload Cap: 16 KB JSON / 4 KB WS"]
    Size --> RL["Rate Limiters (Global + Route Cooldowns)"]
    RL --> Auth{"Route Requires Auth?"}

    Auth -->|"Public Read"| Read["Parameterized SQL Only (No String Concat)"]
    Auth -->|"Authenticated"| JWT["Verify HS256 JWT (alg allowlist + issuer check)"]
    JWT -->|"Invalid / alg:none"| E401["HTTP 401 Unauthorized"]
    JWT -->|"Valid"| Role{"Admin Route?"}
    Role -->|"Yes"| DBCheck["Re-verify role='admin' in PostgreSQL"]
    DBCheck -->|"Not Admin"| E403["HTTP 403 Forbidden"]
    DBCheck -->|"Admin"| Action["Execute Privileged Action"]
    Role -->|"No"| Biz["Domain Guards"]

    subgraph Biz["Domain-Level Abuse Prevention"]
        G1["Signup hardcodes role='user' (blocks mass assignment)"]
        G2["Prediction UNIQUE key (409) + Over lock (423)"]
        G3["Chat cooldown: 1 msg / 2s (429) + Moderation (422)"]
        G4["Atomic Star debit: WHERE star_balance >= $2"]
        G5["Top-up idempotency_key (prevents double credit)"]
        G6["Push endpoint HTTPS-only SSRF validation (400)"]
    end

    Biz --> Err["Generic Error Handler ({ error, requestId }, no stack leaks)"]
```

---

## 7. PWA Offline & Lock-Screen Web Push Flow

```mermaid
flowchart LR
    Nav["Browser Navigation / HTML Request"] --> SW{"Service Worker v2 (sw.js)"}
    SW -->|"1. Network First"| Net["Vercel Origin"]
    Net -->|"200 OK"| UpdateCache["Update /index.html Cache + Render"]
    Net -->|"Offline / Error"| FallbackHTML["Serve Cached /index.html"]

    Asset["JS / CSS / Logo Request"] --> CacheFirst["Cache-First (Never caches HTML under .js/.css)"]
    API["GET /api/matches/*"] --> NetAPI["Network-First -> Cache on 200 -> Offline Snapshot Fallback"]

    ServerPush["Render Backend (4 / 6 / WICKET)"] --> VAPID["Signed Web Push Payload"]
    VAPID --> PushEvt["SW 'push' Event"]
    PushEvt --> Notif["showNotification(tag: 'krikbuzz-live-score', renotify: true)"]
    Notif --> Click["notificationclick -> Focus Existing Tab or Open '/'"]
```

---

## 8. Repository Module Map

| Path | Responsibility |
| :--- | :--- |
| `server/src/index.ts` | Boots env validation, DB migration, `DemoSimulator`, HTTP server, and `MatchWsHub`. |
| `server/src/app.ts` | Express middleware chain (Helmet, CORS, 16 KB JSON cap, rate limiter) and route mounts. |
| `server/src/config/env.ts` | Zod fail-fast environment schema; enforces `DATABASE_URL` and `JWT_SECRET >= 32` in production. |
| `server/src/db/schema.sql` | Idempotent PostgreSQL DDL for all 8 tables, constraints, and indexes. |
| `server/src/db/migrate.ts` | Runs `schema.sql`, seeds `demo` match, and upserts env-configured admin user. |
| `server/src/middleware/auth.ts` | HS256 JWT verification, issuer check, and DB-backed `requireRole('admin')`. |
| `server/src/middleware/rateLimit.ts` | Global and per-route request throttling. |
| `server/src/middleware/errorHandler.ts` | Sanitizes errors into `{ error, requestId }` with no internal leaks. |
| `server/src/ws/hub.ts` | Native `ws` server, room fan-out, heartbeat, two-phase replay, and `singleflight` integration. |
| `server/src/services/simulator.ts` | Always-live T20 simulator, serialized `emitChain`, `epoch` reset, `MAX(seq)` resync. |
| `server/src/services/scorecard.ts` | Pure deterministic batting, bowling, extras, FOW, Manhattan, and win-probability calculator. |
| `server/src/services/singleflight.ts` | In-flight promise coalescer for identical concurrent reads/replays. |
| `server/src/services/llmPool.ts` | Multi-key, multi-provider LLM slot pool with cooldown, quarantine, and timeouts. |
| `server/src/services/askMatch.ts` | Live DB grounding, prompt guard, auto language detection, fallback, and `suggestions[]`. |
| `server/src/services/commentary.ts` | Async throttled ball commentary with outcome verification guard. |
| `server/src/services/moderation.ts` | Pre-filter regex + `ModerationBatcher` (80ms / max 20 items). |
| `server/src/services/predictions.ts` | Over-by-over lock validation, transactional auto-scoring, and 3-tab leaderboard queries. |
| `server/src/services/push.ts` | VAPID Web Push sender with automatic `404`/`410` subscription cleanup. |
| `server/scripts/loadtest-ws.mjs` | 50-client WebSocket replay & fan-out benchmark. |
| `server/scripts/test-contract-security.mjs` | 13-check live contract + red-team security test suite. |
| `client/src/App.tsx` | Responsive 5-tab mobile / desktop split-view shell, WS consumer, offline banner, and alerts. |
| `client/src/components/MatchFlags.tsx` | Responsive inline SVG split-flag HUD (offline-safe). |
| `client/src/components/ScorecardView.tsx` | Live batting/bowling tables, extras, FOW, and pixel-height Manhattan bar chart. |
| `client/src/components/PredictionsView.tsx` | Over run-bucket picker and 3-tab leaderboard (`predictions`, `gifts`, `active`). |
| `client/src/components/ChatView.tsx` | Moderated fan chat, Demo Stars wallet, gift tray, and pinned gift banner. |
| `client/src/components/AskAiView.tsx` | Grounded AI Q&A with auto-language mic input, auto voice talkback, and smart suggestion pills. |
| `client/src/components/AdminDrawer.tsx` | Role-gated match simulator controls (force outcomes, speed, pause). |
| `client/src/components/AuthModal.tsx` | Sign in / sign up modal with Bearer JWT storage. |
| `client/src/components/InstallHud.tsx` | Lower-right PWA install + Web Push notification prompt HUD. |
| `client/public/sw.js` | Service Worker v2 (Network-First HTML, offline shell, live Web Push handler). |
| `render.yaml` | Render Blueprint for `krikbuzz-api` free tier deployment. |
| `docs/edge-cases.md` | 40+ edge cases and mitigation matrix. |
