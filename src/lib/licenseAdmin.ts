import { LicensePlan, LicenseStatus, isLicenseExpired } from './licenseUtils';

export interface LicenseAdminRecord {
  code: string;
  plan: LicensePlan;
  status: LicenseStatus;
  customerName: string;
  expiresAt: string;
  workspaceId: string;
  ownerUid: string;
  ownerEmail: string;
}

export type LicenseAdminFilter = 'all' | 'unused' | 'active' | 'inactive' | 'expiring';

export const EXPIRING_SOON_DAYS = 30;

function todayISO(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Whole days from today until expiry; null for lifetime/no expiry, negative when expired. */
export function daysUntilExpiry(
  lic: { plan: LicensePlan; expiresAt: string },
  now = new Date()
): number | null {
  if (lic.plan === 'lifetime' || !lic.expiresAt) return null;
  const expiry = new Date(`${lic.expiresAt}T00:00:00Z`).getTime();
  const today = new Date(`${todayISO(now)}T00:00:00Z`).getTime();
  if (Number.isNaN(expiry)) return null;
  return Math.round((expiry - today) / 86_400_000);
}

export function isExpiringSoon(
  lic: { plan: LicensePlan; status: LicenseStatus; expiresAt: string },
  withinDays = EXPIRING_SOON_DAYS,
  now = new Date()
): boolean {
  if (lic.status !== 'active') return false;
  const days = daysUntilExpiry(lic, now);
  return days !== null && days >= 0 && days <= withinDays;
}

export interface LicenseAdminStats {
  total: number;
  unused: number;
  active: number;
  inactive: number;
  expiringSoon: number;
}

export function calcLicenseStats(
  licenses: LicenseAdminRecord[],
  now = new Date()
): LicenseAdminStats {
  const stats: LicenseAdminStats = { total: licenses.length, unused: 0, active: 0, inactive: 0, expiringSoon: 0 };
  for (const lic of licenses) {
    if (lic.status === 'unused') stats.unused += 1;
    else if (lic.status === 'suspended' || isLicenseExpired(lic)) stats.inactive += 1;
    else stats.active += 1;
    if (isExpiringSoon(lic, EXPIRING_SOON_DAYS, now)) stats.expiringSoon += 1;
  }
  return stats;
}

export function filterLicenses<T extends LicenseAdminRecord>(
  licenses: T[],
  filter: LicenseAdminFilter,
  search: string,
  now = new Date()
): T[] {
  const q = search.trim().toLowerCase();
  return licenses.filter((lic) => {
    const expired = isLicenseExpired(lic);
    if (filter === 'unused' && lic.status !== 'unused') return false;
    if (filter === 'active' && (lic.status !== 'active' || expired)) return false;
    if (filter === 'inactive' && lic.status !== 'suspended' && !expired) return false;
    if (filter === 'expiring' && !isExpiringSoon(lic, EXPIRING_SOON_DAYS, now)) return false;
    if (!q) return true;
    return (
      lic.code.toLowerCase().includes(q) ||
      lic.customerName.toLowerCase().includes(q) ||
      lic.ownerEmail.toLowerCase().includes(q) ||
      lic.workspaceId.toLowerCase().includes(q)
    );
  });
}

/**
 * New expiry after extending by `days` (clamped 1..3650).
 * Extends from the current expiry when still in the future, otherwise from today,
 * so an expired subscription never loses the extension. Lifetime stays ''.
 */
export function computeExtendedExpiry(
  lic: { plan: LicensePlan; expiresAt: string },
  days: number,
  now = new Date()
): string {
  if (lic.plan === 'lifetime') return '';
  const add = Math.max(1, Math.min(3650, Math.round(Number(days) || 0)));
  const base =
    lic.expiresAt && lic.expiresAt > todayISO(now)
      ? new Date(`${lic.expiresAt}T00:00:00Z`)
      : new Date(`${todayISO(now)}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + add);
  return base.toISOString().slice(0, 10);
}

/** Status after the admin suspend/activate toggle. */
export function nextToggleStatus(lic: { status: LicenseStatus; ownerUid: string }): LicenseStatus {
  if (lic.status === 'suspended') return lic.ownerUid ? 'active' : 'unused';
  return 'suspended';
}

/**
 * Patch for an admin extension: new expiry, and a suspended/expired-but-owned
 * subscription is reactivated. Unused codes stay unused (still for sale).
 */
export function buildExtensionPatch(
  lic: LicenseAdminRecord,
  days: number,
  now = new Date()
): { expiresAt: string; status: LicenseStatus } {
  const status: LicenseStatus =
    lic.ownerUid && lic.status !== 'unused' ? 'active' : lic.status;
  return { expiresAt: computeExtendedExpiry(lic, days, now), status };
}
