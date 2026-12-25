import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyWarehouseOpToItems, buildWarehouseOpLines } from '../src/lib/warehouseOps';
import { InventoryItem } from '../src/types/erp';

function item(p: Partial<InventoryItem>): InventoryItem {
  return {
    id: 'i1', sku: 'SKU1', name: 'صنف', category: 'عام', unit: 'قطعة',
    costPrice: 10, salePrice: 15, minStock: 0, stocks: { wh_main: 10, wh_branch: 3 },
    createdAt: '', ...p,
  };
}
const items = [item({ id: 'a', name: 'أ' }), item({ id: 'b', name: 'ب', stocks: { wh_main: 5 } })];

test('stocktake lines only where actual differs, diff signed', () => {
  const lines = buildWarehouseOpLines(items, 'wh_main', 'stocktake', { a: 8, b: 5 });
  assert.deepEqual(lines, [
    { itemId: 'a', itemName: 'أ', systemQty: 10, actualQty: 8, diff: -2 },
  ]);
});
test('transfer lines only positive quantities, diff negative', () => {
  const lines = buildWarehouseOpLines(items, 'wh_main', 'transfer', { a: 4, b: 0 });
  assert.deepEqual(lines, [
    { itemId: 'a', itemName: 'أ', systemQty: 10, actualQty: 4, diff: -4 },
  ]);
});
test('adjust lines treat input as delta, zero ignored', () => {
  const lines = buildWarehouseOpLines(items, 'wh_main', 'adjust', { a: -3, b: 0 });
  assert.deepEqual(lines, [
    { itemId: 'a', itemName: 'أ', systemQty: 10, actualQty: 7, diff: -3 },
  ]);
});
test('missing warehouse stock counts as zero, untouched items skipped', () => {
  const lines = buildWarehouseOpLines(items, 'wh_branch', 'stocktake', { b: 2 });
  assert.deepEqual(lines, [
    { itemId: 'b', itemName: 'ب', systemQty: 0, actualQty: 2, diff: 2 },
  ]);
  assert.equal(buildWarehouseOpLines(items, 'wh_main', 'stocktake', {}).length, 0);
});
test('apply stocktake sets actual, transfer moves between warehouses, adjust adds diff', () => {
  const st = applyWarehouseOpToItems(items, buildWarehouseOpLines(items, 'wh_main', 'stocktake', { a: 8 }), 'stocktake', 'wh_main', 'wh_branch');
  assert.equal(st[0].stocks.wh_main, 8);
  assert.equal(st[1], items[1]);
  const tr = applyWarehouseOpToItems(items, buildWarehouseOpLines(items, 'wh_main', 'transfer', { a: 4 }), 'transfer', 'wh_main', 'wh_branch');
  assert.equal(tr[0].stocks.wh_main, 6);
  assert.equal(tr[0].stocks.wh_branch, 7);
  const ad = applyWarehouseOpToItems(items, buildWarehouseOpLines(items, 'wh_main', 'adjust', { a: 5 }), 'adjust', 'wh_main', 'wh_branch');
  assert.equal(ad[0].stocks.wh_main, 15);
});
