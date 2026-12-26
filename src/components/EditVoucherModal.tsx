import { useState } from 'react';
import { Edit3, RotateCcw, X } from 'lucide-react';
import { formatMoney, parseDecimalInput, VoucherEditInput } from '../store/erpStore';
import { ErpDatabase, TreasuryVoucher } from '../types/erp';

interface EditVoucherModalProps {
  voucher: TreasuryVoucher;
  db: ErpDatabase;
  onClose: () => void;
  onSave: (updates: VoucherEditInput) => void;
}

export function EditVoucherModal({ voucher, db, onClose, onSave }: EditVoucherModalProps) {
  const [amount, setAmount] = useState(String(Math.round((voucher.amount || 0) * 100) / 100));
  const [discountAmount, setDiscountAmount] = useState(
    String(Math.round((voucher.discountAmount || 0) * 100) / 100)
  );
  const [date, setDate] = useState(voucher.date);
  const [treasuryAccountId, setTreasuryAccountId] = useState(
    voucher.treasuryAccountId || db.treasuryAccounts[0]?.id || ''
  );
  const [category, setCategory] = useState(voucher.category);
  const [notes, setNotes] = useState(voucher.notes || '');
  const [refundInput, setRefundInput] = useState('');
  const [pendingRefundWarning, setPendingRefundWarning] = useState(false);

  const isReceipt = voucher.type === 'receipt';
  const origAmt = Math.round((voucher.amount || 0) * 100) / 100;
  const origDisc = Math.round((voucher.discountAmount || 0) * 100) / 100;

  const newAmt = Math.max(0, Math.round(((parseDecimalInput(amount) ?? 0) * 100)) / 100);
  const newDisc = voucher.accountId
    ? Math.max(0, Math.round(((parseDecimalInput(discountAmount) ?? 0) * 100)) / 100)
    : 0;

  const deltaAmt = Math.round((newAmt - origAmt) * 100) / 100;
  const deltaDisc = Math.round((newDisc - origDisc) * 100) / 100;
  const deltaTotal = Math.round((deltaAmt + deltaDisc) * 100) / 100;

  function applyQuickRefund() {
    const r = Math.max(0, Math.round(((parseDecimalInput(refundInput) ?? 0) * 100)) / 100);
    if (r <= 0) return;
    const currentCash = Math.max(0, Math.round(((parseDecimalInput(amount) ?? 0) * 100)) / 100);
    const actualRefund = Math.min(r, currentCash);
    if (actualRefund <= 0) return;
    const updatedCash = Math.max(0, Math.round((currentCash - actualRefund) * 100) / 100);
    setAmount(String(updatedCash));
    const tag = `رد/إرجاع مبلغ: ${formatMoney(actualRefund, db.settings.currency)}`;
    setNotes((prev) => (prev.trim() ? `${prev.trim()} — ${tag}` : tag));
    setRefundInput('');
    setPendingRefundWarning(false);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if ((parseDecimalInput(refundInput) ?? 0) > 0) {
      setPendingRefundWarning(true);
      return;
    }
    onSave({
      amount: newAmt,
      discountAmount: newDisc,
      date: date || voucher.date,
      treasuryAccountId,
      category,
      notes,
    });
  }

  const discLabel = isReceipt ? 'خصم مسموح به' : 'خصم مكتسب';

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/65 flex items-center justify-center p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label="تعديل سند التحصيل / السداد"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-3 border-b border-black/10 dark:border-white/10 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Edit3 className="w-4 h-4 text-[#00A8E8]" />
              تعديل {isReceipt ? 'سند قبض / تحصيل' : 'سند صرف / سداد'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 font-mono-num">
              {voucher.number}
              {voucher.accountName ? ` · ${voucher.accountName}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Original summary */}
        <div className="bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
          <span className="text-slate-600 dark:text-zinc-300">
            القيمة المسجلة حالياً:{' '}
            <strong className="font-mono-num text-slate-900 dark:text-white">
              {formatMoney(origAmt, db.settings.currency)}
            </strong>
            {origDisc > 0 && (
              <span className="text-amber-700 dark:text-amber-400 mr-1.5 font-mono-num">
                (+ خصم {formatMoney(origDisc, db.settings.currency)})
              </span>
            )}
          </span>
        </div>

        {/* Quick Partial Refund Helper */}
        {origAmt > 0 && (
          <div className="bg-amber-500/10 border border-amber-500/35 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إرجاع جزء من المبلغ (رد فلوس للعميل / استرداد)</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={refundInput}
                onChange={(e) => {
                  setRefundInput(e.target.value);
                  setPendingRefundWarning(false);
                }}
                placeholder="اكتب المبلغ المراد إرجاعه..."
                className="flex-1 px-2.5 py-1.5 text-xs font-mono-num bg-white dark:bg-zinc-900 border border-amber-500/40 text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={applyQuickRefund}
                disabled={(parseDecimalInput(refundInput) ?? 0) <= 0}
                className="px-3 py-1.5 text-xs font-bold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white whitespace-nowrap cursor-pointer"
              >
                خصم المرتجع
              </button>
              <button
                type="button"
                onClick={() => {
                  const currentCash = Math.max(0, Math.round(((parseDecimalInput(amount) ?? 0) * 100)) / 100);
                  if (currentCash <= 0) return;
                  setAmount('0');
                  const tag = `رد كامل المبلغ: ${formatMoney(currentCash, db.settings.currency)}`;
                  setNotes((prev) => (prev.trim() ? `${prev.trim()} — ${tag}` : tag));
                  setRefundInput('');
                  setPendingRefundWarning(false);
                }}
                className="px-2.5 py-1.5 text-[11px] font-bold border border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 whitespace-nowrap cursor-pointer"
              >
                إرجاع الكل
              </button>
            </div>
            {pendingRefundWarning && (
              <div className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                اضغط زر «خصم المرتجع» أولاً لتطبيق المبلغ المرتجع قبل الحفظ.
              </div>
            )}
          </div>
        )}

        <div className="space-y-3">
          <div className={`grid gap-3 ${voucher.accountId ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                المبلغ النقدي بعد التعديل
              </label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                required
              />
            </div>
            {voucher.accountId && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  {discLabel}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-amber-500/40 text-amber-700 dark:text-amber-400"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                الخزينة / الحساب المالي
              </label>
              <select
                value={treasuryAccountId}
                onChange={(e) => setTreasuryAccountId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
              >
                {db.treasuryAccounts.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                التاريخ
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              البند / التصنيف
            </label>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              البيان / سبب التعديل أو الإرجاع
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: تم إرجاع مبلغ للعميل..."
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
            />
          </div>

          {/* Live Impact Preview */}
          {(deltaAmt !== 0 || deltaDisc !== 0) && (
            <div className="bg-slate-50 dark:bg-zinc-800/80 border border-black/10 dark:border-white/10 p-2.5 text-xs space-y-1">
              {deltaAmt !== 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-zinc-300">
                    {isReceipt
                      ? deltaAmt < 0
                        ? 'سيخرج من الخزينة (مرتجع):'
                        : 'سيُضاف للخزينة:'
                      : deltaAmt < 0
                        ? 'سيعود إلى الخزينة:'
                        : 'سيخرج من الخزينة:'}
                  </span>
                  <strong
                    className={`font-mono-num ${
                      (isReceipt ? deltaAmt : -deltaAmt) >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatMoney(Math.abs(deltaAmt), db.settings.currency)}
                  </strong>
                </div>
              )}
              {voucher.accountId && deltaTotal !== 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-zinc-300">
                    {deltaTotal < 0
                      ? 'سيعود على رصيد الحساب:'
                      : 'سيُخصم إضافياً من الحساب:'}
                  </span>
                  <strong className="font-mono-num text-amber-700 dark:text-amber-400">
                    {formatMoney(Math.abs(deltaTotal), db.settings.currency)}
                  </strong>
                </div>
              )}
              {voucher.linkedInvoiceId && (
                <div className="text-[11px] text-slate-500 dark:text-zinc-400 pt-0.5">
                  سيتم تحديث إجمالي والمدفوع والمتبقي في الفاتورة المرتبطة تلقائياً.
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-black/10 dark:border-white/10">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="submit"
            className="px-5 py-2 text-xs font-bold bg-[#00A8E8] hover:bg-[#0092cb] text-white cursor-pointer"
          >
            حفظ التعديل
          </button>
        </div>
      </form>
    </div>
  );
}
