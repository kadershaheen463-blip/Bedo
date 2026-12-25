import { useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { formatMoney } from '../store/erpStore';
import { ErpDatabase, TreasuryVoucher } from '../types/erp';
import { editVoucherInDb, round2, voucherDiscount } from '../lib/settlement';

interface Props {
  db: ErpDatabase;
  voucher: TreasuryVoucher;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
  onClose: () => void;
}

/** تعديل سند بعد التحصيل/السداد وإرجاع فلوس جزئيًا أو كليًا. */
export function VoucherEditModal({ db, voucher, onUpdateDb, onClose }: Props) {
  const [amount, setAmount] = useState(String(voucher.amount));
  const [discount, setDiscount] = useState(String(voucherDiscount(voucher)));
  const [date, setDate] = useState(voucher.date);
  const [treasuryId, setTreasuryId] = useState(voucher.treasuryAccountId || db.treasuryAccounts[0]?.id || '');
  const [notes, setNotes] = useState(voucher.notes);
  const [refundInput, setRefundInput] = useState('');
  const [refundApplied, setRefundApplied] = useState(0);
  const [warning, setWarning] = useState('');

  const currency = db.settings.currency;

  function applyRefund() {
    const amt = round2(Number(refundInput) || 0);
    if (amt <= 0) return;
    setAmount((prev) => String(Math.max(0, round2((Number(prev) || 0) - amt))));
    setRefundApplied((p) => round2(p + amt));
    setRefundInput('');
    setWarning('');
  }

  function refundAll() {
    setRefundApplied((p) => round2(p + (Number(amount) || 0)));
    setAmount('0');
    setRefundInput('');
    setWarning('');
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if ((Number(refundInput) || 0) > 0) {
      setWarning('كتبت مبلغ إرجاع ولم تضغط «خصم المرتجع» بعد. اضغط الزر أولًا أو امسح المبلغ حتى لا يُحفظ بالخطأ.');
      return;
    }
    const trs = db.treasuryAccounts.find((t) => t.id === treasuryId);
    onUpdateDb((prev) =>
      editVoucherInDb(prev, voucher.id, {
        amount: Number(amount) || 0,
        settlementDiscount: Number(discount) || 0,
        date,
        treasuryAccountId: trs?.id,
        treasuryAccountName: trs?.name,
        notes: notes.trim(),
      })
    );
    onClose();
  }

  const inputCls =
    'w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white';
  const labelCls = 'block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1';

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4 no-print" role="dialog" aria-modal="true">
      <form onSubmit={handleSave} className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 border-b border-black/10 dark:border-white/10 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">تعديل / إرجاع سند {voucher.number}</h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              {voucher.accountName || voucher.category} · الأصلي نقدي {formatMoney(voucher.amount, currency)}
              {voucherDiscount(voucher) > 0 ? ` + خصم ${formatMoney(voucherDiscount(voucher), currency)}` : ''}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"><X className="w-4 h-4" /></button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>المبلغ النقدي</label>
            <input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>الخصم المسموح به/المكتسب</label>
            <input type="number" min="0" step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>الخزينة</label>
            <select value={treasuryId} onChange={(e) => setTreasuryId(e.target.value)} className={inputCls}>
              {db.treasuryAccounts.map((t) => (<option key={t.id} value={t.id}>{t.name}</option>))}
            </select>
          </div>
          <div>
            <label className={labelCls}>التاريخ</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </div>
        </div>

        <div className="border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
          <label className={labelCls}>إرجاع فلوس من هذا السند</label>
          <div className="flex gap-2">
            <input type="number" min="0" step="0.01" value={refundInput} onChange={(e) => setRefundInput(e.target.value)} placeholder="مبلغ الإرجاع" className={inputCls} />
            <button type="button" onClick={applyRefund} className="px-3 py-2 text-xs font-bold bg-amber-600 text-white whitespace-nowrap cursor-pointer">خصم المرتجع</button>
            <button type="button" onClick={refundAll} className="px-3 py-2 text-xs font-bold border border-amber-600 text-amber-700 dark:text-amber-400 whitespace-nowrap cursor-pointer inline-flex items-center gap-1">
              <RotateCcw className="w-3.5 h-3.5" /> إرجاع الكل
            </button>
          </div>
          {refundApplied > 0 && (
            <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">سيُرجع {formatMoney(refundApplied, currency)} ويُحدَّث رصيد الخزينة والحساب والفاتورة المرتبطة عند الحفظ.</p>
          )}
          {warning && <p className="text-[11px] font-bold text-rose-600">{warning}</p>}
        </div>

        <div>
          <label className={labelCls}>ملاحظات</label>
          <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} />
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-black/10 dark:border-white/10">
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer">إلغاء</button>
          <button type="submit" className="px-5 py-2 text-xs font-bold bg-[#1E3A8A] hover:bg-[#162C66] text-white cursor-pointer">حفظ التعديل</button>
        </div>
      </form>
    </div>
  );
}
