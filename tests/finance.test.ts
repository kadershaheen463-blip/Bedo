import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInstallmentAmounts,
  buildInstallmentEntries,
  roundMoney,
} from '../src/lib/finance';
import {
  computeTreasuryAccountBalance,
  computeTreasuryBalance,
  formatMoney,
  getNextDocNumber,
  getSearchMatchRank,
  getTotalItemStock,
  isVoucherLinkedToInvoice,
  normalizeSearchText,
} from '../src/store/erpStore';
import { ErpDatabase } from '../src/types/erp';

function makeDb(partial: Partial<ErpDatabase>): ErpDatabase {
  return {
    settings: {} as ErpDatabase['settings'],
    users: [],
    treasuryAccounts: [],
    warehouses: [],
    items: [],
    accounts: [],
    invoices: [],
    vouchers: [],
    warehouseOps: [],
    installmentPlans: [],
    ...partial,
  };
}

test('roundMoney rounds to piasters', () => {
  assert.equal(roundMoney(10.005), 10.01);
  assert.equal(roundMoney(10.004), 10);
  assert.equal(roundMoney(0), 0);
});

test('installment amounts sum back to the financed total', () => {
  for (const [financed, count] of [
    [1000, 3],
    [999.99, 6],
    [500, 1],
    [12345.67, 12],
    [100, 60],
  ] as const) {
    const amounts = buildInstallmentAmounts(financed, count);
    assert.equal(amounts.length, count);
    const sum = amounts.reduce((a, b) => a + b, 0);
    assert.equal(roundMoney(sum), roundMoney(financed), `${financed}/${count}`);
  }
});

test('last installment absorbs the rounding remainder', () => {
  assert.deepEqual(buildInstallmentAmounts(1000, 3), [333.33, 333.33, 333.34]);
  assert.deepEqual(buildInstallmentAmounts(500, 1), [500]);
});

test('installment entries start one month after the start date', () => {
  let n = 0;
  const entries = buildInstallmentEntries(900, 3, '2026-01-15', () => `e${++n}`);
  assert.deepEqual(
    entries.map((e) => [e.id, e.index, e.dueDate, e.amount, e.paid]),
    [
      ['e1', 1, '2026-02-15', 300, false],
      ['e2', 2, '2026-03-15', 300, false],
      ['e3', 3, '2026-04-15', 300, false],
    ]
  );
});

test('treasury balance = opening + receipts - payments per account', () => {
  const db = makeDb({
    treasuryAccounts: [
      { id: 'trs_cash', name: 'Cash', kind: 'cash', openingBalance: 1000 },
      { id: 'trs_bank', name: 'Bank', kind: 'bank', openingBalance: 500 },
    ],
    vouchers: [
      { id: 'v1', number: 'R-3001', type: 'receipt', amount: 250, treasuryAccountId: 'trs_cash' },
      { id: 'v2', number: 'E-3001', type: 'payment', amount: 100, treasuryAccountId: 'trs_cash' },
      // Legacy voucher without an account falls back to trs_cash.
      { id: 'v3', number: 'R-3002', type: 'receipt', amount: 50 },
      { id: 'v4', number: 'E-3002', type: 'payment', amount: 200, treasuryAccountId: 'trs_bank' },
    ] as ErpDatabase['vouchers'],
  });
  assert.equal(computeTreasuryAccountBalance(db, 'trs_cash'), 1200);
  assert.equal(computeTreasuryAccountBalance(db, 'trs_bank'), 300);
  assert.equal(computeTreasuryBalance(db), 1500);
  assert.equal(computeTreasuryAccountBalance(db, 'missing'), 0);
});

test('next doc number continues after the highest existing number', () => {
  const db = makeDb({
    invoices: [{ number: 'S-1001' }, { number: 'S-1050' }, { number: 'P-2000' }] as ErpDatabase['invoices'],
    vouchers: [{ number: 'R-3005' }] as ErpDatabase['vouchers'],
    installmentPlans: [{ planNumber: 'INS-501' }] as ErpDatabase['installmentPlans'],
  });
  assert.equal(getNextDocNumber(db, 'S', 'invoice'), 'S-1051');
  assert.equal(getNextDocNumber(db, 'R', 'voucher'), 'R-3006');
  assert.equal(getNextDocNumber(db, 'INS', 'installment'), 'INS-502');
  // A prefix with no documents starts from the kind's base.
  assert.equal(getNextDocNumber(db, 'Q', 'invoice'), 'Q-1001');
  assert.equal(getNextDocNumber(makeDb({}), 'S', 'invoice'), 'S-1001');
});

test('voucher links to invoice by id, else by number in notes', () => {
  const inv = { id: 'inv1', number: 'S-1001' } as ErpDatabase['invoices'][number];
  const byId = { linkedInvoiceId: 'inv1', notes: '' } as ErpDatabase['vouchers'][number];
  const byNotes = { notes: 'دفعة مستند رقم S-1001 شكرا' } as ErpDatabase['vouchers'][number];
  const other = { notes: 'دفعة S-10012' } as ErpDatabase['vouchers'][number];
  assert.equal(isVoucherLinkedToInvoice(byId, inv), true);
  assert.equal(isVoucherLinkedToInvoice(byNotes, inv), true);
  assert.equal(isVoucherLinkedToInvoice(other, inv), false);
});

test('total item stock sums all warehouses and ignores junk', () => {
  const item = { stocks: { w1: 5, w2: 3, w3: 0 } } as never;
  assert.equal(getTotalItemStock(item), 8);
});

test('formatMoney always shows two decimals', () => {
  assert.equal(formatMoney(1234.5, 'ج.م'), '1,234.50 ج.م');
  assert.equal(formatMoney(0, 'ج.م'), '0.00 ج.م');
});

test('Arabic search normalization and ranking', () => {
  assert.equal(normalizeSearchText('  أحمد  الإسكندرية '), 'احمد الاسكندريه');
  assert.equal(getSearchMatchRank('احمد', 'أحمد علي'), 0);
  assert.equal(getSearchMatchRank('علي', 'أحمد علي'), 1);
  assert.equal(getSearchMatchRank('xyz', 'أحمد علي', ['xyz-123']), 3);
  assert.equal(getSearchMatchRank('zzz', 'أحمد علي'), -1);
});
