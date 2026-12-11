import { apiRequest, queryClient } from './queryClient';
import { safeLocalStorageSet } from './imageOptimizer';

export interface QueuedOfflineOp {
  id: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  body?: unknown;
  label: string;
  invalidateKeys?: string[];
  createdAt: number;
  attempts: number;
}

export interface OfflineQueueSnapshot {
  online: boolean;
  syncing: boolean;
  pendingCount: number;
  ops: QueuedOfflineOp[];
  lastSyncedAt: number | null;
}

const DB_NAME = 'dingzi_offline_queue_v1';
const STORE_NAME = 'ops';
const FALLBACK_KEY = 'dingzi_offline_ops_fallback_v1';

type Listener = (snapshot: OfflineQueueSnapshot) => void;
const listeners = new Set<Listener>();
let syncing = false;
let lastSyncedAt: number | null = null;
let flushInFlight: Promise<{ synced: number; discarded: number; remaining: number }> | null = null;
let initializedEvents = false;

function readFallback(): QueuedOfflineOp[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFallback(ops: QueuedOfflineOp[]) {
  safeLocalStorageSet(FALLBACK_KEY, JSON.stringify(ops));
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function listOfflineOps(): Promise<QueuedOfflineOp[]> {
  const db = await openDb();
  if (!db) {
    return readFallback().sort((a, b) => a.createdAt - b.createdAt);
  }
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (Array.isArray(req.result) ? req.result : []) as QueuedOfflineOp[];
        resolve(rows.sort((a, b) => a.createdAt - b.createdAt));
      };
      req.onerror = () => resolve(readFallback());
    } catch {
      resolve(readFallback());
    } finally {
      db.close();
    }
  });
}

async function putOfflineOp(op: QueuedOfflineOp): Promise<void> {
  const db = await openDb();
  if (!db) {
    const current = readFallback().filter(x => x.id !== op.id);
    current.push(op);
    writeFallback(current);
    return;
  }
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(op);
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        const current = readFallback().filter(x => x.id !== op.id);
        current.push(op);
        writeFallback(current);
        resolve();
      };
    } catch {
      resolve();
    } finally {
      db.close();
    }
  });
}

export async function removeOfflineOp(id: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    writeFallback(readFallback().filter(x => x.id !== id));
    return;
  }
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      db.close();
    }
  });
}

async function emitSnapshot(): Promise<OfflineQueueSnapshot> {
  const ops = await listOfflineOps();
  const snap: OfflineQueueSnapshot = {
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    syncing,
    pendingCount: ops.length,
    ops,
    lastSyncedAt,
  };
  listeners.forEach(fn => {
    try {
      fn(snap);
    } catch {
      // ignore listener errors
    }
  });
  return snap;
}

function ensureNetworkListeners() {
  if (initializedEvents || typeof window === 'undefined') return;
  initializedEvents = true;
  window.addEventListener('online', () => {
    void emitSnapshot();
    void flushOfflineQueue();
  });
  window.addEventListener('offline', () => {
    void emitSnapshot();
  });
}

export function subscribeOfflineQueue(listener: Listener): () => void {
  ensureNetworkListeners();
  listeners.add(listener);
  void emitSnapshot();
  return () => {
    listeners.delete(listener);
  };
}

export async function enqueueOfflineOp(input: {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  body?: unknown;
  label: string;
  invalidateKeys?: string[];
}): Promise<QueuedOfflineOp> {
  ensureNetworkListeners();
  const op: QueuedOfflineOp = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    method: input.method,
    url: input.url,
    body: input.body,
    label: input.label,
    invalidateKeys: input.invalidateKeys,
    createdAt: Date.now(),
    attempts: 0,
  };
  await putOfflineOp(op);
  await emitSnapshot();
  return op;
}

export function isOfflineOrTransientError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = error instanceof Error ? error.message : String(error || '');
  if (/^(502|503|504):/.test(msg.trim())) return true;
  if (/Failed to fetch|NetworkError|Load failed|network request failed|AbortError/i.test(msg)) return true;
  return false;
}

function isPermanentClientError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  const match = msg.trim().match(/^(\d{3}):/);
  if (!match) return false;
  const status = Number(match[1]);
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export async function flushOfflineQueue(): Promise<{ synced: number; discarded: number; remaining: number }> {
  ensureNetworkListeners();
  if (flushInFlight) return flushInFlight;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const ops = await listOfflineOps();
    return { synced: 0, discarded: 0, remaining: ops.length };
  }

  flushInFlight = (async () => {
    const ops = await listOfflineOps();
    if (!ops.length) return { synced: 0, discarded: 0, remaining: 0 };

    syncing = true;
    await emitSnapshot();

    let synced = 0;
    let discarded = 0;
    const keysToInvalidate = new Set<string>();

    try {
      for (const op of ops) {
        try {
          await apiRequest(op.method, op.url, op.body);
          await removeOfflineOp(op.id);
          synced++;
          for (const k of op.invalidateKeys || []) keysToInvalidate.add(k);
        } catch (err) {
          if (isPermanentClientError(err)) {
            // Operation is stale (e.g., ticket already bumped on another tablet) — discard cleanly
            await removeOfflineOp(op.id);
            discarded++;
            for (const k of op.invalidateKeys || []) keysToInvalidate.add(k);
          } else {
            await putOfflineOp({ ...op, attempts: op.attempts + 1 });
            break;
          }
        }
      }
      if (synced > 0) {
        lastSyncedAt = Date.now();
      }
      for (const key of Array.from(keysToInvalidate)) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    } finally {
      syncing = false;
      flushInFlight = null;
      await emitSnapshot();
    }

    const remaining = (await listOfflineOps()).length;
    return { synced, discarded, remaining };
  })();

  return flushInFlight;
}

export async function resilientApiRequest<T = any>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  body: unknown,
  meta: { label: string; invalidateKeys?: string[] },
): Promise<{ queuedOffline: false; data: T } | { queuedOffline: true; op: QueuedOfflineOp }> {
  ensureNetworkListeners();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const op = await enqueueOfflineOp({ method, url, body, ...meta });
    return { queuedOffline: true, op };
  }
  try {
    const res = await apiRequest(method, url, body);
    const data = (await res.json()) as T;
    return { queuedOffline: false, data };
  } catch (err) {
    if (isOfflineOrTransientError(err)) {
      const op = await enqueueOfflineOp({ method, url, body, ...meta });
      return { queuedOffline: true, op };
    }
    throw err;
  }
}
