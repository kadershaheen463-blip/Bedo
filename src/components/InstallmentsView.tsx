import { useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, MessageCircle, Plus, Printer } from 'lucide-react';
import { buildWhatsAppShareUrl, formatInstallmentWhatsAppMessage, formatMoney, getNextDocNumber, todayISO, uid } from '../store/erpStore';
import { ErpDatabase, InstallmentEntry, InstallmentPlan, TreasuryVoucher } from '../types/erp';
import { SearchableAccountSelect } from './SearchableAccountSelect';
import { buildInstallmentEntries } from '../lib/finance';
import { calcPlanSummary, isInstallmentOverdue } from '../lib/installmentPlans';

interface InstallmentsViewProps {
  db: ErpDatabase;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
}

export function InstallmentsView({ db, onUpdateDb }: InstallmentsViewProps) {
  const customers = useMemo(
    () => db.accounts.filter((a) => a.type === 'customer' && a.id !== 'acc_cash_cust'),
    [db.accounts]
  );

  const [customerId, setCustomerId] = useState(customers[0]?.id || '');
  const [treasuryAccountId, setTreasuryAccountId] = useState(
    db.treasuryAccounts[0]?.id || 'trs_cash'
  );
  const [collectTreasuryMap, setCollectTreasuryMap] = useState<Record<string, string>>({});
  const [printPlan, setPrintPlan] = useState<InstallmentPlan | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [totalAmount, setTotalAmount] = useState('');
  const [downPayment, setDownPayment] = useState('0');
  const [months, setMonths] = useState('6');
  const [startDate, setStartDate] = useState(todayISO());
  const [notes, setNotes] = useState('');

  function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    const total = Number(totalAmount) || 0;
    const down = Math.max(0, Number(downPayment) || 0);
    const count = Math.max(1, Math.min(60, Number(months) || 1));
    if (total <= down) return;

    const customer = db.accounts.find((a) => a.id === customerId) || customers[0];
    if (!customer) return;

    const financed = total - down;
    const entries: InstallmentEntry[] = buildInstallmentEntries(
      financed,
      count,
      startDate,
      () => uid('ins_e')
    );

    onUpdateDb((prev) => {
      const plan: InstallmentPlan = {
        id: uid('inst'),
        planNumber: getNextDocNumber(prev, 'INS', 'installment'),
        customerId: customer.id,
        customerName: customer.name,
        invoiceNumber: invoiceNumber.trim() || undefined,
        totalAmount: total,
        downPayment: down,
        months: count,
        startDate,
        notes: notes.trim(),
        installments: entries,
        createdAt: todayISO(),
      };

      const nextVouchers = [...prev.vouchers];
      if (down > 0) {
        const downTrs =
          prev.treasuryAccounts.find((t) => t.id === treasuryAccountId) ||
          prev.treasuryAccounts[0];
        nextVouchers.unshift({
          id: uid('vch'),
          number: getNextDocNumber(prev, 'R', 'voucher'),
          type: 'receipt',
          date: todayISO(),
          amount: down,
          treasuryAccountId: downTrs?.id,
          treasuryAccountName: downTrs?.name,
          accountId: customer.id,
          accountName: customer.name,
          category: 'مقدم تقسيط',
          notes: `دفعة مقدمة لخطة تقسيط ${plan.planNumber}`,
          createdAt: todayISO(),
        });
      }

      const nextAccounts =
        down > 0
          ? prev.accounts.map((acc) =>
              acc.id === customer.id ? { ...acc, balance: acc.balance - down } : acc
            )
          : prev.accounts;

      return {
        ...prev,
        accounts: nextAccounts,
        vouchers: nextVouchers,
        installmentPlans: [plan, ...prev.installmentPlans],
      };
    });

    setTotalAmount('');
    setDownPayment('0');
    setInvoiceNumber('');
    setNotes('');
  }

  function markInstallmentPaid(planId: string, entryId: string) {
    const selectedTrsId = collectTreasuryMap[planId] || db.treasuryAccounts[0]?.id || 'trs_cash';
    onUpdateDb((prev) => {
      const plan = prev.installmentPlans.find((p) => p.id === planId);
      const entry = plan?.installments.find((e) => e.id === entryId);
      if (!plan || !entry || entry.paid) return prev;
      const trsAcc =
        prev.treasuryAccounts.find((t) => t.id === selectedTrsId) || prev.treasuryAccounts[0];

      const vch: TreasuryVoucher = {
        id: uid('vch'),
        number: getNextDocNumber(prev, 'R', 'voucher'),
        type: 'receipt',
        date: todayISO(),
        amount: entry.amount,
        treasuryAccountId: trsAcc?.id,
        treasuryAccountName: trsAcc?.name,
        accountId: plan.customerId,
        accountName: plan.customerName,
        category: 'تحصيل قسط',
        notes: `سداد القسط رقم ${entry.index} من الخطة ${plan.planNumber}`,
        createdAt: todayISO(),
      };

      return {
        ...prev,
        vouchers: [vch, ...prev.vouchers],
        accounts: prev.accounts.map((acc) =>
          acc.id === plan.customerId
            ? { ...acc, balance: acc.balance - entry.amount }
            : acc
        ),
        installmentPlans: prev.installmentPlans.map((p) =>
          p.id !== planId
            ? p
            : {
                ...p,
                installments: p.installments.map((e) =>
                  e.id === entryId ? { ...e, paid: true, paidDate: todayISO() } : e
                ),
              }
        ),
      };
    });
  }

  function handlePrintSchedule(plan: InstallmentPlan) {
    setPrintPlan(plan);
    setTimeout(() => window.print(), 80);
  }

  const todayStr = todayISO();
  const nextWeekDate = new Date();
  nextWeekDate.setDate(nextWeekDate.getDate() + 7);
  const nextWeekStr = nextWeekDate.toISOString().slice(0, 10);

  const dueSummary = useMemo(() => {
    const overdue: { plan: InstallmentPlan; entry: InstallmentEntry }[] = [];
    const dueToday: { plan: InstallmentPlan; entry: InstallmentEntry }[] = [];
    const upcoming: { plan: InstallmentPlan; entry: InstallmentEntry }[] = [];
    for (const plan of db.installmentPlans) {
      for (const entry of plan.installments) {
        if (entry.paid) continue;
        if (entry.dueDate < todayStr) overdue.push({ plan, entry });
        else if (entry.dueDate === todayStr) dueToday.push({ plan, entry });
        else if (entry.dueDate <= nextWeekStr) upcoming.push({ plan, entry });
      }
    }
    return { overdue, dueToday, upcoming };
  }, [db.installmentPlans, todayStr, nextWeekStr]);

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 no-print">
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">
          إدارة نظام التقسيط والتحصيل الشهري
        </h2>
        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
          جدولة الأقساط ومتابعة مواعيد الاستحقاق مع ترحيل فوري لسندات القبض للخزينة أو المحفظة أو البنك المختار.
        </p>
      </div>

      {(dueSummary.overdue.length > 0 || dueSummary.dueToday.length > 0 || dueSummary.upcoming.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 no-print">
          <div className="bg-rose-500/10 border border-rose-500/30 p-3 space-y-1">
            <div className="text-xs font-bold text-rose-700 dark:text-rose-400">
              أقساط متأخرة ({dueSummary.overdue.length})
            </div>
            <div className="text-base font-bold font-mono-num text-rose-800 dark:text-rose-300">
              {formatMoney(
                dueSummary.overdue.reduce((s, x) => s + x.entry.amount, 0),
                db.settings.currency
              )}
            </div>
          </div>
          <div className="bg-amber-500/10 border border-amber-500/30 p-3 space-y-1">
            <div className="text-xs font-bold text-amber-800 dark:text-amber-300">
              مستحق اليوم ({dueSummary.dueToday.length})
            </div>
            <div className="text-base font-bold font-mono-num text-amber-900 dark:text-amber-200">
              {formatMoney(
                dueSummary.dueToday.reduce((s, x) => s + x.entry.amount, 0),
                db.settings.currency
              )}
            </div>
          </div>
          <div className="bg-sky-500/10 border border-sky-500/30 p-3 space-y-1">
            <div className="text-xs font-bold text-sky-800 dark:text-sky-300">
              خلال 7 أيام ({dueSummary.upcoming.length})
            </div>
            <div className="text-base font-bold font-mono-num text-sky-900 dark:text-sky-200">
              {formatMoney(
                dueSummary.upcoming.reduce((s, x) => s + x.entry.amount, 0),
                db.settings.currency
              )}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start no-print">
        {/* New Installment Plan Form */}
        <form
          onSubmit={handleCreatePlan}
          className="lg:col-span-4 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-3"
        >
          <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-black/10 dark:border-white/10 pb-2">
            إنشاء جدول تقسيط جديد
          </h3>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              العميل
            </label>
            <SearchableAccountSelect
              accounts={customers}
              value={customerId}
              onChange={setCustomerId}
              placeholder="اكتب أول حرف من اسم العميل..."
              showBalance
              currency={db.settings.currency}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                إجمالي المبلغ
              </label>
              <input
                type="number"
                min="1"
                step="0.01"
                value={totalAmount}
                onChange={(e) => setTotalAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                الدفعة المقدمة
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={downPayment}
                onChange={(e) => setDownPayment(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                عدد الأقساط (شهور)
              </label>
              <input
                type="number"
                min="1"
                max="60"
                value={months}
                onChange={(e) => setMonths(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                تاريخ البدء
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              خزينة / وسيلة استلام المقدم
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
              رقم الفاتورة المرجعي (اختياري)
            </label>
            <input
              type="text"
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.target.value)}
              placeholder="مثال: S-1001"
              className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              ملاحظات
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            />
          </div>

          <button
            type="submit"
            className="w-full py-2.5 text-sm font-bold bg-[#1E3A8A] hover:bg-[#162C66] text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            إنشاء جدول الأقساط
          </button>
        </form>

        {/* Active Installment Plans */}
        <div className="lg:col-span-8 space-y-4">
          {db.installmentPlans.length === 0 ? (
            <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 py-14 text-center space-y-2">
              <CalendarClock className="w-10 h-10 mx-auto text-slate-400" />
              <p className="text-sm text-slate-500 dark:text-zinc-400">
                لا توجد خطط تقسيط مسجلة حالياً.
              </p>
            </div>
          ) : (
            db.installmentPlans.map((plan) => {
              const { paidCount, remainingVal } = calcPlanSummary(plan);

              return (
                <div
                  key={plan.id}
                  className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 dark:border-white/10 pb-3">
                    <div>
                      <div className="text-base font-bold text-slate-900 dark:text-white">
                        {plan.customerName}{' '}
                        <span className="font-mono-num text-xs text-slate-500 dark:text-zinc-400">
                          ({plan.planNumber})
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                        الإجمالي:{' '}
                        <span className="font-mono-num">
                          {formatMoney(plan.totalAmount, db.settings.currency)}
                        </span>{' '}
                        · المقدم:{' '}
                        <span className="font-mono-num">
                          {formatMoney(plan.downPayment, db.settings.currency)}
                        </span>{' '}
                        · المسدد:{' '}
                        <span className="font-mono-num">
                          {paidCount}/{plan.months}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex items-center gap-1.5">
                        <label className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                          تحصيل إلى:
                        </label>
                        <select
                          value={collectTreasuryMap[plan.id] || db.treasuryAccounts[0]?.id || 'trs_cash'}
                          onChange={(e) =>
                            setCollectTreasuryMap((prev) => ({
                              ...prev,
                              [plan.id]: e.target.value,
                            }))
                          }
                          className="px-2 py-1 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                        >
                          {db.treasuryAccounts.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        onClick={() => handlePrintSchedule(plan)}
                        className="px-2.5 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-900 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        طباعة الجدول
                      </button>
                      {(() => {
                        const cust = db.accounts.find((a) => a.id === plan.customerId);
                        const waUrl = buildWhatsAppShareUrl(
                          cust?.phone,
                          formatInstallmentWhatsAppMessage(
                            plan,
                            db.settings.companyName,
                            db.settings.currency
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
                            تذكير واتساب
                          </a>
                        );
                      })()}
                      <div className="text-left">
                        <div className="text-xs text-slate-500 dark:text-zinc-400">المتبقي</div>
                        <div className="text-base font-bold font-mono-num text-amber-700 dark:text-amber-400">
                          {formatMoney(remainingVal, db.settings.currency)}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {plan.installments.map((entry) => {
                      const isOverdue = isInstallmentOverdue(entry, todayStr);
                      return (
                        <div
                          key={entry.id}
                          className={`p-3 border flex items-center justify-between gap-2 ${
                            entry.paid
                              ? 'bg-emerald-500/10 border-emerald-500/30'
                              : isOverdue
                                ? 'bg-rose-500/10 border-rose-500/35'
                                : 'bg-slate-50 dark:bg-zinc-800 border-black/10 dark:border-white/10'
                          }`}
                        >
                          <div>
                            <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <span>قسط #{entry.index}</span>
                              {isOverdue && (
                                <span className="text-[10px] font-bold text-rose-700 dark:text-rose-400">
                                  (متأخر)
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono-num text-slate-500 dark:text-zinc-400">
                              {entry.dueDate}
                            </div>
                            <div className="text-xs font-mono-num font-bold mt-0.5">
                              {formatMoney(entry.amount, db.settings.currency)}
                            </div>
                          </div>
                          {entry.paid ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-4 h-4" />
                              مدفوع
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => markInstallmentPaid(plan.id, entry.id)}
                              className={`px-2.5 py-1.5 text-xs font-semibold text-white cursor-pointer ${
                                isOverdue
                                  ? 'bg-rose-600 hover:bg-rose-700'
                                  : 'bg-[#1E3A8A] hover:bg-[#162C66]'
                              }`}
                            >
                              تحصيل
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Print-only installment schedule */}
      {printPlan && (
        <div className="hidden print:block p-8 text-black bg-white space-y-4">
          <div className="flex justify-between items-start border-b border-black pb-3">
            <div>
              <h1 className="text-2xl font-bold">{db.settings.companyName}</h1>
              <p className="text-xs">
                {db.settings.address} · {db.settings.phone}
              </p>
            </div>
            <div className="text-left text-xs font-mono-num">
              <div className="text-base font-bold">جدول أقساط العميل</div>
              <div>رقم الخطة: {printPlan.planNumber}</div>
              <div>تاريخ الطباعة: {todayStr}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-sm border border-black p-3">
            <div>
              العميل: <strong>{printPlan.customerName}</strong>
            </div>
            <div>
              الفاتورة المرجعية:{' '}
              <strong className="font-mono-num">{printPlan.invoiceNumber || '-'}</strong>
            </div>
            <div>
              إجمالي المبلغ:{' '}
              <strong className="font-mono-num">
                {formatMoney(printPlan.totalAmount, db.settings.currency)}
              </strong>
            </div>
            <div>
              الدفعة المقدمة:{' '}
              <strong className="font-mono-num">
                {formatMoney(printPlan.downPayment, db.settings.currency)}
              </strong>
            </div>
          </div>

          <table className="w-full text-sm border-collapse border border-black">
            <thead>
              <tr className="border-b border-black bg-gray-100">
                <th className="p-2 text-center">#</th>
                <th className="p-2 text-center">تاريخ الاستحقاق</th>
                <th className="p-2 text-left">قيمة القسط</th>
                <th className="p-2 text-center">الحالة</th>
                <th className="p-2 text-center">تاريخ السداد</th>
              </tr>
            </thead>
            <tbody>
              {printPlan.installments.map((entry) => {
                const isOverdue = isInstallmentOverdue(entry, todayStr);
                return (
                  <tr key={entry.id} className="border-b border-gray-300">
                    <td className="p-2 text-center font-mono-num">{entry.index}</td>
                    <td className="p-2 text-center font-mono-num">{entry.dueDate}</td>
                    <td className="p-2 text-left font-mono-num font-semibold">
                      {formatMoney(entry.amount, db.settings.currency)}
                    </td>
                    <td className="p-2 text-center font-semibold">
                      {entry.paid ? 'مدفوع' : isOverdue ? 'متأخر' : 'غير مسدد'}
                    </td>
                    <td className="p-2 text-center font-mono-num">{entry.paidDate || '-'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {printPlan.notes && (
            <div className="text-xs pt-2 border-t border-gray-300">
              <strong>ملاحظات:</strong> {printPlan.notes}
            </div>
          )}

          <div className="flex justify-between text-sm font-bold pt-2 border-t border-black">
            <span>
              المسدد:{' '}
              <span className="font-mono-num">
                {formatMoney(
                  calcPlanSummary(printPlan).paidVal,
                  db.settings.currency
                )}
              </span>
            </span>
            <span>
              المتبقي:{' '}
              <span className="font-mono-num">
                {formatMoney(
                  calcPlanSummary(printPlan).remainingVal,
                  db.settings.currency
                )}
              </span>
            </span>
          </div>

          <p className="text-xs text-center pt-6 border-t border-gray-300">
            {db.settings.invoiceFooter}
          </p>
        </div>
      )}
    </div>
  );
}
