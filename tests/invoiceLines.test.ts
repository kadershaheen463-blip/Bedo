import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcLineTotals,
  cloneInvoiceLinesWithCatalog,
  sumQtyByItemId,
} from '../src/lib/invoiceLines';
import { InventoryItem, InvoiceDocument, InvoiceLine } from '../src/types/erp';

test('calcLineTotals: percent discount rounded to piasters', () => {
  assert.deepEqual(calcLineTotals(3, 100, 10), { discount: 30, total: 270 });
  assert.deepEqual(calcLineTotals(1, 99.99, 33), { discount: 33, total: 66.99 });
  assert.deepEqual(calcLineTotals(2, 50, 0), { discount: 0, total: 100 });
  assert.deepEqual(calcLineTotals(1, 50, 100), { discount: 50, total: 0 });
});

test('sumQtyByItemId aggregates duplicate items', () => {
  const line = (itemId: string, qty: number): InvoiceLine => ({
    itemId, sku: '', itemName: '', unit: '', qty, price: 1, costAtSale: 1, discount: 0, total: qty,
  });
  const map = sumQtyByItemId([line('a', 2), line('b', 1), line('a', 3)]);
  assert.equal(map.get('a'), 5);
  assert.equal(map.get('b'), 1);
  assert.equal(sumQtyByItemId([]).size, 0);
});

const catalog: InventoryItem[] = [{
  id: 'i1', sku: 'SKU1', name: 'صنف كتالوج', category: '', unit: 'كرتونة',
  costPrice: 40, salePrice: 60, minStock: 0, stocks: {}, createdAt: '',
}];

function invoice(lines: Partial<InvoiceLine>[]): InvoiceDocument {
  return { lines } as InvoiceDocument;
}

test('cloneInvoiceLinesWithCatalog backfills from catalog and clamps values', () => {
  const [l] = cloneInvoiceLinesWithCatalog(
    invoice([{ itemId: 'i1', qty: 0, price: -5, discountPercent: 150 } as InvoiceLine]),
    catalog
  );
  assert.equal(l.sku, 'SKU1');
  assert.equal(l.itemName, 'صنف كتالوج');
  assert.equal(l.unit, 'كرتونة');
  assert.equal(l.qty, 1);
  assert.equal(l.price, 0);
  assert.equal(l.discountPercent, 100);
  assert.equal(l.costAtSale, 40);
});

test('cloneInvoiceLinesWithCatalog recomputes percent discount, keeps fixed discount otherwise', () => {
  const [pct, fixed] = cloneInvoiceLinesWithCatalog(
    invoice([
      { itemId: 'x', sku: 'S', itemName: 'أ', unit: 'قطعة', qty: 2, price: 100, discountPercent: 25, discount: 999, total: 0 } as InvoiceLine,
      { itemId: 'y', sku: 'S', itemName: 'ب', unit: 'قطعة', qty: 2, price: 100, discountPercent: 0, discount: 30, total: 0 } as InvoiceLine,
    ]),
    catalog
  );
  assert.deepEqual([pct.discount, pct.total], [50, 150]);
  assert.deepEqual([fixed.discount, fixed.total], [30, 170]);
});

test('cloneInvoiceLinesWithCatalog handles missing lines and unknown items', () => {
  assert.deepEqual(cloneInvoiceLinesWithCatalog(invoice(undefined as never), catalog), []);
  const [l] = cloneInvoiceLinesWithCatalog(
    invoice([{ itemId: 'ghost', qty: 2, price: 10 } as InvoiceLine]),
    catalog
  );
  assert.equal(l.itemName, 'صنف');
  assert.equal(l.unit, 'قطعة');
  assert.equal(l.costAtSale, 10);
  assert.equal(l.total, 20);
});
