import http from 'node:http';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { DemoSimulator, rowToBallEvent } from './services/simulator.js';
import { computeScorecard } from './services/scorecard.js';
import { generateAsyncCommentary } from './services/commentary.js';
import { scoreCompletedOver, getLeaderboard } from './services/predictions.js';
import { sendWicketPush } from './services/push.js';
import { MatchWsHub } from './ws/hub.js';
import { createApp } from './app.js';

async function bootstrap() {
  let wsHub: MatchWsHub | null = null;
  let demoSim: DemoSimulator | null = null;

  const placeholderServer = http.createServer();
  wsHub = new MatchWsHub(placeholderServer);

  demoSim = new DemoSimulator(
    'demo',
    (ball) => {
      // 1. Sub-second primary ball broadcast FIRST (never blocked by AI!)
      wsHub?.broadcastBall(ball);

      // 1b. Compute & push scorecard snapshot ONCE over WS so 10k clients
      // never stampede GET /api/matches/demo after every single ball!
      void (async () => {
        try {
          const mRes = await pool.query(
            'SELECT id, title, team_a, team_b, total_overs, status, current_epoch FROM matches WHERE id = $1',
            [ball.matchId],
          );
          if (mRes.rowCount === 0) return;
          const m = mRes.rows[0];
          const bRes = await pool.query(
            'SELECT * FROM balls WHERE match_id = $1 AND epoch = $2 ORDER BY seq ASC',
            [ball.matchId, m.current_epoch],
          );
          const scorecard = computeScorecard(
            {
              id: String(m.id),
              title: String(m.title),
              teamA: String(m.team_a),
              teamB: String(m.team_b),
              totalOvers: Number(m.total_overs),
              status: m.status as 'live' | 'completed',
              epoch: Number(m.current_epoch),
            },
            bRes.rows.map(rowToBallEvent),
          );
          wsHub?.broadcastEvent(ball.matchId, { type: 'scorecard', matchId: ball.matchId, scorecard });

          // Live Web Push alerts for lock screen & backgrounded PWA (WICKET, SIX, FOUR)
          if (ball.isWicket || ball.runs === 6 || ball.runs === 4) {
            const activeInn =
              scorecard.currentInnings === 2 && scorecard.innings2
                ? scorecard.innings2
                : scorecard.innings1;
            const liveLine = `${activeInn.battingTeam} ${activeInn.runs}/${activeInn.wickets} (${activeInn.overs} ov)`;
            const title = ball.isWicket
              ? `WICKET! ${ball.batter} OUT · ${liveLine}`
              : ball.runs === 6
                ? `SIX! ${ball.batter} · ${liveLine}`
                : `FOUR! ${ball.batter} · ${liveLine}`;
            const body = ball.isWicket
              ? `${ball.dismissal ?? `b ${ball.bowler}`} · ${scorecard.teamA} vs ${scorecard.teamB}`
              : `${ball.bowler} to ${ball.batter} (${ball.overLabel}) · ${scorecard.teamA} vs ${scorecard.teamB}`;
            void sendWicketPush({ title, body, url: '/' });
          }
        } catch (err) {
          console.error('[scorecard-push] failed:', err instanceof Error ? err.message : err);
        }
      })();

      if (ball.isWicket) {
        wsHub?.broadcastEvent('demo', {
          type: 'wicket_alert',
          matchId: ball.matchId,
          seq: ball.seq,
          overLabel: ball.overLabel,
          batter: ball.batter,
          bowler: ball.bowler,
          dismissal: ball.dismissal,
        });
      }

      // 2. Async grounded AI commentary (updates by seq when ready)
      void generateAsyncCommentary(ball, (payload) => {
        wsHub?.broadcastEvent(ball.matchId, payload);
      });

      // 3. Transactional over auto-scoring + live leaderboard WS push
      void scoreCompletedOver(ball).then(async (scored) => {
        if (!scored || scored.scoredCount === 0) return;
        const leaderboard = await getLeaderboard(ball.matchId, 'predictions');
        wsHub?.broadcastEvent(ball.matchId, {
          type: 'leaderboard',
          matchId: ball.matchId,
          tab: 'predictions',
          scoredOver: ball.over,
          actualRuns: scored.actualRuns,
          winningBucket: scored.winningBucket,
          leaderboard,
        });
      });
    },
    (epoch) => {
      wsHub?.broadcastEvent('demo', { type: 'match_status', matchId: 'demo', status: 'live', epoch });
    },
  );

  const app = createApp(
    demoSim,
    () => wsHub?.getMetrics() ?? { connectedClients: 0, totalBallsBroadcast: 0, lastFanoutMs: 0 },
    (matchId, event) => wsHub?.broadcastEvent(matchId, event),
  );
  placeholderServer.on('request', app);

  if (env.DATABASE_URL && !env.DATABASE_URL.includes('USER:PASSWORD@HOST')) {
    await runMigrations();
    await demoSim.hydrateAndStart();
    console.log('[krikbuzz] DB migrated & always-live demo simulator started.');
  } else {
    console.warn('[krikbuzz] DATABASE_URL not configured yet — add your Neon URL in server/.env to enable DB & live simulator.');
  }

  placeholderServer.listen(env.PORT, () => {
    console.log(`[krikbuzz] API & WS hub listening on http://localhost:${env.PORT} (WS: /ws?matchId=demo&since=0)`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[krikbuzz] ${signal} received, shutting down gracefully...`);
    demoSim?.stop();
    wsHub?.close();
    placeholderServer.close(() => {
      void pool.end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (err) => {
    console.error('[process] Unhandled rejection:', err instanceof Error ? err.message : err);
  });
  process.on('uncaughtException', (err) => {
    console.error('[process] Uncaught exception:', err.message);
  });
}

bootstrap().catch((err) => {
  console.error('[krikbuzz] Fatal startup error:', err);
  process.exit(1);
});
