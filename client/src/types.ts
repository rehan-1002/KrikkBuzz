export type UserRole = 'user' | 'admin';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export type ExtraType = 'none' | 'wide' | 'noball';

export interface BallEvent {
  type: 'ball';
  matchId: string;
  seq: number;
  epoch: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  overLabel: string;
  runs: number;
  extras: number;
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  dismissal: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  commentary: string;
  commentarySource: string;
  createdAt: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
  isOnStrike: boolean;
  isAtCrease: boolean;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
  isCurrent: boolean;
}

export interface InningsSummary {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  extras: { wides: number; noballs: number; total: number };
  runRate: number;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  fallOfWickets: Array<{ wicketNumber: number; score: number; overLabel: string; batter: string; dismissal: string }>;
  overSummaries: Array<{ innings: 1 | 2; over: number; runs: number; wickets: number; legalBalls: number }>;
}

export interface ScorecardData {
  matchId: string;
  epoch: number;
  lastSeq: number;
  status: 'live' | 'completed';
  title: string;
  teamA: string;
  teamB: string;
  totalOvers: number;
  currentInnings: 1 | 2;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  winProbability: { teamA: number; teamB: number };
  lastSix: Array<{ label: string; isWicket: boolean; runs: number; extraType: ExtraType; seq: number }>;
  innings1: InningsSummary;
  innings2: InningsSummary | null;
}

export interface PredictionItem {
  id: string;
  innings: number;
  over: number;
  bucket: '0-5' | '6-10' | '11+';
  status: 'pending' | 'won' | 'lost';
  pointsAwarded: number;
  createdAt: string;
}

export interface LeaderboardRow {
  rank: number;
  name: string;
  points: number;
  correct?: number;
  total?: number;
  accuracy?: number;
  giftCount?: number;
  messageCount?: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userName: string;
  text: string;
  engagementPoints: number;
  moderationSource?: string;
  createdAt: string;
}

export interface GiftEvent {
  type: 'gift';
  id: string;
  matchId: string;
  userName: string;
  giftId: string;
  giftLabel: string;
  emoji: string;
  starsSpent: number;
  message: string | null;
  createdAt: string;
}

export type TabKey = 'live' | 'scorecard' | 'predict' | 'chat' | 'ask';
