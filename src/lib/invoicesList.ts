import { InvoiceDocType, InvoiceDocument } from '../types/erp';

export interface InvoicesFilter {
  filterDoc: 'all' | InvoiceDocType;
  search: string;
  rangeFrom: string;
  rangeTo: string;
}

export interface InvoicesSearchHelpers {
  normalize: (s: string) => string;
  rank: (q: string, primary: string, others: (string | undefined)[]) => number;
}

/** فلترة قائمة المستندات بالنوع والفترة والبحث، بنفس منطق شاشة الفواتير. */
export function filterInvoices(
  invoices: InvoiceDocument[],
  f: InvoicesFilter,
  helpers: InvoicesSearchHelpers
): InvoiceDocument[] {
  const q = helpers.normalize(f.search);
  const base = invoices.filter((inv) => {
    if (f.filterDoc !== 'all' && inv.docType !== f.filterDoc) return false;
    if (f.rangeFrom && inv.date < f.rangeFrom) return false;
    if (f.rangeTo && inv.date > f.rangeTo) return false;
    return true;
  });
  if (!q) return base;
  return base
    .map((inv) => ({
      inv,
      rank: helpers.rank(q, inv.accountName, [inv.number, inv.warehouseName, inv.date]),
    }))
    .filter((entry) => entry.rank !== -1)
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.inv);
}

/** إجماليات المستندات المعروضة، مع صافي المبيعات والمشتريات بعد المرتجعات. */
export function calcInvoiceTotals(invoices: InvoiceDocument[]) {
  return invoices.reduce(
    (acc, inv) => {
      const saleDelta =
        inv.docType === 'sale' ? inv.netTotal : inv.docType === 'sale_return' ? -inv.netTotal : 0;
      const purchaseDelta =
        inv.docType === 'purchase'
          ? inv.netTotal
          : inv.docType === 'purchase_return'
            ? -inv.netTotal
            : 0;
      return {
        netTotal: acc.netTotal + inv.netTotal,
        paidAmount: acc.paidAmount + inv.paidAmount,
        remainingAmount: acc.remainingAmount + inv.remainingAmount,
        netSales: acc.netSales + saleDelta,
        netPurchases: acc.netPurchases + purchaseDelta,
      };
    },
    { netTotal: 0, paidAmount: 0, remainingAmount: 0, netSales: 0, netPurchases: 0 }
  );
}
