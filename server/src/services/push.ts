import * as webpush from 'web-push';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';

let configured = false;

export function isPushEnabled(): boolean {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return false;
  if (!configured) {
    webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    configured = true;
  }
  return true;
}

export async function sendWicketPush(payload: { title: string; body: string; url?: string }): Promise<void> {
  if (!isPushEnabled()) return;
  try {
    const subs = await pool.query('SELECT id, endpoint, p256dh, auth FROM push_subscriptions LIMIT 200');
    const json = JSON.stringify(payload);
    await Promise.allSettled(
      subs.rows.map(async (row) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: String(row.endpoint),
              keys: { p256dh: String(row.p256dh), auth: String(row.auth) },
            },
            json,
          );
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number }).statusCode;
          // Auto-cleanup expired / unsubscribed push endpoints
          if (statusCode === 404 || statusCode === 410) {
            await pool.query('DELETE FROM push_subscriptions WHERE id = $1', [row.id]).catch(() => undefined);
          }
        }
      }),
    );
  } catch (err) {
    console.error('[push] Broadcast failed:', err instanceof Error ? err.message : err);
  }
}
