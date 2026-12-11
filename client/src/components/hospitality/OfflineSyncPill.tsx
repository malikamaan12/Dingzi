import { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import {
  flushOfflineQueue,
  subscribeOfflineQueue,
  type OfflineQueueSnapshot,
} from '@/lib/offlineQueue';

export function OfflineSyncPill() {
  const { toast } = useToast();
  const [snap, setSnap] = useState<OfflineQueueSnapshot>({
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    syncing: false,
    pendingCount: 0,
    ops: [],
    lastSyncedAt: null,
  });

  useEffect(() => {
    return subscribeOfflineQueue(setSnap);
  }, []);

  if (snap.online && snap.pendingCount === 0 && !snap.syncing) {
    return null;
  }

  const handleManualSync = async () => {
    const res = await flushOfflineQueue();
    if (res.synced > 0 || res.discarded > 0) {
      toast({
        title: `Synced ${res.synced} queued action(s)`,
        description:
          res.discarded > 0
            ? `${res.discarded} already-completed action(s) were skipped.`
            : undefined,
      });
    } else if (res.remaining > 0) {
      toast({
        title: 'Still waiting for connection',
        description: `${res.remaining} action(s) safely saved locally and will auto-sync on reconnect.`,
        variant: 'destructive',
      });
    }
  };

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={snap.syncing || !snap.online}
      onClick={handleManualSync}
      role="status"
      aria-live="polite"
      data-testid="button-offline-sync-pill"
      className={`min-h-10 rounded-full px-3 gap-1.5 text-xs font-semibold cursor-pointer ${
        !snap.online
          ? 'border-destructive/40 bg-destructive/10 text-destructive'
          : 'border-[#6236FF]/35 bg-[#EFEAFF] text-[#4B1FE0] dark:bg-[#241E42] dark:text-[#C4B5FD]'
      }`}
    >
      {!snap.online ? (
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
      ) : snap.syncing ? (
        <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
      ) : (
        <CloudOff className="w-3.5 h-3.5 shrink-0" />
      )}
      <span>
        {!snap.online
          ? snap.pendingCount > 0
            ? `Offline · ${snap.pendingCount} queued`
            : 'Offline mode'
          : snap.syncing
            ? 'Syncing…'
            : `Sync ${snap.pendingCount} queued`}
      </span>
    </Button>
  );
}
