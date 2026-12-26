import type { ErpDatabase } from '../types/erp';

export const BACKUP_APP = 'saqr-erp';
export const BACKUP_VERSION = 1;

export interface BackupSummary {
  items: number;
  accounts: number;
  invoices: number;
  vouchers: number;
  installmentPlans: number;
}

export type BackupParseResult =
  | { ok: true; db: ErpDatabase; summary: BackupSummary; exportedAt: string | null; legacy: boolean }
  | { ok: false; error: string };

const COLLECTIONS = [
  'users',
  'treasuryAccounts',
  'warehouses',
  'items',
  'accounts',
  'invoices',
  'vouchers',
  'warehouseOps',
  'installmentPlans',
] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validateCollection(name: string, value: unknown): string | null {
  if (!Array.isArray(value)) return `قسم «${name}» في النسخة الاحتياطية غير صالح.`;
  const ids = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()) {
      return `يوجد سجل بدون معرّف صالح في قسم «${name}».`;
    }
    if (ids.has(entry.id)) return `يوجد معرّف مكرر (${entry.id}) في قسم «${name}».`;
    ids.add(entry.id);
  }
  return null;
}

export function createBackup(db: ErpDatabase, exportedAt = new Date().toISOString()) {
  return { app: BACKUP_APP, version: BACKUP_VERSION, exportedAt, database: db };
}

export function parseBackup(text: string, fallback: ErpDatabase): BackupParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'تعذر قراءة ملف النسخة الاحتياطية.' };
  }
  if (!isRecord(parsed)) return { ok: false, error: 'ملف النسخة الاحتياطية غير صالح.' };

  const legacy = parsed.app === undefined;
  let raw: unknown = parsed;
  let exportedAt: string | null = null;
  if (!legacy) {
    if (parsed.app !== BACKUP_APP) return { ok: false, error: 'هذا الملف ليس نسخة احتياطية من صقر.' };
    if (parsed.version !== BACKUP_VERSION) {
      return { ok: false, error: 'إصدار النسخة الاحتياطية غير مدعوم في هذا الإصدار من صقر.' };
    }
    exportedAt = typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null;
    raw = parsed.database;
  }
  if (!isRecord(raw)) return { ok: false, error: 'ملف النسخة الاحتياطية غير صالح.' };

  for (const required of ['items', 'accounts', 'invoices'] as const) {
    const err = validateCollection(required, raw[required]);
    if (err) return { ok: false, error: err };
  }
  for (const name of COLLECTIONS) {
    if (raw[name] !== undefined) {
      const err = validateCollection(name, raw[name]);
      if (err) return { ok: false, error: err };
    }
  }
  if (raw.settings !== undefined && !isRecord(raw.settings)) {
    return { ok: false, error: 'إعدادات النسخة الاحتياطية غير صالحة.' };
  }

  const pick = <K extends (typeof COLLECTIONS)[number]>(name: K): ErpDatabase[K] =>
    (Array.isArray(raw[name]) && (raw[name] as unknown[]).length
      ? raw[name]
      : fallback[name]) as ErpDatabase[K];

  const db: ErpDatabase = {
    settings: { ...fallback.settings, ...((raw.settings as object) ?? {}) },
    users: pick('users'),
    treasuryAccounts: pick('treasuryAccounts'),
    warehouses: pick('warehouses'),
    items: raw.items as ErpDatabase['items'],
    accounts: raw.accounts as ErpDatabase['accounts'],
    invoices: raw.invoices as ErpDatabase['invoices'],
    vouchers: (raw.vouchers as ErpDatabase['vouchers']) ?? [],
    warehouseOps: (raw.warehouseOps as ErpDatabase['warehouseOps']) ?? [],
    installmentPlans: (raw.installmentPlans as ErpDatabase['installmentPlans']) ?? [],
  };
  if (Array.isArray(raw.coupons)) (db as unknown as Record<string, unknown>).coupons = raw.coupons;
  return {
    ok: true,
    db,
    exportedAt,
    legacy,
    summary: {
      items: db.items.length,
      accounts: db.accounts.length,
      invoices: db.invoices.length,
      vouchers: db.vouchers.length,
      installmentPlans: db.installmentPlans.length,
    },
  };
}
