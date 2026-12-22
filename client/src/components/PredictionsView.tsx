import { useEffect, useState } from 'react';
import { Trophy, Lock, CheckCircle2, XCircle, Clock } from 'lucide-react';
import type { AuthUser, LeaderboardRow, PredictionItem, ScorecardData } from '../types';

interface Props {
  apiBase: string;
  token: string | null;
  user: AuthUser | null;
  scorecard: ScorecardData | null;
  liveLeaderboard: LeaderboardRow[] | null;
  onRequireAuth: () => void;
  onToast: (msg: string) => void;
}

export function PredictionsView({
  apiBase,
  token,
  user,
  scorecard,
  liveLeaderboard,
  onRequireAuth,
  onToast,
}: Props) {
  const [tab, setTab] = useState<'predictions' | 'gifts' | 'active'>('predictions');
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [myPicks, setMyPicks] = useState<PredictionItem[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const activeInnings = scorecard?.currentInnings === 2 && scorecard.innings2 ? scorecard.innings2 : scorecard?.innings1;
  const currentInningsNum = scorecard?.currentInnings ?? 1;
  const nextOpenOver = Math.min(
    scorecard?.totalOvers ?? 20,
    Math.floor((activeInnings?.legalBalls ?? 0) / 6) + 2,
  );
  const currentOverStarted = activeInnings ? Math.floor(activeInnings.legalBalls / 6) + 1 : 1;

  const fetchBoard = async (targetTab: 'predictions' | 'gifts' | 'active') => {
    try {
      const res = await fetch(`${apiBase}/api/matches/demo/leaderboard?tab=${targetTab}`);
      if (!res.ok) return;
      const data = await res.json();
      setLeaderboard(data.leaderboard ?? []);
    } catch {
      // ignore offline
    }
  };

  const fetchMine = async () => {
    if (!token) {
      setMyPicks([]);
      return;
    }
    try {
      const res = await fetch(`${apiBase}/api/matches/demo/predictions/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      setMyPicks(data.predictions ?? []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void fetchBoard(tab);
  }, [tab]);

  useEffect(() => {
    if (tab === 'predictions' && liveLeaderboard) {
      setLeaderboard(liveLeaderboard);
      void fetchMine();
    }
  }, [liveLeaderboard]);

  useEffect(() => {
    void fetchMine();
  }, [token, nextOpenOver]);

  const submitPick = async (bucket: '0-5' | '6-10' | '11+') => {
    if (!token) {
      onRequireAuth();
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`${apiBase}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ innings: currentInningsNum, over: nextOpenOver, bucket }),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast(data.error || `Prediction failed (${res.status})`);
        return;
      }
      onToast(`Locked "${bucket}" runs for Innings ${currentInningsNum}, Over ${nextOpenOver}!`);
      void fetchMine();
    } catch {
      onToast('Network error submitting prediction');
    } finally {
      setSubmitting(false);
    }
  };

  const alreadyPicked = myPicks.find(
    (p) => p.innings === currentInningsNum && p.over === nextOpenOver,
  );
  const myRank = user ? leaderboard.find((r) => r.name === user.name) : undefined;

  return (
    <div className="space-y-3">
      {/* Over Prediction Card */}
      <div className="rounded-2xl border border-brand-cobalt/35 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs font-bold text-brand-indigo">
            OVER {nextOpenOver} PREDICTION (INN {currentInningsNum})
          </span>
          <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700">
            OPEN · +10 pts
          </span>
        </div>
        <p className="mt-1 text-xs text-ink-muted">
          Over {currentOverStarted} is live & locked. Pick total runs (incl. extras) in Over {nextOpenOver}:
        </p>

        <div className="mt-3 grid grid-cols-3 gap-2">
          {([
            ['0-5', 'Quiet over'],
            ['6-10', 'Steady over'],
            ['11+', 'Big over'],
          ] as const).map(([bucket, sub]) => {
            const isMine = alreadyPicked?.bucket === bucket;
            return (
              <button
                key={bucket}
                disabled={submitting || Boolean(alreadyPicked)}
                onClick={() => void submitPick(bucket)}
                className={`rounded-xl border py-3 text-center transition active:scale-95 disabled:cursor-not-allowed ${
                  isMine
                    ? 'border-brand-indigo bg-brand-cobalt text-white shadow-sm'
                    : 'border-surface-border bg-surface-canvas text-brand-indigo hover:border-brand-cobalt'
                }`}
              >
                <div className="font-mono text-base font-bold">{bucket}</div>
                <div className={`text-[10px] ${isMine ? 'text-brand-ice' : 'text-ink-muted'}`}>
                  {isMine ? 'Your pick ✓' : sub}
                </div>
              </button>
            );
          })}
        </div>

        {alreadyPicked && (
          <p className="mt-2.5 flex items-center gap-1.5 text-[11px] font-semibold text-brand-cobalt">
            <Lock className="h-3 w-3" /> One pick per over enforced by database UNIQUE constraint.
          </p>
        )}
      </div>

      {/* My Recent Picks */}
      {myPicks.length > 0 && (
        <div className="rounded-2xl border border-surface-border bg-white p-3.5 shadow-sm">
          <div className="font-mono text-[10px] font-bold text-ink-muted">YOUR RECENT PICKS</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {myPicks.slice(0, 6).map((p) => (
              <span
                key={p.id}
                className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[10px] font-bold ${
                  p.status === 'won'
                    ? 'bg-emerald-50 text-emerald-700'
                    : p.status === 'lost'
                      ? 'bg-rose-50 text-rose-700'
                      : 'bg-brand-ice/35 text-brand-indigo'
                }`}
              >
                {p.status === 'won' ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : p.status === 'lost' ? (
                  <XCircle className="h-3 w-3" />
                ) : (
                  <Clock className="h-3 w-3" />
                )}
                I{p.innings}·Ov{p.over}: {p.bucket} {p.status === 'won' ? `(+${p.pointsAwarded})` : ''}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* 3-Tab Leaderboard Separation (No Pay-to-Win!) */}
      <div className="flex rounded-xl bg-brand-ice/30 p-1">
        {([
          ['predictions', 'Predictions'],
          ['gifts', 'Top Fans ★'],
          ['active', 'Most Active'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`flex-1 rounded-lg py-2 text-xs font-bold transition ${
              tab === key ? 'bg-white text-brand-indigo shadow-sm' : 'text-ink-muted'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Leaderboard List */}
      <div className="rounded-2xl border border-surface-border bg-white p-3.5 shadow-sm">
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-mono text-[10px] font-bold text-ink-muted">
            <Trophy className="h-3.5 w-3.5 text-amber-500" />
            {tab === 'predictions'
              ? 'SKILL-BASED PREDICTION RANKING'
              : tab === 'gifts'
                ? 'TOP FANS BY STARS GIFTED'
                : 'MOST ACTIVE QUALITY CHAT'}
          </span>
        </div>

        {leaderboard.length === 0 ? (
          <p className="py-6 text-center text-xs text-ink-muted">
            {tab === 'predictions'
              ? 'No completed predictions yet — lock a pick above!'
              : tab === 'gifts'
                ? 'No gifts sent yet — Stars Wallet arrives in Day 4!'
                : 'Send quality chat messages to climb this board!'}
          </p>
        ) : (
          <div className="space-y-1.5">
            {leaderboard.slice(0, 15).map((row) => (
              <div
                key={`${tab}-${row.rank}-${row.name}`}
                className={`flex items-center gap-3 rounded-xl px-3 py-2 ${
                  row.rank === 1
                    ? 'bg-amber-50 ring-1 ring-amber-200'
                    : row.rank <= 3
                      ? 'bg-surface-canvas'
                      : 'bg-white'
                }`}
              >
                <span
                  className={`w-6 font-mono text-xs font-bold ${
                    row.rank === 1 ? 'text-amber-600' : row.rank === 2 ? 'text-brand-cobalt' : 'text-ink-muted'
                  }`}
                >
                  #{row.rank}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-bold text-ink-primary">{row.name}</div>
                  <div className="text-[10px] text-ink-muted">
                    {tab === 'predictions'
                      ? `${row.correct ?? 0}/${row.total ?? 0} correct (${row.accuracy ?? 0}%)`
                      : tab === 'gifts'
                        ? `${row.giftCount ?? 0} gifts sent`
                        : `${row.messageCount ?? 0} approved msgs`}
                  </div>
                </div>
                <span className="font-mono text-xs font-bold text-brand-indigo">
                  {row.points} {tab === 'gifts' ? '★' : 'pts'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Personal Rank Bar */}
      <div className="flex items-center justify-between rounded-2xl bg-brand-indigo px-4 py-3 text-white">
        <span className="font-mono text-xs font-bold text-brand-ice">
          {user ? (myRank ? `YOUR RANK: #${myRank.rank}` : 'PLAY TO GET RANKED') : 'SIGN IN TO COMPETE'}
        </span>
        <span className="font-mono text-xs font-bold">
          {myRank ? `${myRank.points} ${tab === 'gifts' ? '★' : 'pts'}` : '0 pts'}
        </span>
      </div>
    </div>
  );
}
