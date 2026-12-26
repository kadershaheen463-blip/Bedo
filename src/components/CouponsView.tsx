import { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  Clock,
  MessageCircle,
  Package,
  Pencil,
  Plus,
  Search,
  Ticket,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  buildWhatsAppShareUrl,
  COUPON_RULE_EVENT,
  formatCouponCount,
  formatCouponWhatsAppMessage,
  formatMoney,
  getNextCouponCode,
  getNextDocNumber,
  getSearchMatchRank,
  loadCouponAmountPerPoint,
  normalizeSearchText,
  parseDecimalInput,
  saveCouponAmountPerPoint,
  todayISO,
  uid,
} from '../store/erpStore';
import {
  Account,
  CouponStatus,
  ErpDatabase,
  InvoiceDocument,
  TechnicianCoupon,
  TreasuryVoucher,
} from '../types/erp';
import { SearchableAccountSelect } from './SearchableAccountSelect';

interface CouponsViewProps {
  db: ErpDatabase;
  workspaceId?: string;
  isRestricted?: boolean;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
}

interface CustomerGoodsSummary {
  customers: Account[];
  invoices: InvoiceDocument[];
  totalSales: number;
  totalReturns: number;
  netPurchases: number;
  itemsCount: number;
}

function buildCustomerGoodsSummary(
  customers: Account[],
  invoices: InvoiceDocument[],
  techInput: string,
  explicitCustomerId?: string
): CustomerGoodsSummary {
  const matchedMap = new Map<string, Account>();

  if (explicitCustomerId) {
    const found = customers.find((a) => a.id === explicitCustomerId);
    if (found) matchedMap.set(found.id, found);
  }

  const normTech = normalizeSearchText(techInput);
  if (normTech) {
    const exactMatches = customers.filter(
      (a) => a.technicianName && normalizeSearchText(a.technicianName) === normTech
    );
    const chosen =
      exactMatches.length > 0
        ? exactMatches
        : normTech.length >= 2
          ? customers.filter(
              (a) =>
                a.technicianName &&
                normalizeSearchText(a.technicianName).includes(normTech)
            )
          : [];
    for (const acc of chosen) {
      if (!matchedMap.has(acc.id)) {
        matchedMap.set(acc.id, acc);
      }
    }
  }

  const matchedCustomers = Array.from(matchedMap.values());
  if (matchedCustomers.length === 0) {
    return {
      customers: [],
      invoices: [],
      totalSales: 0,
      totalReturns: 0,
      netPurchases: 0,
      itemsCount: 0,
    };
  }

  const customerIds = new Set(matchedCustomers.map((c) => c.id));
  const relatedInvoices = invoices
    .filter(
      (inv) =>
        customerIds.has(inv.accountId) &&
        (inv.docType === 'sale' || inv.docType === 'sale_return')
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));

  let totalSales = 0;
  let totalReturns = 0;
  let itemsCount = 0;

  for (const inv of relatedInvoices) {
    if (inv.docType === 'sale') {
      totalSales += inv.netTotal;
    } else {
      totalReturns += inv.netTotal;
    }
    itemsCount += inv.lines.length;
  }

  return {
    customers: matchedCustomers,
    invoices: relatedInvoices,
    totalSales: Math.round(totalSales * 100) / 100,
    totalReturns: Math.round(totalReturns * 100) / 100,
    netPurchases: Math.round((totalSales - totalReturns) * 100) / 100,
    itemsCount,
  };
}

function GoodsPreviewPanel({
  summary,
  currency,
  selectedInvoiceNumber,
  onPickInvoice,
  emptyHint,
}: {
  summary: CustomerGoodsSummary;
  currency: string;
  selectedInvoiceNumber?: string;
  onPickInvoice?: (inv: InvoiceDocument) => void;
  emptyHint: string;
}) {
  if (summary.customers.length === 0) {
    return (
      <div className="border border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/50 px-3 py-2.5 text-xs text-slate-500 dark:text-zinc-400">
        {emptyHint}
      </div>
    );
  }

  return (
    <div className="border border-[#E67E22]/35 bg-[#E67E22]/[0.05] dark:bg-amber-500/[0.06] space-y-2.5 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 dark:border-white/10 pb-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
          <Package className="w-4 h-4 text-[#E67E22] shrink-0" />
          <span>
            بضاعة العميل وأسعارها ({summary.customers.map((c) => c.name).join('، ')})
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-num">
          <span className="text-slate-600 dark:text-zinc-300">
            {summary.invoices.length} فاتورة · {summary.itemsCount} صنف
          </span>
          <span className="font-bold text-emerald-700 dark:text-emerald-400">
            صافي المسحوبات: {formatMoney(summary.netPurchases, currency)}
          </span>
        </div>
      </div>

      {summary.invoices.length === 0 ? (
        <div className="text-xs text-slate-500 dark:text-zinc-400 py-2">
          لا توجد فواتير بيع مسجلة لهذا العميل حتى الآن.
        </div>
      ) : (
        <div className="max-h-60 overflow-y-auto space-y-2 pl-1">
          {summary.invoices.map((inv) => {
            const isReturn = inv.docType === 'sale_return';
            const isSelected = Boolean(
              selectedInvoiceNumber &&
                selectedInvoiceNumber.trim() === inv.number.trim()
            );
            return (
              <div
                key={inv.id}
                className={`border bg-white dark:bg-zinc-900 ${
                  isSelected
                    ? 'border-[#17B34B] ring-1 ring-[#17B34B]/40'
                    : 'border-black/10 dark:border-white/10'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-50 dark:bg-zinc-800/80 border-b border-black/10 dark:border-white/10 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                      {inv.number}
                    </span>
                    <span
                      className={`font-bold ${
                        isReturn
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {isReturn ? 'مرتجع بيع' : 'فاتورة بيع'}
                    </span>
                    <span className="font-mono-num text-slate-500 dark:text-zinc-400">
                      {inv.date}
                    </span>
                    {summary.customers.length > 1 && (
                      <span className="text-slate-600 dark:text-zinc-300">
                        · {inv.accountName}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-mono-num font-bold ${
                        isReturn
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {isReturn ? '-' : ''}
                      {formatMoney(inv.netTotal, currency)}
                    </span>
                    {onPickInvoice && !isReturn && (
                      <button
                        type="button"
                        onClick={() => onPickInvoice(inv)}
                        className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer ${
                          isSelected
                            ? 'bg-[#17B34B] text-white'
                            : 'bg-[#E67E22] hover:bg-[#cf6d17] text-white'
                        }`}
                      >
                        {isSelected ? 'مختارة' : 'اختيار الفاتورة'}
                      </button>
                    )}
                  </div>
                </div>

                <table className="w-full text-[11px] text-right border-collapse">
                  <thead>
                    <tr className="text-slate-500 dark:text-zinc-400 border-b border-black/5 dark:border-white/5">
                      <th className="py-1 px-2.5 font-semibold">الصنف</th>
                      <th className="py-1 px-2 font-semibold text-center whitespace-nowrap">
                        الكمية
                      </th>
                      <th className="py-1 px-2 font-semibold text-left whitespace-nowrap">
                        سعر الوحدة
                      </th>
                      <th className="py-1 px-2.5 font-semibold text-left whitespace-nowrap">
                        الإجمالي
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5 dark:divide-white/5">
                    {inv.lines.map((line, idx) => (
                      <tr key={`${inv.id}_${line.itemId}_${idx}`}>
                        <td className="py-1 px-2.5 text-slate-800 dark:text-zinc-200 font-medium">
                          {line.itemName}
                        </td>
                        <td className="py-1 px-2 text-center font-mono-num text-slate-700 dark:text-zinc-300 whitespace-nowrap">
                          {line.qty} {line.unit}
                        </td>
                        <td className="py-1 px-2 text-left font-mono-num text-slate-700 dark:text-zinc-300 whitespace-nowrap">
                          {formatMoney(line.price, currency)}
                        </td>
                        <td className="py-1 px-2.5 text-left font-mono-num font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {formatMoney(line.total, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      )}

      {summary.totalReturns > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-black/10 dark:border-white/10">
          <span className="text-slate-600 dark:text-zinc-300">
            إجمالي المبيعات:{' '}
            <strong className="font-mono-num">
              {formatMoney(summary.totalSales, currency)}
            </strong>
          </span>
          <span className="text-rose-600 dark:text-rose-400">
            المرتجعات:{' '}
            <strong className="font-mono-num">
              -{formatMoney(summary.totalReturns, currency)}
            </strong>
          </span>
          <span className="text-emerald-700 dark:text-emerald-400">
            الصافي:{' '}
            <strong className="font-mono-num">
              {formatMoney(summary.netPurchases, currency)}
            </strong>
          </span>
        </div>
      )}
    </div>
  );
}

export function CouponsView({
  db,
  workspaceId,
  isRestricted = false,
  onUpdateDb,
}: CouponsViewProps) {
  const coupons = db.coupons || [];
  const customers = useMemo(
    () => db.accounts.filter((a) => a.type === 'customer'),
    [db.accounts]
  );

  const technicianSuggestions = useMemo(() => {
    const names = new Set<string>();
    for (const acc of customers) {
      if (acc.technicianName?.trim()) names.add(acc.technicianName.trim());
    }
    for (const c of coupons) {
      if (c.technicianName?.trim()) names.add(c.technicianName.trim());
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [customers, coupons]);

  const [statusFilter, setStatusFilter] = useState<'all' | CouponStatus>('all');
  const [selectedTechFilter, setSelectedTechFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState('');
  const [amountPerCoupon, setAmountPerCoupon] = useState<number>(() =>
    loadCouponAmountPerPoint(workspaceId)
  );
  const [ruleDraft, setRuleDraft] = useState<string>(() =>
    String(loadCouponAmountPerPoint(workspaceId))
  );

  useEffect(() => {
    const syncRule = () => {
      const val = loadCouponAmountPerPoint(workspaceId);
      setAmountPerCoupon(val);
      setRuleDraft(String(val));
    };
    syncRule();
    window.addEventListener(COUPON_RULE_EVENT, syncRule);
    window.addEventListener('storage', syncRule);
    return () => {
      window.removeEventListener(COUPON_RULE_EVENT, syncRule);
      window.removeEventListener('storage', syncRule);
    };
  }, [workspaceId]);

  // Add / Edit form modal state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<TechnicianCoupon | null>(null);
  const [code, setCode] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [technicianName, setTechnicianName] = useState('');
  const [technicianPhone, setTechnicianPhone] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [couponCount, setCouponCount] = useState('1');
  const [date, setDate] = useState(() => todayISO());
  const [couponStatus, setCouponStatus] = useState<CouponStatus>('pending');
  const [paidDate, setPaidDate] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');

  // Payout modal state
  const [payoutCoupon, setPayoutCoupon] = useState<TechnicianCoupon | null>(null);
  const [payoutDate, setPayoutDate] = useState(() => todayISO());
  const [payoutTreasuryId, setPayoutTreasuryId] = useState(
    () => db.treasuryAccounts[0]?.id || ''
  );
  const [createTreasuryVoucher, setCreateTreasuryVoucher] = useState(false);
  const [payoutCashAmount, setPayoutCashAmount] = useState('');
  const [payoutError, setPayoutError] = useState('');

  // Goods viewer modal state
  const [viewingCouponGoods, setViewingCouponGoods] = useState<TechnicianCoupon | null>(null);

  // Delete confirmation modal state
  const [confirmDelete, setConfirmDelete] = useState<TechnicianCoupon | null>(null);

  const formGoodsSummary = useMemo(
    () => buildCustomerGoodsSummary(customers, db.invoices, technicianName, customerId),
    [customers, db.invoices, technicianName, customerId]
  );

  const viewingGoodsSummary = useMemo(() => {
    if (!viewingCouponGoods) return null;
    return buildCustomerGoodsSummary(
      customers,
      db.invoices,
      viewingCouponGoods.technicianName,
      viewingCouponGoods.customerId
    );
  }, [viewingCouponGoods, customers, db.invoices]);

  const stats = useMemo(() => {
    const pending = coupons.filter((c) => c.status === 'pending');
    const paid = coupons.filter((c) => c.status === 'paid');
    return {
      totalCount: coupons.length,
      totalAmount: coupons.reduce((s, c) => s + c.amount, 0),
      pendingCount: pending.length,
      pendingAmount: pending.reduce((s, c) => s + c.amount, 0),
      paidCount: paid.length,
      paidAmount: paid.reduce((s, c) => s + c.amount, 0),
    };
  }, [coupons]);

  const technicianBalances = useMemo(() => {
    const map = new Map<
      string,
      { key: string; name: string; total: number; pending: number; paid: number; entries: number }
    >();
    for (const c of coupons) {
      const key = normalizeSearchText(c.technicianName);
      if (!key) continue;
      const existing = map.get(key);
      if (existing) {
        existing.total += c.amount;
        if (c.status === 'paid') existing.paid += c.amount;
        else existing.pending += c.amount;
        existing.entries += 1;
      } else {
        map.set(key, {
          key,
          name: c.technicianName.trim(),
          total: c.amount,
          pending: c.status === 'paid' ? 0 : c.amount,
          paid: c.status === 'paid' ? c.amount : 0,
          entries: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.pending - a.pending || b.total - a.total);
  }, [coupons]);

  const filteredCoupons = useMemo(() => {
    const byStatus = coupons.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (selectedTechFilter && normalizeSearchText(c.technicianName) !== selectedTechFilter) {
        return false;
      }
      return true;
    });
    const q = normalizeSearchText(search);
    if (!q) return byStatus;
    return byStatus
      .map((c) => ({
        c,
        rank: getSearchMatchRank(q, c.technicianName, [
          c.code,
          c.customerName || '',
          c.invoiceNumber || '',
          c.technicianPhone || '',
          c.notes,
        ]),
      }))
      .filter((entry) => entry.rank !== -1)
      .sort((a, b) => a.rank - b.rank)
      .map((entry) => entry.c);
  }, [coupons, statusFilter, selectedTechFilter, search]);

  function handleSaveRule(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseDecimalInput(ruleDraft);
    if (parsed === null || !Number.isFinite(parsed) || parsed <= 0) {
      showNotice('يرجى إدخال مبلغ صحيح أكبر من صفر لقاعدة الكوبونات.');
      return;
    }
    saveCouponAmountPerPoint(workspaceId, parsed);
    setAmountPerCoupon(parsed);
    setRuleDraft(String(parsed));
    showNotice(
      `تم حفظ القاعدة: كل ${formatMoney(parsed, db.settings.currency)} من فاتورة البيع = 1 كوبون تلقائياً.`
    );
  }

  function showNotice(msg: string) {
    setFeedback(msg);
    setTimeout(() => setFeedback(''), 4500);
  }

  function openCreate() {
    setEditingCoupon(null);
    setCode(getNextCouponCode(coupons));
    setCustomerId('');
    setTechnicianName('');
    setTechnicianPhone('');
    setInvoiceNumber('');
    setCouponCount('1');
    setDate(todayISO());
    setCouponStatus('pending');
    setPaidDate('');
    setNotes('');
    setFormError('');
    setIsFormOpen(true);
  }

  function openEdit(coupon: TechnicianCoupon) {
    setEditingCoupon(coupon);
    setCode(coupon.code);
    setCustomerId(coupon.customerId || '');
    setTechnicianName(coupon.technicianName);
    setTechnicianPhone(coupon.technicianPhone || '');
    setInvoiceNumber(coupon.invoiceNumber || '');
    setCouponCount(String(coupon.amount));
    setDate(coupon.date || todayISO());
    setCouponStatus(coupon.status);
    setPaidDate(coupon.paidDate || (coupon.status === 'paid' ? todayISO() : ''));
    setNotes(coupon.notes || '');
    setFormError('');
    setIsFormOpen(true);
  }

  function handleCustomerChange(accId: string) {
    setCustomerId(accId);
    if (!accId) return;
    const acc = customers.find((a) => a.id === accId);
    if (acc?.technicianName?.trim()) {
      setTechnicianName(acc.technicianName.trim());
    }
  }

  function handlePickInvoice(inv: InvoiceDocument) {
    setInvoiceNumber(inv.number);
    if (!customerId && inv.accountId) {
      setCustomerId(inv.accountId);
    }
  }

  function handleSaveCoupon(e: React.FormEvent) {
    e.preventDefault();
    const cleanCode = code.trim() || editingCoupon?.code || getNextCouponCode(coupons);
    const cleanTech = technicianName.trim();
    const parsedCount = parseDecimalInput(couponCount);

    if (!cleanTech) {
      setFormError('يرجى إدخال اسم الصناعي.');
      return;
    }
    if (parsedCount === null || !Number.isFinite(parsedCount) || parsedCount <= 0 || !Number.isInteger(parsedCount)) {
      setFormError('يرجى إدخال عدد كوبون صحيح (1 أو أكثر).');
      return;
    }

    const selectedCustomer =
      customers.find((a) => a.id === customerId) ||
      (formGoodsSummary.customers.length === 1
        ? formGoodsSummary.customers[0]
        : undefined);

    if (editingCoupon) {
      const targetId = editingCoupon.id;
      const updatedCoupon: TechnicianCoupon = {
        ...editingCoupon,
        code: cleanCode,
        technicianName: cleanTech,
        technicianPhone: technicianPhone.trim() || undefined,
        customerId: selectedCustomer?.id,
        customerName: selectedCustomer?.name,
        invoiceNumber: invoiceNumber.trim() || undefined,
        amount: parsedCount,
        status: couponStatus,
        date: date || editingCoupon.date || todayISO(),
        paidDate:
          couponStatus === 'paid'
            ? paidDate || editingCoupon.paidDate || todayISO()
            : undefined,
        treasuryAccountId:
          couponStatus === 'paid' ? editingCoupon.treasuryAccountId : undefined,
        notes: notes.trim(),
      };

      onUpdateDb((prev) => ({
        ...prev,
        coupons: (prev.coupons || []).map((c) => (c.id === targetId ? updatedCoupon : c)),
      }));

      setIsFormOpen(false);
      setEditingCoupon(null);
      showNotice(
        `تم تعديل الكوبون "${cleanCode}" للصناعي "${cleanTech}" (${formatCouponCount(parsedCount)}).`
      );
      return;
    }

    const newCoupon: TechnicianCoupon = {
      id: uid('cpn'),
      code: cleanCode,
      technicianName: cleanTech,
      technicianPhone: technicianPhone.trim() || undefined,
      customerId: selectedCustomer?.id,
      customerName: selectedCustomer?.name,
      invoiceNumber: invoiceNumber.trim() || undefined,
      amount: parsedCount,
      status: 'pending',
      date: date || todayISO(),
      notes: notes.trim(),
      createdAt: todayISO(),
    };

    onUpdateDb((prev) => ({
      ...prev,
      coupons: [newCoupon, ...(prev.coupons || [])],
    }));

    setIsFormOpen(false);
    showNotice(
      `تم تسجيل كوبون "${cleanCode}" للصناعي "${cleanTech}" بعدد ${formatCouponCount(parsedCount)}.`
    );
  }

  function openPayout(coupon: TechnicianCoupon) {
    setPayoutCoupon(coupon);
    setPayoutDate(todayISO());
    setPayoutTreasuryId(db.treasuryAccounts[0]?.id || '');
    setCreateTreasuryVoucher(false);
    setPayoutCashAmount('');
    setPayoutError('');
  }

  function handleConfirmPayout(e: React.FormEvent) {
    e.preventDefault();
    if (!payoutCoupon) return;
    const target = payoutCoupon;
    const trsAcc =
      db.treasuryAccounts.find((t) => t.id === payoutTreasuryId) ||
      db.treasuryAccounts[0];
    const effectivePaidDate = payoutDate || todayISO();
    const cashAmount = Math.round((parseDecimalInput(payoutCashAmount) ?? 0) * 100) / 100;

    if (createTreasuryVoucher && cashAmount <= 0) {
      setPayoutError('يرجى إدخال مبلغ الصرف من الخزينة أكبر من صفر، أو إلغاء تحديد خيار الخزينة.');
      return;
    }

    onUpdateDb((prev) => {
      let nextVouchers = prev.vouchers;
      if (createTreasuryVoucher && trsAcc && cashAmount > 0) {
        const vchNum = getNextDocNumber(prev, 'E', 'voucher');
        const voucher: TreasuryVoucher = {
          id: uid('vch'),
          number: vchNum,
          type: 'payment',
          date: effectivePaidDate,
          amount: cashAmount,
          treasuryAccountId: trsAcc.id,
          treasuryAccountName: trsAcc.name,
          category: 'صرف كوبون صناعي',
          notes: `صرف كوبون ${target.code} (${formatCouponCount(target.amount)}) للصناعي ${target.technicianName}${
            target.customerName ? ` (عميل: ${target.customerName})` : ''
          }${target.invoiceNumber ? ` — فاتورة: ${target.invoiceNumber}` : ''}`,
          createdAt: todayISO(),
        };
        nextVouchers = [voucher, ...prev.vouchers];
      }

      return {
        ...prev,
        vouchers: nextVouchers,
        coupons: (prev.coupons || []).map((c) =>
          c.id === target.id
            ? {
                ...c,
                status: 'paid',
                paidDate: effectivePaidDate,
                treasuryAccountId: createTreasuryVoucher ? trsAcc?.id : undefined,
              }
            : c
        ),
      };
    });

    setPayoutCoupon(null);
    showNotice(
      createTreasuryVoucher && trsAcc
        ? `تم صرف "${target.code}" (${formatCouponCount(target.amount)}) وخصم ${formatMoney(cashAmount, db.settings.currency)} من "${trsAcc.name}".`
        : `تم تحديث حالة "${target.code}" (${formatCouponCount(target.amount)}) إلى مصروف.`
    );
  }

  function handleConfirmDelete() {
    if (!confirmDelete) return;
    const target = confirmDelete;
    onUpdateDb((prev) => ({
      ...prev,
      coupons: (prev.coupons || []).filter((c) => c.id !== target.id),
    }));
    setConfirmDelete(null);
    showNotice(`تم حذف الكوبون "${target.code}".`);
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-[#E67E22] text-white flex items-center justify-center shrink-0">
            <Ticket className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              كبونات الصناعية
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              تسجيل ومتابعة وصرف كوبونات وعمولات السباكين والفنيين وربطها ببضاعة العملاء والخزينة
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="px-4 py-2 text-xs font-bold bg-[#E67E22] hover:bg-[#cf6d17] text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          إضافة كوبون جديد
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div className="flex items-center justify-between gap-3 bg-emerald-500/15 border border-emerald-500/35 px-4 py-2.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-[#17B34B]" />
            <span>{feedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback('')}
            className="p-0.5 hover:opacity-75 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs text-slate-500 dark:text-zinc-400">إجمالي عدد الكوبونات</div>
            <div className="text-lg font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
              {formatCouponCount(stats.totalAmount)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
              {stats.totalCount} سجل مسجل
            </div>
          </div>
          <Ticket className="w-8 h-8 text-slate-400 shrink-0" />
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-amber-500/30 p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs text-amber-700 dark:text-amber-400">
              قيد الانتظار (غير مصروفة)
            </div>
            <div className="text-lg font-bold font-mono-num text-amber-700 dark:text-amber-400 mt-0.5">
              {formatCouponCount(stats.pendingAmount)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
              {stats.pendingCount} سجل بانتظار الصرف
            </div>
          </div>
          <Clock className="w-8 h-8 text-amber-500 shrink-0" />
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-emerald-500/30 p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs text-emerald-700 dark:text-emerald-400">تم صرفها</div>
            <div className="text-lg font-bold font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5">
              {formatCouponCount(stats.paidAmount)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
              {stats.paidCount} سجل مصروف
            </div>
          </div>
          <CheckCircle2 className="w-8 h-8 text-[#17B34B] shrink-0" />
        </div>
      </div>

      {/* Auto Coupon Conversion Rule Bar */}
      <div className="bg-white dark:bg-zinc-900 border border-[#E67E22]/35 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
          <Ticket className="w-4 h-4 text-[#E67E22] shrink-0" />
          <span>القاعدة التلقائية لفواتير البيع:</span>
          {isRestricted && (
            <span className="font-mono-num text-[#E67E22] dark:text-amber-400">
              كل {formatMoney(amountPerCoupon, db.settings.currency)} = 1 كوبون
            </span>
          )}
        </div>
        {!isRestricted && (
          <form onSubmit={handleSaveRule} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-600 dark:text-zinc-300 font-semibold">كل</span>
            <input
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={ruleDraft}
              onChange={(e) => setRuleDraft(e.target.value)}
              className="w-28 px-2.5 py-1.5 text-xs font-mono-num font-bold text-center bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
            />
            <span className="text-slate-600 dark:text-zinc-300 font-semibold">
              {db.settings.currency} = 1 كوبون ينزل تلقائياً في حساب الصناعي
            </span>
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-bold bg-[#E67E22] hover:bg-[#cf6d17] text-white cursor-pointer"
            >
              حفظ القاعدة
            </button>
          </form>
        )}
      </div>

      {/* Technician Account Balances Strip */}
      {technicianBalances.length > 0 && (
        <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
              <Wrench className="w-4 h-4 text-[#E67E22]" />
              <span>أرصدة حسابات الصناعية ({technicianBalances.length})</span>
            </div>
            {selectedTechFilter && (
              <button
                type="button"
                onClick={() => setSelectedTechFilter('')}
                className="text-[11px] font-semibold text-[#E67E22] hover:underline cursor-pointer"
              >
                عرض كل الصناعية
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
            {technicianBalances.map((tb) => {
              const active = selectedTechFilter === tb.key;
              return (
                <button
                  key={tb.key}
                  type="button"
                  onClick={() => setSelectedTechFilter(active ? '' : tb.key)}
                  className={`text-right p-2.5 border transition-colors cursor-pointer ${
                    active
                      ? 'border-[#E67E22] bg-[#E67E22]/10'
                      : 'border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/60 hover:border-[#E67E22]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {tb.name}
                    </span>
                    <span className="text-xs font-mono-num font-bold text-[#E67E22] shrink-0">
                      {formatCouponCount(tb.pending)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-1 text-[10px] font-mono-num text-slate-500 dark:text-zinc-400">
                    <span>الإجمالي: {formatCouponCount(tb.total)}</span>
                    <span>مصروف: {tb.paid.toLocaleString('en-US')}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-3.5">
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-800 p-1">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              statusFilter === 'all'
                ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-zinc-400'
            }`}
          >
            الكل ({stats.totalCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('pending')}
            className={`px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              statusFilter === 'pending'
                ? 'bg-white dark:bg-zinc-900 text-amber-700 dark:text-amber-400 shadow-sm'
                : 'text-slate-600 dark:text-zinc-400'
            }`}
          >
            غير مصروف ({stats.pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('paid')}
            className={`px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              statusFilter === 'paid'
                ? 'bg-white dark:bg-zinc-900 text-emerald-700 dark:text-emerald-400 shadow-sm'
                : 'text-slate-600 dark:text-zinc-400'
            }`}
          >
            مصروف ({stats.paidCount})
          </button>
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث باسم الصناعي أو العميل أو كود الكوبون..."
            className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
          />
        </div>
      </div>

      {/* Coupons Table */}
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 overflow-x-auto">
        {filteredCoupons.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <Wrench className="w-10 h-10 mx-auto text-slate-400" />
            <p className="text-sm text-slate-600 dark:text-zinc-400">
              {coupons.length === 0
                ? 'لا توجد كوبونات مسجلة بعد. اضغط على «إضافة كوبون جديد» لبدء التسجيل.'
                : 'لا توجد كوبونات مطابقة للبحث.'}
            </p>
          </div>
        ) : (
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/70 text-xs text-slate-600 dark:text-zinc-400">
                <th className="py-3 px-4 font-semibold">كود الكوبون</th>
                <th className="py-3 px-4 font-semibold">اسم الصناعي</th>
                <th className="py-3 px-4 font-semibold">العميل / الفاتورة</th>
                <th className="py-3 px-4 font-semibold">التاريخ</th>
                <th className="py-3 px-4 font-semibold text-center">عدد الكوبون</th>
                <th className="py-3 px-4 font-semibold">الحالة</th>
                <th className="py-3 px-4 font-semibold text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5 dark:divide-white/5">
              {filteredCoupons.map((c) => {
                const isPaid = c.status === 'paid';
                return (
                  <tr
                    key={c.id}
                    className="hover:bg-black/[0.02] dark:hover:bg-white/[0.03] transition-colors"
                  >
                    <td className="py-2.5 px-4 font-mono-num font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {c.code}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {c.technicianName}
                      </div>
                      {c.technicianPhone && (
                        <div className="text-[11px] font-mono-num text-slate-500 dark:text-zinc-400">
                          {c.technicianPhone}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-700 dark:text-zinc-300">
                      <div>{c.customerName || '-'}</div>
                      {c.invoiceNumber && (
                        <div className="text-[11px] font-mono-num text-slate-500 dark:text-zinc-400">
                          فاتورة: {c.invoiceNumber}
                        </div>
                      )}
                      {c.notes && (
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5 max-w-[260px] truncate">
                          {c.notes}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num text-xs text-slate-600 dark:text-zinc-300 whitespace-nowrap">
                      <div>{c.date}</div>
                      {isPaid && c.paidDate && (
                        <div className="text-[10px] text-emerald-700 dark:text-emerald-400">
                          صُرف: {c.paidDate}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num text-center font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {formatCouponCount(c.amount)}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-bold whitespace-nowrap">
                      <span
                        className={
                          isPaid
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }
                      >
                        {isPaid ? 'مصروف' : 'غير مصروف'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setViewingCouponGoods(c)}
                          title="عرض البضاعة التي أخذها العميل وأسعارها"
                          className="px-2 py-1 text-xs font-semibold bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Package className="w-3.5 h-3.5 text-[#E67E22]" />
                          البضاعة
                        </button>
                        {!isRestricted && !isPaid && (
                          <button
                            type="button"
                            onClick={() => openPayout(c)}
                            className="px-2.5 py-1 text-xs font-bold bg-[#17B34B] hover:bg-[#149e42] text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Banknote className="w-3.5 h-3.5" />
                            صرف الكوبون
                          </button>
                        )}
                        <a
                          href={buildWhatsAppShareUrl(
                            c.technicianPhone || '',
                            formatCouponWhatsAppMessage(
                              c,
                              db.settings.companyName,
                              db.settings.currency
                            )
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={
                            c.technicianPhone
                              ? 'إرسال إشعار الكوبون للصناعي على واتساب'
                              : 'مشاركة بيانات الكوبون على واتساب'
                          }
                          className="p-1.5 text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 cursor-pointer"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </a>
                        {!isRestricted && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              title="تعديل الكوبون"
                              className="p-1.5 text-slate-500 hover:text-[#00A8E8] cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(c)}
                              title="حذف الكوبون"
                              className="p-1.5 text-slate-500 hover:text-rose-500 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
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

      {/* Add / Edit Coupon Modal */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsFormOpen(false);
              setEditingCoupon(null);
            }
          }}
        >
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-3">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Ticket className="w-5 h-5 text-[#E67E22]" />
                {editingCoupon
                  ? `تعديل كوبون صناعي (${editingCoupon.code})`
                  : 'إضافة كوبون صناعي جديد'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsFormOpen(false);
                  setEditingCoupon(null);
                }}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveCoupon} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    كود / رقم الكوبون
                  </label>
                  <input
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="CPN-1001"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    تاريخ التسجيل
                  </label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  العميل المرتبط (اختياري — يعبي اسم الصناعي تلقائياً)
                </label>
                <SearchableAccountSelect
                  accounts={customers}
                  value={customerId}
                  onChange={handleCustomerChange}
                  allowEmpty
                  emptyLabel="بدون عميل محدد"
                  placeholder="ابحث عن العميل أو اسم الصناعي..."
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    اسم الصناعي *
                  </label>
                  <input
                    type="text"
                    list="technician-name-suggestions"
                    value={technicianName}
                    onChange={(e) => setTechnicianName(e.target.value)}
                    placeholder="مثال: الأسطى محمد أحمد"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
                    required
                  />
                  <datalist id="technician-name-suggestions">
                    {technicianSuggestions.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    هاتف الصناعي (للواتساب)
                  </label>
                  <input
                    type="text"
                    value={technicianPhone}
                    onChange={(e) => setTechnicianPhone(e.target.value)}
                    placeholder="01xxxxxxxxx"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
                  />
                </div>
              </div>

              {/* Automatic Live Customer Goods & Prices Preview */}
              {(technicianName.trim() || customerId) && (
                <GoodsPreviewPanel
                  summary={formGoodsSummary}
                  currency={db.settings.currency}
                  selectedInvoiceNumber={invoiceNumber}
                  onPickInvoice={handlePickInvoice}
                  emptyHint="لا يوجد عميل مرتبط بهذا الصناعي حالياً. أضف اسم الصناعي في حساب العميل أو اختر العميل بالأعلى لتظهر البضاعة وأسعارها تلقائياً."
                />
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    عدد الكوبون *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={couponCount}
                    onChange={(e) => setCouponCount(e.target.value)}
                    placeholder="1"
                    className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    رقم الفاتورة (اختياري)
                  </label>
                  <input
                    type="text"
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    placeholder="S-1001"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
                  />
                </div>
              </div>

              {editingCoupon && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                      حالة الكوبون
                    </label>
                    <select
                      value={couponStatus}
                      onChange={(e) => {
                        const next = e.target.value as CouponStatus;
                        setCouponStatus(next);
                        if (next === 'paid' && !paidDate) setPaidDate(todayISO());
                      }}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
                    >
                      <option value="pending">غير مصروف (قيد الانتظار)</option>
                      <option value="paid">مصروف</option>
                    </select>
                  </div>
                  {couponStatus === 'paid' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                        تاريخ الصرف
                      </label>
                      <input
                        type="date"
                        value={paidDate}
                        onChange={(e) => setPaidDate(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
                      />
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  ملاحظات
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="أي تفاصيل إضافية..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-black/10 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setIsFormOpen(false);
                    setEditingCoupon(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-bold bg-[#E67E22] hover:bg-[#cf6d17] text-white cursor-pointer"
                >
                  {editingCoupon ? 'حفظ التعديلات' : 'حفظ الكوبون'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Customer Goods Viewer Modal (from table row) */}
      {viewingCouponGoods && viewingGoodsSummary && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewingCouponGoods(null);
          }}
        >
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <div className="flex items-start justify-between border-b border-black/10 dark:border-white/10 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Package className="w-5 h-5 text-[#E67E22]" />
                  بضاعة العميل وأسعارها
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  كوبون {viewingCouponGoods.code} · الصناعي: {viewingCouponGoods.technicianName}
                  {viewingCouponGoods.customerName ? ` · العميل: ${viewingCouponGoods.customerName}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingCouponGoods(null)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <GoodsPreviewPanel
              summary={viewingGoodsSummary}
              currency={db.settings.currency}
              selectedInvoiceNumber={viewingCouponGoods.invoiceNumber}
              emptyHint="لا يوجد عميل مرتبط بهذا الكوبون أو باسم الصناعي هذا لعرض فواتيره."
            />

            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => setViewingCouponGoods(null)}
                className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payout Coupon Modal */}
      {payoutCoupon && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPayoutCoupon(null);
          }}
        >
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <div className="flex items-start justify-between border-b border-black/10 dark:border-white/10 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  تأكيد صرف كوبون صناعي
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  {payoutCoupon.code} · {payoutCoupon.technicianName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayoutCoupon(null)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-emerald-500/10 border border-emerald-500/30 p-3 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700 dark:text-zinc-200">
                عدد الكوبونات للصرف:
              </span>
              <span className="text-base font-bold font-mono-num text-emerald-700 dark:text-emerald-400">
                {formatCouponCount(payoutCoupon.amount)}
              </span>
            </div>

            {payoutError && (
              <div className="bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                {payoutError}
              </div>
            )}

            <form onSubmit={handleConfirmPayout} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  تاريخ الصرف
                </label>
                <input
                  type="date"
                  value={payoutDate}
                  onChange={(e) => setPayoutDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  required
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createTreasuryVoucher}
                  onChange={(e) => {
                    setCreateTreasuryVoucher(e.target.checked);
                    setPayoutError('');
                  }}
                  className="accent-[#17B34B]"
                />
                <span>خصم مبلغ نقدي من الخزينة (تسجيل سند صرف تلقائي)</span>
              </label>

              {createTreasuryVoucher && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                      مبلغ الصرف ({db.settings.currency}) *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={payoutCashAmount}
                      onChange={(e) => {
                        setPayoutCashAmount(e.target.value);
                        setPayoutError('');
                      }}
                      placeholder="0.00"
                      className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                      الخزينة / المحفظة
                    </label>
                    <select
                      value={payoutTreasuryId}
                      onChange={(e) => setPayoutTreasuryId(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                    >
                      {db.treasuryAccounts.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-black/10 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setPayoutCoupon(null)}
                  className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-bold bg-[#17B34B] hover:bg-[#149e42] text-white cursor-pointer"
                >
                  تأكيد الصرف
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmDelete(null);
          }}
        >
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              تأكيد حذف الكوبون
            </h3>
            <p className="text-xs leading-relaxed text-slate-700 dark:text-zinc-300 bg-rose-500/10 border border-rose-500/25 p-3">
              هل أنت متأكد من حذف الكوبون <strong>{confirmDelete.code}</strong> الخاص بالصناعي{' '}
              <strong>{confirmDelete.technicianName}</strong> بعدد{' '}
              <strong className="font-mono-num">
                {formatCouponCount(confirmDelete.amount)}
              </strong>
              ؟
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
