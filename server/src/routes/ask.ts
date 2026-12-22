import { Router } from 'express';
import { z } from 'zod';
import { optionalAuth } from '../middleware/auth.js';
import { askLimiter } from '../middleware/rateLimit.js';
import { askTheMatch } from '../services/askMatch.js';

const MatchIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const AskBodySchema = z.object({
  question: z.string().trim().min(2).max(300),
  language: z.string().trim().max(24).optional(),
});

export const askRouter = Router();

// Exact required contract: POST /api/matches/:id/ask {question} -> { "answer": "..." }
askRouter.post('/:id/ask', optionalAuth, askLimiter, async (req, res, next) => {
  try {
    const idParse = MatchIdSchema.safeParse(req.params.id);
    if (!idParse.success) {
      res.status(400).json({ error: 'Invalid match ID' });
      return;
    }
    const bodyParse = AskBodySchema.safeParse(req.body);
    if (!bodyParse.success) {
      res.status(400).json({ error: 'Please provide a valid question (2–300 chars)' });
      return;
    }

    const result = await askTheMatch(idParse.data, bodyParse.data.question, bodyParse.data.language);
    res.json(result);
  } catch (err) {
    if (err instanceof Error && err.message === 'MATCH_NOT_FOUND') {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    next(err);
  }
});
