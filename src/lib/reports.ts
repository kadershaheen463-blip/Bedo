import { InvoiceDocument, TreasuryVoucher } from '../types/erp';

/**
 * Pure report calculations extracted from ReportsView so the daily summary
 * and the sales / profit-and-loss analysis can be unit-tested.
 * Behaviour is identical to the original inline useMemo calculations.
 */

export interface DailySummary {
  dayInvoices: InvoiceDocument[];
  dayVouchers: TreasuryVoucher[];
  sales: number;
  purchases: number;
  receipts: number;
  payments: number;
}

export function calcDailySummary(
  invoices: InvoiceDocument[],
  vouchers: TreasuryVoucher[],
  selectedDate: string
): DailySummary {
  const dayInvoices = invoices.filter((i) => i.date === selectedDate && i.docType !== 'quote');
  const dayVouchers = vouchers.filter((v) => v.date === selectedDate);

  const sales = dayInvoices
    .filter((i) => i.docType === 'sale')
    .reduce((s, i) => s + i.netTotal, 0);
  const purchases = dayInvoices
    .filter((i) => i.docType === 'purchase')
    .reduce((s, i) => s + i.netTotal, 0);
  const receipts = dayVouchers
    .filter((v) => v.type === 'receipt')
    .reduce((s, v) => s + v.amount, 0);
  const payments = dayVouchers
    .filter((v) => v.type === 'payment')
    .reduce((s, v) => s + v.amount, 0);

  return { dayInvoices, dayVouchers, sales, purchases, receipts, payments };
}

export interface SalesAnalysis {
  grossSales: number;
  returnsTotal: number;
  netSales: number;
  netCogs: number;
  grossProfit: number;
  marginPct: number;
  expenseVouchers: TreasuryVoucher[];
  operatingExpenses: number;
  netProfit: number;
  topItems: { name: string; qty: number; revenue: number }[];
  maxItemRev: number;
  topCustomers: { name: string; count: number; total: number }[];
}

export function calcSalesAnalysis(
  invoices: InvoiceDocument[],
  vouchers: TreasuryVoucher[],
  rangeFrom: string,
  rangeTo: string
): SalesAnalysis {
  const inRange = (d: string) =>
    (!rangeFrom || d >= rangeFrom) && (!rangeTo || d <= rangeTo);

  const saleDocs = invoices.filter((i) => i.docType === 'sale' && inRange(i.date));
  const returnDocs = invoices.filter((i) => i.docType === 'sale_return' && inRange(i.date));

  const grossSales = saleDocs.reduce((s, i) => s + i.netTotal, 0);
  const returnsTotal = returnDocs.reduce((s, i) => s + i.netTotal, 0);
  const netSales = grossSales - returnsTotal;

  const cogs = saleDocs.reduce(
    (s, inv) =>
      s + inv.lines.reduce((ls, l) => ls + l.qty * (l.costAtSale || 0), 0),
    0
  );
  const returnsCogs = returnDocs.reduce(
    (s, inv) =>
      s + inv.lines.reduce((ls, l) => ls + l.qty * (l.costAtSale || 0), 0),
    0
  );
  const netCogs = Math.max(0, cogs - returnsCogs);
  const grossProfit = netSales - netCogs;
  const marginPct = netSales > 0 ? (grossProfit / netSales) * 100 : 0;

  // Operating expenses from treasury payment vouchers that are NOT linked to purchases/suppliers/transfers
  const expenseVouchers = vouchers.filter(
    (v) =>
      v.type === 'payment' &&
      !v.linkedInvoiceId &&
      !v.accountId &&
      v.category !== 'تحويل داخلي بين الخزائن' &&
      inRange(v.date)
  );
  const operatingExpenses = expenseVouchers.reduce((s, v) => s + v.amount, 0);
  const netProfit = grossProfit - operatingExpenses;

  // Top items by net revenue (sales minus returns)
  const itemMap = new Map<string, { name: string; qty: number; revenue: number }>();
  saleDocs.forEach((inv) => {
    inv.lines.forEach((line) => {
      const prev = itemMap.get(line.itemId) || {
        name: line.itemName,
        qty: 0,
        revenue: 0,
      };
      prev.qty += line.qty;
      prev.revenue += line.total;
      itemMap.set(line.itemId, prev);
    });
  });
  returnDocs.forEach((inv) => {
    inv.lines.forEach((line) => {
      const prev = itemMap.get(line.itemId);
      if (!prev) return;
      prev.qty = Math.max(0, prev.qty - line.qty);
      prev.revenue = Math.max(0, prev.revenue - line.total);
    });
  });
  const topItems = Array.from(itemMap.values())
    .filter((t) => t.revenue > 0)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 6);
  const maxItemRev = Math.max(1, ...topItems.map((t) => t.revenue));

  // Top customers (net of sales returns)
  const custMap = new Map<string, { name: string; count: number; total: number }>();
  saleDocs.forEach((inv) => {
    const prev = custMap.get(inv.accountId) || {
      name: inv.accountName,
      count: 0,
      total: 0,
    };
    prev.count += 1;
    prev.total += inv.netTotal;
    custMap.set(inv.accountId, prev);
  });
  returnDocs.forEach((inv) => {
    const prev = custMap.get(inv.accountId);
    if (!prev) return;
    prev.total = Math.max(0, prev.total - inv.netTotal);
  });
  const topCustomers = Array.from(custMap.values())
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, 6);

  return {
    grossSales,
    returnsTotal,
    netSales,
    netCogs,
    grossProfit,
    marginPct,
    expenseVouchers,
    operatingExpenses,
    netProfit,
    topItems,
    maxItemRev,
    topCustomers,
  };
}
