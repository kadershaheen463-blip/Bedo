import { isVoucherLinkedToInvoice } from '../store/erpStore';
import { Account, ErpDatabase, InvoiceDocument, TreasuryVoucher } from '../types/erp';

/**
 * منطق الخصم المسموح به/المكتسب عند التحصيل والسداد، وتعديل/إرجاع السندات.
 * - amount في السند = النقدي فقط (هو ما يدخل/يخرج من الخزينة).
 * - settlementDiscount = خصم يُخصم من رصيد الحساب ومن متبقي الفاتورة دون نقدي.
 */

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function voucherDiscount(v: TreasuryVoucher): number {
  return Math.max(0, round2(v.settlementDiscount ?? 0));
}

/** الأثر الكامل للسند على رصيد الحساب: نقدي + خصم. */
export function voucherAccountEffect(v: TreasuryVoucher): number {
  return round2(v.amount + voucherDiscount(v));
}

/** هل السند تحصيل/سداد عادي يقلل رصيد الحساب؟ (عكسه = رد مبلغ يزيد الرصيد) */
export function isNormalSettlement(account: Account, v: TreasuryVoucher): boolean {
  return account.type === 'customer' ? v.type === 'receipt' : v.type === 'payment';
}

/** تغيّر رصيد الحساب بسبب سند. */
export function voucherBalanceDelta(account: Account, v: TreasuryVoucher): number {
  const effect = voucherAccountEffect(v);
  return isNormalSettlement(account, v) ? -effect : effect;
}

/** متبقي الفاتورة بتوقيع: سالب يعني المدفوع أكبر من الفاتورة (رصيد دائن). */
export function calcInvoiceRemaining(inv: Pick<InvoiceDocument, 'netTotal' | 'paidAmount' | 'settlementDiscountTotal'>): number {
  return round2(inv.netTotal - inv.paidAmount - (inv.settlementDiscountTotal ?? 0));
}

/** زر «الباقي خصم»: الخصم الذي يغلق الفرق بعد النقدي المدفوع. */
export function remainingAsDiscount(due: number, cashPaid: number): number {
  return Math.max(0, round2(due - cashPaid));
}

function applyVoucherToInvoice(inv: InvoiceDocument, cashDelta: number, discountDelta: number): InvoiceDocument {
  const paidAmount = round2(inv.paidAmount + cashDelta);
  const settlementDiscountTotal = round2((inv.settlementDiscountTotal ?? 0) + discountDelta);
  return {
    ...inv,
    paidAmount,
    settlementDiscountTotal,
    remainingAmount: calcInvoiceRemaining({ netTotal: inv.netTotal, paidAmount, settlementDiscountTotal }),
  };
}

/**
 * تعديل سند موجود (مبلغ نقدي/خصم/تاريخ/خزينة/ملاحظات) مع تحديث رصيد الحساب
 * والفاتورة المرتبطة تلقائيًا بالفرق فقط. الإرجاع الجزئي/الكلي = تقليل amount.
 */
export function editVoucherInDb(
  db: ErpDatabase,
  voucherId: string,
  patch: Partial<Pick<TreasuryVoucher, 'amount' | 'settlementDiscount' | 'date' | 'treasuryAccountId' | 'treasuryAccountName' | 'notes'>>
): ErpDatabase {
  const old = db.vouchers.find((v) => v.id === voucherId);
  if (!old) return db;
  const next: TreasuryVoucher = {
    ...old,
    ...patch,
    amount: Math.max(0, round2(patch.amount ?? old.amount)),
    settlementDiscount: Math.max(0, round2(patch.settlementDiscount ?? old.settlementDiscount ?? 0)),
  };
  const cashDelta = round2(next.amount - old.amount);
  const discountDelta = round2(voucherDiscount(next) - voucherDiscount(old));

  let accounts = db.accounts;
  if (old.accountId) {
    accounts = db.accounts.map((acc) => {
      if (acc.id !== old.accountId) return acc;
      const delta = round2(voucherBalanceDelta(acc, next) - voucherBalanceDelta(acc, old));
      return { ...acc, balance: round2(acc.balance + delta) };
    });
  }

  let invoices = db.invoices;
  const linked = db.invoices.find((inv) => isVoucherLinkedToInvoice(old, inv));
  if (linked && (cashDelta !== 0 || discountDelta !== 0)) {
    // سندات الرد (عكس اتجاه الفاتورة) تقلل المدفوع
    const normalForInvoice =
      linked.docType === 'sale' || linked.docType === 'purchase_return'
        ? old.type === 'receipt'
        : old.type === 'payment';
    const sign = normalForInvoice ? 1 : -1;
    invoices = db.invoices.map((inv) =>
      inv.id === linked.id ? applyVoucherToInvoice(inv, sign * cashDelta, sign * discountDelta) : inv
    );
  }

  return {
    ...db,
    accounts,
    invoices,
    vouchers: db.vouchers.map((v) => (v.id === voucherId ? next : v)),
  };
}

/** حذف سند مع عكس أثره كاملًا (نقدي + خصم) على الحساب والفاتورة. */
export function deleteVoucherFromDb(db: ErpDatabase, voucherId: string): ErpDatabase {
  const old = db.vouchers.find((v) => v.id === voucherId);
  if (!old) return db;
  const zeroed = editVoucherInDb(db, voucherId, { amount: 0, settlementDiscount: 0 });
  return { ...zeroed, vouchers: zeroed.vouchers.filter((v) => v.id !== voucherId) };
}

/** سندات الدفع المرتبطة بفاتورة (منفصلة كما هي، لا تُدمج). */
export function linkedVouchers(db: ErpDatabase, inv: InvoiceDocument): TreasuryVoucher[] {
  return db.vouchers.filter((v) => isVoucherLinkedToInvoice(v, inv));
}

export function linkedTotals(db: ErpDatabase, inv: InvoiceDocument): { cash: number; discount: number } {
  const list = linkedVouchers(db, inv);
  return {
    cash: round2(list.reduce((s, v) => s + v.amount, 0)),
    discount: round2(list.reduce((s, v) => s + voucherDiscount(v), 0)),
  };
}
