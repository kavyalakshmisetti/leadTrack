import React, { useState } from 'react';
import { RefreshCw, Trash2, AlertTriangle, ShieldAlert, CheckCircle2 } from 'lucide-react';
import type { Profile } from '../types/database';
import type { OfflineOutboxItem } from '../types/domain';
import { dataClient } from '../services/dataClient';
import { removeOutboxLead, saveOutboxLead } from '../lib/offlineDb';
import { filterOutboxForViewer, syncOutboxBatch } from '../lib/syncEngine';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { formatINR, formatISTDateTime } from '../lib/ist';
import { useToast } from '../hooks/useToast';
import { Button, EmptyState, Panel } from '../components/ui/Primitives';

const STATUS_STYLES: Record<OfflineOutboxItem['sync_status'], string> = {
  pending: 'text-amber-700',
  syncing: 'text-blue-700',
  conflict: 'text-red-700',
  error: 'text-red-700',
};

const STATUS_LABELS: Record<OfflineOutboxItem['sync_status'], string> = {
  pending: 'Pending sync',
  syncing: 'Syncing...',
  conflict: 'Duplicate conflict',
  error: 'Sync error',
};

export const OfflineQueuePage: React.FC<{
  viewer: Profile;
  outbox: OfflineOutboxItem[];
  onSynced: () => Promise<void>;
  onOutboxChanged: () => Promise<void>;
}> = ({ viewer, outbox, onSynced, onOutboxChanged }) => {
  const isOnline = useOnlineStatus();
  const { showToast } = useToast();
  const [syncing, setSyncing] = useState(false);

  const ownedOutbox = filterOutboxForViewer(outbox, viewer.id);
  const pendingCount = ownedOutbox.filter((i) => i.sync_status === 'pending').length;
  const errorCount = ownedOutbox.filter((i) => i.sync_status === 'error').length;
  const conflictCount = ownedOutbox.filter((i) => i.sync_status === 'conflict').length;
  const syncableCount = pendingCount + errorCount;

  const runSync = async (onlyId?: string) => {
    if (!isOnline) {
      showToast('Reconnect to the internet to synchronize offline leads.', 'info');
      return;
    }
    setSyncing(true);
    try {
      const res = await syncOutboxBatch(
        viewer.id,
        ownedOutbox,
        {
          createLead: (payload) => dataClient.createLead(viewer, payload),
          saveItem: saveOutboxLead,
          removeItem: removeOutboxLead,
        },
        { includeErrors: true, onlyId }
      );

      if (res.wasLocked) {
        showToast('A sync is already running. Please wait a moment.', 'info');
        return;
      }

      await onOutboxChanged();
      await onSynced();

      const totalSuccess = res.syncedCount + res.alreadySyncedCount;
      if (totalSuccess > 0) {
        showToast(
          res.alreadySyncedCount > 0
            ? `Synced ${totalSuccess} lead(s) (${res.alreadySyncedCount} already synced previously — no duplicate created).`
            : `Synced ${res.syncedCount} offline lead(s) exactly once.`,
          'success'
        );
      }
      if (res.conflictCount > 0) {
        showToast(`${res.conflictCount} duplicate conflict(s) require your review.`, 'error');
      }
      if (res.errorCount > 0) {
        showToast(`${res.errorCount} lead(s) failed to sync and remain queued safely.`, 'error');
      }
    } finally {
      setSyncing(false);
    }
  };

  const discard = async (clientRequestId: string) => {
    await removeOutboxLead(clientRequestId);
    await onOutboxChanged();
    showToast('Offline draft removed from this device.', 'info');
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
        {syncableCount > 0 && (
          <Button size="sm" disabled={syncing || !isOnline} onClick={() => void runSync()}>
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing...' : `Sync Now (${syncableCount})`}
          </Button>
        )}
      </div>

      {ownedOutbox.length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          <Panel className="p-3.5">
            <div className="text-[11px] font-medium text-slate-500">Pending</div>
            <div className="mt-1 text-xl font-bold tabular-nums text-amber-700">{pendingCount}</div>
          </Panel>
          <Panel className="p-3.5">
            <div className="text-[11px] font-medium text-slate-500">Conflicts</div>
            <div className="mt-1 text-xl font-bold tabular-nums text-red-700">{conflictCount}</div>
          </Panel>
          <Panel className="p-3.5">
            <div className="text-[11px] font-medium text-slate-500">Errors</div>
            <div className="mt-1 text-xl font-bold tabular-nums text-red-700">{errorCount}</div>
          </Panel>
        </div>
      )}

      {ownedOutbox.length === 0 ? (
        <EmptyState
          title="Offline queue is empty"
          description="Leads created while disconnected are stored safely in IndexedDB on this device until synced."
        />
      ) : (
        <div className="space-y-3">
          {ownedOutbox.map((item) => {
            const conflict = item.conflict_info?.exists ? item.conflict_info : null;
            return (
              <Panel key={item.client_request_id} className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#0F172A] truncate">{item.payload.customer_name}</div>
                    <div className="text-xs text-slate-600 tabular-nums mt-0.5">
                      {item.payload.mobile_number} · {item.payload.area} · {formatINR(item.payload.expected_annual_premium)}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                      ID: {item.client_request_id.slice(0, 13)}… · Saved {formatISTDateTime(item.created_at)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`text-xs font-bold uppercase whitespace-nowrap ${STATUS_STYLES[item.sync_status]}`}>
                      {STATUS_LABELS[item.sync_status]}
                    </span>
                    {item.sync_status === 'error' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={syncing || !isOnline}
                        onClick={() => void runSync(item.client_request_id)}
                      >
                        Retry
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void discard(item.client_request_id)}
                      aria-label={`Discard offline draft for ${item.payload.customer_name}`}
                    >
                      <Trash2 className="h-4 w-4 text-red-600" />
                    </Button>
                  </div>
                </div>

                {conflict && (
                  <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950">
                    <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-semibold">
                        Duplicate lead exists in your DO team{conflict.lead_code ? ` (${conflict.lead_code})` : ''}
                      </p>
                      <p className="text-amber-900">
                        {conflict.is_own_lead
                          ? `Already assigned to you · Stage: ${conflict.stage_name ?? 'Open'}.`
                          : `Handled by ${conflict.assigned_agent_name ?? 'another team agent'} · Stage: ${conflict.stage_name ?? 'Open'}. Private notes are hidden for confidentiality.`}
                      </p>
                      {conflict.created_at && (
                        <p className="text-[11px] text-amber-800 tabular-nums">
                          Existing record created: {formatISTDateTime(conflict.created_at)}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {item.error_message && !conflict && (
                  <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
                    <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Sync error</p>
                      <p className="mt-0.5">{item.error_message}</p>
                    </div>
                  </div>
                )}

                {item.sync_status === 'pending' && isOnline && (
                  <div className="flex items-center gap-1.5 text-[11px] text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Ready to sync. Tap Sync Now if automatic upload has not started.</span>
                  </div>
                )}
              </Panel>
            );
          })}
        </div>
      )}
    </div>
  );
};
