import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  Calculator,
  ClipboardCheck,
  Coins,
  FolderOpen,
  HandCoins,
  ListChecks,
  PackagePlus,
  Presentation,
  RotateCcw,
  Settings2,
  ShoppingBag,
  SlidersVertical,
  Ticket,
  TrendingUp,
  Truck,
  UserPlus,
  Users,
} from 'lucide-react';
import { computeTreasuryBalance, formatMoney, getTotalItemStock, todayISO } from '../store/erpStore';
import { ErpDatabase, UserRole, WorkspaceTabType } from '../types/erp';
import { SahlBrandIcon } from './ErpLogo';

interface HomeTileLauncherProps {
  db: ErpDatabase;
  userRole?: UserRole;
  onOpenTab: (type: WorkspaceTabType, title: string) => void;
}

export function HomeTileLauncher({ db, userRole = 'admin', onOpenTab }: HomeTileLauncherProps) {
  const isCashier = userRole === 'cashier';
  const today = todayISO();
  const cashBalance = computeTreasuryBalance(db);
  const todaySales = db.invoices
    .filter((inv) => inv.docType === 'sale' && inv.date === today)
    .reduce((sum, inv) => sum + inv.netTotal, 0);
  const lowStockItems = db.items.filter((itm) => getTotalItemStock(itm) <= itm.minStock);
  const receivables = db.accounts
    .filter((a) => a.type === 'customer' && a.balance > 0)
    .reduce((sum, a) => sum + a.balance, 0);

  const nextWeekDate = new Date();
  nextWeekDate.setDate(nextWeekDate.getDate() + 7);
  const nextWeek = nextWeekDate.toISOString().slice(0, 10);

  const dueInstallments = db.installmentPlans.flatMap((plan) =>
    plan.installments
      .filter((e) => !e.paid && e.dueDate <= today)
      .map((e) => ({ ...e, customerName: plan.customerName, planNumber: plan.planNumber }))
  );
  const dueInstallmentsTotal = dueInstallments.reduce((s, e) => s + e.amount, 0);
  const upcomingInstallments = db.installmentPlans.flatMap((plan) =>
    plan.installments
      .filter((e) => !e.paid && e.dueDate > today && e.dueDate <= nextWeek)
      .map((e) => ({ ...e, customerName: plan.customerName, planNumber: plan.planNumber }))
  );
  const openCreditSales = db.invoices.filter(
    (inv) => inv.docType === 'sale' && inv.remainingAmount > 0.009
  );
  const openCreditSalesTotal = openCreditSales.reduce((s, inv) => s + inv.remainingAmount, 0);

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-6 select-none">
      {/* Live business figures strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 border border-black/10 dark:border-white/10 bg-white/80 dark:bg-black/25 px-4 py-3">
        {isCashier ? (
          <button
            type="button"
            onClick={() => onOpenTab('invoices', 'سجل الفواتير')}
            className="text-right hover:opacity-80 transition-opacity cursor-pointer"
          >
            <div className="text-xs text-slate-600 dark:text-zinc-400">فواتير بيع آجلة مفتوحة</div>
            <div className="text-lg font-bold font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5">
              {openCreditSales.length} فاتورة
            </div>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onOpenTab('treasury', 'الخزينة')}
            className="text-right hover:opacity-80 transition-opacity cursor-pointer"
          >
            <div className="text-xs text-slate-600 dark:text-zinc-400">إجمالي رصيد الخزائن</div>
            <div className="text-lg font-bold font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5">
              {formatMoney(cashBalance, db.settings.currency)}
            </div>
          </button>
        )}

        {isCashier ? (
          <div className="text-right">
            <div className="text-xs text-slate-600 dark:text-zinc-400">مبيعات اليوم</div>
            <div className="text-lg font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
              {formatMoney(todaySales, db.settings.currency)}
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onOpenTab('report_daily', 'الحركة اليومية')}
            className="text-right hover:opacity-80 transition-opacity cursor-pointer"
          >
            <div className="text-xs text-slate-600 dark:text-zinc-400">مبيعات اليوم</div>
            <div className="text-lg font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
              {formatMoney(todaySales, db.settings.currency)}
            </div>
          </button>
        )}

        <button
          type="button"
          onClick={() => onOpenTab('accounts', 'الحسابات')}
          className="text-right hover:opacity-80 transition-opacity cursor-pointer"
        >
          <div className="text-xs text-slate-600 dark:text-zinc-400">مستحقات العملاء</div>
          <div className="text-lg font-bold font-mono-num text-amber-700 dark:text-amber-400 mt-0.5">
            {formatMoney(receivables, db.settings.currency)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenTab('inventory', 'البضاعة والأصناف')}
          className="text-right hover:opacity-80 transition-opacity cursor-pointer"
        >
          <div className="text-xs text-slate-600 dark:text-zinc-400">تنبيهات المخزون والأقساط</div>
          <div className="text-lg font-bold font-mono-num text-rose-700 dark:text-rose-400 mt-0.5">
            {lowStockItems.length} نواقص · {dueInstallments.length} قسط مستحق
          </div>
        </button>
      </div>

      {/* Smart Alerts Bar (shown only when there are actionable alerts) */}
      {(lowStockItems.length > 0 ||
        dueInstallments.length > 0 ||
        upcomingInstallments.length > 0 ||
        openCreditSales.length > 0) && (
        <div className="border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-slate-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            {lowStockItems.length > 0 && (
              <span>
                نواقص مخزون: <strong>{lowStockItems.map((i) => i.name).slice(0, 2).join('، ')}</strong>
                {lowStockItems.length > 2 ? ` (+${lowStockItems.length - 2})` : ''}
              </span>
            )}
            {dueInstallments.length > 0 && (
              <span className="text-rose-700 dark:text-rose-300">
                أقساط مستحقة/متأخرة: <strong>{dueInstallments.length} قسط</strong> (
                <span className="font-mono-num">{formatMoney(dueInstallmentsTotal, db.settings.currency)}</span>)
              </span>
            )}
            {upcomingInstallments.length > 0 && (
              <span>
                أقساط خلال 7 أيام: <strong>{upcomingInstallments.length} قسط</strong>
              </span>
            )}
            {openCreditSales.length > 0 && (
              <span>
                فواتير بيع آجلة مفتوحة: <strong>{openCreditSales.length} فاتورة</strong> (
                <span className="font-mono-num">{formatMoney(openCreditSalesTotal, db.settings.currency)}</span>)
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {lowStockItems.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenTab('inventory', 'البضاعة والأصناف')}
                className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
              >
                مراجعة النواقص
              </button>
            )}
            {(dueInstallments.length > 0 || upcomingInstallments.length > 0) && (
              <button
                type="button"
                onClick={() => onOpenTab('installments', 'نظام التقسيط')}
                className="px-2.5 py-1 bg-[#17B34B] hover:bg-[#149e42] text-white font-semibold cursor-pointer"
              >
                تحصيل الأقساط
              </button>
            )}
            {openCreditSales.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenTab('invoices', 'سجل الفواتير')}
                className="px-2.5 py-1 bg-[#04476B] hover:bg-[#055783] text-white font-semibold cursor-pointer"
              >
                متابعة الفواتير الآجلة
              </button>
            )}
          </div>
        </div>
      )}

      {/* Row 1: Brand Hero + 5 Primary Green Module Tiles */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-5 flex items-stretch gap-4 bg-[#17B34B]/10 dark:bg-white/[0.04] border border-black/10 dark:border-white/10 p-4">
          <button
            type="button"
            onClick={() => onOpenTab('tour', 'أهلاً بكم')}
            className="w-28 shrink-0 bg-[#17B34B] hover:bg-[#149e42] text-white flex flex-col items-center justify-center p-3 transition-transform active:scale-[0.98] cursor-pointer"
          >
            <SahlBrandIcon className="w-12 h-12 mb-1" />
            <span className="text-xl font-bold tracking-tight">شاهين</span>
          </button>
          <div className="flex flex-col justify-center min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white leading-tight text-balance">
              شاهين لإدارة الأعمال
            </h1>
            <p className="text-sm text-slate-600 dark:text-zinc-300 mt-1.5 leading-relaxed">
              النظام المتكامل لإدارة المحلات والمخازن والحسابات والفواتير والخزينة
            </p>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400 mt-2">
              <span>{db.settings.companyName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">{db.items.length} صنف</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">{db.invoices.length} مستند</span>
            </div>
          </div>
        </div>

        <div
          className={`lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 ${
            isCashier ? 'lg:grid-cols-4' : 'lg:grid-cols-6'
          } gap-3`}
        >
          <button
            type="button"
            onClick={() => onOpenTab('inventory', 'البضاعة والأصناف')}
            className="bg-[#17B34B] hover:bg-[#15a344] text-white h-32 flex flex-col items-center justify-between p-3 transition-transform active:scale-[0.98] cursor-pointer"
          >
            <PackagePlus className="w-11 h-11 stroke-[1.6] mt-2" />
            <span className="text-sm font-semibold">البضاعة</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenTab('accounts', 'الحسابات')}
            className="bg-[#17B34B] hover:bg-[#15a344] text-white h-32 flex flex-col items-center justify-between p-3 transition-transform active:scale-[0.98] cursor-pointer"
          >
            <Users className="w-11 h-11 stroke-[1.6] mt-2" />
            <span className="text-sm font-semibold">الحسابات</span>
          </button>

          {!isCashier && (
            <button
              type="button"
              onClick={() => onOpenTab('treasury', 'الخزينة')}
              className="bg-[#17B34B] hover:bg-[#15a344] text-white h-32 flex flex-col items-center justify-between p-3 transition-transform active:scale-[0.98] cursor-pointer"
            >
              <Coins className="w-11 h-11 stroke-[1.6] mt-2" />
              <span className="text-sm font-semibold">الخزينة</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onOpenTab('invoices', 'سجل الفواتير')}
            className="bg-[#17B34B] hover:bg-[#15a344] text-white h-32 flex flex-col items-center justify-between p-3 transition-transform active:scale-[0.98] cursor-pointer"
          >
            <FolderOpen className="w-11 h-11 stroke-[1.6] mt-2" />
            <span className="text-sm font-semibold">الفواتير</span>
          </button>

          {!isCashier && (
            <button
              type="button"
              onClick={() => onOpenTab('report_pnl', 'الأرباح والخسائر')}
              className="bg-[#17B34B] hover:bg-[#15a344] text-white h-32 flex flex-col items-center justify-between p-3 transition-transform active:scale-[0.98] cursor-pointer"
            >
              <TrendingUp className="w-11 h-11 stroke-[1.6] mt-2" />
              <span className="text-sm font-semibold">الأرباح</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onOpenTab('coupons', 'كبونات الصناعية')}
            className="bg-[#E67E22] hover:bg-[#cf6d17] text-white h-32 flex flex-col items-center justify-between p-3 transition-transform active:scale-[0.98] cursor-pointer"
          >
            <Ticket className="w-11 h-11 stroke-[1.6] mt-2" />
            <span className="text-xs sm:text-[13px] font-bold leading-tight text-center">
              كبونات الصناعية
            </span>
          </button>
        </div>
      </div>

      {/* Row 2: Quick Start Tour + Reports */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className={`${isCashier ? 'lg:col-span-12' : 'lg:col-span-7'} space-y-2.5`}>
          <h2 className="text-base font-semibold text-slate-800 dark:text-zinc-200">
            ابدأ بمشاهدة الجولة السريعة
          </h2>
          <div className={`grid grid-cols-2 ${isCashier ? 'sm:grid-cols-3' : 'sm:grid-cols-4'} gap-3`}>
            <button
              type="button"
              onClick={() => onOpenTab('tour', 'أهلاً بكم')}
              className="bg-[#00A8E8] hover:bg-[#0097d1] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
            >
              <Presentation className="w-12 h-12 stroke-[1.6] mt-2" />
              <span className="text-sm font-semibold">أهلاً بكم</span>
            </button>

            {!isCashier && (
              <button
                type="button"
                onClick={() => onOpenTab('setup', 'إعداد شاهين')}
                className="bg-[#00A8E8] hover:bg-[#0097d1] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <Settings2 className="w-12 h-12 stroke-[1.6] mt-2" />
                <span className="text-sm font-semibold">إعداد شاهين</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onOpenTab('inventory', 'البضاعة والأصناف')}
              className="bg-[#00A8E8] hover:bg-[#0097d1] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
            >
              <ListChecks className="w-12 h-12 stroke-[1.6] mt-2" />
              <span className="text-sm font-semibold">{isCashier ? 'عرض الأسعار' : 'إدخال الأصناف'}</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenTab('accounts', 'الحسابات')}
              className="bg-[#E5C128] hover:bg-[#d4b220] text-slate-950 h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
            >
              <UserPlus className="w-12 h-12 stroke-[1.6] mt-2" />
              <span className="text-sm font-semibold">{isCashier ? 'العملاء' : 'إدخال الحسابات'}</span>
            </button>
          </div>
        </div>

        {!isCashier && (
          <div className="lg:col-span-5 space-y-2.5">
            <h2 className="text-base font-semibold text-slate-800 dark:text-zinc-200">تقارير</h2>
            <div className="grid grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => onOpenTab('stats', 'إحصائيات النظام')}
                className="bg-[#00A8E8] hover:bg-[#0097d1] text-white h-32 flex flex-col items-center justify-between p-3 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <BarChart3 className="w-11 h-11 stroke-[1.6] mt-2" />
                <span className="text-xs font-bold text-center leading-tight">إحصائيات النظام</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenTab('report_daily', 'الحركة اليومية')}
                className="bg-[#04476B] hover:bg-[#055783] text-white h-32 flex flex-col items-center justify-between p-3 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <ClipboardCheck className="w-11 h-11 stroke-[1.6] mt-2" />
                <span className="text-xs font-semibold text-center leading-tight">الحركة اليومية</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenTab('report_sales', 'تحليل المبيعات')}
                className="bg-[#04476B] hover:bg-[#055783] text-white h-32 flex flex-col items-center justify-between p-3 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <TrendingUp className="w-11 h-11 stroke-[1.6] mt-2" />
                <span className="text-xs font-semibold text-center leading-tight">تحليل المبيعات</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Row 3: Select Document Type */}
      <div className="space-y-2.5">
        <h2 className="text-base font-semibold text-slate-800 dark:text-zinc-200">
          حدد نوع المستند
        </h2>

        {isCashier ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => onOpenTab('doc_sale', 'فاتورة بيع')}
              className="bg-[#1DB954] hover:bg-[#19a44a] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
            >
              <ShoppingBag className="w-12 h-12 stroke-[1.6] mt-2" />
              <span className="text-sm font-semibold">بيع</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenTab('doc_sale_return', 'مرتجع بيع')}
              className="bg-[#17B34B] hover:bg-[#149e42] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
            >
              <RotateCcw className="w-12 h-12 stroke-[1.6] mt-2" />
              <span className="text-sm font-semibold">مرتجع بيع</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenTab('doc_quote', 'عرض أسعار')}
              className="bg-[#0F9D76] hover:bg-[#0d8a67] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
            >
              <Calculator className="w-12 h-12 stroke-[1.6] mt-2" />
              <span className="text-sm font-semibold">عرض أسعار</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenTab('voucher_receipt', 'سند قبض')}
              className="bg-[#19C463] hover:bg-[#15ad57] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
            >
              <Coins className="w-12 h-12 stroke-[1.6] mt-2" />
              <span className="text-sm font-semibold">قبض</span>
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-3">
              <button
                type="button"
                onClick={() => onOpenTab('doc_sale', 'فاتورة بيع')}
                className="lg:col-span-3 bg-[#1DB954] hover:bg-[#19a44a] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <ShoppingBag className="w-12 h-12 stroke-[1.6] mt-2" />
                <span className="text-sm font-semibold">بيع</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenTab('doc_purchase', 'فاتورة شراء')}
                className="lg:col-span-3 bg-[#D93B2B] hover:bg-[#c23324] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <Truck className="w-12 h-12 stroke-[1.6] mt-2" />
                <span className="text-sm font-semibold">شراء</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenTab('voucher_payment', 'سند صرف')}
                className="lg:col-span-2 bg-[#F25C69] hover:bg-[#e14b58] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <HandCoins className="w-12 h-12 stroke-[1.6] mt-2" />
                <span className="text-sm font-semibold">صرف</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenTab('warehouse_stocktake', 'جرد مخزن')}
                className="lg:col-span-4 bg-[#0B878F] hover:bg-[#09757c] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <ClipboardCheck className="w-12 h-12 stroke-[1.6] mt-2" />
                <span className="text-sm font-semibold">جرد مخزن</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <button
                type="button"
                onClick={() => onOpenTab('doc_sale_return', 'مرتجع بيع')}
                className="bg-[#17B34B] hover:bg-[#149e42] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <RotateCcw className="w-12 h-12 stroke-[1.6] mt-2" />
                <span className="text-sm font-semibold">مرتجع بيع</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenTab('doc_quote', 'عرض أسعار')}
                className="bg-[#0F9D76] hover:bg-[#0d8a67] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <Calculator className="w-12 h-12 stroke-[1.6] mt-2" />
                <span className="text-sm font-semibold">عرض أسعار</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenTab('doc_purchase_return', 'مرتجع شراء')}
                className="bg-[#8F3554] hover:bg-[#7b2c48] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <RotateCcw className="w-12 h-12 stroke-[1.6] mt-2 scale-x-[-1]" />
                <span className="text-sm font-semibold">مرتجع شراء</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenTab('voucher_receipt', 'سند قبض')}
                className="bg-[#19C463] hover:bg-[#15ad57] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <Coins className="w-12 h-12 stroke-[1.6] mt-2" />
                <span className="text-sm font-semibold">قبض</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenTab('warehouse_transfer', 'تحويل لمخزن')}
                className="bg-[#0B878F] hover:bg-[#09757c] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <ArrowLeftRight className="w-12 h-12 stroke-[1.6] mt-2" />
                <span className="text-sm font-semibold">تحويل لمخزن</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenTab('warehouse_adjust', 'تسوية مخزن')}
                className="bg-[#00A878] hover:bg-[#00946a] text-white h-32 flex flex-col items-center justify-between p-3.5 transition-transform active:scale-[0.98] cursor-pointer"
              >
                <SlidersVertical className="w-12 h-12 stroke-[1.6] mt-2" />
                <span className="text-sm font-semibold">تسوية مخزن</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
