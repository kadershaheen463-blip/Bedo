import { useMemo, useRef, useState } from 'react';
import {
  Barcode,
  Download,
  Edit3,
  Package,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react';
import { POLO_PLUMBING_ITEMS } from '../data/poloCatalog';
import {
  exportWorkbookXlsx,
  parseInventoryRows,
  readSpreadsheetRows,
} from '../lib/spreadsheetImport';
import {
  buildCanonicalItemId,
  countDuplicateItems,
  deduplicateItemsInDb,
  exportToCsv,
  findDuplicateItem,
  formatMoney,
  getSearchMatchRank,
  getTotalItemStock,
  normalizeSearchText,
  parseDecimalInput,
  roundQty,
  todayISO,
  uid,
} from '../store/erpStore';
import { ErpDatabase, InventoryItem, WorkspaceTabType } from '../types/erp';

interface InventoryViewProps {
  db: ErpDatabase;
  initialOpenWarehouses?: boolean;
  isRestricted?: boolean;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
  onOpenTab: (type: WorkspaceTabType, title: string) => void;
}

function getNextItemSku(items: InventoryItem[]): string {
  const existing = new Set(items.map((it) => it.sku.trim().toLowerCase()));
  let maxNum = 1000;
  for (const it of items) {
    const raw = it.sku.trim();
    if (/^\d{1,9}$/.test(raw)) {
      const n = Number(raw);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  let candidate = maxNum + 1;
  while (existing.has(String(candidate).toLowerCase())) {
    candidate += 1;
  }
  return String(candidate);
}

function incrementItemSku(currentSku: string, items: InventoryItem[]): string {
  const trimmed = currentSku.trim();
  const existing = new Set(items.map((it) => it.sku.trim().toLowerCase()));
  const match = trimmed.match(/^(.*?)(\d+)$/);
  if (match && match[2].length <= 9) {
    const prefix = match[1];
    const digits = match[2];
    const padLen = digits.length;
    let n = Number(digits) + 1;
    let candidate = `${prefix}${String(n).padStart(padLen, '0')}`;
    while (existing.has(candidate.toLowerCase())) {
      n += 1;
      candidate = `${prefix}${String(n).padStart(padLen, '0')}`;
    }
    return candidate;
  }
  return getNextItemSku(items);
}

function BarcodeBars({ code }: { code: string }) {
  const safe = code || '1000';
  const bars: number[] = [];
  for (let i = 0; i < safe.length; i++) {
    const ch = safe.charCodeAt(i);
    bars.push((ch % 3) + 1, ((ch >> 2) % 2) + 1, ((ch >> 4) % 3) + 1, 1);
  }
  let x = 4;
  const rects = bars.map((w, idx) => {
    const fill = idx % 2 === 0;
    const width = w * 1.6;
    const el = fill ? (
      <rect key={idx} x={x} y={4} width={width} height={44} fill="#000000" />
    ) : null;
    x += width;
    return el;
  });
  return (
    <svg viewBox={`0 0 ${Math.max(x + 4, 80)} 52`} className="h-12 w-full bg-white">
      {rects}
    </svg>
  );
}

export function InventoryView({
  db,
  initialOpenWarehouses = false,
  isRestricted = false,
  onUpdateDb,
  onOpenTab,
}: InventoryViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const [onlyLowStock, setOnlyLowStock] = useState(false);

  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [itemFormError, setItemFormError] = useState('');
  const [isWarehouseOpen, setIsWarehouseOpen] = useState(initialOpenWarehouses);
  const [barcodeItem, setBarcodeItem] = useState<InventoryItem | null>(null);
  const [barcodeCount, setBarcodeCount] = useState(6);
  const [newWarehouseName, setNewWarehouseName] = useState('');
  const [newWarehouseLocation, setNewWarehouseLocation] = useState('');
  const [importFeedback, setImportFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmBulkCost16, setConfirmBulkCost16] = useState(false);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<InventoryItem | null>(null);
  const [savedNextNotice, setSavedNextNotice] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const keepOpenAfterSaveRef = useRef(false);

  // Form states
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('عام');
  const [unit, setUnit] = useState('قطعة');
  const [costPrice, setCostPrice] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [semiWholesalePrice, setSemiWholesalePrice] = useState('');
  const [wholesalePrice, setWholesalePrice] = useState('');
  const [discountPercent, setDiscountPercent] = useState('0');
  const [minStock, setMinStock] = useState('5');
  const [stocks, setStocks] = useState<Record<string, number>>({});
  const [stockDrafts, setStockDrafts] = useState<Record<string, string>>({});

  const categories = useMemo(() => {
    const set = new Set(db.items.map((i) => i.category).filter(Boolean));
    return Array.from(set);
  }, [db.items]);

  const filteredItems = useMemo(() => {
    const q = normalizeSearchText(search);
    const base = db.items.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      const qty =
        warehouseFilter === 'all'
          ? getTotalItemStock(item)
          : item.stocks[warehouseFilter] ?? 0;
      if (onlyLowStock && qty > item.minStock) return false;
      return true;
    });
    if (!q) return base;
    return base
      .map((item) => ({
        item,
        rank: getSearchMatchRank(q, item.name, [item.sku, item.category]),
      }))
      .filter((entry) => entry.rank !== -1)
      .sort((a, b) => a.rank - b.rank)
      .map((entry) => entry.item);
  }, [db.items, search, categoryFilter, warehouseFilter, onlyLowStock]);

  const totalInventoryCostValue = useMemo(() => {
    return db.items.reduce((sum, item) => {
      const qty =
        warehouseFilter === 'all'
          ? getTotalItemStock(item)
          : item.stocks[warehouseFilter] ?? 0;
      return sum + qty * item.costPrice;
    }, 0);
  }, [db.items, warehouseFilter]);

  const duplicateItemCount = useMemo(() => countDuplicateItems(db.items), [db.items]);

  function handleMergeDuplicateItems() {
    let merged = 0;
    onUpdateDb((prev) => {
      const res = deduplicateItemsInDb(prev);
      merged = res.mergedCount;
      return res.db;
    });
    if (merged > 0) {
      setImportFeedback({
        ok: true,
        text: `تم دمج ${merged} صنف مكرر بنجاح في سجل واحد مع الحفاظ على الفواتير والأرصدة.`,
      });
      setTimeout(() => setImportFeedback(null), 6000);
    }
  }

  function openNewItem() {
    setEditingItem(null);
    const nextSku = getNextItemSku(db.items);
    setSku(nextSku);
    setName('');
    setCategory(categories[0] || 'عام');
    setUnit('قطعة');
    setCostPrice('');
    setSalePrice('');
    setSemiWholesalePrice('');
    setWholesalePrice('');
    setDiscountPercent('0');
    setMinStock('5');
    const initialStocks: Record<string, number> = {};
    db.warehouses.forEach((w) => {
      initialStocks[w.id] = 0;
    });
    setStocks(initialStocks);
    setStockDrafts({});
    setItemFormError('');
    setSavedNextNotice('');
    setIsFormOpen(true);
    setTimeout(() => nameInputRef.current?.focus(), 0);
  }

  function openEditItem(item: InventoryItem) {
    setEditingItem(item);
    setSku(item.sku);
    setName(item.name);
    setCategory(item.category);
    setUnit(item.unit);
    setCostPrice(String(item.costPrice));
    setSalePrice(String(item.salePrice));
    setSemiWholesalePrice(item.semiWholesalePrice && item.semiWholesalePrice > 0 ? String(item.semiWholesalePrice) : '');
    setWholesalePrice(item.wholesalePrice && item.wholesalePrice > 0 ? String(item.wholesalePrice) : '');
    setDiscountPercent(String(item.discountPercent ?? 0));
    setMinStock(String(item.minStock));
    setStocks({ ...item.stocks });
    setStockDrafts({});
    setItemFormError('');
    setSavedNextNotice('');
    setIsFormOpen(true);
  }

  function handleSaveItem(e: React.FormEvent) {
    e.preventDefault();
    const keepOpen = keepOpenAfterSaveRef.current && !editingItem;
    keepOpenAfterSaveRef.current = false;

    const cleanName = name.trim();
    if (!cleanName) return;
    const cleanSku = sku.trim() || getNextItemSku(db.items);

    const existingDup = findDuplicateItem(db.items, cleanName, cleanSku, editingItem?.id);
    if (existingDup) {
      setItemFormError(
        `هذا الصنف مسجل بالفعل باسم "${existingDup.name}" (كود: ${existingDup.sku}). عدّل الصنف الموجود بدلاً من تكراره.`
      );
      setSavedNextNotice('');
      return;
    }
    setItemFormError('');

    const cost = Math.max(0, Number(costPrice) || 0);
    const sale = Math.max(0, Number(salePrice) || 0);
    const semiWholesale = Math.max(0, Number(semiWholesalePrice) || 0);
    const wholesale = Math.max(0, Number(wholesalePrice) || 0);
    const discPct = Math.max(0, Math.min(100, Number(discountPercent) || 0));
    const min = Math.max(0, roundQty(Number(minStock) || 0));
    const roundedStocks: Record<string, number> = {};
    Object.entries(stocks).forEach(([k, v]) => {
      roundedStocks[k] = roundQty(Number(v) || 0);
    });

    let createdItemRef: InventoryItem | null = null;
    onUpdateDb((prev) => {
      if (editingItem) {
        return {
          ...prev,
          items: prev.items.map((it) =>
            it.id === editingItem.id
              ? {
                  ...it,
                  sku: sku.trim() || it.sku,
                  name: cleanName,
                  category: category.trim() || 'عام',
                  unit: unit.trim() || 'قطعة',
                  costPrice: cost,
                  salePrice: sale,
                  semiWholesalePrice: semiWholesale > 0 ? semiWholesale : undefined,
                  wholesalePrice: wholesale > 0 ? wholesale : undefined,
                  discountPercent: discPct,
                  minStock: min,
                  stocks: roundedStocks,
                }
              : it
          ),
        };
      }
      const canonicalId = buildCanonicalItemId(cleanName);
      if (prev.items.some((it) => it.id === canonicalId)) {
        return prev;
      }
      const newItem: InventoryItem = {
        id: canonicalId,
        sku: cleanSku,
        name: cleanName,
        category: category.trim() || 'عام',
        unit: unit.trim() || 'قطعة',
        costPrice: cost,
        salePrice: sale,
        semiWholesalePrice: semiWholesale > 0 ? semiWholesale : undefined,
        wholesalePrice: wholesale > 0 ? wholesale : undefined,
        discountPercent: discPct,
        minStock: min,
        stocks: roundedStocks,
        createdAt: todayISO(),
      };
      createdItemRef = newItem;
      return {
        ...prev,
        items: [newItem, ...prev.items],
      };
    });

    if (keepOpen) {
      const nextItemsSnapshot = createdItemRef ? [createdItemRef, ...db.items] : db.items;
      const nextSku = incrementItemSku(cleanSku, nextItemsSnapshot);
      setSku(nextSku);
      setName('');
      setCostPrice('');
      setSalePrice('');
      setSemiWholesalePrice('');
      setWholesalePrice('');
      setDiscountPercent('0');
      const resetStocks: Record<string, number> = {};
      db.warehouses.forEach((w) => {
        resetStocks[w.id] = 0;
      });
      setStocks(resetStocks);
      setStockDrafts({});
      setSavedNextNotice(`تم حفظ "${cleanName}" (كود ${cleanSku}) — جاهز للصنف التالي كود ${nextSku}`);
      setTimeout(() => nameInputRef.current?.focus(), 0);
      return;
    }

    setSavedNextNotice('');
    setIsFormOpen(false);
  }

  function handleDeleteItem(id: string) {
    onUpdateDb((prev) => ({
      ...prev,
      items: prev.items.filter((it) => it.id !== id),
    }));
  }

  function handleAddWarehouse(e: React.FormEvent) {
    e.preventDefault();
    if (!newWarehouseName.trim()) return;
    onUpdateDb((prev) => ({
      ...prev,
      warehouses: [
        ...prev.warehouses,
        {
          id: uid('wh'),
          name: newWarehouseName.trim(),
          location: newWarehouseLocation.trim() || 'فرع جديد',
        },
      ],
    }));
    setNewWarehouseName('');
    setNewWarehouseLocation('');
  }

  function handleExportCsv() {
    exportToCsv(
      `shaheen-items-${todayISO()}.csv`,
      ['الكود', 'اسم الصنف', 'التصنيف', 'الوحدة', 'سعر التكلفة', 'سعر البيع', 'نسبة الخصم %', 'الكمية الإجمالية', 'حد الطلب'],
      filteredItems.map((it) => [
        it.sku,
        it.name,
        it.category,
        it.unit,
        it.costPrice,
        it.salePrice,
        it.discountPercent ?? 0,
        getTotalItemStock(it),
        it.minStock,
      ])
    );
  }

  function handleDownloadTemplate() {
    exportWorkbookXlsx(
      `نموذج-استيراد-أصناف-شاهين.xlsx`,
      'الأصناف',
      ['الكود', 'اسم الصنف', 'التصنيف', 'الوحدة', 'سعر التكلفة', 'سعر البيع', 'نسبة الخصم %', 'الكمية', 'حد الطلب'],
      [
        ['1050', 'ماسورة بولي بروبلين PPR 40 مم (3 متر)', 'مواسير PPR', 'ماسورة', 380, 470, 0, 25, 10],
        ['1051', 'كوع لحام PPR 32 مم', 'لوازم وقطع PPR', 'قطعة', 18, 28, 5, 100, 30],
      ]
    );
  }

  async function handleImportCsv(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rows = await readSpreadsheetRows(file);
      const parsedRows = parseInventoryRows(rows);
      if (parsedRows.length === 0) {
        setImportFeedback({
          ok: false,
          text: 'لم يتم العثور على أصناف صالحة في الملف. تأكد أن الصف الأول يحتوي على الأعمدة (الكود، اسم الصنف، سعر التكلفة، سعر البيع، الكمية) أو حمل النموذج الجاهز.',
        });
        e.target.value = '';
        return;
      }

      const targetWh =
        warehouseFilter !== 'all' ? warehouseFilter : db.warehouses[0]?.id || 'wh_main';
      let addedCount = 0;
      let updatedCount = 0;

      onUpdateDb((prev) => {
        const nextItems = [...prev.items];
        const fallbackWh =
          warehouseFilter !== 'all' ? warehouseFilter : prev.warehouses[0]?.id || targetWh;

        for (const row of parsedRows) {
          const cleanSku = row.sku.trim();
          const cleanName = row.name.trim();
          if (!cleanSku && !cleanName) continue;

          const normImportName = normalizeSearchText(cleanName);
          const matchIdx = nextItems.findIndex(
            (it) =>
              (cleanSku && it.sku.trim().toLowerCase() === cleanSku.toLowerCase()) ||
              (normImportName && normalizeSearchText(it.name) === normImportName)
          );

          if (matchIdx >= 0) {
            const existing = nextItems[matchIdx];
            const nextStocks = { ...existing.stocks };
            if (row.qty !== undefined) {
              nextStocks[fallbackWh] = row.qty;
            }
            nextItems[matchIdx] = {
              ...existing,
              sku: cleanSku || existing.sku,
              name: cleanName || existing.name,
              category: row.category !== 'عام' ? row.category : existing.category,
              unit: row.unit !== 'قطعة' ? row.unit : existing.unit,
              salePrice: row.salePrice !== undefined && row.salePrice > 0 ? row.salePrice : existing.salePrice,
              costPrice: row.costPrice !== undefined && row.costPrice > 0 ? row.costPrice : existing.costPrice,
              discountPercent:
                row.discountPercent !== undefined
                  ? row.discountPercent
                  : existing.discountPercent ?? 0,
              minStock: row.minStock !== undefined ? row.minStock : existing.minStock,
              stocks: nextStocks,
            };
            updatedCount++;
          } else {
            const generatedSku = cleanSku || String(1001 + nextItems.length);
            const finalName = cleanName || generatedSku;
            const saleVal = row.salePrice ?? 0;
            const costVal = row.costPrice ?? (saleVal > 0 ? Math.round(saleVal * 0.84 * 100) / 100 : 0);
            nextItems.unshift({
              id: buildCanonicalItemId(finalName),
              sku: generatedSku,
              name: finalName,
              category: row.category || 'عام',
              unit: row.unit || 'قطعة',
              costPrice: costVal,
              salePrice: saleVal,
              discountPercent: row.discountPercent ?? 0,
              minStock: row.minStock ?? 5,
              stocks: { [fallbackWh]: row.qty ?? 0 },
              createdAt: todayISO(),
            });
            addedCount++;
          }
        }
        return { ...prev, items: nextItems };
      });

      // Clear active filters so newly imported items immediately show in the table
      setSearch('');
      setCategoryFilter('all');
      setOnlyLowStock(false);

      setImportFeedback({
        ok: true,
        text: `تم استيراد الملف بنجاح: إضافة ${addedCount} صنف جديد وتحديث ${updatedCount} صنف.`,
      });
    } catch {
      setImportFeedback({
        ok: false,
        text: 'تعذر قراءة الملف. تأكد أنه بصيغة Excel (.xlsx / .xls) أو CSV غير تالف.',
      });
    } finally {
      e.target.value = '';
      setTimeout(() => setImportFeedback(null), 7000);
    }
  }

  const hasPoloCatalog = useMemo(
    () => db.items.some((it) => it.id.startsWith('itm_polo_')),
    [db.items]
  );

  const hasOldPoloCost20 = useMemo(
    () =>
      db.items.some((it) => {
        if (!it.id.startsWith('itm_polo_') || it.salePrice <= 0) return false;
        const oldCost20 = Math.round(it.salePrice * 0.8 * 100) / 100;
        const newCost16 = Math.round(it.salePrice * 0.84 * 100) / 100;
        return Math.abs(it.costPrice - oldCost20) < 0.02 && it.costPrice !== newCost16;
      }),
    [db.items]
  );

  function handleApplyCost16ToPolo() {
    let updated = 0;
    onUpdateDb((prev) => ({
      ...prev,
      items: prev.items.map((it) => {
        if (it.id.startsWith('itm_polo_') && it.salePrice > 0) {
          const newCost16 = Math.round(it.salePrice * 0.84 * 100) / 100;
          if (it.costPrice !== newCost16) {
            updated++;
            return { ...it, costPrice: newCost16 };
          }
        }
        return it;
      }),
    }));
    setImportFeedback({
      ok: true,
      text: `تم تحديث سعر التكلفة بخصم 16% لعدد ${updated} صنف ومزامنتها.`,
    });
    setTimeout(() => setImportFeedback(null), 7000);
  }

  function handleApplyCost16ToFiltered() {
    const targetIds = new Set(filteredItems.map((it) => it.id));
    let updated = 0;
    onUpdateDb((prev) => ({
      ...prev,
      items: prev.items.map((it) => {
        if (!targetIds.has(it.id) || it.salePrice <= 0) return it;
        const newCost16 = Math.round(it.salePrice * 0.84 * 100) / 100;
        if (it.costPrice !== newCost16) {
          updated++;
          return { ...it, costPrice: newCost16 };
        }
        return it;
      }),
    }));
    setConfirmBulkCost16(false);
    setImportFeedback({
      ok: true,
      text: `تم ضبط خلايا سعر التكلفة بخصم 16% من سعر البيع لعدد ${updated} صنف.`,
    });
    setTimeout(() => setImportFeedback(null), 7000);
  }

  function handleLoadPoloCatalog() {
    let added = 0;
    onUpdateDb((prev) => {
      const existingIds = new Set(prev.items.map((it) => it.id));
      const existingNames = new Set(prev.items.map((it) => it.name.trim().toLowerCase()));
      const whMainId = prev.warehouses[0]?.id || 'wh_main';
      const whBranchId = prev.warehouses[1]?.id;

      const toAdd: InventoryItem[] = [];
      for (const polo of POLO_PLUMBING_ITEMS) {
        if (existingIds.has(polo.id) || existingNames.has(polo.name.trim().toLowerCase())) {
          continue;
        }
        const stocks: Record<string, number> = { [whMainId]: 20 };
        if (whBranchId) stocks[whBranchId] = 5;
        toAdd.push({ ...polo, stocks });
      }
      added = toAdd.length;
      if (added === 0) return prev;
      return {
        ...prev,
        items: [...prev.items, ...toAdd],
      };
    });
    setSearch('');
    setCategoryFilter('all');
    setOnlyLowStock(false);
    setImportFeedback({
      ok: true,
      text: `تمت إضافة ${added} صنف من كتالوج بولو إيجيبت وبروج وأوستن إلى البضاعة ومزامنتها.`,
    });
    setTimeout(() => setImportFeedback(null), 7000);
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 no-print">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">إدارة البضاعة والأصناف</h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-zinc-400 mt-1">
            <span className="font-mono-num">{db.items.length} صنف مسجل</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">{db.warehouses.length} مخازن</span>
            {!isRestricted && (
              <>
                <span aria-hidden="true">·</span>
                <span>قيمة المخزون بالتكلفة:</span>
                <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                  {formatMoney(totalInventoryCostValue, db.settings.currency)}
                </span>
              </>
            )}
          </div>
        </div>

        {!isRestricted && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.tsv,.txt"
              onChange={handleImportCsv}
              className="hidden"
            />
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="px-3 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/5 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              نموذج Excel
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-2 text-xs font-semibold bg-[#00A8E8] hover:bg-[#0097d1] text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              استيراد بضاعة (Excel / CSV)
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/5 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              تصدير Excel/CSV
            </button>
            <button
              type="button"
              onClick={() => onOpenTab('warehouse_stocktake', 'جرد مخزن')}
              className="px-3 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              جرد مخزن
            </button>
            <button
              type="button"
              onClick={() => setConfirmBulkCost16((v) => !v)}
              className="px-3 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              سعر التكلفة -16%
            </button>
            <button
              type="button"
              onClick={() => setIsWarehouseOpen(true)}
              className="px-3 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/5 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <WarehouseIcon className="w-3.5 h-3.5" />
              المخازن
            </button>
            <button
              type="button"
              onClick={openNewItem}
              className="px-4 py-2 text-xs font-semibold bg-[#17B34B] hover:bg-[#149e42] text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              إضافة صنف جديد
            </button>
          </div>
        )}
      </div>

      {!isRestricted && duplicateItemCount > 0 && (
        <div className="px-4 py-2.5 text-xs font-semibold border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3 no-print">
          <span>
            تم اكتشاف <strong>{duplicateItemCount}</strong> صنف مكرر بنفس الاسم (من أجهزة مختلفة أو استيراد سابق).
          </span>
          <button
            type="button"
            onClick={handleMergeDuplicateItems}
            className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
          >
            دمج الأصناف المكررة الآن
          </button>
        </div>
      )}

      {!isRestricted && confirmBulkCost16 && (
        <div className="px-4 py-3 text-xs font-semibold border border-amber-500/40 bg-amber-500/10 text-slate-900 dark:text-white flex flex-wrap items-center justify-between gap-3 no-print">
          <span>
            سيتم ضبط خلايا سعر التكلفة للأصناف المعروضة حالياً ({filteredItems.length} صنف) لتصبح بخصم 16% من سعر البيع.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleApplyCost16ToFiltered}
              className="px-3.5 py-1.5 bg-[#17B34B] hover:bg-[#149e42] text-white text-xs font-bold cursor-pointer"
            >
              تأكيد التطبيق (-16%)
            </button>
            <button
              type="button"
              onClick={() => setConfirmBulkCost16(false)}
              className="px-3 py-1.5 border border-black/15 dark:border-white/15 text-xs font-semibold cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {!isRestricted && !hasPoloCatalog && (
        <div className="px-4 py-3 text-xs font-semibold border border-[#00A8E8]/40 bg-[#00A8E8]/10 text-slate-900 dark:text-white flex flex-wrap items-center justify-between gap-3 no-print">
          <span>
            تتوفر قائمة أسعار بولو إيجيبت وبروج وأوستن (499 صنف سباكة: PP-R و PP-R UV و UPVC و PP-H وإكسسوارات) جاهزة للإضافة للبضاعة.
          </span>
          <button
            type="button"
            onClick={handleLoadPoloCatalog}
            className="px-3.5 py-1.5 bg-[#17B34B] hover:bg-[#149e42] text-white text-xs font-bold whitespace-nowrap cursor-pointer"
          >
            إضافة الـ 499 صنف إلى البضاعة الآن
          </button>
        </div>
      )}

      {!isRestricted && hasOldPoloCost20 && (
        <div className="px-4 py-3 text-xs font-semibold border border-emerald-500/40 bg-emerald-500/10 text-slate-900 dark:text-white flex flex-wrap items-center justify-between gap-3 no-print">
          <span>
            يتوفر تحديث لأسعار التكلفة في قائمة بولو وبروج لتصبح بخصم 16% من سعر البيع.
          </span>
          <button
            type="button"
            onClick={handleApplyCost16ToPolo}
            className="px-3.5 py-1.5 bg-[#17B34B] hover:bg-[#149e42] text-white text-xs font-bold whitespace-nowrap cursor-pointer"
          >
            تحديث سعر التكلفة بخصم 16% الآن
          </button>
        </div>
      )}

      {importFeedback && (
        <div
          className={`px-4 py-2.5 text-xs font-semibold border flex items-center justify-between gap-2 no-print ${
            importFeedback.ok
              ? 'bg-emerald-600/15 border-emerald-600/40 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-600/15 border-rose-600/40 text-rose-800 dark:text-rose-300'
          }`}
        >
          <span>{importFeedback.text}</span>
          <button
            type="button"
            onClick={() => setImportFeedback(null)}
            className="p-0.5 hover:opacity-75 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filters Row */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-3.5 no-print">
        <div className="md:col-span-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث باسم الصنف أو الكود / الباركود..."
            className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#17B34B]"
          />
        </div>

        <div className="md:col-span-3">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#17B34B]"
          >
            <option value="all">كل التصنيفات</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <select
            value={warehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#17B34B]"
          >
            <option value="all">كل المخازن</option>
            {db.warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2 flex items-center">
          <button
            type="button"
            onClick={() => setOnlyLowStock((prev) => !prev)}
            className={`w-full py-2 px-3 text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
              onlyLowStock
                ? 'bg-rose-600 text-white border-rose-600'
                : 'bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-black/10 dark:border-white/10'
            }`}
          >
            نواقص المخزون فقط
          </button>
        </div>
      </div>

      {/* Items Data Grid */}
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 overflow-x-auto no-print">
        {filteredItems.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <Package className="w-10 h-10 mx-auto text-slate-400 dark:text-zinc-500" />
            <p className="text-sm text-slate-600 dark:text-zinc-400">
              لا توجد أصناف مطابقة لمعايير البحث الحالية.
            </p>
            {!isRestricted && (
              <button
                type="button"
                onClick={openNewItem}
                className="px-4 py-2 text-xs font-semibold bg-[#17B34B] text-white hover:bg-[#149e42] cursor-pointer"
              >
                إضافة أول صنف
              </button>
            )}
          </div>
        ) : (
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/70 text-xs text-slate-600 dark:text-zinc-400">
                <th className="py-3 px-4 font-semibold">الكود</th>
                <th className="py-3 px-4 font-semibold">اسم الصنف</th>
                <th className="py-3 px-4 font-semibold">التصنيف</th>
                <th className="py-3 px-4 font-semibold">الوحدة</th>
                {!isRestricted && (
                  <th className="py-3 px-4 font-semibold text-left">سعر التكلفة</th>
                )}
                <th className="py-3 px-4 font-semibold text-left">سعر البيع</th>
                <th className="py-3 px-4 font-semibold text-center">الخصم %</th>
                <th className="py-3 px-4 font-semibold text-left">الكمية المتاحة</th>
                <th className="py-3 px-4 font-semibold">حالة المخزون</th>
                <th className="py-3 px-4 font-semibold text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5 dark:divide-white/5">
              {filteredItems.map((item) => {
                const qty =
                  warehouseFilter === 'all'
                    ? getTotalItemStock(item)
                    : item.stocks[warehouseFilter] ?? 0;
                const isLow = qty <= item.minStock;
                return (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors"
                  >
                    <td className="py-2.5 px-4 font-mono-num text-xs text-slate-500 dark:text-zinc-400">
                      {item.sku}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">
                      {item.name}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-zinc-300">
                      {item.category}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-zinc-300">{item.unit}</td>
                    {!isRestricted && (
                      <td className="py-2.5 px-4 font-mono-num text-left text-slate-700 dark:text-zinc-300">
                        {formatMoney(item.costPrice, db.settings.currency)}
                      </td>
                    )}
                    <td className="py-2.5 px-4 font-mono-num text-left font-semibold text-slate-900 dark:text-white">
                      <div>{formatMoney(item.salePrice, db.settings.currency)}</div>
                      {((item.semiWholesalePrice ?? 0) > 0 || (item.wholesalePrice ?? 0) > 0) && (
                        <div className="text-[10px] font-normal text-slate-500 dark:text-zinc-400">
                          {(item.semiWholesalePrice ?? 0) > 0 ? `نصف: ${item.semiWholesalePrice}` : ''}
                          {(item.semiWholesalePrice ?? 0) > 0 && (item.wholesalePrice ?? 0) > 0 ? ' · ' : ''}
                          {(item.wholesalePrice ?? 0) > 0 ? `جملة: ${item.wholesalePrice}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num text-center text-xs text-[#00A8E8] font-semibold">
                      {item.discountPercent ?? 0}%
                    </td>
                    <td className="py-2.5 px-4 font-mono-num text-left font-bold text-slate-900 dark:text-white">
                      {qty}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-semibold">
                      {qty <= 0 ? (
                        <span className="text-rose-600 dark:text-rose-400">نفد الرصيد</span>
                      ) : isLow ? (
                        <span className="text-amber-600 dark:text-amber-400">
                          منخفض (الحد {item.minStock})
                        </span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400">متوفر</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-center">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setBarcodeItem(item)}
                          title="طباعة باركود"
                          className="p-1.5 text-slate-600 dark:text-zinc-300 hover:text-[#17B34B] cursor-pointer"
                        >
                          <Barcode className="w-4 h-4" />
                        </button>
                        {!isRestricted && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditItem(item)}
                              title="تعديل الصنف"
                              className="p-1.5 text-slate-600 dark:text-zinc-300 hover:text-[#00A8E8] cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteItem(item)}
                              title="حذف الصنف"
                              className="p-1.5 text-slate-500 dark:text-zinc-400 hover:text-rose-500 cursor-pointer"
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

      {/* Barcode Print Modal */}
      {barcodeItem && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 print:static print:bg-white print:p-0">
          <div className="w-full max-w-2xl bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-6 space-y-4 print:border-0 print:max-w-none print:bg-white print:text-black">
            <div className="flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-3 no-print">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                طباعة ملصقات الباركود — {barcodeItem.name}
              </h3>
              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-600 dark:text-zinc-300">عدد الملصقات:</label>
                <input
                  type="number"
                  min="1"
                  max="40"
                  value={barcodeCount}
                  onChange={(e) => setBarcodeCount(Math.max(1, Math.min(40, Number(e.target.value) || 1)))}
                  className="w-16 px-2 py-1 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 text-xs font-semibold bg-[#17B34B] text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  طباعة
                </button>
                <button
                  type="button"
                  onClick={() => setBarcodeItem(null)}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-white p-2 text-black">
              {Array.from({ length: barcodeCount }).map((_, idx) => (
                <div
                  key={idx}
                  className="border border-dashed border-black/40 p-2.5 text-center space-y-1 bg-white"
                >
                  <div className="text-[10px] font-bold truncate">{db.settings.companyName}</div>
                  <div className="text-[11px] font-semibold truncate">{barcodeItem.name}</div>
                  <BarcodeBars code={barcodeItem.sku} />
                  <div className="flex items-center justify-between text-[11px] font-mono-num font-bold pt-0.5">
                    <span>{barcodeItem.sku}</span>
                    <span>{formatMoney(barcodeItem.salePrice, db.settings.currency)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit Item Modal */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print">
          <div className="w-full max-w-2xl bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-3">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {editingItem ? 'تعديل بيانات الصنف' : 'إضافة صنف جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {itemFormError && (
              <div className="bg-rose-500/10 border border-rose-500/35 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                {itemFormError}
              </div>
            )}

            {savedNextNotice && !editingItem && (
              <div className="bg-emerald-500/10 border border-emerald-500/35 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                {savedNextNotice}
              </div>
            )}

            <form onSubmit={handleSaveItem} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300">
                      الكود / الباركود
                    </label>
                    {!editingItem && (
                      <button
                        type="button"
                        onClick={() => setSku((prev) => incrementItemSku(prev, db.items))}
                        title="الترحيل للرقم التالي"
                        className="text-[10px] font-bold text-[#00A8E8] hover:underline cursor-pointer"
                      >
                        التالي +1
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                    required
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    اسم الصنف
                  </label>
                  <input
                    ref={nameInputRef}
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="مثال: طابعة باركود حرارية"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    التصنيف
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
                    الوحدة
                  </label>
                  <input
                    type="text"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300">
                      سعر التكلفة
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const s = Math.max(0, Number(salePrice) || 0);
                        setCostPrice(String(Math.round(s * 0.84 * 100) / 100));
                      }}
                      className="text-[10px] font-bold text-[#00A8E8] hover:underline cursor-pointer"
                    >
                      خصم 16%
                    </button>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={costPrice}
                    onChange={(e) => setCostPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    سعر البيع (قطاعي)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={salePrice}
                    onChange={(e) => setSalePrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    سعر نصف الجملة (اختياري)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={semiWholesalePrice}
                    onChange={(e) => setSemiWholesalePrice(e.target.value)}
                    placeholder="نفس القطاعي"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    سعر الجملة (اختياري)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={wholesalePrice}
                    onChange={(e) => setWholesalePrice(e.target.value)}
                    placeholder="نفس القطاعي"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    نسبة الخصم (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    value={discountPercent}
                    onChange={(e) => setDiscountPercent(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    حد الطلب
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={minStock}
                    onChange={(e) => setMinStock(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="border-t border-black/10 dark:border-white/10 pt-3">
                <div className="text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-2">
                  الأرصدة الافتتاحية بالمخازن
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {db.warehouses.map((w) => (
                    <div
                      key={w.id}
                      className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-zinc-800 p-2.5 border border-black/10 dark:border-white/10"
                    >
                      <span className="text-xs font-semibold text-slate-800 dark:text-zinc-200">
                        {w.name}
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        dir="ltr"
                        value={stockDrafts[w.id] ?? String(stocks[w.id] ?? 0)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setStockDrafts((prev) => ({ ...prev, [w.id]: raw }));
                          if (raw.trim() === '') {
                            setStocks((prev) => ({ ...prev, [w.id]: 0 }));
                            return;
                          }
                          const parsed = parseDecimalInput(raw);
                          if (parsed !== null) {
                            setStocks((prev) => ({
                              ...prev,
                              [w.id]: roundQty(parsed),
                            }));
                          }
                        }}
                        onBlur={() => {
                          setStockDrafts((prev) => {
                            const copy = { ...prev };
                            delete copy[w.id];
                            return copy;
                          });
                        }}
                        className="w-24 px-2 py-1 text-sm font-mono-num text-left bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-black/10 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-300 cursor-pointer"
                >
                  إلغاء
                </button>
                {!editingItem && (
                  <button
                    type="submit"
                    onClick={() => {
                      keepOpenAfterSaveRef.current = true;
                    }}
                    className="px-4 py-2 text-xs font-bold bg-[#00A8E8] hover:bg-[#0094ce] text-white cursor-pointer"
                  >
                    حفظ والترحيل للتالي
                  </button>
                )}
                <button
                  type="submit"
                  onClick={() => {
                    keepOpenAfterSaveRef.current = false;
                  }}
                  className="px-5 py-2 text-xs font-semibold bg-[#17B34B] hover:bg-[#149e42] text-white cursor-pointer"
                >
                  حفظ الصنف
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Warehouses Modal */}
      {isWarehouseOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print">
          <div className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-3">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">إدارة المخازن</h3>
              <button
                type="button"
                onClick={() => setIsWarehouseOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 max-h-56 overflow-y-auto">
              {db.warehouses.map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between p-3 bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      {w.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400">{w.location}</div>
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={handleAddWarehouse}
              className="space-y-3 border-t border-black/10 dark:border-white/10 pt-3"
            >
              <div className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
                إضافة مخزن جديد
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newWarehouseName}
                  onChange={(e) => setNewWarehouseName(e.target.value)}
                  placeholder="اسم المخزن"
                  className="px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  required
                />
                <input
                  type="text"
                  value={newWarehouseLocation}
                  onChange={(e) => setNewWarehouseLocation(e.target.value)}
                  placeholder="الموقع / العنوان"
                  className="px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2 text-xs font-semibold bg-[#0B878F] hover:bg-[#09757c] text-white cursor-pointer"
              >
                حفظ المخزن الجديد
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Delete Item Modal */}
      {confirmDeleteItem && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmDeleteItem(null);
          }}
        >
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  تأكيد حذف الصنف
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 font-mono-num">
                  كود: {confirmDeleteItem.sku}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDeleteItem(null)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs leading-relaxed text-slate-700 dark:text-zinc-300 bg-rose-500/10 border border-rose-500/25 p-3 space-y-1">
              <div>
                هل أنت متأكد من حذف الصنف <strong>{confirmDeleteItem.name}</strong>؟
              </div>
              <div className="font-mono-num">
                إجمالي الرصيد الحالي بالمخازن: <strong>{getTotalItemStock(confirmDeleteItem)}</strong>{' '}
                {confirmDeleteItem.unit}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteItem(null)}
                className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  handleDeleteItem(confirmDeleteItem.id);
                  setConfirmDeleteItem(null);
                }}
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
