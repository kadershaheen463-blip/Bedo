import {
  Account,
  AccountType,
  CompanySettings,
  ErpDatabase,
  HeldInvoice,
  InstallmentPlan,
  InventoryItem,
  InvoiceDocType,
  InvoiceDocument,
  PriceTier,
  StaffUser,
  TechnicianCoupon,
  ThemePreset,
  TreasuryAccount,
  TreasuryVoucher,
  UserRole,
  Warehouse,
  WarehouseOperation,
} from '../types/erp';

const STORAGE_KEY = 'sahl_erp_db_v1';
const ACTIVE_WORKSPACE_KEY = 'shaheen_active_workspace_v1';
const THEME_KEY = 'sahl_erp_theme_v1';
export const DEFAULT_OWNER_WORKSPACE_ID = 'shaheen_main';

export function getDbStorageKey(workspaceId?: string): string {
  const ws = workspaceId || DEFAULT_OWNER_WORKSPACE_ID;
  return ws === DEFAULT_OWNER_WORKSPACE_ID ? STORAGE_KEY : `${STORAGE_KEY}:${ws}`;
}

export function loadSavedWorkspaceId(): string {
  try {
    const saved = localStorage.getItem(ACTIVE_WORKSPACE_KEY);
    if (saved && /^[a-zA-Z0-9_\-]{1,128}$/.test(saved)) return saved;
  } catch {
    // ignore
  }
  return DEFAULT_OWNER_WORKSPACE_ID;
}

export function saveActiveWorkspaceId(workspaceId: string): void {
  try {
    if (workspaceId && /^[a-zA-Z0-9_\-]{1,128}$/.test(workspaceId)) {
      localStorage.setItem(ACTIVE_WORKSPACE_KEY, workspaceId);
    }
  } catch {
    // ignore
  }
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function roundQty(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000) / 1000;
}

export function parseDecimalInput(raw: string): number | null {
  const normalized = raw
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/,/g, '.')
    .replace(/٬/g, '')
    .trim();
  if (!normalized || normalized === '.' || normalized === '-' || normalized === '-.') {
    return null;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

export function getTotalItemStock(item: InventoryItem): number {
  return roundQty(Object.values(item.stocks).reduce((acc, qty) => acc + (Number(qty) || 0), 0));
}

export function getPriceTierLabel(tier?: PriceTier): string {
  switch (tier) {
    case 'wholesale':
      return 'جملة';
    case 'semi_wholesale':
      return 'نصف جملة';
    default:
      return 'قطاعي';
  }
}

export function getItemPriceForTier(item: InventoryItem, tier: PriceTier): number {
  if (tier === 'wholesale' && (item.wholesalePrice ?? 0) > 0) {
    return item.wholesalePrice as number;
  }
  if (tier === 'semi_wholesale' && (item.semiWholesalePrice ?? 0) > 0) {
    return item.semiWholesalePrice as number;
  }
  return item.salePrice;
}

export function getRoleLabel(role: UserRole): string {
  switch (role) {
    case 'admin':
      return 'صاحب العمل / مدير النظام';
    case 'cashier':
      return 'كاشير ومبيعات';
    case 'warehouse':
      return 'أمين مخزن';
  }
}

export function createSeedDatabase(): ErpDatabase {
  const today = todayISO();

  // Clean first-run database: structural defaults only, with no demo items,
  // accounts, invoices, vouchers, installments, or opening balances. A new
  // downloader/workspace starts empty and adds their own data.
  return {
    settings: {
      companyName: 'صقر',
      licensedTo: 'صقر',
      userName: 'مدير النظام',
      activeUserId: 'usr_admin',
      currency: 'ج.م',
      defaultTaxRate: 0,
      phone: '',
      address: '',
      invoiceFooter: 'شكراً لتعاملكم معنا — البضاعة المباعة ترد وتستبدل خلال 14 يوماً وفق الشروط.',
      openingCashBalance: 0,
    },
    users: [{ id: 'usr_admin', name: 'مدير النظام', role: 'admin', pin: '0000' }],
    treasuryAccounts: [
      { id: 'trs_cash', name: 'الخزينة الرئيسية (نقدي)', kind: 'cash', openingBalance: 0 },
      { id: 'trs_wallet', name: 'محفظة إلكترونية / إنستاباي', kind: 'wallet', openingBalance: 0 },
      { id: 'trs_bank', name: 'حساب البنك / ماكينة فيزا', kind: 'bank', openingBalance: 0 },
    ],
    warehouses: [{ id: 'wh_main', name: 'المخزن الرئيسي', location: 'الفرع الرئيسي' }],
    items: [],
    accounts: [
      {
        id: 'acc_cash_cust',
        name: 'عميل نقدي',
        type: 'customer',
        phone: '-',
        address: 'مبيعات مباشرة',
        openingBalance: 0,
        balance: 0,
        notes: 'الحساب الافتراضي للمبيعات النقدية السريعة',
        createdAt: today,
      },
    ],
    invoices: [],
    vouchers: [],
    warehouseOps: [],
    installmentPlans: [],
    coupons: [],
  };
}

export function loadDatabase(workspaceId?: string): ErpDatabase {
  const storageKey = getDbStorageKey(workspaceId);
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) {
      const clean = createSeedDatabase();
      localStorage.setItem(storageKey, JSON.stringify(clean));
      return clean;
    }
    const parsed = JSON.parse(raw) as Partial<ErpDatabase>;
    const fallback = createSeedDatabase();
    const mergedSettings = { ...fallback.settings, ...(parsed.settings ?? {}) };
    if (storageKey === STORAGE_KEY) {
      if (mergedSettings.companyName === 'اسم المشروع') {
        mergedSettings.companyName = 'صقر';
      }
      if (mergedSettings.licensedTo === 'JUSTAGAIN') {
        mergedSettings.licensedTo = 'صقر';
      }
    }
    const treasuryAccounts = parsed.treasuryAccounts?.length
      ? parsed.treasuryAccounts
      : fallback.treasuryAccounts.map((t, i) =>
          i === 0 ? { ...t, openingBalance: mergedSettings.openingCashBalance } : t
        );

    // Existing saved data is preserved exactly as-is. Missing collections
    // stay empty: demo items/catalogs are never injected into any workspace,
    // so deleting items stays deleted and new workspaces start clean.
    return {
      settings: mergedSettings,
      users: parsed.users?.length ? parsed.users : fallback.users,
      treasuryAccounts,
      warehouses: parsed.warehouses?.length ? parsed.warehouses : fallback.warehouses,
      items: parsed.items ?? [],
      accounts: parsed.accounts ?? fallback.accounts,
      invoices: parsed.invoices ?? [],
      vouchers: parsed.vouchers ?? [],
      warehouseOps: parsed.warehouseOps ?? [],
      installmentPlans: parsed.installmentPlans ?? [],
      coupons: Array.isArray(parsed.coupons) ? parsed.coupons : [],
    };
  } catch {
    return createSeedDatabase();
  }
}

export function saveDatabase(db: ErpDatabase, workspaceId?: string): void {
  try {
    localStorage.setItem(getDbStorageKey(workspaceId), JSON.stringify(db));
  } catch {
    // ignore storage quota errors silently
  }
}

export function loadTheme(): ThemePreset {
  try {
    const saved = localStorage.getItem(THEME_KEY) as ThemePreset | null;
    if (saved && ['charcoal', 'slate', 'emerald', 'light'].includes(saved)) {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'charcoal';
}

export function saveTheme(theme: ThemePreset): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore
  }
}

export function computeTreasuryAccountBalance(
  db: ErpDatabase,
  treasuryAccountId: string
): number {
  const trs = db.treasuryAccounts.find((t) => t.id === treasuryAccountId);
  const opening = trs ? trs.openingBalance : 0;
  const receipts = db.vouchers
    .filter(
      (v) =>
        v.type === 'receipt' &&
        (v.treasuryAccountId || 'trs_cash') === treasuryAccountId
    )
    .reduce((sum, v) => sum + v.amount, 0);
  const payments = db.vouchers
    .filter(
      (v) =>
        v.type === 'payment' &&
        (v.treasuryAccountId || 'trs_cash') === treasuryAccountId
    )
    .reduce((sum, v) => sum + v.amount, 0);
  return opening + receipts - payments;
}

export function computeTreasuryBalance(db: ErpDatabase): number {
  return db.treasuryAccounts.reduce(
    (sum, t) => sum + computeTreasuryAccountBalance(db, t.id),
    0
  );
}

export function getNextDocNumber(
  db: ErpDatabase,
  prefix: string,
  kind: 'invoice' | 'voucher' | 'op' | 'installment'
): string {
  const defaultBase =
    kind === 'invoice'
      ? 1000
      : kind === 'voucher'
        ? 3000
        : kind === 'op'
          ? 4000
          : 500;

  const existingNumbers: string[] =
    kind === 'invoice'
      ? db.invoices.map((d) => d.number)
      : kind === 'voucher'
        ? db.vouchers.map((v) => v.number)
        : kind === 'op'
          ? db.warehouseOps.map((o) => o.number)
          : db.installmentPlans.map((p) => p.planNumber);

  const prefixPattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`, 'i');
  let maxNum = defaultBase;
  for (const numStr of existingNumbers) {
    const match = prefixPattern.exec(String(numStr || '').trim());
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return `${prefix}-${maxNum + 1}`;
}

export function isVoucherLinkedToInvoice(v: TreasuryVoucher, inv: InvoiceDocument): boolean {
  if (v.linkedInvoiceId) {
    return v.linkedInvoiceId === inv.id;
  }
  if (!inv.number) return false;
  const escaped = inv.number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-zA-Z0-9-])${escaped}(?:$|[^a-zA-Z0-9-])`).test(v.notes || '');
}

export function getDocTypeMeta(docType: InvoiceDocType): {
  title: string;
  prefix: string;
  accountRole: 'customer' | 'supplier';
  accentClass: string;
} {
  switch (docType) {
    case 'sale':
      return {
        title: 'فاتورة بيع',
        prefix: 'S',
        accountRole: 'customer',
        accentClass: 'bg-[#1DB954]',
      };
    case 'purchase':
      return {
        title: 'فاتورة شراء',
        prefix: 'P',
        accountRole: 'supplier',
        accentClass: 'bg-[#D93B2B]',
      };
    case 'sale_return':
      return {
        title: 'مرتجع بيع',
        prefix: 'SR',
        accountRole: 'customer',
        accentClass: 'bg-[#1E3A8A]',
      };
    case 'purchase_return':
      return {
        title: 'مرتجع شراء',
        prefix: 'PR',
        accountRole: 'supplier',
        accentClass: 'bg-[#8F3554]',
      };
    case 'quote':
      return {
        title: 'عرض أسعار',
        prefix: 'Q',
        accountRole: 'customer',
        accentClass: 'bg-[#139E7E]',
      };
  }
}

export function formatMoney(amount: number, currency: string): string {
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount || 0);
  return `${formatted} ${currency}`;
}

export function buildCsvContent(headers: string[], rows: (string | number)[][]): string {
  const escapeCell = (val: string | number) => {
    let str = String(val ?? '');
    // Neutralize spreadsheet formula injection in text cells (OWASP guidance).
    // Numeric cells keep their type, so negative amounts stay numeric.
    if (typeof val === 'string' && /^[\s]*[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return (
    '\uFEFF' +
    [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join(
      '\n'
    )
  );
}

export function exportToCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const csvContent = buildCsvContent(headers, rows);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

export function normalizeSearchText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

function stableHashHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((h1 >>> 0) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function buildCanonicalItemId(name: string): string {
  const norm = normalizeSearchText(name);
  if (!norm) return uid('itm');
  return `itm_k_${stableHashHex(norm)}`;
}

export function buildCanonicalAccountId(type: AccountType, name: string): string {
  const norm = normalizeSearchText(name);
  if (!norm) return uid('acc');
  const prefix = type === 'supplier' ? 's' : 'c';
  return `acc_${prefix}_${stableHashHex(`${type}:${norm}`)}`;
}

export function findDuplicateItem(
  items: InventoryItem[],
  name: string,
  sku: string,
  excludeId?: string
): InventoryItem | undefined {
  const normName = normalizeSearchText(name);
  const normSku = sku.trim().toLowerCase();
  return items.find((it) => {
    if (excludeId && it.id === excludeId) return false;
    if (normName && normalizeSearchText(it.name) === normName) return true;
    if (normSku && it.sku.trim().toLowerCase() === normSku) return true;
    return false;
  });
}

export function findDuplicateAccount(
  accounts: Account[],
  type: AccountType,
  name: string,
  excludeId?: string
): Account | undefined {
  const normName = normalizeSearchText(name);
  if (!normName) return undefined;
  return accounts.find((acc) => {
    if (excludeId && acc.id === excludeId) return false;
    return acc.type === type && normalizeSearchText(acc.name) === normName;
  });
}

export function countDuplicateItems(items: InventoryItem[]): number {
  const seen = new Set<string>();
  let dupes = 0;
  for (const it of items) {
    const key = normalizeSearchText(it.name);
    if (!key) continue;
    if (seen.has(key)) dupes += 1;
    else seen.add(key);
  }
  return dupes;
}

export function countDuplicateAccounts(accounts: Account[]): number {
  const seen = new Set<string>();
  let dupes = 0;
  for (const acc of accounts) {
    const key = `${acc.type}:${normalizeSearchText(acc.name)}`;
    if (!normalizeSearchText(acc.name)) continue;
    if (seen.has(key)) dupes += 1;
    else seen.add(key);
  }
  return dupes;
}

export function deduplicateItemsInDb(db: ErpDatabase): { db: ErpDatabase; mergedCount: number } {
  const groups = new Map<string, InventoryItem[]>();
  for (const it of db.items) {
    const key = normalizeSearchText(it.name) || it.id;
    const list = groups.get(key) || [];
    list.push(it);
    groups.set(key, list);
  }

  const idRemap = new Map<string, string>();
  const keptItems: InventoryItem[] = [];
  let mergedCount = 0;

  const refCounts = new Map<string, number>();
  for (const inv of db.invoices) {
    for (const line of inv.lines) {
      refCounts.set(line.itemId, (refCounts.get(line.itemId) || 0) + 1);
    }
  }
  for (const op of db.warehouseOps) {
    for (const line of op.lines) {
      refCounts.set(line.itemId, (refCounts.get(line.itemId) || 0) + 1);
    }
  }

  for (const list of groups.values()) {
    if (list.length === 1) {
      keptItems.push(list[0]);
      continue;
    }
    const sorted = [...list].sort((a, b) => {
      const ra = refCounts.get(a.id) || 0;
      const rb = refCounts.get(b.id) || 0;
      if (ra !== rb) return rb - ra;
      const aCanon = a.id.startsWith('itm_k_') ? 1 : 0;
      const bCanon = b.id.startsWith('itm_k_') ? 1 : 0;
      if (aCanon !== bCanon) return bCanon - aCanon;
      return a.createdAt.localeCompare(b.createdAt);
    });
    const primary: InventoryItem = { ...sorted[0], stocks: { ...sorted[0].stocks } };
    for (const dup of sorted.slice(1)) {
      idRemap.set(dup.id, primary.id);
      mergedCount += 1;
      for (const [whId, qty] of Object.entries(dup.stocks)) {
        const cur = Number(primary.stocks[whId] ?? 0);
        const nxt = Number(qty ?? 0);
        primary.stocks[whId] = roundQty(Math.max(cur, nxt));
      }
      if (primary.costPrice <= 0 && dup.costPrice > 0) primary.costPrice = dup.costPrice;
      if (primary.salePrice <= 0 && dup.salePrice > 0) primary.salePrice = dup.salePrice;
      if (!primary.semiWholesalePrice && dup.semiWholesalePrice) {
        primary.semiWholesalePrice = dup.semiWholesalePrice;
      }
      if (!primary.wholesalePrice && dup.wholesalePrice) {
        primary.wholesalePrice = dup.wholesalePrice;
      }
      if ((!primary.discountPercent || primary.discountPercent <= 0) && dup.discountPercent) {
        primary.discountPercent = dup.discountPercent;
      }
    }
    keptItems.push(primary);
  }

  if (mergedCount === 0) return { db, mergedCount: 0 };

  const remapItemId = (id: string) => idRemap.get(id) || id;
  return {
    mergedCount,
    db: {
      ...db,
      items: keptItems,
      invoices: db.invoices.map((inv) => ({
        ...inv,
        lines: inv.lines.map((l) =>
          idRemap.has(l.itemId) ? { ...l, itemId: remapItemId(l.itemId) } : l
        ),
      })),
      warehouseOps: db.warehouseOps.map((op) => ({
        ...op,
        lines: op.lines.map((l) =>
          idRemap.has(l.itemId) ? { ...l, itemId: remapItemId(l.itemId) } : l
        ),
      })),
    },
  };
}

export function deduplicateAccountsInDb(db: ErpDatabase): { db: ErpDatabase; mergedCount: number } {
  const groups = new Map<string, Account[]>();
  for (const acc of db.accounts) {
    const norm = normalizeSearchText(acc.name);
    const key = norm ? `${acc.type}:${norm}` : acc.id;
    const list = groups.get(key) || [];
    list.push(acc);
    groups.set(key, list);
  }

  const idRemap = new Map<string, string>();
  const keptAccounts: Account[] = [];
  let mergedCount = 0;

  const refCounts = new Map<string, number>();
  for (const inv of db.invoices) refCounts.set(inv.accountId, (refCounts.get(inv.accountId) || 0) + 1);
  for (const v of db.vouchers) {
    if (v.accountId) refCounts.set(v.accountId, (refCounts.get(v.accountId) || 0) + 1);
  }
  for (const p of db.installmentPlans) {
    refCounts.set(p.customerId, (refCounts.get(p.customerId) || 0) + 1);
  }
  for (const c of db.coupons || []) {
    if (c.customerId) refCounts.set(c.customerId, (refCounts.get(c.customerId) || 0) + 1);
  }

  for (const list of groups.values()) {
    if (list.length === 1) {
      keptAccounts.push(list[0]);
      continue;
    }
    const sorted = [...list].sort((a, b) => {
      if (a.id === 'acc_cash_cust') return -1;
      if (b.id === 'acc_cash_cust') return 1;
      const ra = refCounts.get(a.id) || 0;
      const rb = refCounts.get(b.id) || 0;
      if (ra !== rb) return rb - ra;
      const aCanon = a.id.startsWith('acc_c_') || a.id.startsWith('acc_s_') ? 1 : 0;
      const bCanon = b.id.startsWith('acc_c_') || b.id.startsWith('acc_s_') ? 1 : 0;
      if (aCanon !== bCanon) return bCanon - aCanon;
      return a.createdAt.localeCompare(b.createdAt);
    });
    const primary: Account = { ...sorted[0] };
    for (const dup of sorted.slice(1)) {
      idRemap.set(dup.id, primary.id);
      mergedCount += 1;
      primary.openingBalance = Math.round((primary.openingBalance + dup.openingBalance) * 100) / 100;
      primary.balance = Math.round((primary.balance + dup.balance) * 100) / 100;
      if ((!primary.phone || primary.phone === '-') && dup.phone && dup.phone !== '-') {
        primary.phone = dup.phone;
      }
      if (!primary.address && dup.address) primary.address = dup.address;
      if (!primary.technicianName && dup.technicianName) primary.technicianName = dup.technicianName;
      if (!primary.notes && dup.notes) primary.notes = dup.notes;
      if ((!primary.priceTier || primary.priceTier === 'retail') && dup.priceTier && dup.priceTier !== 'retail') {
        primary.priceTier = dup.priceTier;
      }
    }
    keptAccounts.push(primary);
  }

  if (mergedCount === 0) return { db, mergedCount: 0 };

  const remapAccId = (id: string) => idRemap.get(id) || id;
  return {
    mergedCount,
    db: {
      ...db,
      accounts: keptAccounts,
      invoices: db.invoices.map((inv) =>
        idRemap.has(inv.accountId) ? { ...inv, accountId: remapAccId(inv.accountId) } : inv
      ),
      vouchers: db.vouchers.map((v) =>
        v.accountId && idRemap.has(v.accountId) ? { ...v, accountId: remapAccId(v.accountId) } : v
      ),
      installmentPlans: db.installmentPlans.map((p) =>
        idRemap.has(p.customerId) ? { ...p, customerId: remapAccId(p.customerId) } : p
      ),
      coupons: (db.coupons || []).map((c) =>
        c.customerId && idRemap.has(c.customerId) ? { ...c, customerId: remapAccId(c.customerId) } : c
      ),
    },
  };
}

export function getSearchMatchRank(
  queryNorm: string,
  primaryText: string,
  secondaryTexts: (string | undefined)[] = []
): number {
  if (!queryNorm) return 0;
  const primary = normalizeSearchText(primaryText);
  if (primary.startsWith(queryNorm)) return 0;
  const words = primary.split(' ');
  if (words.some((w) => w.startsWith(queryNorm))) return 1;
  if (primary.includes(queryNorm)) return 2;
  for (const s of secondaryTexts) {
    if (s && normalizeSearchText(s).includes(queryNorm)) return 3;
  }
  return -1;
}

export interface VoucherEditInput {
  amount: number;
  discountAmount: number;
  date: string;
  treasuryAccountId?: string;
  category: string;
  notes: string;
}

export function applyVoucherEdit(
  prev: ErpDatabase,
  original: TreasuryVoucher,
  updates: VoucherEditInput
): ErpDatabase {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const oldAmt = Math.max(0, round2(original.amount || 0));
  const oldDisc = Math.max(0, round2(original.discountAmount || 0));
  const oldTotal = round2(oldAmt + oldDisc);

  const newAmt = Math.max(0, round2(updates.amount || 0));
  const newDisc = original.accountId ? Math.max(0, round2(updates.discountAmount || 0)) : 0;
  const newTotal = round2(newAmt + newDisc);

  const deltaAmt = round2(newAmt - oldAmt);
  const deltaDisc = round2(newDisc - oldDisc);
  const deltaTotal = round2(newTotal - oldTotal);

  const trsAcc =
    prev.treasuryAccounts.find((t) => t.id === updates.treasuryAccountId) ||
    prev.treasuryAccounts.find((t) => t.id === original.treasuryAccountId) ||
    prev.treasuryAccounts[0];

  const updatedVoucher: TreasuryVoucher = {
    ...original,
    amount: newAmt,
    discountAmount: newDisc > 0 ? newDisc : undefined,
    date: updates.date || original.date,
    treasuryAccountId: trsAcc?.id,
    treasuryAccountName: trsAcc?.name,
    category: updates.category.trim() || original.category,
    notes: updates.notes.trim(),
  };

  const nextVouchers = prev.vouchers.map((v) => (v.id === original.id ? updatedVoucher : v));

  const nextAccounts = original.accountId
    ? prev.accounts.map((acc) => {
        if (acc.id !== original.accountId) return acc;
        if (original.type === 'receipt') {
          return {
            ...acc,
            balance:
              acc.type === 'customer'
                ? round2(acc.balance - deltaTotal)
                : round2(acc.balance + deltaTotal),
          };
        }
        return {
          ...acc,
          balance:
            acc.type === 'supplier'
              ? round2(acc.balance - deltaTotal)
              : round2(acc.balance + deltaTotal),
        };
      })
    : prev.accounts;

  const nextInvoices = original.linkedInvoiceId
    ? prev.invoices.map((inv) => {
        if (inv.id !== original.linkedInvoiceId) return inv;
        const nextDiscountTotal = Math.max(0, round2(inv.discountTotal + deltaDisc));
        const nextNetTotal = Math.max(0, round2(inv.netTotal - deltaDisc));
        const nextPaid = Math.max(0, round2(inv.paidAmount + deltaAmt));
        const nextRem = Math.max(0, round2(nextNetTotal - nextPaid));
        return {
          ...inv,
          discountTotal: nextDiscountTotal,
          netTotal: nextNetTotal,
          paidAmount: nextPaid,
          remainingAmount: nextRem,
        };
      })
    : prev.invoices;

  return {
    ...prev,
    vouchers: nextVouchers,
    accounts: nextAccounts,
    invoices: nextInvoices,
  };
}

export function normalizeWhatsAppSharePhone(raw?: string): string {
  if (!raw) return '';
  let digits = raw
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^01[0125]\d{8}$/.test(digits)) {
    digits = `2${digits}`;
  } else if (/^1[0125]\d{8}$/.test(digits)) {
    digits = `20${digits}`;
  }
  return digits.length >= 8 ? digits : '';
}

export function buildWhatsAppShareUrl(phone: string | undefined, message: string): string {
  const digits = normalizeWhatsAppSharePhone(phone);
  const encoded = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function formatInvoiceWhatsAppMessage(
  inv: InvoiceDocument,
  companyName: string,
  currency: string,
  accountBalance?: number
): string {
  const meta = getDocTypeMeta(inv.docType);
  const header = [
    `*${companyName}*`,
    `${meta.title} رقم: ${inv.number}`,
    `التاريخ: ${inv.date}`,
    `${meta.accountRole === 'customer' ? 'العميل' : 'المورد'}: ${inv.accountName}`,
  ];

  const itemLines = inv.lines.slice(0, 25).map((l, idx) => {
    const qty = roundQty(l.qty);
    const gross = Math.round(l.qty * l.price * 100) / 100;
    return `${idx + 1}. ${l.itemName} (${qty} × ${l.price} = ${formatMoney(gross, currency)})`;
  });
  if (inv.lines.length > 25) {
    itemLines.push(`... وعدد ${inv.lines.length - 25} أصناف أخرى`);
  }

  const summary: string[] = [];
  if (inv.discountTotal > 0 || inv.taxAmount > 0) {
    summary.push(`المجموع قبل الخصم: ${formatMoney(inv.subtotal, currency)}`);
  }
  if (inv.discountTotal > 0) {
    summary.push(`الخصم: -${formatMoney(inv.discountTotal, currency)}`);
  }
  if (inv.taxAmount > 0) {
    summary.push(`الضريبة (${inv.taxRate}%): ${formatMoney(inv.taxAmount, currency)}`);
  }
  summary.push(`*الصافي: ${formatMoney(inv.netTotal, currency)}*`);
  if (inv.docType !== 'quote') {
    summary.push(`المدفوع: ${formatMoney(inv.paidAmount, currency)}`);
    summary.push(`المتبقي من الفاتورة: ${formatMoney(inv.remainingAmount, currency)}`);
  }
  if (typeof accountBalance === 'number' && Math.abs(accountBalance) > 0.009) {
    const absBal = formatMoney(Math.abs(accountBalance), currency);
    if (meta.accountRole === 'customer') {
      summary.push(
        accountBalance > 0
          ? `إجمالي الرصيد المستحق على الحساب: ${absBal}`
          : `رصيد دائن لصالح العميل: ${absBal}`
      );
    } else {
      summary.push(
        accountBalance > 0
          ? `إجمالي المستحق للمورد: ${absBal}`
          : `رصيد لنا لدى المورد: ${absBal}`
      );
    }
  }
  if (inv.notes) {
    summary.push(`ملاحظات: ${inv.notes}`);
  }

  return [...header, '', 'الأصناف:', ...itemLines, '', ...summary, '', 'شكراً لتعاملكم معنا.'].join('\n');
}

export function formatAccountWhatsAppMessage(
  account: Account,
  companyName: string,
  currency: string,
  statement?: {
    periodLabel?: string;
    totalIncrease: number;
    totalDecrease: number;
    closingBalance: number;
    recentLines?: string[];
  }
): string {
  const isCustomer = account.type === 'customer';
  const bal = statement ? statement.closingBalance : account.balance;
  const absBal = formatMoney(Math.abs(bal), currency);

  const lines = [
    `*${companyName}*`,
    `تحية طيبة، ${account.name}`,
    statement ? `ملخص كشف الحساب${statement.periodLabel ? ` (${statement.periodLabel})` : ''}:` : 'ملخص رصيد الحساب الحالي:',
  ];

  if (statement) {
    lines.push(`إجمالي ${isCustomer ? 'الفواتير/المدين' : 'المشتريات/المستحق'}: ${formatMoney(statement.totalIncrease, currency)}`);
    lines.push(`إجمالي ${isCustomer ? 'التحصيلات/المرتجعات' : 'المدفوعات/المرتجعات'}: ${formatMoney(statement.totalDecrease, currency)}`);
  }

  if (Math.abs(bal) <= 0.009) {
    lines.push('*الرصيد الحالي: خالص (0)*');
  } else if (isCustomer) {
    lines.push(bal > 0 ? `*المبلغ المستحق على الحساب: ${absBal}*` : `*رصيد دائن لصالحكم: ${absBal}*`);
  } else {
    lines.push(bal > 0 ? `*المبلغ المستحق لحسابكم: ${absBal}*` : `*رصيد لنا لديكم: ${absBal}*`);
  }

  if (statement?.recentLines && statement.recentLines.length > 0) {
    lines.push('', 'آخر الحركات:', ...statement.recentLines);
  }

  lines.push('', 'شكراً لتعاملكم معنا.');
  return lines.join('\n');
}

export function formatInstallmentWhatsAppMessage(
  plan: InstallmentPlan,
  companyName: string,
  currency: string
): string {
  const paidCount = plan.installments.filter((e) => e.paid).length;
  const remaining = plan.installments
    .filter((e) => !e.paid)
    .reduce((s, e) => s + e.amount, 0);
  const nextDue = plan.installments.find((e) => !e.paid);

  const lines = [
    `*${companyName}*`,
    `تحية طيبة، ${plan.customerName}`,
    `متابعة خطة التقسيط رقم: ${plan.planNumber}`,
    `الأقساط المسددة: ${paidCount} من ${plan.months}`,
    `إجمالي المتبقي: ${formatMoney(remaining, currency)}`,
  ];

  if (nextDue) {
    lines.push(
      '',
      `*القسط القادم (#${nextDue.index}): ${formatMoney(nextDue.amount, currency)}*`,
      `تاريخ الاستحقاق: ${nextDue.dueDate}`
    );
  } else {
    lines.push('', '*تم سداد جميع الأقساط بنجاح، شكراً لالتزامكم.*');
  }

  return lines.join('\n');
}

export function formatCouponCount(count: number): string {
  const safe = Number.isFinite(count) ? count : 0;
  const formatted = Number.isInteger(safe)
    ? safe.toLocaleString('en-US')
    : safe.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return `${formatted} كوبون`;
}

export function formatCouponWhatsAppMessage(
  coupon: TechnicianCoupon,
  companyName: string,
  _currency?: string
): string {
  const statusText = coupon.status === 'paid' ? 'تم صرف الكوبون بنجاح' : 'كوبون مسجل وجاهز للصرف';
  const lines = [
    `*${companyName}*`,
    `تحية طيبة يا أستاذ ${coupon.technicianName}`,
    `*${statusText}*`,
    `رقم/كود الكوبون: ${coupon.code}`,
    `عدد الكوبون: *${formatCouponCount(coupon.amount)}*`,
  ];
  if (coupon.customerName) {
    lines.push(`العميل: ${coupon.customerName}`);
  }
  if (coupon.invoiceNumber) {
    lines.push(`رقم الفاتورة: ${coupon.invoiceNumber}`);
  }
  lines.push(`تاريخ التسجيل: ${coupon.date}`);
  if (coupon.status === 'paid' && coupon.paidDate) {
    lines.push(`تاريخ الصرف: ${coupon.paidDate}`);
  }
  if (coupon.notes) {
    lines.push(`ملاحظات: ${coupon.notes}`);
  }
  lines.push('', 'شكراً لتعاونكم معنا.');
  return lines.join('\n');
}

const HELD_INVOICES_KEY = 'shaheen_held_invoices_v1';
export const HELD_INVOICES_EVENT = 'shaheen-held-invoices-updated';

function getHeldInvoicesStorageKey(workspaceId?: string): string {
  const ws = workspaceId || DEFAULT_OWNER_WORKSPACE_ID;
  return ws === DEFAULT_OWNER_WORKSPACE_ID ? HELD_INVOICES_KEY : `${HELD_INVOICES_KEY}:${ws}`;
}

export function loadHeldInvoices(workspaceId?: string): HeldInvoice[] {
  try {
    const raw = localStorage.getItem(getHeldInvoicesStorageKey(workspaceId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HeldInvoice[]) : [];
  } catch {
    return [];
  }
}

export function saveHeldInvoices(workspaceId: string | undefined, list: HeldInvoice[]): void {
  try {
    localStorage.setItem(getHeldInvoicesStorageKey(workspaceId), JSON.stringify(list));
    window.dispatchEvent(new CustomEvent(HELD_INVOICES_EVENT));
  } catch {
    // ignore quota errors
  }
}

export const DEFAULT_COUPON_AMOUNT_PER_POINT = 1000;
const COUPON_RULE_KEY = 'shaheen_coupon_rule_v1';
export const COUPON_RULE_EVENT = 'shaheen-coupon-rule-updated';

function getCouponRuleStorageKey(workspaceId?: string): string {
  const ws = workspaceId || DEFAULT_OWNER_WORKSPACE_ID;
  return ws === DEFAULT_OWNER_WORKSPACE_ID ? COUPON_RULE_KEY : `${COUPON_RULE_KEY}:${ws}`;
}

export function loadCouponAmountPerPoint(workspaceId?: string): number {
  try {
    const raw = localStorage.getItem(getCouponRuleStorageKey(workspaceId));
    if (!raw) return DEFAULT_COUPON_AMOUNT_PER_POINT;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : DEFAULT_COUPON_AMOUNT_PER_POINT;
  } catch {
    return DEFAULT_COUPON_AMOUNT_PER_POINT;
  }
}

export function saveCouponAmountPerPoint(workspaceId: string | undefined, amount: number): void {
  const safe =
    Number.isFinite(amount) && amount > 0
      ? Math.round(amount * 100) / 100
      : DEFAULT_COUPON_AMOUNT_PER_POINT;
  try {
    localStorage.setItem(getCouponRuleStorageKey(workspaceId), String(safe));
    window.dispatchEvent(new CustomEvent(COUPON_RULE_EVENT));
  } catch {
    // ignore quota errors
  }
}

export function calcEarnedCoupons(netTotal: number, amountPerCoupon: number): number {
  if (!Number.isFinite(netTotal) || !Number.isFinite(amountPerCoupon) || amountPerCoupon <= 0) {
    return 0;
  }
  return Math.max(0, Math.floor((netTotal + 1e-9) / amountPerCoupon));
}

export function getNextCouponCode(coupons: TechnicianCoupon[]): string {
  let maxNum = 1000;
  for (const c of coupons) {
    const match = c.code.match(/(\d+)$/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `CPN-${maxNum + 1}`;
}
