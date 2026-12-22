import { useState, type FormEvent } from 'react';
import { X, ShieldCheck } from 'lucide-react';
import type { AuthUser } from '../types';

interface Props {
  open: boolean;
  apiBase: string;
  onClose: () => void;
  onAuth: (token: string, user: AuthUser) => void;
}

export function AuthModal({ open, apiBase, onClose, onAuth }: Props) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const body = mode === 'login' ? { email, password } : { name, email, password };
      const res = await fetch(`${apiBase}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed');
        return;
      }
      onAuth(data.token, data.user);
      setName('');
      setEmail('');
      setPassword('');
      onClose();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-indigo/40 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-3xl border border-surface-border bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-brand-cobalt" />
            <h2 className="text-lg font-extrabold text-brand-indigo">
              {mode === 'login' ? 'Sign in to Krikbuzz' : 'Create Fan Account'}
            </h2>
          </div>
          <button onClick={onClose} className="rounded-full p-1.5 text-ink-muted hover:bg-surface-canvas">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex rounded-xl bg-surface-canvas p-1">
          {(['login', 'signup'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition ${
                mode === m ? 'bg-white text-brand-indigo shadow-sm' : 'text-ink-muted'
              }`}
            >
              {m === 'login' ? 'Login' : 'Sign Up'}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="mt-4 space-y-3">
          {mode === 'signup' && (
            <input
              required
              minLength={2}
              placeholder="Display Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-surface-border bg-surface-card px-3.5 py-2.5 text-sm outline-none focus:border-brand-cobalt"
            />
          )}
          <input
            required
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-xl border border-surface-border bg-surface-card px-3.5 py-2.5 text-sm outline-none focus:border-brand-cobalt"
          />
          <input
            required
            type="password"
            minLength={6}
            placeholder="Password (min 6 chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-xl border border-surface-border bg-surface-card px-3.5 py-2.5 text-sm outline-none focus:border-brand-cobalt"
          />

          {error && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-600">{error}</p>
          )}

          <button
            disabled={loading}
            type="submit"
            className="w-full rounded-xl bg-brand-cobalt py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-brand-indigo disabled:opacity-60"
          >
            {loading ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Join & Get 100 Demo Stars'}
          </button>
        </form>

        <p className="mt-3 text-center text-[11px] text-ink-muted">
          HS256 JWT Bearer auth · New accounts start as <span className="font-mono font-bold">user</span>
        </p>
      </div>
    </div>
  );
}
