import React, { useState } from 'react';
import { RefreshCw, Trash2, AlertTriangle } from 'lucide-react';
import type { Profile } from '../types/database';
import type { DuplicateCheckResult, OfflineOutboxItem } from '../types/domain';
import { dataClient } from '../services/dataClient';
import { removeOutboxLead, saveOutboxLead } from '../lib/offlineDb';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { formatINR, formatISTDateTime } from '../lib/ist';
import { useToast } from '../hooks/useToast';
import { Button, EmptyState, Panel } from '../components/ui/Primitives';

export const OfflineQueuePage: React.FC<{
  viewer: Profile;
  outbox: OfflineOutboxItem[];
  onSynced: () => Promise<void>;
  onOutboxChanged: () => Promise<void>;
}> = ({ viewer, outbox, onSynced, onOutboxChanged }) => {
  const isOnline = useOnlineStatus();
  const { showToast } = useToast();
  const [syncing, setSyncing] = useState(false);

  const syncAll = async () => {
    if (!isOnline) {
      showToast('Reconnect to the internet to synchronize offline leads.', 'info');
      return;
    }
    setSyncing(true);
    let syncedCount = 0;
    let conflictCount = 0;

    for (const item of outbox) {
      if (item.sync_status === 'conflict') continue;
      try {
        await saveOutboxLead({ ...item, sync_status: 'syncing' });
        await dataClient.createLead(viewer, {
          ...item.payload,
          client_request_id: item.client_request_id,
        });
        await removeOutboxLead(item.client_request_id);
        syncedCount += 1;
      } catch (err) {
        const dupErr = err as Error & { duplicate?: DuplicateCheckResult };
        if (dupErr.duplicate?.exists) {
          conflictCount += 1;
          await saveOutboxLead({
            ...item,
            sync_status: 'conflict',
            conflict_info: dupErr.duplicate,
            error_message: dupErr.message,
          });
        } else {
          await saveOutboxLead({
            ...item,
            sync_status: 'error',
            error_message: dupErr.message || 'Sync error',
          });
        }
      }
    }

    await onOutboxChanged();
    await onSynced();
    setSyncing(false);

    if (syncedCount > 0) showToast(`Synced ${syncedCount} offline lead(s) exactly once.`, 'success');
    if (conflictCount > 0) showToast(`${conflictCount} duplicate conflict(s) require your review.`, 'error');
  };

  const discard = async (clientRequestId: string) => {
    await removeOutboxLead(clientRequestId);
    await onOutboxChanged();
    showToast('Offline draft removed.', 'info');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">Offline Sync Queue</h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Each offline lead carries a unique client ID so it syncs exactly once. Duplicate conflicts are surfaced here instead of dropped.
          </p>
        </div>
        {outbox.length > 0 && (
          <Button size="sm" disabled={syncing || !isOnline} onClick={() => void syncAll()}>
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing...' : 'Sync Now'}
          </Button>
        )}
      </div>

      {outbox.length === 0 ? (
        <EmptyState
          title="Offline queue is empty"
          description="Leads created while disconnected are stored safely in IndexedDB on this device until synced."
        />
      ) : (
        <div className="space-y-3">
          {outbox.map((item) => (
            <Panel key={item.client_request_id} className="p-4 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-[#0F172A]">{item.payload.customer_name}</div>
                  <div className="text-xs text-slate-600 tabular-nums mt-0.5">
                    {item.payload.mobile_number} · {item.payload.area} · {formatINR(item.payload.expected_annual_premium)}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                    ID: {item.client_request_id.slice(0, 12)}… · Saved {formatISTDateTime(item.created_at)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-xs font-bold uppercase ${
                      item.sync_status === 'conflict' || item.sync_status === 'error'
                        ? 'text-red-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {item.sync_status}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => void discard(item.client_request_id)} aria-label="Remove offline item">
                    <Trash2 className="h-4 w-4 text-red-600" />
                  </Button>
                </div>
              </div>

              {item.error_message && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
                  <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">{item.sync_status === 'conflict' ? 'Duplicate conflict — review required' : 'Sync error'}</p>
                    <p className="mt-0.5">{item.error_message}</p>
                  </div>
                </div>
              )}
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
};
