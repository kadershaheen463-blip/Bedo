import { User } from 'firebase/auth';
import {
  DocumentData,
  Timestamp,
  Unsubscribe,
  UpdateData,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { createSeedDatabase, todayISO } from '../store/erpStore';
import {
  CommittedQueueSnapshot,
  SyncCollectionKey,
  clearPendingSyncQueue,
  getPendingSyncCount,
  loadPendingSyncQueue,
  removeSyncedEntries,
} from './offlineSyncQueue';
import {
  Account,
  CompanySettings,
  ErpDatabase,
  InstallmentPlan,
  InventoryItem,
  InvoiceDocument,
  StaffUser,
  TechnicianCoupon,
  TreasuryAccount,
  TreasuryVoucher,
  UserRole,
  Warehouse,
  WarehouseOperation,
} from '../types/erp';

export const WORKSPACE_ID = 'shaheen_main';
export const BOOTSTRAPPED_ADMIN_EMAIL = 'kadershaheen463@gmail.com';

export interface CloudMember {
  uid: string;
  displayName: string;
  role: UserRole;
  staffId: string;
}

export interface CloudJoinRequest {
  uid: string;
  displayName: string;
  requestedRole: 'cashier' | 'warehouse';
  status: 'pending';
}

interface DocMetadata {
  createdAt?: Timestamp;
  createdByUid?: string;
  ownerEmail?: string;
}

// Tracks server timestamps & original creators per path so updates preserve immutable fields
const docMetaStore = new Map<string, DocMetadata>();

function metaKey(col: string, id: string): string {
  return `${col}:${id}`;
}

export function sanitizeFirestoreId(rawId: string, fallbackPrefix = 'doc'): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, 128);
  return cleaned || `${fallbackPrefix}_${Date.now().toString(36)}`;
}

function clip(val: unknown, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

function clipNonEmpty(val: unknown, fallback: string, maxLen: number): string {
  const s = String(val ?? '').trim();
  return (s || fallback).slice(0, maxLen);
}

function num(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function isBootstrappedOwnerEmail(user: User | null): boolean {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
  );
}

// ---- Serialization helpers matching firebase-blueprint.json & firestore.rules ----

function serializeStaff(u: StaffUser, isNew: boolean, existingMeta?: DocMetadata) {
  const id = sanitizeFirestoreId(u.id, 'usr');
  return {
    id,
    name: clipNonEmpty(u.name, 'موظف', 100),
    role: (['admin', 'cashier', 'warehouse'].includes(u.role) ? u.role : 'cashier') as UserRole,
    pin: clipNonEmpty(u.pin, '0000', 12),
    createdAt: !isNew && existingMeta?.createdAt ? existingMeta.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function serializeWarehouse(w: Warehouse, isNew: boolean, existingMeta?: DocMetadata) {
  const id = sanitizeFirestoreId(w.id, 'wh');
  return {
    id,
    name: clipNonEmpty(w.name, 'مخزن', 100),
    location: clip(w.location, 160),
    createdAt: !isNew && existingMeta?.createdAt ? existingMeta.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function serializeTreasuryAccount(t: TreasuryAccount, isNew: boolean, existingMeta?: DocMetadata) {
  const id = sanitizeFirestoreId(t.id, 'trs');
  return {
    id,
    name: clipNonEmpty(t.name, 'خزينة', 100),
    kind: (['cash', 'wallet', 'bank'].includes(t.kind) ? t.kind : 'cash') as
      | 'cash'
      | 'wallet'
      | 'bank',
    openingBalance: num(t.openingBalance, 0),
    createdAt: !isNew && existingMeta?.createdAt ? existingMeta.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function serializeItem(it: InventoryItem, isNew: boolean, existingMeta?: DocMetadata) {
  const id = sanitizeFirestoreId(it.id, 'itm');
  const cleanStocks: Record<string, number> = {};
  for (const [k, v] of Object.entries(it.stocks || {}).slice(0, 30)) {
    cleanStocks[sanitizeFirestoreId(k, 'wh')] = num(v, 0);
  }
  return {
    id,
    sku: clipNonEmpty(it.sku, id, 80),
    name: clipNonEmpty(it.name, 'صنف', 160),
    category: clipNonEmpty(it.category, 'عام', 80),
    unit: clipNonEmpty(it.unit, 'قطعة', 40),
    costPrice: num(it.costPrice, 0),
    salePrice: num(it.salePrice, 0),
    semiWholesalePrice: Math.max(0, num(it.semiWholesalePrice, 0)),
    wholesalePrice: Math.max(0, num(it.wholesalePrice, 0)),
    discountPercent: num(it.discountPercent, 0),
    minStock: num(it.minStock, 0),
    stocks: cleanStocks,
    createdDate: clip(it.createdAt || todayISO(), 20),
    createdAt: !isNew && existingMeta?.createdAt ? existingMeta.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function serializeAccount(acc: Account, isNew: boolean, existingMeta?: DocMetadata) {
  const id = sanitizeFirestoreId(acc.id, 'acc');
  return {
    id,
    name: clipNonEmpty(acc.name, 'عميل', 140),
    type: acc.type === 'supplier' ? 'supplier' : 'customer',
    phone: clip(acc.phone, 40),
    address: clip(acc.address, 240),
    openingBalance: num(acc.openingBalance, 0),
    balance: num(acc.balance, 0),
    notes: clip(acc.notes, 500),
    priceTier: (['retail', 'semi_wholesale', 'wholesale'].includes(acc.priceTier || '')
      ? acc.priceTier
      : 'retail') as 'retail' | 'semi_wholesale' | 'wholesale',
    technicianName: clip(acc.technicianName, 120),
    createdDate: clip(acc.createdAt || todayISO(), 20),
    createdAt: !isNew && existingMeta?.createdAt ? existingMeta.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function serializeInvoice(
  inv: InvoiceDocument,
  currentUid: string,
  isNew: boolean,
  existingMeta?: DocMetadata
) {
  const id = sanitizeFirestoreId(inv.id, 'inv');
  const lines = (inv.lines || []).slice(0, 100).map((l) => ({
    itemId: sanitizeFirestoreId(l.itemId, 'itm'),
    sku: clip(l.sku, 80),
    itemName: clipNonEmpty(l.itemName, 'صنف', 160),
    unit: clip(l.unit || 'قطعة', 40),
    qty: num(l.qty, 0),
    price: num(l.price, 0),
    costAtSale: num(l.costAtSale, 0),
    discountPercent: num(l.discountPercent, 0),
    discount: num(l.discount, 0),
    total: num(l.total, 0),
  }));
  return {
    id,
    number: clipNonEmpty(inv.number, 'DOC-1', 40),
    docType: ['sale', 'purchase', 'sale_return', 'purchase_return', 'quote'].includes(inv.docType)
      ? inv.docType
      : 'sale',
    date: clipNonEmpty(inv.date, todayISO(), 20),
    warehouseId: clip(inv.warehouseId, 128),
    warehouseName: clip(inv.warehouseName, 100),
    accountId: clip(inv.accountId, 128),
    accountName: clip(inv.accountName, 140),
    treasuryAccountId: clip(inv.treasuryAccountId, 128),
    treasuryAccountName: clip(inv.treasuryAccountName, 100),
    lines,
    subtotal: num(inv.subtotal, 0),
    discountTotal: num(inv.discountTotal, 0),
    taxRate: num(inv.taxRate, 0),
    taxAmount: num(inv.taxAmount, 0),
    netTotal: num(inv.netTotal, 0),
    paidAmount: num(inv.paidAmount, 0),
    settlementDiscountTotal: num(inv.settlementDiscountTotal, 0),
    remainingAmount: num(inv.remainingAmount, 0),
    notes: clip(inv.notes, 500),
    convertedToSaleId: clip(inv.convertedToSaleId, 128),
    createdByUid: sanitizeFirestoreId(
      !isNew && existingMeta?.createdByUid ? existingMeta.createdByUid : currentUid,
      'usr'
    ),
    createdDate: clip(inv.createdAt || todayISO(), 20),
    createdAt: !isNew && existingMeta?.createdAt ? existingMeta.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function serializeVoucher(
  v: TreasuryVoucher,
  currentUid: string,
  isNew: boolean,
  existingMeta?: DocMetadata
) {
  const id = sanitizeFirestoreId(v.id, 'vch');
  return {
    id,
    number: clipNonEmpty(v.number, 'V-1', 40),
    type: v.type === 'payment' ? 'payment' : 'receipt',
    date: clipNonEmpty(v.date, todayISO(), 20),
    amount: Math.max(0, num(v.amount, 0)),
    discountAmount: Math.max(0, num(v.discountAmount, 0)),
    settlementDiscount: Math.max(0, num(v.settlementDiscount, 0)),
    treasuryAccountId: clip(v.treasuryAccountId, 128),
    treasuryAccountName: clip(v.treasuryAccountName, 100),
    accountId: clip(v.accountId, 128),
    accountName: clip(v.accountName, 140),
    linkedInvoiceId: clip(v.linkedInvoiceId, 128),
    category: clipNonEmpty(v.category, 'سند مالي', 80),
    notes: clip(v.notes, 500),
    createdByUid: sanitizeFirestoreId(
      !isNew && existingMeta?.createdByUid ? existingMeta.createdByUid : currentUid,
      'usr'
    ),
    createdDate: clip(v.createdAt || todayISO(), 20),
    createdAt: !isNew && existingMeta?.createdAt ? existingMeta.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function serializeWarehouseOp(
  op: WarehouseOperation,
  currentUid: string,
  isNew: boolean,
  existingMeta?: DocMetadata
) {
  const id = sanitizeFirestoreId(op.id, 'op');
  const lines = (op.lines || []).slice(0, 200).map((l) => ({
    itemId: sanitizeFirestoreId(l.itemId, 'itm'),
    itemName: clipNonEmpty(l.itemName, 'صنف', 160),
    systemQty: num(l.systemQty, 0),
    actualQty: num(l.actualQty, 0),
    diff: num(l.diff, 0),
  }));
  return {
    id,
    number: clipNonEmpty(op.number, 'OP-1', 40),
    type: ['stocktake', 'transfer', 'adjust'].includes(op.type) ? op.type : 'stocktake',
    date: clipNonEmpty(op.date, todayISO(), 20),
    warehouseId: clip(op.warehouseId, 128),
    warehouseName: clip(op.warehouseName, 100),
    targetWarehouseId: clip(op.targetWarehouseId, 128),
    targetWarehouseName: clip(op.targetWarehouseName, 100),
    lines,
    notes: clip(op.notes, 500),
    createdByUid: sanitizeFirestoreId(
      !isNew && existingMeta?.createdByUid ? existingMeta.createdByUid : currentUid,
      'usr'
    ),
    createdDate: clip(op.createdAt || todayISO(), 20),
    createdAt: !isNew && existingMeta?.createdAt ? existingMeta.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function serializeInstallmentPlan(
  plan: InstallmentPlan,
  currentUid: string,
  isNew: boolean,
  existingMeta?: DocMetadata
) {
  const id = sanitizeFirestoreId(plan.id, 'ins');
  const installments = (plan.installments || []).slice(0, 60).map((e) => ({
    id: sanitizeFirestoreId(e.id, 'inst'),
    index: num(e.index, 1),
    dueDate: clip(e.dueDate, 20),
    amount: num(e.amount, 0),
    paid: Boolean(e.paid),
    paidDate: clip(e.paidDate, 20),
  }));
  return {
    id,
    planNumber: clipNonEmpty(plan.planNumber, 'INS-1', 40),
    customerId: clip(plan.customerId, 128),
    customerName: clipNonEmpty(plan.customerName, 'عميل', 140),
    invoiceNumber: clip(plan.invoiceNumber, 40),
    totalAmount: num(plan.totalAmount, 0),
    downPayment: num(plan.downPayment, 0),
    months: num(plan.months, 1),
    startDate: clipNonEmpty(plan.startDate, todayISO(), 20),
    notes: clip(plan.notes, 500),
    installments,
    createdByUid: sanitizeFirestoreId(
      !isNew && existingMeta?.createdByUid ? existingMeta.createdByUid : currentUid,
      'usr'
    ),
    createdDate: clip(plan.createdAt || todayISO(), 20),
    createdAt: !isNew && existingMeta?.createdAt ? existingMeta.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function serializeCoupon(
  c: TechnicianCoupon,
  currentUid: string,
  isNew: boolean,
  existingMeta?: DocMetadata
) {
  const id = sanitizeFirestoreId(c.id, 'cpn');
  return {
    id,
    code: clipNonEmpty(c.code, 'CPN-1', 40),
    technicianName: clipNonEmpty(c.technicianName, 'صناعي', 120),
    technicianPhone: clip(c.technicianPhone, 40),
    customerId: clip(c.customerId, 128),
    customerName: clip(c.customerName, 140),
    invoiceNumber: clip(c.invoiceNumber, 40),
    amount: Math.max(0.01, num(c.amount, 0)),
    status: c.status === 'paid' ? 'paid' : 'pending',
    date: clipNonEmpty(c.date, todayISO(), 20),
    paidDate: clip(c.paidDate, 20),
    treasuryAccountId: clip(c.treasuryAccountId, 128),
    notes: clip(c.notes, 500),
    createdByUid: sanitizeFirestoreId(
      !isNew && existingMeta?.createdByUid ? existingMeta.createdByUid : currentUid,
      'usr'
    ),
    createdDate: clip(c.createdAt || todayISO(), 20),
    createdAt: !isNew && existingMeta?.createdAt ? existingMeta.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

// ---- Batched Commit Helper ----

type BatchOp =
  | { kind: 'set'; path: string[]; data: Record<string, unknown> }
  | { kind: 'update'; path: string[]; data: UpdateData<DocumentData> }
  | { kind: 'delete'; path: string[] };

async function executeBatchedOps(ops: BatchOp[]): Promise<void> {
  if (ops.length === 0) return;
  const CHUNK = 400;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const chunk = ops.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, op.path[0], ...op.path.slice(1));
      if (op.kind === 'set') {
        batch.set(ref, op.data);
      } else if (op.kind === 'update') {
        batch.update(ref, op.data);
      } else {
        batch.delete(ref);
      }
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, chunk[0]?.path.join('/') || WORKSPACE_ID);
    }
  }
}

// ---- Workspace Initialization & Membership ----

export function isTransientNetworkError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  if (msg.includes('permission') || msg.includes('insufficient')) {
    return false;
  }
  return (
    msg.includes('offline') ||
    msg.includes('unavailable') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('failed to fetch') ||
    msg.includes('deadline') ||
    msg.includes('aborted')
  );
}

export async function checkWorkspaceAccess(
  workspaceId: string,
  user: User
): Promise<{
  workspaceExists: boolean;
  isAuthorized: boolean;
  isAdmin: boolean;
  memberRole: UserRole | null;
  offline?: boolean;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      workspaceExists: false,
      isAuthorized: false,
      isAdmin: false,
      memberRole: null,
      offline: true,
    };
  }
  const wsPath = `workspaces/${workspaceId}`;
  try {
    const wsSnap = await getDoc(doc(db, 'workspaces', workspaceId));
    const exists = wsSnap.exists();
    const isOwnerEmail = isBootstrappedOwnerEmail(user);

    if (!exists) {
      return {
        workspaceExists: false,
        isAuthorized: isOwnerEmail,
        isAdmin: isOwnerEmail,
        memberRole: isOwnerEmail ? 'admin' : null,
      };
    }

    const wsData = wsSnap.data() as { ownerUid?: string };
    const isOwner = isOwnerEmail || wsData.ownerUid === user.uid;

    const memberSnap = await getDoc(doc(db, 'workspaces', workspaceId, 'members', user.uid));
    if (memberSnap.exists()) {
      const mData = memberSnap.data() as { role?: UserRole };
      const role = mData.role || 'cashier';
      return {
        workspaceExists: true,
        isAuthorized: true,
        isAdmin: isOwner || role === 'admin',
        memberRole: isOwner ? 'admin' : role,
      };
    }

    if (isOwner) {
      return {
        workspaceExists: true,
        isAuthorized: true,
        isAdmin: true,
        memberRole: 'admin',
      };
    }

    return {
      workspaceExists: true,
      isAuthorized: false,
      isAdmin: false,
      memberRole: null,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    // Permission denied on workspace doc means user is not a member yet
    if (msg.includes('permission') || msg.includes('insufficient')) {
      return {
        workspaceExists: true,
        isAuthorized: false,
        isAdmin: false,
        memberRole: null,
      };
    }
    // Transient network/offline failure: do NOT misreport workspaceExists=false
    if (
      msg.includes('offline') ||
      msg.includes('unavailable') ||
      msg.includes('network') ||
      msg.includes('timeout')
    ) {
      return {
        workspaceExists: false,
        isAuthorized: false,
        isAdmin: false,
        memberRole: null,
        offline: true,
      };
    }
    handleFirestoreError(error, OperationType.GET, wsPath);
  }
}

export async function initializeCloudWorkspace(
  workspaceId: string,
  user: User,
  initialDb: ErpDatabase
): Promise<void> {
  const existingWsSnap = await getDoc(doc(db, 'workspaces', workspaceId)).catch(() => null);
  if (existingWsSnap?.exists()) {
    await ensureOwnerMemberDoc(workspaceId, user);
    return;
  }

  const wsRefPath = ['workspaces', workspaceId];
  const memberRefPath = ['workspaces', workspaceId, 'members', user.uid];
  const s = initialDb.settings;

  // Step 1: Create workspace + owner member doc first so rules never reject or conflate paths
  await executeBatchedOps([
    {
      kind: 'set',
      path: wsRefPath,
      data: {
        id: workspaceId,
        ownerUid: sanitizeFirestoreId(user.uid, 'usr'),
        ownerEmail: clipNonEmpty(user.email || BOOTSTRAPPED_ADMIN_EMAIL, BOOTSTRAPPED_ADMIN_EMAIL, 160),
        companyName: clip(s.companyName, 120),
        licensedTo: clip(s.licensedTo, 120),
        currency: clipNonEmpty(s.currency, 'ج.م', 16),
        defaultTaxRate: num(s.defaultTaxRate, 0),
        phone: clip(s.phone, 40),
        address: clip(s.address, 240),
        invoiceFooter: clip(s.invoiceFooter, 400),
        openingCashBalance: num(s.openingCashBalance, 0),
        seeded: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    },
    {
      kind: 'set',
      path: memberRefPath,
      data: {
        uid: sanitizeFirestoreId(user.uid, 'usr'),
        displayName: clipNonEmpty(user.displayName || s.userName, 'مدير النظام', 100),
        role: 'admin',
        staffId: sanitizeFirestoreId(s.activeUserId || 'usr_admin', 'usr'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    },
  ]);

  // Step 2: Populate subcollections in batched chunks
  await initializeWorkspaceSubcollections(workspaceId, user, initialDb);
}

export async function initializeWorkspaceSubcollections(
  workspaceId: string,
  user: User,
  initialDb: ErpDatabase
): Promise<void> {
  const ops: BatchOp[] = [];

  for (const u of initialDb.users) {
    const id = sanitizeFirestoreId(u.id, 'usr');
    ops.push({ kind: 'set', path: ['workspaces', workspaceId, 'staff', id], data: serializeStaff(u, true) });
  }
  for (const w of initialDb.warehouses) {
    const id = sanitizeFirestoreId(w.id, 'wh');
    ops.push({ kind: 'set', path: ['workspaces', workspaceId, 'warehouses', id], data: serializeWarehouse(w, true) });
  }
  for (const t of initialDb.treasuryAccounts) {
    const id = sanitizeFirestoreId(t.id, 'trs');
    ops.push({
      kind: 'set',
      path: ['workspaces', workspaceId, 'treasuryAccounts', id],
      data: serializeTreasuryAccount(t, true),
    });
  }
  for (const it of initialDb.items) {
    const id = sanitizeFirestoreId(it.id, 'itm');
    ops.push({ kind: 'set', path: ['workspaces', workspaceId, 'items', id], data: serializeItem(it, true) });
  }
  for (const acc of initialDb.accounts) {
    const id = sanitizeFirestoreId(acc.id, 'acc');
    ops.push({ kind: 'set', path: ['workspaces', workspaceId, 'accounts', id], data: serializeAccount(acc, true) });
  }
  for (const inv of initialDb.invoices) {
    if (!inv.lines?.length) continue;
    const id = sanitizeFirestoreId(inv.id, 'inv');
    ops.push({
      kind: 'set',
      path: ['workspaces', workspaceId, 'invoices', id],
      data: serializeInvoice(inv, user.uid, true),
    });
  }
  for (const v of initialDb.vouchers) {
    const id = sanitizeFirestoreId(v.id, 'vch');
    ops.push({
      kind: 'set',
      path: ['workspaces', workspaceId, 'vouchers', id],
      data: serializeVoucher(v, user.uid, true),
    });
  }
  for (const op of initialDb.warehouseOps) {
    if (!op.lines?.length) continue;
    const id = sanitizeFirestoreId(op.id, 'op');
    ops.push({
      kind: 'set',
      path: ['workspaces', workspaceId, 'warehouseOps', id],
      data: serializeWarehouseOp(op, user.uid, true),
    });
  }
  for (const plan of initialDb.installmentPlans) {
    if (!plan.installments?.length) continue;
    const id = sanitizeFirestoreId(plan.id, 'ins');
    ops.push({
      kind: 'set',
      path: ['workspaces', workspaceId, 'installmentPlans', id],
      data: serializeInstallmentPlan(plan, user.uid, true),
    });
  }
  for (const coupon of initialDb.coupons || []) {
    if (num(coupon.amount, 0) <= 0) continue;
    const id = sanitizeFirestoreId(coupon.id, 'cpn');
    ops.push({
      kind: 'set',
      path: ['workspaces', workspaceId, 'coupons', id],
      data: serializeCoupon(coupon, user.uid, true),
    });
  }

  await executeBatchedOps(ops);
  clearPendingSyncQueue();
}

export async function ensureOwnerMemberDoc(workspaceId: string, user: User): Promise<void> {
  const path = `workspaces/${workspaceId}/members/${user.uid}`;
  try {
    const memberRef = doc(db, 'workspaces', workspaceId, 'members', user.uid);
    const snap = await getDoc(memberRef);
    if (!snap.exists()) {
      await setDoc(memberRef, {
        uid: sanitizeFirestoreId(user.uid, 'usr'),
        displayName: clipNonEmpty(user.displayName || 'صاحب العمل', 'صاحب العمل', 100),
        role: 'admin',
        staffId: 'usr_admin',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function sendJoinRequest(
  workspaceId: string,
  user: User,
  displayName: string,
  requestedRole: 'cashier' | 'warehouse'
): Promise<void> {
  const path = `workspaces/${workspaceId}/joinRequests/${user.uid}`;
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'joinRequests', user.uid), {
      uid: sanitizeFirestoreId(user.uid, 'usr'),
      displayName: clipNonEmpty(displayName || user.displayName || 'موظف', 'موظف', 100),
      requestedRole,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function approveJoinRequest(
  workspaceId: string,
  req: CloudJoinRequest,
  assignedRole: UserRole
): Promise<void> {
  const memberPath = ['workspaces', workspaceId, 'members', req.uid];
  const reqPath = ['workspaces', workspaceId, 'joinRequests', req.uid];
  await executeBatchedOps([
    {
      kind: 'set',
      path: memberPath,
      data: {
        uid: sanitizeFirestoreId(req.uid, 'usr'),
        displayName: clipNonEmpty(req.displayName, 'موظف', 100),
        role: assignedRole,
        staffId: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    },
    {
      kind: 'delete',
      path: reqPath,
    },
  ]);
}

export async function rejectJoinRequest(workspaceId: string, requesterUid: string): Promise<void> {
  const path = `workspaces/${workspaceId}/joinRequests/${requesterUid}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'joinRequests', requesterUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function upsertCloudMember(
  workspaceId: string,
  member: CloudMember
): Promise<void> {
  const uidClean = sanitizeFirestoreId(member.uid, 'usr');
  const path = `workspaces/${workspaceId}/members/${uidClean}`;
  const existing = docMetaStore.get(metaKey('members', uidClean));
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'members', uidClean), {
      uid: uidClean,
      displayName: clipNonEmpty(member.displayName, 'عضو', 100),
      role: member.role,
      staffId: clip(member.staffId, 128),
      createdAt: existing?.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeCloudMember(workspaceId: string, memberUid: string): Promise<void> {
  const path = `workspaces/${workspaceId}/members/${memberUid}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'members', memberUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---- Diff & Sync Writer ----

export async function commitDatabaseDiff(
  workspaceId: string,
  prev: ErpDatabase,
  next: ErpDatabase,
  currentUid: string
): Promise<void> {
  const ops: BatchOp[] = [];

  // 1. Settings diff (ignore local activeUserId / userName session preference; sync business settings)
  const ps = prev.settings;
  const ns = next.settings;
  const settingsChanged =
    ps.companyName !== ns.companyName ||
    ps.licensedTo !== ns.licensedTo ||
    ps.currency !== ns.currency ||
    ps.defaultTaxRate !== ns.defaultTaxRate ||
    ps.phone !== ns.phone ||
    ps.address !== ns.address ||
    ps.invoiceFooter !== ns.invoiceFooter ||
    ps.openingCashBalance !== ns.openingCashBalance;

  if (settingsChanged) {
    ops.push({
      kind: 'update',
      path: ['workspaces', workspaceId],
      data: {
        companyName: clip(ns.companyName, 120),
        licensedTo: clip(ns.licensedTo, 120),
        currency: clipNonEmpty(ns.currency, 'ج.م', 16),
        defaultTaxRate: num(ns.defaultTaxRate, 0),
        phone: clip(ns.phone, 40),
        address: clip(ns.address, 240),
        invoiceFooter: clip(ns.invoiceFooter, 400),
        openingCashBalance: num(ns.openingCashBalance, 0),
        updatedAt: serverTimestamp(),
      },
    });
  }

  function diffCollection<T extends { id: string }>(
    colName: string,
    prevArr: T[],
    nextArr: T[],
    serializer: (item: T, isNew: boolean, meta?: DocMetadata) => Record<string, unknown> | null
  ) {
    const prevMap = new Map(prevArr.map((x) => [x.id, x]));
    const nextMap = new Map(nextArr.map((x) => [x.id, x]));

    for (const [id, nextObj] of nextMap) {
      const prevObj = prevMap.get(id);
      if (!prevObj || JSON.stringify(prevObj) !== JSON.stringify(nextObj)) {
        const cleanId = sanitizeFirestoreId(id, colName);
        const existingMeta = docMetaStore.get(metaKey(colName, cleanId));
        const isNew = !prevObj && !existingMeta;
        const payload = serializer(nextObj, isNew, existingMeta);
        if (payload) {
          ops.push({
            kind: 'set',
            path: ['workspaces', workspaceId, colName, cleanId],
            data: payload,
          });
        }
      }
    }

    for (const [id] of prevMap) {
      if (!nextMap.has(id)) {
        const cleanId = sanitizeFirestoreId(id, colName);
        ops.push({
          kind: 'delete',
          path: ['workspaces', workspaceId, colName, cleanId],
        });
      }
    }
  }

  diffCollection('staff', prev.users, next.users, (u, isNew, meta) =>
    serializeStaff(u, isNew, meta)
  );
  diffCollection('warehouses', prev.warehouses, next.warehouses, (w, isNew, meta) =>
    serializeWarehouse(w, isNew, meta)
  );
  diffCollection('treasuryAccounts', prev.treasuryAccounts, next.treasuryAccounts, (t, isNew, meta) =>
    serializeTreasuryAccount(t, isNew, meta)
  );
  diffCollection('items', prev.items, next.items, (it, isNew, meta) =>
    serializeItem(it, isNew, meta)
  );
  diffCollection('accounts', prev.accounts, next.accounts, (acc, isNew, meta) =>
    serializeAccount(acc, isNew, meta)
  );
  diffCollection('invoices', prev.invoices, next.invoices, (inv, isNew, meta) =>
    inv.lines?.length ? serializeInvoice(inv, currentUid, isNew, meta) : null
  );
  diffCollection('vouchers', prev.vouchers, next.vouchers, (v, isNew, meta) =>
    serializeVoucher(v, currentUid, isNew, meta)
  );
  diffCollection('warehouseOps', prev.warehouseOps, next.warehouseOps, (op, isNew, meta) =>
    op.lines?.length ? serializeWarehouseOp(op, currentUid, isNew, meta) : null
  );
  diffCollection('installmentPlans', prev.installmentPlans, next.installmentPlans, (p, isNew, meta) =>
    p.installments?.length ? serializeInstallmentPlan(p, currentUid, isNew, meta) : null
  );
  diffCollection('coupons', prev.coupons || [], next.coupons || [], (c, isNew, meta) =>
    num(c.amount, 0) > 0 ? serializeCoupon(c, currentUid, isNew, meta) : null
  );

  await executeBatchedOps(ops);
}

let activeFlushPromise: Promise<{ syncedCount: number; remainingCount: number }> | null = null;

export async function flushPendingSyncQueue(
  workspaceId: string,
  currentDb: ErpDatabase,
  currentUid: string
): Promise<{ syncedCount: number; remainingCount: number }> {
  if (activeFlushPromise) {
    return activeFlushPromise;
  }

  const run = async (): Promise<{ syncedCount: number; remainingCount: number }> => {
    const queue = loadPendingSyncQueue();
    if (getPendingSyncCount(queue) === 0) {
      return { syncedCount: 0, remainingCount: 0 };
    }

    const ops: BatchOp[] = [];
    const committed: CommittedQueueSnapshot = {
      settingsRev: queue.settingsRev,
      collections: {},
    };

    if (queue.settingsRev > 0) {
      const ns = currentDb.settings;
      ops.push({
        kind: 'update',
        path: ['workspaces', workspaceId],
        data: {
          companyName: clip(ns.companyName, 120),
          licensedTo: clip(ns.licensedTo, 120),
          currency: clipNonEmpty(ns.currency, 'ج.م', 16),
          defaultTaxRate: num(ns.defaultTaxRate, 0),
          phone: clip(ns.phone, 40),
          address: clip(ns.address, 240),
          invoiceFooter: clip(ns.invoiceFooter, 400),
          openingCashBalance: num(ns.openingCashBalance, 0),
          updatedAt: serverTimestamp(),
        },
      });
    }

    function queueCollection<T extends { id: string }>(
      localCol: SyncCollectionKey,
      firestoreCol: string,
      items: T[],
      serializer: (item: T, isNew: boolean, meta?: DocMetadata) => Record<string, unknown> | null
    ) {
      const bucket = queue.collections[localCol];
      const upsertEntries = Object.entries(bucket.upserts);
      const deleteEntries = Object.entries(bucket.deletes);
      if (upsertEntries.length === 0 && deleteEntries.length === 0) return;

      const byId = new Map(items.map((x) => [x.id, x]));
      const committedUpserts: Array<{ id: string; rev: number }> = [];
      const committedDeletes: Array<{ id: string; rev: number }> = [];

      for (const [id, rev] of upsertEntries) {
        const obj = byId.get(id);
        committedUpserts.push({ id, rev });
        if (!obj) continue;
        const cleanId = sanitizeFirestoreId(id, firestoreCol);
        const existingMeta = docMetaStore.get(metaKey(firestoreCol, cleanId));
        const isNew = !existingMeta;
        const payload = serializer(obj, isNew, existingMeta);
        if (payload) {
          ops.push({
            kind: 'set',
            path: ['workspaces', workspaceId, firestoreCol, cleanId],
            data: payload,
          });
        }
      }

      for (const [id, rev] of deleteEntries) {
        committedDeletes.push({ id, rev });
        const cleanId = sanitizeFirestoreId(id, firestoreCol);
        ops.push({
          kind: 'delete',
          path: ['workspaces', workspaceId, firestoreCol, cleanId],
        });
      }

      committed.collections[localCol] = {
        upserts: committedUpserts,
        deletes: committedDeletes,
      };
    }

    queueCollection('users', 'staff', currentDb.users, (u, isNew, meta) =>
      serializeStaff(u, isNew, meta)
    );
    queueCollection('warehouses', 'warehouses', currentDb.warehouses, (w, isNew, meta) =>
      serializeWarehouse(w, isNew, meta)
    );
    queueCollection(
      'treasuryAccounts',
      'treasuryAccounts',
      currentDb.treasuryAccounts,
      (t, isNew, meta) => serializeTreasuryAccount(t, isNew, meta)
    );
    queueCollection('items', 'items', currentDb.items, (it, isNew, meta) =>
      serializeItem(it, isNew, meta)
    );
    queueCollection('accounts', 'accounts', currentDb.accounts, (acc, isNew, meta) =>
      serializeAccount(acc, isNew, meta)
    );
    queueCollection('invoices', 'invoices', currentDb.invoices, (inv, isNew, meta) =>
      inv.lines?.length ? serializeInvoice(inv, currentUid, isNew, meta) : null
    );
    queueCollection('vouchers', 'vouchers', currentDb.vouchers, (v, isNew, meta) =>
      serializeVoucher(v, currentUid, isNew, meta)
    );
    queueCollection('warehouseOps', 'warehouseOps', currentDb.warehouseOps, (op, isNew, meta) =>
      op.lines?.length ? serializeWarehouseOp(op, currentUid, isNew, meta) : null
    );
    queueCollection(
      'installmentPlans',
      'installmentPlans',
      currentDb.installmentPlans,
      (p, isNew, meta) =>
        p.installments?.length ? serializeInstallmentPlan(p, currentUid, isNew, meta) : null
    );
    queueCollection(
      'coupons',
      'coupons',
      currentDb.coupons || [],
      (c, isNew, meta) => (num(c.amount, 0) > 0 ? serializeCoupon(c, currentUid, isNew, meta) : null)
    );

    if (ops.length > 0) {
      await executeBatchedOps(ops);
    }

    const updatedQueue = removeSyncedEntries(committed);
    return {
      syncedCount: ops.length,
      remainingCount: getPendingSyncCount(updatedQueue),
    };
  };

  activeFlushPromise = run().finally(() => {
    activeFlushPromise = null;
  });
  return activeFlushPromise;
}

// ---- Live Real-Time Subscriptions ----

export interface LiveWorkspaceHandlers {
  onSettings: (settings: Partial<CompanySettings>) => void;
  onUsers: (users: StaffUser[]) => void;
  onWarehouses: (warehouses: Warehouse[]) => void;
  onTreasuryAccounts: (accounts: TreasuryAccount[]) => void;
  onItems: (items: InventoryItem[]) => void;
  onAccounts: (accounts: Account[]) => void;
  onInvoices: (invoices: InvoiceDocument[]) => void;
  onVouchers: (vouchers: TreasuryVoucher[]) => void;
  onWarehouseOps: (ops: WarehouseOperation[]) => void;
  onInstallmentPlans: (plans: InstallmentPlan[]) => void;
  onCoupons: (coupons: TechnicianCoupon[]) => void;
  onMembers?: (members: CloudMember[]) => void;
  onJoinRequests?: (requests: CloudJoinRequest[]) => void;
}

export function subscribeWorkspaceLive(
  workspaceId: string,
  isAdmin: boolean,
  handlers: LiveWorkspaceHandlers
): () => void {
  const unsubs: Unsubscribe[] = [];
  const fallback = createSeedDatabase();

  // 1. Workspace Settings
  const wsPath = `workspaces/${workspaceId}`;
  unsubs.push(
    onSnapshot(
      doc(db, 'workspaces', workspaceId),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as Record<string, unknown>;
        docMetaStore.set(metaKey('workspace', workspaceId), {
          createdAt: d.createdAt as Timestamp | undefined,
          createdByUid: d.ownerUid as string | undefined,
          ownerEmail: d.ownerEmail as string | undefined,
        });
        handlers.onSettings({
          companyName: String(d.companyName || fallback.settings.companyName),
          licensedTo: String(d.licensedTo || fallback.settings.licensedTo),
          currency: String(d.currency || fallback.settings.currency),
          defaultTaxRate: Number(d.defaultTaxRate ?? 0),
          phone: String(d.phone ?? ''),
          address: String(d.address ?? ''),
          invoiceFooter: String(d.invoiceFooter ?? ''),
          openingCashBalance: Number(d.openingCashBalance ?? 0),
        });
      },
      (err) => handleFirestoreError(err, OperationType.GET, wsPath)
    )
  );

  // 2. Staff
  const staffPath = `${wsPath}/staff`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', workspaceId, 'staff'), limit(100)),
      (snap) => {
        const list: StaffUser[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          docMetaStore.set(metaKey('staff', d.id), { createdAt: data.createdAt as Timestamp | undefined });
          return {
            id: String(data.id || d.id),
            name: String(data.name || ''),
            role: (data.role as UserRole) || 'cashier',
            pin: String(data.pin || '0000'),
          };
        });
        if (list.length > 0) handlers.onUsers(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, staffPath)
    )
  );

  // 3. Warehouses
  const whPath = `${wsPath}/warehouses`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', workspaceId, 'warehouses'), limit(50)),
      (snap) => {
        const list: Warehouse[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          docMetaStore.set(metaKey('warehouses', d.id), {
            createdAt: data.createdAt as Timestamp | undefined,
          });
          return {
            id: String(data.id || d.id),
            name: String(data.name || ''),
            location: String(data.location || ''),
          };
        });
        handlers.onWarehouses(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, whPath)
    )
  );

  // 4. Treasury Accounts
  const trsPath = `${wsPath}/treasuryAccounts`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', workspaceId, 'treasuryAccounts'), limit(50)),
      (snap) => {
        const list: TreasuryAccount[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          docMetaStore.set(metaKey('treasuryAccounts', d.id), {
            createdAt: data.createdAt as Timestamp | undefined,
          });
          return {
            id: String(data.id || d.id),
            name: String(data.name || ''),
            kind: (data.kind as 'cash' | 'wallet' | 'bank') || 'cash',
            openingBalance: Number(data.openingBalance ?? 0),
          };
        });
        handlers.onTreasuryAccounts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, trsPath)
    )
  );

  // 5. Inventory Items
  const itemsPath = `${wsPath}/items`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', workspaceId, 'items'), limit(2000)),
      (snap) => {
        const list: InventoryItem[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          docMetaStore.set(metaKey('items', d.id), { createdAt: data.createdAt as Timestamp | undefined });
          return {
            id: String(data.id || d.id),
            sku: String(data.sku || ''),
            name: String(data.name || ''),
            category: String(data.category || ''),
            unit: String(data.unit || 'قطعة'),
            costPrice: Number(data.costPrice ?? 0),
            salePrice: Number(data.salePrice ?? 0),
            semiWholesalePrice: Number(data.semiWholesalePrice ?? 0) > 0 ? Number(data.semiWholesalePrice) : undefined,
            wholesalePrice: Number(data.wholesalePrice ?? 0) > 0 ? Number(data.wholesalePrice) : undefined,
            discountPercent: Number(data.discountPercent ?? 0),
            minStock: Number(data.minStock ?? 0),
            stocks: (data.stocks as Record<string, number>) || {},
            createdAt: String(data.createdDate || todayISO()),
          };
        });
        list.sort((a, b) => a.sku.localeCompare(b.sku, 'en', { numeric: true }));
        handlers.onItems(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, itemsPath)
    )
  );

  // 6. Accounts (Customers & Suppliers)
  const accPath = `${wsPath}/accounts`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', workspaceId, 'accounts'), limit(500)),
      (snap) => {
        const list: Account[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          docMetaStore.set(metaKey('accounts', d.id), {
            createdAt: data.createdAt as Timestamp | undefined,
          });
          return {
            id: String(data.id || d.id),
            name: String(data.name || ''),
            type: data.type === 'supplier' ? 'supplier' : 'customer',
            phone: String(data.phone || ''),
            address: String(data.address || ''),
            openingBalance: Number(data.openingBalance ?? 0),
            balance: Number(data.balance ?? 0),
            notes: String(data.notes || ''),
            priceTier:
              data.priceTier === 'wholesale' || data.priceTier === 'semi_wholesale'
                ? data.priceTier
                : 'retail',
            technicianName: String(data.technicianName || '') || undefined,
            createdAt: String(data.createdDate || todayISO()),
          };
        });
        handlers.onAccounts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, accPath)
    )
  );

  // 7. Invoices
  const invPath = `${wsPath}/invoices`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', workspaceId, 'invoices'), limit(500)),
      (snap) => {
        const list: InvoiceDocument[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          docMetaStore.set(metaKey('invoices', d.id), {
            createdAt: data.createdAt as Timestamp | undefined,
            createdByUid: data.createdByUid as string | undefined,
          });
          return {
            id: String(data.id || d.id),
            number: String(data.number || ''),
            docType: data.docType as InvoiceDocument['docType'],
            date: String(data.date || todayISO()),
            warehouseId: String(data.warehouseId || ''),
            warehouseName: String(data.warehouseName || ''),
            accountId: String(data.accountId || ''),
            accountName: String(data.accountName || ''),
            treasuryAccountId: String(data.treasuryAccountId || '') || undefined,
            treasuryAccountName: String(data.treasuryAccountName || '') || undefined,
            lines: (data.lines as InvoiceDocument['lines']) || [],
            subtotal: Number(data.subtotal ?? 0),
            discountTotal: Number(data.discountTotal ?? 0),
            taxRate: Number(data.taxRate ?? 0),
            taxAmount: Number(data.taxAmount ?? 0),
            netTotal: Number(data.netTotal ?? 0),
            paidAmount: Number(data.paidAmount ?? 0),
            settlementDiscountTotal: Number(data.settlementDiscountTotal ?? 0),
            remainingAmount: Number(data.remainingAmount ?? 0),
            notes: String(data.notes || ''),
            convertedToSaleId: String(data.convertedToSaleId || '') || undefined,
            createdAt: String(data.createdDate || todayISO()),
          };
        });
        list.sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
        handlers.onInvoices(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, invPath)
    )
  );

  // 8. Vouchers
  const vchPath = `${wsPath}/vouchers`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', workspaceId, 'vouchers'), limit(500)),
      (snap) => {
        const list: TreasuryVoucher[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          docMetaStore.set(metaKey('vouchers', d.id), {
            createdAt: data.createdAt as Timestamp | undefined,
            createdByUid: data.createdByUid as string | undefined,
          });
          return {
            id: String(data.id || d.id),
            number: String(data.number || ''),
            type: data.type === 'payment' ? 'payment' : 'receipt',
            date: String(data.date || todayISO()),
            amount: Number(data.amount ?? 0),
            discountAmount: Number(data.discountAmount ?? 0) > 0 ? Number(data.discountAmount) : undefined,
            settlementDiscount: Number(data.settlementDiscount ?? 0),
            treasuryAccountId: String(data.treasuryAccountId || '') || undefined,
            treasuryAccountName: String(data.treasuryAccountName || '') || undefined,
            accountId: String(data.accountId || '') || undefined,
            accountName: String(data.accountName || '') || undefined,
            linkedInvoiceId: String(data.linkedInvoiceId || '') || undefined,
            category: String(data.category || ''),
            notes: String(data.notes || ''),
            createdAt: String(data.createdDate || todayISO()),
          };
        });
        list.sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
        handlers.onVouchers(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, vchPath)
    )
  );

  // 9. Warehouse Operations
  const opsPath = `${wsPath}/warehouseOps`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', workspaceId, 'warehouseOps'), limit(300)),
      (snap) => {
        const list: WarehouseOperation[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          docMetaStore.set(metaKey('warehouseOps', d.id), {
            createdAt: data.createdAt as Timestamp | undefined,
            createdByUid: data.createdByUid as string | undefined,
          });
          return {
            id: String(data.id || d.id),
            number: String(data.number || ''),
            type: data.type as WarehouseOperation['type'],
            date: String(data.date || todayISO()),
            warehouseId: String(data.warehouseId || ''),
            warehouseName: String(data.warehouseName || ''),
            targetWarehouseId: String(data.targetWarehouseId || '') || undefined,
            targetWarehouseName: String(data.targetWarehouseName || '') || undefined,
            lines: (data.lines as WarehouseOperation['lines']) || [],
            notes: String(data.notes || ''),
            createdAt: String(data.createdDate || todayISO()),
          };
        });
        list.sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
        handlers.onWarehouseOps(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, opsPath)
    )
  );

  // 10. Installment Plans
  const instPath = `${wsPath}/installmentPlans`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', workspaceId, 'installmentPlans'), limit(300)),
      (snap) => {
        const list: InstallmentPlan[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          docMetaStore.set(metaKey('installmentPlans', d.id), {
            createdAt: data.createdAt as Timestamp | undefined,
            createdByUid: data.createdByUid as string | undefined,
          });
          return {
            id: String(data.id || d.id),
            planNumber: String(data.planNumber || ''),
            customerId: String(data.customerId || ''),
            customerName: String(data.customerName || ''),
            invoiceNumber: String(data.invoiceNumber || '') || undefined,
            totalAmount: Number(data.totalAmount ?? 0),
            downPayment: Number(data.downPayment ?? 0),
            months: Number(data.months ?? 1),
            startDate: String(data.startDate || todayISO()),
            notes: String(data.notes || ''),
            installments: (data.installments as InstallmentPlan['installments']) || [],
            createdAt: String(data.createdDate || todayISO()),
          };
        });
        list.sort((a, b) => b.startDate.localeCompare(a.startDate) || b.planNumber.localeCompare(a.planNumber));
        handlers.onInstallmentPlans(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, instPath)
    )
  );

  // 10b. Technician Coupons
  const couponsPath = `${wsPath}/coupons`;
  unsubs.push(
    onSnapshot(
      query(collection(db, 'workspaces', workspaceId, 'coupons'), limit(500)),
      (snap) => {
        const list: TechnicianCoupon[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          docMetaStore.set(metaKey('coupons', d.id), {
            createdAt: data.createdAt as Timestamp | undefined,
            createdByUid: data.createdByUid as string | undefined,
          });
          return {
            id: String(data.id || d.id),
            code: String(data.code || ''),
            technicianName: String(data.technicianName || ''),
            technicianPhone: String(data.technicianPhone || '') || undefined,
            customerId: String(data.customerId || '') || undefined,
            customerName: String(data.customerName || '') || undefined,
            invoiceNumber: String(data.invoiceNumber || '') || undefined,
            amount: Number(data.amount ?? 0),
            status: data.status === 'paid' ? 'paid' : 'pending',
            date: String(data.date || todayISO()),
            paidDate: String(data.paidDate || '') || undefined,
            treasuryAccountId: String(data.treasuryAccountId || '') || undefined,
            notes: String(data.notes || ''),
            createdAt: String(data.createdDate || todayISO()),
          };
        });
        list.sort((a, b) => b.date.localeCompare(a.date) || b.code.localeCompare(a.code));
        handlers.onCoupons(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, couponsPath)
    )
  );

  // 11. Cloud Team Members
  if (handlers.onMembers) {
    const membersPath = `${wsPath}/members`;
    unsubs.push(
      onSnapshot(
        query(collection(db, 'workspaces', workspaceId, 'members'), limit(100)),
        (snap) => {
          const list: CloudMember[] = snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>;
            docMetaStore.set(metaKey('members', d.id), {
              createdAt: data.createdAt as Timestamp | undefined,
            });
            return {
              uid: String(data.uid || d.id),
              displayName: String(data.displayName || ''),
              role: (data.role as UserRole) || 'cashier',
              staffId: String(data.staffId || ''),
            };
          });
          handlers.onMembers?.(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, membersPath)
      )
    );
  }

  // 12. Pending Join Requests (Admin only)
  if (isAdmin && handlers.onJoinRequests) {
    const reqPath = `${wsPath}/joinRequests`;
    unsubs.push(
      onSnapshot(
        query(collection(db, 'workspaces', workspaceId, 'joinRequests'), limit(100)),
        (snap) => {
          const list: CloudJoinRequest[] = snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              uid: String(data.uid || d.id),
              displayName: String(data.displayName || ''),
              requestedRole: data.requestedRole === 'warehouse' ? 'warehouse' : 'cashier',
              status: 'pending',
            };
          });
          handlers.onJoinRequests?.(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, reqPath)
      )
    );
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}
