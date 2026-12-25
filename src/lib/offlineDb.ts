import type { OfflineOutboxItem } from '../types/domain';
import type { AppSnapshot } from '../types/domain';

const DB_NAME = 'leadtrack_offline_db';
const DB_VERSION = 1;
const STORE_OUTBOX = 'outbox_leads';
const STORE_CACHE = 'private_cache';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      // Outbox survives app version updates without clearing unsynced leads
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        const outbox = db.createObjectStore(STORE_OUTBOX, { keyPath: 'client_request_id' });
        outbox.createIndex('owner_user_id', 'owner_user_id', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: 'owner_user_id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline database.'));
  });
}

export async function listOutboxLeads(userId: string): Promise<OfflineOutboxItem[]> {
  try {
    const db = await openDb();
    return await new Promise<OfflineOutboxItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, 'readonly');
      const store = tx.objectStore(STORE_OUTBOX);
      const index = store.index('owner_user_id');
      const req = index.getAll(userId);
      req.onsuccess = () => {
        const items = (req.result as OfflineOutboxItem[]) || [];
        items.sort((a, b) => b.created_at.localeCompare(a.created_at));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveOutboxLead(item: OfflineOutboxItem): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function removeOutboxLead(clientRequestId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).delete(clientRequestId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function savePrivateSnapshotCache(userId: string, snapshot: AppSnapshot): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CACHE, 'readwrite');
      tx.objectStore(STORE_CACHE).put({ owner_user_id: userId, snapshot, saved_at: new Date().toISOString() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal fallback
  }
}

export async function loadPrivateSnapshotCache(userId: string): Promise<AppSnapshot | null> {
  try {
    const db = await openDb();
    return await new Promise<AppSnapshot | null>((resolve) => {
      const tx = db.transaction(STORE_CACHE, 'readonly');
      const req = tx.objectStore(STORE_CACHE).get(userId);
      req.onsuccess = () => {
        const res = req.result as { snapshot?: AppSnapshot } | undefined;
        resolve(res?.snapshot ?? null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/**
 * Security rule (TC26): Clear ALL private cached lead data on logout.
 * Note: Unsynced outbox items are ONLY cleared when the user explicitly confirms abandoning them.
 */
export async function clearPrivateCacheOnLogout(clearOutboxToo = false): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const stores = clearOutboxToo ? [STORE_CACHE, STORE_OUTBOX] : [STORE_CACHE];
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(STORE_CACHE).clear();
      if (clearOutboxToo) {
        tx.objectStore(STORE_OUTBOX).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB unavailable errors on logout
  }
}
