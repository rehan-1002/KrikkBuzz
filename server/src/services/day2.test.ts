import test from 'node:test';
import assert from 'node:assert/strict';
import { LlmPool, stripCodeFences } from './llmPool.js';
import { deterministicModerate, ModerationBatcher } from './moderation.js';
import { verifyCommentaryMatchesBall } from './commentary.js';
import { runsToBucket } from './predictions.js';
import { deterministicStatsAnswer } from './askMatch.js';
import type { BallEvent, ScorecardSnapshot } from '../types/cricket.js';

function fakeJsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

test('llmPool handles 0 configured keys cleanly without crashing', async () => {
  const pool = new LlmPool({ slots: [] });
  const res = await pool.generate({ task: 'ask', systemPrompt: 's', userPrompt: 'u' });
  assert.equal(res, null);
  const stats = pool.getSanitizedStats();
  assert.equal(stats.totalSlots, 0);
  assert.equal(stats.fallbackHits, 1);
});

test('llmPool cycles slots round-robin, cools failing 429 slot, quarantines 401, and never leaks keys', async () => {
  const seenUrls: string[] = [];
  const secretKey1 = 'SECRET-GEMINI-KEY-111';
  const secretKey2 = 'SECRET-DEEPSEEK-KEY-222';
  const secretKey3 = 'SECRET-COHERE-KEY-333';

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    seenUrls.push(url);

    // Slot 1 (Gemini) returns 429 -> should trigger cooldown & failover!
    if (url.includes('generativelanguage.googleapis.com')) {
      return fakeJsonResponse(429, { error: 'rate limit exceeded' });
    }
    // Slot 2 (DeepSeek) returns 401 -> should quarantine!
    if (url.includes('api.deepseek.com')) {
      return fakeJsonResponse(401, { error: 'invalid key' });
    }
    // Slot 3 (Cohere) succeeds!
    return fakeJsonResponse(200, { message: { content: [{ text: 'Cohere answered cleanly!' }] } });
  }) as typeof fetch;

  const pool = new LlmPool({
    cooldownMs: 45_000,
    minGapMs: 0,
    fetchImpl: mockFetch,
    slots: [
      { provider: 'gemini', model: 'gemini-2.0-flash', apiKey: secretKey1 },
      { provider: 'deepseek', model: 'deepseek-chat', apiKey: secretKey2 },
      { provider: 'cohere', model: 'command-r-08-2024', apiKey: secretKey3 },
    ],
  });

  const out = await pool.generate({ task: 'ask', systemPrompt: 'sys', userPrompt: 'usr' });
  assert.ok(out);
  assert.equal(out.provider, 'cohere');
  assert.equal(out.text, 'Cohere answered cleanly!');

  const stats = pool.getSanitizedStats();
  assert.equal(stats.total429s, 1);
  assert.equal(stats.coolingSlots, 1);
  assert.equal(stats.quarantinedSlots, 1);
  assert.equal(stats.healthySlots, 1);

  const rawJson = JSON.stringify(stats);
  assert.ok(!rawJson.includes(secretKey1));
  assert.ok(!rawJson.includes(secretKey2));
  assert.ok(!rawJson.includes(secretKey3));
});

test('stripCodeFences unwraps markdown JSON fences cleanly', () => {
  assert.equal(stripCodeFences('```json\n[{"id":1,"allowed":true}]\n```'), '[{"id":1,"allowed":true}]');
  assert.equal(stripCodeFences('plain text'), 'plain text');
});

test('deterministicModerate blocks XSS, spam URLs, repeated chars, and obfuscated slurs', () => {
  assert.equal(deterministicModerate('What a six by Sharma!').allowed, true);
  assert.equal(deterministicModerate('<script>alert(1)</script>').allowed, false);
  assert.equal(deterministicModerate('free money click here to win bit.ly/xyz').allowed, false);
  assert.equal(deterministicModerate('aaaaaaaaaaaaaaa').allowed, false);
  assert.equal(deterministicModerate('f u c k you').allowed, false);
  assert.equal(deterministicModerate('   \u200B  ').allowed, false);
});

test('ModerationBatcher bundles distinct messages into 1 call and handles missing IDs safely', async () => {
  let batchInvocations = 0;
  const batcher = new ModerationBatcher({
    windowMs: 30,
    maxBatchSize: 10,
    classifyFn: async (items) => {
      batchInvocations += 1;
      // Intentionally omit item #3 to test malformed/partial JSON fallback!
      return items.slice(0, 2).map((it) => ({
        id: it.id,
        allowed: !it.text.includes('toxic'),
        reason: it.text.includes('toxic') ? 'Harassment' : undefined,
      }));
    },
  });

  const [v1, v2, v3] = await Promise.all([
    batcher.moderate('Great bowling spell!'),
    batcher.moderate('very toxic comment here'),
    batcher.moderate('Nice cover drive for four'),
  ]);

  assert.equal(batchInvocations, 1);
  assert.equal(v1.allowed, true);
  assert.equal(v1.source, 'llm');
  assert.equal(v2.allowed, false);
  assert.equal(v2.source, 'llm');
  assert.equal(v3.allowed, true);
  assert.equal(v3.source, 'fallback');
});

test('verifyCommentaryMatchesBall rejects contradictory AI commentary', () => {
  const dotBall: BallEvent = {
    type: 'ball', matchId: 'demo', seq: 10, epoch: 1, innings: 1, over: 2, ballInOver: 4, overLabel: '1.4',
    runs: 0, extras: 0, totalRuns: 0, extraType: 'none', isLegal: true, isWicket: false, dismissal: null,
    batter: 'S. Gill', nonStriker: 'V. Sharma', bowler: 'M. Starc', commentary: '', commentarySource: 'template',
    createdAt: new Date().toISOString(),
  };
  assert.equal(verifyCommentaryMatchesBall(dotBall, 'Massive six! Out of the stadium!'), false);
  assert.equal(verifyCommentaryMatchesBall(dotBall, 'Clean bowled him! Wicket!'), false);
  assert.equal(verifyCommentaryMatchesBall(dotBall, 'Sharp tight delivery defended back to the bowler for no run.'), true);
});

test('runsToBucket maps over run totals correctly', () => {
  assert.equal(runsToBucket(0), '0-5');
  assert.equal(runsToBucket(5), '0-5');
  assert.equal(runsToBucket(6), '6-10');
  assert.equal(runsToBucket(10), '6-10');
  assert.equal(runsToBucket(11), '11+');
  assert.equal(runsToBucket(24), '11+');
});

test('deterministicStatsAnswer returns grounded stats with zero hallucination', () => {
  const card: ScorecardSnapshot = {
    matchId: 'demo', epoch: 1, lastSeq: 42, status: 'live', title: 'IND vs AUS', teamA: 'IND', teamB: 'AUS',
    totalOvers: 20, currentInnings: 2, target: 190, runsNeeded: 34, ballsRemaining: 22, requiredRunRate: 9.27,
    winProbability: { teamA: 38, teamB: 62 },
    lastSix: [{ label: '4', runs: 4, isWicket: false, extraType: 'none', seq: 42 }],
    innings1: {
      innings: 1, battingTeam: 'IND', bowlingTeam: 'AUS', runs: 189, wickets: 5, legalBalls: 120, overs: '20.0',
      extras: { wides: 2, noballs: 0, total: 2 }, runRate: 9.45, batters: [], bowlers: [], fallOfWickets: [], overSummaries: [],
    },
    innings2: {
      innings: 2, battingTeam: 'AUS', bowlingTeam: 'IND', runs: 156, wickets: 4, legalBalls: 98, overs: '16.2',
      extras: { wides: 1, noballs: 1, total: 2 }, runRate: 9.55,
      batters: [{ name: 'G. Maxwell', runs: 64, balls: 39, fours: 6, sixes: 3, strikeRate: 164.1, isOut: false, dismissal: null, isOnStrike: true, isAtCrease: true }],
      bowlers: [
        { name: 'J. Bumrah', legalBalls: 24, overs: '4.0', maidens: 0, runs: 25, wickets: 2, economy: 6.25, isCurrent: true },
        { name: 'M. Siraj', legalBalls: 20, overs: '3.2', maidens: 0, runs: 34, wickets: 1, economy: 10.2, isCurrent: false },
      ],
      fallOfWickets: [],
      overSummaries: [{ innings: 2, over: 8, runs: 18, wickets: 0, legalBalls: 6 }],
    },
  };

  assert.ok(deterministicStatsAnswer('Who has the best economy?', card).includes('J. Bumrah'));
  assert.ok(deterministicStatsAnswer('What is the top scorer?', card).includes('G. Maxwell'));
  assert.ok(deterministicStatsAnswer('What is the biggest over?', card).includes('Over 8'));
  assert.ok(deterministicStatsAnswer('Current run rate?', card).includes('9.55'));
});
