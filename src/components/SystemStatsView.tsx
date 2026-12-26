import { useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowLeft,
  ArrowUpCircle,
  Banknote,
  BarChart3,
  Building2,
  DollarSign,
  Grid3x3,
  RotateCcw,
  ShoppingBag,
  ShoppingCart,
  UserCheck,
  Users,
} from 'lucide-react';
import { formatMoney } from '../store/erpStore';
import { ErpDatabase, WorkspaceTabType } from '../types/erp';

interface SystemStatsViewProps {
  db: ErpDatabase;
  onOpenTab: (
    type: WorkspaceTabType,
    title: string,
    allowDuplicate?: boolean,
    payload?: Record<string, string>
  ) => void;
}

type ChartRange = '12m' | 'year' | 'all';

interface MonthBucket {
  key: string; // YYYY-MM
  saleCount: number;
  saleReturnCount: number;
  saleTotal: number;
  saleReturnTotal: number;
}

function niceCeil(maxVal: number): number {
  if (maxVal <= 0) return 10;
  const pow = Math.pow(10, Math.floor(Math.log10(maxVal)));
  const norm = maxVal / pow;
  let step = 10;
  if (norm <= 1) step = 1;
  else if (norm <= 2) step = 2;
  else if (norm <= 2.5) step = 2.5;
  else if (norm <= 5) step = 5;
  return Math.ceil(step * pow);
}

function formatAxisNumber(value: number): string {
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (value >= 1_000) {
    const k = value / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}K`;
  }
  return value.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function buildSmoothPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

function getLastNMonths(n: number): string[] {
  const result: string[] = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    result.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return result;
}

function MonthlyCountLineChart({ data }: { data: MonthBucket[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 960;
  const height = 270;
  const padL = 56;
  const padR = 24;
  const padT = 20;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxVal = niceCeil(
    Math.max(4, ...data.map((d) => Math.max(d.saleCount, d.saleReturnCount)))
  );
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(maxVal * t));

  const getX = (i: number) =>
    data.length <= 1 ? padL + plotW / 2 : padL + (i / (data.length - 1)) * plotW;
  const getY = (val: number) => padT + plotH - (Math.max(0, val) / maxVal) * plotH;

  const salePoints = data.map((d, i) => ({ x: getX(i), y: getY(d.saleCount) }));
  const retPoints = data.map((d, i) => ({ x: getX(i), y: getY(d.saleReturnCount) }));
  const salePath = buildSmoothPath(salePoints);
  const retPath = buildSmoothPath(retPoints);
  const active = hoverIdx !== null ? data[hoverIdx] : null;
  const labelStep = data.length > 14 ? Math.ceil(data.length / 12) : 1;

  return (
    <div className="relative w-full overflow-x-auto" dir="ltr">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full min-w-[600px] h-auto select-none"
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Grid lines & Y axis */}
        {ticks.map((tick) => {
          const y = getY(tick);
          return (
            <g key={tick}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke="currentColor"
                className="text-black/10 dark:text-white/10"
                strokeWidth="1"
              />
              <text
                x={padL - 10}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                className="fill-slate-500 dark:fill-zinc-400 font-mono-num"
              >
                {tick.toLocaleString('en-US')}
              </text>
            </g>
          );
        })}

        {/* Hover guide line */}
        {hoverIdx !== null && (
          <line
            x1={getX(hoverIdx)}
            x2={getX(hoverIdx)}
            y1={padT}
            y2={padT + plotH}
            stroke="currentColor"
            className="text-slate-400/50 dark:text-white/25"
            strokeDasharray="4 4"
            strokeWidth="1"
          />
        )}

        {/* Lines */}
        <path
          d={retPath}
          fill="none"
          stroke="#9CC5DB"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={salePath}
          fill="none"
          stroke="#2E86AB"
          strokeWidth="2.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Points & X labels */}
        {data.map((d, i) => {
          const x = getX(i);
          const isHovered = hoverIdx === i;
          const showLabel = i % labelStep === 0 || i === data.length - 1;
          return (
            <g key={d.key}>
              <circle
                cx={x}
                cy={retPoints[i].y}
                r={isHovered ? 5 : 3.2}
                fill="#9CC5DB"
                stroke="#ffffff"
                strokeWidth={isHovered ? 1.5 : 0.75}
              />
              <circle
                cx={x}
                cy={salePoints[i].y}
                r={isHovered ? 5.5 : 3.5}
                fill="#2E86AB"
                stroke="#ffffff"
                strokeWidth={isHovered ? 1.5 : 0.75}
              />
              {showLabel && (
                <text
                  x={x}
                  y={height - 14}
                  textAnchor="middle"
                  fontSize="11"
                  className="fill-slate-500 dark:fill-zinc-400 font-mono-num"
                >
                  {d.key}
                </text>
              )}
              <rect
                x={
                  data.length <= 1
                    ? padL
                    : Math.max(padL, x - plotW / Math.max(1, data.length - 1) / 2)
                }
                y={padT}
                width={data.length <= 1 ? plotW : plotW / Math.max(1, data.length - 1)}
                height={plotH + 24}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
                className="cursor-pointer"
              />
            </g>
          );
        })}
      </svg>

      {active && hoverIdx !== null && (
        <div
          dir="rtl"
          className="pointer-events-none absolute top-3 z-10 bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/20 shadow-lg px-3 py-2 text-xs space-y-1 min-w-[190px]"
          style={{
            left: `${Math.min(72, Math.max(8, (getX(hoverIdx) / width) * 100 - 9))}%`,
          }}
        >
          <div className="font-mono-num font-bold text-slate-900 dark:text-white border-b border-black/10 dark:border-white/10 pb-1">
            {active.key}
          </div>
          <div className="flex items-center justify-between gap-3 text-[#2E86AB] dark:text-sky-400 font-semibold">
            <span>عدد فواتير المبيعات:</span>
            <span className="font-mono-num">{active.saleCount.toLocaleString('en-US')}</span>
          </div>
          <div className="flex items-center justify-between gap-3 text-[#6CA6C1] dark:text-sky-200 font-semibold">
            <span>عدد مرتجع المبيعات:</span>
            <span className="font-mono-num">{active.saleReturnCount.toLocaleString('en-US')}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function MonthlyAmountBarChart({
  data,
  currency,
}: {
  data: MonthBucket[];
  currency: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 960;
  const height = 285;
  const padL = 68;
  const padR = 24;
  const padT = 20;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxVal = niceCeil(
    Math.max(100, ...data.map((d) => Math.max(d.saleTotal, d.saleReturnTotal)))
  );
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => maxVal * t);

  const slotW = plotW / Math.max(1, data.length);
  const groupW = Math.min(34, slotW * 0.68);
  const barW = Math.max(4, (groupW - 3) / 2);

  const getY = (val: number) => padT + plotH - (Math.max(0, val) / maxVal) * plotH;
  const active = hoverIdx !== null ? data[hoverIdx] : null;
  const labelStep = data.length > 14 ? Math.ceil(data.length / 12) : 1;

  return (
    <div className="relative w-full overflow-x-auto" dir="ltr">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full min-w-[600px] h-auto select-none"
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Grid lines & Y axis */}
        {ticks.map((tick, idx) => {
          const y = getY(tick);
          return (
            <g key={idx}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke="currentColor"
                className="text-black/10 dark:text-white/10"
                strokeWidth="1"
              />
              <text
                x={padL - 10}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                className="fill-slate-500 dark:fill-zinc-400 font-mono-num"
              >
                {formatAxisNumber(tick)}
              </text>
            </g>
          );
        })}

        {data.map((d, i) => {
          const cx = padL + i * slotW + slotW / 2;
          const isHovered = hoverIdx === i;
          const saleH = Math.max(d.saleTotal > 0 ? 2 : 0, (d.saleTotal / maxVal) * plotH);
          const retH = Math.max(
            d.saleReturnTotal > 0 ? 2 : 0,
            (d.saleReturnTotal / maxVal) * plotH
          );
          const showLabel = i % labelStep === 0 || i === data.length - 1;

          return (
            <g key={d.key}>
              {isHovered && (
                <rect
                  x={padL + i * slotW + 2}
                  y={padT}
                  width={Math.max(4, slotW - 4)}
                  height={plotH}
                  fill="currentColor"
                  className="text-black/[0.04] dark:text-white/[0.05]"
                />
              )}
              {/* Sale Total Bar */}
              <rect
                x={cx - barW - 1.5}
                y={padT + plotH - saleH}
                width={barW}
                height={saleH}
                fill={isHovered ? '#227296' : '#3A8FB7'}
              />
              {/* Sale Return Total Bar */}
              <rect
                x={cx + 1.5}
                y={padT + plotH - retH}
                width={barW}
                height={retH}
                fill={isHovered ? '#80B8D6' : '#A8D0E6'}
              />
              {showLabel && (
                <text
                  x={cx}
                  y={height - 14}
                  textAnchor="middle"
                  fontSize="11"
                  className="fill-slate-500 dark:fill-zinc-400 font-mono-num"
                >
                  {d.key}
                </text>
              )}
              <rect
                x={padL + i * slotW}
                y={padT}
                width={slotW}
                height={plotH + 24}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
                className="cursor-pointer"
              />
            </g>
          );
        })}
      </svg>

      {active && hoverIdx !== null && (
        <div
          dir="rtl"
          className="pointer-events-none absolute top-3 z-10 bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/20 shadow-lg px-3 py-2 text-xs space-y-1 min-w-[230px]"
          style={{
            left: `${Math.min(
              70,
              Math.max(8, ((padL + hoverIdx * slotW + slotW / 2) / width) * 100 - 11)
            )}%`,
          }}
        >
          <div className="font-mono-num font-bold text-slate-900 dark:text-white border-b border-black/10 dark:border-white/10 pb-1">
            {active.key}
          </div>
          <div className="flex items-center justify-between gap-3 text-[#2E86AB] dark:text-sky-400 font-semibold">
            <span>إجمالي مبلغ فواتير المبيعات:</span>
            <span className="font-mono-num">{formatMoney(active.saleTotal, currency)}</span>
          </div>
          <div className="flex items-center justify-between gap-3 text-[#6CA6C1] dark:text-sky-200 font-semibold">
            <span>إجمالي مبلغ مرتجع المبيعات:</span>
            <span className="font-mono-num">
              {formatMoney(active.saleReturnTotal, currency)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export function SystemStatsView({ db, onOpenTab }: SystemStatsViewProps) {
  const [chartRange, setChartRange] = useState<ChartRange>('12m');

  const stats = useMemo(() => {
    const warehousesCount = db.warehouses.length;
    const itemsCount = db.items.length;
    const suppliersCount = db.accounts.filter((a) => a.type === 'supplier').length;
    const customersCount = db.accounts.filter((a) => a.type === 'customer').length;

    let purchaseCount = 0;
    let purchaseReturnCount = 0;
    let saleCount = 0;
    let saleReturnCount = 0;

    let purchaseTotal = 0;
    let purchaseReturnTotal = 0;
    let saleTotal = 0;
    let saleReturnTotal = 0;

    for (const inv of db.invoices) {
      if (inv.docType === 'purchase') {
        purchaseCount += 1;
        purchaseTotal += inv.netTotal;
      } else if (inv.docType === 'purchase_return') {
        purchaseReturnCount += 1;
        purchaseReturnTotal += inv.netTotal;
      } else if (inv.docType === 'sale') {
        saleCount += 1;
        saleTotal += inv.netTotal;
      } else if (inv.docType === 'sale_return') {
        saleReturnCount += 1;
        saleReturnTotal += inv.netTotal;
      }
    }

    let paymentsTotal = 0;
    let receiptsTotal = 0;
    for (const v of db.vouchers) {
      if (v.type === 'payment') paymentsTotal += v.amount;
      else if (v.type === 'receipt') receiptsTotal += v.amount;
    }

    return {
      warehousesCount,
      itemsCount,
      suppliersCount,
      customersCount,
      purchaseCount,
      purchaseReturnCount,
      saleCount,
      saleReturnCount,
      purchaseTotal: Math.round(purchaseTotal * 100) / 100,
      purchaseReturnTotal: Math.round(purchaseReturnTotal * 100) / 100,
      netPurchases: Math.round((purchaseTotal - purchaseReturnTotal) * 100) / 100,
      paymentsTotal: Math.round(paymentsTotal * 100) / 100,
      saleTotal: Math.round(saleTotal * 100) / 100,
      saleReturnTotal: Math.round(saleReturnTotal * 100) / 100,
      netSales: Math.round((saleTotal - saleReturnTotal) * 100) / 100,
      receiptsTotal: Math.round(receiptsTotal * 100) / 100,
    };
  }, [db.warehouses, db.items, db.accounts, db.invoices, db.vouchers]);

  const monthlyData = useMemo<MonthBucket[]>(() => {
    const map = new Map<string, MonthBucket>();
    for (const inv of db.invoices) {
      if (inv.docType !== 'sale' && inv.docType !== 'sale_return') continue;
      if (!inv.date || inv.date.length < 7) continue;
      const key = inv.date.slice(0, 7);
      let bucket = map.get(key);
      if (!bucket) {
        bucket = {
          key,
          saleCount: 0,
          saleReturnCount: 0,
          saleTotal: 0,
          saleReturnTotal: 0,
        };
        map.set(key, bucket);
      }
      if (inv.docType === 'sale') {
        bucket.saleCount += 1;
        bucket.saleTotal += inv.netTotal;
      } else {
        bucket.saleReturnCount += 1;
        bucket.saleReturnTotal += inv.netTotal;
      }
    }

    let keys: string[] = [];
    if (chartRange === '12m') {
      keys = getLastNMonths(12);
    } else if (chartRange === 'year') {
      const yr = new Date().getFullYear();
      keys = Array.from({ length: 12 }, (_, idx) => `${yr}-${String(idx + 1).padStart(2, '0')}`);
    } else {
      const sorted = Array.from(map.keys()).sort();
      if (sorted.length === 0) {
        keys = getLastNMonths(12);
      } else {
        const [startY, startM] = sorted[0].split('-').map(Number);
        const [endY, endM] = sorted[sorted.length - 1].split('-').map(Number);
        const cursor = new Date(startY, startM - 1, 1);
        const end = new Date(endY, endM - 1, 1);
        while (cursor <= end && keys.length < 36) {
          keys.push(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`);
          cursor.setMonth(cursor.getMonth() + 1);
        }
      }
    }

    return keys.map(
      (k) =>
        map.get(k) || {
          key: k,
          saleCount: 0,
          saleReturnCount: 0,
          saleTotal: 0,
          saleReturnTotal: 0,
        }
    );
  }, [db.invoices, chartRange]);

  const openSuppliers = () =>
    onOpenTab('accounts', 'الموردين', false, { sectionKey: 'suppliers', accountFilter: 'supplier' });
  const openCustomers = () =>
    onOpenTab('accounts', 'العملاء', false, { sectionKey: 'customers', accountFilter: 'customer' });
  const openWarehouses = () =>
    onOpenTab('inventory', 'الفروع / المستودعات', false, {
      sectionKey: 'warehouses',
      openWarehouses: '1',
    });
  const openItems = () =>
    onOpenTab('inventory', 'الأصناف', false, { sectionKey: 'items' });
  const openPurchases = () =>
    onOpenTab('invoices', 'فواتير المشتريات', false, {
      sectionKey: 'purchase',
      docFilter: 'purchase',
    });
  const openPurchaseReturns = () =>
    onOpenTab('invoices', 'مرتجع المشتريات', false, {
      sectionKey: 'purchase_return',
      docFilter: 'purchase_return',
    });
  const openSales = () =>
    onOpenTab('invoices', 'فواتير المبيعات', false, {
      sectionKey: 'sale',
      docFilter: 'sale',
    });
  const openSaleReturns = () =>
    onOpenTab('invoices', 'مرتجع المبيعات', false, {
      sectionKey: 'sale_return',
      docFilter: 'sale_return',
    });
  const openPayments = () =>
    onOpenTab('voucher_payment', 'سندات الصرف', false, {
      sectionKey: 'payment_vouchers',
      voucherFilter: 'payment',
    });
  const openReceipts = () =>
    onOpenTab('voucher_receipt', 'سندات القبض', false, {
      sectionKey: 'receipt_vouchers',
      voucherFilter: 'receipt',
    });

  const topRowTiles = [
    {
      label: 'الفروع / المستودعات',
      count: stats.warehousesCount,
      bg: 'bg-[#00A8E8] hover:bg-[#0097d1]',
      footerBg: 'bg-black/15',
      icon: Building2,
      onClick: openWarehouses,
    },
    {
      label: 'الأصناف',
      count: stats.itemsCount,
      bg: 'bg-[#00A65A] hover:bg-[#00924f]',
      footerBg: 'bg-black/15',
      icon: Grid3x3,
      onClick: openItems,
    },
    {
      label: 'الموردين',
      count: stats.suppliersCount,
      bg: 'bg-[#F39C12] hover:bg-[#dc8b0b]',
      footerBg: 'bg-black/15',
      icon: Users,
      onClick: openSuppliers,
    },
    {
      label: 'العملاء',
      count: stats.customersCount,
      bg: 'bg-[#00D26A] hover:bg-[#00bc5f]',
      footerBg: 'bg-black/15',
      icon: UserCheck,
      onClick: openCustomers,
    },
  ];

  const secondRowTiles = [
    {
      label: 'فواتير المشتريات',
      count: stats.purchaseCount,
      bg: 'bg-[#0277BD] hover:bg-[#0267a3]',
      footerBg: 'bg-black/15',
      icon: ShoppingCart,
      onClick: openPurchases,
    },
    {
      label: 'فواتير مرتجع المشتريات',
      count: stats.purchaseReturnCount,
      bg: 'bg-[#1DB39A] hover:bg-[#189c86]',
      footerBg: 'bg-black/15',
      icon: ArrowUpCircle,
      onClick: openPurchaseReturns,
    },
    {
      label: 'فواتير المبيعات',
      count: stats.saleCount,
      bg: 'bg-[#556B8D] hover:bg-[#495c7a]',
      footerBg: 'bg-black/15',
      icon: ShoppingBag,
      onClick: openSales,
    },
    {
      label: 'فواتير مرتجع المبيعات',
      count: stats.saleReturnCount,
      bg: 'bg-[#E91E8C] hover:bg-[#cf177b]',
      footerBg: 'bg-black/15',
      icon: RotateCcw,
      onClick: openSaleReturns,
    },
  ];

  const moneyCardsRow1 = [
    {
      label: 'إجمالي المشتريات',
      value: stats.purchaseTotal,
      iconBg: 'bg-[#00A8E8]',
      icon: ArrowDownCircle,
      onClick: openPurchases,
    },
    {
      label: 'إجمالي مرتجع المشتريات',
      value: stats.purchaseReturnTotal,
      iconBg: 'bg-[#00A65A]',
      icon: ArrowUpCircle,
      onClick: openPurchaseReturns,
    },
    {
      label: 'صافي المشتريات',
      value: stats.netPurchases,
      iconBg: 'bg-[#1DB39A]',
      icon: ShoppingCart,
      onClick: openPurchases,
    },
    {
      label: 'سندات الصرف',
      value: stats.paymentsTotal,
      iconBg: 'bg-[#F39C12]',
      icon: DollarSign,
      onClick: openPayments,
    },
  ];

  const moneyCardsRow2 = [
    {
      label: 'إجمالي المبيعات',
      value: stats.saleTotal,
      iconBg: 'bg-[#00A65A]',
      icon: ArrowUpCircle,
      onClick: openSales,
    },
    {
      label: 'إجمالي مرتجع المبيعات',
      value: stats.saleReturnTotal,
      iconBg: 'bg-[#00A8E8]',
      icon: ArrowDownCircle,
      onClick: openSaleReturns,
    },
    {
      label: 'صافي المبيعات',
      value: stats.netSales,
      iconBg: 'bg-[#E91E8C]',
      icon: ShoppingBag,
      onClick: openSales,
    },
    {
      label: 'سندات القبض',
      value: stats.receiptsTotal,
      iconBg: 'bg-[#00D26A]',
      icon: Banknote,
      onClick: openReceipts,
    },
  ];

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header */}
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-[#00A8E8] text-white flex items-center justify-center shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              إحصائيات النظام
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              إحصائية عامة شاملة للفروع والأصناف والعملاء والموردين والمبيعات والمشتريات والسندات
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-800 p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setChartRange('12m')}
            className={`px-3 py-1.5 cursor-pointer transition-colors ${
              chartRange === '12m'
                ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-zinc-400'
            }`}
          >
            آخر 12 شهر
          </button>
          <button
            type="button"
            onClick={() => setChartRange('year')}
            className={`px-3 py-1.5 cursor-pointer transition-colors ${
              chartRange === 'year'
                ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-zinc-400'
            }`}
          >
            السنة الحالية
          </button>
          <button
            type="button"
            onClick={() => setChartRange('all')}
            className={`px-3 py-1.5 cursor-pointer transition-colors ${
              chartRange === 'all'
                ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-zinc-400'
            }`}
          >
            كل الشهور
          </button>
        </div>
      </div>

      {/* General Statistics Section */}
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 space-y-4">
        <div className="text-sm font-bold text-slate-800 dark:text-zinc-100 border-b border-black/10 dark:border-white/10 pb-2">
          إحصائية عامة
        </div>

        {/* Row 1: Entities Count */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {topRowTiles.map((tile) => {
            const Icon = tile.icon;
            return (
              <button
                key={tile.label}
                type="button"
                onClick={tile.onClick}
                className={`${tile.bg} text-white overflow-hidden relative flex flex-col justify-between transition-transform active:scale-[0.99] cursor-pointer text-right`}
              >
                <div className="p-4 flex items-center justify-between gap-2 relative z-10">
                  <Icon className="w-16 h-16 opacity-25 shrink-0" />
                  <div className="text-left min-w-0">
                    <div className="text-3xl font-bold font-mono-num leading-none">
                      {tile.count.toLocaleString('en-US')}
                    </div>
                    <div className="text-xs font-semibold opacity-95 mt-2">
                      {tile.label}
                    </div>
                  </div>
                </div>
                <div
                  className={`${tile.footerBg} px-4 py-1.5 text-[11px] font-bold flex items-center justify-center gap-1.5`}
                >
                  <span>الذهاب</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </div>
              </button>
            );
          })}
        </div>

        {/* Row 2: Invoices Count */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {secondRowTiles.map((tile) => {
            const Icon = tile.icon;
            return (
              <button
                key={tile.label}
                type="button"
                onClick={tile.onClick}
                className={`${tile.bg} text-white overflow-hidden relative flex flex-col justify-between transition-transform active:scale-[0.99] cursor-pointer text-right`}
              >
                <div className="p-4 flex items-center justify-between gap-2 relative z-10">
                  <Icon className="w-16 h-16 opacity-25 shrink-0" />
                  <div className="text-left min-w-0">
                    <div className="text-3xl font-bold font-mono-num leading-none">
                      {tile.count.toLocaleString('en-US')}
                    </div>
                    <div className="text-xs font-semibold opacity-95 mt-2">
                      {tile.label}
                    </div>
                  </div>
                </div>
                <div
                  className={`${tile.footerBg} px-4 py-1.5 text-[11px] font-bold flex items-center justify-center gap-1.5`}
                >
                  <span>الذهاب</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </div>
              </button>
            );
          })}
        </div>

        {/* Row 3: Purchases & Payments Monetary Totals */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {moneyCardsRow1.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.label}
                type="button"
                onClick={card.onClick}
                className="w-full text-right border border-black/10 dark:border-white/10 hover:border-[#00A8E8]/60 bg-slate-50 dark:bg-zinc-800/60 hover:bg-slate-100 dark:hover:bg-zinc-800 p-3 flex items-center gap-3.5 transition-colors cursor-pointer"
              >
                <div
                  className={`${card.iconBg} w-14 h-14 text-white flex items-center justify-center shrink-0`}
                >
                  <Icon className="w-7 h-7 stroke-[2]" />
                </div>
                <div className="min-w-0 flex-1 text-left">
                  <div className="text-xs font-semibold text-slate-600 dark:text-zinc-300 truncate">
                    {card.label}
                  </div>
                  <div className="text-base sm:text-lg font-bold font-mono-num text-slate-900 dark:text-white mt-1 truncate">
                    {formatMoney(card.value, db.settings.currency)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Row 4: Sales & Receipts Monetary Totals */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {moneyCardsRow2.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.label}
                type="button"
                onClick={card.onClick}
                className="w-full text-right border border-black/10 dark:border-white/10 hover:border-[#17B34B]/60 bg-slate-50 dark:bg-zinc-800/60 hover:bg-slate-100 dark:hover:bg-zinc-800 p-3 flex items-center gap-3.5 transition-colors cursor-pointer"
              >
                <div
                  className={`${card.iconBg} w-14 h-14 text-white flex items-center justify-center shrink-0`}
                >
                  <Icon className="w-7 h-7 stroke-[2]" />
                </div>
                <div className="min-w-0 flex-1 text-left">
                  <div className="text-xs font-semibold text-slate-600 dark:text-zinc-300 truncate">
                    {card.label}
                  </div>
                  <div className="text-base sm:text-lg font-bold font-mono-num text-slate-900 dark:text-white mt-1 truncate">
                    {formatMoney(card.value, db.settings.currency)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Charts Card */}
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 border-t-2 border-t-[#F39C12] p-4 sm:p-5 space-y-8">
        {/* Line Chart: Monthly Sales vs Sale Returns Count */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              إحصائية (عدد فواتير المبيعات - عدد فواتير مرتجع المبيعات) في كل شهر
            </h3>
            <div className="flex items-center gap-4 text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-zinc-300">
                <span className="w-3 h-3 bg-[#2E86AB] inline-block" />
                عدد فواتير المبيعات
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-zinc-300">
                <span className="w-3 h-3 bg-[#9CC5DB] inline-block" />
                عدد فواتير مرتجع المبيعات
              </span>
            </div>
          </div>
          <MonthlyCountLineChart data={monthlyData} />
        </div>

        {/* Grouped Bar Chart: Monthly Sales vs Sale Returns Amount */}
        <div className="space-y-3 pt-4 border-t border-black/10 dark:border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              إحصائية (إجمالي مبلغ فواتير المبيعات - إجمالي مبلغ فواتير مرتجع المبيعات) في كل شهر
            </h3>
            <div className="flex items-center gap-4 text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-zinc-300">
                <span className="w-3 h-3 bg-[#3A8FB7] inline-block" />
                إجمالي مبلغ فواتير المبيعات
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-zinc-300">
                <span className="w-3 h-3 bg-[#A8D0E6] inline-block" />
                إجمالي مبلغ فواتير مرتجع المبيعات
              </span>
            </div>
          </div>
          <MonthlyAmountBarChart data={monthlyData} currency={db.settings.currency} />
        </div>
      </div>
    </div>
  );
}
