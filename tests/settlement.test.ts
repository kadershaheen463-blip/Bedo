import assert from 'node:assert/strict';
import test from 'node:test';
import { calcAccountStatement } from '../src/lib/accounts';
import {
  calcInvoiceRemaining,
  deleteVoucherFromDb,
  editVoucherInDb,
  remainingAsDiscount,
  voucherAccountEffect,
} from '../src/lib/settlement';
import { Account, ErpDatabase, InvoiceDocument, TreasuryVoucher } from '../src/types/erp';

const customer: Account = {
  id: 'acc1', name: 'عميل', type: 'customer', phone: '', address: '',
  openingBalance: 0, balance: 0, notes: '', createdAt: '2026-01-01',
};
const invoice: InvoiceDocument = {
  id: 'inv1', number: 'S-1001', docType: 'sale', date: '2026-01-01',
  warehouseId: 'wh', warehouseName: 'مخزن', accountId: 'acc1', accountName: 'عميل',
  lines: [], subtotal: 1000, discountTotal: 0, taxRate: 0, taxAmount: 0,
  netTotal: 1000, paidAmount: 900, settlementDiscountTotal: 100, remainingAmount: 0,
  notes: '', createdAt: '2026-01-01',
};
const voucher: TreasuryVoucher = {
  id: 'v1', number: 'R-3001', type: 'receipt', date: '2026-01-02', amount: 900,
  settlementDiscount: 100, accountId: 'acc1', accountName: 'عميل',
  linkedInvoiceId: 'inv1', category: 'تحصيل فاتورة', notes: 'تحصيل فاتورة S-1001',
  createdAt: '2026-01-02',
};

function db(balance = 0): ErpDatabase {
  return {
    settings: {} as ErpDatabase['settings'], users: [], treasuryAccounts: [],
    warehouses: [], items: [], accounts: [{ ...customer, balance }],
    invoices: [{ ...invoice }], vouchers: [{ ...voucher }],
    warehouseOps: [], installmentPlans: [],
  };
}

test('الباقي خصم يغلق الفرق بعد النقدي', () => {
  assert.equal(remainingAsDiscount(1000, 900), 100);
  assert.equal(remainingAsDiscount(1000, 1200), 0);
});

test('أثر السند على الحساب نقدي + خصم، والخزينة نقدي فقط', () => {
  assert.equal(voucherAccountEffect(voucher), 1000);
  assert.equal(voucher.amount, 900);
});

test('متبقي الفاتورة سالب عند دفع أكبر من قيمتها', () => {
  assert.equal(calcInvoiceRemaining({ netTotal: 1000, paidAmount: 1100, settlementDiscountTotal: 0 }), -100);
});

test('إرجاع جزئي يحدّث الحساب والفاتورة', () => {
  const next = editVoucherInDb(db(0), 'v1', { amount: 700 });
  assert.equal(next.accounts[0].balance, 200);
  assert.equal(next.invoices[0].paidAmount, 700);
  assert.equal(next.invoices[0].remainingAmount, 200);
});

test('إرجاع الكل مع إلغاء الخصم يعيد الرصيد كاملًا', () => {
  const next = editVoucherInDb(db(0), 'v1', { amount: 0, settlementDiscount: 0 });
  assert.equal(next.accounts[0].balance, 1000);
  assert.equal(next.invoices[0].remainingAmount, 1000);
});

test('حذف سند يعكس النقدي والخصم', () => {
  const next = deleteVoucherFromDb(db(0), 'v1');
  assert.equal(next.vouchers.length, 0);
  assert.equal(next.accounts[0].balance, 1000);
  assert.equal(next.invoices[0].settlementDiscountTotal, 0);
});

test('كشف الحساب لا يكرر احتساب الخصم للسند المرتبط برقم الفاتورة', () => {
  const legacy = { ...voucher, linkedInvoiceId: undefined };
  const stmt = calcAccountStatement(customer, [invoice], [legacy], '', '');
  assert.equal(stmt.closingBalance, 0);
  const vRow = stmt.rows.find((r) => r.voucherId === 'v1');
  assert.equal(vRow?.decrease, 1000);
  assert.equal(vRow?.settlementDiscount, 100);
});
