import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcAccountStatement, calcAccountTotals } from '../src/lib/accounts';
import { Account, InvoiceDocument, TreasuryVoucher } from '../src/types/erp';

function account(partial: Partial<Account>): Account {
  return {
    id: 'c1', name: 'عميل', type: 'customer', phone: '', address: '',
    openingBalance: 0, balance: 0, notes: '', createdAt: '', ...partial,
  };
}

function invoice(partial: Partial<InvoiceDocument>): InvoiceDocument {
  return {
    id: 'inv', number: 'S-1', docType: 'sale', date: '2026-12-20',
    warehouseId: '', warehouseName: '', accountId: 'c1', accountName: 'عميل',
    lines: [], subtotal: 100, discountTotal: 0, taxRate: 0,
    taxAmount: 0, netTotal: 100, paidAmount: 0, remainingAmount: 100,
    notes: '', createdAt: '', ...partial,
  };
}

function voucher(partial: Partial<TreasuryVoucher>): TreasuryVoucher {
  return {
    id: 'v', number: 'R-1', type: 'receipt', date: '2026-12-21', amount: 40,
    category: 'عام', notes: '', createdAt: '', accountId: 'c1', ...partial,
  };
}

test('calcAccountTotals sums positive balances per type only', () => {
  const totals = calcAccountTotals([
    account({ id: 'c1', type: 'customer', balance: 300 }),
    account({ id: 'c2', type: 'customer', balance: -50 }),
    account({ id: 's1', type: 'supplier', balance: 200 }),
    account({ id: 's2', type: 'supplier', balance: 0 }),
  ]);
  assert.deepEqual(totals, { customerReceivables: 300, supplierPayables: 200 });
});

test('calcAccountStatement returns empty statement without account', () => {
  const st = calcAccountStatement(null, [invoice({})], [voucher({})], '', '');
  assert.deepEqual(st, {
    periodOpeningBalance: 0, rows: [], totalIncrease: 0,
    totalDecrease: 0, closingBalance: 0,
  });
});

test('customer statement: sale increases, receipt decreases, quote excluded', () => {
  const st = calcAccountStatement(
    account({ openingBalance: 10 }),
    [
      invoice({ id: 'i1', netTotal: 100, paidAmount: 0 }),
      invoice({ id: 'i2', number: 'Q-1', docType: 'quote', netTotal: 999 }),
      invoice({ id: 'i3', accountId: 'other', netTotal: 500 }),
    ],
    [voucher({ amount: 40 })],
    '', ''
  );
  assert.equal(st.rows.length, 2);
  assert.equal(st.rows[0].balanceAfter, 110);
  assert.equal(st.rows[1].balanceAfter, 70);
  assert.equal(st.totalIncrease, 100);
  assert.equal(st.totalDecrease, 40);
  assert.equal(st.closingBalance, 70);
  assert.equal(st.periodOpeningBalance, 10);
});

test('linked voucher is not double counted in unlinked paid amount', () => {
  const st = calcAccountStatement(
    account({}),
    [invoice({ id: 'i1', netTotal: 100, paidAmount: 40 })],
    [voucher({ amount: 40, linkedInvoiceId: 'i1', date: '2026-12-20' })],
    '', ''
  );
  // Invoice row: increase 100, decrease 0 (paid fully via linked voucher).
  // Voucher row: decrease 40. Closing = 60.
  assert.equal(st.rows[0].decrease, 0);
  assert.equal(st.closingBalance, 60);
});

test('unlinked paid amount decreases balance on the invoice row', () => {
  const st = calcAccountStatement(
    account({}),
    [invoice({ id: 'i1', netTotal: 100, paidAmount: 30 })],
    [],
    '', ''
  );
  assert.equal(st.rows[0].increase, 100);
  assert.equal(st.rows[0].decrease, 30);
  assert.equal(st.closingBalance, 70);
});

test('sale return decreases balance', () => {
  const st = calcAccountStatement(
    account({ openingBalance: 100 }),
    [invoice({ id: 'i1', docType: 'sale_return', number: 'SR-1', netTotal: 25 })],
    [],
    '', ''
  );
  assert.equal(st.rows[0].decrease, 25);
  assert.equal(st.closingBalance, 75);
});

test('supplier statement: purchase increases, payment decreases, receipt increases', () => {
  const st = calcAccountStatement(
    account({ id: 's1', type: 'supplier' }),
    [invoice({ id: 'i1', accountId: 's1', docType: 'purchase', number: 'P-1', netTotal: 200 })],
    [
      voucher({ id: 'v1', accountId: 's1', type: 'payment', number: 'PMT-1', amount: 80 }),
      voucher({ id: 'v2', accountId: 's1', type: 'receipt', number: 'R-9', amount: 5, date: '2026-12-22' }),
    ],
    '', ''
  );
  assert.equal(st.closingBalance, 200 - 80 + 5);
  assert.equal(st.totalIncrease, 205);
  assert.equal(st.totalDecrease, 80);
});

test('date range folds earlier moves into period opening balance', () => {
  const st = calcAccountStatement(
    account({ openingBalance: 10 }),
    [
      invoice({ id: 'i1', date: '2026-12-01', netTotal: 100 }),
      invoice({ id: 'i2', number: 'S-2', date: '2026-12-15', netTotal: 50 }),
      invoice({ id: 'i3', number: 'S-3', date: '2027-01-05', netTotal: 999 }),
    ],
    [],
    '2026-12-10', '2026-12-31'
  );
  assert.equal(st.periodOpeningBalance, 110);
  assert.equal(st.rows.length, 1);
  assert.equal(st.rows[0].balanceAfter, 160);
  assert.equal(st.closingBalance, 160);
});
