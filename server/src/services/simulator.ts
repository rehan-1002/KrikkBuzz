import { pool } from '../db/pool.js';
import { env } from '../config/env.js';
import type { BallEvent, ExtraType } from '../types/cricket.js';
import { formatOvers } from './scorecard.js';

const TEAM_A_BATTERS = [
  'V. Sharma', 'S. Gill', 'A. Verma', 'R. Iyer', 'K. Rahul',
  'H. Pandya', 'R. Jadeja', 'A. Patel', 'K. Yadav', 'J. Bumrah', 'M. Siraj',
];
const TEAM_A_BOWLERS = ['J. Bumrah', 'M. Siraj', 'H. Pandya', 'R. Jadeja', 'K. Yadav', 'A. Patel'];

const TEAM_B_BATTERS = [
  'T. Head', 'M. Marsh', 'S. Smith', 'M. Wade', 'G. Maxwell',
  'M. Stoinis', 'T. David', 'P. Cummins', 'M. Starc', 'A. Zampa', 'J. Hazlewood',
];
const TEAM_B_BOWLERS = ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell', 'M. Stoinis'];

interface SimState {
  matchId: string;
  totalOvers: number;
  epoch: number;
  lastSeq: number;
  innings: 1 | 2;
  legalBallsInInnings: number;
  runsInInnings: number;
  wicketsInInnings: number;
  target: number | null;
  strikerIdx: number;
  nonStrikerIdx: number;
  nextBatterIdx: number;
  bowlerIdx: number;
  paused: boolean;
  intervalMs: number;
  pendingForce: ForceAction | null;
}

export type ForceAction = 'dot' | 'one' | 'four' | 'six' | 'wicket' | 'wide' | 'noball';

function templateCommentary(
  bowler: string,
  batter: string,
  runs: number,
  extraType: ExtraType,
  isWicket: boolean,
  dismissal: string | null,
): string {
  if (isWicket) return `${bowler} to ${batter} — WICKET! ${dismissal || 'Clean bowled!'} Big breakthrough!`;
  if (extraType === 'wide') return `${bowler} to ${batter} — Wide ball, drifts down the leg side.`;
  if (extraType === 'noball') return `${bowler} to ${batter} — No-ball! Overstepped the crease, free hit pressure.`;
  if (runs === 6) return `${bowler} to ${batter} — SIX! Launched high and handsome over the boundary rope!`;
  if (runs === 4) return `${bowler} to ${batter} — FOUR! Timed cleanly through the gap, racing to the fence.`;
  if (runs === 3) return `${bowler} to ${batter} — Driven into the deep, sharp running for three.`;
  if (runs === 2) return `${bowler} to ${batter} — Worked away into space, easy couple taken.`;
  if (runs === 1) return `${bowler} to ${batter} — Tapped gently into the off side for a quick single.`;
  return `${bowler} to ${batter} — Dot ball. Good tight line, no room to free the arms.`;
}

function pickOutcome(force: ForceAction | null): {
  runs: number;
  extras: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
} {
  if (force === 'dot') return { runs: 0, extras: 0, extraType: 'none', isLegal: true, isWicket: false };
  if (force === 'one') return { runs: 1, extras: 0, extraType: 'none', isLegal: true, isWicket: false };
  if (force === 'four') return { runs: 4, extras: 0, extraType: 'none', isLegal: true, isWicket: false };
  if (force === 'six') return { runs: 6, extras: 0, extraType: 'none', isLegal: true, isWicket: false };
  if (force === 'wicket') return { runs: 0, extras: 0, extraType: 'none', isLegal: true, isWicket: true };
  if (force === 'wide') return { runs: 0, extras: 1, extraType: 'wide', isLegal: false, isWicket: false };
  if (force === 'noball') return { runs: 0, extras: 1, extraType: 'noball', isLegal: false, isWicket: false };

  const r = Math.random();
  if (r < 0.28) return { runs: 0, extras: 0, extraType: 'none', isLegal: true, isWicket: false };
  if (r < 0.56) return { runs: 1, extras: 0, extraType: 'none', isLegal: true, isWicket: false };
  if (r < 0.69) return { runs: 2, extras: 0, extraType: 'none', isLegal: true, isWicket: false };
  if (r < 0.72) return { runs: 3, extras: 0, extraType: 'none', isLegal: true, isWicket: false };
  if (r < 0.84) return { runs: 4, extras: 0, extraType: 'none', isLegal: true, isWicket: false };
  if (r < 0.90) return { runs: 6, extras: 0, extraType: 'none', isLegal: true, isWicket: false };
  if (r < 0.95) return { runs: 0, extras: 0, extraType: 'none', isLegal: true, isWicket: true };
  if (r < 0.98) return { runs: 0, extras: 1, extraType: 'wide', isLegal: false, isWicket: false };
  return { runs: 0, extras: 1, extraType: 'noball', isLegal: false, isWicket: false };
}

function rowToBallEvent(row: Record<string, unknown>): BallEvent {
  return {
    type: 'ball',
    matchId: String(row.match_id),
    seq: Number(row.seq),
    epoch: Number(row.epoch),
    innings: Number(row.innings) as 1 | 2,
    over: Number(row.over_num),
    ballInOver: Number(row.ball_in_over),
    overLabel: String(row.over_label),
    runs: Number(row.runs),
    extras: Number(row.extras),
    totalRuns: Number(row.total_runs),
    extraType: String(row.extra_type) as ExtraType,
    isLegal: Boolean(row.is_legal),
    isWicket: Boolean(row.is_wicket),
    dismissal: row.dismissal ? String(row.dismissal) : null,
    batter: String(row.batter),
    nonStriker: String(row.non_striker),
    bowler: String(row.bowler),
    commentary: String(row.commentary),
    commentarySource: String(row.commentary_source),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

export { rowToBallEvent };

export class DemoSimulator {
  private state: SimState;
  private timer: NodeJS.Timeout | null = null;
  private onBall: (ball: BallEvent) => void;
  private onReset?: (epoch: number) => void;
  private emitChain: Promise<unknown> = Promise.resolve();

  constructor(
    matchId: string,
    onBall: (ball: BallEvent) => void,
    onReset?: (epoch: number) => void,
  ) {
    this.onBall = onBall;
    this.onReset = onReset;
    this.state = {
      matchId,
      totalOvers: 20,
      epoch: 1,
      lastSeq: 0,
      innings: 1,
      legalBallsInInnings: 0,
      runsInInnings: 0,
      wicketsInInnings: 0,
      target: null,
      strikerIdx: 0,
      nonStrikerIdx: 1,
      nextBatterIdx: 2,
      bowlerIdx: 0,
      paused: false,
      intervalMs: env.DEMO_BALL_INTERVAL_MS,
      pendingForce: null,
    };
  }

  async hydrateAndStart(): Promise<void> {
    const matchRes = await pool.query(
      `SELECT m.total_overs, m.current_epoch,
              GREATEST(m.last_seq, COALESCE((SELECT MAX(seq) FROM balls WHERE match_id = $1), 0)) AS effective_seq
       FROM matches m WHERE m.id = $1`,
      [this.state.matchId],
    );
    if (matchRes.rowCount && matchRes.rowCount > 0) {
      const m = matchRes.rows[0];
      this.state.totalOvers = Number(m.total_overs);
      this.state.epoch = Number(m.current_epoch);
      this.state.lastSeq = Number(m.effective_seq);
    }

    // Reconstruct current innings counters from persisted balls in current epoch
    const ballsRes = await pool.query(
      `SELECT innings, is_legal, is_wicket, total_runs
       FROM balls WHERE match_id = $1 AND epoch = $2 ORDER BY seq ASC`,
      [this.state.matchId, this.state.epoch],
    );

    let inn1Runs = 0;
    let inn1Legal = 0;
    let inn1Wkts = 0;
    let inn2Runs = 0;
    let inn2Legal = 0;
    let inn2Wkts = 0;

    for (const r of ballsRes.rows) {
      if (Number(r.innings) === 1) {
        inn1Runs += Number(r.total_runs);
        if (r.is_legal) inn1Legal += 1;
        if (r.is_wicket) inn1Wkts += 1;
      } else {
        inn2Runs += Number(r.total_runs);
        if (r.is_legal) inn2Legal += 1;
        if (r.is_wicket) inn2Wkts += 1;
      }
    }

    if (inn2Legal > 0 || ballsRes.rows.some((r) => Number(r.innings) === 2)) {
      this.state.innings = 2;
      this.state.target = inn1Runs + 1;
      this.state.runsInInnings = inn2Runs;
      this.state.legalBallsInInnings = inn2Legal;
      this.state.wicketsInInnings = inn2Wkts;
    } else {
      this.state.innings = 1;
      this.state.target = null;
      this.state.runsInInnings = inn1Runs;
      this.state.legalBallsInInnings = inn1Legal;
      this.state.wicketsInInnings = inn1Wkts;
    }
    this.state.nextBatterIdx = Math.min(10, 2 + this.state.wicketsInInnings);
    this.state.strikerIdx = Math.min(10, this.state.wicketsInInnings);
    this.state.nonStrikerIdx = Math.min(10, this.state.strikerIdx === 0 ? 1 : 0);
    this.state.bowlerIdx = Math.floor(this.state.legalBallsInInnings / 6) % 6;

    this.scheduleNext();
  }

  private scheduleNext(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      try {
        if (!this.state.paused) {
          await this.emitBall();
        }
      } catch (err) {
        console.error('[simulator] Tick error:', err instanceof Error ? err.message : err);
      } finally {
        this.scheduleNext();
      }
    }, this.state.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  getStatus() {
    return {
      matchId: this.state.matchId,
      epoch: this.state.epoch,
      lastSeq: this.state.lastSeq,
      innings: this.state.innings,
      overs: formatOvers(this.state.legalBallsInInnings),
      runs: this.state.runsInInnings,
      wickets: this.state.wicketsInInnings,
      target: this.state.target,
      paused: this.state.paused,
      intervalMs: this.state.intervalMs,
    };
  }

  setPaused(paused: boolean): void {
    this.state.paused = paused;
  }

  setIntervalMs(ms: number): void {
    this.state.intervalMs = Math.max(500, Math.min(10_000, ms));
    this.scheduleNext();
  }

  queueForceAction(action: ForceAction): void {
    this.state.pendingForce = action;
  }

  async resetMatchLoop(): Promise<number> {
    // IMPORTANT: Keep `seq` strictly monotonic forever — only bump `epoch`!
    this.state.epoch += 1;
    this.state.innings = 1;
    this.state.legalBallsInInnings = 0;
    this.state.runsInInnings = 0;
    this.state.wicketsInInnings = 0;
    this.state.target = null;
    this.state.strikerIdx = 0;
    this.state.nonStrikerIdx = 1;
    this.state.nextBatterIdx = 2;
    this.state.bowlerIdx = 0;
    this.state.pendingForce = null;

    await pool.query(
      `UPDATE matches SET current_epoch = $2, status = 'live', updated_at = NOW() WHERE id = $1`,
      [this.state.matchId, this.state.epoch],
    );
    this.onReset?.(this.state.epoch);
    return this.state.epoch;
  }

  emitBall(overrideForce?: ForceAction): Promise<BallEvent> {
    // Serialize concurrent ticks & admin /simulate calls cleanly so rapid clicks
    // or timer overlaps NEVER throw "Simulator busy" 500 errors or collide on seq!
    const run = this.emitChain.then(() => this.emitBallSerial(overrideForce));
    this.emitChain = run.catch(() => undefined);
    return run;
  }

  private async emitBallSerial(overrideForce?: ForceAction): Promise<BallEvent> {
    try {
      const maxBalls = this.state.totalOvers * 6;

      // Handle innings transition or full match loop restart
      if (
        this.state.innings === 1 &&
        (this.state.legalBallsInInnings >= maxBalls || this.state.wicketsInInnings >= 10)
      ) {
        this.state.innings = 2;
        this.state.target = this.state.runsInInnings + 1;
        this.state.legalBallsInInnings = 0;
        this.state.runsInInnings = 0;
        this.state.wicketsInInnings = 0;
        this.state.strikerIdx = 0;
        this.state.nonStrikerIdx = 1;
        this.state.nextBatterIdx = 2;
        this.state.bowlerIdx = 0;
      } else if (
        this.state.innings === 2 &&
        (this.state.legalBallsInInnings >= maxBalls ||
          this.state.wicketsInInnings >= 10 ||
          (this.state.target !== null && this.state.runsInInnings >= this.state.target))
      ) {
        await this.resetMatchLoop();
      }

      const batters = this.state.innings === 1 ? TEAM_A_BATTERS : TEAM_B_BATTERS;
      const bowlers = this.state.innings === 1 ? TEAM_B_BOWLERS : TEAM_A_BOWLERS;

      const batter = batters[this.state.strikerIdx] ?? batters[0];
      const nonStriker = batters[this.state.nonStrikerIdx] ?? batters[1];
      const bowler = bowlers[this.state.bowlerIdx] ?? bowlers[0];

      const force = overrideForce ?? this.state.pendingForce;
      this.state.pendingForce = null;
      const outcome = pickOutcome(force);

      const nextLegalBalls = this.state.legalBallsInInnings + (outcome.isLegal ? 1 : 0);
      const overNum = Math.floor(this.state.legalBallsInInnings / 6) + 1;
      const ballInOver = outcome.isLegal ? ((this.state.legalBallsInInnings % 6) + 1) : (this.state.legalBallsInInnings % 6);
      const overLabel = outcome.isLegal ? formatOvers(nextLegalBalls) : formatOvers(this.state.legalBallsInInnings);
      const totalRuns = outcome.runs + outcome.extras;

      const dismissals = [
        `b ${bowler}`,
        `lbw b ${bowler}`,
        `c deep midwicket b ${bowler}`,
        `c behind b ${bowler}`,
      ];
      const dismissal = outcome.isWicket
        ? dismissals[Math.floor(Math.random() * dismissals.length)]
        : null;

      const commentary = templateCommentary(bowler, batter, outcome.runs, outcome.extraType, outcome.isWicket, dismissal);
      let seq = this.state.lastSeq + 1;

      const client = await pool.connect();
      let inserted: BallEvent;
      try {
        await client.query('BEGIN');
        // Always guard against rolling-deploy dual instances or stale matches.last_seq
        const maxRes = await client.query<{ max_seq: string }>(
          'SELECT COALESCE(MAX(seq), 0)::text AS max_seq FROM balls WHERE match_id = $1',
          [this.state.matchId],
        );
        const dbMax = Number(maxRes.rows[0]?.max_seq ?? 0);
        if (dbMax >= seq) seq = dbMax + 1;

        const insertRes = await client.query(
          `INSERT INTO balls (
            match_id, seq, epoch, innings, over_num, ball_in_over, over_label,
            runs, extras, total_runs, extra_type, is_legal, is_wicket, dismissal,
            batter, non_striker, bowler, commentary, commentary_source
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'template'
          ) RETURNING *`,
          [
            this.state.matchId, seq, this.state.epoch, this.state.innings, overNum, ballInOver, overLabel,
            outcome.runs, outcome.extras, totalRuns, outcome.extraType, outcome.isLegal, outcome.isWicket, dismissal,
            batter, nonStriker, bowler, commentary,
          ],
        );
        await client.query(
          `UPDATE matches SET last_seq = $2, current_epoch = $3, status = 'live', updated_at = NOW() WHERE id = $1`,
          [this.state.matchId, seq, this.state.epoch],
        );
        await client.query('COMMIT');
        inserted = rowToBallEvent(insertRes.rows[0]);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      // Advance in-memory cricket state
      this.state.lastSeq = seq;
      this.state.runsInInnings += totalRuns;
      this.state.legalBallsInInnings = nextLegalBalls;

      if (outcome.isWicket) {
        this.state.wicketsInInnings += 1;
        if (this.state.nextBatterIdx < batters.length) {
          this.state.strikerIdx = this.state.nextBatterIdx;
          this.state.nextBatterIdx += 1;
        }
      } else if (outcome.runs % 2 === 1) {
        const tmp = this.state.strikerIdx;
        this.state.strikerIdx = this.state.nonStrikerIdx;
        this.state.nonStrikerIdx = tmp;
      }

      // End-of-over strike swap + bowler rotation
      if (outcome.isLegal && nextLegalBalls % 6 === 0) {
        const tmp = this.state.strikerIdx;
        this.state.strikerIdx = this.state.nonStrikerIdx;
        this.state.nonStrikerIdx = tmp;
        this.state.bowlerIdx = (this.state.bowlerIdx + 1) % bowlers.length;
      }

      this.onBall(inserted);
      return inserted;
    } catch (err) {
      throw err;
    }
  }
}
