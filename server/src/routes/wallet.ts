import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { moderationBatcher, sanitizeChatText } from '../services/moderation.js';

// Server-owned canonical catalogs (NEVER trust price/stars from client body!)
export const GIFT_CATALOG = {
  clap: { id: 'clap', label: 'Clap', emoji: '👏', cost: 5 },
  six: { id: 'six', label: 'Six Hype', emoji: '🏏', cost: 20 },
  fire: { id: 'fire', label: 'On Fire', emoji: '🔥', cost: 50 },
  trophy: { id: 'trophy', label: 'Trophy', emoji: '🏆', cost: 100 },
} as const;

export const DEMO_PACKS = {
  starter: { id: 'starter', label: 'Demo Pack +100', stars: 100 },
  super: { id: 'super', label: 'Demo Pack +300', stars: 300 },
} as const;

const MatchIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const TopUpSchema = z.object({
  packId: z.enum(['starter', 'super']),
  idempotencyKey: z.string().min(8).max(80).optional(),
});
const GiftSchema = z.object({
  giftId: z.enum(['clap', 'six', 'fire', 'trophy']),
  message: z.string().max(120).optional(),
});

export function createWalletRouter(
  broadcastEvent: (matchId: string, event: Record<string, unknown>) => void,
) {
  const router = Router();

  // Private per-user Demo Stars wallet (strictly req.user.id — zero IDOR!)
  router.get('/wallet', requireAuth, async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const userId = req.user!.id;
      const [balRes, txRes] = await Promise.all([
        pool.query('SELECT star_balance FROM users WHERE id = $1', [userId]),
        pool.query(
          `SELECT id, amount, tx_type, meta, created_at
           FROM star_transactions
           WHERE user_id = $1
           ORDER BY created_at DESC
           LIMIT 20`,
          [userId],
        ),
      ]);
      if (balRes.rowCount === 0) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      res.json({
        balance: Number(balRes.rows[0].star_balance),
        catalog: Object.values(GIFT_CATALOG),
        packs: Object.values(DEMO_PACKS),
        transactions: txRes.rows.map((r) => ({
          id: String(r.id),
          amount: Number(r.amount),
          type: String(r.tx_type),
          meta: r.meta,
          createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // Mock Demo Wallet top-up (idempotent DB transaction — NO real payment gateway)
  router.post('/wallet/topup', requireAuth, async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const parsed = TopUpSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid top-up pack' });
        return;
      }
      const pack = DEMO_PACKS[parsed.data.packId];
      const userId = req.user!.id;
      const idemKey = parsed.data.idempotencyKey ? `${userId}:${parsed.data.idempotencyKey}` : null;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        if (idemKey) {
          const dup = await client.query('SELECT 1 FROM star_transactions WHERE idempotency_key = $1', [idemKey]);
          if (dup.rowCount && dup.rowCount > 0) {
            const bal = await client.query('SELECT star_balance FROM users WHERE id = $1', [userId]);
            await client.query('COMMIT');
            res.json({ balance: Number(bal.rows[0]?.star_balance ?? 0), duplicate: true });
            return;
          }
        }
        await client.query(
          `INSERT INTO star_transactions (user_id, amount, tx_type, idempotency_key, meta)
           VALUES ($1, $2, 'demo_topup', $3, $4::jsonb)`,
          [userId, pack.stars, idemKey, JSON.stringify({ packId: pack.id, demo: true })],
        );
        const upd = await client.query(
          'UPDATE users SET star_balance = star_balance + $2 WHERE id = $1 RETURNING star_balance',
          [userId, pack.stars],
        );
        await client.query('COMMIT');
        res.json({ balance: Number(upd.rows[0].star_balance), added: pack.stars });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      next(err);
    }
  });

  // Atomic gift send (prevents double-spend race under Promise.all!)
  router.post('/matches/:id/gifts', requireAuth, async (req, res, next) => {
    try {
      const idParse = MatchIdSchema.safeParse(req.params.id);
      if (!idParse.success) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      const parsed = GiftSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid gift payload' });
        return;
      }

      const matchId = idParse.data;
      const gift = GIFT_CATALOG[parsed.data.giftId];
      const userId = req.user!.id;
      const userName = req.user!.name;
      const cleanMsg = parsed.data.message ? sanitizeChatText(parsed.data.message) : '';

      if (cleanMsg) {
        const verdict = await moderationBatcher.moderate(cleanMsg);
        if (!verdict.allowed) {
          res.status(422).json({ error: verdict.reason || 'Gift message blocked by moderator', moderated: true });
          return;
        }
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Atomic conditional debit guarantees balance can NEVER go negative!
        const debit = await client.query(
          `UPDATE users
           SET star_balance = star_balance - $2
           WHERE id = $1 AND star_balance >= $2
           RETURNING star_balance`,
          [userId, gift.cost],
        );
        if (debit.rowCount === 0) {
          await client.query('ROLLBACK');
          res.status(409).json({ error: `Not enough Stars (need ${gift.cost} ★)` });
          return;
        }
        await client.query(
          `INSERT INTO star_transactions (user_id, amount, tx_type, meta)
           VALUES ($1, $2, 'gift_sent', $3::jsonb)`,
          [userId, -gift.cost, JSON.stringify({ matchId, giftId: gift.id })],
        );
        const ins = await client.query(
          `INSERT INTO match_gifts (user_id, match_id, user_name, gift_id, stars_spent, message)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, created_at`,
          [userId, matchId, userName, gift.id, gift.cost, cleanMsg || null],
        );
        await client.query('COMMIT');

        const event = {
          type: 'gift',
          id: String(ins.rows[0].id),
          matchId,
          userName,
          giftId: gift.id,
          giftLabel: gift.label,
          emoji: gift.emoji,
          starsSpent: gift.cost,
          message: cleanMsg || null,
          createdAt: ins.rows[0].created_at instanceof Date ? ins.rows[0].created_at.toISOString() : String(ins.rows[0].created_at),
        };
        broadcastEvent(matchId, event);
        res.status(201).json({ gift: event, balance: Number(debit.rows[0].star_balance) });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      next(err);
    }
  });

  // Public recent gifts for pinned banner hydration
  router.get('/matches/:id/gifts', async (req, res, next) => {
    try {
      const idParse = MatchIdSchema.safeParse(req.params.id);
      if (!idParse.success) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      const result = await pool.query(
        `SELECT id, match_id, user_name, gift_id, stars_spent, message, created_at
         FROM match_gifts
         WHERE match_id = $1
         ORDER BY created_at DESC
         LIMIT 10`,
        [idParse.data],
      );
      res.json({
        gifts: result.rows.map((r) => {
          const meta = GIFT_CATALOG[String(r.gift_id) as keyof typeof GIFT_CATALOG];
          return {
            type: 'gift',
            id: String(r.id),
            matchId: String(r.match_id),
            userName: String(r.user_name),
            giftId: String(r.gift_id),
            giftLabel: meta?.label ?? String(r.gift_id),
            emoji: meta?.emoji ?? '⭐',
            starsSpent: Number(r.stars_spent),
            message: r.message ? String(r.message) : null,
            createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
          };
        }),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
