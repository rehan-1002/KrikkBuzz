# Krikbuzz — Live AI Cricket Match Centre

Sub-second, reconnect-proof, AI-powered live cricket match centre built for the **AccioJob AI Open Hackathon**.

- **Stack:** React + Vite + Tailwind CSS (PWA) · Node.js + Express + native `ws` (TypeScript) · Neon PostgreSQL
- **AI Engine:** Multi-key `(provider, model, apiKey)` slot pool across **Gemini**, **DeepSeek**, and **Cohere** with **45s slot cooldown** on `429`, 5-layer `429` defense, micro-batched moderation, and grounded deterministic fallbacks
- **Scale & Security:** Singleflight request coalescing (including WS replay!), WS-pushed scorecard snapshots (eliminates per-ball HTTP stampedes), HS256 JWT + DB-verified admin RBAC, atomic Star ledger, red-team hardened

---

## Architecture

```text
React PWA Client (Offline SW + Voice Ask AI + Split Flag HUD)
       │
       ├── REST API (/api/*) ──► Express (helmet, cors, 16KB cap, zod, rate limits)
       │                              ├── Auth & RBAC (HS256 JWT, DB role check)
       │                              ├── Predictions (UNIQUE + transactional scoring)
       │                              ├── Chat (regex pre-filter + 80ms Micro-Batcher)
       │                              ├── Ask AI (live DB snapshot + Singleflight)
       │                              └── Demo Stars Wallet & Gifts (atomic ledger)
       │
       └── Native WebSocket (/ws?matchId=<id>&since=<seq>)
                                      ├── Two-phase lossless replay + Singleflight
                                      ├── Pre-serialized JSON fan-out (< 150ms / 50 clients)
                                      └── Once-per-ball scorecard snapshot push
                                              │
                                              ▼
                                      Neon PostgreSQL
```

---

## Required API & WebSocket Contract

| Endpoint | Auth | Notes |
|---|---|---|
| `GET /api/health` | Public | `{ "status": "ok" }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` (hardcoded `role: "user"`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `{ token, user }` |
| `GET /api/matches` | Public | Always includes live `demo` match |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ "balls": [...] }` after `seq` (bounded, singleflight) |
| `WS /ws?matchId=<id>&since=<seq>` | Public | JSON `"type": "ball"` with monotonic integer `"seq"` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`), `423` lock / `409` dup |
| `GET /api/matches/:id/leaderboard` | Public | Pure prediction skill (`?tab=gifts|active` separate) |
| `POST /api/matches/:id/chat` | Bearer | Rate limited (`429`), micro-batched AI moderation (`422`) |
| `POST /api/matches/:id/ask` | Optional | `{ question }` → `{ "answer": "..." }` (DB grounded) |
| `POST /api/matches/:id/simulate` | **Admin only** | `401` unauth, `403` regular user |

**Bonus Endpoints:** `/api/push/public-key`, `/api/push/subscribe`, `/api/wallet`, `/api/wallet/topup`, `/api/matches/:id/gifts`, `/api/metrics`.

---

## Walkthrough Answers

1. **How does a reconnecting fan get missed balls?**
   - Client stores monotonic `lastSeq` and reconnects to `/ws?matchId=demo&since=<lastSeq>`. The server runs a **two-phase replay**: fetches missed balls (`seq > since`) using **singleflight coalescing** (preventing reconnect thundering herds), buffers any live balls emitted mid-query, sends missed balls ascending, flushes the buffer deduplicated by `seq`, and the client deduplicates via `seenSeqs`.
   - `seq` **never resets** when the match loops — only `epoch` increments.

2. **How do you stop the AI from inventing stats?**
   - Zero LLM math and no fine-tuning on stale weights. Every `Ask the Match` call injects a deterministic PostgreSQL scorecard snapshot as the sole source of truth, enforces strict system instructions + prompt-injection refusal, caches per `(matchId, seq, normalizedQuestion)`, and falls back to a deterministic DB stats responder when all slots are cooling.
   - Commentary runs **asynchronously** after the `< 1s` ball push and is post-checked so it never contradicts the actual delivery outcome.

3. **What breaks first at 100,000 fans?**
   - Single-node TLS/WebSocket RAM & file descriptors, event-loop fan-out latency, reconnect DB storms, and HTTP polling stampedes.
   - **Our mitigation & scale path:** (a) WS pushes the scorecard snapshot once per ball (drops 10k× polling to 0 HTTP req/s), (b) singleflight coalescing on `?since=` replays (reduced 50-client replay from `2,132 ms` → `138.89 ms`), (c) horizontal WS gateway pods behind Redis Pub/Sub + Redis ring buffer for the last 500 balls, (d) CDN edge caching (`s-maxage=2`) for public reads, and (e) graceful `1013 Server busy` shedding via `WS_MAX_CONNECTIONS`.

---

## Local Setup

```bash
cd server && npm install && cp .env.example .env   # add DATABASE_URL, ADMIN_*, LLM keys
cd ../client && npm install
cd ..
npm run migrate
npm run dev:server   # http://localhost:4000
npm run dev:client   # http://localhost:5173
```

## Verification Commands

```bash
npm run build           # TypeScript build (server + client)
npm run test:server     # Unit tests (scorecard, singleflight, llmPool, moderation, grounding)
npm run test:contract   # Live contract + red-team security suite (13 checks)
npm run loadtest:ws     # 50-client concurrent WS fan-out & dedup test
```

## Verified Benchmark Results
- **50 concurrent WS clients (`since=0`):** `50/50` connected, **`138.89 ms`** max spread (15× faster after singleflight!), `0` duplicates
- **Single-ball WS fan-out:** **`0.19 ms`** server-side
- **Unit tests:** `11/11` passing · **Contract + Red-Team tests:** `13/13` passing
- **Security:** `role: "admin"` signup escalation blocked, `alg:"none"` rejected, `401/403` admin RBAC, 10-way concurrent Star double-spend race prevented, `413` body cap, SSRF push check, zero secrets in `client/dist/`

## Deployment
- **Backend + WSS:** Deploy `server/` using `render.yaml` (Render / Railway / Fly.io — persistent WebSocket host).
- **Frontend PWA:** Deploy `client/` to Vercel (`client/vercel.json`) with `VITE_API_URL` and `VITE_WS_URL` pointing to your live HTTPS/WSS backend.
