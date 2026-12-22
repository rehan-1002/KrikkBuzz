import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { signToken } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimit.js';

const SignupSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(2).max(60).refine((v) => !/[<>]/.test(v), 'Name cannot contain HTML brackets'),
});

const LoginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

export const authRouter = Router();

// Strict allowlist + hardcoded role = 'user' (prevents mass-assignment admin escalation!)
authRouter.post('/signup', authLimiter, async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const parsed = SignupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid signup details', details: parsed.error.flatten().fieldErrors });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const { password, name } = parsed.data;

    const exists = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (exists.rowCount && exists.rowCount > 0) {
      res.status(409).json({ error: 'Email already registered' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const userRes = await client.query(
        `INSERT INTO users (email, password_hash, name, role, star_balance)
         VALUES ($1, $2, $3, 'user', 100)
         RETURNING id, email, name, role, star_balance, created_at`,
        [email, passwordHash, name],
      );
      const userRow = userRes.rows[0];
      await client.query(
        `INSERT INTO star_transactions (user_id, amount, tx_type, meta)
         VALUES ($1, 100, 'signup_bonus', '{"note":"Welcome demo stars"}'::jsonb)`,
        [userRow.id],
      );
      await client.query('COMMIT');

      const user = {
        id: String(userRow.id),
        email: String(userRow.email),
        name: String(userRow.name),
        role: userRow.role as 'user' | 'admin',
        createdAt: userRow.created_at instanceof Date ? userRow.created_at.toISOString() : String(userRow.created_at),
      };
      const token = signToken(user);
      res.status(201).json({ token, user });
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

authRouter.post('/login', authLimiter, async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid login details' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const { password } = parsed.data;

    const result = await pool.query(
      'SELECT id, email, name, role, password_hash, created_at FROM users WHERE email = $1',
      [email],
    );

    // Generic error message prevents user enumeration
    if (result.rowCount === 0) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const row = result.rows[0];
    const ok = await bcrypt.compare(password, String(row.password_hash));
    if (!ok) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const user = {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      role: row.role as 'user' | 'admin',
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    };
    const token = signToken(user);
    res.json({ token, user });
  } catch (err) {
    next(err);
  }
});
