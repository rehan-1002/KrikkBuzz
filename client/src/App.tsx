import { useEffect, useRef, useState } from 'react';
import {
  Radio,
  WifiOff,
  RefreshCw,
  ClipboardList,
  Trophy,
  MessageSquare,
  Sparkles,
  LogIn,
  LogOut,
  Zap,
  Bell,
} from 'lucide-react';
import type {
  AuthUser,
  BallEvent,
  ChatMessage,
  GiftEvent,
  LeaderboardRow,
  ScorecardData,
  TabKey,
} from './types';
import { MiniFlag, TEAM_FULL_NAMES, TeamFlagBackdrop } from './components/MatchFlags';
import { ScorecardView } from './components/ScorecardView';
import { PredictionsView } from './components/PredictionsView';
import { ChatView } from './components/ChatView';
import { AskAiView } from './components/AskAiView';
import { AuthModal } from './components/AuthModal';
import { AdminDrawer } from './components/AdminDrawer';
import { InstallHud } from './components/InstallHud';

function loadStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem('kb_user');
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [status, setStatus] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [activeTab, setActiveTab] = useState<TabKey>('live');
  const [deskSideTab, setDeskSideTab] = useState<'chat' | 'ask' | 'predict'>('chat');
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [scorecard, setScorecard] = useState<ScorecardData | null>(() => {
    try {
      const c = localStorage.getItem('kb_scorecard');
      return c ? (JSON.parse(c) as ScorecardData) : null;
    } catch {
      return null;
    }
  });
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [pinnedGift, setPinnedGift] = useState<GiftEvent | null>(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [liveLeaderboard, setLiveLeaderboard] = useState<LeaderboardRow[] | null>(null);
  const [pausedDemo, setPausedDemo] = useState(false);
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('kb_token'));
  const [user, setUser] = useState<AuthUser | null>(loadStoredUser);
  const [authOpen, setAuthOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [replayedCount, setReplayedCount] = useState(0);

  const seenSeqs = useRef(new Set<number>());
  const lastSeqRef = useRef<number>(Number(localStorage.getItem('kb_last_seq') || 0));
  const toastTimer = useRef<number | null>(null);
  const replayBatchRef = useRef<number>(0);

  const apiBase = import.meta.env.VITE_API_URL || '';

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3500);
  };

  const fetchScorecard = async () => {
    try {
      const res = await fetch(`${apiBase}/api/matches/demo`);
      if (!res.ok) return;
      const data: ScorecardData = await res.json();
      setScorecard(data);
      localStorage.setItem('kb_scorecard', JSON.stringify(data));
    } catch {
      const cached = localStorage.getItem('kb_scorecard');
      if (cached) setScorecard(JSON.parse(cached) as ScorecardData);
    }
  };

  const fetchChatHistory = async () => {
    try {
      const [cRes, gRes] = await Promise.all([
        fetch(`${apiBase}/api/matches/demo/chat`),
        fetch(`${apiBase}/api/matches/demo/gifts`),
      ]);
      if (cRes.ok) {
        const data = await cRes.json();
        setChatMessages(data.messages ?? []);
      }
      if (gRes.ok) {
        const gData = await gRes.json();
        if (Array.isArray(gData.gifts) && gData.gifts.length > 0) {
          setPinnedGift(gData.gifts[0] as GiftEvent);
        }
      }
    } catch {
      // ignore offline
    }
  };

  const enableWicketPush = async () => {
    if (!('Notification' in window)) {
      showToast('Push notifications not supported in this browser');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        showToast('Notifications blocked — in-app wicket alerts stay active!');
        return;
      }
      const keyRes = await fetch(`${apiBase}/api/push/public-key`);
      const keyData = await keyRes.json();
      if (keyData.enabled && keyData.publicKey && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready.catch(() => null);
        if (reg && reg.pushManager) {
          const padding = '='.repeat((4 - (keyData.publicKey.length % 4)) % 4);
          const base64 = (keyData.publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
          const raw = window.atob(base64);
          const arr = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);

          const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: arr });
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (token) headers.Authorization = `Bearer ${token}`;
          await fetch(`${apiBase}/api/push/subscribe`, {
            method: 'POST',
            headers,
            body: JSON.stringify(sub.toJSON()),
          });
        }
      }
      setPushSubscribed(true);
      showToast('Wicket push alerts enabled!');
    } catch {
      showToast('In-app wicket alerts active!');
    }
  };

  useEffect(() => {
    void fetchScorecard();
    void fetchChatHistory();
  }, []);

  useEffect(() => {
    if (pausedDemo) {
      setStatus('offline');
      return;
    }

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsBase = import.meta.env.VITE_WS_URL || `${wsProtocol}//${window.location.host}`;
    const startSeq = lastSeqRef.current;
    const url = `${wsBase}/ws?matchId=demo&since=${startSeq}`;
    replayBatchRef.current = 0;

    let closed = false;
    const ws = new WebSocket(url);

    ws.onopen = () => setStatus('live');
    ws.onclose = () => {
      if (!closed) setStatus('offline');
    };
    ws.onerror = () => setStatus('offline');

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'ball') {
          const b = msg as BallEvent;
          if (seenSeqs.current.has(b.seq)) return;
          seenSeqs.current.add(b.seq);
          if (b.seq > lastSeqRef.current) {
            lastSeqRef.current = b.seq;
            localStorage.setItem('kb_last_seq', String(b.seq));
          }
          if (startSeq > 0 && b.seq > startSeq && replayBatchRef.current < 20) {
            replayBatchRef.current += 1;
            setReplayedCount(replayBatchRef.current);
          }
          setBalls((prev) => [b, ...prev].slice(0, 50));
        } else if (msg.type === 'scorecard' && msg.scorecard) {
          const sc = msg.scorecard as ScorecardData;
          setScorecard(sc);
          localStorage.setItem('kb_scorecard', JSON.stringify(sc));
        } else if (msg.type === 'commentary') {
          setBalls((prev) =>
            prev.map((item) =>
              item.seq === msg.seq
                ? { ...item, commentary: msg.commentary, commentarySource: msg.source }
                : item,
            ),
          );
        } else if (msg.type === 'chat') {
          setChatMessages((prev) => {
            if (prev.some((m) => m.id === msg.id)) return prev;
            return [...prev, msg as ChatMessage].slice(-80);
          });
        } else if (msg.type === 'leaderboard' && Array.isArray(msg.leaderboard)) {
          setLiveLeaderboard(msg.leaderboard as LeaderboardRow[]);
          showToast(`Over ${msg.scoredOver} scored (${msg.actualRuns} runs → ${msg.winningBucket})!`);
        } else if (msg.type === 'gift') {
          const g = msg as GiftEvent;
          setPinnedGift(g);
          showToast(`${g.emoji} ${g.userName} sent ${g.giftLabel} (${g.starsSpent} ★)!`);
        } else if (msg.type === 'wicket_alert') {
          showToast(`WICKET! ${msg.batter} (${msg.dismissal ?? 'out'}) at ${msg.overLabel}`);
          if ('vibrate' in navigator) navigator.vibrate?.([120, 60, 120]);
        }
      } catch {
        // ignore malformed event
      }
    };

    return () => {
      closed = true;
      ws.close();
    };
  }, [pausedDemo]);

  const handleAuth = (newToken: string, newUser: AuthUser) => {
    setToken(newToken);
    setUser(newUser);
    localStorage.setItem('kb_token', newToken);
    localStorage.setItem('kb_user', JSON.stringify(newUser));
    showToast(`Welcome, ${newUser.name}!`);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    localStorage.removeItem('kb_token');
    localStorage.removeItem('kb_user');
    showToast('Signed out');
  };

  const activeInnings =
    scorecard?.currentInnings === 2 && scorecard.innings2
      ? scorecard.innings2
      : scorecard?.innings1;
  const activeBatters = activeInnings?.batters.filter((b) => b.isAtCrease) ?? [];
  const currentBowler = activeInnings?.bowlers.find((bw) => bw.isCurrent);

  const scoreHero = (
    <section className="relative overflow-hidden rounded-3xl bg-brand-indigo p-4 text-white shadow-lg shadow-brand-indigo/15 sm:p-5">
      <TeamFlagBackdrop teamA={scorecard?.teamA ?? 'IND'} teamB={scorecard?.teamB ?? 'AUS'} />
      <div className="relative z-10">
        {/* Bold Match Name Header */}
        <div className="flex flex-col gap-2 border-b border-white/15 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center justify-between gap-2 sm:justify-start sm:gap-2.5">
            <span className="flex items-center gap-1.5 text-sm font-extrabold tracking-tight text-white">
              <MiniFlag code={scorecard?.teamA ?? 'IND'} />
              <span>{TEAM_FULL_NAMES[scorecard?.teamA ?? 'IND'] ?? scorecard?.teamA ?? 'India'}</span>
            </span>
            <span className="rounded-full bg-white/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-brand-ice">
              vs
            </span>
            <span className="flex items-center gap-1.5 text-sm font-extrabold tracking-tight text-white">
              <span>{TEAM_FULL_NAMES[scorecard?.teamB ?? 'AUS'] ?? scorecard?.teamB ?? 'Australia'}</span>
              <MiniFlag code={scorecard?.teamB ?? 'AUS'} />
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-brand-ice sm:justify-end">
            <span className="rounded-full bg-white/10 px-2 py-0.5 font-bold">
              T20 LIVE
            </span>
            {scorecard?.target !== null && scorecard?.target !== undefined && (
              <span className="rounded-full bg-brand-cyan/20 px-2 py-0.5 font-bold text-brand-cyan">
                Target {scorecard.target}
              </span>
            )}
            <span>seq #{lastSeqRef.current}</span>
          </div>
        </div>

        <div className="mt-3.5 flex flex-wrap items-baseline justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-2.5 sm:gap-3">
            {activeInnings?.battingTeam && (
              <span className="font-mono text-sm font-bold text-brand-ice">{activeInnings.battingTeam}</span>
            )}
            <div className="font-mono text-3xl font-bold tabular-nums sm:text-4xl">
              {activeInnings ? `${activeInnings.runs}/${activeInnings.wickets}` : '--/--'}
            </div>
            <div className="space-y-0.5">
              <p className="font-mono text-sm text-brand-ice">
                {activeInnings ? `${activeInnings.overs} overs` : 'Connecting...'}
              </p>
              <p className="text-xs font-semibold text-brand-cyan">
                {scorecard?.runsNeeded !== null && scorecard?.runsNeeded !== undefined
                  ? `Need ${scorecard.runsNeeded} off ${scorecard.ballsRemaining} balls · RRR ${scorecard.requiredRunRate}`
                  : activeInnings
                    ? `CRR ${activeInnings.runRate}`
                    : 'Loading live match feed'}
              </p>
            </div>
          </div>
        </div>

        {/* Active Batters / Bowler strip */}
        {(activeBatters.length > 0 || currentBowler) && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/10 px-3 py-2 text-[11px] backdrop-blur-[2px]">
            <div className="flex flex-wrap gap-x-4 gap-y-0.5">
              {activeBatters.map((b) => (
                <span key={b.name} className={b.isOnStrike ? 'font-bold text-white' : 'text-brand-ice'}>
                  {b.name}{b.isOnStrike ? '*' : ''} <span className="font-mono">{b.runs} ({b.balls})</span>
                </span>
              ))}
            </div>
            {currentBowler && (
              <span className="font-mono font-semibold text-brand-cyan">
                {currentBowler.name}: {currentBowler.wickets}/{currentBowler.runs} ({currentBowler.overs})
              </span>
            )}
          </div>
        )}

        {/* Win Probability + Last 6 */}
        {scorecard && (
          <>
            <div className="mt-3.5 space-y-1">
              <div className="flex justify-between font-mono text-[10px] font-bold">
                <span className="text-brand-cyan">
                  {scorecard.teamA} {scorecard.winProbability.teamA}%
                </span>
                <span className="text-brand-ice">
                  {scorecard.teamB} {scorecard.winProbability.teamB}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-brand-cyan transition-all duration-500"
                  style={{ width: `${scorecard.winProbability.teamA}%` }}
                />
              </div>
            </div>

            <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 font-mono text-[10px] font-bold text-brand-ice">LAST 6:</span>
              {scorecard.lastSix.map((b) => (
                <span
                  key={b.seq}
                  className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-bold ${
                    b.isWicket
                      ? 'bg-rose-600 text-white'
                      : b.runs === 6
                        ? 'bg-amber-600 text-white'
                        : b.runs === 4
                          ? 'bg-brand-cobalt text-white'
                          : b.runs === 0
                            ? 'bg-white/20 text-brand-ice'
                            : 'bg-brand-ice text-brand-indigo'
                  }`}
                >
                  {b.label}
                </span>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );

  const ballFeed = (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between">
        <h2 className="font-mono text-xs font-bold tracking-wider text-ink-muted">
          BALL-BY-BALL FEED ({balls.length})
        </h2>
        {replayedCount > 0 && (
          <span className="rounded-full bg-brand-ice/50 px-2.5 py-0.5 font-mono text-[10px] font-bold text-brand-indigo">
            Synced +{replayedCount} balls
          </span>
        )}
      </div>

      {balls.length === 0 ? (
        <div className="rounded-2xl border border-surface-border bg-white p-6 text-center text-sm text-ink-muted">
          Waiting for next live ball delivery…
        </div>
      ) : (
        balls.map((b) => (
          <article
            key={b.seq}
            className={`flex items-start gap-3 rounded-2xl border p-3.5 shadow-sm transition ${
              b.isWicket
                ? 'border-rose-300 bg-rose-50'
                : b.runs === 6
                  ? 'border-amber-300 bg-amber-50'
                  : 'border-surface-border bg-white'
            }`}
          >
            <div className="flex flex-col items-center gap-1">
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full font-mono text-xs font-bold ${
                  b.isWicket
                    ? 'bg-rose-600 text-white'
                    : b.runs === 6
                      ? 'bg-amber-600 text-white'
                      : b.runs === 4
                        ? 'bg-brand-cobalt text-white'
                        : b.totalRuns === 0
                          ? 'bg-slate-200 text-ink-muted'
                          : 'bg-brand-ice text-brand-indigo'
                }`}
              >
                {b.isWicket ? 'W' : b.extraType === 'wide' ? 'WD' : b.extraType === 'noball' ? 'NB' : b.runs}
              </span>
              <span className="font-mono text-[10px] text-ink-muted">{b.overLabel}</span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink-primary">{b.commentary}</p>
              <p className="mt-1 font-mono text-[10px] font-bold text-brand-cobalt">
                seq #{b.seq} · {b.commentarySource === 'template' ? 'live feed' : `AI · ${b.commentarySource}`}
              </p>
            </div>
          </article>
        ))
      )}
    </section>
  );

  return (
    <div className="min-h-screen bg-surface-canvas pb-24 text-ink-primary lg:pb-8">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-surface-border bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <img src="/logo.jpg" alt="Krikbuzz" className="h-9 w-9 rounded-xl object-cover shadow-sm" />
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-brand-indigo sm:text-lg">Krikbuzz</h1>
              <p className="hidden font-mono text-[9px] font-medium text-ink-muted sm:block">LIVE AI MATCH CENTRE</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              onClick={() => setPausedDemo((p) => !p)}
              className="flex items-center gap-1 rounded-full border border-surface-border bg-brand-ice/35 px-2.5 py-1 text-[11px] font-bold text-brand-indigo transition hover:bg-brand-ice/60"
            >
              {pausedDemo ? <RefreshCw className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              <span className="hidden sm:inline">{pausedDemo ? 'Reconnect & Replay' : 'Simulate Drop'}</span>
            </button>

            <button
              onClick={() => void enableWicketPush()}
              title="Enable wicket push alerts"
              className={`flex h-7 w-7 items-center justify-center rounded-full border transition ${
                pushSubscribed
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-600'
                  : 'border-surface-border bg-white text-brand-indigo hover:bg-brand-ice/35'
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
            </button>

            <span
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[10px] font-bold ${
                status === 'live'
                  ? 'bg-rose-500/15 text-rose-600'
                  : status === 'offline'
                    ? 'bg-slate-200 text-slate-600'
                    : 'bg-brand-ice/40 text-brand-indigo'
              }`}
            >
              <Radio className="h-3 w-3" />
              {status.toUpperCase()}
            </span>

            {user?.role === 'admin' && (
              <button
                onClick={() => setAdminOpen(true)}
                className="flex items-center gap-1 rounded-full bg-brand-indigo px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-brand-cobalt"
              >
                <Zap className="h-3 w-3" />
                <span className="hidden sm:inline">Admin Sim</span>
              </button>
            )}

            {user ? (
              <button
                onClick={handleLogout}
                title={`Signed in as ${user.name} (click to sign out)`}
                className="flex items-center gap-1 rounded-full border border-surface-border bg-white px-2.5 py-1 text-[11px] font-bold text-brand-indigo hover:bg-surface-canvas"
              >
                <span className="hidden max-w-[90px] truncate sm:inline">{user.name}</span>
                <LogOut className="h-3 w-3" />
              </button>
            ) : (
              <button
                onClick={() => setAuthOpen(true)}
                className="flex items-center gap-1 rounded-full bg-brand-cobalt px-3 py-1 text-[11px] font-bold text-white transition hover:bg-brand-indigo"
              >
                <LogIn className="h-3 w-3" /> Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Offline PWA Banner */}
      {status === 'offline' && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-center text-[11px] font-bold text-amber-800">
          Offline Mode — showing last synced scorecard (ball #{lastSeqRef.current}). Tap Reconnect to catch up!
        </div>
      )}

      {/* Toast Notification (positioned cleanly so it never covers the scorebar header) */}
      {toast && (
        <div className="fixed bottom-20 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-brand-indigo px-4 py-2 text-xs font-bold text-white shadow-xl ring-2 ring-brand-cyan/60 lg:bottom-auto lg:top-16">
          {toast}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-4">
        {/* DESKTOP SPLIT VIEW (lg+) */}
        <div className="hidden gap-5 lg:grid lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            {scoreHero}
            <div className="flex items-center gap-2">
              {([
                ['live', 'Ball-by-Ball Feed'],
                ['scorecard', 'Full Scorecard & Chart'],
              ] as const).map(([key, lbl]) => (
                <button
                  key={key}
                  onClick={() => setActiveTab(key)}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    activeTab === key || (key === 'live' && activeTab !== 'scorecard')
                      ? 'bg-brand-cobalt text-white shadow-sm'
                      : 'border border-surface-border bg-white text-ink-muted hover:text-brand-indigo'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            {activeTab === 'scorecard' ? (
              <ScorecardView scorecard={scorecard} isOffline={status === 'offline'} />
            ) : (
              ballFeed
            )}
          </div>

          <aside className="space-y-3 lg:col-span-4">
            <div className="sticky top-20 space-y-3">
              <div className="flex rounded-xl bg-brand-ice/35 p-1">
                {([
                  ['chat', 'Live Chat'],
                  ['ask', 'Ask AI'],
                  ['predict', 'Predict'],
                ] as const).map(([k, lbl]) => (
                  <button
                    key={k}
                    onClick={() => setDeskSideTab(k)}
                    className={`flex-1 rounded-lg py-2 text-xs font-bold transition ${
                      deskSideTab === k ? 'bg-white text-brand-indigo shadow-sm' : 'text-ink-muted'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              {deskSideTab === 'chat' && (
                <ChatView
                  apiBase={apiBase}
                  token={token}
                  user={user}
                  incomingMessages={chatMessages}
                  pinnedGift={pinnedGift}
                  onRequireAuth={() => setAuthOpen(true)}
                  onToast={showToast}
                />
              )}
              {deskSideTab === 'ask' && (
                <AskAiView apiBase={apiBase} token={token} lastSeq={lastSeqRef.current} onToast={showToast} />
              )}
              {deskSideTab === 'predict' && (
                <PredictionsView
                  apiBase={apiBase}
                  token={token}
                  user={user}
                  scorecard={scorecard}
                  liveLeaderboard={liveLeaderboard}
                  onRequireAuth={() => setAuthOpen(true)}
                  onToast={showToast}
                />
              )}
            </div>
          </aside>
        </div>

        {/* MOBILE & TABLET 5-TAB LAYOUT (< lg) */}
        <div className="mx-auto max-w-2xl space-y-4 lg:hidden">
          {activeTab !== 'live' && activeTab !== 'scorecard' && scorecard && activeInnings && (
            <div className="flex items-center justify-between rounded-2xl bg-brand-indigo px-4 py-2.5 text-white shadow-sm">
              <div className="flex items-center gap-2 text-xs font-extrabold">
                <MiniFlag code={activeInnings.battingTeam} />
                <span>{activeInnings.battingTeam}</span>
                <span className="font-mono text-sm font-bold tabular-nums">
                  {activeInnings.runs}/{activeInnings.wickets}
                </span>
                <span className="font-mono text-[11px] font-medium text-brand-ice">
                  ({activeInnings.overs} ov)
                </span>
              </div>
              <span className="font-mono text-[10px] font-bold text-brand-cyan">
                {scorecard.runsNeeded !== null
                  ? `Need ${scorecard.runsNeeded} (${scorecard.ballsRemaining})`
                  : `CRR ${activeInnings.runRate}`}
              </span>
            </div>
          )}
          {activeTab === 'live' && (
            <>
              {scoreHero}
              {ballFeed}
            </>
          )}
          {activeTab === 'scorecard' && (
            <>
              {scoreHero}
              <ScorecardView scorecard={scorecard} isOffline={status === 'offline'} />
            </>
          )}
          {activeTab === 'predict' && (
            <PredictionsView
              apiBase={apiBase}
              token={token}
              user={user}
              scorecard={scorecard}
              liveLeaderboard={liveLeaderboard}
              onRequireAuth={() => setAuthOpen(true)}
              onToast={showToast}
            />
          )}
          {activeTab === 'chat' && (
            <ChatView
              apiBase={apiBase}
              token={token}
              user={user}
              incomingMessages={chatMessages}
              pinnedGift={pinnedGift}
              onRequireAuth={() => setAuthOpen(true)}
              onToast={showToast}
            />
          )}
          {activeTab === 'ask' && (
            <AskAiView apiBase={apiBase} token={token} lastSeq={lastSeqRef.current} onToast={showToast} />
          )}
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-surface-border bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_rgba(5,12,156,0.06)] backdrop-blur lg:hidden">
        <div className="mx-auto grid max-w-2xl grid-cols-5 px-2 py-2">
          {([
            ['live', 'Live', Radio],
            ['scorecard', 'Scorecard', ClipboardList],
            ['predict', 'Predict', Trophy],
            ['chat', 'Chat', MessageSquare],
            ['ask', 'Ask AI', Sparkles],
          ] as const).map(([key, label, Icon]) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                onClick={() => setActiveTab(key)}
                className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[10px] font-bold transition ${
                  active ? 'bg-brand-ice/35 text-brand-indigo' : 'text-ink-muted hover:text-brand-indigo'
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? 'text-brand-cobalt' : ''}`} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <InstallHud pushSubscribed={pushSubscribed} onEnablePush={enableWicketPush} onToast={showToast} />

      <AuthModal open={authOpen} apiBase={apiBase} onClose={() => setAuthOpen(false)} onAuth={handleAuth} />
      {token && user?.role === 'admin' && (
        <AdminDrawer
          open={adminOpen}
          apiBase={apiBase}
          token={token}
          onClose={() => setAdminOpen(false)}
          onToast={showToast}
        />
      )}
    </div>
  );
}
