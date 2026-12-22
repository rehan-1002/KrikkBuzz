import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { optionalAuth } from '../middleware/auth.js';

const SubscribeSchema = z.object({
  endpoint: z
    .string()
    .url()
    .max(1000)
    .refine((u) => u.startsWith('https://'), 'Push endpoint must use HTTPS'),
  keys: z.object({
    p256dh: z.string().min(10).max(300),
    auth: z.string().min(8).max(120),
  }),
});

export const pushRouter = Router();

pushRouter.get('/public-key', (_req, res) => {
  res.json({
    enabled: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
    publicKey: env.VAPID_PUBLIC_KEY || null,
  });
});

pushRouter.post('/subscribe', optionalAuth, async (req, res, next) => {
  try {
    const parsed = SubscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid push subscription' });
      return;
    }
    const { endpoint, keys } = parsed.data;
    await pool.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_id = COALESCE(EXCLUDED.user_id, push_subscriptions.user_id)`,
      [req.user?.id ?? null, endpoint, keys.p256dh, keys.auth],
    );
    res.status(201).json({ subscribed: true });
  } catch (err) {
    next(err);
  }
});

pushRouter.delete('/subscribe', async (req, res, next) => {
  try {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
    if (!endpoint) {
      res.status(400).json({ error: 'endpoint required' });
      return;
    }
    await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
    res.json({ unsubscribed: true });
  } catch (err) {
    next(err);
  }
});
