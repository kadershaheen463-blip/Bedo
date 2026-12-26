import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const {
  DEFAULT_OWNER_WORKSPACE_ID,
  getDbStorageKey,
  loadDatabase,
  loadSavedWorkspaceId,
  loadTheme,
  saveActiveWorkspaceId,
  saveDatabase,
  saveTheme,
} = await import('../src/store/erpStore');

beforeEach(() => store.clear());

test('storage keys keep the legacy default key and namespace other workspaces', () => {
  assert.equal(getDbStorageKey(), 'sahl_erp_db_v1');
  assert.equal(getDbStorageKey(DEFAULT_OWNER_WORKSPACE_ID), 'sahl_erp_db_v1');
  assert.equal(getDbStorageKey('ws_abc'), 'sahl_erp_db_v1:ws_abc');
});

test('saved workspace id is validated before use', () => {
  assert.equal(loadSavedWorkspaceId(), DEFAULT_OWNER_WORKSPACE_ID);
  saveActiveWorkspaceId('ws_valid-1');
  assert.equal(loadSavedWorkspaceId(), 'ws_valid-1');
  saveActiveWorkspaceId('../evil');
  assert.equal(loadSavedWorkspaceId(), 'ws_valid-1');
  store.set('shaheen_active_workspace_v1', 'bad id with spaces');
  assert.equal(loadSavedWorkspaceId(), DEFAULT_OWNER_WORKSPACE_ID);
});

test('theme falls back to charcoal for missing or invalid values', () => {
  assert.equal(loadTheme(), 'charcoal');
  saveTheme('emerald');
  assert.equal(loadTheme(), 'emerald');
  store.set('sahl_erp_theme_v1', 'neon');
  assert.equal(loadTheme(), 'charcoal');
});

test('a new buyer workspace starts empty without demo catalog data', () => {
  const db = loadDatabase('ws_new_buyer');
  assert.equal(db.items.length, 0);
  assert.equal(db.invoices.length, 0);
  assert.equal(db.vouchers.length, 0);
  assert.ok(db.accounts.every((a) => a.id === 'acc_cash_cust'));
  assert.ok(store.has('sahl_erp_db_v1:ws_new_buyer'));
});

test('buyer workspace data round-trips without catalog injection', () => {
  const db = loadDatabase('ws_roundtrip');
  db.items.push({
    id: 'itm_mine', name: 'صنفي', category: '', brand: '', unit: 'قطعة',
    salePrice: 10, costPrice: 5, barcode: '', stocks: {}, minStock: 0,
  } as any);
  saveDatabase(db, 'ws_roundtrip');
  const loaded = loadDatabase('ws_roundtrip');
  assert.equal(loaded.items.length, 1);
  assert.equal(loaded.items[0].id, 'itm_mine');
});

test('partial saved data is completed with safe defaults', () => {
  store.set(
    'sahl_erp_db_v1:ws_partial',
    JSON.stringify({ settings: { companyName: 'محلي' }, items: [] })
  );
  const db = loadDatabase('ws_partial');
  assert.equal(db.settings.companyName, 'محلي');
  assert.ok(db.settings.currency);
  assert.ok(db.users.length > 0);
  assert.ok(db.warehouses.length > 0);
  assert.deepEqual(db.invoices, []);
});

test('corrupt saved data does not crash and returns a usable database', () => {
  store.set('sahl_erp_db_v1:ws_corrupt', '{not json');
  const db = loadDatabase('ws_corrupt');
  assert.equal(db.settings.companyName, '');
  assert.ok(Array.isArray(db.items));
  assert.ok(Array.isArray(db.invoices));
});

test('the default workspace starts clean with no demo items or transactions', () => {
  const db = loadDatabase();
  assert.equal(db.items.length, 0);
  assert.equal(db.invoices.length, 0);
  assert.equal(db.vouchers.length, 0);
  assert.equal(db.installmentPlans.length, 0);
  assert.ok(db.accounts.every((a) => a.id === 'acc_cash_cust'));
  assert.ok(db.treasuryAccounts.every((t) => t.openingBalance === 0));
  assert.equal(db.settings.openingCashBalance, 0);
});

test('existing default-workspace data is preserved and no catalog is injected', () => {
  store.set(
    'sahl_erp_db_v1',
    JSON.stringify({
      settings: { companyName: 'محلي' },
      items: [],
      accounts: [{ id: 'acc_mine', name: 'عميلي', type: 'customer' }],
      invoices: [],
      vouchers: [],
    })
  );
  const db = loadDatabase();
  assert.equal(db.items.length, 0);
  assert.equal(db.accounts.length, 1);
  assert.equal(db.accounts[0].id, 'acc_mine');
});

test('corrupt default data falls back clean without demo items', () => {
  store.set('sahl_erp_db_v1', '{not json');
  const db = loadDatabase();
  assert.equal(db.items.length, 0);
  assert.equal(db.invoices.length, 0);
});

test('clean start has no demo data in any collection', () => {
  const db = loadDatabase('ws_totally_clean');
  assert.deepEqual(db.items, []);
  assert.deepEqual(db.invoices, []);
  assert.deepEqual(db.vouchers, []);
  assert.deepEqual(db.warehouseOps, []);
  assert.deepEqual(db.installmentPlans, []);
  assert.deepEqual(db.coupons, []);
  assert.equal(db.settings.companyName, '');
  assert.equal(db.settings.licensedTo, '');
  assert.equal(db.settings.openingCashBalance, 0);
  assert.ok(db.treasuryAccounts.every((t) => t.openingBalance === 0));
  assert.ok(db.accounts.every((a) => a.id === 'acc_cash_cust' && a.balance === 0 && a.openingBalance === 0));
});
