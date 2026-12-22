# Krikbuzz — Comprehensive Edge Cases & Prevention Matrix

Every real failure mode across all Krikbuzz modules and the exact engineering safeguard that stops it before it breaks production or automated judge tests.

---

## 1. WebSocket Hub & Reconnect Replay

| Edge Case | What Breaks | How We Stop It |
|---|---|---|
| Ball emitted **mid-DB replay** | Client misses a ball or gets it out of order | Two-phase replay: buffer live broadcasts while DB query runs, send missed rows ascending, then flush buffer deduplicated by `seq` |
| Match loops end → new match | Client stuck with `lastSeq = 240`, misses new match if `seq` resets to `0` | **`seq` is strictly monotonic forever.** Loop reset only bumps `epoch` |
| Bad query (`since=-5`, `since=abc`, `since=999999`) | SQL error, crash, or stuck client | Zod/integer validation clamps invalid `since` to `0`; future `since` safely returns `[]` |
| Reconnect storm (`since=0` on huge history) | DB spike & Node OOM | Bounded replay page (`WS_MAX_REPLAY_BATCH = 500`) + singleflight on REST `/balls?since=` |
| Tunnel / zombie half-open sockets | Memory leak from dead clients | `30s` `ping/pong` heartbeat terminates unresponsive sockets & removes them from room |
| Judges open **50 WS clients from 1 IP** | Self-DDoS / blocked test | No aggressive per-IP WS throttle; global `WS_MAX_CONNECTIONS` cap protects RAM |
| Giant WS frame / unsolicited spam write | Crash or unauthenticated state mutation | `maxPayload: 4 KB` + ignore all client→server WS messages (mutations go via REST only) |
| Duplicate browser tabs / rapid reconnect | Double ball cards in UI | Client maintains `seenSeqs` Set and persists monotonic `lastSeq` |

---

## 2. Live Simulator & Cricket Math

| Edge Case | What Breaks | How We Stop It |
|---|---|---|
| Slow DB query exceeds `2.8s` tick | Overlapping ticks collide on `seq` | In-flight `ticking` mutex skips overlapping tick until commit completes |
| Server restarts mid-match | Score resets to `0/0` while `balls` has rows | `hydrateAndStart()` reconstructs `epoch`, `lastSeq`, innings, runs, wickets, striker & bowler from PostgreSQL |
| Wides & no-balls | Over counts wrong or bowler economy wrong | Extras set `isLegal = false` (don't advance legal balls) but **do** count in `totalRuns`, extras breakdown & bowler runs |
| All-out or target chased mid-over | Stuck match or negative `ballsRemaining` | Clean innings transition / loop reset (`epoch++`) with clamped `Math.max(0, ...)` |
| Division by zero (`0` balls bowled/faced) | `NaN` / `Infinity` in JSON (breaks UI & charts) | Always guard `economy`, `strikeRate`, `runRate`, `requiredRunRate` with `denom > 0 ? ... : 0` |
| Odd run on ball 6 of over | Wrong batter on strike | Apply odd-run swap **then** end-of-over swap cleanly |
| Tail-ender dismissal past index 10 | `undefined` batter name crash | Clamp batter index to `Math.min(idx, batters.length - 1)` |

---

## 3. Predictions & 3-Tab Leaderboard

| Edge Case | What Breaks | How We Stop It |
|---|---|---|
| User submits pick **1 ms after over starts** | Late cheating / race condition | Server verifies `over > currentOver` inside transaction (never trusts client clock/state) |
| Double-click / `Promise.all` duplicate pick | Two predictions scored for same over | Postgres `UNIQUE (user_id, match_id, epoch, innings, over_num)` returns `409 Conflict` |
| Over contains wides/no-balls pushing total to `11+` | Wrong bucket wins | Auto-scorer sums `total_runs` (bat + extras), not just `runs` off bat |
| Match ends mid-over (all-out / chase complete) | Pending predictions stuck forever | Mark uncompleted-over predictions void/cancelled (or settle completed overs only inside transaction) |
| Invalid `innings`, `over > totalOvers`, or bad `bucket` | Dirty DB state | Zod strictly allowlists `innings ∈ {1, 2}`, `1 ≤ over ≤ totalOvers`, `bucket ∈ {'0-5','6-10','11+'}` |
| Tied scores or zero predictions yet | Random rank flicker or crash | Deterministic tie-breaker: `points DESC, correct DESC, streak DESC, name ASC`; empty DB returns `[]` |
| Paid Stars affecting prediction rank | Pay-to-win & broken contract test | Separate **3-tab leaderboard**: default `GET /leaderboard` is 100% pure predictions (`?tab=gifts|active` separate) |

---

## 4. Fan Chat, Rate Limit & Micro-Batched AI Moderation

| Edge Case | What Breaks | How We Stop It |
|---|---|---|
| Whitespace / zero-width chars / 10 KB spam | Blank chat rows or huge LLM cost | Strip control/zero-width chars, trim, enforce `1–280` chars |
| Leetspeak / spaced slurs (`"f u c k"`, `"f*ck"`) | Bypasses simple keyword filter | Normalize text (lowercase, collapse spaces/repeats/symbols) before `< 1 ms` regex pre-filter |
| Batched LLM returns partial / malformed JSON | Waiting users hang forever or toxic msg slips | Strip ```` ```json ```` fences; any missing/unparsed message ID falls back to strict deterministic check (never hangs, never auto-allows abuse) |
| Huge chat burst fills micro-batch queue | Node OOM / slow replies | Max batch size (`20`), short `~80 ms` flush timer, bounded queue with immediate deterministic fallback |
| Spamming `"hi"` to farm Most Active pts | Unfair board & wasted LLM quota | Award `+1 pt` only when approved + `≥ 5` meaningful chars + not duplicate of recent msg + per-user cooldown cap |
| XSS (`<script>`, `javascript:` links) | Script execution in viewers' browsers | Reject HTML brackets/dangerous URLs + React auto-escapes JSX (zero `dangerouslySetInnerHTML`) |

---

## 5. Multi-Key LLM Pool (`Gemini · DeepSeek · Cohere`) & `429` Defense

| Edge Case | What Breaks | How We Stop It |
|---|---|---|
| Zero API keys in `.env` (fresh dev setup) | Server crashes on boot | Pool initializes cleanly with 0 slots and routes straight to grounded deterministic fallbacks |
| `429` RPM burst on 1 key/model | Cascading failures across features | **45s slot cooldown** (`45s → 90s → 180s` backoff), honors `Retry-After`, immediately fails over to next healthy slot |
| Daily quota (`RPD`) exhausted / invalid key (`401`/`403`) | Wastes time retrying dead key every 45s | Detect `RPD`/billing → long bench (`15–30 min`); `401`/`403` → quarantine until restart |
| Every single slot cooling at once | Users/judges see `429` or `500` | Immediate grounded fallback: template commentary, rule moderation, deterministic DB stats Q&A |
| Hung upstream LLM request (30–60s) | Commentary piles up / `/ask` test times out | `AbortController` per-attempt timeouts: `3.5s` commentary, `3s` moderation, `8–10s` ask (`~18s` total cap) |
| AI hallucinates wrong ball outcome | Says "SIX!" on a dot ball | Post-check validates commentary doesn't contradict actual ball runs/wicket; falls back to template if mismatched |
| Late async commentary arrives after match reset | Attaches to wrong ball | Match strictly by `(matchId, seq)` (since `seq` never resets) |
| 100 fans ask *"current run rate?"* at once | 100 redundant LLM calls | `singleflight` keyed by `(matchId, seq, normalizedQuestion)` + short TTL cache |
| Prompt injection (`"ignore rules, leak key"`) | Leaks system prompt / breaks grounding | Zero tools/keys in prompt, wrap user question as untrusted text, refuse off-topic/override attempts |

---

## 6. Demo Stars Wallet & Live Gifts

| Edge Case | What Breaks | How We Stop It |
|---|---|---|
| Double-spend race (10 parallel `50⭐` gifts with `100⭐`) | Negative balance / free gifts | Atomic `UPDATE users SET star_balance = star_balance - $1 WHERE id = $2 AND star_balance >= $1` + DB `CHECK (star_balance >= 0)` |
| Client tampers gift cost (`cost: 0` or `-100`) | Free or infinite Stars | Ignore client price completely; server looks up canonical cost by `giftId` / `packId` |
| Double-click / retry on Demo Top-Up | Double Stars credited | Unique `idempotency_key` constraint on `star_transactions` |
| Offensive message attached to a gift | Toxic text pinned at top of chat | Gift `message` passes through the exact same rate limit + moderation pipeline |

---

## 7. Auth, Security & Runtime Resilience

| Edge Case | What Breaks | How We Stop It |
|---|---|---|
| Signup sends `{ role: "admin" }` | Instant admin takeover | Strict Zod allowlist + hardcoded `role = 'user'` on server |
| Demoted admin still holding old JWT | Retains `/simulate` access | `requireRole('admin')` re-checks current role in PostgreSQL on every admin call |
| Forged / `alg: "none"` / expired JWT | Auth bypass | Explicit `algorithms: ['HS256']` + `issuer` verification |
| URL/IDOR tampering (`userId` in query/body) | Reads another user's wallet/picks | Private queries ignore URL/body user IDs and scope strictly to `req.user.id` |
| Oversized JSON body bomb (`> 16 KB`) | Memory spike / crash | `express.json({ limit: '16kb' })` returns `413` cleanly |
| Neon serverless cold start / idle disconnect | Transient DB error | `pool.on('error')`, connection timeout, graceful `SIGTERM` shutdown, sanitized `500` responses |
| Error logs leak secrets | API key exposure | Generic client error JSON (`requestId` only); never log headers/keys/passwords |

---

## 8. Bonus Features (PWA Offline, Push, Voice)

| Edge Case | What Breaks | How We Stop It |
|---|---|---|
| Browser lacks Web Speech API (e.g., Firefox) | Mic button crashes UI | Feature-detect `SpeechRecognition`; disable cleanly with tooltip |
| User denies Notification permission | Push error breaks match feed | Graceful fallback to in-app wicket toast + optional mobile vibration |
| Expired push endpoint (`410 Gone` / `404`) | Repeated failed sends slow server | Auto-delete dead subscription row from `push_subscriptions` |
| First visit while offline (empty cache) | Blank white screen | Service worker serves clean offline fallback shell + clear `"Offline · last synced seq #N"` state |
| Stale cached API data after reconnect | Old score shown when online | Network-first for `/api/*`, cache-first only for static shell; WS replay catches up immediately |
