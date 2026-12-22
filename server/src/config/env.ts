import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().default(''),
  JWT_SECRET: z.string().default(''),
  JWT_EXPIRES_IN: z.string().default('7d'),
  JWT_ISSUER: z.string().default('krikbuzz-api'),
  ADMIN_EMAIL: z.string().email().optional().or(z.literal('')),
  ADMIN_PASSWORD: z.string().optional().or(z.literal('')),
  ADMIN_NAME: z.string().default('Krikbuzz Admin'),
  DEMO_BALL_INTERVAL_MS: z.coerce.number().int().min(500).max(10000).default(2800),
  WS_MAX_CONNECTIONS: z.coerce.number().int().min(10).max(10000).default(200),
  WS_MAX_REPLAY_BATCH: z.coerce.number().int().min(10).max(2000).default(500),
  GEMINI_API_KEYS: z.string().default(''),
  GEMINI_MODELS: z.string().default('gemini-2.0-flash,gemini-2.0-flash-lite'),
  DEEPSEEK_API_KEYS: z.string().default(''),
  DEEPSEEK_MODELS: z.string().default('deepseek-chat'),
  COHERE_API_KEYS: z.string().default(''),
  COHERE_MODELS: z.string().default('command-r-08-2024'),
  LLM_COOLDOWN_MS: z.coerce.number().int().min(5000).max(300_000).default(45_000),
  LLM_MIN_GAP_MS: z.coerce.number().int().min(0).max(60_000).default(6_000),
  VAPID_SUBJECT: z.string().default('mailto:admin@krikbuzz.live'),
  VAPID_PUBLIC_KEY: z.string().default(''),
  VAPID_PRIVATE_KEY: z.string().default(''),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment variables:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const raw = parsed.data;

if (raw.NODE_ENV === 'production') {
  if (!raw.DATABASE_URL) {
    console.error('FATAL: DATABASE_URL is required in production.');
    process.exit(1);
  }
  if (!raw.JWT_SECRET || raw.JWT_SECRET.length < 32) {
    console.error('FATAL: JWT_SECRET must be at least 32 characters in production.');
    process.exit(1);
  }
}

export const env = {
  ...raw,
  corsOrigins: raw.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean),
  jwtSecret: raw.JWT_SECRET || 'dev-only-insecure-secret-change-in-server-env-now-123456',
};
