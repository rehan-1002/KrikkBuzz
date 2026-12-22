import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { pool } from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runMigrations(): Promise<void> {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set. Add your Neon PostgreSQL connection string in server/.env');
  }

  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = await fs.readFile(schemaPath, 'utf-8');
  await pool.query(sql);

  // Seed always-live demo match (idempotent)
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, total_overs, status, current_epoch, last_seq)
     VALUES ('demo', 'IND vs AUS · T20 Live Demo', 'IND', 'AUS', 20, 'live', 1, 0)
     ON CONFLICT (id) DO NOTHING`,
  );

  // Env-seeded admin account (never hardcoded in git or frontend!)
  if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
    const email = env.ADMIN_EMAIL.trim().toLowerCase();
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rowCount === 0) {
      const hash = await bcrypt.hash(env.ADMIN_PASSWORD, 12);
      await pool.query(
        `INSERT INTO users (email, password_hash, name, role, star_balance)
         VALUES ($1, $2, $3, 'admin', 1000)`,
        [email, hash, env.ADMIN_NAME],
      );
      console.log(`[migrate] Seeded admin account: ${email}`);
    } else {
      await pool.query(`UPDATE users SET role = 'admin' WHERE email = $1`, [email]);
    }
  }
}

// Allow running directly via `npm run migrate`
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  runMigrations()
    .then(() => {
      console.log('[migrate] Schema & seed completed successfully.');
      return pool.end();
    })
    .catch((err) => {
      console.error('[migrate] Failed:', err.message);
      process.exit(1);
    });
}
