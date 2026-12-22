import type {
  BallEvent,
  BatterStats,
  BowlerStats,
  FallOfWicket,
  InningsSummary,
  OverSummary,
  ScorecardSnapshot,
} from '../types/cricket.js';

export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function buildInnings(
  innings: 1 | 2,
  battingTeam: string,
  bowlingTeam: string,
  balls: BallEvent[],
): InningsSummary {
  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const overMap = new Map<number, OverSummary>();
  const overRunsThisOver = new Map<string, { runs: number; legalBalls: number }>();
  const fallOfWickets: FallOfWicket[] = [];

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let wides = 0;
  let noballs = 0;
  let lastBatter = '';
  let lastNonStriker = '';
  let lastBowler = '';

  const getBatter = (name: string): BatterStats => {
    let b = batterMap.get(name);
    if (!b) {
      b = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: null,
        isOnStrike: false,
        isAtCrease: true,
      };
      batterMap.set(name, b);
    }
    return b;
  };

  const getBowler = (name: string): BowlerStats => {
    let bw = bowlerMap.get(name);
    if (!bw) {
      bw = {
        name,
        legalBalls: 0,
        overs: '0.0',
        maidens: 0,
        runs: 0,
        wickets: 0,
        economy: 0,
        isCurrent: false,
      };
      bowlerMap.set(name, bw);
    }
    return bw;
  };

  for (const ball of balls) {
    runs += ball.totalRuns;
    if (ball.extraType === 'wide') wides += ball.extras;
    if (ball.extraType === 'noball') noballs += ball.extras;
    if (ball.isLegal) legalBalls += 1;

    const bat = getBatter(ball.batter);
    getBatter(ball.nonStriker);
    bat.runs += ball.runs;
    if (ball.extraType !== 'wide') bat.balls += 1;
    if (ball.runs === 4) bat.fours += 1;
    if (ball.runs === 6) bat.sixes += 1;
    bat.strikeRate = bat.balls > 0 ? round2((bat.runs / bat.balls) * 100) : 0;

    const bw = getBowler(ball.bowler);
    bw.runs += ball.totalRuns;
    if (ball.isLegal) bw.legalBalls += 1;
    if (ball.isWicket) bw.wickets += 1;
    bw.overs = formatOvers(bw.legalBalls);
    bw.economy = bw.legalBalls > 0 ? round2(bw.runs / (bw.legalBalls / 6)) : 0;

    let ov = overMap.get(ball.over);
    if (!ov) {
      ov = { innings, over: ball.over, runs: 0, wickets: 0, legalBalls: 0 };
      overMap.set(ball.over, ov);
    }
    ov.runs += ball.totalRuns;
    if (ball.isLegal) ov.legalBalls += 1;

    const ovKey = `${ball.over}:${ball.bowler}`;
    const ovTrack = overRunsThisOver.get(ovKey) ?? { runs: 0, legalBalls: 0 };
    ovTrack.runs += ball.totalRuns;
    if (ball.isLegal) ovTrack.legalBalls += 1;
    overRunsThisOver.set(ovKey, ovTrack);
    if (ovTrack.legalBalls === 6 && ovTrack.runs === 0) {
      bw.maidens += 1;
    }

    if (ball.isWicket) {
      wickets += 1;
      ov.wickets += 1;
      bat.isOut = true;
      bat.isAtCrease = false;
      bat.dismissal = ball.dismissal || `b ${ball.bowler}`;
      fallOfWickets.push({
        wicketNumber: wickets,
        score: runs,
        overLabel: ball.overLabel,
        batter: ball.batter,
        dismissal: bat.dismissal,
      });
    }

    lastBatter = ball.batter;
    lastNonStriker = ball.nonStriker;
    lastBowler = ball.bowler;
  }

  for (const b of batterMap.values()) {
    b.isOnStrike = b.isAtCrease && b.name === lastBatter;
    if (b.isAtCrease && b.name !== lastBatter && b.name !== lastNonStriker) {
      b.isAtCrease = false;
    }
  }
  for (const bw of bowlerMap.values()) {
    bw.isCurrent = bw.name === lastBowler;
  }

  const runRate = legalBalls > 0 ? round2(runs / (legalBalls / 6)) : 0;

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    extras: { wides, noballs, total: wides + noballs },
    runRate,
    batters: Array.from(batterMap.values()),
    bowlers: Array.from(bowlerMap.values()),
    fallOfWickets,
    overSummaries: Array.from(overMap.values()).sort((a, b) => a.over - b.over),
  };
}

function computeWinProbability(
  currentInnings: 1 | 2,
  inn1: InningsSummary,
  inn2: InningsSummary | null,
  totalOvers: number,
  target: number | null,
): { teamA: number; teamB: number } {
  const maxBalls = totalOvers * 6;
  if (currentInnings === 1 || !inn2 || target === null) {
    // Batting first (teamA) projected score vs par (9 RPO in T20)
    const parRate = 8.6;
    const wicketsLeft = 10 - inn1.wickets;
    const projected = inn1.legalBalls > 0
      ? inn1.runs + ((maxBalls - inn1.legalBalls) / 6) * (0.65 * inn1.runRate + 0.35 * parRate) * (0.55 + wicketsLeft * 0.045)
      : maxBalls / 6 * parRate;
    const teamA = Math.round(Math.max(18, Math.min(84, 50 + (projected - 170) * 0.6)));
    return { teamA, teamB: 100 - teamA };
  }

  // Second innings chase (teamB batting)
  const runsNeeded = target - inn2.runs;
  const ballsLeft = maxBalls - inn2.legalBalls;
  const wicketsLeft = 10 - inn2.wickets;

  if (runsNeeded <= 0) return { teamA: 0, teamB: 100 };
  if (wicketsLeft <= 0 || ballsLeft <= 0) return { teamA: 100, teamB: 0 };

  const rrr = runsNeeded / (ballsLeft / 6);
  const crr = inn2.runRate || 8;
  const wicketFactor = (wicketsLeft - 5) * 4.5;
  const rateFactor = (crr - rrr) * 7;
  const pressure = Math.max(-25, Math.min(25, (9.5 - rrr) * 5.2));
  const teamB = Math.round(Math.max(5, Math.min(95, 50 + pressure + wicketFactor + rateFactor * 0.35)));
  return { teamA: 100 - teamB, teamB };
}

export function computeScorecard(
  match: { id: string; title: string; teamA: string; teamB: string; totalOvers: number; status: 'live' | 'completed'; epoch: number },
  balls: BallEvent[],
): ScorecardSnapshot {
  const inn1Balls = balls.filter((b) => b.innings === 1);
  const inn2Balls = balls.filter((b) => b.innings === 2);

  const innings1 = buildInnings(1, match.teamA, match.teamB, inn1Balls);
  const innings2 = inn2Balls.length > 0 ? buildInnings(2, match.teamB, match.teamA, inn2Balls) : null;

  const currentInnings: 1 | 2 = innings2 ? 2 : 1;
  const maxBalls = match.totalOvers * 6;
  const target = innings2 ? innings1.runs + 1 : null;
  const runsNeeded = innings2 && target !== null ? Math.max(0, target - innings2.runs) : null;
  const ballsRemaining = innings2 ? Math.max(0, maxBalls - innings2.legalBalls) : null;
  const requiredRunRate =
    runsNeeded !== null && ballsRemaining !== null && ballsRemaining > 0
      ? round2(runsNeeded / (ballsRemaining / 6))
      : null;

  const lastSeq = balls.length > 0 ? balls[balls.length - 1].seq : 0;
  const lastSix = balls.slice(-6).map((b) => ({
    label: b.isWicket
      ? 'W'
      : b.extraType === 'wide'
        ? `${b.totalRuns}wd`
        : b.extraType === 'noball'
          ? `${b.totalRuns}nb`
          : String(b.runs),
    runs: b.totalRuns,
    isWicket: b.isWicket,
    extraType: b.extraType,
    seq: b.seq,
  }));

  return {
    matchId: match.id,
    epoch: match.epoch,
    lastSeq,
    status: match.status,
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    totalOvers: match.totalOvers,
    currentInnings,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    winProbability: computeWinProbability(currentInnings, innings1, innings2, match.totalOvers, target),
    lastSix,
    innings1,
    innings2,
  };
}
