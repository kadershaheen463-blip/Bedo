import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcInvoiceTotals, filterInvoices } from '../src/lib/invoicesList';
import { InvoiceDocument } from '../src/types/erp';

function inv(p: Partial<InvoiceDocument>): InvoiceDocument {
  return {
    id: 'i1', number: 'S-1', docType: 'sale', date: '2026-12-01', warehouseId: 'w1',
    warehouseName: 'الرئيسي', accountId: 'a1', accountName: 'عميل', lines: [],
    subtotal: 100, discountTotal: 0, taxRate: 0, taxAmount: 0, netTotal: 100,
    paidAmount: 60, remainingAmount: 40, notes: '', createdAt: '', ...p,
  };
}
const helpers = {
  normalize: (s: string) => s.trim().toLowerCase(),
  rank: (q: string, primary: string, others: (string | undefined)[]) =>
    primary.toLowerCase().includes(q) ? 0 : others.some((o) => o?.toLowerCase().includes(q)) ? 1 : -1,
};
const base = { filterDoc: 'all' as const, search: '', rangeFrom: '', rangeTo: '' };
const list = [
  inv({ id: 'a', netTotal: 100, paidAmount: 60, remainingAmount: 40, date: '2026-12-01' }),
  inv({ id: 'b', docType: 'sale_return', netTotal: 30, paidAmount: 0, remainingAmount: 30, date: '2026-12-05' }),
  inv({ id: 'c', docType: 'purchase', netTotal: 200, paidAmount: 200, remainingAmount: 0, date: '2026-12-10', accountName: 'مورد النور' }),
  inv({ id: 'd', docType: 'purchase_return', netTotal: 50, paidAmount: 0, remainingAmount: 50, date: '2026-12-12' }),
  inv({ id: 'e', docType: 'quote', netTotal: 999, paidAmount: 0, remainingAmount: 999, date: '2026-12-15' }),
];

test('filter by doc type', () => {
  assert.deepEqual(filterInvoices(list, { ...base, filterDoc: 'purchase' }, helpers).map((x) => x.id), ['c']);
  assert.equal(filterInvoices(list, base, helpers).length, 5);
});
test('date range inclusive', () => {
  assert.deepEqual(
    filterInvoices(list, { ...base, rangeFrom: '2026-12-05', rangeTo: '2026-12-12' }, helpers).map((x) => x.id),
    ['b', 'c', 'd']
  );
});
test('search matches account name, drops others', () => {
  assert.deepEqual(filterInvoices(list, { ...base, search: 'النور' }, helpers).map((x) => x.id), ['c']);
  assert.equal(filterInvoices(list, { ...base, search: 'غير موجود' }, helpers).length, 0);
});
test('totals net sales and purchases after returns, quote excluded from both', () => {
  assert.deepEqual(calcInvoiceTotals(list), {
    netTotal: 1379, paidAmount: 260, remainingAmount: 1119, netSales: 70, netPurchases: 150,
  });
});
test('totals of empty list are zero', () => {
  assert.deepEqual(calcInvoiceTotals([]), {
    netTotal: 0, paidAmount: 0, remainingAmount: 0, netSales: 0, netPurchases: 0,
  });
});
