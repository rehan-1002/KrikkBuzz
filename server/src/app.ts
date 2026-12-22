import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { globalLimiter } from './middleware/rateLimit.js';
import { errorHandler } from './middleware/errorHandler.js';
import { authRouter } from './routes/auth.js';
import { askRouter } from './routes/ask.js';
import { createChatRouter } from './routes/chat.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import { createPredictionsRouter } from './routes/predictions.js';
import { createWalletRouter } from './routes/wallet.js';
import { pushRouter } from './routes/push.js';
import type { DemoSimulator } from './services/simulator.js';

export function createApp(
  demoSim: DemoSimulator,
  getWsMetrics: () => { connectedClients: number; totalBallsBroadcast: number; lastFanoutMs: number },
  broadcastEvent: (matchId: string, event: Record<string, unknown>) => void,
) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true); // curl / server-to-server automated tests
        if (env.corsOrigins.includes(origin) || env.NODE_ENV !== 'production') {
          return cb(null, true);
        }
        return cb(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
    }),
  );

  // Strict 16kb JSON cap blocks oversized body DoS attacks
  app.use(express.json({ limit: '16kb' }));
  app.use(globalLimiter);

  app.use('/api', createHealthRouter(getWsMetrics));
  app.use('/api/auth', authRouter);
  app.use('/api/matches', createMatchesRouter(demoSim));
  app.use('/api/matches', createPredictionsRouter());
  app.use('/api/matches', createChatRouter(broadcastEvent));
  app.use('/api/matches', askRouter);
  app.use('/api', createWalletRouter(broadcastEvent));
  app.use('/api/push', pushRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  app.use(errorHandler);

  return app;
}
