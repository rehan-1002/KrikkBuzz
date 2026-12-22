import type { Server as HttpServer } from 'node:http';
import { URL } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { singleflight } from '../services/singleflight.js';
import { rowToBallEvent } from '../services/simulator.js';
import type { BallEvent } from '../types/cricket.js';

interface TrackedSocket extends WebSocket {
  isAlive: boolean;
  matchId: string;
  replaying: boolean;
  replayBuffer: Array<{ seq?: number; raw: string }>;
}

const MATCH_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export class MatchWsHub {
  private wss: WebSocketServer;
  private rooms = new Map<string, Set<TrackedSocket>>();
  private heartbeatTimer: NodeJS.Timeout;
  public totalBallsBroadcast = 0;
  public lastFanoutMs = 0;

  constructor(server: HttpServer) {
    this.wss = new WebSocketServer({
      server,
      path: '/ws',
      maxPayload: 4 * 1024, // 4 KB cap blocks oversized WS bombs
    });

    this.heartbeatTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        for (const ws of room) {
          if (!ws.isAlive) {
            ws.terminate();
            room.delete(ws);
            continue;
          }
          ws.isAlive = false;
          ws.ping();
        }
      }
    }, 30_000);

    this.wss.on('connection', (rawWs, req) => {
      this.handleConnection(rawWs as TrackedSocket, req.url || '/ws');
    });
  }

  private totalClients(): number {
    let count = 0;
    for (const room of this.rooms.values()) count += room.size;
    return count;
  }

  private getRoom(matchId: string): Set<TrackedSocket> {
    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    return room;
  }

  private handleConnection(ws: TrackedSocket, rawUrl: string): void {
    if (this.totalClients() >= env.WS_MAX_CONNECTIONS) {
      ws.close(1013, 'Server busy');
      return;
    }

    let matchId = 'demo';
    let since = 0;
    try {
      const parsed = new URL(rawUrl, 'http://localhost');
      const m = parsed.searchParams.get('matchId');
      if (m && MATCH_ID_RE.test(m)) matchId = m;
      const s = parsed.searchParams.get('since');
      if (s !== null) {
        const n = Number(s);
        if (Number.isInteger(n) && n >= 0) since = n;
      }
    } catch {
      ws.close(1008, 'Invalid connection query');
      return;
    }

    ws.isAlive = true;
    ws.matchId = matchId;
    ws.replaying = true;
    ws.replayBuffer = [];

    const room = this.getRoom(matchId);
    room.add(ws);

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    // Security lockdown: ignore arbitrary unsolicited client->server WS messages
    // (all mutations go through validated, rate-limited REST endpoints)
    ws.on('message', () => {
      // no-op
    });

    ws.on('close', () => {
      room.delete(ws);
    });

    ws.on('error', () => {
      room.delete(ws);
    });

    // Two-phase lossless replay:
    // 1. Fetch missed balls (seq > since) bounded by WS_MAX_REPLAY_BATCH
    // 2. Buffer any live balls emitted mid-query
    // 3. Send missed balls ascending, flush buffered live balls deduplicated by seq
    void this.replayMissedBalls(ws, matchId, since);
  }

  private async replayMissedBalls(ws: TrackedSocket, matchId: string, since: number): Promise<void> {
    try {
      const sentSeqs = new Set<number>();
      if (ws.readyState === WebSocket.OPEN) {
        // Singleflight coalescing prevents a thundering herd when 50+ clients reconnect
        // with the exact same `since` (e.g., since=0) at the same millisecond!
        const balls = await singleflight.run(`ws:replay:${matchId}:${since}`, async () => {
          const res = await pool.query(
            `SELECT * FROM balls
             WHERE match_id = $1 AND seq > $2
             ORDER BY seq ASC
             LIMIT $3`,
            [matchId, since, env.WS_MAX_REPLAY_BATCH],
          );
          return res.rows.map((row) => {
            const ball = rowToBallEvent(row);
            return { seq: ball.seq, raw: JSON.stringify(ball) };
          });
        });

        for (const item of balls) {
          if (ws.readyState !== WebSocket.OPEN) return;
          sentSeqs.add(item.seq);
          ws.send(item.raw);
        }
      }

      // Flush buffered live events that arrived during DB replay
      ws.replaying = false;
      const buffered = ws.replayBuffer;
      ws.replayBuffer = [];
      for (const item of buffered) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (item.seq !== undefined && sentSeqs.has(item.seq)) continue;
        if (item.seq !== undefined) sentSeqs.add(item.seq);
        ws.send(item.raw);
      }
    } catch (err) {
      ws.replaying = false;
      ws.replayBuffer = [];
      console.error('[ws] Replay failed:', err instanceof Error ? err.message : err);
    }
  }

  broadcastBall(ball: BallEvent): void {
    const start = performance.now();
    // Serialize ONCE per ball and fan out to all clients
    const raw = JSON.stringify(ball);
    const room = this.rooms.get(ball.matchId);
    if (room) {
      for (const ws of room) {
        if (ws.readyState !== WebSocket.OPEN) continue;
        if (ws.replaying) {
          ws.replayBuffer.push({ seq: ball.seq, raw });
        } else {
          ws.send(raw);
        }
      }
    }
    this.totalBallsBroadcast += 1;
    this.lastFanoutMs = Math.round((performance.now() - start) * 100) / 100;
  }

  broadcastEvent(matchId: string, event: Record<string, unknown>): void {
    const raw = JSON.stringify(event);
    const room = this.rooms.get(matchId);
    if (!room) return;
    for (const ws of room) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (ws.replaying) {
        ws.replayBuffer.push({ raw });
      } else {
        ws.send(raw);
      }
    }
  }

  getMetrics() {
    return {
      connectedClients: this.totalClients(),
      totalBallsBroadcast: this.totalBallsBroadcast,
      lastFanoutMs: this.lastFanoutMs,
    };
  }

  close(): void {
    clearInterval(this.heartbeatTimer);
    this.wss.close();
  }
}
