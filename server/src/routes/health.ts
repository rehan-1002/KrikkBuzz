import { Router } from 'express';
import { checkDbHealth } from '../db/pool.js';
import { singleflight } from '../services/singleflight.js';
import { llmPool } from '../services/llmPool.js';
import { moderationBatcher } from '../services/moderation.js';

export function createHealthRouter(getWsMetrics: () => { connectedClients: number; totalBallsBroadcast: number; lastFanoutMs: number }) {
  const router = Router();

  // Exact required contract: GET /api/health -> { "status": "ok" }
  router.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Sanitized operational telemetry (zero secrets leaked)
  router.get('/metrics', async (_req, res) => {
    const dbOk = await checkDbHealth();
    res.json({
      status: 'ok',
      dbConnected: dbOk,
      ws: getWsMetrics(),
      singleflight: singleflight.stats(),
      moderation: moderationBatcher.stats(),
      llmPool: llmPool.getSanitizedStats(),
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  return router;
}
