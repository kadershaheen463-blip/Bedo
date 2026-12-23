import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcDailySummary, calcSalesAnalysis } from '../src/lib/reports';
import { InvoiceDocument, InvoiceLine, TreasuryVoucher } from '../src/types/erp';

function line(partial: Partial<InvoiceLine>): InvoiceLine {
  return {
    itemId: 'i1', sku: '', itemName: 'صنف', unit: '', qty: 1, price: 100,
    costAtSale: 60, discount: 0, total: 100, ...partial,
  };
}

function invoice(partial: Partial<InvoiceDocument>): InvoiceDocument {
  return {
    id: 'inv', number: '1', docType: 'sale', date: '2026-12-23',
    warehouseId: '', warehouseName: '', accountId: 'c1', accountName: 'عميل',
    lines: [line({})], subtotal: 100, discountTotal: 0, taxRate: 0,
    taxAmount: 0, netTotal: 100, paidAmount: 0, remainingAmount: 100,
    notes: '', createdAt: '', ...partial,
  };
}

function voucher(partial: Partial<TreasuryVoucher>): TreasuryVoucher {
  return {
    id: 'v', number: '1', type: 'receipt', date: '2026-12-23', amount: 50,
    category: 'عام', notes: '', createdAt: '', ...partial,
  };
}

test('calcDailySummary excludes quotes and other days', () => {
  const invoices = [
    invoice({ docType: 'sale', netTotal: 300 }),
    invoice({ docType: 'purchase', netTotal: 200 }),
    invoice({ docType: 'quote', netTotal: 999 }),
    invoice({ docType: 'sale', netTotal: 111, date: '2026-12-22' }),
  ];
  const vouchers = [
    voucher({ type: 'receipt', amount: 80 }),
    voucher({ type: 'payment', amount: 30 }),
    voucher({ type: 'receipt', amount: 7, date: '2026-12-22' }),
  ];
  const s = calcDailySummary(invoices, vouchers, '2026-12-23');
  assert.equal(s.sales, 300);
  assert.equal(s.purchases, 200);
  assert.equal(s.receipts, 80);
  assert.equal(s.payments, 30);
  assert.equal(s.dayInvoices.length, 2);
  assert.equal(s.dayVouchers.length, 2);
});

test('calcSalesAnalysis: net sales, cogs, profit and margin', () => {
  const invoices = [
    invoice({ netTotal: 1000, lines: [line({ qty: 10, costAtSale: 60, total: 1000 })] }),
    invoice({
      docType: 'sale_return', netTotal: 200,
      lines: [line({ qty: 2, costAtSale: 60, total: 200 })],
    }),
    invoice({ docType: 'purchase', netTotal: 5000 }),
  ];
  const a = calcSalesAnalysis(invoices, [], '', '');
  assert.equal(a.grossSales, 1000);
  assert.equal(a.returnsTotal, 200);
  assert.equal(a.netSales, 800);
  assert.equal(a.netCogs, 480);
  assert.equal(a.grossProfit, 320);
  assert.equal(a.marginPct, 40);
  assert.equal(a.netProfit, 320);
});

test('operating expenses exclude linked, account and internal-transfer payments', () => {
  const vouchers = [
    voucher({ type: 'payment', amount: 100, category: 'إيجار' }),
    voucher({ type: 'payment', amount: 200, linkedInvoiceId: 'inv1' }),
    voucher({ type: 'payment', amount: 300, accountId: 'sup1' }),
    voucher({ type: 'payment', amount: 400, category: 'تحويل داخلي بين الخزائن' }),
    voucher({ type: 'receipt', amount: 500 }),
  ];
  const a = calcSalesAnalysis([invoice({ netTotal: 1000 })], vouchers, '', '');
  assert.equal(a.operatingExpenses, 100);
  assert.equal(a.expenseVouchers.length, 1);
});

test('date range filters sales, returns and expenses inclusively', () => {
  const invoices = [
    invoice({ netTotal: 100, date: '2026-12-01' }),
    invoice({ netTotal: 200, date: '2026-12-15' }),
    invoice({ netTotal: 400, date: '2026-12-31' }),
  ];
  const vouchers = [
    voucher({ type: 'payment', amount: 10, date: '2026-12-15' }),
    voucher({ type: 'payment', amount: 20, date: '2026-11-30' }),
  ];
  const a = calcSalesAnalysis(invoices, vouchers, '2026-12-10', '2026-12-20');
  assert.equal(a.grossSales, 200);
  assert.equal(a.operatingExpenses, 10);
});

test('top items and customers are net of returns and clamped at zero', () => {
  const invoices = [
    invoice({
      accountId: 'c1', accountName: 'أحمد', netTotal: 300,
      lines: [line({ itemId: 'a', itemName: 'أ', qty: 3, total: 300 })],
    }),
    invoice({
      accountId: 'c2', accountName: 'سارة', netTotal: 500,
      lines: [line({ itemId: 'b', itemName: 'ب', qty: 5, total: 500 })],
    }),
    invoice({
      docType: 'sale_return', accountId: 'c2', accountName: 'سارة', netTotal: 600,
      lines: [line({ itemId: 'b', itemName: 'ب', qty: 6, total: 600 })],
    }),
    // Return for an item/customer never sold: ignored, no crash.
    invoice({
      docType: 'sale_return', accountId: 'ghost', accountName: 'شبح', netTotal: 50,
      lines: [line({ itemId: 'ghost-item', qty: 1, total: 50 })],
    }),
  ];
  const a = calcSalesAnalysis(invoices, [], '', '');
  assert.deepEqual(a.topItems, [{ name: 'أ', qty: 3, revenue: 300 }]);
  assert.equal(a.maxItemRev, 300);
  assert.deepEqual(a.topCustomers, [{ name: 'أحمد', count: 1, total: 300 }]);
});

test('empty data yields zeros and maxItemRev floor of 1', () => {
  const a = calcSalesAnalysis([], [], '', '');
  assert.equal(a.netSales, 0);
  assert.equal(a.marginPct, 0);
  assert.equal(a.netProfit, 0);
  assert.deepEqual(a.topItems, []);
  assert.equal(a.maxItemRev, 1);
});
