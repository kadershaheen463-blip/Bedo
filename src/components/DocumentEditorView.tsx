import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Barcode,
  CheckCircle2,
  Download,
  FileSearch,
  History,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { parsePriceLineRows, readSpreadsheetRows } from '../lib/spreadsheetImport';
import { buildInstallmentEntries } from '../lib/finance';
import {
  calcLineTotals,
  cloneInvoiceLinesWithCatalog,
  sumQtyByItemId,
} from '../lib/invoiceLines';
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
import { SearchableAccountSelect } from './SearchableAccountSelect';
import { linkedTotals, remainingAsDiscount, round2, voucherDiscount } from '../lib/settlement';
import {
  ErpDatabase,
  InstallmentEntry,
  InstallmentPlan,
  InvoiceDocType,
  InvoiceDocument,
  InvoiceLine,
  TreasuryVoucher,
} from '../types/erp';

interface DocumentEditorViewProps {
  db: ErpDatabase;
  docType: InvoiceDocType;
  editingInvoice?: InvoiceDocument;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
  onSavedClose?: () => void;
}

export function DocumentEditorView({
  db,
  docType,
  editingInvoice,
  onUpdateDb,
  onSavedClose,
}: DocumentEditorViewProps) {
  const meta = getDocTypeMeta(docType);
  const eligibleAccounts = useMemo(
    () => db.accounts.filter((a) => a.type === meta.accountRole),
    [db.accounts, meta.accountRole]
  );

  const [date, setDate] = useState(editingInvoice?.date || todayISO());
  const [warehouseId, setWarehouseId] = useState(
    editingInvoice?.warehouseId || db.warehouses[0]?.id || 'wh_main'
  );
  const [accountId, setAccountId] = useState(
    editingInvoice?.accountId || eligibleAccounts[0]?.id || ''
  );
  const [treasuryAccountId, setTreasuryAccountId] = useState(
    editingInvoice?.treasuryAccountId || db.treasuryAccounts[0]?.id || 'trs_cash'
  );
  const [taxRate, setTaxRate] = useState(
    editingInvoice ? editingInvoice.taxRate : db.settings.defaultTaxRate
  );
  const [globalDiscountPct, setGlobalDiscountPct] = useState('0');
  const [lines, setLines] = useState<InvoiceLine[]>(
    () => (editingInvoice ? editingInvoice.lines.map((l) => ({ ...l })) : [])
  );
  const [paidAmount, setPaidAmount] = useState<string>(
    editingInvoice ? String(editingInvoice.paidAmount) : ''
  );
  const [paidTouched, setPaidTouched] = useState(Boolean(editingInvoice));
  const [settlementDiscount, setSettlementDiscount] = useState<string>(
    editingInvoice ? String(editingInvoice.settlementDiscountTotal ?? 0) : '0'
  );
  const [createInstallment, setCreateInstallment] = useState(false);
  const [installmentMonths, setInstallmentMonths] = useState(6);
  const [notes, setNotes] = useState(editingInvoice?.notes || '');
  const [itemSearch, setItemSearch] = useState('');
  const [showAllPickerItems, setShowAllPickerItems] = useState(false);
  const [showFullyReturned, setShowFullyReturned] = useState(false);
  const [importStatus, setImportStatus] = useState('');
  const [savedInvoice, setSavedInvoice] = useState<InvoiceDocument | null>(null);
  const [printTarget, setPrintTarget] = useState<InvoiceDocument | null>(null);
  const [printTargetIsDraft, setPrintTargetIsDraft] = useState(false);
  const [printMode, setPrintMode] = useState<'a4' | 'thermal'>('a4');
  const shouldPrintAfterSaveRef = useRef<'a4' | 'thermal' | null>(null);
  const [prevInvoiceCursor, setPrevInvoiceCursor] = useState(-1);
  const [loadedInvoice, setLoadedInvoice] = useState<InvoiceDocument | null>(null);
  const [showInvoiceSearch, setShowInvoiceSearch] = useState(false);
  const [invoiceSearchQuery, setInvoiceSearchQuery] = useState('');
  const [invoiceSearchFrom, setInvoiceSearchFrom] = useState('');
  const [invoiceSearchTo, setInvoiceSearchTo] = useState('');
  const [invoiceSearchScope, setInvoiceSearchScope] = useState<'same' | 'all'>('same');
  const [canUndoLoad, setCanUndoLoad] = useState(false);
  const undoLinesRef = useRef<InvoiceLine[] | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const invoiceSearchInputRef = useRef<HTMLInputElement>(null);
  const csvImportRef = useRef<HTMLInputElement>(null);

  const isReturnDoc = docType === 'sale_return' || docType === 'purchase_return';

  const sameTypeInvoices = useMemo(
    () => db.invoices.filter((inv) => inv.docType === docType),
    [db.invoices, docType]
  );

  const statementReturnItems = useMemo(() => {
    if (!isReturnDoc || !accountId) return [];
    const sourceDocType: InvoiceDocType = docType === 'sale_return' ? 'sale' : 'purchase';
    const map = new Map<
      string,
      {
        itemId: string;
        sku: string;
        itemName: string;
        unit: string;
        boughtQty: number;
        returnedQty: number;
        availableQty: number;
        lastPrice: number;
        lastDiscountPercent: number;
        costAtSale: number;
        lastInvoiceNumber: string;
        lastDate: string;
      }
    >();

    const returnedQtyMap = new Map<string, number>();

    // Sort newest first so first-seen price/discount/invoice number is the latest
    const sortedInvoices = [...db.invoices].sort((a, b) => {
      const d = b.date.localeCompare(a.date);
      if (d !== 0) return d;
      return b.number.localeCompare(a.number);
    });

    for (const inv of sortedInvoices) {
      if (inv.accountId !== accountId) continue;
      if (editingInvoice && inv.id === editingInvoice.id) continue;

      if (inv.docType === sourceDocType) {
        for (const l of inv.lines) {
          const existing = map.get(l.itemId);
          if (existing) {
            existing.boughtQty += l.qty;
          } else {
            const pct =
              l.discountPercent !== undefined
                ? l.discountPercent
                : l.qty * l.price > 0
                  ? Math.round((l.discount / (l.qty * l.price)) * 10000) / 100
                  : 0;
            map.set(l.itemId, {
              itemId: l.itemId,
              sku: l.sku || '',
              itemName: l.itemName,
              unit: l.unit || '',
              boughtQty: l.qty,
              returnedQty: 0,
              availableQty: 0,
              lastPrice: l.price,
              lastDiscountPercent: pct,
              costAtSale: l.costAtSale || l.price,
              lastInvoiceNumber: inv.number,
              lastDate: inv.date,
            });
          }
        }
      } else if (inv.docType === docType) {
        for (const l of inv.lines) {
          returnedQtyMap.set(l.itemId, (returnedQtyMap.get(l.itemId) || 0) + l.qty);
        }
      }
    }

    const q = normalizeSearchText(itemSearch);
    return Array.from(map.values())
      .map((entry) => {
        const returnedQty = returnedQtyMap.get(entry.itemId) || 0;
        return {
          ...entry,
          returnedQty,
          availableQty: Math.max(0, entry.boughtQty - returnedQty),
        };
      })
      .map((entry) => ({
        entry,
        rank: getSearchMatchRank(q, entry.itemName, [entry.sku, entry.lastInvoiceNumber]),
      }))
      .filter(({ entry, rank }) => {
        if (!showFullyReturned && entry.availableQty <= 0) return false;
        return rank !== -1;
      })
      .sort((a, b) => {
        if ((a.entry.availableQty > 0) !== (b.entry.availableQty > 0)) {
          return a.entry.availableQty > 0 ? -1 : 1;
        }
        if (q && a.rank !== b.rank) return a.rank - b.rank;
        return b.entry.lastDate.localeCompare(a.entry.lastDate);
      })
      .map(({ entry }) => entry);
  }, [isReturnDoc, accountId, docType, db.invoices, editingInvoice, itemSearch, showFullyReturned]);

  const searchableInvoices = useMemo(() => {
    const base = invoiceSearchScope === 'same' ? sameTypeInvoices : db.invoices;
    const q = normalizeSearchText(invoiceSearchQuery);
    const ranked = base
      .filter((inv) => {
        if (invoiceSearchFrom && inv.date < invoiceSearchFrom) return false;
        if (invoiceSearchTo && inv.date > invoiceSearchTo) return false;
        return true;
      })
      .map((inv) => ({
        inv,
        rank: getSearchMatchRank(q, inv.accountName, [
          inv.number,
          inv.date,
          inv.notes,
          ...inv.lines.flatMap((l) => [l.itemName, l.sku]),
        ]),
      }))
      .filter(({ rank }) => rank !== -1);
    return ranked
      .sort((a, b) => {
        if (isReturnDoc && accountId) {
          const aMatch = a.inv.accountId === accountId ? 0 : 1;
          const bMatch = b.inv.accountId === accountId ? 0 : 1;
          if (aMatch !== bMatch) return aMatch - bMatch;
        }
        if (q && a.rank !== b.rank) return a.rank - b.rank;
        return b.inv.date.localeCompare(a.inv.date);
      })
      .map(({ inv }) => inv);
  }, [
    db.invoices,
    sameTypeInvoices,
    invoiceSearchScope,
    invoiceSearchQuery,
    invoiceSearchFrom,
    invoiceSearchTo,
    isReturnDoc,
    accountId,
  ]);

  useEffect(() => {
    if (!showInvoiceSearch) return;
    setTimeout(() => invoiceSearchInputRef.current?.focus(), 40);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowInvoiceSearch(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showInvoiceSearch]);

  const matchedPickerItems = useMemo(() => {
    const q = normalizeSearchText(itemSearch);
    if (!q) return db.items;
    return db.items
      .map((it) => ({
        it,
        rank: getSearchMatchRank(q, it.name, [it.sku, it.category]),
      }))
      .filter(({ rank }) => rank !== -1)
      .sort((a, b) => a.rank - b.rank)
      .map(({ it }) => it);
  }, [db.items, itemSearch]);

  const filteredPickerItems = useMemo(() => {
    if (showAllPickerItems) return matchedPickerItems;
    const q = normalizeSearchText(itemSearch);
    return matchedPickerItems.slice(0, q ? 24 : 8);
  }, [matchedPickerItems, itemSearch, showAllPickerItems]);

  const totals = useMemo(() => {
    const subtotal = lines.reduce((s, l) => s + l.qty * l.price, 0);
    const discountTotal = lines.reduce((s, l) => s + l.discount, 0);
    const afterDiscount = Math.max(0, subtotal - discountTotal);
    const taxAmount = (afterDiscount * (Number(taxRate) || 0)) / 100;
    const netTotal = afterDiscount + taxAmount;
    const paid =
      docType === 'quote'
        ? 0
        : paidTouched
          ? Math.max(0, Number(paidAmount) || 0)
          : netTotal;
    const settleDisc = docType === 'quote' ? 0 : Math.max(0, Number(settlementDiscount) || 0);
    const remaining = round2(netTotal - paid - settleDisc);
    const discountPct =
      subtotal > 0 && discountTotal > 0
        ? Math.round((discountTotal / subtotal) * 10000) / 100
        : 0;
    return { subtotal, discountTotal, discountPct, taxAmount, netTotal, paid, settlementDiscount: settleDisc, remaining };
  }, [lines, taxRate, paidAmount, paidTouched, settlementDiscount, docType]);


  function addItemLine(itemId: string) {
    const item = db.items.find((i) => i.id === itemId);
    if (!item) return;
    const unitPrice =
      docType === 'purchase' || docType === 'purchase_return'
        ? item.costPrice
        : item.salePrice;
    const defaultPct =
      docType === 'purchase' || docType === 'purchase_return'
        ? 0
        : Math.max(0, Number(item.discountPercent) || Number(globalDiscountPct) || 0);

    setLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.itemId === item.id);
      if (existingIdx >= 0) {
        return prev.map((l, idx) => {
          if (idx !== existingIdx) return l;
          const nextQty = l.qty + 1;
          const pct = l.discountPercent ?? defaultPct;
          const { discount, total } = calcLineTotals(nextQty, l.price, pct);
          return {
            ...l,
            qty: nextQty,
            discountPercent: pct,
            discount,
            total,
          };
        });
      }
      const { discount, total } = calcLineTotals(1, unitPrice, defaultPct);
      return [
        ...prev,
        {
          itemId: item.id,
          sku: item.sku,
          itemName: item.name,
          unit: item.unit,
          qty: 1,
          price: unitPrice,
          costAtSale: item.costPrice,
          discountPercent: defaultPct,
          discount,
          total,
        },
      ];
    });
  }

  function addStatementReturnItem(entry: (typeof statementReturnItems)[number]) {
    setLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.itemId === entry.itemId);
      if (existingIdx >= 0) {
        return prev.map((l, idx) => {
          if (idx !== existingIdx) return l;
          const nextQty = l.qty + 1;
          const pct = l.discountPercent ?? entry.lastDiscountPercent;
          const { discount, total } = calcLineTotals(nextQty, l.price, pct);
          return {
            ...l,
            qty: nextQty,
            discountPercent: pct,
            discount,
            total,
          };
        });
      }
      const { discount, total } = calcLineTotals(1, entry.lastPrice, entry.lastDiscountPercent);
      return [
        ...prev,
        {
          itemId: entry.itemId,
          sku: entry.sku,
          itemName: entry.itemName,
          unit: entry.unit,
          qty: 1,
          price: entry.lastPrice,
          costAtSale: entry.costAtSale,
          discountPercent: entry.lastDiscountPercent,
          discount,
          total,
        },
      ];
    });
  }

  function handleBarcodeKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = itemSearch.trim().toLowerCase();
    if (!q) return;
    const exact = db.items.find((it) => it.sku.toLowerCase() === q);
    const match = exact || (filteredPickerItems.length === 1 ? filteredPickerItems[0] : null);
    if (match) {
      addItemLine(match.id);
      setItemSearch('');
      searchInputRef.current?.focus();
    }
  }

  function updateLine(index: number, patch: Partial<InvoiceLine>) {
    setLines((prev) =>
      prev.map((l, idx) => {
        if (idx !== index) return l;
        const next = { ...l, ...patch };
        if (patch.discountPercent !== undefined) {
          const pct = Math.max(0, Math.min(100, patch.discountPercent));
          next.discountPercent = pct;
          const { discount, total } = calcLineTotals(next.qty, next.price, pct);
          next.discount = discount;
          next.total = total;
        } else if (patch.discount !== undefined) {
          const gross = next.qty * next.price;
          next.discount = Math.max(0, Math.min(gross, patch.discount));
          next.discountPercent =
            gross > 0 ? Math.round((next.discount / gross) * 10000) / 100 : 0;
          next.total = Math.max(0, gross - next.discount);
        } else {
          const pct = next.discountPercent ?? 0;
          if (pct > 0) {
            const { discount, total } = calcLineTotals(next.qty, next.price, pct);
            next.discount = discount;
            next.total = total;
          } else {
            next.total = Math.max(0, next.qty * next.price - next.discount);
          }
        }
        return next;
      })
    );
  }

  function applyGlobalDiscount() {
    const pct = Math.max(0, Math.min(100, Number(globalDiscountPct) || 0));
    setLines((prev) =>
      prev.map((l) => {
        const { discount, total } = calcLineTotals(l.qty, l.price, pct);
        return {
          ...l,
          discountPercent: pct,
          discount,
          total,
        };
      })
    );
  }

  function handleDownloadPriceTemplate() {
    exportToCsv(
      'shaheen-price-import-template.csv',
      ['الكود أو اسم الصنف', 'الكمية', 'السعر (اختياري - يملأ تلقائيا)', 'نسبة الخصم %'],
      db.items.slice(0, 4).map((it) => [it.sku, 1, it.salePrice, it.discountPercent ?? 0])
    );
  }

  async function handleImportFileToLines(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rows = await readSpreadsheetRows(file);
      const parsed = parsePriceLineRows(rows);
      if (parsed.length === 0) {
        setImportStatus('الملف فارغ أو لا يحتوي على أصناف.');
        return;
      }

      const importedLines: InvoiceLine[] = [];
      for (const row of parsed) {
        const keyLower = row.key.toLowerCase();
        const nameLower = row.nameHint?.toLowerCase();
        const matched = db.items.find(
          (it) =>
            it.sku.toLowerCase() === keyLower ||
            it.name.toLowerCase() === keyLower ||
            (nameLower && it.name.toLowerCase() === nameLower)
        );

        const catalogPrice = matched
          ? docType === 'purchase' || docType === 'purchase_return'
            ? matched.costPrice
            : matched.salePrice
          : 0;
        const price = row.price !== undefined && row.price > 0 ? row.price : catalogPrice;
        const discPct =
          row.discountPercent !== undefined
            ? row.discountPercent
            : matched?.discountPercent ?? (Number(globalDiscountPct) || 0);

        if (!matched && price <= 0) continue;

        const { discount, total } = calcLineTotals(row.qty, price, discPct);
        importedLines.push({
          itemId: matched?.id || uid('ext'),
          sku: matched?.sku || row.key,
          itemName: matched?.name || row.nameHint || row.key,
          unit: matched?.unit || 'قطعة',
          qty: row.qty,
          price,
          costAtSale: matched?.costPrice ?? price,
          discountPercent: discPct,
          discount,
          total,
        });
      }

      if (importedLines.length > 0) {
        setLines((prev) => {
          const merged = [...prev];
          importedLines.forEach((nl) => {
            const existing = merged.findIndex((m) => m.itemId === nl.itemId);
            if (existing >= 0) {
              const combinedQty = merged[existing].qty + nl.qty;
              const pct = nl.discountPercent ?? merged[existing].discountPercent ?? 0;
              const { discount, total } = calcLineTotals(combinedQty, nl.price, pct);
              merged[existing] = {
                ...merged[existing],
                qty: combinedQty,
                price: nl.price,
                discountPercent: pct,
                discount,
                total,
              };
            } else {
              merged.push(nl);
            }
          });
          return merged;
        });
        setImportStatus(
          `تمت إضافة ${importedLines.length} صنف مع الأسعار ونسب الخصم تلقائياً.`
        );
      } else {
        setImportStatus('لم يتم العثور على أصناف مطابقة أو صالحة في الملف.');
      }
    } catch {
      setImportStatus('تعذر قراءة الملف. تأكد أنه بصيغة Excel أو CSV صالحة.');
    } finally {
      e.target.value = '';
      setTimeout(() => setImportStatus(''), 6000);
    }
  }

  function removeLine(index: number) {
    setLines((prev) => prev.filter((_, idx) => idx !== index));
  }

  function cloneInvoiceLines(inv: InvoiceDocument): InvoiceLine[] {
    return cloneInvoiceLinesWithCatalog(inv, db.items);
  }

  function loadLinesFromInvoice(inv: InvoiceDocument, mode: 'replace' | 'merge') {
    const incoming = cloneInvoiceLines(inv);
    if (incoming.length === 0) {
      setImportStatus(`الفاتورة ${inv.number} لا تحتوي على أصناف.`);
      setTimeout(() => setImportStatus(''), 4000);
      return;
    }

    if (!canUndoLoad) {
      undoLinesRef.current = lines;
    }
    setCanUndoLoad(true);
    setLoadedInvoice(inv);
    setSavedInvoice(null);

    if (mode === 'replace') {
      setLines(incoming);
      setImportStatus(
        `تم جلب ${incoming.length} صنف من الفاتورة رقم ${inv.number} (${inv.accountName})`
      );
    } else {
      setLines((prev) => {
        const merged = [...prev];
        incoming.forEach((nl) => {
          const existingIdx = merged.findIndex((m) => m.itemId === nl.itemId);
          if (existingIdx >= 0) {
            const combinedQty = merged[existingIdx].qty + nl.qty;
            const pct = nl.discountPercent ?? merged[existingIdx].discountPercent ?? 0;
            const { discount, total } = calcLineTotals(combinedQty, nl.price, pct);
            merged[existingIdx] = {
              ...merged[existingIdx],
              qty: combinedQty,
              price: nl.price,
              discountPercent: pct,
              discount,
              total,
            };
          } else {
            merged.push(nl);
          }
        });
        return merged;
      });
      setImportStatus(
        `تم دمج ${incoming.length} صنف من الفاتورة رقم ${inv.number} (${inv.accountName})`
      );
    }
  }

  function handleLoadPreviousInvoice() {
    if (sameTypeInvoices.length === 0) {
      setImportStatus(`لا توجد فواتير سابقة من نوع "${meta.title}" حتى الآن.`);
      setTimeout(() => setImportStatus(''), 4000);
      return;
    }
    const nextIdx = (prevInvoiceCursor + 1) % sameTypeInvoices.length;
    setPrevInvoiceCursor(nextIdx);
    const targetInv = sameTypeInvoices[nextIdx];
    loadLinesFromInvoice(targetInv, 'replace');
  }

  function handleApplyLoadedInvoiceMeta() {
    if (!loadedInvoice) return;
    if (eligibleAccounts.some((a) => a.id === loadedInvoice.accountId)) {
      setAccountId(loadedInvoice.accountId);
    }
    if (db.warehouses.some((w) => w.id === loadedInvoice.warehouseId)) {
      setWarehouseId(loadedInvoice.warehouseId);
    }
    setImportStatus(`تم تطبيق بيانات العميل والمخزن من الفاتورة رقم ${loadedInvoice.number}.`);
    setTimeout(() => setImportStatus(''), 3500);
  }

  function handleUndoLoadedInvoice() {
    if (undoLinesRef.current !== null) {
      setLines(undoLinesRef.current);
      undoLinesRef.current = null;
    }
    setCanUndoLoad(false);
    setLoadedInvoice(null);
    setPrevInvoiceCursor(-1);
    setImportStatus('');
  }

  function buildDraftInvoice(): InvoiceDocument | null {
    if (lines.length === 0) return null;
    const warehouse = db.warehouses.find((w) => w.id === warehouseId) || db.warehouses[0];
    const account = db.accounts.find((a) => a.id === accountId) || eligibleAccounts[0];
    const trsAcc =
      db.treasuryAccounts.find((t) => t.id === treasuryAccountId) || db.treasuryAccounts[0];
    return {
      id: editingInvoice?.id || 'draft_preview',
      number: editingInvoice?.number || getNextDocNumber(db, meta.prefix, 'invoice'),
      docType,
      date,
      warehouseId: warehouse?.id || warehouseId,
      warehouseName: warehouse?.name || '',
      accountId: account?.id || accountId,
      accountName: account?.name || 'عميل نقدي',
      treasuryAccountId: trsAcc?.id,
      treasuryAccountName: trsAcc?.name,
      lines,
      subtotal: totals.subtotal,
      discountTotal: totals.discountTotal,
      taxRate: Number(taxRate) || 0,
      taxAmount: totals.taxAmount,
      netTotal: totals.netTotal,
      paidAmount: totals.paid,
      settlementDiscountTotal: totals.settlementDiscount,
      remainingAmount: totals.remaining,
      notes: notes.trim(),
      createdAt: editingInvoice?.createdAt || todayISO(),
    };
  }

  function triggerPrint(mode: 'a4' | 'thermal', docOverride?: InvoiceDocument | null, isDraft = false) {
    const target = docOverride ?? buildDraftInvoice() ?? savedInvoice;
    if (!target) return;
    setPrintMode(mode);
    setPrintTarget(target);
    setPrintTargetIsDraft(docOverride ? isDraft : !editingInvoice && lines.length > 0);
    setTimeout(() => window.print(), 80);
  }

  function handleSaveAndPrint(mode: 'a4' | 'thermal') {
    if (lines.length === 0) return;
    shouldPrintAfterSaveRef.current = mode;
    handleSaveDocument();
  }


  function handleSaveDocument(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (lines.length === 0) return;

    const warehouse = db.warehouses.find((w) => w.id === warehouseId) || db.warehouses[0];
    const account = db.accounts.find((a) => a.id === accountId) || eligibleAccounts[0];
    const trsAcc =
      db.treasuryAccounts.find((t) => t.id === treasuryAccountId) || db.treasuryAccounts[0];
    if (!warehouse || !account) return;

    let createdDoc: InvoiceDocument | null = null;

    onUpdateDb((prev) => {
      const original = editingInvoice
        ? prev.invoices.find((d) => d.id === editingInvoice.id) || editingInvoice
        : null;

      const docNumber = original ? original.number : getNextDocNumber(prev, meta.prefix, 'invoice');
      const docId = original ? original.id : uid('inv');
      const newDoc: InvoiceDocument = {
        id: docId,
        number: docNumber,
        docType,
        date,
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        accountId: account.id,
        accountName: account.name,
        treasuryAccountId: trsAcc?.id,
        treasuryAccountName: trsAcc?.name,
        lines: lines.map((l) => ({ ...l })),
        subtotal: totals.subtotal,
        discountTotal: totals.discountTotal,
        taxRate: Number(taxRate) || 0,
        taxAmount: totals.taxAmount,
        netTotal: totals.netTotal,
        paidAmount: totals.paid,
        settlementDiscountTotal: totals.settlementDiscount,
        remainingAmount: totals.remaining,
        notes: notes.trim(),
        createdAt: original ? original.createdAt : todayISO(),
        convertedToSaleId: original?.convertedToSaleId,
      };
      createdDoc = newDoc;

      if (docType === 'quote') {
        return {
          ...prev,
          invoices: original
            ? prev.invoices.map((d) => (d.id === original.id ? newDoc : d))
            : [newDoc, ...prev.invoices],
        };
      }

      // Reverse original impact first if editing an existing invoice
      let workingItems = prev.items;
      let workingAccounts = prev.accounts;
      let workingVouchers = prev.vouchers;

      if (original && original.docType !== 'quote') {
        const revMult =
          original.docType === 'sale' || original.docType === 'purchase_return' ? 1 : -1;
        const origQtyMap = sumQtyByItemId(original.lines);
        workingItems = workingItems.map((itm) => {
          const qty = origQtyMap.get(itm.id);
          if (!qty) return itm;
          const curr = itm.stocks[original.warehouseId] ?? 0;
          return {
            ...itm,
            stocks: {
              ...itm.stocks,
              [original.warehouseId]: curr + revMult * qty,
            },
          };
        });

        // الحفاظ على سندات الدفع المنفصلة وخصم التحصيل: لا تُحذف ولا تُدمج.
        // الفرق بين المدفوع/الخصم المطلوب ومجموع السندات يُسوّى بسند تسوية
        // إضافي عند الزيادة أو بتقليل أحدث السندات عند النقصان.
        const linked = linkedTotals(prev, original);
        let cashDelta = round2(totals.paid - linked.cash);
        let discDelta = round2(totals.settlementDiscount - linked.discount);
        workingVouchers = workingVouchers.map((v) => ({ ...v }));
        const linkedIds = new Set(
          workingVouchers.filter((v) => isVoucherLinkedToInvoice(v, original)).map((v) => v.id)
        );
        if (cashDelta < 0 || discDelta < 0) {
          for (const v of workingVouchers) {
            if (!linkedIds.has(v.id)) continue;
            if (cashDelta < 0) {
              const cut = Math.min(v.amount, -cashDelta);
              v.amount = round2(v.amount - cut);
              cashDelta = round2(cashDelta + cut);
            }
            if (discDelta < 0) {
              const cut = Math.min(voucherDiscount(v), -discDelta);
              v.settlementDiscount = round2(voucherDiscount(v) - cut);
              discDelta = round2(discDelta + cut);
            }
            if (cashDelta >= 0 && discDelta >= 0) break;
          }
        }
        if (cashDelta > 0 || discDelta > 0) {
          const isIncoming = docType === 'sale' || docType === 'purchase_return';
          workingVouchers.unshift({
            id: uid('vch'),
            number: getNextDocNumber(prev, isIncoming ? 'R' : 'E', 'voucher'),
            type: isIncoming ? 'receipt' : 'payment',
            date,
            amount: Math.max(0, cashDelta),
            settlementDiscount: Math.max(0, discDelta),
            treasuryAccountId: trsAcc?.id,
            treasuryAccountName: trsAcc?.name,
            accountId: account.id,
            accountName: account.name,
            linkedInvoiceId: docId,
            category: meta.title,
            notes: `تسوية تعديل مستند رقم ${docNumber}`,
            createdAt: todayISO(),
          });
        }
        // تحديث اسم الحساب على السندات المرتبطة عند تغيير الحساب
        workingVouchers = workingVouchers.map((v) =>
          linkedIds.has(v.id) ? { ...v, accountId: account.id, accountName: account.name } : v
        );

        const oldRemainingSigned = round2(
          original.netTotal - original.paidAmount - (original.settlementDiscountTotal ?? 0)
        );
        const sign = original.docType === 'sale' || original.docType === 'purchase' ? 1 : -1;
        workingAccounts = workingAccounts.map((acc) => {
          let balance = acc.balance;
          if (acc.id === original.accountId) balance = round2(balance - sign * oldRemainingSigned);
          if (acc.id === account.id) balance = round2(balance + sign * totals.remaining);
          return balance === acc.balance ? acc : { ...acc, balance };
        });
      }

      const stockMultiplier =
        docType === 'sale' || docType === 'purchase_return' ? -1 : 1;
      const newQtyMap = sumQtyByItemId(lines);

      const nextItems = workingItems.map((itm) => {
        const qty = newQtyMap.get(itm.id);
        if (!qty) return itm;
        const lineMatch = lines.find((l) => l.itemId === itm.id);
        const currentQty = itm.stocks[warehouse.id] ?? 0;
        const updatedCost =
          docType === 'purchase' && lineMatch && lineMatch.price > 0
            ? lineMatch.price
            : itm.costPrice;
        return {
          ...itm,
          costPrice: updatedCost,
          stocks: {
            ...itm.stocks,
            [warehouse.id]: currentQty + stockMultiplier * qty,
          },
        };
      });

      const nextAccounts = original
        ? workingAccounts
        : workingAccounts.map((acc) => {
            if (acc.id !== account.id) return acc;
            if (docType === 'sale' || docType === 'purchase') {
              return { ...acc, balance: round2(acc.balance + totals.remaining) };
            }
            return { ...acc, balance: round2(acc.balance - totals.remaining) };
          });

      const nextVouchers = [...workingVouchers];
      if (!original && (totals.paid > 0 || totals.settlementDiscount > 0)) {
        const isIncoming = docType === 'sale' || docType === 'purchase_return';
        nextVouchers.unshift({
          id: uid('vch'),
          number: getNextDocNumber(prev, isIncoming ? 'R' : 'E', 'voucher'),
          type: isIncoming ? 'receipt' : 'payment',
          date,
          amount: totals.paid,
          settlementDiscount: totals.settlementDiscount,
          treasuryAccountId: trsAcc?.id,
          treasuryAccountName: trsAcc?.name,
          accountId: account.id,
          accountName: account.name,
          linkedInvoiceId: docId,
          category: meta.title,
          notes: `دفعة مستند رقم ${docNumber}`,
          createdAt: todayISO(),
        });
      }

      let nextPlans = prev.installmentPlans;
      if (
        !original &&
        docType === 'sale' &&
        createInstallment &&
        totals.remaining > 0 &&
        account.id !== 'acc_cash_cust'
      ) {
        const count = Math.max(1, Math.min(60, installmentMonths));
        const entries: InstallmentEntry[] = buildInstallmentEntries(
          totals.remaining,
          count,
          date,
          () => uid('ins_e')
        );
        const newPlan: InstallmentPlan = {
          id: uid('inst'),
          planNumber: getNextDocNumber(prev, 'INS', 'installment'),
          customerId: account.id,
          customerName: account.name,
          invoiceNumber: docNumber,
          totalAmount: totals.netTotal,
          downPayment: totals.paid,
          months: count,
          startDate: date,
          notes: `تقسيط تلقائي لفاتورة ${docNumber}`,
          installments: entries,
          createdAt: todayISO(),
        };
        nextPlans = [newPlan, ...prev.installmentPlans];
      }

      return {
        ...prev,
        items: nextItems,
        accounts: nextAccounts,
        vouchers: nextVouchers,
        installmentPlans: nextPlans,
        invoices: original
          ? prev.invoices.map((d) => (d.id === original.id ? newDoc : d))
          : [newDoc, ...prev.invoices],
      };
    });

    if (createdDoc) {
      setSavedInvoice(createdDoc);
      if (!editingInvoice) {
        setLines([]);
        setPaidAmount('');
        setPaidTouched(false);
        setCreateInstallment(false);
        setNotes('');
        setPrevInvoiceCursor(-1);
        setLoadedInvoice(null);
        setCanUndoLoad(false);
        undoLinesRef.current = null;
      }
      setImportStatus('');
      if (shouldPrintAfterSaveRef.current) {
        const modeToPrint = shouldPrintAfterSaveRef.current;
        shouldPrintAfterSaveRef.current = null;
        triggerPrint(modeToPrint, createdDoc, false);
      }
    } else {
      shouldPrintAfterSaveRef.current = null;
    }
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Document Header Banner */}
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-3">
          <div className={`w-3 h-8 ${meta.accentClass}`} />
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              {editingInvoice
                ? `تعديل ${meta.title} رقم ${editingInvoice.number}`
                : `إصدار ${meta.title}`}
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {editingInvoice
                ? 'عند الحفظ سيتم عكس الأثر المخزني والمالي القديم تلقائياً وتطبيق التعديلات الجديدة بنفس رقم المستند.'
                : docType === 'quote'
                  ? 'أضف الأصناف أو استورد ملف أسعار ليتم احتساب السعر ونسبة الخصم تلقائياً لكل صنف'
                  : 'امسح الباركود أو استورد ملف أسعار، وتُحتسب الأسعار ونسب الخصم والمخازن تلقائياً'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleLoadPreviousInvoice}
            title="جلب أصناف الفاتورة السابقة (اضغط أكثر من مرة للرجوع للأقدم)"
            className="px-3 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-slate-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            <span>
              الفاتورة اللي قبلها
              {prevInvoiceCursor >= 0 && sameTypeInvoices.length > 0
                ? ` (${prevInvoiceCursor + 1}/${sameTypeInvoices.length})`
                : ''}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInvoiceSearchScope('same');
              setInvoiceSearchQuery('');
              setShowInvoiceSearch(true);
            }}
            className="px-3 py-1.5 text-xs font-semibold bg-[#1E3A8A] hover:bg-[#162C66] text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileSearch className="w-3.5 h-3.5" />
            بحث عن فاتورة
          </button>
          <input
            ref={csvImportRef}
            type="file"
            accept=".xlsx,.xls,.csv,.tsv,.txt"
            onChange={handleImportFileToLines}
            className="hidden"
          />
          <button
            type="button"
            onClick={handleDownloadPriceTemplate}
            className="px-3 py-1.5 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            نموذج ملف أسعار
          </button>
          <button
            type="button"
            onClick={() => csvImportRef.current?.click()}
            className="px-3.5 py-1.5 text-xs font-semibold bg-[#A16207] hover:bg-[#854D0E] text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            استيراد ملف أصناف وأسعار (Excel / CSV)
          </button>
          <button
            type="button"
            disabled={lines.length === 0 && !savedInvoice}
            onClick={() => triggerPrint('a4')}
            title="طباعة الفاتورة الحالية بالأصناف"
            className="px-3.5 py-1.5 text-xs font-bold bg-slate-800 hover:bg-slate-900 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Printer className="w-3.5 h-3.5" />
            طباعة
          </button>
        </div>
      </div>

      {(importStatus || savedInvoice) && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-emerald-600/10 border border-emerald-600/30 px-4 py-2.5 no-print">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>
              {importStatus || (
                <>
                  {editingInvoice ? 'تم حفظ تعديلات المستند' : 'تم حفظ المستند'}{' '}
                  <span className="font-mono-num">{savedInvoice?.number}</span>
                </>
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {loadedInvoice && (
              <>
                {eligibleAccounts.some((a) => a.id === loadedInvoice.accountId) && (
                  <button
                    type="button"
                    onClick={handleApplyLoadedInvoiceMeta}
                    className="px-2.5 py-1 text-xs font-semibold bg-[#A16207] hover:bg-[#854D0E] text-white cursor-pointer"
                  >
                    نفس العميل والمخزن
                  </button>
                )}
                {canUndoLoad && (
                  <button
                    type="button"
                    onClick={handleUndoLoadedInvoice}
                    className="px-2.5 py-1 text-xs font-semibold bg-slate-700 hover:bg-slate-800 text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    تراجع
                  </button>
                )}
              </>
            )}
            {savedInvoice && (
              <>
                <button
                  type="button"
                  onClick={() => triggerPrint('a4', savedInvoice, false)}
                  className="px-3 py-1 text-xs font-semibold bg-emerald-600 text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  طباعة A4
                </button>
                <button
                  type="button"
                  onClick={() => triggerPrint('thermal', savedInvoice, false)}
                  className="px-3 py-1 text-xs font-semibold bg-slate-800 text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <Receipt className="w-3.5 h-3.5" />
                  ريسيت 80 مم
                </button>
                {editingInvoice && onSavedClose && (
                  <button
                    type="button"
                    onClick={onSavedClose}
                    className="px-3 py-1 text-xs font-semibold border border-emerald-700/40 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-600/15 cursor-pointer"
                  >
                    إغلاق التبويب
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Main Layout */}
      <form onSubmit={handleSaveDocument} className="grid grid-cols-1 lg:grid-cols-12 gap-5 no-print">
        {/* Right 8 cols: Metadata + Lines */}
        <div className="lg:col-span-8 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                {meta.accountRole === 'customer' ? 'العميل' : 'المورد'}
              </label>
              <SearchableAccountSelect
                accounts={eligibleAccounts}
                value={accountId}
                onChange={setAccountId}
                placeholder={
                  meta.accountRole === 'customer'
                    ? 'اكتب أول حرف من اسم العميل...'
                    : 'اكتب أول حرف من اسم المورد...'
                }
                showBalance
                currency={db.settings.currency}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                المخزن
              </label>
              <select
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              >
                {db.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                الخزينة / طريقة الدفع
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
                تاريخ المستند
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* Statement Items First (for Sale Return / Purchase Return) */}
          {isReturnDoc && (
            <div className="bg-amber-500/10 dark:bg-amber-500/10 border border-amber-500/35 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {docType === 'sale_return'
                      ? 'أصناف كشف حساب العميل (اضغط لإرجاع بالسعر الأصلي)'
                      : 'أصناف كشف حساب المورد (اضغط لإرجاع بالسعر الأصلي)'}
                  </h3>
                  <p className="text-[11px] text-slate-600 dark:text-zinc-300 mt-0.5">
                    تظهر هنا الأصناف المسجلة بالفعل في كشف الحساب المختار أولاً قبل باقي أصناف المخزن.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowFullyReturned((v) => !v)}
                    className={`px-2.5 py-1 text-[11px] font-semibold border cursor-pointer ${
                      showFullyReturned
                        ? 'bg-amber-500 text-slate-950 border-amber-500'
                        : 'bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 border-black/15 dark:border-white/15'
                    }`}
                  >
                    {showFullyReturned ? 'إخفاء المرتجع بالكامل' : 'عرض المرتجع بالكامل'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInvoiceSearchScope('all');
                      setInvoiceSearchQuery(
                        eligibleAccounts.find((a) => a.id === accountId)?.name || ''
                      );
                      setShowInvoiceSearch(true);
                    }}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-[#1E3A8A] hover:bg-[#162C66] text-white cursor-pointer"
                  >
                    جلب فاتورة كاملة
                  </button>
                </div>
              </div>

              {statementReturnItems.length === 0 ? (
                <div className="py-4 text-center text-xs text-slate-600 dark:text-zinc-300 bg-white/70 dark:bg-zinc-900/50 border border-black/10 dark:border-white/10">
                  لا توجد أصناف متاحة للإرجاع في كشف حساب هذا{' '}
                  {docType === 'sale_return' ? 'العميل' : 'المورد'} حالياً. يمكنك تغيير{' '}
                  {docType === 'sale_return' ? 'العميل' : 'المورد'} بالأعلى أو اختيار أي صنف من القائمة العامة بالأسفل.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 max-h-[260px] overflow-y-auto pl-1">
                  {statementReturnItems.map((entry) => {
                    const inLinesQty = lines
                      .filter((l) => l.itemId === entry.itemId)
                      .reduce((s, l) => s + l.qty, 0);
                    return (
                      <button
                        key={entry.itemId}
                        type="button"
                        onClick={() => addStatementReturnItem(entry)}
                        className={`text-right p-2.5 border transition-colors cursor-pointer ${
                          entry.availableQty > 0
                            ? 'bg-white dark:bg-zinc-900 hover:bg-amber-500/15 border-amber-500/40'
                            : 'bg-slate-100/70 dark:bg-zinc-800/60 border-black/10 dark:border-white/10 opacity-75'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {entry.itemName}
                          </div>
                          {inLinesQty > 0 && (
                            <span className="text-[10px] font-mono-num font-bold bg-[#1E3A8A] text-white px-1.5 py-0.5 shrink-0">
                              +{inLinesQty}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-mono-num mt-1">
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(entry.lastPrice, db.settings.currency)}
                            {entry.lastDiscountPercent > 0 ? ` (-${entry.lastDiscountPercent}%)` : ''}
                          </span>
                          <span
                            className={`font-bold ${
                              entry.availableQty > 0
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-400'
                            }`}
                          >
                            متاح للإرجاع: {entry.availableQty}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono-num text-slate-500 dark:text-zinc-400 mt-0.5 flex items-center justify-between">
                          <span>
                            {entry.lastInvoiceNumber} · {entry.lastDate}
                          </span>
                          {entry.returnedQty > 0 && <span>مرتجع سابقاً: {entry.returnedQty}</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Quick Barcode & Item Picker */}
          <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 space-y-3">
            {isReturnDoc && (
              <div className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                أو ابحث وأضف من جميع أصناف المخزن:
              </div>
            )}
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                onDoubleClick={() => setShowAllPickerItems((prev) => !prev)}
                onKeyDown={handleBarcodeKeyDown}
                placeholder="امسح الباركود أو اكتب الكود/الاسم، أو اضغط مرتين لعرض كل الأصناف..."
                className="w-full pr-9 pl-40 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#1E3A8A]"
              />
              <div className="absolute left-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAllPickerItems((prev) => !prev)}
                  className={`px-2 py-0.5 text-[11px] font-semibold border transition-colors cursor-pointer ${
                    showAllPickerItems
                      ? 'bg-[#1E3A8A] text-white border-[#1E3A8A]'
                      : 'bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 border-black/15 dark:border-white/15 hover:border-[#1E3A8A]'
                  }`}
                >
                  {showAllPickerItems ? 'تصغير القائمة' : `كل الأصناف (${db.items.length})`}
                </button>
                <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Barcode className="w-3.5 h-3.5" />
                  Enter
                </span>
              </div>
            </div>
            {(showAllPickerItems || (itemSearch.trim().length > 0 && matchedPickerItems.length > filteredPickerItems.length)) && (
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400 px-0.5">
                <span className="font-mono-num">
                  عرض {filteredPickerItems.length} من أصل {matchedPickerItems.length} نتيجة
                  {itemSearch.trim() ? '' : ` (إجمالي ${db.items.length} صنف)`}
                </span>
                {!showAllPickerItems && matchedPickerItems.length > filteredPickerItems.length ? (
                  <button
                    type="button"
                    onClick={() => setShowAllPickerItems(true)}
                    className="text-[#1E3A8A] font-semibold hover:underline cursor-pointer"
                  >
                    عرض كل النتائج ({matchedPickerItems.length})
                  </button>
                ) : (
                  <span>اضغط على أي صنف لإضافته للفاتورة</span>
                )}
              </div>
            )}
            <div
              className={`grid grid-cols-2 sm:grid-cols-4 gap-2 ${
                showAllPickerItems ? 'max-h-[360px] overflow-y-auto pl-1' : ''
              }`}
            >
              {filteredPickerItems.map((it) => {
                const whQty = it.stocks[warehouseId] ?? 0;
                const price =
                  docType === 'purchase' || docType === 'purchase_return'
                    ? it.costPrice
                    : it.salePrice;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => addItemLine(it.id)}
                    className="text-right p-2.5 bg-slate-50 dark:bg-zinc-800 hover:bg-[#1E3A8A]/10 dark:hover:bg-[#1E3A8A]/20 border border-black/10 dark:border-white/10 transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {it.name}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400 mt-1 font-mono-num">
                      <span>{formatMoney(price, db.settings.currency)}</span>
                      <span>
                        {(it.discountPercent ?? 0) > 0 ? `خصم ${it.discountPercent}% · ` : ''}
                        متاح: {whQty}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Lines Table */}
          <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 overflow-x-auto">
            {lines.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500 dark:text-zinc-400">
                اختر الأصناف من القائمة أعلاه أو استورد ملف أسعار CSV لإضافتها تلقائياً.
              </div>
            ) : (
              <table className="w-full text-sm text-right border-collapse">
                <thead>
                  <tr className="border-b border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/70 text-xs text-slate-600 dark:text-zinc-400">
                    <th className="py-2.5 px-3">الصنف</th>
                    <th className="py-2.5 px-2 w-24">الكمية</th>
                    <th className="py-2.5 px-2 w-28">السعر</th>
                    <th className="py-2.5 px-3 text-left">الإجمالي</th>
                    <th className="py-2.5 px-2 w-10 text-center">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5 dark:divide-white/5">
                  {lines.map((line, idx) => (
                    <tr key={line.itemId}>
                      <td className="py-2 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {line.itemName}
                        </div>
                        <div className="text-[11px] font-mono-num text-slate-500 dark:text-zinc-400">
                          {line.sku} · {line.unit}
                        </div>
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min="1"
                          value={line.qty}
                          onChange={(e) =>
                            updateLine(idx, { qty: Math.max(1, Number(e.target.value) || 1) })
                          }
                          className="w-20 px-2 py-1 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.price}
                          onChange={(e) =>
                            updateLine(idx, {
                              price: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-24 px-2 py-1 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="py-2 px-3 font-mono-num text-left font-bold text-slate-900 dark:text-white">
                        {formatMoney(line.qty * line.price, db.settings.currency)}
                      </td>
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => removeLine(idx)}
                          className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Left 4 cols: Totals & Payment Summary */}
        <div className="lg:col-span-4 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-4 h-fit">
          <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-black/10 dark:border-white/10 pb-2.5">
            ملخص المستند والخصومات
          </h3>

          {/* Global Discount % Control */}
          <div className="bg-slate-50 dark:bg-zinc-800/80 border border-black/10 dark:border-white/10 p-3 space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300">
              نسبة خصم عامة على جميع الأصناف (%)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={globalDiscountPct}
                onChange={(e) => setGlobalDiscountPct(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-sm font-mono-num bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={applyGlobalDiscount}
                className="px-3 py-1.5 text-xs font-semibold bg-[#A16207] hover:bg-[#854D0E] text-white cursor-pointer"
              >
                تطبيق
              </button>
            </div>
          </div>

          <div className="space-y-2.5 text-sm">
            <div className="flex items-center justify-between text-slate-600 dark:text-zinc-400">
              <span>المجموع الفرعي</span>
              <span className="font-mono-num">
                {formatMoney(totals.subtotal, db.settings.currency)}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-600 dark:text-zinc-400">
              <span>
                إجمالي الخصم
                {totals.discountPct > 0 ? (
                  <strong className="font-mono-num text-[#A16207] mr-1">
                    ({totals.discountPct}%)
                  </strong>
                ) : null}
              </span>
              <span className="font-mono-num text-rose-600 dark:text-rose-400">
                -{formatMoney(totals.discountTotal, db.settings.currency)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-slate-600 dark:text-zinc-400">
              <span>نسبة الضريبة (%)</span>
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={taxRate}
                onChange={(e) => setTaxRate(Number(e.target.value) || 0)}
                className="w-20 px-2 py-1 text-xs font-mono-num text-left bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex items-center justify-between text-slate-600 dark:text-zinc-400">
              <span>قيمة الضريبة</span>
              <span className="font-mono-num">
                {formatMoney(totals.taxAmount, db.settings.currency)}
              </span>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-black/10 dark:border-white/10 text-base font-bold text-slate-900 dark:text-white">
              <span>الصافي المستحق</span>
              <span className="font-mono-num text-lg text-[#1E3A8A]">
                {formatMoney(totals.netTotal, db.settings.currency)}
              </span>
            </div>
          </div>

          {docType !== 'quote' && (
            <div className="space-y-2.5 pt-3 border-t border-black/10 dark:border-white/10">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                  المبلغ المدفوع
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPaidTouched(false);
                      setPaidAmount(String(totals.netTotal));
                      setCreateInstallment(false);
                    }}
                    className="text-[11px] font-semibold text-[#1E3A8A] hover:underline cursor-pointer"
                  >
                    مدفوع بالكامل
                  </button>
                  <span className="text-slate-400">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPaidTouched(true);
                      setPaidAmount('0');
                    }}
                    className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    آجل
                  </button>
                </div>
              </div>
              <input
                type="number"
                min="0"
                step="0.01"
                value={paidTouched ? paidAmount : totals.netTotal.toFixed(2)}
                onChange={(e) => {
                  setPaidTouched(true);
                  setPaidAmount(e.target.value);
                }}
                className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-600 dark:text-zinc-300">خصم مسموح به/مكتسب عند التحصيل</label>
                <button type="button" onClick={() => setSettlementDiscount(String(remainingAsDiscount(totals.netTotal, totals.paid)))} className="text-[11px] font-bold text-[#A16207] hover:underline cursor-pointer">الباقي خصم</button>
              </div>
              <input type="number" min="0" step="0.01" value={settlementDiscount} onChange={(e) => setSettlementDiscount(e.target.value)} className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white" />
              {editingInvoice && <p className="text-[11px] text-slate-500">سندات الدفع المنفصلة وخصم التحصيل محفوظة عند التعديل، والفرق فقط يُسوّى.</p>}
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-zinc-400">المتبقي (على الحساب)</span>
                <span className="font-mono-num font-bold text-amber-700 dark:text-amber-400">
                  {formatMoney(totals.remaining, db.settings.currency)}
                </span>
              </div>

              {!editingInvoice &&
                docType === 'sale' &&
                totals.remaining > 0 &&
                accountId !== 'acc_cash_cust' && (
                <div className="pt-2 border-t border-black/10 dark:border-white/10 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-zinc-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={createInstallment}
                      onChange={(e) => setCreateInstallment(e.target.checked)}
                    />
                    جدولة المتبقي كخطة تقسيط تلقائياً
                  </label>
                  {createInstallment && (
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-500 dark:text-zinc-400">عدد الأقساط (شهور):</span>
                      <input
                        type="number"
                        min="1"
                        max="60"
                        value={installmentMonths}
                        onChange={(e) =>
                          setInstallmentMonths(Math.max(1, Math.min(60, Number(e.target.value) || 1)))
                        }
                        className="w-20 px-2 py-1 font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              ملاحظات المستند
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: عرض أسعار ساري لمدة 7 أيام..."
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            />
          </div>

          <div className="space-y-2">
            <button
              type="submit"
              disabled={lines.length === 0}
              className={`w-full py-3 text-sm font-bold text-white inline-flex items-center justify-center gap-2 transition-opacity cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${meta.accentClass}`}
            >
              <Plus className="w-4 h-4" />
              {editingInvoice ? `حفظ تعديلات ${meta.title}` : `حفظ واعتماد ${meta.title}`}
            </button>

            <button
              type="button"
              disabled={lines.length === 0}
              onClick={() => handleSaveAndPrint('a4')}
              className="w-full py-2.5 text-sm font-bold bg-slate-900 hover:bg-slate-800 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-white inline-flex items-center justify-center gap-2 transition-opacity cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Printer className="w-4 h-4" />
              {editingInvoice ? `حفظ التعديلات وطباعة ${meta.title}` : `حفظ وطباعة ${meta.title}`}
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={lines.length === 0 && !savedInvoice}
                onClick={() => triggerPrint('a4')}
                className="py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Printer className="w-3.5 h-3.5" />
                طباعة A4
              </button>
              <button
                type="button"
                disabled={lines.length === 0 && !savedInvoice}
                onClick={() => triggerPrint('thermal')}
                className="py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Receipt className="w-3.5 h-3.5" />
                ريسيت 80 مم
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Printable Section: A4 or Thermal 80mm */}
      {(() => {
        const activePrintDoc = printTarget ?? savedInvoice;
        if (!activePrintDoc) return null;
        const docDiscountPct =
          activePrintDoc.subtotal > 0 && activePrintDoc.discountTotal > 0
            ? Math.round((activePrintDoc.discountTotal / activePrintDoc.subtotal) * 10000) / 100
            : 0;
        if (printMode === 'a4') {
          return (
            <div className="hidden print:block p-8 text-black bg-white space-y-4">
              <div className="flex justify-between border-b border-black pb-4">
                <div>
                  <h1 className="text-2xl font-bold">{db.settings.companyName}</h1>
                  <p className="text-sm">
                    {db.settings.address} · {db.settings.phone}
                  </p>
                </div>
                <div className="text-left">
                  <div className="text-lg font-bold">
                    {meta.title}
                    {printTargetIsDraft ? ' (مسودة قبل الحفظ)' : ''}
                  </div>
                  <div className="font-mono-num text-sm">رقم: {activePrintDoc.number}</div>
                  <div className="font-mono-num text-sm">التاريخ: {activePrintDoc.date}</div>
                </div>
              </div>
              <div className="flex flex-wrap justify-between gap-2 text-sm">
                <div>
                  {meta.accountRole === 'customer' ? 'العميل' : 'المورد'}:{' '}
                  <strong>{activePrintDoc.accountName}</strong>
                </div>
                <div>
                  المخزن: <strong>{activePrintDoc.warehouseName}</strong>
                </div>
              </div>
              <table className="w-full text-sm border-collapse border border-black">
                <thead>
                  <tr className="border-b border-black bg-gray-100">
                    <th className="p-2 w-10 text-center">#</th>
                    <th className="p-2 text-right">الصنف</th>
                    <th className="p-2 text-center">الكمية</th>
                    <th className="p-2 text-center">السعر</th>
                    <th className="p-2 text-left">الإجمالي</th>
                  </tr>
                </thead>
                <tbody>
                  {activePrintDoc.lines.map((l, idx) => (
                    <tr key={`${l.itemId}_${idx}`} className="border-b border-gray-300">
                      <td className="p-2 text-center font-mono-num">{idx + 1}</td>
                      <td className="p-2">
                        {l.itemName}
                        {l.unit ? ` (${l.unit})` : ''}
                      </td>
                      <td className="p-2 text-center font-mono-num">{l.qty}</td>
                      <td className="p-2 text-center font-mono-num">{l.price}</td>
                      <td className="p-2 text-left font-mono-num">
                        {Math.round(l.qty * l.price * 100) / 100}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-wrap justify-between gap-4 pt-3 border-t border-black text-sm">
                <div>عدد الأصناف: <strong>{activePrintDoc.lines.length}</strong></div>
                <div className="space-y-1 text-left">
                  <div>
                    المجموع الفرعي:{' '}
                    <span className="font-mono-num">
                      {formatMoney(activePrintDoc.subtotal, db.settings.currency)}
                    </span>
                  </div>
                  {activePrintDoc.discountTotal > 0 && (
                    <div>
                      إجمالي الخصم{docDiscountPct > 0 ? ` (${docDiscountPct}%)` : ''}:{' '}
                      <span className="font-mono-num">
                        -{formatMoney(activePrintDoc.discountTotal, db.settings.currency)}
                      </span>
                    </div>
                  )}
                  {activePrintDoc.taxAmount > 0 && (
                    <div>
                      الضريبة ({activePrintDoc.taxRate}%):{' '}
                      <span className="font-mono-num">
                        {formatMoney(activePrintDoc.taxAmount, db.settings.currency)}
                      </span>
                    </div>
                  )}
                  <div className="text-base font-bold pt-1 border-t border-gray-300">
                    الصافي المستحق:{' '}
                    <span className="font-mono-num">
                      {formatMoney(activePrintDoc.netTotal, db.settings.currency)}
                    </span>
                  </div>
                  {docType !== 'quote' && (
                    <div className="text-xs space-x-3 space-x-reverse">
                      <span>
                        المدفوع: {formatMoney(activePrintDoc.paidAmount, db.settings.currency)}{(activePrintDoc.settlementDiscountTotal ?? 0) > 0 ? ` + خصم تحصيل ${formatMoney(activePrintDoc.settlementDiscountTotal ?? 0, db.settings.currency)}` : ''}
                      </span>
                      <span>
                        المتبقي: {formatMoney(activePrintDoc.remainingAmount, db.settings.currency)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
              {activePrintDoc.notes && (
                <div className="text-xs pt-2 border-t border-gray-300">
                  <strong>ملاحظات:</strong> {activePrintDoc.notes}
                </div>
              )}
              <p className="text-xs text-center pt-6 border-t border-gray-300">
                {db.settings.invoiceFooter}
              </p>
            </div>
          );
        }
        return (
          <div className="hidden print:block mx-auto w-[76mm] p-2 text-black bg-white text-xs space-y-2">
            <div className="text-center border-b border-dashed border-black pb-2">
              <div className="text-base font-bold">{db.settings.companyName}</div>
              <div className="text-[10px]">{db.settings.phone}</div>
              <div className="font-bold mt-1">
                {meta.title}
                {printTargetIsDraft ? ' (مسودة)' : ''}
              </div>
              <div className="font-mono-num text-[11px]">
                #{activePrintDoc.number} · {activePrintDoc.date}
              </div>
            </div>
            <div className="text-[11px]">
              {meta.accountRole === 'customer' ? 'العميل' : 'المورد'}: {activePrintDoc.accountName}
            </div>
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="border-b border-dashed border-black">
                  <th className="py-1 text-right">الصنف</th>
                  <th className="py-1 text-center">ك</th>
                  <th className="py-1 text-left">إجمالي</th>
                </tr>
              </thead>
              <tbody>
                {activePrintDoc.lines.map((l, idx) => (
                  <tr key={`${l.itemId}_${idx}`} className="border-b border-dotted border-gray-400">
                    <td className="py-1">{l.itemName}</td>
                    <td className="py-1 text-center font-mono-num">{l.qty}</td>
                    <td className="py-1 text-left font-mono-num">
                      {Math.round(l.qty * l.price * 100) / 100}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="border-t border-dashed border-black pt-2 space-y-0.5 font-bold">
              {activePrintDoc.discountTotal > 0 && (
                <>
                  <div className="flex justify-between font-normal text-[11px]">
                    <span>قبل الخصم:</span>
                    <span className="font-mono-num">
                      {formatMoney(activePrintDoc.subtotal, db.settings.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between font-normal text-[11px]">
                    <span>الخصم{docDiscountPct > 0 ? ` (${docDiscountPct}%)` : ''}:</span>
                    <span className="font-mono-num">
                      -{formatMoney(activePrintDoc.discountTotal, db.settings.currency)}
                    </span>
                  </div>
                </>
              )}
              <div className="flex justify-between">
                <span>الصافي:</span>
                <span className="font-mono-num">
                  {formatMoney(activePrintDoc.netTotal, db.settings.currency)}
                </span>
              </div>
              {docType !== 'quote' && (
                <>
                  <div className="flex justify-between">
                    <span>المدفوع:</span>
                    <span className="font-mono-num">
                      {formatMoney(activePrintDoc.paidAmount, db.settings.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>المتبقي:</span>
                    <span className="font-mono-num">
                      {formatMoney(activePrintDoc.remainingAmount, db.settings.currency)}
                    </span>
                  </div>
                </>
              )}
            </div>
            {activePrintDoc.notes && (
              <div className="text-[10px] pt-1 border-t border-dotted border-gray-400">
                ملاحظات: {activePrintDoc.notes}
              </div>
            )}
            <div className="text-[10px] text-center pt-2 border-t border-dashed border-black">
              {db.settings.invoiceFooter}
            </div>
          </div>
        );
      })()}
      {/* Search Invoice Modal */}
      {showInvoiceSearch && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="بحث عن فاتورة"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowInvoiceSearch(false);
          }}
        >
          <div className="w-full max-w-3xl max-h-[85vh] flex flex-col bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15">
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-black/10 dark:border-white/10">
              <div className="flex items-center gap-2">
                <FileSearch className="w-5 h-5 text-[#1E3A8A]" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  بحث عن فاتورة وجلب أصنافها
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowInvoiceSearch(false)}
                aria-label="إغلاق"
                className="p-1 text-slate-500 hover:text-rose-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-3 border-b border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/50">
              <div className="relative flex items-center">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 pointer-events-none" />
                <input
                  ref={invoiceSearchInputRef}
                  type="text"
                  value={invoiceSearchQuery}
                  onChange={(e) => setInvoiceSearchQuery(e.target.value)}
                  placeholder="ابحث برقم الفاتورة (مثل S-1001)، اسم العميل/المورد، التاريخ، أو اسم صنف..."
                  className="w-full pr-9 pl-3 py-2 text-sm bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white focus:outline-none focus:border-[#1E3A8A]"
                />
              </div>
              <div className="flex flex-wrap items-end gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    من تاريخ
                  </label>
                  <input
                    type="date"
                    value={invoiceSearchFrom}
                    onChange={(e) => setInvoiceSearchFrom(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono-num bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    إلى تاريخ
                  </label>
                  <input
                    type="date"
                    value={invoiceSearchTo}
                    onChange={(e) => setInvoiceSearchTo(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono-num bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const today = todayISO();
                    setInvoiceSearchFrom(today);
                    setInvoiceSearchTo(today);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  اليوم
                </button>
                {(invoiceSearchFrom || invoiceSearchTo) && (
                  <button
                    type="button"
                    onClick={() => {
                      setInvoiceSearchFrom('');
                      setInvoiceSearchTo('');
                    }}
                    className="px-3 py-1.5 text-xs font-semibold border border-black/15 dark:border-white/15 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                  >
                    مسح التاريخ
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setInvoiceSearchScope('same')}
                    className={`px-3 py-1 font-semibold border cursor-pointer ${
                      invoiceSearchScope === 'same'
                        ? 'bg-[#1E3A8A] text-white border-[#1E3A8A]'
                        : 'bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 border-black/15 dark:border-white/15'
                    }`}
                  >
                    {meta.title} فقط ({sameTypeInvoices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvoiceSearchScope('all')}
                    className={`px-3 py-1 font-semibold border cursor-pointer ${
                      invoiceSearchScope === 'all'
                        ? 'bg-[#A16207] text-white border-[#A16207]'
                        : 'bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 border-black/15 dark:border-white/15'
                    }`}
                  >
                    كل المستندات ({db.invoices.length})
                  </button>
                </div>
                <span className="text-slate-500 dark:text-zinc-400 font-mono-num">
                  النتائج: {searchableInvoices.length}
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {searchableInvoices.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500 dark:text-zinc-400">
                  لا توجد فواتير مطابقة للبحث.
                </div>
              ) : (
                searchableInvoices.map((inv) => {
                  const invMeta = getDocTypeMeta(inv.docType);
                  const previewNames = inv.lines
                    .slice(0, 3)
                    .map((l) => l.itemName)
                    .join(' · ');
                  const extraCount = Math.max(0, inv.lines.length - 3);
                  return (
                    <div
                      key={inv.id}
                      className="p-3.5 bg-slate-50 dark:bg-zinc-800/70 border border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className={`px-2 py-0.5 text-[11px] font-bold text-white ${invMeta.accentClass}`}>
                            {invMeta.title}
                          </span>
                          <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                            #{inv.number}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="font-mono-num text-slate-500 dark:text-zinc-400">
                            {inv.date}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="font-semibold text-slate-800 dark:text-zinc-200 truncate">
                            {inv.accountName}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 dark:text-zinc-400 truncate">
                          الأصناف ({inv.lines.length}): {previewNames}
                          {extraCount > 0 ? ` +${extraCount} أخرى` : ''}
                        </div>
                        <div className="text-xs font-mono-num font-bold text-[#1E3A8A]">
                          الإجمالي: {formatMoney(inv.netTotal, db.settings.currency)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            loadLinesFromInvoice(inv, 'replace');
                            setShowInvoiceSearch(false);
                          }}
                          className="px-3 py-1.5 text-xs font-bold bg-[#1E3A8A] hover:bg-[#162C66] text-white cursor-pointer"
                        >
                          جلب الأصناف
                        </button>
                        {lines.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              loadLinesFromInvoice(inv, 'merge');
                              setShowInvoiceSearch(false);
                            }}
                            className="px-3 py-1.5 text-xs font-semibold bg-[#A16207] hover:bg-[#854D0E] text-white cursor-pointer"
                          >
                            دمج مع الحالية
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
