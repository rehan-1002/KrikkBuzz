import { pool } from '../db/pool.js';
import type { BallEvent } from '../types/cricket.js';
import { llmPool } from './llmPool.js';

/**
 * Post-checks AI commentary so it never contradicts the actual ball outcome
 * (e.g., celebrating a "SIX" on a dot ball or claiming "WICKET" on a single).
 */
export function verifyCommentaryMatchesBall(ball: BallEvent, text: string): boolean {
  const lower = text.toLowerCase();
  if (!ball.isWicket && /\b(wicket|bowled him|clean bowled|lbw out|caught out)\b/.test(lower)) {
    return false;
  }
  if (ball.runs !== 6 && /\b(massive six|hits a six|six!|maximum!)\b/.test(lower)) {
    return false;
  }
  if (ball.runs !== 4 && /\b(hits a four|four!|races to the boundary for four)\b/.test(lower)) {
    return false;
  }
  if (text.length < 15 || text.length > 320) return false;
  return true;
}

function shouldUseLlmForBall(ball: BallEvent): boolean {
  // Smart Layer-1 429 defense: always use LLM on high-drama events & end of over;
  // throttle routine dots/singles (every 2nd seq) so templates fill the quiet gaps smoothly.
  if (ball.isWicket || ball.runs === 4 || ball.runs === 6) return true;
  if (ball.isLegal && ball.overLabel.endsWith('.0')) return true;
  return ball.seq % 2 === 0;
}

export async function generateAsyncCommentary(
  ball: BallEvent,
  onUpdate: (payload: { type: 'commentary'; matchId: string; seq: number; commentary: string; source: string }) => void,
): Promise<void> {
  if (!shouldUseLlmForBall(ball)) return;

  const systemPrompt = [
    'You are an energetic live T20 cricket commentator for Krikbuzz.',
    'Write 1 crisp, punchy sentence (max 28 words) strictly matching the ball facts provided.',
    'NEVER invent career stats, venue names, or contradict the ball outcome.',
    'Example (6): "Clean swing through the line and Starc disappears high over long-on for a massive six!"',
    'Example (W): "Timber! A razor-sharp yorker sneaks through the gate and rattles the stumps!"',
    'Example (0): "Tight back-of-a-length channel, safely defended — dot ball pressure building."',
  ].join(' ');

  const userPrompt = JSON.stringify({
    over: ball.overLabel,
    bowler: ball.bowler,
    batter: ball.batter,
    runsOffBat: ball.runs,
    extras: ball.extras,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    dismissal: ball.dismissal,
    innings: ball.innings,
  });

  const res = await llmPool.generate({
    task: 'commentary',
    systemPrompt,
    userPrompt,
    maxTokens: 70,
    temperature: 0.7,
  });

  if (!res) return;
  const cleaned = res.text.replace(/^["']|["']$/g, '').trim();
  if (!verifyCommentaryMatchesBall(ball, cleaned)) return;

  const source = `${res.provider}:${res.model}`;
  try {
    await pool.query(
      'UPDATE balls SET commentary = $3, commentary_source = $4 WHERE match_id = $1 AND seq = $2',
      [ball.matchId, ball.seq, cleaned, source],
    );
    onUpdate({
      type: 'commentary',
      matchId: ball.matchId,
      seq: ball.seq,
      commentary: cleaned,
      source,
    });
  } catch (err) {
    console.error('[commentary] DB update failed:', err instanceof Error ? err.message : err);
  }
}
