import React, { useState } from 'react';
import { Download, WifiOff, RefreshCw, Share } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { Button, Modal } from '../ui/Primitives';

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 min-h-[36px] cursor-pointer"
      >
        <Download className="h-3.5 w-3.5 text-emerald-700" />
        <span>{compact ? 'Install' : 'Install App'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 min-h-[36px] cursor-pointer"
        >
          <Share className="h-3.5 w-3.5 text-emerald-700" />
          <span>Install</span>
        </button>
        <Modal open={showIOSGuide} title="Install LeadTrack on iPhone / iPad" onClose={() => setShowIOSGuide(false)} maxWidth="max-w-sm">
          <ol className="space-y-2.5 text-sm text-slate-700 list-decimal list-inside">
            <li>Tap the <strong>Share</strong> button in Safari.</li>
            <li>Scroll and choose <strong>Add to Home Screen</strong>.</li>
            <li>Tap <strong>Add</strong> to launch LeadTrack full-screen.</li>
          </ol>
          <Button className="mt-5 w-full" onClick={() => setShowIOSGuide(false)}>
            Got it
          </Button>
        </Modal>
      </>
    );
  }

  return null;
};

export const OfflineBanner: React.FC<{ unsyncedCount: number; onOpenQueue: () => void }> = ({
  unsyncedCount,
  onOpenQueue,
}) => {
  const isOnline = useOnlineStatus();
  if (isOnline && unsyncedCount === 0) return null;

  return (
    <div
      role="status"
      className={`flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs font-medium ${
        !isOnline ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-emerald-200 bg-emerald-50 text-emerald-950'
      }`}
    >
      <div className="flex items-center gap-2">
        {!isOnline ? <WifiOff className="h-4 w-4 text-amber-700 shrink-0" /> : <RefreshCw className="h-4 w-4 text-emerald-700 shrink-0" />}
        <span>
          {!isOnline
            ? 'Offline mode — new leads save safely to your device and sync once you reconnect.'
            : `${unsyncedCount} offline lead(s) queued for synchronization.`}
        </span>
      </div>
      {unsyncedCount > 0 && (
        <button
          type="button"
          onClick={onOpenQueue}
          className="underline font-semibold whitespace-nowrap cursor-pointer"
        >
          Open Offline Queue ({unsyncedCount})
        </button>
      )}
    </div>
  );
};

export const SWUpdateBanner: React.FC<{ visible: boolean; onReload: () => void; onDismiss: () => void }> = ({
  visible,
  onReload,
  onDismiss,
}) => {
  if (!visible) return null;
  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[95] flex items-center gap-3 rounded-lg border border-slate-700 bg-[#0F172A] px-4 py-2.5 text-xs text-white shadow-lg max-w-[92vw]">
      <span>A new version of LeadTrack is ready. Unsynced leads are preserved.</span>
      <button type="button" onClick={onReload} className="rounded bg-emerald-600 px-2.5 py-1 font-semibold hover:bg-emerald-500 whitespace-nowrap cursor-pointer">
        Update
      </button>
      <button type="button" onClick={onDismiss} className="text-slate-300 hover:text-white whitespace-nowrap cursor-pointer">
        Later
      </button>
    </div>
  );
};
