import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterInventoryItems, itemQty, listCategories, totalInventoryCostValue } from '../src/lib/inventory';
import { InventoryItem } from '../src/types/erp';

function item(p: Partial<InventoryItem>): InventoryItem {
  return { id: 'i1', sku: '1001', name: 'صنف', category: 'عام', unit: 'قطعة', costPrice: 10, salePrice: 15, minStock: 5, stocks: { w1: 3, w2: 4 }, createdAt: '', ...p };
}
const total = (i: InventoryItem) => Object.values(i.stocks).reduce((a, b) => a + b, 0);
const helpers = { totalStock: total, normalize: (s: string) => s.trim().toLowerCase(), rank: (q: string, primary: string) => (primary.toLowerCase().includes(q) ? 0 : -1) };
const base = { search: '', categoryFilter: 'all', warehouseFilter: 'all', onlyLowStock: false };

test('itemQty all vs warehouse', () => {
  assert.equal(itemQty(item({}), 'all', total), 7);
  assert.equal(itemQty(item({}), 'w1', total), 3);
  assert.equal(itemQty(item({}), 'missing', total), 0);
});
test('categories unique non-empty', () => {
  assert.deepEqual(listCategories([item({ category: 'أ' }), item({ category: 'أ' }), item({ category: '' }), item({ category: 'ب' })]), ['أ', 'ب']);
});
test('filter by category and low stock', () => {
  const items = [item({ id: 'a', category: 'أ', stocks: { w1: 2 } }), item({ id: 'b', category: 'ب', stocks: { w1: 20 } })];
  assert.deepEqual(filterInventoryItems(items, { ...base, categoryFilter: 'أ' }, helpers).map((i) => i.id), ['a']);
  assert.deepEqual(filterInventoryItems(items, { ...base, onlyLowStock: true }, helpers).map((i) => i.id), ['a']);
});
test('low stock respects warehouse filter', () => {
  const items = [item({ stocks: { w1: 1, w2: 100 } })];
  assert.equal(filterInventoryItems(items, { ...base, onlyLowStock: true, warehouseFilter: 'w1' }, helpers).length, 1);
  assert.equal(filterInventoryItems(items, { ...base, onlyLowStock: true }, helpers).length, 0);
});
test('search ranks and drops non-matches', () => {
  const items = [item({ id: 'a', name: 'مسمار' }), item({ id: 'b', name: 'صامولة' })];
  assert.deepEqual(filterInventoryItems(items, { ...base, search: 'مسمار' }, helpers).map((i) => i.id), ['a']);
});
test('total cost value all and per warehouse', () => {
  const items = [item({ costPrice: 10 }), item({ costPrice: 2, stocks: { w1: 5 } })];
  assert.equal(totalInventoryCostValue(items, 'all', total), 7 * 10 + 5 * 2);
  assert.equal(totalInventoryCostValue(items, 'w1', total), 3 * 10 + 5 * 2);
});
