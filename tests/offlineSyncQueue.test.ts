import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Minimal localStorage stub for Node.
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const {
  loadPendingSyncQueue,
  clearPendingSyncQueue,
  getPendingSyncCount,
  enqueueDatabaseDiff,
  applyPendingQueueOverlay,
  removeSyncedEntries,
  PENDING_SYNC_STORAGE_KEY,
} = await import('../src/lib/offlineSyncQueue');

function db(overrides: Record<string, unknown> = {}): any {
  return {
    settings: {
      companyName: 'شاهين', licensedTo: '', userName: 'مدير', activeUserId: 'usr_admin',
      currency: 'EGP', defaultTaxRate: 14, phone: '', address: '', invoiceFooter: '',
      openingCashBalance: 0,
    },
    users: [], warehouses: [], treasuryAccounts: [], items: [], accounts: [],
    invoices: [], vouchers: [], warehouseOps: [], installmentPlans: [],
    ...overrides,
  };
}

beforeEach(() => { store.clear(); clearPendingSyncQueue(); });

test('empty queue loads clean and counts zero', () => {
  assert.equal(getPendingSyncCount(loadPendingSyncQueue()), 0);
});

test('corrupt stored queue falls back to empty instead of throwing', () => {
  store.set(PENDING_SYNC_STORAGE_KEY, '{not json');
  assert.equal(getPendingSyncCount(loadPendingSyncQueue()), 0);
});

test('new and changed records enqueue upserts, removed records enqueue deletes', () => {
  const prev = db({ items: [{ id: 'a', name: 'قديم' }, { id: 'b', name: 'محذوف' }] });
  const next = db({ items: [{ id: 'a', name: 'جديد' }, { id: 'c', name: 'مضاف' }] });
  const q = enqueueDatabaseDiff(prev, next);
  assert.deepEqual(Object.keys(q.collections.items.upserts).sort(), ['a', 'c']);
  assert.deepEqual(Object.keys(q.collections.items.deletes), ['b']);
  assert.equal(getPendingSyncCount(q), 3);
});

test('unchanged database enqueues nothing', () => {
  const same = db({ items: [{ id: 'a', name: 'x' }] });
  const q = enqueueDatabaseDiff(same, structuredClone(same));
  assert.equal(getPendingSyncCount(q), 0);
});

test('re-adding a deleted id clears its pending delete', () => {
  enqueueDatabaseDiff(db({ items: [{ id: 'a' }] }), db());
  const q = enqueueDatabaseDiff(db(), db({ items: [{ id: 'a' }] }));
  assert.ok(q.collections.items.upserts.a > 0);
  assert.equal(q.collections.items.deletes.a, undefined);
});

test('business settings change enqueues settings, session-only change does not', () => {
  const prev = db();
  const sessionOnly = db(); sessionOnly.settings.activeUserId = 'usr_2'; sessionOnly.settings.userName = 'آخر';
  assert.equal(enqueueDatabaseDiff(prev, sessionOnly).settingsRev, 0);
  const renamed = db(); renamed.settings.companyName = 'اسم جديد';
  assert.ok(enqueueDatabaseDiff(prev, renamed).settingsRev > 0);
});

test('overlay keeps offline edits and deletes over a cloud snapshot', () => {
  enqueueDatabaseDiff(
    db({ items: [{ id: 'a', v: 1 }, { id: 'b', v: 1 }] }),
    db({ items: [{ id: 'a', v: 2 }] }),
  );
  const cloud = [{ id: 'a', v: 1 }, { id: 'b', v: 1 }, { id: 'z', v: 9 }];
  const local = [{ id: 'a', v: 2 }];
  const merged = applyPendingQueueOverlay('items', cloud, local);
  assert.deepEqual(merged.sort((x, y) => x.id.localeCompare(y.id)),
    [{ id: 'a', v: 2 }, { id: 'z', v: 9 }]);
});

test('overlay with empty queue returns cloud list untouched', () => {
  const cloud = [{ id: 'a' }];
  assert.equal(applyPendingQueueOverlay('items', cloud, []), cloud);
});

test('removeSyncedEntries clears flushed revisions but keeps newer edits', () => {
  const q1 = enqueueDatabaseDiff(db(), db({ items: [{ id: 'a', v: 1 }] }));
  const flushedRev = q1.collections.items.upserts.a;
  // Edit again while the flush is in flight: newer revision must survive.
  enqueueDatabaseDiff(db({ items: [{ id: 'a', v: 1 }] }), db({ items: [{ id: 'a', v: 2 }] }));
  const after = removeSyncedEntries({
    settingsRev: 0,
    collections: { items: { upserts: [{ id: 'a', rev: flushedRev }], deletes: [] } },
  });
  assert.ok(after.collections.items.upserts.a > flushedRev);
  // Flushing the newer revision clears it.
  const done = removeSyncedEntries({
    settingsRev: 0,
    collections: { items: { upserts: [{ id: 'a', rev: after.collections.items.upserts.a }], deletes: [] } },
  });
  assert.equal(getPendingSyncCount(done), 0);
});

test('queue persists across reloads', () => {
  enqueueDatabaseDiff(db(), db({ invoices: [{ id: 'inv1' }] }));
  const reloaded = loadPendingSyncQueue();
  assert.ok(reloaded.collections.invoices.upserts.inv1 > 0);
  assert.equal(getPendingSyncCount(reloaded), 1);
});
