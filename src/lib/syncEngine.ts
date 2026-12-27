import type { DuplicateCheckResult, OfflineLeadPayload, OfflineOutboxItem } from '../types/domain';
import type { Lead } from '../types/database';

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Generates an RFC-4122 UUID v4 suitable for PostgreSQL `uuid` columns
 * (`sync_offline_lead.p_client_request_id`) even on older mobile WebViews.
 */
export function generateClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  // Set RFC-4122 version (4) and variant (10xx)
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isValidUuidV4(value: string): boolean {
  return UUID_V4_REGEX.test(value.trim());
}

/**
 * Ensures offline queue items are strictly isolated to the signed-in user.
 */
export function filterOutboxForViewer(items: OfflineOutboxItem[], viewerId: string): OfflineOutboxItem[] {
  if (!viewerId) return [];
  return items.filter((item) => item.owner_user_id === viewerId);
}

/**
 * Strips any private fields from duplicate conflict metadata before persisting or displaying.
 */
export function sanitizeConflictInfo(info: DuplicateCheckResult): DuplicateCheckResult {
  if (!info.exists) {
    return { exists: false };
  }
  return {
    exists: true,
    lead_code: info.lead_code,
    is_own_lead: info.is_own_lead,
    assigned_agent_name: info.assigned_agent_name,
    stage_name: info.stage_name,
    created_at: info.created_at,
  };
}

export interface SyncBatchDeps {
  createLead: (
    payload: OfflineLeadPayload & { client_request_id: string }
  ) => Promise<{ lead: Lead; alreadySynced?: boolean }>;
  saveItem: (item: OfflineOutboxItem) => Promise<void>;
  removeItem: (clientRequestId: string) => Promise<void>;
}

export interface SyncBatchOptions {
  /** If true, retry items in `error` state as well as `pending` (manual Sync Now). */
  includeErrors?: boolean;
  /** Optional single item ID to retry explicitly. */
  onlyId?: string;
}

export interface SyncBatchResult {
  syncedCount: number;
  alreadySyncedCount: number;
  conflictCount: number;
  errorCount: number;
  skippedCount: number;
  wasLocked: boolean;
}

const activeSyncLocks = new Set<string>();

/**
 * Runs an idempotent, single-flight batch sync for a viewer's offline outbox.
 * - Marks items `syncing` before calling the backend.
 * - Removes items on success or `already_synced`.
 * - Flags team duplicates as `conflict` with privacy-safe metadata (never dropped).
 * - Flags other failures as `error` with message (never silently left `pending`).
 */
export async function syncOutboxBatch(
  viewerId: string,
  items: OfflineOutboxItem[],
  deps: SyncBatchDeps,
  options: SyncBatchOptions = {}
): Promise<SyncBatchResult> {
  if (!viewerId || activeSyncLocks.has(viewerId)) {
    return {
      syncedCount: 0,
      alreadySyncedCount: 0,
      conflictCount: 0,
      errorCount: 0,
      skippedCount: items.length,
      wasLocked: activeSyncLocks.has(viewerId),
    };
  }

  activeSyncLocks.add(viewerId);
  const result: SyncBatchResult = {
    syncedCount: 0,
    alreadySyncedCount: 0,
    conflictCount: 0,
    errorCount: 0,
    skippedCount: 0,
    wasLocked: false,
  };

  try {
    const ownedItems = filterOutboxForViewer(items, viewerId);
    const includeErrors = options.includeErrors ?? false;

    for (const item of ownedItems) {
      if (options.onlyId && item.client_request_id !== options.onlyId) {
        result.skippedCount += 1;
        continue;
      }
      if (item.sync_status === 'conflict' || item.sync_status === 'syncing') {
        result.skippedCount += 1;
        continue;
      }
      if (item.sync_status === 'error' && !includeErrors && !options.onlyId) {
        result.skippedCount += 1;
        continue;
      }

      if (!isValidUuidV4(item.client_request_id)) {
        result.errorCount += 1;
        await deps.saveItem({
          ...item,
          sync_status: 'error',
          error_message: 'Invalid offline sync ID format. Please discard and re-add this lead.',
        });
        continue;
      }

      await deps.saveItem({
        ...item,
        sync_status: 'syncing',
        error_message: undefined,
      });

      try {
        const res = await deps.createLead({
          ...item.payload,
          client_request_id: item.client_request_id,
        });
        await deps.removeItem(item.client_request_id);
        if (res.alreadySynced) {
          result.alreadySyncedCount += 1;
        } else {
          result.syncedCount += 1;
        }
      } catch (err) {
        const dupErr = err as Error & { duplicate?: DuplicateCheckResult };
        if (dupErr.duplicate?.exists) {
          result.conflictCount += 1;
          await deps.saveItem({
            ...item,
            sync_status: 'conflict',
            conflict_info: sanitizeConflictInfo(dupErr.duplicate),
            error_message: dupErr.message || 'Duplicate mobile number exists in your DO team.',
          });
        } else {
          result.errorCount += 1;
          await deps.saveItem({
            ...item,
            sync_status: 'error',
            error_message: dupErr.message || 'Sync failed. Will retry when you tap Retry or Sync Now.',
          });
        }
      }
    }
  } finally {
    activeSyncLocks.delete(viewerId);
  }

  return result;
}
