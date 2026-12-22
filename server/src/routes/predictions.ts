import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { singleflight } from '../services/singleflight.js';
import { getLeaderboard } from '../services/predictions.js';

const MatchIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);

const CreatePredictionSchema = z.object({
  innings: z.coerce.number().int().refine((n) => n === 1 || n === 2, 'innings must be 1 or 2'),
  over: z.coerce.number().int().min(1).max(50),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

const LeaderboardTabSchema = z.enum(['predictions', 'gifts', 'active']).default('predictions');

export function createPredictionsRouter() {
  const router = Router();

  // Exact required contract: POST /api/matches/:id/predictions {innings, over, bucket}
  router.post('/:id/predictions', requireAuth, async (req, res, next) => {
    try {
      const idParse = MatchIdSchema.safeParse(req.params.id);
      if (!idParse.success) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      const bodyParse = CreatePredictionSchema.safeParse(req.body);
      if (!bodyParse.success) {
        res.status(400).json({ error: 'Invalid prediction payload', details: bodyParse.error.flatten().fieldErrors });
        return;
      }

      const matchId = idParse.data;
      const { innings, over, bucket } = bodyParse.data;
      const userId = req.user!.id; // Never trust userId from body/URL!

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const mRes = await client.query(
          'SELECT id, total_overs, current_epoch FROM matches WHERE id = $1',
          [matchId],
        );
        if (mRes.rowCount === 0) {
          await client.query('ROLLBACK');
          res.status(404).json({ error: 'Match not found' });
          return;
        }
        const match = mRes.rows[0];
        const totalOvers = Number(match.total_overs);
        const epoch = Number(match.current_epoch);

        if (over > totalOvers) {
          await client.query('ROLLBACK');
          res.status(400).json({ error: `Over must be between 1 and ${totalOvers}` });
          return;
        }

        // Check current match progress from persisted balls in this epoch
        const progRes = await client.query<{ innings: number; legal_balls: string }>(
          `SELECT innings, COUNT(*) FILTER (WHERE is_legal)::int AS legal_balls
           FROM balls
           WHERE match_id = $1 AND epoch = $2
           GROUP BY innings`,
          [matchId, epoch],
        );
        let currentInnings = 1;
        let currentLegalBalls = 0;
        for (const r of progRes.rows) {
          if (Number(r.innings) === 2) {
            currentInnings = 2;
            currentLegalBalls = Number(r.legal_balls);
          } else if (currentInnings === 1) {
            currentLegalBalls = Number(r.legal_balls);
          }
        }

        // Strict locking: cannot predict past innings or an over whose first ball has started
        if (innings < currentInnings) {
          await client.query('ROLLBACK');
          res.status(423).json({ error: 'Innings already completed; predictions locked' });
          return;
        }
        if (innings === currentInnings) {
          const startedBallsForOver = await client.query(
            `SELECT 1 FROM balls
             WHERE match_id = $1 AND epoch = $2 AND innings = $3 AND over_num = $4
             LIMIT 1`,
            [matchId, epoch, innings, over],
          );
          const completedOvers = Math.floor(currentLegalBalls / 6);
          if ((startedBallsForOver.rowCount ?? 0) > 0 || over <= completedOvers) {
            await client.query('ROLLBACK');
            res.status(423).json({ error: `Over ${over} has already started; predictions locked` });
            return;
          }
        }

        // DB UNIQUE constraint guarantees zero double predictions under concurrency!
        const insertRes = await client.query(
          `INSERT INTO predictions (user_id, match_id, epoch, innings, over_num, bucket)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, match_id, epoch, innings, over_num, bucket, status, points_awarded, created_at`,
          [userId, matchId, epoch, innings, over, bucket],
        );
        await client.query('COMMIT');
        const row = insertRes.rows[0];
        res.status(201).json({
          prediction: {
            id: String(row.id),
            matchId: String(row.match_id),
            epoch: Number(row.epoch),
            innings: Number(row.innings),
            over: Number(row.over_num),
            bucket: String(row.bucket),
            status: String(row.status),
            pointsAwarded: Number(row.points_awarded),
            createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
          },
        });
      } catch (err: unknown) {
        await client.query('ROLLBACK');
        const pgErr = err as { code?: string };
        if (pgErr.code === '23505') {
          res.status(409).json({ error: `You already submitted a prediction for over ${over}` });
          return;
        }
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      next(err);
    }
  });

  // Private per-user prediction history (strictly scoped to req.user.id — zero IDOR!)
  router.get('/:id/predictions/me', requireAuth, async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const idParse = MatchIdSchema.safeParse(req.params.id);
      if (!idParse.success) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      const result = await pool.query(
        `SELECT id, match_id, epoch, innings, over_num, bucket, status, points_awarded, created_at
         FROM predictions
         WHERE user_id = $1 AND match_id = $2
         ORDER BY created_at DESC
         LIMIT 50`,
        [req.user!.id, idParse.data],
      );
      res.json({
        predictions: result.rows.map((r) => ({
          id: String(r.id),
          matchId: String(r.match_id),
          epoch: Number(r.epoch),
          innings: Number(r.innings),
          over: Number(r.over_num),
          bucket: String(r.bucket),
          status: String(r.status),
          pointsAwarded: Number(r.points_awarded),
          createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // Exact required contract: GET /api/matches/:id/leaderboard
  // Default = pure prediction skill; ?tab=gifts|active for Stars/Most Active boards
  router.get('/:id/leaderboard', async (req, res, next) => {
    try {
      const idParse = MatchIdSchema.safeParse(req.params.id);
      if (!idParse.success) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      const tabParse = LeaderboardTabSchema.safeParse(req.query.tab ?? 'predictions');
      if (!tabParse.success) {
        res.status(400).json({ error: 'Invalid leaderboard tab' });
        return;
      }
      const matchId = idParse.data;
      const tab = tabParse.data;

      const leaderboard = await singleflight.run(`leaderboard:${matchId}:${tab}`, () => getLeaderboard(matchId, tab));
      res.json({ tab, leaderboard });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
