import { env } from '../config/env.js';

export type LlmProvider = 'gemini' | 'deepseek' | 'cohere';
export type LlmTask = 'commentary' | 'ask' | 'moderation';

export interface LlmSlot {
  id: string;
  provider: LlmProvider;
  model: string;
  apiKey: string;
  cooldownUntil: number;
  consecutive429s: number;
  quarantined: boolean;
  lastUsedAt: number;
  inFlight: number;
  requestCount: number;
  errorCount: number;
  totalLatencyMs: number;
}

export interface LlmGenerateOptions {
  task: LlmTask;
  systemPrompt: string;
  userPrompt: string;
  timeoutMs?: number;
  totalBudgetMs?: number;
  maxTokens?: number;
  temperature?: number;
}

export interface LlmResult {
  text: string;
  provider: LlmProvider;
  model: string;
  latencyMs: number;
}

const DEFAULT_TIMEOUTS: Record<LlmTask, number> = {
  commentary: 3500,
  moderation: 3000,
  ask: 8500,
};

const DEFAULT_BUDGETS: Record<LlmTask, number> = {
  commentary: 6000,
  moderation: 5000,
  ask: 18000,
};

function parseList(raw: string): string[] {
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs > 0) return Math.min(secs * 1000, 30 * 60_000);
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs) && dateMs > Date.now()) return Math.min(dateMs - Date.now(), 30 * 60_000);
  return null;
}

function looksLikeDailyQuota(body: string): boolean {
  const lower = body.toLowerCase();
  return (
    lower.includes('daily') ||
    lower.includes('quota exceeded') ||
    lower.includes('insufficient_quota') ||
    lower.includes('insufficient balance') ||
    lower.includes('credits') ||
    lower.includes('billing')
  );
}

export function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

export class LlmPool {
  private slots: LlmSlot[] = [];
  private cursors: Record<LlmTask, number> = { commentary: 0, ask: 0, moderation: 0 };
  private cooldownMs: number;
  private minGapMs: number;
  private fetchImpl: typeof fetch;
  public total429s = 0;
  public fallbackHits = 0;
  public totalCalls = 0;

  constructor(options?: {
    slots?: Array<{ provider: LlmProvider; model: string; apiKey: string }>;
    cooldownMs?: number;
    minGapMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    this.cooldownMs = options?.cooldownMs ?? env.LLM_COOLDOWN_MS;
    this.minGapMs = options?.minGapMs ?? env.LLM_MIN_GAP_MS;
    this.fetchImpl = options?.fetchImpl ?? fetch;

    if (options?.slots) {
      for (const s of options.slots) this.registerSlot(s.provider, s.model, s.apiKey);
    } else {
      this.registerProvider('gemini', parseList(env.GEMINI_MODELS), parseList(env.GEMINI_API_KEYS));
      this.registerProvider('deepseek', parseList(env.DEEPSEEK_MODELS), parseList(env.DEEPSEEK_API_KEYS));
      this.registerProvider('cohere', parseList(env.COHERE_MODELS), parseList(env.COHERE_API_KEYS));
    }
  }

  private registerProvider(provider: LlmProvider, models: string[], keys: string[]): void {
    for (const model of models) {
      for (const apiKey of keys) {
        this.registerSlot(provider, model, apiKey);
      }
    }
  }

  private registerSlot(provider: LlmProvider, model: string, apiKey: string): void {
    const idx = this.slots.length;
    this.slots.push({
      id: `${provider}:${model}:#${idx + 1}`,
      provider,
      model,
      apiKey,
      cooldownUntil: 0,
      consecutive429s: 0,
      quarantined: false,
      lastUsedAt: 0,
      inFlight: 0,
      requestCount: 0,
      errorCount: 0,
      totalLatencyMs: 0,
    });
  }

  private pickSlot(task: LlmTask, tried: Set<string>, now: number): LlmSlot | null {
    if (this.slots.length === 0) return null;
    const len = this.slots.length;
    const start = this.cursors[task] % len;

    // Pass 1: healthy, not cooling, rested past minGapMs, under concurrency cap
    for (let offset = 0; offset < len; offset++) {
      const idx = (start + offset) % len;
      const slot = this.slots[idx];
      if (tried.has(slot.id) || slot.quarantined || slot.cooldownUntil > now) continue;
      if (slot.inFlight >= 2) continue;
      if (now - slot.lastUsedAt < this.minGapMs) continue;
      this.cursors[task] = (idx + 1) % len;
      return slot;
    }

    // Pass 2: healthy, not cooling, even if within minGapMs (when under load)
    for (let offset = 0; offset < len; offset++) {
      const idx = (start + offset) % len;
      const slot = this.slots[idx];
      if (tried.has(slot.id) || slot.quarantined || slot.cooldownUntil > now) continue;
      if (slot.inFlight >= 2) continue;
      this.cursors[task] = (idx + 1) % len;
      return slot;
    }

    return null;
  }

  private markCooldown(slot: LlmSlot, ms: number, is429: boolean): void {
    if (is429) {
      slot.consecutive429s += 1;
      this.total429s += 1;
    }
    slot.errorCount += 1;
    slot.cooldownUntil = Date.now() + ms;
  }

  private async callSlot(slot: LlmSlot, opts: LlmGenerateOptions, timeoutMs: number): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const maxTokens = opts.maxTokens ?? 220;
    const temperature = opts.temperature ?? 0.4;

    try {
      let res: Response;
      if (slot.provider === 'gemini') {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(slot.model)}:generateContent?key=${encodeURIComponent(slot.apiKey)}`;
        res = await this.fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: opts.systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: opts.userPrompt }] }],
            generationConfig: { maxOutputTokens: maxTokens, temperature },
          }),
        });
      } else if (slot.provider === 'deepseek') {
        res = await this.fetchImpl('https://api.deepseek.com/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${slot.apiKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: slot.model,
            messages: [
              { role: 'system', content: opts.systemPrompt },
              { role: 'user', content: opts.userPrompt },
            ],
            max_tokens: maxTokens,
            temperature,
          }),
        });
      } else {
        // Cohere v2 Chat API
        res = await this.fetchImpl('https://api.cohere.com/v2/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${slot.apiKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: slot.model,
            messages: [
              { role: 'system', content: opts.systemPrompt },
              { role: 'user', content: opts.userPrompt },
            ],
            max_tokens: maxTokens,
            temperature,
          }),
        });
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (res.status === 401 || res.status === 403) {
          slot.quarantined = true;
          slot.errorCount += 1;
          throw new Error(`QUARANTINED:${res.status}`);
        }
        if (res.status === 429) {
          const retryMs = parseRetryAfterMs(res.headers.get('retry-after'));
          const benchMs = retryMs
            ?? (looksLikeDailyQuota(errBody)
              ? 20 * 60_000
              : Math.min(this.cooldownMs * Math.pow(2, slot.consecutive429s), 180_000));
          this.markCooldown(slot, benchMs, true);
          throw new Error(`RATE_LIMIT:429`);
        }
        this.markCooldown(slot, Math.min(15_000, this.cooldownMs), false);
        throw new Error(`HTTP_${res.status}`);
      }

      const data = (await res.json()) as Record<string, unknown>;
      let text = '';
      if (slot.provider === 'gemini') {
        const candidates = data.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined;
        text = candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      } else if (slot.provider === 'deepseek') {
        const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
        text = choices?.[0]?.message?.content ?? '';
      } else {
        const msg = data.message as { content?: Array<{ text?: string }> } | undefined;
        text = msg?.content?.[0]?.text ?? '';
      }

      const clean = text.trim();
      if (!clean) {
        throw new Error('EMPTY_RESPONSE');
      }
      slot.consecutive429s = 0;
      return clean;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        this.markCooldown(slot, 20_000, false);
        throw new Error('TIMEOUT');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async generate(opts: LlmGenerateOptions): Promise<LlmResult | null> {
    this.totalCalls += 1;
    if (this.slots.length === 0) {
      this.fallbackHits += 1;
      return null;
    }

    const tried = new Set<string>();
    const deadline = Date.now() + (opts.totalBudgetMs ?? DEFAULT_BUDGETS[opts.task]);
    const perAttempt = opts.timeoutMs ?? DEFAULT_TIMEOUTS[opts.task];

    while (tried.size < this.slots.length && Date.now() < deadline) {
      const slot = this.pickSlot(opts.task, tried, Date.now());
      if (!slot) break;
      tried.add(slot.id);

      const remaining = deadline - Date.now();
      if (remaining < 500) break;

      slot.lastUsedAt = Date.now();
      slot.inFlight += 1;
      slot.requestCount += 1;
      const start = performance.now();

      try {
        const text = await this.callSlot(slot, opts, Math.min(perAttempt, remaining));
        const latencyMs = Math.round(performance.now() - start);
        slot.totalLatencyMs += latencyMs;
        return { text, provider: slot.provider, model: slot.model, latencyMs };
      } catch {
        // Already cooled/quarantined inside callSlot — fail over silently to next slot
      } finally {
        slot.inFlight = Math.max(0, slot.inFlight - 1);
      }
    }

    this.fallbackHits += 1;
    return null;
  }

  getSanitizedStats() {
    const now = Date.now();
    const healthy = this.slots.filter((s) => !s.quarantined && s.cooldownUntil <= now).length;
    const cooling = this.slots.filter((s) => !s.quarantined && s.cooldownUntil > now).length;
    const quarantined = this.slots.filter((s) => s.quarantined).length;

    const providers: Record<string, { slots: number; healthy: number; cooling: number; avgLatencyMs: number }> = {};
    for (const s of this.slots) {
      if (!providers[s.provider]) {
        providers[s.provider] = { slots: 0, healthy: 0, cooling: 0, avgLatencyMs: 0 };
      }
      const p = providers[s.provider];
      p.slots += 1;
      if (!s.quarantined && s.cooldownUntil <= now) p.healthy += 1;
      if (!s.quarantined && s.cooldownUntil > now) p.cooling += 1;
    }
    for (const pName of Object.keys(providers)) {
      const pSlots = this.slots.filter((s) => s.provider === pName);
      const totalReq = pSlots.reduce((a, s) => a + s.requestCount, 0);
      const totalLat = pSlots.reduce((a, s) => a + s.totalLatencyMs, 0);
      providers[pName].avgLatencyMs = totalReq > 0 ? Math.round(totalLat / totalReq) : 0;
    }

    // Never expose API keys or prefixes!
    return {
      totalSlots: this.slots.length,
      healthySlots: healthy,
      coolingSlots: cooling,
      quarantinedSlots: quarantined,
      totalCalls: this.totalCalls,
      total429s: this.total429s,
      fallbackHits: this.fallbackHits,
      cooldownMs: this.cooldownMs,
      providers,
    };
  }
}

export const llmPool = new LlmPool();
