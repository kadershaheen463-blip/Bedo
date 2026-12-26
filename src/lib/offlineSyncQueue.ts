import { ErpDatabase } from '../types/erp';

export const PENDING_SYNC_STORAGE_KEY = 'shaheen_pending_sync_v1';
export const OFFLINE_CAPABLE_FLAG_KEY = 'shaheen_offline_ready_v1';

export type SyncCollectionKey =
  | 'users'
  | 'warehouses'
  | 'treasuryAccounts'
  | 'items'
  | 'accounts'
  | 'invoices'
  | 'vouchers'
  | 'warehouseOps'
  | 'installmentPlans'
  | 'coupons';

export interface CollectionPendingOps {
  upserts: Record<string, number>;
  deletes: Record<string, number>;
}

export interface PendingSyncQueue {
  rev: number;
  settingsRev: number;
  collections: Record<SyncCollectionKey, CollectionPendingOps>;
  updatedAt: number;
}

const SYNC_COLLECTIONS: SyncCollectionKey[] = [
  'users',
  'warehouses',
  'treasuryAccounts',
  'items',
  'accounts',
  'invoices',
  'vouchers',
  'warehouseOps',
  'installmentPlans',
  'coupons',
];

function createEmptyQueue(): PendingSyncQueue {
  const collections = {} as Record<SyncCollectionKey, CollectionPendingOps>;
  for (const col of SYNC_COLLECTIONS) {
    collections[col] = { upserts: {}, deletes: {} };
  }
  return {
    rev: 0,
    settingsRev: 0,
    collections,
    updatedAt: 0,
  };
}

function normalizeRevMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    out[k] = typeof v === 'number' && Number.isFinite(v) ? v : 1;
  }
  return out;
}

export function loadPendingSyncQueue(): PendingSyncQueue {
  try {
    const raw = localStorage.getItem(PENDING_SYNC_STORAGE_KEY);
    if (!raw) return createEmptyQueue();
    const parsed = JSON.parse(raw) as Partial<PendingSyncQueue>;
    const base = createEmptyQueue();
    base.rev = Number(parsed.rev || 0);
    base.settingsRev = Number(parsed.settingsRev || 0);
    base.updatedAt = Number(parsed.updatedAt || 0);
    if (parsed.collections) {
      for (const col of SYNC_COLLECTIONS) {
        const entry = parsed.collections[col];
        if (entry) {
          base.collections[col] = {
            upserts: normalizeRevMap(entry.upserts),
            deletes: normalizeRevMap(entry.deletes),
          };
        }
      }
    }
    return base;
  } catch {
    return createEmptyQueue();
  }
}

export function savePendingSyncQueue(queue: PendingSyncQueue): void {
  try {
    localStorage.setItem(PENDING_SYNC_STORAGE_KEY, JSON.stringify(queue));
  } catch {
    // ignore quota errors
  }
}

export function clearPendingSyncQueue(): PendingSyncQueue {
  const empty = createEmptyQueue();
  savePendingSyncQueue(empty);
  return empty;
}

export function getPendingSyncCount(queue?: PendingSyncQueue): number {
  const q = queue || loadPendingSyncQueue();
  let count = q.settingsRev > 0 ? 1 : 0;
  for (const col of SYNC_COLLECTIONS) {
    const c = q.collections[col];
    count += Object.keys(c.upserts).length + Object.keys(c.deletes).length;
  }
  return count;
}

export function markOfflineReadyDevice(): void {
  try {
    localStorage.setItem(OFFLINE_CAPABLE_FLAG_KEY, '1');
  } catch {
    // ignore
  }
}

export function isOfflineReadyDevice(): boolean {
  try {
    return localStorage.getItem(OFFLINE_CAPABLE_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

function areBusinessSettingsEqual(a: ErpDatabase['settings'], b: ErpDatabase['settings']): boolean {
  return (
    a.companyName === b.companyName &&
    a.licensedTo === b.licensedTo &&
    a.currency === b.currency &&
    a.defaultTaxRate === b.defaultTaxRate &&
    a.phone === b.phone &&
    a.address === b.address &&
    a.invoiceFooter === b.invoiceFooter &&
    a.openingCashBalance === b.openingCashBalance
  );
}

/**
 * Records exact diffs between `prev` and `next` into the persistent outbox
 * so changes are never lost if the browser is offline or closes before syncing.
 */
export function enqueueDatabaseDiff(prev: ErpDatabase, next: ErpDatabase): PendingSyncQueue {
  const queue = loadPendingSyncQueue();
  let touched = false;

  if (!areBusinessSettingsEqual(prev.settings, next.settings)) {
    queue.rev += 1;
    queue.settingsRev = queue.rev;
    touched = true;
  }

  function diffCol<T extends { id: string }>(
    col: SyncCollectionKey,
    prevArr: T[],
    nextArr: T[]
  ) {
    const prevMap = new Map(prevArr.map((x) => [x.id, x]));
    const nextMap = new Map(nextArr.map((x) => [x.id, x]));
    const bucket = queue.collections[col];

    for (const [id, nextObj] of nextMap) {
      const prevObj = prevMap.get(id);
      if (!prevObj || JSON.stringify(prevObj) !== JSON.stringify(nextObj)) {
        queue.rev += 1;
        bucket.upserts[id] = queue.rev;
        delete bucket.deletes[id];
        touched = true;
      }
    }

    for (const [id] of prevMap) {
      if (!nextMap.has(id)) {
        queue.rev += 1;
        delete bucket.upserts[id];
        bucket.deletes[id] = queue.rev;
        touched = true;
      }
    }
  }

  diffCol('users', prev.users, next.users);
  diffCol('warehouses', prev.warehouses, next.warehouses);
  diffCol('treasuryAccounts', prev.treasuryAccounts, next.treasuryAccounts);
  diffCol('items', prev.items, next.items);
  diffCol('accounts', prev.accounts, next.accounts);
  diffCol('invoices', prev.invoices, next.invoices);
  diffCol('vouchers', prev.vouchers, next.vouchers);
  diffCol('warehouseOps', prev.warehouseOps, next.warehouseOps);
  diffCol('installmentPlans', prev.installmentPlans, next.installmentPlans);
  diffCol('coupons', prev.coupons, next.coupons);

  if (touched) {
    queue.updatedAt = Date.now();
    savePendingSyncQueue(queue);
  }
  return queue;
}

/**
 * Overlays unsynced local upserts and deletes on top of an incoming cloud snapshot
 * so live listeners never clobber offline edits before the outbox finishes syncing.
 */
export function applyPendingQueueOverlay<T extends { id: string }>(
  col: SyncCollectionKey,
  cloudList: T[],
  localList: T[],
  queueOverride?: PendingSyncQueue
): T[] {
  const queue = queueOverride || loadPendingSyncQueue();
  const bucket = queue.collections[col];
  const upsertIds = Object.keys(bucket.upserts);
  const deleteIds = Object.keys(bucket.deletes);

  if (upsertIds.length === 0 && deleteIds.length === 0) {
    return cloudList;
  }

  const localMap = new Map(localList.map((item) => [item.id, item]));
  const deleteSet = new Set(deleteIds);
  const resultMap = new Map<string, T>();

  for (const item of cloudList) {
    if (!deleteSet.has(item.id)) {
      resultMap.set(item.id, item);
    }
  }

  for (const id of upsertIds) {
    const localItem = localMap.get(id);
    if (localItem) {
      resultMap.set(id, localItem);
    }
  }

  return Array.from(resultMap.values());
}

export interface CommittedQueueSnapshot {
  settingsRev: number;
  collections: Partial<
    Record<
      SyncCollectionKey,
      {
        upserts: Array<{ id: string; rev: number }>;
        deletes: Array<{ id: string; rev: number }>;
      }
    >
  >;
}

/**
 * Clears only the exact entries (by revision) that were flushed to Firestore.
 * Any newer edit made while the batch was in flight stays queued for the next pass.
 */
export function removeSyncedEntries(committed: CommittedQueueSnapshot): PendingSyncQueue {
  const queue = loadPendingSyncQueue();
  if (committed.settingsRev > 0 && queue.settingsRev <= committed.settingsRev) {
    queue.settingsRev = 0;
  }
  for (const col of SYNC_COLLECTIONS) {
    const done = committed.collections[col];
    if (!done) continue;
    for (const { id, rev } of done.upserts) {
      if ((queue.collections[col].upserts[id] ?? 0) <= rev) {
        delete queue.collections[col].upserts[id];
      }
    }
    for (const { id, rev } of done.deletes) {
      if ((queue.collections[col].deletes[id] ?? 0) <= rev) {
        delete queue.collections[col].deletes[id];
      }
    }
  }
  savePendingSyncQueue(queue);
  return queue;
}
