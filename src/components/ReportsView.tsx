import { useMemo, useState } from 'react';
import { BarChart3, ClipboardCheck, Download, Printer, TrendingUp } from 'lucide-react';
import { exportToCsv, formatMoney, getDocTypeMeta, todayISO } from '../store/erpStore';
import { ErpDatabase } from '../types/erp';

interface ReportsViewProps {
  db: ErpDatabase;
  mode: 'daily' | 'sales' | 'pnl';
}

export function ReportsView({ db, mode }: ReportsViewProps) {
  const [selectedDate, setSelectedDate] = useState(todayISO());
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [activeMode, setActiveMode] = useState<'daily' | 'sales' | 'pnl'>(mode);

  const dailySummary = useMemo(() => {
    const dayInvoices = db.invoices.filter((i) => i.date === selectedDate && i.docType !== 'quote');
    const dayVouchers = db.vouchers.filter((v) => v.date === selectedDate);

    const sales = dayInvoices
      .filter((i) => i.docType === 'sale')
      .reduce((s, i) => s + i.netTotal, 0);
    const purchases = dayInvoices
      .filter((i) => i.docType === 'purchase')
      .reduce((s, i) => s + i.netTotal, 0);
    const receipts = dayVouchers
      .filter((v) => v.type === 'receipt')
      .reduce((s, v) => s + v.amount, 0);
    const payments = dayVouchers
      .filter((v) => v.type === 'payment')
      .reduce((s, v) => s + v.amount, 0);

    return { dayInvoices, dayVouchers, sales, purchases, receipts, payments };
  }, [db.invoices, db.vouchers, selectedDate]);

  const salesAnalysis = useMemo(() => {
    const inRange = (d: string) =>
      (!rangeFrom || d >= rangeFrom) && (!rangeTo || d <= rangeTo);

    const saleDocs = db.invoices.filter((i) => i.docType === 'sale' && inRange(i.date));
    const returnDocs = db.invoices.filter((i) => i.docType === 'sale_return' && inRange(i.date));

    const grossSales = saleDocs.reduce((s, i) => s + i.netTotal, 0);
    const returnsTotal = returnDocs.reduce((s, i) => s + i.netTotal, 0);
    const netSales = grossSales - returnsTotal;

    const cogs = saleDocs.reduce(
      (s, inv) =>
        s + inv.lines.reduce((ls, l) => ls + l.qty * (l.costAtSale || 0), 0),
      0
    );
    const returnsCogs = returnDocs.reduce(
      (s, inv) =>
        s + inv.lines.reduce((ls, l) => ls + l.qty * (l.costAtSale || 0), 0),
      0
    );
    const netCogs = Math.max(0, cogs - returnsCogs);
    const grossProfit = netSales - netCogs;
    const marginPct = netSales > 0 ? (grossProfit / netSales) * 100 : 0;

    // Operating expenses from treasury payment vouchers that are NOT linked to purchases/suppliers/transfers
    const expenseVouchers = db.vouchers.filter(
      (v) =>
        v.type === 'payment' &&
        !v.linkedInvoiceId &&
        !v.accountId &&
        v.category !== 'تحويل داخلي بين الخزائن' &&
        inRange(v.date)
    );
    const operatingExpenses = expenseVouchers.reduce((s, v) => s + v.amount, 0);
    const netProfit = grossProfit - operatingExpenses;

    // Top items by net revenue (sales minus returns)
    const itemMap = new Map<string, { name: string; qty: number; revenue: number }>();
    saleDocs.forEach((inv) => {
      inv.lines.forEach((line) => {
        const prev = itemMap.get(line.itemId) || {
          name: line.itemName,
          qty: 0,
          revenue: 0,
        };
        prev.qty += line.qty;
        prev.revenue += line.total;
        itemMap.set(line.itemId, prev);
      });
    });
    returnDocs.forEach((inv) => {
      inv.lines.forEach((line) => {
        const prev = itemMap.get(line.itemId);
        if (!prev) return;
        prev.qty = Math.max(0, prev.qty - line.qty);
        prev.revenue = Math.max(0, prev.revenue - line.total);
      });
    });
    const topItems = Array.from(itemMap.values())
      .filter((t) => t.revenue > 0)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6);
    const maxItemRev = Math.max(1, ...topItems.map((t) => t.revenue));

    // Top customers (net of sales returns)
    const custMap = new Map<string, { name: string; count: number; total: number }>();
    saleDocs.forEach((inv) => {
      const prev = custMap.get(inv.accountId) || {
        name: inv.accountName,
        count: 0,
        total: 0,
      };
      prev.count += 1;
      prev.total += inv.netTotal;
      custMap.set(inv.accountId, prev);
    });
    returnDocs.forEach((inv) => {
      const prev = custMap.get(inv.accountId);
      if (!prev) return;
      prev.total = Math.max(0, prev.total - inv.netTotal);
    });
    const topCustomers = Array.from(custMap.values())
      .filter((c) => c.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);

    return {
      grossSales,
      returnsTotal,
      netSales,
      netCogs,
      grossProfit,
      marginPct,
      expenseVouchers,
      operatingExpenses,
      netProfit,
      topItems,
      maxItemRev,
      topCustomers,
    };
  }, [db.invoices, db.vouchers, rangeFrom, rangeTo]);

  function handleExportReport() {
    if (activeMode === 'daily') {
      exportToCsv(
        `shaheen-daily-${selectedDate}.csv`,
        ['البيان', 'التاريخ', 'النوع', 'القيمة'],
        [
          ...dailySummary.dayInvoices.map((i) => [
            `${i.number} - ${i.accountName}`,
            i.date,
            getDocTypeMeta(i.docType).title,
            i.netTotal,
          ]),
          ...dailySummary.dayVouchers.map((v) => [
            `${v.number} - ${v.accountName || v.category}`,
            v.date,
            v.type === 'receipt' ? 'سند قبض' : 'سند صرف',
            v.amount,
          ]),
        ]
      );
      return;
    }

    exportToCsv(
      `shaheen-pnl-${todayISO()}.csv`,
      ['البند', 'القيمة'],
      [
        ['إجمالي المبيعات', salesAnalysis.grossSales],
        ['مرتجعات المبيعات', salesAnalysis.returnsTotal],
        ['صافي المبيعات', salesAnalysis.netSales],
        ['تكلفة البضاعة المباعة', salesAnalysis.netCogs],
        ['مجمل الربح', salesAnalysis.grossProfit],
        ['المصروفات التشغيلية', salesAnalysis.operatingExpenses],
        ['صافي الربح النهائي', salesAnalysis.netProfit],
      ]
    );
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header + Segmented Report Switch */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4">
        <div className="flex items-center gap-3">
          {activeMode === 'daily' ? (
            <ClipboardCheck className="w-7 h-7 text-[#04476B] dark:text-[#00A8E8]" />
          ) : activeMode === 'pnl' ? (
            <TrendingUp className="w-7 h-7 text-[#17B34B]" />
          ) : (
            <BarChart3 className="w-7 h-7 text-[#04476B] dark:text-[#00A8E8]" />
          )}
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              {activeMode === 'daily'
                ? 'تقرير الحركة اليومية'
                : activeMode === 'pnl'
                  ? 'قائمة الأرباح والخسائر'
                  : 'تقرير تحليل المبيعات'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              بيانات فورية مستخرجة مباشرة من الفواتير وسندات الخزينة المسجلة
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            طباعة التقرير
          </button>
          <button
            type="button"
            onClick={handleExportReport}
            className="px-3 py-1.5 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            تصدير Excel/CSV
          </button>
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-800 p-1">
            <button
              type="button"
              onClick={() => setActiveMode('daily')}
              className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                activeMode === 'daily'
                  ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-zinc-400'
              }`}
            >
              الحركة اليومية
            </button>
            <button
              type="button"
              onClick={() => setActiveMode('sales')}
              className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                activeMode === 'sales'
                  ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-zinc-400'
              }`}
            >
              تحليل المبيعات
            </button>
            <button
              type="button"
              onClick={() => setActiveMode('pnl')}
              className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                activeMode === 'pnl'
                  ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-zinc-400'
              }`}
            >
              الأرباح والخسائر
            </button>
          </div>
        </div>
      </div>

      {(activeMode === 'sales' || activeMode === 'pnl') && (
        <div className="flex flex-wrap items-end gap-3 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-3.5 no-print">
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
          <div className="mr-auto text-xs text-slate-500 dark:text-zinc-400 font-mono-num">
            {rangeFrom || rangeTo
              ? `الفترة: ${rangeFrom || 'البداية'} إلى ${rangeTo || 'اليوم'}`
              : 'عرض شامل لجميع الفترات المسجلة'}
          </div>
        </div>
      )}

      {activeMode === 'daily' && (
        <div className="space-y-5">
          <div className="flex items-center justify-between bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4">
            <label className="text-sm font-semibold text-slate-700 dark:text-zinc-300">
              اختر يوم الحركة:
            </label>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4">
            <div>
              <div className="text-xs text-slate-500 dark:text-zinc-400">مبيعات اليوم</div>
              <div className="text-lg font-bold font-mono-num text-[#17B34B] mt-0.5">
                {formatMoney(dailySummary.sales, db.settings.currency)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-zinc-400">مشتريات اليوم</div>
              <div className="text-lg font-bold font-mono-num text-[#D93B2B] mt-0.5">
                {formatMoney(dailySummary.purchases, db.settings.currency)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-zinc-400">مقبوضات الخزينة</div>
              <div className="text-lg font-bold font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5">
                {formatMoney(dailySummary.receipts, db.settings.currency)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-zinc-400">مصروفات الخزينة</div>
              <div className="text-lg font-bold font-mono-num text-rose-700 dark:text-rose-400 mt-0.5">
                {formatMoney(dailySummary.payments, db.settings.currency)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                فواتير اليوم ({dailySummary.dayInvoices.length})
              </h3>
              {dailySummary.dayInvoices.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-zinc-400 py-6 text-center">
                  لا توجد فواتير مسجلة في هذا التاريخ.
                </p>
              ) : (
                <div className="divide-y divide-black/5 dark:divide-white/5 text-xs">
                  {dailySummary.dayInvoices.map((inv) => (
                    <div key={inv.id} className="py-2.5 flex items-center justify-between">
                      <div>
                        <span className="font-mono-num font-bold">{inv.number}</span> ·{' '}
                        <span>{getDocTypeMeta(inv.docType).title}</span> ·{' '}
                        <span className="text-slate-500 dark:text-zinc-400">
                          {inv.accountName}
                        </span>
                      </div>
                      <span className="font-mono-num font-bold">
                        {formatMoney(inv.netTotal, db.settings.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                سندات الخزينة لليوم ({dailySummary.dayVouchers.length})
              </h3>
              {dailySummary.dayVouchers.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-zinc-400 py-6 text-center">
                  لا توجد سندات خزينة في هذا التاريخ.
                </p>
              ) : (
                <div className="divide-y divide-black/5 dark:divide-white/5 text-xs">
                  {dailySummary.dayVouchers.map((v) => (
                    <div key={v.id} className="py-2.5 flex items-center justify-between">
                      <div>
                        <span className="font-mono-num font-bold">{v.number}</span> ·{' '}
                        <span>{v.type === 'receipt' ? 'قبض' : 'صرف'}</span> ·{' '}
                        <span className="text-slate-500 dark:text-zinc-400">
                          {v.accountName || v.category}
                        </span>
                      </div>
                      <span
                        className={`font-mono-num font-bold ${
                          v.type === 'receipt'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {formatMoney(v.amount, db.settings.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeMode === 'sales' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4">
            <div>
              <div className="text-xs text-slate-500 dark:text-zinc-400">صافي المبيعات</div>
              <div className="text-lg font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
                {formatMoney(salesAnalysis.netSales, db.settings.currency)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-zinc-400">تكلفة البضاعة المباعة</div>
              <div className="text-lg font-bold font-mono-num text-slate-700 dark:text-zinc-300 mt-0.5">
                {formatMoney(salesAnalysis.netCogs, db.settings.currency)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-zinc-400">مجمل الربح التقديري</div>
              <div className="text-lg font-bold font-mono-num text-[#17B34B] mt-0.5">
                {formatMoney(salesAnalysis.grossProfit, db.settings.currency)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-zinc-400">هامش الربح</div>
              <div className="text-lg font-bold font-mono-num text-[#00A8E8] mt-0.5">
                {salesAnalysis.marginPct.toFixed(1)}%
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                الأصناف الأكثر مبيعاً (حسب الإيراد)
              </h3>
              {salesAnalysis.topItems.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-zinc-400 py-6 text-center">
                  لا توجد مبيعات مسجلة بعد.
                </p>
              ) : (
                <div className="space-y-3">
                  {salesAnalysis.topItems.map((item) => {
                    const widthPct = Math.max(
                      6,
                      Math.round((item.revenue / salesAnalysis.maxItemRev) * 100)
                    );
                    return (
                      <div key={item.name} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-800 dark:text-zinc-200 truncate">
                            {item.name}
                          </span>
                          <span className="font-mono-num text-slate-600 dark:text-zinc-400 shrink-0">
                            {item.qty} وحدة · {formatMoney(item.revenue, db.settings.currency)}
                          </span>
                        </div>
                        <div className="h-2.5 bg-slate-100 dark:bg-zinc-800 overflow-hidden">
                          <div className="h-full bg-[#17B34B]" style={{ width: `${widthPct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                أبرز العملاء حسب حجم المشتريات
              </h3>
              {salesAnalysis.topCustomers.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-zinc-400 py-6 text-center">
                  لا توجد بيانات عملاء بعد.
                </p>
              ) : (
                <table className="w-full text-xs text-right border-collapse">
                  <thead>
                    <tr className="border-b border-black/10 dark:border-white/10 text-slate-500 dark:text-zinc-400">
                      <th className="py-2">العميل</th>
                      <th className="py-2 text-center">عدد الفواتير</th>
                      <th className="py-2 text-left">إجمالي المشتريات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5 dark:divide-white/5">
                    {salesAnalysis.topCustomers.map((c) => (
                      <tr key={c.name}>
                        <td className="py-2.5 font-semibold text-slate-900 dark:text-white">
                          {c.name}
                        </td>
                        <td className="py-2.5 text-center font-mono-num">{c.count}</td>
                        <td className="py-2.5 text-left font-mono-num font-bold text-[#17B34B]">
                          {formatMoney(c.total, db.settings.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {activeMode === 'pnl' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-black/10 dark:border-white/10 pb-2.5">
              ملخص قائمة الدخل (الأرباح والخسائر)
            </h3>
            <div className="divide-y divide-black/5 dark:divide-white/5 text-sm">
              <div className="py-2.5 flex justify-between">
                <span>إجمالي المبيعات</span>
                <span className="font-mono-num font-semibold">
                  {formatMoney(salesAnalysis.grossSales, db.settings.currency)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between text-rose-600 dark:text-rose-400">
                <span>(-) مرتجعات المبيعات</span>
                <span className="font-mono-num">
                  {formatMoney(salesAnalysis.returnsTotal, db.settings.currency)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between font-bold">
                <span>(=) صافي المبيعات</span>
                <span className="font-mono-num">
                  {formatMoney(salesAnalysis.netSales, db.settings.currency)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between text-slate-600 dark:text-zinc-400">
                <span>(-) تكلفة البضاعة المباعة</span>
                <span className="font-mono-num">
                  {formatMoney(salesAnalysis.netCogs, db.settings.currency)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between font-bold text-[#00A8E8]">
                <span>(=) مجمل الربح</span>
                <span className="font-mono-num">
                  {formatMoney(salesAnalysis.grossProfit, db.settings.currency)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between text-rose-600 dark:text-rose-400">
                <span>(-) المصروفات التشغيلية (سندات الصرف العامة)</span>
                <span className="font-mono-num">
                  {formatMoney(salesAnalysis.operatingExpenses, db.settings.currency)}
                </span>
              </div>
              <div className="py-3 flex justify-between text-base font-bold">
                <span>(=) صافي الربح النهائي</span>
                <span
                  className={`font-mono-num text-lg ${
                    salesAnalysis.netProfit >= 0
                      ? 'text-[#17B34B]'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatMoney(salesAnalysis.netProfit, db.settings.currency)}
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-black/10 dark:border-white/10 pb-2.5">
              تفاصيل المصروفات التشغيلية ({salesAnalysis.expenseVouchers.length})
            </h3>
            {salesAnalysis.expenseVouchers.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-zinc-400 py-8 text-center">
                لا توجد مصروفات تشغيلية مسجلة حتى الآن.
              </p>
            ) : (
              <div className="divide-y divide-black/5 dark:divide-white/5 text-xs">
                {salesAnalysis.expenseVouchers.map((v) => (
                  <div key={v.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {v.category}
                      </div>
                      <div className="text-slate-500 dark:text-zinc-400">
                        {v.date} {v.notes ? `· ${v.notes}` : ''}
                      </div>
                    </div>
                    <span className="font-mono-num font-bold text-rose-600 dark:text-rose-400">
                      {formatMoney(v.amount, db.settings.currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
