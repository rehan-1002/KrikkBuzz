import { useEffect, useState } from 'react';
import { Bell, BellRing, Download, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface Props {
  pushSubscribed: boolean;
  onEnablePush: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function InstallHud({ pushSubscribed, onEnablePush, onToast }: Props) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem('kb_hud_dismissed') === '1');
  const [busyPush, setBusyPush] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (standalone) setIsInstalled(true);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      onToast('Krikbuzz added to your home screen!');
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (dismissed || (isInstalled && pushSubscribed)) return null;

  const handleInstall = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
      }
      setDeferredPrompt(null);
      return;
    }
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    onToast(
      isIos
        ? 'On iPhone: tap Share → Add to Home Screen'
        : 'Open browser menu (⋮) → Install Krikbuzz app',
    );
  };

  const handlePush = async () => {
    setBusyPush(true);
    try {
      await onEnablePush();
    } finally {
      setBusyPush(false);
    }
  };

  return (
    <aside
      aria-label="Install app and enable live alerts"
      className="fixed bottom-20 right-3 z-40 w-[238px] rounded-2xl border border-brand-cyan/50 bg-brand-indigo/95 p-3 text-white shadow-2xl shadow-brand-indigo/30 backdrop-blur-md lg:bottom-5 lg:right-5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <img src="/logo.jpg" alt="Krikbuzz" className="h-7 w-7 rounded-lg object-cover ring-1 ring-white/30" />
          <div>
            <p className="text-xs font-extrabold leading-tight">Krikbuzz Live HUD</p>
            <p className="text-[9px] font-medium text-brand-ice">4 · 6 · Wicket lock-screen alerts</p>
          </div>
        </div>
        <button
          onClick={() => {
            setDismissed(true);
            sessionStorage.setItem('kb_hud_dismissed', '1');
          }}
          aria-label="Dismiss HUD"
          className="rounded-lg p-0.5 text-brand-ice/80 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-2.5 flex flex-col gap-1.5">
        {!isInstalled && (
          <button
            onClick={() => void handleInstall()}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-[11px] font-bold text-brand-indigo transition hover:bg-brand-ice"
          >
            <Download className="h-3.5 w-3.5" /> Add to Home Screen
          </button>
        )}

        <button
          disabled={pushSubscribed || busyPush}
          onClick={() => void handlePush()}
          className={`flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
            pushSubscribed
              ? 'bg-emerald-500/20 text-emerald-200'
              : 'bg-brand-cobalt text-white hover:bg-brand-cyan hover:text-brand-indigo'
          }`}
        >
          {pushSubscribed ? <BellRing className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
          {pushSubscribed ? 'Alerts On (4 · 6 · W)' : busyPush ? 'Enabling…' : 'Enable Notifications'}
        </button>
      </div>
    </aside>
  );
}
