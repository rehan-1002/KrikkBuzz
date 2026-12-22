import { useState } from 'react';
import { X, Zap, Pause, Play, RotateCcw } from 'lucide-react';

interface Props {
  open: boolean;
  apiBase: string;
  token: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export function AdminDrawer({ open, apiBase, token, onClose, onToast }: Props) {
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const trigger = async (action: string) => {
    setBusy(true);
    try {
      const res = await fetch(`${apiBase}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast(data.error || `Simulate failed (${res.status})`);
        return;
      }
      onToast(`Admin action "${action}" executed!`);
    } catch {
      onToast('Network error calling simulator');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-brand-indigo/40 p-4 backdrop-blur-sm sm:items-center">
      <div className="w-full max-w-md rounded-3xl border border-surface-border bg-white p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Zap className="h-5 w-5 text-brand-cobalt" />
            <h2 className="text-base font-extrabold text-brand-indigo">Admin Match Simulator</h2>
          </div>
          <button onClick={onClose} className="rounded-full p-1.5 text-ink-muted hover:bg-surface-canvas">
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-1 text-xs text-ink-muted">
          Protected server-side by <span className="font-mono font-bold">requireRole('admin')</span>. Trigger events live:
        </p>

        <div className="mt-4 grid grid-cols-3 gap-2">
          {[
            ['dot', 'Dot (0)', 'bg-slate-100 text-ink-primary'],
            ['one', 'Single (1)', 'bg-brand-ice/40 text-brand-indigo'],
            ['four', 'FOUR (4)', 'bg-brand-cobalt text-white'],
            ['six', 'SIX (6)', 'bg-amber-600 text-white'],
            ['wicket', 'WICKET!', 'bg-rose-600 text-white'],
            ['wide', 'Wide (+1)', 'bg-sky-100 text-brand-indigo'],
          ].map(([action, label, cls]) => (
            <button
              key={action}
              disabled={busy}
              onClick={() => void trigger(action)}
              className={`rounded-xl py-2.5 text-xs font-bold shadow-sm transition active:scale-95 disabled:opacity-50 ${cls}`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-3 flex gap-2">
          <button
            disabled={busy}
            onClick={() => void trigger('pause')}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-surface-border bg-surface-card py-2 text-xs font-bold text-ink-primary hover:bg-surface-canvas"
          >
            <Pause className="h-3.5 w-3.5" /> Pause
          </button>
          <button
            disabled={busy}
            onClick={() => void trigger('resume')}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-surface-border bg-surface-card py-2 text-xs font-bold text-ink-primary hover:bg-surface-canvas"
          >
            <Play className="h-3.5 w-3.5" /> Resume
          </button>
          <button
            disabled={busy}
            onClick={() => void trigger('reset')}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 py-2 text-xs font-bold text-rose-600 hover:bg-rose-100"
          >
            <RotateCcw className="h-3.5 w-3.5" /> New Loop
          </button>
        </div>
      </div>
    </div>
  );
}
