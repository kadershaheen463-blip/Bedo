import { getDocTypeMeta, isVoucherLinkedToInvoice } from '../store/erpStore';
import { Account, InvoiceDocument, InvoiceLine, TreasuryVoucher } from '../types/erp';
import { voucherAccountEffect, voucherDiscount } from './settlement';

/**
 * Pure account calculations extracted from AccountsView so the receivables /
 * payables totals and the account statement can be unit-tested.
 * Behaviour is identical to the original inline useMemo calculations.
 */

export function calcAccountTotals(accounts: Account[]): {
  customerReceivables: number;
  supplierPayables: number;
} {
  const customerReceivables = accounts
    .filter((a) => a.type === 'customer' && a.balance > 0)
    .reduce((s, a) => s + a.balance, 0);
  const supplierPayables = accounts
    .filter((a) => a.type === 'supplier' && a.balance > 0)
    .reduce((s, a) => s + a.balance, 0);
  return { customerReceivables, supplierPayables };
}

export interface StatementRow {
  id: string;
  date: string;
  number: string;
  label: string;
  increase: number;
  decrease: number;
  balanceAfter: number;
  lines?: InvoiceLine[];
  subtotal?: number;
  discountTotal?: number;
  taxRate?: number;
  taxAmount?: number;
  warehouseName?: string;
  settlementDiscount?: number;
  voucherId?: string;
}

export interface AccountStatement {
  periodOpeningBalance: number;
  rows: StatementRow[];
  totalIncrease: number;
  totalDecrease: number;
  closingBalance: number;
}

export function calcAccountStatement(
  statementAccount: Account | null,
  invoices: InvoiceDocument[],
  vouchers: TreasuryVoucher[],
  stmtFromDate: string,
  stmtToDate: string
): AccountStatement {
  if (!statementAccount) {
    return {
      periodOpeningBalance: 0,
      rows: [],
      totalIncrease: 0,
      totalDecrease: 0,
      closingBalance: 0,
    };
  }

  const isCustomer = statementAccount.type === 'customer';
  const accountVouchers = vouchers.filter((v) => v.accountId === statementAccount.id);
  const rawMoves: Array<StatementRow & { sortOrder: number }> = [];

  for (const inv of invoices) {
    if (inv.accountId !== statementAccount.id || inv.docType === 'quote') continue;
    // أثر السندات المرتبطة كاملًا (نقدي + خصم) حتى لا يُحتسب الخصم مرتين
    // للسندات القديمة المرتبطة برقم الفاتورة في الملاحظات.
    const linkedVoucherSum = accountVouchers
      .filter((v) => isVoucherLinkedToInvoice(v, inv))
      .reduce((s, v) => s + voucherAccountEffect(v), 0);
    const metaLabel = getDocTypeMeta(inv.docType).title;
    const unlinkedPaid = Math.max(0, inv.paidAmount + (inv.settlementDiscountTotal ?? 0) - linkedVoucherSum);

    if (inv.docType === 'sale' || inv.docType === 'purchase') {
      rawMoves.push({
        id: inv.id,
        date: inv.date,
        sortOrder: 1,
        number: inv.number,
        label: metaLabel + (inv.notes ? ` — ${inv.notes}` : ''),
        increase: inv.netTotal,
        decrease: unlinkedPaid,
        balanceAfter: 0,
        lines: inv.lines,
        subtotal: inv.subtotal,
        discountTotal: inv.discountTotal,
        taxRate: inv.taxRate,
        taxAmount: inv.taxAmount,
        warehouseName: inv.warehouseName,
      });
    } else {
      rawMoves.push({
        id: inv.id,
        date: inv.date,
        sortOrder: 1,
        number: inv.number,
        label: metaLabel + (inv.notes ? ` — ${inv.notes}` : ''),
        increase: unlinkedPaid,
        decrease: inv.netTotal,
        balanceAfter: 0,
        lines: inv.lines,
        subtotal: inv.subtotal,
        discountTotal: inv.discountTotal,
        taxRate: inv.taxRate,
        taxAmount: inv.taxAmount,
        warehouseName: inv.warehouseName,
      });
    }
  }

  for (const v of accountVouchers) {
    const increasesBalance = isCustomer ? v.type === 'payment' : v.type === 'receipt';
    const effect = voucherAccountEffect(v);
    const disc = voucherDiscount(v);
    rawMoves.push({
      id: v.id,
      date: v.date,
      sortOrder: 2,
      number: v.number,
      label:
        (v.type === 'receipt' ? 'سند قبض نقدي' : 'سند صرف نقدي') +
        (disc > 0 ? ` (نقدي ${v.amount} + خصم ${disc})` : '') +
        (v.notes ? ` — ${v.notes}` : ''),
      increase: increasesBalance ? effect : 0,
      decrease: increasesBalance ? 0 : effect,
      balanceAfter: 0,
      settlementDiscount: disc,
      voucherId: v.id,
    });
  }

  rawMoves.sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    if (d !== 0) return d;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.number.localeCompare(b.number);
  });

  let running = statementAccount.openingBalance || 0;
  let periodOpeningBalance = running;
  const rows: StatementRow[] = [];
  let totalIncrease = 0;
  let totalDecrease = 0;

  for (const m of rawMoves) {
    const delta = m.increase - m.decrease;
    if (stmtFromDate && m.date < stmtFromDate) {
      running += delta;
      periodOpeningBalance = running;
      continue;
    }
    if (stmtToDate && m.date > stmtToDate) {
      continue;
    }
    running += delta;
    totalIncrease += m.increase;
    totalDecrease += m.decrease;
    rows.push({
      id: m.id,
      date: m.date,
      number: m.number,
      label: m.label,
      increase: m.increase,
      decrease: m.decrease,
      balanceAfter: running,
      lines: m.lines,
      subtotal: m.subtotal,
      discountTotal: m.discountTotal,
      taxRate: m.taxRate,
      taxAmount: m.taxAmount,
      warehouseName: m.warehouseName,
      settlementDiscount: m.settlementDiscount,
      voucherId: m.voucherId,
    });
  }

  return {
    periodOpeningBalance,
    rows,
    totalIncrease,
    totalDecrease,
    closingBalance: running,
  };
}
