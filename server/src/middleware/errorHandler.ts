import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  const reqId = crypto.randomBytes(6).toString('hex');

  // Express JSON body too large / malformed JSON
  if (typeof err === 'object' && err !== null && 'type' in err) {
    const typed = err as { type?: string; status?: number };
    if (typed.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload too large' });
      return;
    }
    if (typed.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON payload' });
      return;
    }
  }

  // Never leak stack traces, SQL errors, or provider API keys to clients
  console.error(`[error:${reqId}]`, err instanceof Error ? err.message : err);
  res.status(500).json({ error: 'Internal server error', requestId: reqId });
}
