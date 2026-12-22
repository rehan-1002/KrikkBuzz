import test from 'node:test';
import assert from 'node:assert/strict';
import { computeScorecard, formatOvers } from './scorecard.js';
import { singleflight } from './singleflight.js';
import type { BallEvent } from '../types/cricket.js';

function makeBall(overrides: Partial<BallEvent> & { seq: number }): BallEvent {
  const runs = overrides.runs ?? 0;
  const extras = overrides.extras ?? 0;
  return {
    type: 'ball',
    matchId: 'demo',
    epoch: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    overLabel: '0.1',
    runs,
    extras,
    totalRuns: runs + extras,
    extraType: 'none',
    isLegal: true,
    isWicket: false,
    dismissal: null,
    batter: 'V. Sharma',
    nonStriker: 'S. Gill',
    bowler: 'M. Starc',
    commentary: 'Test ball',
    commentarySource: 'template',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

test('formatOvers converts legal balls to cricket notation', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(98), '16.2');
});

test('computeScorecard computes runs, extras, wickets, FOW, and economy accurately', () => {
  const balls: BallEvent[] = [
    makeBall({ seq: 1, overLabel: '0.1', ballInOver: 1, runs: 4 }),
    makeBall({ seq: 2, overLabel: '0.1', ballInOver: 1, runs: 0, extras: 1, extraType: 'wide', isLegal: false }),
    makeBall({ seq: 3, overLabel: '0.2', ballInOver: 2, runs: 6 }),
    makeBall({ seq: 4, overLabel: '0.3', ballInOver: 3, runs: 0, isWicket: true, dismissal: 'b M. Starc' }),
    makeBall({ seq: 5, overLabel: '0.4', ballInOver: 4, runs: 1, batter: 'A. Verma', nonStriker: 'S. Gill' }),
    makeBall({ seq: 6, overLabel: '0.5', ballInOver: 5, runs: 0, batter: 'S. Gill', nonStriker: 'A. Verma' }),
    makeBall({ seq: 7, overLabel: '0.6', ballInOver: 6, runs: 2, batter: 'S. Gill', nonStriker: 'A. Verma' }),
  ];

  const card = computeScorecard(
    { id: 'demo', title: 'IND vs AUS', teamA: 'IND', teamB: 'AUS', totalOvers: 20, status: 'live', epoch: 1 },
    balls,
  );

  assert.equal(card.innings1.runs, 14);
  assert.equal(card.innings1.wickets, 1);
  assert.equal(card.innings1.overs, '1.0');
  assert.equal(card.innings1.extras.wides, 1);
  assert.equal(card.innings1.extras.total, 1);
  assert.equal(card.innings1.fallOfWickets.length, 1);
  assert.equal(card.innings1.fallOfWickets[0].score, 11);
  assert.equal(card.innings1.bowlers[0].economy, 14);
  assert.equal(card.lastSix.length, 6);
  assert.equal(card.lastSeq, 7);
});

test('singleflight coalesces concurrent identical requests into 1 execution', async () => {
  let runs = 0;
  const beforeHits = singleflight.coalescedHits;

  const task = () =>
    singleflight.run('unit:test:coalesce', async () => {
      runs += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { ok: true, value: 42 };
    });

  const results = await Promise.all([task(), task(), task(), task(), task()]);
  assert.equal(runs, 1);
  assert.equal(singleflight.coalescedHits - beforeHits, 4);
  assert.ok(results.every((r) => r.value === 42));
});
