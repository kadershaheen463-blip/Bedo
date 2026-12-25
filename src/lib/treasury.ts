import { TreasuryVoucher, VoucherType } from '../types/erp';

export interface TreasuryFilter {
  filterType: 'all' | VoucherType;
  filterTreasury: string;
  search: string;
  rangeFrom: string;
  rangeTo: string;
}

export interface TreasurySearchHelpers {
  normalize: (s: string) => string;
  rank: (q: string, primary: string, others: (string | undefined)[]) => number;
}

/** فلترة سندات الخزينة بالنوع والخزنة والفترة والبحث، بنفس منطق شاشة الخزينة. */
export function filterVouchers(
  vouchers: TreasuryVoucher[],
  f: TreasuryFilter,
  helpers: TreasurySearchHelpers
): TreasuryVoucher[] {
  const q = helpers.normalize(f.search);
  const base = vouchers.filter((v) => {
    if (f.filterType !== 'all' && v.type !== f.filterType) return false;
    if (f.filterTreasury !== 'all' && (v.treasuryAccountId || 'trs_cash') !== f.filterTreasury) {
      return false;
    }
    if (f.rangeFrom && v.date < f.rangeFrom) return false;
    if (f.rangeTo && v.date > f.rangeTo) return false;
    return true;
  });
  if (!q) return base;
  return base
    .map((v) => ({
      v,
      rank: helpers.rank(q, v.accountName || v.category, [
        v.number,
        v.date,
        v.category,
        v.notes,
        v.treasuryAccountName,
      ]),
    }))
    .filter((entry) => entry.rank !== -1)
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.v);
}

/** إجماليات السندات المعروضة: قبض وصرف وصافي. */
export function calcVoucherTotals(vouchers: TreasuryVoucher[]) {
  let receipts = 0;
  let payments = 0;
  for (const v of vouchers) {
    if (v.type === 'receipt') receipts += v.amount;
    else payments += v.amount;
  }
  return { receipts, payments, net: receipts - payments };
}
