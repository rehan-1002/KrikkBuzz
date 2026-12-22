import { pool } from '../db/pool.js';
import type { BallEvent } from '../types/cricket.js';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export async function scoreCompletedOver(ball: BallEvent): Promise<{ scoredCount: number; actualRuns: number; winningBucket: PredictionBucket } | null> {
  // Only score when the 6th legal delivery of an over completes
  if (!ball.isLegal || !ball.overLabel.endsWith('.0')) return null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const sumRes = await client.query<{ runs: string }>(
      `SELECT COALESCE(SUM(total_runs), 0) AS runs
       FROM balls
       WHERE match_id = $1 AND epoch = $2 AND innings = $3 AND over_num = $4`,
      [ball.matchId, ball.epoch, ball.innings, ball.over],
    );
    const actualRuns = Number(sumRes.rows[0]?.runs ?? 0);
    const winningBucket = runsToBucket(actualRuns);

    const upd = await client.query(
      `UPDATE predictions
       SET status = CASE WHEN bucket = $5 THEN 'won' ELSE 'lost' END,
           points_awarded = CASE WHEN bucket = $5 THEN 10 ELSE 0 END
       WHERE match_id = $1 AND epoch = $2 AND innings = $3 AND over_num = $4 AND status = 'pending'`,
      [ball.matchId, ball.epoch, ball.innings, ball.over, winningBucket],
    );
    await client.query('COMMIT');
    return { scoredCount: upd.rowCount ?? 0, actualRuns, winningBucket };
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[predictions] Auto-score failed:', err instanceof Error ? err.message : err);
    return null;
  } finally {
    client.release();
  }
}

export async function getLeaderboard(matchId: string, tab: 'predictions' | 'gifts' | 'active' = 'predictions') {
  if (tab === 'gifts') {
    const res = await pool.query(
      `SELECT user_id, user_name AS name, SUM(stars_spent)::int AS points, COUNT(*)::int AS gift_count
       FROM match_gifts
       WHERE match_id = $1
       GROUP BY user_id, user_name
       ORDER BY points DESC, gift_count DESC, user_name ASC
       LIMIT 50`,
      [matchId],
    );
    return res.rows.map((r, i) => ({
      rank: i + 1,
      name: String(r.name),
      points: Number(r.points),
      giftCount: Number(r.gift_count),
    }));
  }

  if (tab === 'active') {
    const res = await pool.query(
      `SELECT user_id, user_name AS name, SUM(engagement_points)::int AS points, COUNT(*)::int AS message_count
       FROM chat_messages
       WHERE match_id = $1
       GROUP BY user_id, user_name
       ORDER BY points DESC, message_count DESC, user_name ASC
       LIMIT 50`,
      [matchId],
    );
    return res.rows.map((r, i) => ({
      rank: i + 1,
      name: String(r.name),
      points: Number(r.points),
      messageCount: Number(r.message_count),
    }));
  }

  // Default: 100% pure skill-based prediction leaderboard (no pay-to-win!)
  const res = await pool.query(
    `SELECT u.name,
            COALESCE(SUM(p.points_awarded), 0)::int AS points,
            COUNT(*) FILTER (WHERE p.status = 'won')::int AS correct,
            COUNT(*) FILTER (WHERE p.status IN ('won', 'lost'))::int AS total
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY points DESC, correct DESC, u.name ASC
     LIMIT 50`,
    [matchId],
  );
  return res.rows.map((r, i) => {
    const correct = Number(r.correct);
    const total = Number(r.total);
    return {
      rank: i + 1,
      name: String(r.name),
      points: Number(r.points),
      correct,
      total,
      accuracy: total > 0 ? Math.round((correct / total) * 100) : 0,
    };
  });
}
