import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcVoucherTotals, filterVouchers } from '../src/lib/treasury';
import { TreasuryVoucher } from '../src/types/erp';

function v(p: Partial<TreasuryVoucher>): TreasuryVoucher {
  return { id: 'v1', number: 'R-1', type: 'receipt', date: '2026-12-01', amount: 100, category: 'تحصيل', notes: '', createdAt: '', ...p };
}
const helpers = {
  normalize: (s: string) => s.trim().toLowerCase(),
  rank: (q: string, primary: string, others: (string | undefined)[]) =>
    primary.toLowerCase().includes(q) ? 0 : others.some((o) => o?.toLowerCase().includes(q)) ? 1 : -1,
};
const base = { filterType: 'all' as const, filterTreasury: 'all', search: '', rangeFrom: '', rangeTo: '' };
const list = [
  v({ id: 'a', amount: 100, date: '2026-12-01' }),
  v({ id: 'b', type: 'payment', amount: 40, date: '2026-12-05', treasuryAccountId: 'trs_bank', category: 'مصروفات' }),
  v({ id: 'c', amount: 60, date: '2026-12-10', accountName: 'عميل النور' }),
];

test('filter by type', () => {
  assert.deepEqual(filterVouchers(list, { ...base, filterType: 'payment' }, helpers).map((x) => x.id), ['b']);
});
test('legacy voucher without treasury counts as cash', () => {
  assert.deepEqual(filterVouchers(list, { ...base, filterTreasury: 'trs_cash' }, helpers).map((x) => x.id), ['a', 'c']);
  assert.deepEqual(filterVouchers(list, { ...base, filterTreasury: 'trs_bank' }, helpers).map((x) => x.id), ['b']);
});
test('date range inclusive', () => {
  assert.deepEqual(filterVouchers(list, { ...base, rangeFrom: '2026-12-05', rangeTo: '2026-12-10' }, helpers).map((x) => x.id), ['b', 'c']);
});
test('search matches account name and category, drops others', () => {
  assert.deepEqual(filterVouchers(list, { ...base, search: 'النور' }, helpers).map((x) => x.id), ['c']);
  assert.deepEqual(filterVouchers(list, { ...base, search: 'مصروفات' }, helpers).map((x) => x.id), ['b']);
  assert.equal(filterVouchers(list, { ...base, search: 'غير موجود' }, helpers).length, 0);
});
test('totals receipts payments net', () => {
  assert.deepEqual(calcVoucherTotals(list), { receipts: 160, payments: 40, net: 120 });
  assert.deepEqual(calcVoucherTotals([]), { receipts: 0, payments: 0, net: 0 });
});
