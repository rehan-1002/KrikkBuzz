import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send, ShieldAlert, Sparkles, Star } from 'lucide-react';
import type { AuthUser, ChatMessage, GiftEvent } from '../types';

interface Props {
  apiBase: string;
  token: string | null;
  user: AuthUser | null;
  incomingMessages: ChatMessage[];
  pinnedGift: GiftEvent | null;
  onRequireAuth: () => void;
  onToast: (msg: string) => void;
}

const GIFTS = [
  { id: 'clap', label: 'Clap', emoji: '👏', cost: 5 },
  { id: 'six', label: 'Six', emoji: '🏏', cost: 20 },
  { id: 'fire', label: 'Fire', emoji: '🔥', cost: 50 },
  { id: 'trophy', label: 'Cup', emoji: '🏆', cost: 100 },
] as const;

export function ChatView({ apiBase, token, user, incomingMessages, pinnedGift, onRequireAuth, onToast }: Props) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [modNotice, setModNotice] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [starBalance, setStarBalance] = useState<number | null>(null);
  const [giftBusy, setGiftBusy] = useState(false);
  const listEndRef = useRef<HTMLDivElement>(null);

  const fetchWallet = async () => {
    if (!token) {
      setStarBalance(null);
      return;
    }
    try {
      const res = await fetch(`${apiBase}/api/wallet`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      setStarBalance(Number(data.balance ?? 0));
    } catch {
      // ignore offline
    }
  };

  useEffect(() => {
    void fetchWallet();
  }, [token]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [incomingMessages.length]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setTimeout(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldownSec]);

  const topUpDemoStars = async () => {
    if (!token) {
      onRequireAuth();
      return;
    }
    try {
      const res = await fetch(`${apiBase}/api/wallet/topup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ packId: 'starter', idempotencyKey: `ui-${Date.now()}` }),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast(data.error || 'Top-up failed');
        return;
      }
      setStarBalance(Number(data.balance));
      onToast('+100 Demo Stars added to wallet!');
    } catch {
      onToast('Network error adding Demo Stars');
    }
  };

  const sendGift = async (giftId: 'clap' | 'six' | 'fire' | 'trophy') => {
    if (!token) {
      onRequireAuth();
      return;
    }
    setGiftBusy(true);
    try {
      const res = await fetch(`${apiBase}/api/matches/demo/gifts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ giftId, message: text.trim().slice(0, 80) || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast(data.error || 'Could not send gift');
        return;
      }
      setStarBalance(Number(data.balance));
      setText('');
    } catch {
      onToast('Network error sending gift');
    } finally {
      setGiftBusy(false);
    }
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) {
      onRequireAuth();
      return;
    }
    const clean = text.trim();
    if (!clean) return;

    setSending(true);
    setModNotice(null);
    try {
      const res = await fetch(`${apiBase}/api/matches/demo/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ text: clean }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.moderated) {
          setModNotice(`Blocked by AI Moderator (${data.source}): ${data.error}`);
        } else if (res.status === 429) {
          onToast(data.error || 'Slow down — 1 msg / 2s limit');
          setCooldownSec(2);
        } else {
          onToast(data.error || `Chat error (${res.status})`);
        }
        return;
      }
      setText('');
      setCooldownSec(2);
    } catch {
      onToast('Network error sending message');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col rounded-2xl border border-surface-border bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-surface-border bg-surface-card px-4 py-2.5">
        <span className="font-mono text-[11px] font-bold text-brand-indigo">LIVE FAN CHAT</span>
        <div className="flex items-center gap-1.5">
          {starBalance !== null && (
            <button
              onClick={() => void topUpDemoStars()}
              title="Add +100 free Demo Stars"
              className="flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-mono text-[9px] font-bold text-amber-700 hover:bg-amber-200"
            >
              <Star className="h-2.5 w-2.5 fill-amber-500 text-amber-500" /> {starBalance} · +100
            </button>
          )}
          <span className="flex items-center gap-1 rounded-full bg-brand-ice/40 px-2 py-0.5 font-mono text-[9px] font-bold text-brand-indigo">
            <Sparkles className="h-2.5 w-2.5" /> AI Mod
          </span>
        </div>
      </div>

      {/* Pinned Gift Banner */}
      {pinnedGift && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3.5 py-2">
          <div className="min-w-0 text-[11px]">
            <span className="font-bold text-amber-700">
              {pinnedGift.emoji} {pinnedGift.userName} sent {pinnedGift.giftLabel}
            </span>
            {pinnedGift.message && (
              <span className="ml-1.5 font-medium text-ink-primary">“{pinnedGift.message}”</span>
            )}
          </div>
          <span className="shrink-0 font-mono text-[10px] font-bold text-amber-700">
            {pinnedGift.starsSpent} ★
          </span>
        </div>
      )}

      {/* Messages */}
      <div className="max-h-[380px] min-h-[240px] space-y-2 overflow-y-auto bg-surface-canvas/60 p-3">
        {incomingMessages.length === 0 ? (
          <p className="py-12 text-center text-xs text-ink-muted">
            No messages yet. Cheer your team — quality msgs earn <span className="font-mono font-bold text-emerald-700">+1 pt</span>!
          </p>
        ) : (
          incomingMessages.map((m) => {
            const isMe = user && m.userName === user.name;
            return (
              <div
                key={m.id}
                className={`rounded-xl border px-3 py-2 ${
                  isMe ? 'border-brand-cyan/60 bg-sky-50' : 'border-surface-border bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-[11px] font-bold ${isMe ? 'text-brand-cobalt' : 'text-brand-indigo'}`}>
                    {isMe ? `${m.userName} (You)` : m.userName}
                  </span>
                  {m.engagementPoints > 0 && (
                    <span className="font-mono text-[9px] font-bold text-emerald-700">+{m.engagementPoints} pt</span>
                  )}
                </div>
                <p className="mt-0.5 text-xs font-medium text-ink-primary">{m.text}</p>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {/* Moderation feedback */}
      {modNotice && (
        <div className="flex items-center gap-2 border-t border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{modNotice}</span>
        </div>
      )}

      {/* Demo Gift Tray */}
      <div className="border-t border-surface-border bg-surface-card/70 px-2.5 py-2">
        <div className="grid grid-cols-4 gap-1.5">
          {GIFTS.map((g) => (
            <button
              key={g.id}
              type="button"
              disabled={giftBusy}
              onClick={() => void sendGift(g.id)}
              className="flex flex-col items-center rounded-xl border border-amber-200/80 bg-white py-1.5 transition hover:bg-amber-50 active:scale-95 disabled:opacity-50"
            >
              <span className="text-[11px] font-bold text-ink-primary">{g.emoji} {g.label}</span>
              <span className="font-mono text-[9px] font-bold text-amber-600">{g.cost} ★</span>
            </button>
          ))}
        </div>
      </div>

      {/* Composer */}
      <form onSubmit={send} className="flex items-center gap-2 border-t border-surface-border p-2.5">
        <input
          value={text}
          maxLength={280}
          onChange={(e) => setText(e.target.value)}
          placeholder={token ? 'Message live fans… (1 msg / 2s)' : 'Sign in to join fan chat…'}
          className="min-w-0 flex-1 rounded-xl border border-surface-border bg-surface-canvas px-3 py-2 text-xs outline-none focus:border-brand-cobalt"
        />
        <button
          disabled={sending || cooldownSec > 0}
          type="submit"
          className="flex items-center gap-1 rounded-xl bg-brand-cobalt px-3 py-2 text-xs font-bold text-white transition hover:bg-brand-indigo disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          {cooldownSec > 0 ? `${cooldownSec}s` : 'Send'}
        </button>
      </form>
    </div>
  );
}
