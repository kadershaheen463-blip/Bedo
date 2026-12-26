import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Banknote,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  History,
  MessageCircle,
  Printer,
  Receipt,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  applyVoucherEdit,
  buildWhatsAppShareUrl,
  exportToCsv,
  formatInvoiceWhatsAppMessage,
  formatMoney,
  getDocTypeMeta,
  getNextDocNumber,
  getSearchMatchRank,
  HELD_INVOICES_EVENT,
  isVoucherLinkedToInvoice,
  loadHeldInvoices,
  normalizeSearchText,
  parseDecimalInput,
  roundQty,
  todayISO,
  uid,
  VoucherEditInput,
} from '../store/erpStore';
import {
  ErpDatabase,
  HeldInvoice,
  InvoiceDocType,
  InvoiceDocument,
  TreasuryVoucher,
  WorkspaceTabType,
} from '../types/erp';
import { EditVoucherModal } from './EditVoucherModal';

interface InvoicesListViewProps {
  db: ErpDatabase;
  workspaceId?: string;
  initialFilterDoc?: 'all' | InvoiceDocType;
  isRestricted?: boolean;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
  onOpenTab: (type: WorkspaceTabType, title: string) => void;
  onEditInvoice?: (inv: InvoiceDocument) => void;
  onResumeHeldInvoice?: (held: HeldInvoice) => void;
}

export function InvoicesListView({
  db,
  workspaceId,
  initialFilterDoc = 'all',
  isRestricted = false,
  onUpdateDb,
  onOpenTab,
  onEditInvoice,
  onResumeHeldInvoice,
}: InvoicesListViewProps) {
  const [filterDoc, setFilterDoc] = useState<'all' | InvoiceDocType>(initialFilterDoc);
  const [heldInvoices, setHeldInvoices] = useState<HeldInvoice[]>(() =>
    loadHeldInvoices(workspaceId)
  );

  useEffect(() => {
    const syncHeld = () => setHeldInvoices(loadHeldInvoices(workspaceId));
    syncHeld();
    window.addEventListener(HELD_INVOICES_EVENT, syncHeld);
    window.addEventListener('storage', syncHeld);
    return () => {
      window.removeEventListener(HELD_INVOICES_EVENT, syncHeld);
      window.removeEventListener('storage', syncHeld);
    };
  }, [workspaceId]);
  const [search, setSearch] = useState('');
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);
  const [printMode, setPrintMode] = useState<'a4' | 'thermal'>('a4');
  const [confirmDeleteInv, setConfirmDeleteInv] = useState<InvoiceDocument | null>(null);
  const [payDoc, setPayDoc] = useState<InvoiceDocument | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDiscount, setPayDiscount] = useState('0');
  const [payDate, setPayDate] = useState(() => todayISO());
  const [payTreasuryId, setPayTreasuryId] = useState(() => db.treasuryAccounts[0]?.id || '');
  const [payNotes, setPayNotes] = useState('');
  const [payFeedback, setPayFeedback] = useState('');
  const [editingVoucher, setEditingVoucher] = useState<TreasuryVoucher | null>(null);

  const previewDoc = useMemo(
    () => (previewDocId ? db.invoices.find((d) => d.id === previewDocId) || null : null),
    [previewDocId, db.invoices]
  );

  const filtered = useMemo(() => {
    const q = normalizeSearchText(search);
    const base = db.invoices.filter((inv) => {
      if (isRestricted && (inv.docType === 'purchase' || inv.docType === 'purchase_return')) {
        return false;
      }
      if (filterDoc !== 'all' && inv.docType !== filterDoc) return false;
      if (rangeFrom && inv.date < rangeFrom) return false;
      if (rangeTo && inv.date > rangeTo) return false;
      return true;
    });
    if (!q) return base;
    return base
      .map((inv) => ({
        inv,
        rank: getSearchMatchRank(q, inv.accountName, [inv.number, inv.warehouseName, inv.date]),
      }))
      .filter((entry) => entry.rank !== -1)
      .sort((a, b) => a.rank - b.rank)
      .map((entry) => entry.inv);
  }, [db.invoices, filterDoc, isRestricted, rangeFrom, rangeTo, search]);

  const filteredTotals = useMemo(() => {
    return filtered.reduce(
      (acc, inv) => {
        const nextNet = acc.netTotal + inv.netTotal;
        const nextPaid = acc.paidAmount + inv.paidAmount;
        const nextRem = acc.remainingAmount + inv.remainingAmount;
        const saleDelta =
          inv.docType === 'sale' ? inv.netTotal : inv.docType === 'sale_return' ? -inv.netTotal : 0;
        const purchaseDelta =
          inv.docType === 'purchase'
            ? inv.netTotal
            : inv.docType === 'purchase_return'
              ? -inv.netTotal
              : 0;
        return {
          netTotal: nextNet,
          paidAmount: nextPaid,
          remainingAmount: nextRem,
          netSales: acc.netSales + saleDelta,
          netPurchases: acc.netPurchases + purchaseDelta,
        };
      },
      { netTotal: 0, paidAmount: 0, remainingAmount: 0, netSales: 0, netPurchases: 0 }
    );
  }, [filtered]);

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
          stocks: { ...itm.stocks, [quote.warehouseId]: roundQty(curr - qty) },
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
    const remRounded = Math.round(payDoc.remainingAmount * 100) / 100;
    const rawAmt = Math.max(0, Math.round(((parseDecimalInput(payAmount) ?? 0) * 100)) / 100);
    const rawDisc = Math.max(0, Math.round(((parseDecimalInput(payDiscount) ?? 0) * 100)) / 100);
    if (rawAmt + rawDisc <= 0) return;

    const amt = Math.min(rawAmt, remRounded);
    const disc = Math.min(rawDisc, Math.max(0, Math.round((remRounded - amt) * 100) / 100));
    const totalSettled = Math.round((amt + disc) * 100) / 100;
    if (totalSettled <= 0) return;

    const target = payDoc;
    const isSale = target.docType === 'sale';
    const discLabel = isSale ? 'خصم مسموح به' : 'خصم مكتسب';
    const trsAcc =
      db.treasuryAccounts.find((t) => t.id === payTreasuryId) || db.treasuryAccounts[0];
    const baseNote =
      payNotes.trim() ||
      (isSale ? `تحصيل فاتورة ${target.number}` : `سداد فاتورة ${target.number}`);
    const fullNote =
      disc > 0 && !baseNote.includes('خصم')
        ? `${baseNote} (${discLabel}: ${formatMoney(disc, db.settings.currency)})`
        : baseNote;

    onUpdateDb((prev) => {
      const vchNum = getNextDocNumber(prev, isSale ? 'R' : 'E', 'voucher');
      const newVoucher: TreasuryVoucher = {
        id: uid('vch'),
        number: vchNum,
        type: isSale ? 'receipt' : 'payment',
        date: payDate || todayISO(),
        amount: amt,
        discountAmount: disc > 0 ? disc : undefined,
        treasuryAccountId: trsAcc?.id,
        treasuryAccountName: trsAcc?.name,
        accountId: target.accountId,
        accountName: target.accountName,
        linkedInvoiceId: target.id,
        category: amt > 0 ? (isSale ? 'تحصيل فاتورة' : 'سداد فاتورة') : discLabel,
        notes: fullNote,
        createdAt: todayISO(),
      };

      const nextInvoices = prev.invoices.map((inv) => {
        if (inv.id !== target.id) return inv;
        const nextDiscountTotal = Math.round((inv.discountTotal + disc) * 100) / 100;
        const nextNetTotal = Math.max(0, Math.round((inv.netTotal - disc) * 100) / 100);
        const nextPaid = Math.round((inv.paidAmount + amt) * 100) / 100;
        const nextRem = Math.max(0, Math.round((nextNetTotal - nextPaid) * 100) / 100);
        return {
          ...inv,
          discountTotal: nextDiscountTotal,
          netTotal: nextNetTotal,
          paidAmount: nextPaid,
          remainingAmount: nextRem,
        };
      });

      const nextAccounts = prev.accounts.map((acc) =>
        acc.id === target.accountId
          ? { ...acc, balance: Math.round((acc.balance - totalSettled) * 100) / 100 }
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
      disc > 0
        ? isSale
          ? `تم تحصيل ${formatMoney(amt, db.settings.currency)} + ${discLabel} ${formatMoney(disc, db.settings.currency)} من فاتورة ${target.number}.`
          : `تم سداد ${formatMoney(amt, db.settings.currency)} + ${discLabel} ${formatMoney(disc, db.settings.currency)} لفاتورة ${target.number}.`
        : isSale
          ? `تم تحصيل ${formatMoney(amt, db.settings.currency)} من فاتورة ${target.number} وتحديث الخزينة وحساب العميل.`
          : `تم سداد ${formatMoney(amt, db.settings.currency)} لفاتورة ${target.number} وتحديث الخزينة وحساب المورد.`
    );
    setTimeout(() => setPayFeedback(''), 4500);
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
            [inv.warehouseId]: roundQty(curr + reverseMultiplier * qty),
          },
        };
      });

      const netBalanceEffect = Math.round((inv.netTotal - inv.paidAmount) * 100) / 100;
      const nextAccounts = prev.accounts.map((acc) => {
        if (acc.id !== inv.accountId) return acc;
        if (inv.docType === 'sale' || inv.docType === 'purchase') {
          return { ...acc, balance: Math.round((acc.balance - netBalanceEffect) * 100) / 100 };
        }
        return { ...acc, balance: Math.round((acc.balance + netBalanceEffect) * 100) / 100 };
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
      setPreviewDocId(null);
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
          {!isRestricted && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              تصدير Excel/CSV
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenTab('doc_sale', 'فاتورة بيع')}
            className="px-3.5 py-2 text-xs font-semibold bg-[#1DB954] hover:bg-[#19a44a] text-white whitespace-nowrap cursor-pointer"
          >
            + فاتورة بيع
          </button>
          {!isRestricted && (
            <button
              type="button"
              onClick={() => onOpenTab('doc_purchase', 'فاتورة شراء')}
              className="px-3.5 py-2 text-xs font-semibold bg-[#D93B2B] hover:bg-[#c23324] text-white whitespace-nowrap cursor-pointer"
            >
              + فاتورة شراء
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenTab('doc_quote', 'عرض أسعار')}
            className="px-3.5 py-2 text-xs font-semibold bg-[#0F9D76] hover:bg-[#0d8a67] text-white whitespace-nowrap cursor-pointer"
          >
            + عرض أسعار
          </button>
        </div>
      </div>

      {/* Held / Pending Invoices Banner */}
      {(() => {
        const visibleHeld = isRestricted
          ? heldInvoices.filter((h) => h.docType !== 'purchase' && h.docType !== 'purchase_return')
          : heldInvoices;
        if (visibleHeld.length === 0) return null;
        return (
          <div className="bg-amber-500/10 border border-amber-500/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300">
              <Clock className="w-4 h-4 shrink-0" />
              <span>يوجد {visibleHeld.length} فاتورة في الانتظار لم يتم حفظها بعد</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {visibleHeld.slice(0, 3).map((held) => (
                <button
                  key={held.id}
                  type="button"
                  onClick={() => onResumeHeldInvoice?.(held)}
                  className="px-3 py-1.5 text-xs font-bold bg-amber-500 hover:bg-amber-600 text-slate-950 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>{held.accountName}</span>
                  <span className="font-mono-num">
                    ({formatMoney(held.netTotal, db.settings.currency)})
                  </span>
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-3.5 no-print">
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-zinc-800 p-1">
          {(isRestricted
            ? ([
                ['all', 'الكل'],
                ['sale', 'بيع'],
                ['sale_return', 'مرتجع بيع'],
                ['quote', 'عرض أسعار'],
              ] as const)
            : ([
                ['all', 'الكل'],
                ['sale', 'بيع'],
                ['purchase', 'شراء'],
                ['sale_return', 'مرتجع بيع'],
                ['purchase_return', 'مرتجع شراء'],
                ['quote', 'عرض أسعار'],
              ] as const)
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
                {!isRestricted && (
                  <span>
                    صافي المشتريات:{' '}
                    <strong className="font-mono-num text-rose-700 dark:text-rose-400">
                      {formatMoney(filteredTotals.netPurchases, db.settings.currency)}
                    </strong>
                  </span>
                )}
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
            <CheckCircle2 className="w-4 h-4 shrink-0 text-[#17B34B]" />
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
                                  ? 'bg-[#17B34B] hover:bg-[#149e42]'
                                  : 'bg-[#D93B2B] hover:bg-[#c23123]'
                              }`}
                            >
                              <Banknote className="w-3.5 h-3.5" />
                              {inv.docType === 'sale' ? 'تحصيل' : 'سداد'}
                            </button>
                          )}
                        {(inv.docType === 'sale' || inv.docType === 'purchase') &&
                          db.vouchers.some((v) => isVoucherLinkedToInvoice(v, inv)) && (
                            <button
                              type="button"
                              onClick={() => {
                                setPrintMode('a4');
                                setPreviewDocId(inv.id);
                              }}
                              title="عرض وتعديل الدفعات أو إرجاع مبلغ"
                              className="px-2 py-1 text-xs font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 border border-sky-500/30 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                            >
                              <History className="w-3.5 h-3.5" />
                              الدفعات
                            </button>
                          )}
                        <button
                          type="button"
                          onClick={() => {
                            setPrintMode('a4');
                            setPreviewDocId(inv.id);
                          }}
                          className="px-2.5 py-1 text-xs font-semibold bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          معاينة
                        </button>
                        {(() => {
                          const acc = db.accounts.find((a) => a.id === inv.accountId);
                          const waUrl = buildWhatsAppShareUrl(
                            acc?.phone,
                            formatInvoiceWhatsAppMessage(
                              inv,
                              db.settings.companyName,
                              db.settings.currency,
                              acc?.balance
                            )
                          );
                          return (
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={acc?.phone ? 'إرسال الفاتورة على واتساب' : 'مشاركة الفاتورة على واتساب (بدون رقم محفوظ)'}
                              className="p-1.5 text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 cursor-pointer"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </a>
                          );
                        })()}
                        {onEditInvoice && !(inv.docType === 'quote' && inv.convertedToSaleId) && (
                          <button
                            type="button"
                            onClick={() => onEditInvoice(inv)}
                            title="تعديل المستند"
                            className="p-1.5 text-slate-500 hover:text-[#00A8E8] cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        )}
                        {inv.docType === 'quote' && !inv.convertedToSaleId && (
                          <button
                            type="button"
                            onClick={() => convertQuoteToSale(inv)}
                            className="px-2.5 py-1 text-xs font-semibold bg-[#1DB954] text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            تحويل لبيع
                          </button>
                        )}
                        {!isRestricted && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteInv(inv)}
                            title="إلغاء المستند وعكس أثره المخزني والمالي"
                            className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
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
                  className="px-2.5 py-1.5 text-xs font-semibold bg-[#17B34B] text-white inline-flex items-center gap-1 cursor-pointer"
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
                {(() => {
                  const acc = db.accounts.find((a) => a.id === previewDoc.accountId);
                  const waUrl = buildWhatsAppShareUrl(
                    acc?.phone,
                    formatInvoiceWhatsAppMessage(
                      previewDoc,
                      db.settings.companyName,
                      db.settings.currency,
                      acc?.balance
                    )
                  );
                  return (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 text-xs font-semibold bg-[#25D366] hover:bg-[#1fb858] text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      واتساب
                    </a>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => setPreviewDocId(null)}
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
                            <td className="p-2 text-center font-mono-num">{roundQty(l.qty)}</td>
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
                        <span className="font-mono-num text-[#17B34B]">
                          {formatMoney(previewDoc.netTotal, db.settings.currency)}
                        </span>
                      </span>
                      <span>
                        المدفوع:{' '}
                        <span className="font-mono-num">
                          {formatMoney(previewDoc.paidAmount, db.settings.currency)}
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

              {/* Linked Payments / Edit & Refund Section (hidden when printing) */}
              {(() => {
                const linkedVouchers = db.vouchers.filter((v) =>
                  isVoucherLinkedToInvoice(v, previewDoc)
                );
                if (linkedVouchers.length === 0) return null;
                return (
                  <div className="no-print pt-3 border-t border-black/10 dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-800 dark:text-zinc-100">
                      <span className="inline-flex items-center gap-1.5">
                        <History className="w-4 h-4 text-[#00A8E8]" />
                        سجل الدفعات والتحصيلات المرتبطة ({linkedVouchers.length})
                      </span>
                    </div>
                    <div className="divide-y divide-black/5 dark:divide-white/5 border border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/60">
                      {linkedVouchers.map((v) => (
                        <div
                          key={v.id}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white font-mono-num">
                              {v.number} · {v.date}
                              <span className="mr-2 font-sans text-slate-500 dark:text-zinc-400">
                                {v.treasuryAccountName || 'الخزينة الرئيسية'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-zinc-300 mt-0.5 font-mono-num">
                              نقدي: <strong>{formatMoney(v.amount, db.settings.currency)}</strong>
                              {(v.discountAmount || 0) > 0 && (
                                <span className="text-amber-700 dark:text-amber-400 mr-2">
                                  · خصم: {formatMoney(v.discountAmount || 0, db.settings.currency)}
                                </span>
                              )}
                            </div>
                          </div>
                          {!isRestricted && (
                            <button
                              type="button"
                              onClick={() => setEditingVoucher(v)}
                              className="px-2.5 py-1 text-[11px] font-bold bg-[#00A8E8] hover:bg-[#0092cb] text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" />
                              تعديل / إرجاع
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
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
                  <Banknote className={`w-5 h-5 ${payDoc.docType === 'sale' ? 'text-[#17B34B]' : 'text-[#D93B2B]'}`} />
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
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                      المبلغ المدفوع نقداً
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setPayAmount(String(Math.round(payDoc.remainingAmount * 100) / 100));
                        setPayDiscount('0');
                      }}
                      className="text-[11px] font-bold text-[#00A8E8] hover:underline cursor-pointer"
                    >
                      كامل المتبقي
                    </button>
                  </div>
                  <input
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                    autoFocus
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                      {payDoc.docType === 'sale' ? 'خصم مسموح به' : 'خصم مكتسب'}
                    </label>
                    {Math.round((payDoc.remainingAmount - Math.max(0, parseDecimalInput(payAmount) ?? 0)) * 100) / 100 > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setPayDiscount(
                            String(
                              Math.max(
                                0,
                                Math.round((payDoc.remainingAmount - Math.max(0, parseDecimalInput(payAmount) ?? 0)) * 100) / 100
                              )
                            )
                          )
                        }
                        className="text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                      >
                        الباقي خصم
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={payDiscount}
                    onChange={(e) => setPayDiscount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-amber-500/40 text-amber-700 dark:text-amber-400"
                  />
                </div>
              </div>

              {(() => {
                const remRounded = Math.round(payDoc.remainingAmount * 100) / 100;
                const cashVal = Math.min(Math.max(0, parseDecimalInput(payAmount) ?? 0), remRounded);
                const discVal = Math.min(
                  Math.max(0, parseDecimalInput(payDiscount) ?? 0),
                  Math.max(0, Math.round((remRounded - cashVal) * 100) / 100)
                );
                const totalSettled = Math.round((cashVal + discVal) * 100) / 100;
                const remainingAfter = Math.max(0, Math.round((remRounded - totalSettled) * 100) / 100);
                return (
                  <div className="bg-slate-50 dark:bg-zinc-800/70 border border-black/10 dark:border-white/10 p-2.5 text-xs space-y-1">
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-zinc-300">
                        إجمالي التسوية (نقدي + خصم):
                      </span>
                      <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                        {formatMoney(totalSettled, db.settings.currency)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-zinc-300">المتبقي على الفاتورة:</span>
                      <strong className="font-mono-num text-slate-900 dark:text-white">
                        {formatMoney(remainingAfter, db.settings.currency)}
                      </strong>
                    </div>
                  </div>
                );
              })()}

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
                    ? 'bg-[#17B34B] hover:bg-[#149e42]'
                    : 'bg-[#D93B2B] hover:bg-[#c23123]'
                }`}
              >
                {payDoc.docType === 'sale' ? 'تأكيد التحصيل' : 'تأكيد السداد'}
              </button>
            </div>
          </form>
        </div>
      )}

      {editingVoucher && (
        <EditVoucherModal
          voucher={editingVoucher}
          db={db}
          onClose={() => setEditingVoucher(null)}
          onSave={(updates: VoucherEditInput) => {
            onUpdateDb((prev) => applyVoucherEdit(prev, editingVoucher, updates));
            setPayFeedback(
              `تم تعديل الدفعة رقم ${editingVoucher.number} وتحديث الفاتورة والخزينة والحساب بنجاح.`
            );
            setTimeout(() => setPayFeedback(''), 4500);
            setEditingVoucher(null);
          }}
        />
      )}
    </div>
  );
}
