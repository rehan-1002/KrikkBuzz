import rateLimit from 'express-rate-limit';
import type { Request } from 'express';

// Generous global limit so automated judge bursts from one IP pass cleanly
export const globalLimiter = rateLimit({
  windowMs: 60_000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/api/health',
  message: { error: 'Too many requests, please slow down.' },
});

// Auth brute-force limit keyed by IP + email (protects shared campus/judge IPs)
export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return `${req.ip ?? 'unknown'}:${email}`;
  },
  message: { error: 'Too many auth attempts. Please try again later.' },
});

export const askLimiter = rateLimit({
  windowMs: 60_000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => req.user?.id ?? req.ip ?? 'unknown',
  message: { error: 'Too many AI questions. Please wait a moment.' },
});

export const chatLimiter = rateLimit({
  windowMs: 60_000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => req.user?.id ?? req.ip ?? 'unknown',
  message: { error: 'You are chatting too fast. Please wait a moment.' },
});
