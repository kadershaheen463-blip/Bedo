import { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Coins,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  computeTreasuryAccountBalance,
  computeTreasuryBalance,
  exportToCsv,
  formatMoney,
  getNextDocNumber,
  getSearchMatchRank,
  normalizeSearchText,
  todayISO,
  uid,
} from '../store/erpStore';
import { ErpDatabase, TreasuryAccount, TreasuryVoucher, VoucherType } from '../types/erp';
import { SearchableAccountSelect } from './SearchableAccountSelect';
import { calcVoucherTotals, filterVouchers } from '../lib/treasury';
import { deleteVoucherFromDb, remainingAsDiscount, round2, voucherDiscount } from '../lib/settlement';
import { VoucherEditModal } from './VoucherEditModal';

interface TreasuryViewProps {
  db: ErpDatabase;
  initialVoucherType?: VoucherType;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
}

export function TreasuryView({
  db,
  initialVoucherType = 'receipt',
  onUpdateDb,
}: TreasuryViewProps) {
  const [voucherType, setVoucherType] = useState<VoucherType>(initialVoucherType);
  const [date, setDate] = useState(todayISO());
  const [amount, setAmount] = useState('');
  const [discount, setDiscount] = useState('0');
  const [editVoucher, setEditVoucher] = useState<TreasuryVoucher | null>(null);
  const [treasuryAccountId, setTreasuryAccountId] = useState(
    db.treasuryAccounts[0]?.id || 'trs_cash'
  );
  const [accountId, setAccountId] = useState('');
  const [category, setCategory] = useState(
    initialVoucherType === 'receipt' ? 'تحصيل من عميل' : 'مصروفات تشغيل'
  );
  const [notes, setNotes] = useState('');
  const [filterType, setFilterType] = useState<'all' | VoucherType>('all');
  const [filterTreasury, setFilterTreasury] = useState('all');
  const [voucherSearch, setVoucherSearch] = useState('');
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [feedback, setFeedback] = useState('');

  // Add Cashbox / Transfer Modal
  const [isAddBoxOpen, setIsAddBoxOpen] = useState(false);
  const [newBoxName, setNewBoxName] = useState('');
  const [newBoxKind, setNewBoxKind] = useState<TreasuryAccount['kind']>('cash');
  const [newBoxOpening, setNewBoxOpening] = useState('0');

  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [transferFrom, setTransferFrom] = useState(db.treasuryAccounts[0]?.id || '');
  const [transferTo, setTransferTo] = useState(db.treasuryAccounts[1]?.id || '');
  const [transferAmt, setTransferAmt] = useState('');
  const [confirmDeleteVoucher, setConfirmDeleteVoucher] = useState<TreasuryVoucher | null>(null);
  const [printVoucher, setPrintVoucher] = useState<TreasuryVoucher | null>(null);

  const totalBalance = useMemo(() => computeTreasuryBalance(db), [db]);

  const filteredVouchers = useMemo(
    () =>
      filterVouchers(
        db.vouchers,
        { filterType, filterTreasury, search: voucherSearch, rangeFrom, rangeTo },
        { normalize: normalizeSearchText, rank: getSearchMatchRank }
      ),
    [db.vouchers, filterType, filterTreasury, voucherSearch, rangeFrom, rangeTo]
  );

  const filteredTotals = useMemo(() => calcVoucherTotals(filteredVouchers), [filteredVouchers]);

  function switchVoucherType(next: VoucherType) {
    setVoucherType(next);
    setAccountId('');
    setCategory(next === 'receipt' ? 'تحصيل من عميل' : 'مصروفات تشغيل');
  }

  function handleCreateVoucher(e: React.FormEvent) {
    e.preventDefault();
    const amt = Math.max(0, round2(Number(amount) || 0));
    const disc = accountId ? Math.max(0, round2(Number(discount) || 0)) : 0;
    if (amt + disc <= 0) return;

    const linkedAccount = db.accounts.find((a) => a.id === accountId);
    const trsAcc =
      db.treasuryAccounts.find((t) => t.id === treasuryAccountId) || db.treasuryAccounts[0];

    onUpdateDb((prev) => {
      const num = getNextDocNumber(
        prev,
        voucherType === 'receipt' ? 'R' : 'E',
        'voucher'
      );
      const newVoucher: TreasuryVoucher = {
        id: uid('vch'),
        number: num,
        type: voucherType,
        date,
        amount: amt,
        settlementDiscount: disc,
        treasuryAccountId: trsAcc?.id,
        treasuryAccountName: trsAcc?.name,
        accountId: linkedAccount?.id,
        accountName: linkedAccount?.name,
        category: category.trim() || (voucherType === 'receipt' ? 'إيراد نقدي' : 'مصروف نقدي'),
        notes: notes.trim(),
        createdAt: todayISO(),
      };

      const nextAccounts = linkedAccount
        ? prev.accounts.map((acc) => {
            if (acc.id !== linkedAccount.id) return acc;
            if (voucherType === 'receipt') {
              return {
                ...acc,
                balance: round2(acc.type === 'customer' ? acc.balance - amt - disc : acc.balance + amt + disc),
              };
            }
            return {
              ...acc,
              balance: round2(acc.type === 'supplier' ? acc.balance - amt - disc : acc.balance + amt + disc),
            };
          })
        : prev.accounts;

      return {
        ...prev,
        vouchers: [newVoucher, ...prev.vouchers],
        accounts: nextAccounts,
      };
    });

    setAmount('');
    setDiscount('0');
    setNotes('');
    setFeedback(
      voucherType === 'receipt'
        ? 'تم تسجيل سند القبض وتحديث رصيد الخزينة والحساب بنجاح.'
        : 'تم تسجيل سند الصرف وخصم المبلغ من الخزينة بنجاح.'
    );
    setTimeout(() => setFeedback(''), 3500);
  }

  function handleDeleteVoucher(v: TreasuryVoucher) {
    onUpdateDb((prev) => deleteVoucherFromDb(prev, v.id));
    setConfirmDeleteVoucher(null);
  }

  function handlePrintVoucher(v: TreasuryVoucher) {
    setPrintVoucher(v);
    setTimeout(() => window.print(), 80);
  }

  function handleAddCashbox(e: React.FormEvent) {
    e.preventDefault();
    if (!newBoxName.trim()) return;
    onUpdateDb((prev) => ({
      ...prev,
      treasuryAccounts: [
        ...prev.treasuryAccounts,
        {
          id: uid('trs'),
          name: newBoxName.trim(),
          kind: newBoxKind,
          openingBalance: Math.max(0, Number(newBoxOpening) || 0),
        },
      ],
    }));
    setNewBoxName('');
    setNewBoxOpening('0');
    setIsAddBoxOpen(false);
  }

  function handleTransferBetweenBoxes(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(transferAmt);
    if (!amt || amt <= 0 || transferFrom === transferTo) return;

    const fromBox = db.treasuryAccounts.find((t) => t.id === transferFrom);
    const toBox = db.treasuryAccounts.find((t) => t.id === transferTo);
    if (!fromBox || !toBox) return;

    onUpdateDb((prev) => {
      const outVch: TreasuryVoucher = {
        id: uid('vch'),
        number: getNextDocNumber(prev, 'E', 'voucher'),
        type: 'payment',
        date: todayISO(),
        amount: amt,
        treasuryAccountId: fromBox.id,
        treasuryAccountName: fromBox.name,
        category: 'تحويل داخلي بين الخزائن',
        notes: `تحويل إلى ${toBox.name}`,
        createdAt: todayISO(),
      };
      const inVch: TreasuryVoucher = {
        id: uid('vch'),
        number: getNextDocNumber(prev, 'R', 'voucher'),
        type: 'receipt',
        date: todayISO(),
        amount: amt,
        treasuryAccountId: toBox.id,
        treasuryAccountName: toBox.name,
        category: 'تحويل داخلي بين الخزائن',
        notes: `وارد من ${fromBox.name}`,
        createdAt: todayISO(),
      };
      return {
        ...prev,
        vouchers: [inVch, outVch, ...prev.vouchers],
      };
    });
    setTransferAmt('');
    setIsTransferOpen(false);
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Multi-Cashbox Summary Strip */}
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs text-slate-500 dark:text-zinc-400">
              إجمالي السيولة النقدية (كافة الخزائن والمحافظ والبنوك)
            </div>
            <div className="text-2xl font-bold font-mono-num text-[#1E3A8A] mt-0.5">
              {formatMoney(totalBalance, db.settings.currency)}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsTransferOpen(true)}
              className="px-3 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              تحويل بين الخزائن
            </button>
            <button
              type="button"
              onClick={() => setIsAddBoxOpen(true)}
              className="px-3 py-2 text-xs font-semibold bg-[#1E3A8A] text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              إضافة خزينة / محفظة
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-black/10 dark:border-white/10">
          {db.treasuryAccounts.map((trs) => {
            const bal = computeTreasuryAccountBalance(db, trs.id);
            const kindLabel =
              trs.kind === 'cash' ? 'نقدي' : trs.kind === 'wallet' ? 'محفظة' : 'بنك / فيزا';
            return (
              <div
                key={trs.id}
                className="p-3 bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 flex items-center justify-between"
              >
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">{trs.name}</div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400">{kindLabel}</div>
                </div>
                <div className="text-sm font-bold font-mono-num text-emerald-700 dark:text-emerald-400">
                  {formatMoney(bal, db.settings.currency)}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main Split: Voucher Form + Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start no-print">
        <div className="lg:col-span-4 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => switchVoucherType('receipt')}
              className={`py-2.5 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                voucherType === 'receipt'
                  ? 'bg-[#274690] text-white'
                  : 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300'
              }`}
            >
              <ArrowDownLeft className="w-4 h-4" />
              سند قبض (إيداع)
            </button>
            <button
              type="button"
              onClick={() => switchVoucherType('payment')}
              className={`py-2.5 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                voucherType === 'payment'
                  ? 'bg-[#F25C69] text-white'
                  : 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300'
              }`}
            >
              <ArrowUpRight className="w-4 h-4" />
              سند صرف (سحب)
            </button>
          </div>

          <form onSubmit={handleCreateVoucher} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  التاريخ
                </label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  المبلغ ({db.settings.currency})
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                الخزينة / الحساب المالي
              </label>
              <select
                value={treasuryAccountId}
                onChange={(e) => setTreasuryAccountId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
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
                ربط بحساب عميل/مورد (اختياري)
              </label>
              <SearchableAccountSelect
                accounts={db.accounts.filter((a) => a.id !== 'acc_cash_cust')}
                value={accountId}
                onChange={setAccountId}
                allowEmpty
                emptyLabel="بدون حساب (مصروف / إيراد عام)"
                placeholder="اكتب أول حرف من اسم العميل أو المورد..."
                showType
                showBalance
                currency={db.settings.currency}
              />
            </div>

            {accountId && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-600 dark:text-zinc-300">خصم مسموح به/مكتسب</label>
                  <button type="button" onClick={() => { const acc = db.accounts.find((a) => a.id === accountId); if (acc) setDiscount(String(remainingAsDiscount(Math.max(0, acc.balance), Number(amount) || 0))); }} className="text-[11px] font-bold text-[#A16207] hover:underline cursor-pointer">الباقي خصم</button>
                </div>
                <input type="number" min="0" step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white" />
                <p className="text-[11px] text-slate-500 mt-1">الخصم من رصيد الحساب فقط، والنقدي وحده يتحرك في الخزينة.</p>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                البند / التصنيف
              </label>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                البيان / ملاحظات
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="تفاصيل السند..."
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>

            <button
              type="submit"
              className={`w-full py-2.5 text-sm font-bold text-white transition-colors cursor-pointer ${
                voucherType === 'receipt'
                  ? 'bg-[#274690] hover:bg-[#1E3A8A]'
                  : 'bg-[#F25C69] hover:bg-[#df4b58]'
              }`}
            >
              {voucherType === 'receipt' ? 'حفظ سند القبض' : 'حفظ سند الصرف'}
            </button>

            {feedback && (
              <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 pt-1">
                {feedback}
              </div>
            )}
          </form>
        </div>

        {/* Vouchers Table */}
        <div className="lg:col-span-8 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10">
          <div className="p-4 border-b border-black/10 dark:border-white/10 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                دفتر حركة الخزينة
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={filterTreasury}
                  onChange={(e) => setFilterTreasury(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                >
                  <option value="all">كل الخزائن</option>
                  {db.treasuryAccounts.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-800 p-1">
                  {(['all', 'receipt', 'payment'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setFilterType(k)}
                      className={`px-3 py-1 text-xs font-semibold cursor-pointer ${
                        filterType === k
                          ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-zinc-400'
                      }`}
                    >
                      {k === 'all' ? 'الكل' : k === 'receipt' ? 'قبض' : 'صرف'}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    exportToCsv(
                      `shaheen-treasury-${todayISO()}.csv`,
                      ['رقم السند', 'التاريخ', 'النوع', 'الخزينة', 'البند', 'الحساب', 'المبلغ'],
                      filteredVouchers.map((v) => [
                        v.number,
                        v.date,
                        v.type === 'receipt' ? 'قبض' : 'صرف',
                        v.treasuryAccountName || 'الخزينة الرئيسية',
                        v.category,
                        v.accountName || '-',
                        v.amount,
                      ])
                    )
                  }
                  className="px-2.5 py-1.5 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
                >
                  CSV
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-2.5 pt-2 border-t border-black/5 dark:border-white/5">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={voucherSearch}
                  onChange={(e) => setVoucherSearch(e.target.value)}
                  placeholder="بحث برقم السند أو الحساب أو البند أو التاريخ..."
                  className="w-full pr-8 pl-2.5 py-1.5 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 dark:text-zinc-400 mb-0.5">
                  من تاريخ
                </label>
                <input
                  type="date"
                  value={rangeFrom}
                  onChange={(e) => setRangeFrom(e.target.value)}
                  className="px-2 py-1 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 dark:text-zinc-400 mb-0.5">
                  إلى تاريخ
                </label>
                <input
                  type="date"
                  value={rangeTo}
                  onChange={(e) => setRangeTo(e.target.value)}
                  className="px-2 py-1 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const today = todayISO();
                  setRangeFrom(today);
                  setRangeTo(today);
                }}
                className="px-2.5 py-1.5 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                اليوم
              </button>
              {(rangeFrom || rangeTo || voucherSearch) && (
                <button
                  type="button"
                  onClick={() => {
                    setRangeFrom('');
                    setRangeTo('');
                    setVoucherSearch('');
                  }}
                  className="px-2.5 py-1.5 text-xs font-semibold border border-black/15 dark:border-white/15 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                >
                  عرض الكل
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-zinc-300">
              <span>
                السندات:{' '}
                <strong className="font-mono-num text-slate-900 dark:text-white">
                  {filteredVouchers.length}
                </strong>
              </span>
              <span>
                مقبوضات:{' '}
                <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                  {formatMoney(filteredTotals.receipts, db.settings.currency)}
                </strong>
              </span>
              <span>
                مصروفات:{' '}
                <strong className="font-mono-num text-rose-700 dark:text-rose-400">
                  {formatMoney(filteredTotals.payments, db.settings.currency)}
                </strong>
              </span>
              <span>
                الصافي:{' '}
                <strong
                  className={`font-mono-num ${
                    filteredTotals.net >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {formatMoney(filteredTotals.net, db.settings.currency)}
                </strong>
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            {filteredVouchers.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <Coins className="w-9 h-9 mx-auto text-slate-400" />
                <p className="text-sm text-slate-500 dark:text-zinc-400">
                  لا توجد سندات مسجلة حتى الآن.
                </p>
              </div>
            ) : (
              <table className="w-full text-sm text-right border-collapse">
                <thead>
                  <tr className="border-b border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/70 text-xs text-slate-600 dark:text-zinc-400">
                    <th className="py-2.5 px-4">رقم السند</th>
                    <th className="py-2.5 px-4">التاريخ</th>
                    <th className="py-2.5 px-4">الخزينة</th>
                    <th className="py-2.5 px-4">البيان</th>
                    <th className="py-2.5 px-4 text-left">المبلغ</th>
                    <th className="py-2.5 px-4 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5 dark:divide-white/5">
                  {filteredVouchers.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                      <td className="py-2.5 px-4 font-mono-num text-xs font-semibold">
                        {v.number}
                      </td>
                      <td className="py-2.5 px-4 font-mono-num text-xs text-slate-500 dark:text-zinc-400">
                        {v.date}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-zinc-300">
                        {v.treasuryAccountName || 'الخزينة الرئيسية'}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {v.accountName || v.category}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-zinc-400">
                          {v.accountName ? v.category : ''}
                          {v.notes ? ` · ${v.notes}` : ''}
                        </div>
                      </td>
                      <td
                        className={`py-2.5 px-4 font-mono-num text-left font-bold ${
                          v.type === 'receipt'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {v.type === 'receipt' ? '+' : '-'}
                        {formatMoney(v.amount, db.settings.currency)}
                        {voucherDiscount(v) > 0 && (
                          <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">خصم {formatMoney(voucherDiscount(v), db.settings.currency)}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-center">
                        <div className="inline-flex items-center gap-1">
                          <button type="button" onClick={() => setEditVoucher(v)} title="تعديل / إرجاع" className="px-2 py-1 text-[11px] font-bold border border-[#1E3A8A] text-[#1E3A8A] dark:text-amber-400 cursor-pointer whitespace-nowrap">تعديل / إرجاع</button>
                          <button
                            type="button"
                            onClick={() => handlePrintVoucher(v)}
                            title="طباعة السند"
                            className="p-1.5 text-slate-500 hover:text-emerald-600 cursor-pointer"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteVoucher(v)}
                            title="حذف السند"
                            className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* Add Cashbox Modal */}
      {isAddBoxOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-2.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                إضافة خزينة أو حساب مالي جديد
              </h3>
              <button
                type="button"
                onClick={() => setIsAddBoxOpen(false)}
                className="p-1 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddCashbox} className="space-y-3">
              <input
                type="text"
                value={newBoxName}
                onChange={(e) => setNewBoxName(e.target.value)}
                placeholder="اسم الخزينة / المحفظة / البنك"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                required
              />
              <select
                value={newBoxKind}
                onChange={(e) => setNewBoxKind(e.target.value as TreasuryAccount['kind'])}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              >
                <option value="cash">خزينة نقدية</option>
                <option value="wallet">محفظة إلكترونية (فودافون كاش / إنستاباي)</option>
                <option value="bank">حساب بنكي / ماكينة فيزا</option>
              </select>
              <input
                type="number"
                min="0"
                step="0.01"
                value={newBoxOpening}
                onChange={(e) => setNewBoxOpening(e.target.value)}
                placeholder="الرصيد الافتتاحي"
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                className="w-full py-2 text-xs font-bold bg-[#1E3A8A] text-white cursor-pointer"
              >
                حفظ الخزينة
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Transfer Between Cashboxes Modal */}
      {isTransferOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-2.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                تحويل رصيد بين الخزائن والمحافظ
              </h3>
              <button
                type="button"
                onClick={() => setIsTransferOpen(false)}
                className="p-1 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleTransferBetweenBoxes} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">من خزينة</label>
                <select
                  value={transferFrom}
                  onChange={(e) => setTransferFrom(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10"
                >
                  {db.treasuryAccounts.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">إلى خزينة</label>
                <select
                  value={transferTo}
                  onChange={(e) => setTransferTo(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10"
                >
                  {db.treasuryAccounts.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">المبلغ</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={transferAmt}
                  onChange={(e) => setTransferAmt(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10"
                  required
                />
              </div>
              <button
                type="submit"
                className="w-full py-2 text-xs font-bold bg-[#A16207] text-white cursor-pointer"
              >
                تنفيذ التحويل
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Delete Voucher Modal */}
      {confirmDeleteVoucher && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmDeleteVoucher(null);
          }}
        >
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  تأكيد حذف {confirmDeleteVoucher.type === 'receipt' ? 'سند قبض' : 'سند صرف'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 font-mono-num">
                  رقم: {confirmDeleteVoucher.number} ·{' '}
                  {formatMoney(confirmDeleteVoucher.amount, db.settings.currency)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDeleteVoucher(null)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-slate-700 dark:text-zinc-300 bg-rose-500/10 border border-rose-500/25 p-3">
              {confirmDeleteVoucher.linkedInvoiceId
                ? 'تنبيه: هذا السند مرتبط بفاتورة مسجلة. حذفه سيؤثر على رصيد الخزينة والحساب دون تعديل المدفوع داخل الفاتورة نفسها (الأفضل تعديل الفاتورة مباشرة).'
                : confirmDeleteVoucher.category === 'تحويل داخلي بين الخزائن'
                  ? 'تنبيه: هذا السند جزء من تحويل داخلي بين خزينتين. تأكد من حذف السند المقابل في الخزينة الأخرى للحفاظ على توازن الأرصدة.'
                  : 'سيتم حذف السند وعكس أثره على رصيد الخزينة والحساب المرتبط (إن وجد).'}
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteVoucher(null)}
                className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => handleDeleteVoucher(confirmDeleteVoucher)}
                className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Print-only Voucher Receipt */}
      {printVoucher && (
        <div className="hidden print:block mx-auto max-w-lg p-6 text-black bg-white border border-black space-y-4">
          <div className="flex justify-between items-start border-b border-black pb-3">
            <div>
              <h1 className="text-xl font-bold">{db.settings.companyName}</h1>
              <p className="text-xs">
                {db.settings.address} · {db.settings.phone}
              </p>
            </div>
            <div className="text-left text-xs font-mono-num">
              <div className="text-base font-bold">
                {printVoucher.type === 'receipt' ? 'سند قبض نقدي' : 'سند صرف نقدي'}
              </div>
              <div>رقم: {printVoucher.number}</div>
              <div>التاريخ: {printVoucher.date}</div>
            </div>
          </div>

          <div className="space-y-2 text-sm">
            <div className="flex justify-between border-b border-dotted border-gray-400 pb-1.5">
              <span>المبلغ:</span>
              <strong className="font-mono-num text-lg">
                {formatMoney(printVoucher.amount, db.settings.currency)}{voucherDiscount(printVoucher) > 0 ? ` + خصم ${formatMoney(voucherDiscount(printVoucher), db.settings.currency)} (لا يدخل الخزينة)` : ''}
              </strong>
            </div>
            <div className="flex justify-between border-b border-dotted border-gray-400 pb-1.5">
              <span>الخزينة / الحساب المالي:</span>
              <strong>{printVoucher.treasuryAccountName || 'الخزينة الرئيسية'}</strong>
            </div>
            {printVoucher.accountName && (
              <div className="flex justify-between border-b border-dotted border-gray-400 pb-1.5">
                <span>الحساب المرتبط:</span>
                <strong>{printVoucher.accountName}</strong>
              </div>
            )}
            <div className="flex justify-between border-b border-dotted border-gray-400 pb-1.5">
              <span>البند:</span>
              <strong>{printVoucher.category}</strong>
            </div>
            {printVoucher.notes && (
              <div className="pt-1 text-xs">
                <strong>البيان:</strong> {printVoucher.notes}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-8 pt-10 text-xs text-center">
            <div className="border-t border-black pt-1">توقيع المستلم</div>
            <div className="border-t border-black pt-1">توقيع أمين الخزينة</div>
          </div>
          <p className="text-[11px] text-center pt-3 border-t border-gray-300">
            {db.settings.invoiceFooter}
          </p>
        </div>
      )}

      {editVoucher && (
        <VoucherEditModal db={db} voucher={editVoucher} onUpdateDb={onUpdateDb} onClose={() => setEditVoucher(null)} />
      )}
    </div>
  );
}
