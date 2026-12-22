import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { chatLimiter } from '../middleware/rateLimit.js';
import { moderationBatcher, sanitizeChatText } from '../services/moderation.js';

const MatchIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const ChatBodySchema = z.object({
  text: z.string().min(1).max(500),
});

// Per-user cooldowns to prevent spam floods & +1 pt farming
const lastChatAt = new Map<string, number>();
const lastChatText = new Map<string, string>();
const lastPointAt = new Map<string, number>();

export function createChatRouter(
  broadcastEvent: (matchId: string, event: Record<string, unknown>) => void,
) {
  const router = Router();

  // Public recent allowed chat messages (zero PII — display name only)
  router.get('/:id/chat', async (req, res, next) => {
    try {
      const idParse = MatchIdSchema.safeParse(req.params.id);
      if (!idParse.success) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      const result = await pool.query(
        `SELECT id, match_id, user_name, text, engagement_points, created_at
         FROM chat_messages
         WHERE match_id = $1
         ORDER BY created_at DESC
         LIMIT 50`,
        [idParse.data],
      );
      res.json({
        messages: result.rows.reverse().map((r) => ({
          id: String(r.id),
          matchId: String(r.match_id),
          userName: String(r.user_name),
          text: String(r.text),
          engagementPoints: Number(r.engagement_points),
          createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // Exact required contract: POST /api/matches/:id/chat {text}
  router.post('/:id/chat', requireAuth, chatLimiter, async (req, res, next) => {
    try {
      const idParse = MatchIdSchema.safeParse(req.params.id);
      if (!idParse.success) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      const bodyParse = ChatBodySchema.safeParse(req.body);
      if (!bodyParse.success) {
        res.status(400).json({ error: 'Invalid chat message' });
        return;
      }

      const matchId = idParse.data;
      const userId = req.user!.id;
      const userName = req.user!.name;
      const now = Date.now();

      // Strict per-user 1 msg / 2s cooldown
      const prevAt = lastChatAt.get(userId) ?? 0;
      if (now - prevAt < 2000) {
        res.setHeader('Retry-After', '2');
        res.status(429).json({ error: 'Please wait 2 seconds between messages' });
        return;
      }

      const cleanText = sanitizeChatText(bodyParse.data.text);
      const verdict = await moderationBatcher.moderate(cleanText);
      if (!verdict.allowed) {
        res.status(422).json({
          error: verdict.reason || 'Message blocked by AI moderator',
          moderated: true,
          source: verdict.source,
        });
        return;
      }

      // Anti-spam engagement points: >= 5 chars, non-duplicate, max 1 pt / 15s
      const prevText = (lastChatText.get(userId) ?? '').toLowerCase();
      const prevPtAt = lastPointAt.get(userId) ?? 0;
      const earnsPoint =
        cleanText.length >= 5 &&
        cleanText.toLowerCase() !== prevText &&
        now - prevPtAt >= 15_000;
      const engagementPoints = earnsPoint ? 1 : 0;

      lastChatAt.set(userId, now);
      lastChatText.set(userId, cleanText);
      if (earnsPoint) lastPointAt.set(userId, now);

      const ins = await pool.query(
        `INSERT INTO chat_messages (user_id, match_id, user_name, text, engagement_points)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, match_id, user_name, text, engagement_points, created_at`,
        [userId, matchId, userName, cleanText, engagementPoints],
      );
      const r = ins.rows[0];
      const msg = {
        type: 'chat',
        id: String(r.id),
        matchId: String(r.match_id),
        userName: String(r.user_name),
        text: String(r.text),
        engagementPoints: Number(r.engagement_points),
        moderationSource: verdict.source,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      };

      broadcastEvent(matchId, msg);
      res.status(201).json({ message: msg });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
