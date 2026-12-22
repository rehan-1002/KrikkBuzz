import { useState, type FormEvent } from 'react';
import { Sparkles, CheckCircle2, Mic, Send, Volume2 } from 'lucide-react';

interface QAItem {
  id: string;
  question: string;
  answer: string;
  groundedAtSeq: number;
  provider: string;
  cached?: boolean;
  suggestions?: string[];
}

interface Props {
  apiBase: string;
  token: string | null;
  lastSeq: number;
  onToast: (msg: string) => void;
}

const QUICK_PROMPTS = [
  'Best economy?',
  'Last 6 balls?',
  'Current run rate?',
  'Top scorer?',
  'Biggest over?',
  'Win probability?',
];

function detectSpeechLang(text: string): string {
  if (/[\u0900-\u097F]/.test(text)) return 'hi-IN'; // Devanagari (Hindi / Marathi)
  if (/[\u0980-\u09FF]/.test(text)) return 'bn-IN'; // Bengali
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta-IN'; // Tamil
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te-IN'; // Telugu
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn-IN'; // Kannada
  return 'en-IN';
}

export function AskAiView({ apiBase, token, lastSeq, onToast }: Props) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [history, setHistory] = useState<QAItem[]>([]);

  const speak = (text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = detectSpeechLang(text);
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  };

  const startVoice = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      onToast('Voice input not supported in this browser (try Chrome/Edge)');
      return;
    }
    try {
      const rec = new SR();
      rec.lang = navigator.language || 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      setListening(true);
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setQuestion(transcript);
          void ask(transcript, true);
        }
      };
      rec.onerror = () => {
        setListening(false);
        onToast('Could not capture voice — please try again');
      };
      rec.onend = () => setListening(false);
      rec.start();
    } catch {
      setListening(false);
      onToast('Microphone permission denied');
    }
  };

  const ask = async (rawQ: string, autoSpeak = false) => {
    const q = rawQ.trim();
    if (!q || loading) return;
    setLoading(true);
    setQuestion('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch(`${apiBase}/api/matches/demo/ask`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ question: q, language: 'auto' }),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast(data.error || `Ask AI failed (${res.status})`);
        return;
      }
      const answerText = String(data.answer ?? '');
      setHistory((prev) => [
        {
          id: `${Date.now()}`,
          question: q,
          answer: answerText,
          groundedAtSeq: data.groundedAtSeq ?? lastSeq,
          provider: data.provider ?? 'live-stats',
          cached: Boolean(data.cached),
          suggestions: Array.isArray(data.suggestions) ? data.suggestions : undefined,
        },
        ...prev,
      ]);
      // Automatically speak back immediately in the detected language when asked via mic!
      if (autoSpeak && answerText) {
        speak(answerText);
      }
    } catch {
      onToast('Offline — reconnect to ask live AI questions');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(question, false);
  };

  return (
    <div className="space-y-3">
      {/* Header Card */}
      <div className="rounded-2xl bg-brand-indigo p-4 text-white shadow-md shadow-brand-indigo/10">
        <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wide text-brand-cyan">
          <Sparkles className="h-3.5 w-3.5" /> ASK THE MATCH
        </div>
        <p className="mt-1 text-xs text-white/90">
          Ask in any language by typing or tapping the mic — auto-replies in your language.
        </p>
      </div>

      {/* Quick Prompt Chips — balanced grid, no orphan wrap */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {QUICK_PROMPTS.map((qp) => (
          <button
            key={qp}
            disabled={loading}
            onClick={() => void ask(qp)}
            className="truncate rounded-xl border border-brand-cobalt/30 bg-white px-3 py-2 text-center text-xs font-semibold text-brand-indigo shadow-sm transition hover:border-brand-cobalt hover:bg-brand-ice/25 active:scale-[0.98] disabled:opacity-50"
          >
            {qp}
          </button>
        ))}
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 rounded-2xl border border-brand-cobalt/50 bg-white p-2 shadow-sm transition focus-within:border-brand-cobalt focus-within:ring-2 focus-within:ring-brand-cyan/30"
      >
        <input
          value={question}
          maxLength={300}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask anything about this match…"
          className="min-w-0 flex-1 bg-transparent px-2.5 text-xs text-ink-primary placeholder:text-ink-muted/70 outline-none"
        />
        <button
          type="button"
          onClick={startVoice}
          title="Speak your question"
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition ${
            listening
              ? 'animate-pulse border-rose-500 bg-rose-600 text-white'
              : 'border-brand-cyan bg-brand-ice/30 text-brand-cobalt hover:bg-brand-ice/60'
          }`}
        >
          <Mic className="h-4 w-4" />
        </button>
        <button
          disabled={loading || !question.trim()}
          type="submit"
          className="flex shrink-0 items-center gap-1.5 rounded-xl bg-brand-cobalt px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-brand-indigo disabled:bg-brand-ice/60 disabled:text-brand-indigo/50 disabled:shadow-none"
        >
          <Send className="h-3.5 w-3.5" />
          {loading ? '…' : 'Ask'}
        </button>
      </form>

      {/* Q&A Thread */}
      <div className="space-y-3 pt-1">
        {history.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-surface-border bg-white/80 p-5 text-center text-xs text-ink-muted">
            Tap a question above or ask anything about the match.
          </div>
        ) : (
          history.map((item) => (
            <div key={item.id} className="space-y-2 rounded-2xl border border-surface-border/80 bg-white/60 p-3">
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-md bg-brand-cobalt px-3.5 py-2 text-xs font-semibold text-white shadow-sm">
                  {item.question}
                </div>
              </div>
              <div className="rounded-2xl rounded-bl-md border border-brand-cyan/60 bg-white p-3.5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-brand-indigo">Krikbuzz AI</span>
                    <span className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[9px] font-bold text-emerald-700">
                      <CheckCircle2 className="h-2.5 w-2.5" />
                      Live stats
                    </span>
                  </div>
                  <button
                    onClick={() => speak(item.answer)}
                    title="Read aloud"
                    className="rounded-lg p-1 text-brand-cobalt transition hover:bg-brand-ice/30 hover:text-brand-indigo"
                  >
                    <Volume2 className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-primary">{item.answer}</p>
                {item.suggestions && item.suggestions.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {item.suggestions.map((sg) => (
                      <button
                        key={sg}
                        type="button"
                        disabled={loading}
                        onClick={() => void ask(sg, false)}
                        className="rounded-full border border-brand-cobalt/35 bg-brand-ice/25 px-2.5 py-1 text-[11px] font-semibold text-brand-indigo transition hover:border-brand-cobalt hover:bg-brand-ice/50 disabled:opacity-50"
                      >
                        {sg}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
