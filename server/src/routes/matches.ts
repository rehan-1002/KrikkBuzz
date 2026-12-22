import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { singleflight } from '../services/singleflight.js';
import { computeScorecard } from '../services/scorecard.js';
import { DemoSimulator, rowToBallEvent } from '../services/simulator.js';
import { env } from '../config/env.js';

const MatchIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const SinceSchema = z.coerce.number().int().min(0).default(0);

const SimulateBodySchema = z.object({
  action: z.enum(['dot', 'one', 'four', 'six', 'wicket', 'wide', 'noball', 'pause', 'resume', 'reset', 'speed']).optional(),
  intervalMs: z.coerce.number().int().min(500).max(10_000).optional(),
}).default({});

export function createMatchesRouter(demoSim: DemoSimulator) {
  const router = Router();

  // GET /api/matches
  router.get('/', async (_req, res, next) => {
    try {
      const data = await singleflight.run('matches:list', async () => {
        const result = await pool.query(
          'SELECT id, title, team_a, team_b, total_overs, status, current_epoch, last_seq FROM matches ORDER BY id ASC',
        );
        return result.rows.map((m) => ({
          id: String(m.id),
          title: String(m.title),
          teamA: String(m.team_a),
          teamB: String(m.team_b),
          totalOvers: Number(m.total_overs),
          status: String(m.status),
          currentEpoch: Number(m.current_epoch),
          lastSeq: Number(m.last_seq),
        }));
      });
      res.json({ matches: data });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/matches/:id — Full scorecard + win probability (singleflight coalesced!)
  router.get('/:id', async (req, res, next) => {
    try {
      const idParse = MatchIdSchema.safeParse(req.params.id);
      if (!idParse.success) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      const matchId = idParse.data;

      const scorecard = await singleflight.run(`match:${matchId}:scorecard`, async () => {
        const mRes = await pool.query(
          'SELECT id, title, team_a, team_b, total_overs, status, current_epoch FROM matches WHERE id = $1',
          [matchId],
        );
        if (mRes.rowCount === 0) return null;
        const m = mRes.rows[0];
        const bRes = await pool.query(
          'SELECT * FROM balls WHERE match_id = $1 AND epoch = $2 ORDER BY seq ASC',
          [matchId, m.current_epoch],
        );
        const balls = bRes.rows.map(rowToBallEvent);
        return computeScorecard(
          {
            id: String(m.id),
            title: String(m.title),
            teamA: String(m.team_a),
            teamB: String(m.team_b),
            totalOvers: Number(m.total_overs),
            status: m.status as 'live' | 'completed',
            epoch: Number(m.current_epoch),
          },
          balls,
        );
      });

      if (!scorecard) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      res.json(scorecard);
    } catch (err) {
      next(err);
    }
  });

  // Exact required contract: GET /api/matches/:id/balls?since=<seq> -> { "balls": [...] }
  router.get('/:id/balls', async (req, res, next) => {
    try {
      const idParse = MatchIdSchema.safeParse(req.params.id);
      if (!idParse.success) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      const sinceParse = SinceSchema.safeParse(req.query.since ?? 0);
      if (!sinceParse.success) {
        res.status(400).json({ error: 'Invalid since parameter' });
        return;
      }
      const matchId = idParse.data;
      const since = sinceParse.data;

      const balls = await singleflight.run(`match:${matchId}:balls:${since}`, async () => {
        const result = await pool.query(
          `SELECT * FROM balls
           WHERE match_id = $1 AND seq > $2
           ORDER BY seq ASC
           LIMIT $3`,
          [matchId, since, env.WS_MAX_REPLAY_BATCH],
        );
        return result.rows.map(rowToBallEvent);
      });

      res.json({ balls });
    } catch (err) {
      next(err);
    }
  });

  // Exact required contract: POST /api/matches/:id/simulate — ADMIN ONLY (401 unauth, 403 non-admin)
  router.post('/:id/simulate', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const idParse = MatchIdSchema.safeParse(req.params.id);
      if (!idParse.success) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      if (idParse.data !== 'demo') {
        res.status(404).json({ error: 'Simulator only manages match "demo"' });
        return;
      }
      const bodyParse = SimulateBodySchema.safeParse(req.body ?? {});
      if (!bodyParse.success) {
        res.status(400).json({ error: 'Invalid simulation command' });
        return;
      }

      const { action, intervalMs } = bodyParse.data;
      if (action === 'pause') {
        demoSim.setPaused(true);
        res.json({ status: 'paused', simulator: demoSim.getStatus() });
        return;
      }
      if (action === 'resume') {
        demoSim.setPaused(false);
        res.json({ status: 'running', simulator: demoSim.getStatus() });
        return;
      }
      if (action === 'speed') {
        if (!intervalMs) {
          res.status(400).json({ error: 'intervalMs is required for speed action' });
          return;
        }
        demoSim.setIntervalMs(intervalMs);
        res.json({ status: 'updated', simulator: demoSim.getStatus() });
        return;
      }
      if (action === 'reset') {
        const epoch = await demoSim.resetMatchLoop();
        res.json({ status: 'reset', epoch, simulator: demoSim.getStatus() });
        return;
      }

      // Immediately emit a simulated ball (optionally forced to 4, 6, wicket, etc.)
      const ball = await demoSim.emitBall(action);
      res.json({ status: 'ok', ball, simulator: demoSim.getStatus() });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
