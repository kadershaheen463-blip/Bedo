export type LicensePlan = 'trial' | 'monthly' | 'yearly' | 'lifetime';

export const FREE_TRIAL_DAYS = 10;
export type LicenseStatus = 'unused' | 'active' | 'suspended';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function normalizeLicenseCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\-]/g, '')
    .slice(0, 40);
}

export function generateLicenseCode(prefix = 'SHN'): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const seg = (start: number) =>
    Array.from(bytes.slice(start, start + 4))
      .map((b) => CODE_CHARS[b % CODE_CHARS.length])
      .join('');
  return `${prefix}-${seg(0)}-${seg(4)}-${seg(8)}`;
}

export function computeExpiryDate(plan: LicensePlan, baseDateISO?: string): string {
  if (plan === 'lifetime') return '';
  const start = baseDateISO && baseDateISO > todayISO() ? new Date(`${baseDateISO}T00:00:00Z`) : new Date();
  start.setUTCDate(start.getUTCDate() + (plan === 'trial' ? FREE_TRIAL_DAYS : plan === 'monthly' ? 30 : 365));
  return start.toISOString().slice(0, 10);
}

export function isLicenseExpired(
  lic: { plan: LicensePlan; expiresAt: string } | null | undefined
): boolean {
  if (!lic) return false;
  if (lic.plan === 'lifetime' || !lic.expiresAt) return false;
  return lic.expiresAt < todayISO();
}

export function getPlanLabel(plan: LicensePlan): string {
  if (plan === 'trial') return 'تجربة مجانية (10 أيام)';
  if (plan === 'monthly') return 'شهري (30 يوم)';
  if (plan === 'yearly') return 'سنوي (365 يوم)';
  return 'مدى الحياة';
}

export function getLicenseStatusLabel(lic: {
  status: LicenseStatus;
  plan: LicensePlan;
  expiresAt: string;
}): string {
  if (lic.status === 'unused') return 'متاح للبيع';
  if (lic.status === 'suspended') return 'موقوف';
  if (isLicenseExpired(lic)) return 'منتهي';
  return 'مفعّل';
}

export function normalizeWhatsAppDigits(raw: string): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  // Common Egyptian local format (01xxxxxxxxx -> 201xxxxxxxxx)
  if (digits.length === 11 && digits.startsWith('01')) return `2${digits}`;
  return digits;
}

export function buildWhatsAppUrl(phone: string, message?: string): string {
  const digits = normalizeWhatsAppDigits(phone);
  if (!digits) return '';
  const queryText = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${digits}${queryText}`;
}
