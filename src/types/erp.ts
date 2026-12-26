export type ThemePreset = 'charcoal' | 'slate' | 'emerald' | 'light';

export type UserRole = 'admin' | 'cashier' | 'warehouse';

export interface StaffUser {
  id: string;
  name: string;
  role: UserRole;
  pin: string;
}

export interface TreasuryAccount {
  id: string;
  name: string;
  kind: 'cash' | 'wallet' | 'bank';
  openingBalance: number;
}

export type WorkspaceTabType =
  | 'home'
  | 'inventory'
  | 'accounts'
  | 'treasury'
  | 'invoices'
  | 'doc_sale'
  | 'doc_purchase'
  | 'doc_sale_return'
  | 'doc_purchase_return'
  | 'doc_quote'
  | 'voucher_receipt'
  | 'voucher_payment'
  | 'warehouse_stocktake'
  | 'warehouse_transfer'
  | 'warehouse_adjust'
  | 'installments'
  | 'coupons'
  | 'stats'
  | 'report_daily'
  | 'report_sales'
  | 'report_pnl'
  | 'setup'
  | 'licenses'
  | 'tour'
  | 'support';

export interface WorkspaceTab {
  id: string;
  type: WorkspaceTabType;
  title: string;
  pinned?: boolean;
  payload?: Record<string, string>;
}

export interface CompanySettings {
  companyName: string;
  licensedTo: string;
  userName: string;
  activeUserId: string;
  currency: string;
  defaultTaxRate: number;
  phone: string;
  address: string;
  invoiceFooter: string;
  openingCashBalance: number;
}

export interface Warehouse {
  id: string;
  name: string;
  location: string;
}

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  costPrice: number;
  salePrice: number;
  semiWholesalePrice?: number;
  wholesalePrice?: number;
  discountPercent?: number;
  minStock: number;
  stocks: Record<string, number>;
  createdAt: string;
}

export type PriceTier = 'retail' | 'semi_wholesale' | 'wholesale';

export type AccountType = 'customer' | 'supplier';

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  phone: string;
  address: string;
  openingBalance: number;
  balance: number;
  notes: string;
  priceTier?: PriceTier;
  technicianName?: string;
  createdAt: string;
}

export type InvoiceDocType =
  | 'sale'
  | 'purchase'
  | 'sale_return'
  | 'purchase_return'
  | 'quote';

export interface InvoiceLine {
  itemId: string;
  sku: string;
  itemName: string;
  unit: string;
  qty: number;
  price: number;
  costAtSale: number;
  discountPercent?: number;
  discount: number;
  total: number;
}

export interface InvoiceDocument {
  id: string;
  number: string;
  docType: InvoiceDocType;
  date: string;
  warehouseId: string;
  warehouseName: string;
  accountId: string;
  accountName: string;
  treasuryAccountId?: string;
  treasuryAccountName?: string;
  lines: InvoiceLine[];
  subtotal: number;
  discountTotal: number;
  taxRate: number;
  taxAmount: number;
  netTotal: number;
  paidAmount: number;
  remainingAmount: number;
  notes: string;
  convertedToSaleId?: string;
  createdAt: string;
}

export interface HeldInvoice {
  id: string;
  docType: InvoiceDocType;
  label: string;
  date: string;
  savedAt: string;
  warehouseId: string;
  accountId: string;
  accountName: string;
  treasuryAccountId?: string;
  priceTier: PriceTier;
  taxRate: number;
  globalDiscountPct: string;
  paidAmount: string;
  paidTouched: boolean;
  notes: string;
  lines: InvoiceLine[];
  netTotal: number;
}

export type VoucherType = 'receipt' | 'payment';

export interface TreasuryVoucher {
  id: string;
  number: string;
  type: VoucherType;
  date: string;
  amount: number;
  discountAmount?: number;
  treasuryAccountId?: string;
  treasuryAccountName?: string;
  accountId?: string;
  accountName?: string;
  linkedInvoiceId?: string;
  category: string;
  notes: string;
  createdAt: string;
}

export type WarehouseOpType = 'stocktake' | 'transfer' | 'adjust';

export interface WarehouseOpLine {
  itemId: string;
  itemName: string;
  systemQty: number;
  actualQty: number;
  diff: number;
}

export interface WarehouseOperation {
  id: string;
  number: string;
  type: WarehouseOpType;
  date: string;
  warehouseId: string;
  warehouseName: string;
  targetWarehouseId?: string;
  targetWarehouseName?: string;
  lines: WarehouseOpLine[];
  notes: string;
  createdAt: string;
}

export interface InstallmentEntry {
  id: string;
  index: number;
  dueDate: string;
  amount: number;
  paid: boolean;
  paidDate?: string;
}

export interface InstallmentPlan {
  id: string;
  planNumber: string;
  customerId: string;
  customerName: string;
  invoiceNumber?: string;
  totalAmount: number;
  downPayment: number;
  months: number;
  startDate: string;
  notes: string;
  installments: InstallmentEntry[];
  createdAt: string;
}

export type CouponStatus = 'pending' | 'paid';

export interface TechnicianCoupon {
  id: string;
  code: string;
  technicianName: string;
  technicianPhone?: string;
  customerId?: string;
  customerName?: string;
  invoiceNumber?: string;
  amount: number;
  status: CouponStatus;
  date: string;
  paidDate?: string;
  treasuryAccountId?: string;
  notes: string;
  createdAt: string;
}

export interface ErpDatabase {
  settings: CompanySettings;
  users: StaffUser[];
  treasuryAccounts: TreasuryAccount[];
  warehouses: Warehouse[];
  items: InventoryItem[];
  accounts: Account[];
  invoices: InvoiceDocument[];
  vouchers: TreasuryVoucher[];
  warehouseOps: WarehouseOperation[];
  installmentPlans: InstallmentPlan[];
  coupons: TechnicianCoupon[];
}
