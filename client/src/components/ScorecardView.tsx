import { useState } from 'react';
import { HardDriveDownload } from 'lucide-react';
import type { ScorecardData } from '../types';
import { TEAM_FULL_NAMES } from './MatchFlags';

interface Props {
  scorecard: ScorecardData | null;
  isOffline: boolean;
}

export function ScorecardView({ scorecard, isOffline }: Props) {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(scorecard?.currentInnings ?? 1);

  if (!scorecard) {
    return (
      <div className="rounded-2xl border border-surface-border bg-white p-6 text-center text-sm text-ink-muted">
        Waiting for match scorecard data...
      </div>
    );
  }

  const innings = selectedInnings === 2 && scorecard.innings2 ? scorecard.innings2 : scorecard.innings1;
  const maxOverRuns = Math.max(12, ...innings.overSummaries.map((o) => o.runs));

  return (
    <div className="space-y-3">
      {/* Innings Switcher + PWA Cache Status */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex rounded-xl bg-brand-ice/30 p-1">
          <button
            onClick={() => setSelectedInnings(1)}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              selectedInnings === 1 ? 'bg-white text-brand-indigo shadow-sm' : 'text-ink-muted'
            }`}
          >
            {TEAM_FULL_NAMES[scorecard.innings1.battingTeam] ?? scorecard.innings1.battingTeam} ({scorecard.innings1.runs}/{scorecard.innings1.wickets})
          </button>
          {scorecard.innings2 && (
            <button
              onClick={() => setSelectedInnings(2)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                selectedInnings === 2 ? 'bg-white text-brand-indigo shadow-sm' : 'text-ink-muted'
              }`}
            >
              {TEAM_FULL_NAMES[scorecard.innings2.battingTeam] ?? scorecard.innings2.battingTeam} ({scorecard.innings2.runs}/{scorecard.innings2.wickets})
            </button>
          )}
        </div>

        <span
          className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[10px] font-bold ${
            isOffline ? 'bg-amber-100 text-amber-700' : 'bg-brand-ice/40 text-brand-indigo'
          }`}
        >
          <HardDriveDownload className="h-3 w-3" />
          {isOffline ? `OFFLINE · #${scorecard.lastSeq}` : `CACHED · #${scorecard.lastSeq}`}
        </span>
      </div>

      {/* Batting Table */}
      <div className="overflow-hidden rounded-2xl border border-surface-border bg-white shadow-sm">
        <div className="border-b border-surface-border bg-surface-card px-4 py-2.5 font-mono text-[11px] font-bold text-brand-indigo">
          BATTING — {(TEAM_FULL_NAMES[innings.battingTeam] ?? innings.battingTeam).toUpperCase()}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-surface-border/70 text-[10px] font-bold uppercase text-ink-muted">
                <th className="px-4 py-2">Batter</th>
                <th className="px-2 py-2 text-right font-mono">R</th>
                <th className="px-2 py-2 text-right font-mono">B</th>
                <th className="px-2 py-2 text-right font-mono">4s</th>
                <th className="px-2 py-2 text-right font-mono">6s</th>
                <th className="px-4 py-2 text-right font-mono">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border/50">
              {innings.batters.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-4 text-center text-ink-muted">
                    No batters yet.
                  </td>
                </tr>
              ) : (
                innings.batters.map((b) => (
                  <tr
                    key={b.name}
                    className={b.isAtCrease ? 'bg-brand-ice/20 font-semibold text-brand-indigo' : 'text-ink-primary'}
                  >
                    <td className="px-4 py-2">
                      <div>
                        <span>{b.name}{b.isOnStrike ? '*' : ''}</span>
                        <span className="ml-2 text-[10px] font-normal text-ink-muted">
                          {b.isOut ? b.dismissal : b.isAtCrease ? 'batting' : 'not out'}
                        </span>
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-bold tabular-nums">{b.runs}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-muted">{b.balls}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-muted">{b.fours}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-muted">{b.sixes}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{b.strikeRate.toFixed(1)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t border-surface-border/70 bg-surface-card px-4 py-2 font-mono text-[11px] font-medium text-ink-muted">
          Extras: {innings.extras.total} (w {innings.extras.wides}, nb {innings.extras.noballs}) · Total:{' '}
          <span className="font-bold text-brand-indigo">
            {innings.runs}/{innings.wickets} ({innings.overs} ov, RR {innings.runRate})
          </span>
        </div>
      </div>

      {/* Bowling Table */}
      <div className="overflow-hidden rounded-2xl border border-surface-border bg-white shadow-sm">
        <div className="border-b border-surface-border bg-surface-card px-4 py-2.5 font-mono text-[11px] font-bold text-brand-indigo">
          BOWLING — {(TEAM_FULL_NAMES[innings.bowlingTeam] ?? innings.bowlingTeam).toUpperCase()}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-surface-border/70 text-[10px] font-bold uppercase text-ink-muted">
                <th className="px-4 py-2">Bowler</th>
                <th className="px-2 py-2 text-right font-mono">O</th>
                <th className="px-2 py-2 text-right font-mono">M</th>
                <th className="px-2 py-2 text-right font-mono">R</th>
                <th className="px-2 py-2 text-right font-mono">W</th>
                <th className="px-4 py-2 text-right font-mono">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border/50">
              {innings.bowlers.map((bw) => (
                <tr key={bw.name} className={bw.isCurrent ? 'bg-brand-ice/20 font-semibold text-brand-indigo' : ''}>
                  <td className="px-4 py-2">{bw.name}{bw.isCurrent ? '*' : ''}</td>
                  <td className="px-2 py-2 text-right font-mono tabular-nums">{bw.overs}</td>
                  <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-muted">{bw.maidens}</td>
                  <td className="px-2 py-2 text-right font-mono tabular-nums">{bw.runs}</td>
                  <td className="px-2 py-2 text-right font-mono font-bold tabular-nums text-brand-cobalt">{bw.wickets}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{bw.economy.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Manhattan Runs-Per-Over Chart */}
      <div className="rounded-2xl border border-surface-border bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h3 className="font-mono text-[11px] font-bold text-brand-indigo">RUNS PER OVER (MANHATTAN)</h3>
          <span className="text-[10px] font-medium text-ink-muted">Red dot = Wicket</span>
        </div>
        {innings.overSummaries.length === 0 ? (
          <p className="py-6 text-center text-xs text-ink-muted">No overs completed yet.</p>
        ) : (
          <div className="mt-4 flex h-28 items-end gap-1.5 overflow-x-auto pb-1">
            {innings.overSummaries.map((ov, idx) => {
              const barHeightPx = Math.max(8, Math.round((ov.runs / maxOverRuns) * 80));
              const isLatest = idx === innings.overSummaries.length - 1;
              return (
                <div key={ov.over} className="flex min-w-[18px] flex-1 flex-col items-center justify-end gap-1" title={`Over ${ov.over}: ${ov.runs} runs, ${ov.wickets} wkt`}>
                  <div className="flex flex-col items-center gap-0.5">
                    {Array.from({ length: Math.min(3, ov.wickets) }).map((_, i) => (
                      <span key={i} className="h-1.5 w-1.5 rounded-full bg-rose-600" />
                    ))}
                  </div>
                  <div
                    className={`w-full max-w-[20px] rounded-t-md transition-all ${
                      isLatest ? 'bg-brand-cyan' : ov.runs >= 13 ? 'bg-brand-indigo' : 'bg-brand-cobalt'
                    }`}
                    style={{ height: `${barHeightPx}px` }}
                  />
                  <span className="font-mono text-[9px] text-ink-muted">{ov.over}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Fall of Wickets */}
      {innings.fallOfWickets.length > 0 && (
        <div className="rounded-2xl border border-surface-border bg-white p-4 shadow-sm">
          <h3 className="font-mono text-[11px] font-bold text-brand-indigo">FALL OF WICKETS</h3>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {innings.fallOfWickets.map((f) => (
              <span
                key={f.wicketNumber}
                className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 font-mono text-[10px] font-bold text-rose-700"
              >
                {f.score}-{f.wicketNumber} ({f.batter}, {f.overLabel})
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
