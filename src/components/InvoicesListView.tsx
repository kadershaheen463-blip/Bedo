import { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Banknote,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Printer,
  Receipt,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  exportToCsv,
  formatMoney,
  getDocTypeMeta,
  getNextDocNumber,
  getSearchMatchRank,
  isVoucherLinkedToInvoice,
  normalizeSearchText,
  todayISO,
  uid,
} from '../store/erpStore';
import { calcInvoiceTotals, filterInvoices } from '../lib/invoicesList';
import { calcInvoiceRemaining, linkedVouchers, remainingAsDiscount, round2, voucherDiscount } from '../lib/settlement';
import { VoucherEditModal } from './VoucherEditModal';
import {
  ErpDatabase,
  InvoiceDocType,
  InvoiceDocument,
  TreasuryVoucher,
  WorkspaceTabType,
} from '../types/erp';

interface InvoicesListViewProps {
  db: ErpDatabase;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
  onOpenTab: (type: WorkspaceTabType, title: string) => void;
  onEditInvoice?: (inv: InvoiceDocument) => void;
}

export function InvoicesListView({
  db,
  onUpdateDb,
  onOpenTab,
  onEditInvoice,
}: InvoicesListViewProps) {
  const [filterDoc, setFilterDoc] = useState<'all' | InvoiceDocType>('all');
  const [search, setSearch] = useState('');
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [previewDoc, setPreviewDoc] = useState<InvoiceDocument | null>(null);
  const [printMode, setPrintMode] = useState<'a4' | 'thermal'>('a4');
  const [confirmDeleteInv, setConfirmDeleteInv] = useState<InvoiceDocument | null>(null);
  const [payDoc, setPayDoc] = useState<InvoiceDocument | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDiscount, setPayDiscount] = useState('0');
  const [paymentsDoc, setPaymentsDoc] = useState<InvoiceDocument | null>(null);
  const [editVoucher, setEditVoucher] = useState<TreasuryVoucher | null>(null);
  const [payDate, setPayDate] = useState(() => todayISO());
  const [payTreasuryId, setPayTreasuryId] = useState(() => db.treasuryAccounts[0]?.id || '');
  const [payNotes, setPayNotes] = useState('');
  const [payFeedback, setPayFeedback] = useState('');

  const filtered = useMemo(
    () =>
      filterInvoices(db.invoices, { filterDoc, search, rangeFrom, rangeTo }, {
        normalize: normalizeSearchText,
        rank: getSearchMatchRank,
      }),
    [db.invoices, filterDoc, rangeFrom, rangeTo, search]
  );

  const filteredTotals = useMemo(() => calcInvoiceTotals(filtered), [filtered]);

  function convertQuoteToSale(quote: InvoiceDocument) {
    if (quote.docType !== 'quote' || quote.convertedToSaleId) return;
    onUpdateDb((prev) => {
      const saleNum = getNextDocNumber(prev, 'S', 'invoice');
      const saleId = uid('inv');
      const defaultTrs = prev.treasuryAccounts[0];
      const saleDoc: InvoiceDocument = {
        ...quote,
        id: saleId,
        number: saleNum,
        docType: 'sale',
        date: todayISO(),
        treasuryAccountId: defaultTrs?.id,
        treasuryAccountName: defaultTrs?.name,
        paidAmount: quote.netTotal,
        remainingAmount: 0,
        notes: `محولة من عرض أسعار رقم ${quote.number}`,
        createdAt: todayISO(),
      };

      const quoteQtyMap = new Map<string, number>();
      for (const l of quote.lines) {
        quoteQtyMap.set(l.itemId, (quoteQtyMap.get(l.itemId) || 0) + l.qty);
      }

      const nextItems = prev.items.map((itm) => {
        const qty = quoteQtyMap.get(itm.id);
        if (!qty) return itm;
        const curr = itm.stocks[quote.warehouseId] ?? 0;
        return {
          ...itm,
          stocks: { ...itm.stocks, [quote.warehouseId]: curr - qty },
        };
      });

      const vch: TreasuryVoucher = {
        id: uid('vch'),
        number: getNextDocNumber(prev, 'R', 'voucher'),
        type: 'receipt',
        date: todayISO(),
        amount: quote.netTotal,
        treasuryAccountId: defaultTrs?.id,
        treasuryAccountName: defaultTrs?.name,
        accountId: quote.accountId,
        accountName: quote.accountName,
        linkedInvoiceId: saleId,
        category: 'فاتورة بيع',
        notes: `تحصيل فاتورة ${saleNum} (محولة من عرض أسعار)`,
        createdAt: todayISO(),
      };

      return {
        ...prev,
        items: nextItems,
        vouchers: [vch, ...prev.vouchers],
        invoices: [
          saleDoc,
          ...prev.invoices.map((inv) =>
            inv.id === quote.id ? { ...inv, convertedToSaleId: saleId } : inv
          ),
        ],
      };
    });
  }

  function openPayDoc(inv: InvoiceDocument) {
    if (inv.remainingAmount <= 0.009 || (inv.docType !== 'sale' && inv.docType !== 'purchase')) return;
    setPayDoc(inv);
    setPayAmount(String(Math.round(inv.remainingAmount * 100) / 100));
    setPayDiscount('0');
    setPayDate(todayISO());
    setPayTreasuryId(inv.treasuryAccountId || db.treasuryAccounts[0]?.id || '');
    setPayNotes(
      inv.docType === 'sale' ? `تحصيل متبقي فاتورة ${inv.number}` : `سداد متبقي فاتورة ${inv.number}`
    );
  }

  function handleConfirmPayDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!payDoc) return;
    const rawAmt = Math.round((Number(payAmount) || 0) * 100) / 100;
    const disc = Math.max(0, round2(Number(payDiscount) || 0));
    const amt = Math.min(Math.max(0, rawAmt), Math.round(payDoc.remainingAmount * 100) / 100);
    if (amt + disc <= 0) return;

    const target = payDoc;
    const isSale = target.docType === 'sale';
    const trsAcc =
      db.treasuryAccounts.find((t) => t.id === payTreasuryId) || db.treasuryAccounts[0];

    onUpdateDb((prev) => {
      const vchNum = getNextDocNumber(prev, isSale ? 'R' : 'E', 'voucher');
      const newVoucher: TreasuryVoucher = {
        id: uid('vch'),
        number: vchNum,
        type: isSale ? 'receipt' : 'payment',
        date: payDate || todayISO(),
        amount: amt,
        settlementDiscount: disc,
        treasuryAccountId: trsAcc?.id,
        treasuryAccountName: trsAcc?.name,
        accountId: target.accountId,
        accountName: target.accountName,
        linkedInvoiceId: target.id,
        category: isSale ? 'تحصيل فاتورة' : 'سداد فاتورة',
        notes: payNotes.trim() || (isSale ? `تحصيل فاتورة ${target.number}` : `سداد فاتورة ${target.number}`),
        createdAt: todayISO(),
      };

      const nextInvoices = prev.invoices.map((inv) => {
        if (inv.id !== target.id) return inv;
        const nextPaid = Math.round((inv.paidAmount + amt) * 100) / 100;
        const nextDisc = round2((inv.settlementDiscountTotal ?? 0) + disc);
        return {
          ...inv,
          paidAmount: nextPaid,
          settlementDiscountTotal: nextDisc,
          remainingAmount: calcInvoiceRemaining({ netTotal: inv.netTotal, paidAmount: nextPaid, settlementDiscountTotal: nextDisc }),
        };
      });

      const nextAccounts = prev.accounts.map((acc) =>
        acc.id === target.accountId
          ? { ...acc, balance: Math.round((acc.balance - amt - disc) * 100) / 100 }
          : acc
      );

      return {
        ...prev,
        vouchers: [newVoucher, ...prev.vouchers],
        invoices: nextInvoices,
        accounts: nextAccounts,
      };
    });

    setPayDoc(null);
    setPayFeedback(
      isSale
        ? `تم تحصيل ${formatMoney(amt, db.settings.currency)} من فاتورة ${target.number} وتحديث الخزينة وحساب العميل.`
        : `تم سداد ${formatMoney(amt, db.settings.currency)} لفاتورة ${target.number} وتحديث الخزينة وحساب المورد.`
    );
    setTimeout(() => setPayFeedback(''), 4000);
  }

  function handleCancelAndReverseInvoice(inv: InvoiceDocument) {
    onUpdateDb((prev) => {
      if (inv.docType === 'quote') {
        return {
          ...prev,
          invoices: prev.invoices.filter((d) => d.id !== inv.id),
        };
      }

      // Reverse stock impact: sale & purchase_return had -1, so +1 reverses; purchase & sale_return had +1, so -1 reverses
      const reverseMultiplier =
        inv.docType === 'sale' || inv.docType === 'purchase_return' ? 1 : -1;

      const lineQtyMap = new Map<string, number>();
      for (const l of inv.lines) {
        lineQtyMap.set(l.itemId, (lineQtyMap.get(l.itemId) || 0) + l.qty);
      }

      const nextItems = prev.items.map((itm) => {
        const qty = lineQtyMap.get(itm.id);
        if (!qty) return itm;
        const curr = itm.stocks[inv.warehouseId] ?? 0;
        return {
          ...itm,
          stocks: {
            ...itm.stocks,
            [inv.warehouseId]: curr + reverseMultiplier * qty,
          },
        };
      });

      const nextAccounts = prev.accounts.map((acc) => {
        if (acc.id !== inv.accountId) return acc;
        if (inv.docType === 'sale' || inv.docType === 'purchase') {
          return { ...acc, balance: acc.balance - inv.remainingAmount };
        }
        return { ...acc, balance: acc.balance + inv.remainingAmount };
      });

      // Remove linked treasury voucher using exact match (prevents S-100 deleting S-1001)
      const nextVouchers = prev.vouchers.filter((v) => !isVoucherLinkedToInvoice(v, inv));

      return {
        ...prev,
        items: nextItems,
        accounts: nextAccounts,
        vouchers: nextVouchers,
        invoices: prev.invoices.filter((d) => d.id !== inv.id),
      };
    });
    if (previewDoc?.id === inv.id) {
      setPreviewDoc(null);
    }
    setConfirmDeleteInv(null);
  }

  function handleExportCsv() {
    exportToCsv(
      `shaheen-invoices-${todayISO()}.csv`,
      ['رقم المستند', 'النوع', 'التاريخ', 'الحساب', 'المخزن', 'الصافي', 'المدفوع', 'المتبقي'],
      filtered.map((inv) => [
        inv.number,
        getDocTypeMeta(inv.docType).title,
        inv.date,
        inv.accountName,
        inv.warehouseName,
        inv.netTotal,
        inv.paidAmount,
        inv.remainingAmount,
      ])
    );
  }

  function triggerPrint(mode: 'a4' | 'thermal') {
    setPrintMode(mode);
    setTimeout(() => window.print(), 60);
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 no-print">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            سجل الفواتير والمستندات
          </h2>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            إجمالي المستندات المسجلة: <span className="font-mono-num">{db.invoices.length}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            تصدير Excel/CSV
          </button>
          <button
            type="button"
            onClick={() => onOpenTab('doc_sale', 'فاتورة بيع')}
            className="px-3.5 py-2 text-xs font-semibold bg-[#1E3A8A] hover:bg-[#1E3A8A] text-white whitespace-nowrap cursor-pointer"
          >
            + فاتورة بيع
          </button>
          <button
            type="button"
            onClick={() => onOpenTab('doc_purchase', 'فاتورة شراء')}
            className="px-3.5 py-2 text-xs font-semibold bg-[#D93B2B] hover:bg-[#c23324] text-white whitespace-nowrap cursor-pointer"
          >
            + فاتورة شراء
          </button>
          <button
            type="button"
            onClick={() => onOpenTab('doc_quote', 'عرض أسعار')}
            className="px-3.5 py-2 text-xs font-semibold bg-[#A16207] hover:bg-[#0d8a67] text-white whitespace-nowrap cursor-pointer"
          >
            + عرض أسعار
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-3.5 no-print">
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-zinc-800 p-1">
          {(
            [
              ['all', 'الكل'],
              ['sale', 'بيع'],
              ['purchase', 'شراء'],
              ['sale_return', 'مرتجع بيع'],
              ['purchase_return', 'مرتجع شراء'],
              ['quote', 'عرض أسعار'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterDoc(key)}
              className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                filterDoc === key
                  ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-zinc-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الفاتورة أو اسم الحساب أو التاريخ..."
            className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
          />
        </div>

        <div className="w-full flex flex-wrap items-end gap-3 pt-2.5 border-t border-black/5 dark:border-white/5">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              من تاريخ
            </label>
            <input
              type="date"
              value={rangeFrom}
              onChange={(e) => setRangeFrom(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              إلى تاريخ
            </label>
            <input
              type="date"
              value={rangeTo}
              onChange={(e) => setRangeTo(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              const today = todayISO();
              setRangeFrom(today);
              setRangeTo(today);
            }}
            className="px-3 py-1.5 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            اليوم
          </button>
          {(rangeFrom || rangeTo) && (
            <button
              type="button"
              onClick={() => {
                setRangeFrom('');
                setRangeTo('');
              }}
              className="px-3 py-1.5 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              عرض كل الفترات
            </button>
          )}
          <div className="mr-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-zinc-300">
            <span>
              المستندات: <strong className="font-mono-num text-slate-900 dark:text-white">{filtered.length}</strong>
            </span>
            {filterDoc === 'all' ? (
              <>
                <span>
                  صافي المبيعات:{' '}
                  <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                    {formatMoney(filteredTotals.netSales, db.settings.currency)}
                  </strong>
                </span>
                <span>
                  صافي المشتريات:{' '}
                  <strong className="font-mono-num text-rose-700 dark:text-rose-400">
                    {formatMoney(filteredTotals.netPurchases, db.settings.currency)}
                  </strong>
                </span>
              </>
            ) : (
              <>
                <span>
                  الصافي:{' '}
                  <strong className="font-mono-num text-slate-900 dark:text-white">
                    {formatMoney(filteredTotals.netTotal, db.settings.currency)}
                  </strong>
                </span>
                <span>
                  المدفوع:{' '}
                  <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                    {formatMoney(filteredTotals.paidAmount, db.settings.currency)}
                  </strong>
                </span>
                <span>
                  المتبقي:{' '}
                  <strong className="font-mono-num text-amber-700 dark:text-amber-400">
                    {formatMoney(filteredTotals.remainingAmount, db.settings.currency)}
                  </strong>
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {payFeedback && (
        <div className="flex items-center justify-between gap-3 bg-emerald-500/15 border border-emerald-500/35 px-4 py-2.5 text-xs font-bold text-emerald-800 dark:text-emerald-300 no-print">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-[#1E3A8A]" />
            <span>{payFeedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setPayFeedback('')}
            className="p-0.5 hover:opacity-75 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Invoices Table */}
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 overflow-x-auto no-print">
        {filtered.length === 0 ? (
          <div className="py-16 text-center space-y-2">
            <FileSpreadsheet className="w-10 h-10 mx-auto text-slate-400" />
            <p className="text-sm text-slate-500 dark:text-zinc-400">
              لا توجد فواتير مطابقة لخيارات البحث.
            </p>
          </div>
        ) : (
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/70 text-xs text-slate-600 dark:text-zinc-400">
                <th className="py-3 px-4">رقم المستند</th>
                <th className="py-3 px-4">النوع</th>
                <th className="py-3 px-4">التاريخ</th>
                <th className="py-3 px-4">الحساب</th>
                <th className="py-3 px-4">المخزن</th>
                <th className="py-3 px-4 text-left">الصافي</th>
                <th className="py-3 px-4 text-left">المدفوع</th>
                <th className="py-3 px-4 text-left">المتبقي</th>
                <th className="py-3 px-4 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5 dark:divide-white/5">
              {filtered.map((inv) => {
                const meta = getDocTypeMeta(inv.docType);
                return (
                  <tr key={inv.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                    <td className="py-2.5 px-4 font-mono-num text-xs font-bold text-slate-900 dark:text-white">
                      {inv.number}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-semibold text-slate-700 dark:text-zinc-300">
                      {meta.title}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num text-xs text-slate-500 dark:text-zinc-400">
                      {inv.date}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">
                      {inv.accountName}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-zinc-300">
                      {inv.warehouseName}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num text-left font-bold text-slate-900 dark:text-white">
                      {formatMoney(inv.netTotal, db.settings.currency)}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num text-left text-emerald-700 dark:text-emerald-400">
                      {formatMoney(inv.paidAmount, db.settings.currency)}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num text-left text-amber-700 dark:text-amber-400">
                      {formatMoney(inv.remainingAmount, db.settings.currency)}
                    </td>
                    <td className="py-2.5 px-4 text-center">
                      <div className="inline-flex items-center gap-1.5">
                        {(inv.docType === 'sale' || inv.docType === 'purchase') &&
                          inv.remainingAmount > 0.009 && (
                            <button
                              type="button"
                              onClick={() => openPayDoc(inv)}
                              className={`px-2.5 py-1 text-xs font-bold text-white inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                                inv.docType === 'sale'
                                  ? 'bg-[#1E3A8A] hover:bg-[#162C66]'
                                  : 'bg-[#D93B2B] hover:bg-[#c23123]'
                              }`}
                            >
                              <Banknote className="w-3.5 h-3.5" />
                              {inv.docType === 'sale' ? 'تحصيل' : 'سداد'}
                            </button>
                          )}
                        <button type="button" onClick={() => setPaymentsDoc(inv)} className="px-2.5 py-1 text-xs font-semibold bg-amber-500/15 text-amber-800 dark:text-amber-300 inline-flex items-center gap-1 cursor-pointer">الدفعات</button>
                        <button
                          type="button"
                          onClick={() => {
                            setPrintMode('a4');
                            setPreviewDoc(inv);
                          }}
                          className="px-2.5 py-1 text-xs font-semibold bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          معاينة
                        </button>
                        {onEditInvoice && !(inv.docType === 'quote' && inv.convertedToSaleId) && (
                          <button
                            type="button"
                            onClick={() => onEditInvoice(inv)}
                            title="تعديل المستند"
                            className="p-1.5 text-slate-500 hover:text-[#A16207] cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        )}
                        {inv.docType === 'quote' && !inv.convertedToSaleId && (
                          <button
                            type="button"
                            onClick={() => convertQuoteToSale(inv)}
                            className="px-2.5 py-1 text-xs font-semibold bg-[#1E3A8A] text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            تحويل لبيع
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteInv(inv)}
                          title="إلغاء المستند وعكس أثره المخزني والمالي"
                          className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Preview / Print Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 print:static print:bg-white print:p-0">
          <div
            className={`w-full bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-6 space-y-4 max-h-[90vh] overflow-y-auto print:border-0 print:max-w-none print:text-black print:bg-white ${
              printMode === 'thermal' ? 'max-w-sm print:w-[76mm] print:mx-auto print:p-2' : 'max-w-2xl'
            }`}
          >
            <div className="flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-3 no-print">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {getDocTypeMeta(previewDoc.docType).title} رقم {previewDoc.number}
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => triggerPrint('a4')}
                  className="px-2.5 py-1.5 text-xs font-semibold bg-[#1E3A8A] text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  A4
                </button>
                <button
                  type="button"
                  onClick={() => triggerPrint('thermal')}
                  className="px-2.5 py-1.5 text-xs font-semibold bg-slate-800 text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <Receipt className="w-3.5 h-3.5" />
                  80mm
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className={printMode === 'thermal' ? 'space-y-2 text-xs' : 'space-y-4 text-sm'}>
              <div className={printMode === 'thermal' ? 'text-center border-b border-dashed pb-2' : 'flex justify-between'}>
                <div>
                  <div className="font-bold text-base">{db.settings.companyName}</div>
                  <div className="text-xs text-slate-500 dark:text-zinc-400">
                    {db.settings.address} · {db.settings.phone}
                  </div>
                </div>
                <div className={printMode === 'thermal' ? 'font-mono-num text-[11px] mt-1' : 'text-left font-mono-num text-xs'}>
                  <div>المستند: {previewDoc.number}</div>
                  <div>التاريخ: {previewDoc.date}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 bg-slate-50 dark:bg-zinc-800 print:bg-transparent p-2.5 text-xs">
                <div>
                  الحساب: <strong>{previewDoc.accountName}</strong>
                </div>
                <div>
                  المخزن: <strong>{previewDoc.warehouseName}</strong>
                </div>
              </div>

              {(() => {
                const previewDiscountPct =
                  previewDoc.subtotal > 0 && previewDoc.discountTotal > 0
                    ? Math.round((previewDoc.discountTotal / previewDoc.subtotal) * 10000) / 100
                    : 0;
                return (
                  <>
                    <table className="w-full text-right border-collapse border border-black/10 dark:border-white/10">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-zinc-800 print:bg-gray-100 text-xs">
                          <th className="p-2">الصنف</th>
                          <th className="p-2 text-center">الكمية</th>
                          {printMode === 'a4' && <th className="p-2 text-center">السعر</th>}
                          <th className="p-2 text-left">الإجمالي</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/10 dark:divide-white/10">
                        {previewDoc.lines.map((l, idx) => (
                          <tr key={`${l.itemId}_${idx}`}>
                            <td className="p-2">{l.itemName}</td>
                            <td className="p-2 text-center font-mono-num">{l.qty}</td>
                            {printMode === 'a4' && (
                              <td className="p-2 text-center font-mono-num">
                                {formatMoney(l.price, db.settings.currency)}
                              </td>
                            )}
                            <td className="p-2 text-left font-mono-num font-semibold">
                              {formatMoney(l.qty * l.price, db.settings.currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {previewDoc.discountTotal > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-zinc-300 print:text-black pt-2 border-t border-black/10 dark:border-white/10">
                        <span>
                          قبل الخصم:{' '}
                          <strong className="font-mono-num">
                            {formatMoney(previewDoc.subtotal, db.settings.currency)}
                          </strong>
                        </span>
                        <span className="text-rose-600 dark:text-rose-400 print:text-black">
                          إجمالي الخصم{previewDiscountPct > 0 ? ` (${previewDiscountPct}%)` : ''}:{' '}
                          <strong className="font-mono-num">
                            -{formatMoney(previewDoc.discountTotal, db.settings.currency)}
                          </strong>
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-black/10 dark:border-white/10 font-bold">
                      <span>
                        الصافي:{' '}
                        <span className="font-mono-num text-[#1E3A8A]">
                          {formatMoney(previewDoc.netTotal, db.settings.currency)}
                        </span>
                      </span>
                      <span>
                        المدفوع:{' '}
                        <span className="font-mono-num">
                          {formatMoney(previewDoc.paidAmount, db.settings.currency)}{(previewDoc.settlementDiscountTotal ?? 0) > 0 ? ` + خصم تحصيل ${formatMoney(previewDoc.settlementDiscountTotal ?? 0, db.settings.currency)}` : ''}
                        </span>
                      </span>
                      <span>
                        المتبقي:{' '}
                        <span className="font-mono-num text-amber-600 dark:text-amber-400">
                          {formatMoney(previewDoc.remainingAmount, db.settings.currency)}
                        </span>
                      </span>
                    </div>
                  </>
                );
              })()}

              <p className="text-[11px] text-center text-slate-500 dark:text-zinc-400 pt-2 border-t border-black/10 dark:border-white/10">
                {db.settings.invoiceFooter}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Invoice Modal */}
      {confirmDeleteInv && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmDeleteInv(null);
          }}
        >
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  تأكيد حذف {getDocTypeMeta(confirmDeleteInv.docType).title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 font-mono-num">
                  رقم: {confirmDeleteInv.number} · {confirmDeleteInv.accountName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDeleteInv(null)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-slate-700 dark:text-zinc-300 bg-rose-500/10 border border-rose-500/25 p-3">
              {confirmDeleteInv.docType === 'quote'
                ? 'سيتم حذف عرض الأسعار نهائياً من السجل دون التأثير على المخزون أو الحسابات.'
                : 'سيتم حذف المستند وعكس أثره بالكامل تلقائياً: إعادة الكميات للمخزن، تعديل رصيد الحساب، وحذف سند الخزينة المرتبط بهذا المستند فقط.'}
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteInv(null)}
                className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="button"
                onClick={() => handleCancelAndReverseInvoice(confirmDeleteInv)}
                className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
              >
                تأكيد الحذف والعكس
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Pay Invoice Remaining Balance Modal */}
      {payDoc && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPayDoc(null);
          }}
        >
          <form
            onSubmit={handleConfirmPayDoc}
            className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-black/10 dark:border-white/10 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Banknote className={`w-5 h-5 ${payDoc.docType === 'sale' ? 'text-[#1E3A8A]' : 'text-[#D93B2B]'}`} />
                  {payDoc.docType === 'sale' ? 'تحصيل متبقي فاتورة بيع' : 'سداد متبقي فاتورة شراء'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 font-mono-num">
                  {payDoc.number} · {payDoc.accountName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayDoc(null)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 px-3 py-2 text-xs">
              <span className="text-slate-600 dark:text-zinc-300">المبلغ المتبقي على الفاتورة:</span>
              <strong className="font-mono-num text-sm text-amber-700 dark:text-amber-400">
                {formatMoney(payDoc.remainingAmount, db.settings.currency)}
              </strong>
            </div>

            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                    المبلغ المدفوع الآن
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setPayAmount(String(Math.round(payDoc.remainingAmount * 100) / 100))
                    }
                    className="text-[11px] font-bold text-[#A16207] hover:underline cursor-pointer"
                  >
                    سداد كامل المتبقي
                  </button>
                </div>
                <input
                  type="number"
                  min="0"
                  max={Math.round(payDoc.remainingAmount * 100) / 100}
                  step="0.01"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                  required
                  autoFocus
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-600 dark:text-zinc-300">{payDoc.docType === 'sale' ? 'خصم مسموح به للعميل' : 'خصم مكتسب من المورد'}</label>
                  <button type="button" onClick={() => setPayDiscount(String(remainingAsDiscount(payDoc.remainingAmount, Number(payAmount) || 0)))} className="text-[11px] font-bold text-[#A16207] hover:underline cursor-pointer">الباقي خصم</button>
                </div>
                <input type="number" min="0" step="0.01" value={payDiscount} onChange={(e) => setPayDiscount(e.target.value)} className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white" />
                <p className="text-[11px] text-slate-500 mt-1">الخصم يُخصم من متبقي الفاتورة ورصيد الحساب، والنقدي فقط يدخل/يخرج من الخزينة.</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    الخزينة / الحساب
                  </label>
                  <select
                    value={payTreasuryId}
                    onChange={(e) => setPayTreasuryId(e.target.value)}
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
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  ملاحظات (اختياري)
                </label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-black/10 dark:border-white/10">
              <button
                type="button"
                onClick={() => setPayDoc(null)}
                className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className={`px-5 py-2 text-xs font-bold text-white cursor-pointer ${
                  payDoc.docType === 'sale'
                    ? 'bg-[#1E3A8A] hover:bg-[#162C66]'
                    : 'bg-[#D93B2B] hover:bg-[#c23123]'
                }`}
              >
                {payDoc.docType === 'sale' ? 'تأكيد التحصيل' : 'تأكيد السداد'}
              </button>
            </div>
          </form>
        </div>
      )}

      {paymentsDoc && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">دفعات فاتورة {paymentsDoc.number}</h3>
              <button type="button" onClick={() => setPaymentsDoc(null)} className="p-1 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            {linkedVouchers(db, paymentsDoc).length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد دفعات مرتبطة بهذه الفاتورة.</p>
            ) : linkedVouchers(db, paymentsDoc).map((v) => (
              <div key={v.id} className="flex items-center justify-between gap-3 border border-black/10 dark:border-white/10 px-3 py-2 text-xs">
                <div>
                  <div className="font-bold font-mono-num">{v.number} · {v.date}</div>
                  <div className="text-slate-500">نقدي {formatMoney(v.amount, db.settings.currency)}{voucherDiscount(v) > 0 ? ` + خصم ${formatMoney(voucherDiscount(v), db.settings.currency)}` : ''} · {v.treasuryAccountName || ''}</div>
                </div>
                <button type="button" onClick={() => setEditVoucher(v)} className="px-2.5 py-1 text-xs font-bold border border-[#1E3A8A] text-[#1E3A8A] dark:text-amber-400 cursor-pointer whitespace-nowrap">تعديل / إرجاع</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {editVoucher && (
        <VoucherEditModal db={db} voucher={editVoucher} onUpdateDb={onUpdateDb} onClose={() => setEditVoucher(null)} />
      )}
    </div>
  );
}
