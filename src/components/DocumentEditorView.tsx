import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Barcode,
  Calculator,
  CheckCircle2,
  Clock,
  Download,
  FileSearch,
  History,
  MessageCircle,
  PauseCircle,
  Play,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Ticket,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { parsePriceLineRows, readSpreadsheetRows } from '../lib/spreadsheetImport';
import {
  buildCanonicalAccountId,
  buildWhatsAppShareUrl,
  calcEarnedCoupons,
  COUPON_RULE_EVENT,
  exportToCsv,
  findDuplicateAccount,
  formatCouponCount,
  formatInvoiceWhatsAppMessage,
  formatMoney,
  getDocTypeMeta,
  getItemPriceForTier,
  getNextCouponCode,
  getNextDocNumber,
  getPriceTierLabel,
  getSearchMatchRank,
  HELD_INVOICES_EVENT,
  isVoucherLinkedToInvoice,
  loadCouponAmountPerPoint,
  loadHeldInvoices,
  normalizeSearchText,
  parseDecimalInput,
  roundQty,
  saveHeldInvoices,
  todayISO,
  uid,
} from '../store/erpStore';
import { SearchableAccountSelect } from './SearchableAccountSelect';
import {
  Account,
  ErpDatabase,
  HeldInvoice,
  InstallmentEntry,
  InstallmentPlan,
  InvoiceDocType,
  InvoiceDocument,
  InvoiceLine,
  PriceTier,
  TechnicianCoupon,
  TreasuryVoucher,
} from '../types/erp';

interface DocumentEditorViewProps {
  db: ErpDatabase;
  docType: InvoiceDocType;
  workspaceId?: string;
  initialHeldInvoiceId?: string;
  isRestricted?: boolean;
  editingInvoice?: InvoiceDocument;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
  onSavedClose?: () => void;
}

export function DocumentEditorView({
  db,
  docType,
  workspaceId,
  initialHeldInvoiceId,
  isRestricted = false,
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
  const [extraSettlementDiscount] = useState<number>(() => {
    if (!editingInvoice) return 0;
    const linesDisc = editingInvoice.lines.reduce((s, l) => s + l.discount, 0);
    return Math.max(0, Math.round((editingInvoice.discountTotal - linesDisc) * 100) / 100);
  });
  const [lines, setLines] = useState<InvoiceLine[]>(
    () => (editingInvoice ? editingInvoice.lines.map((l) => ({ ...l })) : [])
  );
  const [priceTier, setPriceTier] = useState<PriceTier>(() => {
    if (meta.accountRole !== 'customer') return 'retail';
    const accId = editingInvoice?.accountId || eligibleAccounts[0]?.id;
    return db.accounts.find((a) => a.id === accId)?.priceTier || 'retail';
  });
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [paidAmount, setPaidAmount] = useState<string>(
    editingInvoice ? String(editingInvoice.paidAmount) : ''
  );
  const [paidTouched, setPaidTouched] = useState(Boolean(editingInvoice));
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
  const [showQuickAddAccount, setShowQuickAddAccount] = useState(false);
  const [quickAccName, setQuickAccName] = useState('');
  const [quickAccPhone, setQuickAccPhone] = useState('');
  const [quickAccAddress, setQuickAccAddress] = useState('');
  const [quickAccTechnician, setQuickAccTechnician] = useState('');
  const [quickAccPriceTier, setQuickAccPriceTier] = useState<PriceTier>('retail');
  const [quickAccError, setQuickAccError] = useState('');
  const [showPricingModal, setShowPricingModal] = useState(false);
  const [pricingPriceAdjPct, setPricingPriceAdjPct] = useState('');
  const [pricingCostMarkupPct, setPricingCostMarkupPct] = useState('20');
  const [pricingUniformDiscPct, setPricingUniformDiscPct] = useState('0');
  const [pricingTargetNet, setPricingTargetNet] = useState('');
  const [heldInvoices, setHeldInvoices] = useState<HeldInvoice[]>(() =>
    loadHeldInvoices(workspaceId)
  );
  const [showHeldModal, setShowHeldModal] = useState(false);
  const [confirmDeleteHeldId, setConfirmDeleteHeldId] = useState<string | null>(null);
  const [couponAmountPerPoint, setCouponAmountPerPoint] = useState<number>(() =>
    loadCouponAmountPerPoint(workspaceId)
  );
  const [couponTechName, setCouponTechName] = useState<string>(() => {
    if (docType !== 'sale') return '';
    const initAccId = editingInvoice?.accountId || eligibleAccounts[0]?.id || '';
    return db.accounts.find((a) => a.id === initAccId)?.technicianName || '';
  });
  const [autoAwardedCoupon, setAutoAwardedCoupon] = useState<{
    code: string;
    technicianName: string;
    count: number;
  } | null>(null);
  const appliedInitialHeldRef = useRef<string | null>(null);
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

  useEffect(() => {
    const syncRule = () => setCouponAmountPerPoint(loadCouponAmountPerPoint(workspaceId));
    syncRule();
    window.addEventListener(COUPON_RULE_EVENT, syncRule);
    window.addEventListener('storage', syncRule);
    return () => {
      window.removeEventListener(COUPON_RULE_EVENT, syncRule);
      window.removeEventListener('storage', syncRule);
    };
  }, [workspaceId]);

  const technicianSuggestions = useMemo(() => {
    const names = new Set<string>();
    for (const acc of db.accounts) {
      if (acc.type === 'customer' && acc.technicianName?.trim()) {
        names.add(acc.technicianName.trim());
      }
    }
    for (const c of db.coupons || []) {
      if (c.technicianName?.trim()) names.add(c.technicianName.trim());
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [db.accounts, db.coupons]);

  useEffect(() => {
    if (!initialHeldInvoiceId || appliedInitialHeldRef.current === initialHeldInvoiceId) return;
    const allHeld = loadHeldInvoices(workspaceId);
    const target = allHeld.find((h) => h.id === initialHeldInvoiceId);
    appliedInitialHeldRef.current = initialHeldInvoiceId;
    if (!target) return;
    setDate(target.date || todayISO());
    setWarehouseId(target.warehouseId || db.warehouses[0]?.id || 'wh_main');
    setAccountId(target.accountId || eligibleAccounts[0]?.id || '');
    if (target.treasuryAccountId) setTreasuryAccountId(target.treasuryAccountId);
    setPriceTier(target.priceTier || 'retail');
    setTaxRate(target.taxRate);
    setGlobalDiscountPct(target.globalDiscountPct || '0');
    setPaidAmount(target.paidAmount || '');
    setPaidTouched(Boolean(target.paidTouched));
    setNotes(target.notes || '');
    setLines(target.lines.map((l) => ({ ...l })));
    const nextList = allHeld.filter((h) => h.id !== target.id);
    saveHeldInvoices(workspaceId, nextList);
    setHeldInvoices(nextList);
    setImportStatus(`تم استرجاع الفاتورة من الانتظار (${target.accountName}).`);
    setTimeout(() => setImportStatus(''), 4500);
  }, [initialHeldInvoiceId, workspaceId, db.warehouses, eligibleAccounts]);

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
    const linesDiscount = lines.reduce((s, l) => s + l.discount, 0);
    const discountTotal = Math.round((linesDiscount + extraSettlementDiscount) * 100) / 100;
    const afterDiscount = Math.max(0, subtotal - discountTotal);
    const taxAmount = (afterDiscount * (Number(taxRate) || 0)) / 100;
    const netTotal = afterDiscount + taxAmount;
    const paid =
      docType === 'quote'
        ? 0
        : paidTouched
          ? Math.max(0, parseDecimalInput(paidAmount) ?? 0)
          : netTotal;
    const remaining = Math.max(0, netTotal - paid);
    const discountPct =
      subtotal > 0 && discountTotal > 0
        ? Math.round((discountTotal / subtotal) * 10000) / 100
        : 0;
    const totalCost = lines.reduce((s, l) => {
      const catalog = db.items.find((it) => it.id === l.itemId);
      const unitCost = l.costAtSale > 0 ? l.costAtSale : catalog?.costPrice ?? 0;
      return s + unitCost * l.qty;
    }, 0);
    const estimatedProfit = afterDiscount - totalCost;
    const profitMarginPct =
      afterDiscount > 0 ? Math.round((estimatedProfit / afterDiscount) * 10000) / 100 : 0;
    return {
      subtotal,
      discountTotal,
      discountPct,
      taxAmount,
      netTotal,
      paid,
      remaining,
      totalCost,
      estimatedProfit,
      profitMarginPct,
    };
  }, [lines, db.items, extraSettlementDiscount, taxRate, paidAmount, paidTouched, docType]);

  function calcLineTotals(qty: number, price: number, discountPercent: number) {
    const gross = qty * price;
    const discount = Math.round(((gross * discountPercent) / 100) * 100) / 100;
    return { discount, total: Math.max(0, gross - discount) };
  }

  function addItemLine(itemId: string) {
    const item = db.items.find((i) => i.id === itemId);
    if (!item) return;
    const unitPrice =
      docType === 'purchase' || docType === 'purchase_return'
        ? item.costPrice
        : getItemPriceForTier(item, priceTier);
    const defaultPct =
      docType === 'purchase' || docType === 'purchase_return'
        ? 0
        : Math.max(0, Number(item.discountPercent) || Number(globalDiscountPct) || 0);

    setLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.itemId === item.id);
      if (existingIdx >= 0) {
        return prev.map((l, idx) => {
          if (idx !== existingIdx) return l;
          const nextQty = roundQty(l.qty + 1);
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
          const nextQty = roundQty(l.qty + 1);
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
    const pct = Math.max(0, Math.min(100, parseDecimalInput(globalDiscountPct) ?? 0));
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

  function openInvoicePricingModal() {
    setPricingPriceAdjPct('');
    setPricingUniformDiscPct(String(totals.discountPct || 0));
    setPricingTargetNet(String(Math.round(totals.netTotal * 100) / 100));
    setShowPricingModal(true);
  }

  function applyPricingTierToLines(tier: PriceTier) {
    setPriceTier(tier);
    setLines((prev) =>
      prev.map((l) => {
        const catalog = db.items.find((it) => it.id === l.itemId);
        if (!catalog) return l;
        const nextPrice = getItemPriceForTier(catalog, tier);
        const pct = l.discountPercent ?? 0;
        const { discount, total } = calcLineTotals(l.qty, nextPrice, pct);
        return { ...l, price: nextPrice, discount, total };
      })
    );
    setImportStatus(`تم إعادة تسعير الأصناف على فئة «${getPriceTierLabel(tier)}».`);
    setTimeout(() => setImportStatus(''), 4000);
  }

  function applyPricingResetToCatalog() {
    setLines((prev) =>
      prev.map((l) => {
        const catalog = db.items.find((it) => it.id === l.itemId);
        if (!catalog) return l;
        const nextPrice =
          docType === 'purchase' || docType === 'purchase_return'
            ? catalog.costPrice
            : getItemPriceForTier(catalog, priceTier);
        const nextPct =
          docType === 'purchase' || docType === 'purchase_return'
            ? 0
            : Math.max(0, Number(catalog.discountPercent) || 0);
        const { discount, total } = calcLineTotals(l.qty, nextPrice, nextPct);
        return {
          ...l,
          price: nextPrice,
          discountPercent: nextPct,
          discount,
          total,
        };
      })
    );
    setImportStatus('تم استعادة أسعار الكتالوج ونسب الخصم الافتراضية لكل الأصناف.');
    setTimeout(() => setImportStatus(''), 4000);
  }

  function applyPricingPercentAdjust() {
    const pct = parseDecimalInput(pricingPriceAdjPct);
    if (pct === null || pct === 0) return;
    const multiplier = Math.max(0, 1 + pct / 100);
    setLines((prev) =>
      prev.map((l) => {
        const nextPrice = Math.max(0, Math.round(l.price * multiplier * 100) / 100);
        const discPct = l.discountPercent ?? 0;
        const { discount, total } = calcLineTotals(l.qty, nextPrice, discPct);
        return { ...l, price: nextPrice, discount, total };
      })
    );
    setImportStatus(`تم تعديل أسعار كل الأصناف بنسبة ${pct > 0 ? `+${pct}` : pct}%.`);
    setTimeout(() => setImportStatus(''), 4000);
    setPricingPriceAdjPct('');
  }

  function applyPricingFromCostMarkup() {
    if (isRestricted) return;
    const markup = parseDecimalInput(pricingCostMarkupPct);
    if (markup === null || markup < -100) return;
    const multiplier = Math.max(0, 1 + markup / 100);
    setLines((prev) =>
      prev.map((l) => {
        const catalog = db.items.find((it) => it.id === l.itemId);
        const unitCost = l.costAtSale > 0 ? l.costAtSale : catalog?.costPrice ?? 0;
        if (unitCost <= 0) return l;
        const nextPrice = Math.round(unitCost * multiplier * 100) / 100;
        const { discount, total } = calcLineTotals(l.qty, nextPrice, 0);
        return { ...l, price: nextPrice, discountPercent: 0, discount, total };
      })
    );
    setImportStatus(`تم تسعير الفاتورة من التكلفة بربح ${markup}% بدون خصم إضافي.`);
    setTimeout(() => setImportStatus(''), 4000);
  }

  function applyPricingUniformDiscount() {
    const pct = Math.max(0, Math.min(100, parseDecimalInput(pricingUniformDiscPct) ?? 0));
    setGlobalDiscountPct(String(pct));
    setLines((prev) =>
      prev.map((l) => {
        const { discount, total } = calcLineTotals(l.qty, l.price, pct);
        return { ...l, discountPercent: pct, discount, total };
      })
    );
    setImportStatus(`تم تطبيق خصم موحد ${pct}% على جميع الأصناف.`);
    setTimeout(() => setImportStatus(''), 4000);
  }

  function applyPricingTargetNetTotal() {
    const target = parseDecimalInput(pricingTargetNet);
    if (target === null || target < 0) return;
    const subtotal = lines.reduce((s, l) => s + l.qty * l.price, 0);
    if (subtotal <= 0) return;
    const taxMult = 1 + (Number(taxRate) || 0) / 100;
    const desiredAfterDiscount = target / taxMult;
    if (desiredAfterDiscount <= subtotal) {
      const neededDiscount = Math.max(0, subtotal - desiredAfterDiscount - extraSettlementDiscount);
      const pct = Math.min(100, Math.round((neededDiscount / subtotal) * 10000) / 100);
      setGlobalDiscountPct(String(pct));
      setLines((prev) => {
        let remainingDisc = Math.max(0, Math.round(neededDiscount * 100) / 100);
        return prev.map((l, idx) => {
          const gross = l.qty * l.price;
          const disc =
            idx === prev.length - 1
              ? Math.max(0, Math.min(gross, Math.round(remainingDisc * 100) / 100))
              : Math.max(0, Math.min(gross, Math.round((neededDiscount * (gross / subtotal)) * 100) / 100));
          remainingDisc -= disc;
          const linePct = gross > 0 ? Math.round((disc / gross) * 10000) / 100 : 0;
          return {
            ...l,
            discount: disc,
            discountPercent: linePct,
            total: Math.max(0, Math.round((gross - disc) * 100) / 100),
          };
        });
      });
      setImportStatus(`تم ضبط الخصومات ليصبح صافي الفاتورة ${formatMoney(target, db.settings.currency)}.`);
    } else {
      const scale = desiredAfterDiscount / subtotal;
      setLines((prev) =>
        prev.map((l) => {
          const nextPrice = Math.round(l.price * scale * 100) / 100;
          const { discount, total } = calcLineTotals(l.qty, nextPrice, 0);
          return { ...l, price: nextPrice, discountPercent: 0, discount, total };
        })
      );
      setImportStatus(`تم تعديل الأسعار للوصول إلى إجمالي صافي ${formatMoney(target, db.settings.currency)}.`);
    }
    setTimeout(() => setImportStatus(''), 4500);
  }

  function buildCurrentHeldSnapshot(): HeldInvoice {
    const account = db.accounts.find((a) => a.id === accountId) || eligibleAccounts[0];
    const now = new Date();
    const timeLabel = now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    return {
      id: uid('held'),
      docType,
      label: notes.trim() || `${account?.name || 'عميل نقدي'} · ${timeLabel}`,
      date,
      savedAt: now.toISOString(),
      warehouseId,
      accountId: account?.id || accountId,
      accountName: account?.name || 'عميل نقدي',
      treasuryAccountId,
      priceTier,
      taxRate: Number(taxRate) || 0,
      globalDiscountPct,
      paidAmount,
      paidTouched,
      notes,
      lines: lines.map((l) => ({ ...l })),
      netTotal: totals.netTotal,
    };
  }

  function handlePutInvoiceOnHold() {
    if (lines.length === 0 || editingInvoice) return;
    const snap = buildCurrentHeldSnapshot();
    const current = loadHeldInvoices(workspaceId);
    const next = [snap, ...current];
    saveHeldInvoices(workspaceId, next);
    setHeldInvoices(next);
    setLines([]);
    setPaidAmount('');
    setPaidTouched(false);
    setCreateInstallment(false);
    setNotes('');
    setSavedInvoice(null);
    setQtyDrafts({});
    setImportStatus(`تم وضع الفاتورة في الانتظار (${snap.accountName}) — يمكنك فتحها في أي وقت.`);
    setTimeout(() => setImportStatus(''), 5000);
  }

  function handleRestoreHeldInvoice(held: HeldInvoice) {
    const current = loadHeldInvoices(workspaceId);
    let next = current.filter((h) => h.id !== held.id);
    // Safely park current unsaved lines so nothing is ever lost
    if (lines.length > 0 && !editingInvoice) {
      next = [buildCurrentHeldSnapshot(), ...next];
    }
    saveHeldInvoices(workspaceId, next);
    setHeldInvoices(next);
    setDate(held.date || todayISO());
    if (db.warehouses.some((w) => w.id === held.warehouseId)) {
      setWarehouseId(held.warehouseId);
    }
    if (db.accounts.some((a) => a.id === held.accountId)) {
      setAccountId(held.accountId);
    }
    if (held.treasuryAccountId) setTreasuryAccountId(held.treasuryAccountId);
    setPriceTier(held.priceTier || 'retail');
    setTaxRate(held.taxRate);
    setGlobalDiscountPct(held.globalDiscountPct || '0');
    setPaidAmount(held.paidAmount || '');
    setPaidTouched(Boolean(held.paidTouched));
    setNotes(held.notes || '');
    setLines(held.lines.map((l) => ({ ...l })));
    setSavedInvoice(null);
    setQtyDrafts({});
    setShowHeldModal(false);
    setImportStatus(`تم استرجاع الفاتورة من الانتظار (${held.accountName}).`);
    setTimeout(() => setImportStatus(''), 4500);
  }

  function handleDeleteHeldInvoice(id: string) {
    const next = loadHeldInvoices(workspaceId).filter((h) => h.id !== id);
    saveHeldInvoices(workspaceId, next);
    setHeldInvoices(next);
    setConfirmDeleteHeldId(null);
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
            : getItemPriceForTier(matched, priceTier)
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
              const combinedQty = roundQty(merged[existing].qty + nl.qty);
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
    return (inv.lines || []).map((l) => {
      const catalogItem = db.items.find((it) => it.id === l.itemId);
      const qty = Math.max(0.001, roundQty(Number(l.qty) || 1));
      const price = Math.max(0, Number(l.price) || 0);
      const pct = Math.max(0, Math.min(100, Number(l.discountPercent) || 0));
      const computed =
        pct > 0
          ? calcLineTotals(qty, price, pct)
          : {
              discount: Math.max(0, Math.min(qty * price, Number(l.discount) || 0)),
              total: Math.max(0, qty * price - Math.max(0, Number(l.discount) || 0)),
            };
      return {
        itemId: l.itemId,
        sku: l.sku || catalogItem?.sku || '',
        itemName: l.itemName || catalogItem?.name || 'صنف',
        unit: l.unit || catalogItem?.unit || 'قطعة',
        qty,
        price,
        costAtSale: Number(l.costAtSale) || catalogItem?.costPrice || price,
        discountPercent: pct,
        discount: computed.discount,
        total: computed.total,
      };
    });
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
            const combinedQty = roundQty(merged[existingIdx].qty + nl.qty);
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

  function sumQtyByItemId(docLines: InvoiceLine[]): Map<string, number> {
    const map = new Map<string, number>();
    for (const l of docLines) {
      map.set(l.itemId, roundQty((map.get(l.itemId) || 0) + l.qty));
    }
    return map;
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
    let createdCouponInfo: { code: string; technicianName: string; count: number } | null = null;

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
      let reusedVoucherNumber: string | null = null;

      let preserveLinkedVouchers = false;
      let removedDiscountSum = 0;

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
              [original.warehouseId]: roundQty(curr + revMult * qty),
            },
          };
        });

        const origSignedRemaining = Math.round((original.netTotal - original.paidAmount) * 100) / 100;
        workingAccounts = workingAccounts.map((acc) => {
          if (acc.id !== original.accountId) return acc;
          if (original.docType === 'sale' || original.docType === 'purchase') {
            return { ...acc, balance: Math.round((acc.balance - origSignedRemaining) * 100) / 100 };
          }
          return { ...acc, balance: Math.round((acc.balance + origSignedRemaining) * 100) / 100 };
        });

        const origLinked = workingVouchers.filter((v) => isVoucherLinkedToInvoice(v, original));
        const linkedCashSum = Math.round(origLinked.reduce((s, v) => s + v.amount, 0) * 100) / 100;
        const paidRounded = Math.round(totals.paid * 100) / 100;

        if (origLinked.length > 0 && Math.abs(linkedCashSum - paidRounded) < 0.01) {
          // Keep existing separate payment/settlement vouchers (dates, cashboxes, discounts) intact
          preserveLinkedVouchers = true;
          workingVouchers = workingVouchers.map((v) =>
            isVoucherLinkedToInvoice(v, original)
              ? { ...v, accountId: account.id, accountName: account.name }
              : v
          );
        } else {
          const keptVouchers: TreasuryVoucher[] = [];
          for (const v of workingVouchers) {
            if (isVoucherLinkedToInvoice(v, original)) {
              if (!reusedVoucherNumber) reusedVoucherNumber = v.number;
              removedDiscountSum += Math.max(0, v.discountAmount || 0);
            } else {
              keptVouchers.push(v);
            }
          }
          workingVouchers = keptVouchers;
        }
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
            [warehouse.id]: roundQty(currentQty + stockMultiplier * qty),
          },
        };
      });

      const newSignedRemaining = Math.round((totals.netTotal - totals.paid) * 100) / 100;
      const nextAccounts = workingAccounts.map((acc) => {
        if (acc.id !== account.id) return acc;
        if (docType === 'sale' || docType === 'purchase') {
          return { ...acc, balance: Math.round((acc.balance + newSignedRemaining) * 100) / 100 };
        }
        return { ...acc, balance: Math.round((acc.balance - newSignedRemaining) * 100) / 100 };
      });

      const nextVouchers = [...workingVouchers];
      if (!preserveLinkedVouchers && (totals.paid > 0 || removedDiscountSum > 0)) {
        const isIncoming = docType === 'sale' || docType === 'purchase_return';
        const vch: TreasuryVoucher = {
          id: uid('vch'),
          number: reusedVoucherNumber || getNextDocNumber(prev, isIncoming ? 'R' : 'E', 'voucher'),
          type: isIncoming ? 'receipt' : 'payment',
          date,
          amount: totals.paid,
          discountAmount: removedDiscountSum > 0 ? Math.round(removedDiscountSum * 100) / 100 : undefined,
          treasuryAccountId: trsAcc?.id,
          treasuryAccountName: trsAcc?.name,
          accountId: account.id,
          accountName: account.name,
          linkedInvoiceId: docId,
          category: meta.title,
          notes: `دفعة مستند رقم ${docNumber}`,
          createdAt: todayISO(),
        };
        nextVouchers.unshift(vch);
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
        const monthly = Math.round((totals.remaining / count) * 100) / 100;
        const entries: InstallmentEntry[] = Array.from({ length: count }, (_, idx) => {
          const d = new Date(date);
          d.setMonth(d.getMonth() + idx + 1);
          const isLast = idx === count - 1;
          const amt = isLast
            ? Math.round((totals.remaining - monthly * (count - 1)) * 100) / 100
            : monthly;
          return {
            id: uid('ins_e'),
            index: idx + 1,
            dueDate: d.toISOString().slice(0, 10),
            amount: amt,
            paid: false,
          };
        });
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

      let nextCoupons = prev.coupons || [];
      if (!original && docType === 'sale') {
        const effectiveTech = couponTechName.trim() || account.technicianName?.trim() || '';
        const earned = calcEarnedCoupons(totals.netTotal, couponAmountPerPoint);
        if (effectiveTech && earned > 0) {
          const cpnCode = getNextCouponCode(nextCoupons);
          const newCoupon: TechnicianCoupon = {
            id: uid('cpn'),
            code: cpnCode,
            technicianName: effectiveTech,
            customerId: account.id,
            customerName: account.name,
            invoiceNumber: docNumber,
            amount: earned,
            status: 'pending',
            date,
            notes: `تلقائي من فاتورة بيع ${docNumber} — صافي ${formatMoney(totals.netTotal, prev.settings.currency)} (كل ${couponAmountPerPoint.toLocaleString('en-US')} = 1 كوبون)`,
            createdAt: todayISO(),
          };
          nextCoupons = [newCoupon, ...nextCoupons];
          createdCouponInfo = {
            code: cpnCode,
            technicianName: effectiveTech,
            count: earned,
          };
        }
      }

      return {
        ...prev,
        items: nextItems,
        accounts: nextAccounts,
        vouchers: nextVouchers,
        installmentPlans: nextPlans,
        coupons: nextCoupons,
        invoices: original
          ? prev.invoices.map((d) => (d.id === original.id ? newDoc : d))
          : [newDoc, ...prev.invoices],
      };
    });

    if (createdDoc) {
      setSavedInvoice(createdDoc);
      setAutoAwardedCoupon(createdCouponInfo);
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
            className="px-3 py-1.5 text-xs font-semibold bg-[#17B34B] hover:bg-[#149e42] text-white inline-flex items-center gap-1.5 cursor-pointer"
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
            className="px-3.5 py-1.5 text-xs font-semibold bg-[#00A8E8] hover:bg-[#0097d1] text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            استيراد ملف أصناف وأسعار (Excel / CSV)
          </button>
          <button
            type="button"
            disabled={lines.length === 0}
            onClick={openInvoicePricingModal}
            title="أداة تسعير الفاتورة: فئة السعر، نسبة الزيادة/الخصم، الإجمالي المستهدف، والربح"
            className="px-3.5 py-1.5 text-xs font-bold bg-[#0B878F] hover:bg-[#09757c] text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Calculator className="w-3.5 h-3.5" />
            تسعير الفاتورة
          </button>
          {!editingInvoice && (
            <button
              type="button"
              disabled={lines.length === 0}
              onClick={handlePutInvoiceOnHold}
              title="حفظ الفاتورة مؤقتاً في قائمة الانتظار لخدمة عميل آخر"
              className="px-3.5 py-1.5 text-xs font-bold bg-amber-500 hover:bg-amber-600 text-slate-950 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <PauseCircle className="w-3.5 h-3.5" />
              تعليق في الانتظار
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setConfirmDeleteHeldId(null);
              setShowHeldModal(true);
            }}
            className="px-3 py-1.5 text-xs font-bold border border-amber-500/50 bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" />
            في الانتظار
            {heldInvoices.length > 0 && (
              <span className="font-mono-num px-1.5 py-0.5 text-[10px] bg-amber-500 text-slate-950 font-bold leading-none">
                {heldInvoices.length}
              </span>
            )}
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
                  {autoAwardedCoupon && (
                    <span className="mr-2 inline-flex items-center gap-1 px-2 py-0.5 bg-[#E67E22]/20 border border-[#E67E22]/40 text-[#E67E22] dark:text-amber-300 text-[11px] font-bold">
                      <Ticket className="w-3 h-3" />
                      تم إضافة {formatCouponCount(autoAwardedCoupon.count)} تلقائياً لحساب الصناعي «{autoAwardedCoupon.technicianName}»
                    </span>
                  )}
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
                    className="px-2.5 py-1 text-xs font-semibold bg-[#00A8E8] hover:bg-[#0097d1] text-white cursor-pointer"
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
                {(() => {
                  const acc = db.accounts.find((a) => a.id === savedInvoice.accountId);
                  const waUrl = buildWhatsAppShareUrl(
                    acc?.phone,
                    formatInvoiceWhatsAppMessage(
                      savedInvoice,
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
                      className="px-3 py-1 text-xs font-semibold bg-[#25D366] hover:bg-[#1fb858] text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      إرسال واتساب
                    </a>
                  );
                })()}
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
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300">
                  {meta.accountRole === 'customer' ? 'العميل' : 'المورد'}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setQuickAccName('');
                    setQuickAccPhone('');
                    setQuickAccAddress('');
                    setQuickAccTechnician('');
                    setQuickAccPriceTier(priceTier);
                    setQuickAccError('');
                    setShowQuickAddAccount(true);
                  }}
                  className="text-[11px] font-bold text-[#17B34B] hover:text-[#12963e] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {meta.accountRole === 'customer' ? 'إضافة عميل' : 'إضافة مورد'}
                </button>
              </div>
              <SearchableAccountSelect
                accounts={eligibleAccounts}
                value={accountId}
                onChange={(nextId) => {
                  setAccountId(nextId);
                  if (meta.accountRole === 'customer') {
                    const nextAcc = eligibleAccounts.find((a) => a.id === nextId);
                    setPriceTier(nextAcc?.priceTier || 'retail');
                    if (docType === 'sale') {
                      setCouponTechName(nextAcc?.technicianName || '');
                    }
                  }
                }}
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
                    className="px-2.5 py-1 text-[11px] font-semibold bg-[#17B34B] hover:bg-[#149e42] text-white cursor-pointer"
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
                            <span className="text-[10px] font-mono-num font-bold bg-[#17B34B] text-white px-1.5 py-0.5 shrink-0">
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
            {meta.accountRole === 'customer' && (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-black/10 dark:border-white/10">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300 ml-1">
                    فئة السعر:
                  </span>
                  {(['retail', 'semi_wholesale', 'wholesale'] as PriceTier[]).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => setPriceTier(tier)}
                      className={`px-2.5 py-1 text-[11px] font-semibold border cursor-pointer ${
                        priceTier === tier
                          ? 'bg-[#0B878F] text-white border-[#0B878F]'
                          : 'bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-black/10 dark:border-white/10 hover:border-[#0B878F]'
                      }`}
                    >
                      {getPriceTierLabel(tier)}
                    </button>
                  ))}
                </div>
                {lines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setLines((prev) =>
                        prev.map((l) => {
                          const catalog = db.items.find((it) => it.id === l.itemId);
                          if (!catalog) return l;
                          const nextPrice = getItemPriceForTier(catalog, priceTier);
                          const pct = l.discountPercent ?? 0;
                          const { discount, total } = calcLineTotals(l.qty, nextPrice, pct);
                          return { ...l, price: nextPrice, discount, total };
                        })
                      );
                    }}
                    className="text-[11px] font-semibold text-[#0B878F] dark:text-[#2ec4b6] hover:underline cursor-pointer"
                  >
                    تطبيق «{getPriceTierLabel(priceTier)}» على الأصناف المضافة
                  </button>
                )}
              </div>
            )}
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
                className="w-full pr-9 pl-40 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#17B34B]"
              />
              <div className="absolute left-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAllPickerItems((prev) => !prev)}
                  className={`px-2 py-0.5 text-[11px] font-semibold border transition-colors cursor-pointer ${
                    showAllPickerItems
                      ? 'bg-[#17B34B] text-white border-[#17B34B]'
                      : 'bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 border-black/15 dark:border-white/15 hover:border-[#17B34B]'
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
                    className="text-[#17B34B] font-semibold hover:underline cursor-pointer"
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
                    : getItemPriceForTier(it, priceTier);
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => addItemLine(it.id)}
                    className="text-right p-2.5 bg-slate-50 dark:bg-zinc-800 hover:bg-[#17B34B]/10 dark:hover:bg-[#17B34B]/20 border border-black/10 dark:border-white/10 transition-colors cursor-pointer"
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
                    <th className="py-2.5 px-2 w-24">الخصم %</th>
                    <th className="py-2.5 px-3 text-left">الصافي</th>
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
                          type="text"
                          inputMode="decimal"
                          dir="ltr"
                          placeholder="1"
                          value={qtyDrafts[line.itemId] ?? String(line.qty)}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setQtyDrafts((prev) => ({ ...prev, [line.itemId]: raw }));
                            const parsed = parseDecimalInput(raw);
                            if (parsed !== null && parsed > 0) {
                              updateLine(idx, { qty: roundQty(parsed) });
                            }
                          }}
                          onBlur={() => {
                            const raw = qtyDrafts[line.itemId];
                            if (raw === undefined) return;
                            const parsed = parseDecimalInput(raw);
                            if (parsed !== null && parsed > 0) {
                              updateLine(idx, { qty: roundQty(parsed) });
                            }
                            setQtyDrafts((prev) => {
                              const copy = { ...prev };
                              delete copy[line.itemId];
                              return copy;
                            });
                          }}
                          className="w-20 px-2 py-1 text-sm font-mono-num text-center bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={line.price}
                          onChange={(e) =>
                            updateLine(idx, {
                              price: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-24 px-2 py-1 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="any"
                          value={line.discountPercent ?? 0}
                          onChange={(e) =>
                            updateLine(idx, {
                              discountPercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-20 px-2 py-1 text-sm font-mono-num text-center bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-[#00A8E8] font-semibold"
                        />
                      </td>
                      <td className="py-2 px-3 font-mono-num text-left">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {formatMoney(line.total, db.settings.currency)}
                        </div>
                        {line.discount > 0 && (
                          <div className="text-[10px] text-slate-500 dark:text-zinc-400 line-through">
                            {formatMoney(line.qty * line.price, db.settings.currency)}
                          </div>
                        )}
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
                step="any"
                value={globalDiscountPct}
                onChange={(e) => setGlobalDiscountPct(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-sm font-mono-num bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={applyGlobalDiscount}
                className="px-3 py-1.5 text-xs font-semibold bg-[#00A8E8] hover:bg-[#0097d1] text-white cursor-pointer"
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
                  <strong className="font-mono-num text-[#00A8E8] mr-1">
                    ({totals.discountPct}%)
                  </strong>
                ) : null}
              </span>
              <span className="font-mono-num text-rose-600 dark:text-rose-400">
                -{formatMoney(totals.discountTotal, db.settings.currency)}
              </span>
            </div>
            {extraSettlementDiscount > 0 && (
              <div className="text-[11px] text-amber-700 dark:text-amber-400 -mt-1.5 flex items-center justify-between">
                <span>شامل خصم تحصيل/تسوية محفوظ</span>
                <span className="font-mono-num">
                  -{formatMoney(extraSettlementDiscount, db.settings.currency)}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-slate-600 dark:text-zinc-400">
              <span>نسبة الضريبة (%)</span>
              <input
                type="number"
                min="0"
                max="100"
                step="any"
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
              <span className="font-mono-num text-lg text-[#17B34B]">
                {formatMoney(totals.netTotal, db.settings.currency)}
              </span>
            </div>

            {lines.length > 0 && (
              <button
                type="button"
                onClick={openInvoicePricingModal}
                className="w-full py-2 text-xs font-bold bg-[#0B878F]/15 hover:bg-[#0B878F]/25 text-[#0B878F] dark:text-[#2ec4b6] border border-[#0B878F]/40 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Calculator className="w-3.5 h-3.5" />
                تسعير الفاتورة بالكامل
              </button>
            )}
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
                    className="text-[11px] font-semibold text-[#17B34B] hover:underline cursor-pointer"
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
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={paidTouched ? paidAmount : totals.netTotal.toFixed(2)}
                onChange={(e) => {
                  setPaidTouched(true);
                  setPaidAmount(e.target.value);
                }}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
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

          {!editingInvoice && docType === 'sale' && (() => {
            const earnedPreview = calcEarnedCoupons(totals.netTotal, couponAmountPerPoint);
            const cleanTech = couponTechName.trim();
            const remainder =
              couponAmountPerPoint > 0
                ? Math.max(0, couponAmountPerPoint - (totals.netTotal % couponAmountPerPoint))
                : 0;
            return (
              <div className="p-3 bg-[#E67E22]/[0.07] dark:bg-amber-500/[0.08] border border-[#E67E22]/35 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                    <Ticket className="w-3.5 h-3.5 text-[#E67E22] shrink-0" />
                    <span>كوبونات الصناعي التلقائية</span>
                  </div>
                  <span className="text-[10px] font-mono-num text-slate-600 dark:text-zinc-300">
                    كل {couponAmountPerPoint.toLocaleString('en-US')} = 1 كوبون
                  </span>
                </div>
                <input
                  type="text"
                  list="sale-invoice-tech-suggestions"
                  value={couponTechName}
                  onChange={(e) => setCouponTechName(e.target.value)}
                  placeholder="اسم الصناعي (يُملأ تلقائياً من حساب العميل)"
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
                />
                <datalist id="sale-invoice-tech-suggestions">
                  {technicianSuggestions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
                {cleanTech ? (
                  earnedPreview > 0 ? (
                    <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                      سينزل تلقائياً عند الحفظ: {formatCouponCount(earnedPreview)} في حساب «{cleanTech}»
                    </div>
                  ) : (
                    <div className="text-[11px] text-amber-800 dark:text-amber-300">
                      {totals.netTotal > 0
                        ? `متبقي ${formatMoney(remainder, db.settings.currency)} للوصول لأول كوبون`
                        : `كل ${formatMoney(couponAmountPerPoint, db.settings.currency)} = 1 كوبون تلقائياً`}
                    </div>
                  )
                ) : (
                  <div className="text-[11px] text-slate-600 dark:text-zinc-400">
                    {earnedPreview > 0
                      ? `الفاتورة تستحق ${formatCouponCount(earnedPreview)} — اكتب اسم الصناعي ليُضاف تلقائياً لحسابه.`
                      : 'اكتب اسم الصناعي أو اختر عميلاً مرتبطاً بصناعي.'}
                  </div>
                )}
              </div>
            );
          })()}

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

            {!editingInvoice && (
              <button
                type="button"
                disabled={lines.length === 0}
                onClick={handlePutInvoiceOnHold}
                className="w-full py-2 text-xs font-bold bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-500/40 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                وضع الفاتورة في الانتظار
              </button>
            )}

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
                      <td className="p-2 text-center font-mono-num">{roundQty(l.qty)}</td>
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
                        المدفوع: {formatMoney(activePrintDoc.paidAmount, db.settings.currency)}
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
                    <td className="py-1 text-center font-mono-num">{roundQty(l.qty)}</td>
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
                <FileSearch className="w-5 h-5 text-[#17B34B]" />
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
                  className="w-full pr-9 pl-3 py-2 text-sm bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white focus:outline-none focus:border-[#17B34B]"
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
                        ? 'bg-[#17B34B] text-white border-[#17B34B]'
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
                        ? 'bg-[#00A8E8] text-white border-[#00A8E8]'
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
                        <div className="text-xs font-mono-num font-bold text-[#17B34B]">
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
                          className="px-3 py-1.5 text-xs font-bold bg-[#17B34B] hover:bg-[#149e42] text-white cursor-pointer"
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
                            className="px-3 py-1.5 text-xs font-semibold bg-[#00A8E8] hover:bg-[#0097d1] text-white cursor-pointer"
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

      {/* Quick Add Customer / Supplier Modal */}
      {showQuickAddAccount && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowQuickAddAccount(false);
          }}
        >
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#17B34B]" />
                {meta.accountRole === 'customer' ? 'إضافة عميل جديد' : 'إضافة مورد جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setShowQuickAddAccount(false)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {quickAccError && (
              <div className="bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                {quickAccError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const cleanName = quickAccName.trim();
                if (!cleanName) {
                  setQuickAccError(
                    meta.accountRole === 'customer'
                      ? 'يرجى كتابة اسم العميل.'
                      : 'يرجى كتابة اسم المورد.'
                  );
                  return;
                }
                const existingAcc = findDuplicateAccount(db.accounts, meta.accountRole, cleanName);
                if (existingAcc) {
                  setAccountId(existingAcc.id);
                  if (meta.accountRole === 'customer') {
                    setPriceTier(existingAcc.priceTier || 'retail');
                    if (docType === 'sale') {
                      setCouponTechName(existingAcc.technicianName || quickAccTechnician.trim() || '');
                    }
                  }
                  if (
                    (quickAccPhone.trim() && (!existingAcc.phone || existingAcc.phone === '-')) ||
                    (quickAccAddress.trim() && !existingAcc.address) ||
                    (meta.accountRole === 'customer' &&
                      quickAccTechnician.trim() &&
                      !existingAcc.technicianName)
                  ) {
                    onUpdateDb((prev) => ({
                      ...prev,
                      accounts: prev.accounts.map((a) =>
                        a.id === existingAcc.id
                          ? {
                              ...a,
                              phone:
                                (!a.phone || a.phone === '-') && quickAccPhone.trim()
                                  ? quickAccPhone.trim()
                                  : a.phone,
                              address: a.address || quickAccAddress.trim(),
                              technicianName:
                                meta.accountRole === 'customer'
                                  ? a.technicianName || quickAccTechnician.trim() || undefined
                                  : a.technicianName,
                            }
                          : a
                      ),
                    }));
                  }
                  setShowQuickAddAccount(false);
                  setImportStatus(
                    `${meta.accountRole === 'customer' ? 'العميل' : 'المورد'} "${existingAcc.name}" موجود بالفعل — تم اختياره مباشرة لمنع التكرار.`
                  );
                  setTimeout(() => setImportStatus(''), 4500);
                  return;
                }
                const newAcc: Account = {
                  id: buildCanonicalAccountId(meta.accountRole, cleanName),
                  name: cleanName,
                  type: meta.accountRole,
                  phone: quickAccPhone.trim() || '-',
                  address: quickAccAddress.trim(),
                  openingBalance: 0,
                  balance: 0,
                  notes: '',
                  priceTier: meta.accountRole === 'customer' ? quickAccPriceTier : 'retail',
                  technicianName:
                    meta.accountRole === 'customer'
                      ? quickAccTechnician.trim() || undefined
                      : undefined,
                  createdAt: todayISO(),
                };
                onUpdateDb((prev) => ({
                  ...prev,
                  accounts: prev.accounts.some((a) => a.id === newAcc.id)
                    ? prev.accounts
                    : [newAcc, ...prev.accounts],
                }));
                setAccountId(newAcc.id);
                if (meta.accountRole === 'customer') {
                  setPriceTier(newAcc.priceTier || 'retail');
                  if (docType === 'sale') {
                    setCouponTechName(newAcc.technicianName || '');
                  }
                }
                setShowQuickAddAccount(false);
                setImportStatus(
                  meta.accountRole === 'customer'
                    ? `تم إضافة العميل "${cleanName}" واختياره في الفاتورة.`
                    : `تم إضافة المورد "${cleanName}" واختياره في الفاتورة.`
                );
                setTimeout(() => setImportStatus(''), 4000);
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  {meta.accountRole === 'customer' ? 'اسم العميل *' : 'اسم المورد *'}
                </label>
                <input
                  type="text"
                  autoFocus
                  value={quickAccName}
                  onChange={(e) => {
                    setQuickAccName(e.target.value);
                    if (quickAccError) setQuickAccError('');
                  }}
                  placeholder={
                    meta.accountRole === 'customer'
                      ? 'اكتب اسم العميل...'
                      : 'اكتب اسم المورد...'
                  }
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#17B34B]"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    رقم الهاتف (اختياري)
                  </label>
                  <input
                    type="text"
                    value={quickAccPhone}
                    onChange={(e) => setQuickAccPhone(e.target.value)}
                    placeholder="01xxxxxxxxx"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#17B34B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    العنوان (اختياري)
                  </label>
                  <input
                    type="text"
                    value={quickAccAddress}
                    onChange={(e) => setQuickAccAddress(e.target.value)}
                    placeholder="العنوان..."
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#17B34B]"
                  />
                </div>
              </div>

              {meta.accountRole === 'customer' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                      اسم الصناعي (اختياري)
                    </label>
                    <input
                      type="text"
                      value={quickAccTechnician}
                      onChange={(e) => setQuickAccTechnician(e.target.value)}
                      placeholder="مثال: الأسطى محمد أحمد"
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#E67E22]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                      فئة السعر الافتراضية
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(['retail', 'semi_wholesale', 'wholesale'] as PriceTier[]).map((tier) => (
                        <button
                          key={tier}
                          type="button"
                          onClick={() => setQuickAccPriceTier(tier)}
                          className={`py-1.5 text-xs font-semibold border cursor-pointer ${
                            quickAccPriceTier === tier
                              ? 'bg-[#0B878F] text-white border-[#0B878F]'
                              : 'bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-black/10 dark:border-white/10'
                          }`}
                        >
                          {getPriceTierLabel(tier)}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-black/10 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setShowQuickAddAccount(false)}
                  className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-bold bg-[#17B34B] hover:bg-[#149e42] text-white cursor-pointer"
                >
                  حفظ واختيار في الفاتورة
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Invoice Pricing Modal (تسعير الفاتورة) */}
      {showPricingModal && (
        <div
          className="no-print fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPricingModal(false);
          }}
        >
          <div className="w-full max-w-xl max-h-[92vh] overflow-y-auto bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <Calculator className="w-5 h-5 text-[#0B878F] dark:text-[#2ec4b6]" />
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    تسعير الفاتورة
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    {lines.length} صنف · الصافي الحالي:{' '}
                    <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                      {formatMoney(totals.netTotal, db.settings.currency)}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPricingModal(false)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Admin-only Cost & Profit Margin Summary */}
            {!isRestricted && meta.accountRole === 'customer' && (
              <div className="grid grid-cols-3 gap-2.5 bg-slate-50 dark:bg-zinc-800/80 border border-black/10 dark:border-white/10 p-3 text-center">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400">إجمالي التكلفة</div>
                  <div className="text-sm font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
                    {formatMoney(totals.totalCost, db.settings.currency)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400">صافي الربح</div>
                  <div
                    className={`text-sm font-bold font-mono-num mt-0.5 ${
                      totals.estimatedProfit >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatMoney(totals.estimatedProfit, db.settings.currency)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400">هامش الربح</div>
                  <div
                    className={`text-sm font-bold font-mono-num mt-0.5 ${
                      totals.profitMarginPct >= 0
                        ? 'text-[#00A8E8]'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {totals.profitMarginPct}%
                  </div>
                </div>
              </div>
            )}

            {/* Price Tier Quick Switch */}
            {meta.accountRole === 'customer' && (
              <div className="space-y-2 border border-black/10 dark:border-white/10 p-3">
                <div className="text-xs font-bold text-slate-800 dark:text-zinc-100">
                  1) إعادة تسعير كل الأصناف حسب فئة السعر
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['retail', 'semi_wholesale', 'wholesale'] as PriceTier[]).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => applyPricingTierToLines(tier)}
                      className={`py-2 text-xs font-bold border cursor-pointer ${
                        priceTier === tier
                          ? 'bg-[#0B878F] text-white border-[#0B878F]'
                          : 'bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-black/10 dark:border-white/10 hover:border-[#0B878F]'
                      }`}
                    >
                      {getPriceTierLabel(tier)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Uniform Discount % */}
            <div className="space-y-2 border border-black/10 dark:border-white/10 p-3">
              <label className="block text-xs font-bold text-slate-800 dark:text-zinc-100">
                2) تطبيق نسبة خصم موحدة على جميع الأصناف (%)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  value={pricingUniformDiscPct}
                  onChange={(e) => setPricingUniformDiscPct(e.target.value)}
                  className="flex-1 px-3 py-1.5 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={applyPricingUniformDiscount}
                  className="px-4 py-1.5 text-xs font-bold bg-[#00A8E8] hover:bg-[#0097d1] text-white cursor-pointer"
                >
                  تطبيق الخصم
                </button>
              </div>
            </div>

            {/* Target Net Total */}
            <div className="space-y-2 border border-black/10 dark:border-white/10 p-3">
              <label className="block text-xs font-bold text-slate-800 dark:text-zinc-100">
                3) تحديد صافي فاتورة مستهدف ({db.settings.currency})
              </label>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                اكتب المبلغ النهائي المطلوب للعميل وسيتم توزيع الخصم أو تعديل الأسعار تلقائياً للوصول إليه.
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={pricingTargetNet}
                  onChange={(e) => setPricingTargetNet(e.target.value)}
                  placeholder="مثال: 1500"
                  className="flex-1 px-3 py-1.5 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={applyPricingTargetNetTotal}
                  className="px-4 py-1.5 text-xs font-bold bg-[#17B34B] hover:bg-[#149e42] text-white cursor-pointer"
                >
                  ضبط الإجمالي
                </button>
              </div>
            </div>

            {/* Percentage Increase / Decrease on unit prices */}
            <div className="space-y-2 border border-black/10 dark:border-white/10 p-3">
              <label className="block text-xs font-bold text-slate-800 dark:text-zinc-100">
                4) زيادة أو تخفيض أسعار الأصناف بنسبة (%)
              </label>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                استخدم رقماً موجباً للزيادة (مثلاً 10) أو سالباً للتخفيض (مثلاً -5).
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="any"
                  dir="ltr"
                  value={pricingPriceAdjPct}
                  onChange={(e) => setPricingPriceAdjPct(e.target.value)}
                  placeholder="+10 أو -5"
                  className="flex-1 px-3 py-1.5 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={applyPricingPercentAdjust}
                  className="px-4 py-1.5 text-xs font-bold bg-[#E67E22] hover:bg-[#cf6d17] text-white cursor-pointer"
                >
                  تعديل الأسعار
                </button>
              </div>
            </div>

            {/* Admin-only Cost + Markup Pricing */}
            {!isRestricted && meta.accountRole === 'customer' && (
              <div className="space-y-2 border border-emerald-500/30 bg-emerald-500/5 p-3">
                <label className="block text-xs font-bold text-emerald-800 dark:text-emerald-300">
                  5) تسعير من التكلفة + نسبة ربح (%) — خاص بالمدير
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="any"
                    dir="ltr"
                    value={pricingCostMarkupPct}
                    onChange={(e) => setPricingCostMarkupPct(e.target.value)}
                    placeholder="20"
                    className="flex-1 px-3 py-1.5 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={applyPricingFromCostMarkup}
                    className="px-4 py-1.5 text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer"
                  >
                    تسعير من التكلفة
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-black/10 dark:border-white/10">
              <button
                type="button"
                onClick={applyPricingResetToCatalog}
                className="px-3 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                استعادة أسعار الكتالوج
              </button>
              <button
                type="button"
                onClick={() => setShowPricingModal(false)}
                className="px-5 py-2 text-xs font-bold bg-[#0B878F] hover:bg-[#09757c] text-white cursor-pointer"
              >
                تم وإغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Held / Pending Invoices Modal (الفواتير في الانتظار) */}
      {showHeldModal && (
        <div
          className="no-print fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowHeldModal(false);
          }}
        >
          <div className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15">
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-black/10 dark:border-white/10">
              <div className="flex items-center gap-2">
                <Clock className="w-5 h-5 text-amber-500" />
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    الفواتير في الانتظار ({heldInvoices.length})
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    اختر أي فاتورة لاستكمالها — وإذا كان لديك أصناف حالية سيتم حفظها تلقائياً في الانتظار.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowHeldModal(false)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {heldInvoices.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <PauseCircle className="w-10 h-10 mx-auto text-slate-400" />
                  <p className="text-sm text-slate-500 dark:text-zinc-400">
                    لا توجد فواتير في الانتظار حالياً.
                  </p>
                </div>
              ) : (
                heldInvoices.map((held) => {
                  const heldMeta = getDocTypeMeta(held.docType);
                  const previewItems = held.lines
                    .slice(0, 3)
                    .map((l) => l.itemName)
                    .join('، ');
                  const isConfirmingDel = confirmDeleteHeldId === held.id;
                  return (
                    <div
                      key={held.id}
                      className="border border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/70 p-3.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-white px-2 py-0.5 bg-amber-600">
                            {heldMeta.title}
                          </span>
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {held.accountName}
                          </span>
                          <span className="text-[11px] font-mono-num text-slate-500 dark:text-zinc-400">
                            {held.lines.length} صنف
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 dark:text-zinc-300 truncate">
                          {previewItems}
                          {held.lines.length > 3 ? ` (+${held.lines.length - 3})` : ''}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-zinc-400 font-mono-num">
                          <span>
                            {new Date(held.savedAt).toLocaleString('ar-EG', {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </span>
                          {held.notes && <span className="font-sans">ملاحظة: {held.notes}</span>}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <div className="text-left ml-1">
                          <div className="text-[10px] text-slate-500 dark:text-zinc-400">الصافي</div>
                          <div className="text-sm font-bold font-mono-num text-emerald-700 dark:text-emerald-400">
                            {formatMoney(held.netTotal, db.settings.currency)}
                          </div>
                        </div>

                        {held.docType === docType && (
                          <button
                            type="button"
                            onClick={() => handleRestoreHeldInvoice(held)}
                            className="px-3 py-1.5 text-xs font-bold bg-[#17B34B] hover:bg-[#149e42] text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                            استرجاع
                          </button>
                        )}

                        {isConfirmingDel ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteHeldInvoice(held.id)}
                              className="px-2.5 py-1.5 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                            >
                              تأكيد
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteHeldId(null)}
                              className="px-2 py-1.5 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-600 dark:text-zinc-300 cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteHeldId(held.id)}
                            title="حذف من الانتظار"
                            className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-5 py-3 border-t border-black/10 dark:border-white/10 flex justify-end">
              <button
                type="button"
                onClick={() => setShowHeldModal(false)}
                className="px-4 py-1.5 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
