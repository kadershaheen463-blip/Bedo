import { LicensePlan, LicenseStatus, generateLicenseCode } from './licenseUtils';
import { daysUntilExpiry } from './licenseAdmin';

export interface PlanPricing {
  monthlyPrice: number;
  yearlyPrice: number;
  lifetimePrice: number;
  currency: string;
}

export const DEFAULT_PLAN_PRICING: PlanPricing = {
  monthlyPrice: 199,
  yearlyPrice: 1990,
  lifetimePrice: 5990,
  currency: 'ج.م',
};

export const MAX_BULK_LICENSES = 50;
export const EXPIRY_NOTICE_DAYS = 30;
export const EXPIRY_URGENT_DAYS = 7;

function cleanPrice(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(10_000_000, Math.round(n * 100) / 100);
}

export function normalizePlanPricing(input?: Partial<PlanPricing> | null): PlanPricing {
  const currency = String(input?.currency || DEFAULT_PLAN_PRICING.currency).trim().slice(0, 16);
  return {
    monthlyPrice: cleanPrice(input?.monthlyPrice, DEFAULT_PLAN_PRICING.monthlyPrice),
    yearlyPrice: cleanPrice(input?.yearlyPrice, DEFAULT_PLAN_PRICING.yearlyPrice),
    lifetimePrice: cleanPrice(input?.lifetimePrice, DEFAULT_PLAN_PRICING.lifetimePrice),
    currency: currency || DEFAULT_PLAN_PRICING.currency,
  };
}

export function priceForPlan(pricing: PlanPricing, plan: LicensePlan): number {
  if (plan === 'trial') return 0;
  if (plan === 'monthly') return pricing.monthlyPrice;
  if (plan === 'yearly') return pricing.yearlyPrice;
  return pricing.lifetimePrice;
}

export function formatPlanPrice(price: number, currency = DEFAULT_PLAN_PRICING.currency): string {
  if (!price || price <= 0) return 'السعر غير محدد';
  return `${price.toLocaleString('ar-EG')} ${currency}`;
}

export function clampBulkQuantity(value: unknown): number {
  const n = Math.round(Number(value) || 1);
  return Math.max(1, Math.min(MAX_BULK_LICENSES, n));
}

/** Generate unique subscription codes, avoiding codes already known to the admin. */
export function generateUniqueLicenseCodes(
  quantity: unknown,
  existingCodes: Iterable<string> = [],
  makeCode: () => string = () => generateLicenseCode('SQR')
): string[] {
  const count = clampBulkQuantity(quantity);
  const seen = new Set(Array.from(existingCodes, (code) => code.toUpperCase()));
  const codes: string[] = [];
  let guard = 0;
  while (codes.length < count && guard < count * 100) {
    guard += 1;
    const code = makeCode().toUpperCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    codes.push(code);
  }
  if (codes.length < count) throw new Error('Could not generate unique license codes');
  return codes;
}

export type ExpiryNoticeLevel = 'none' | 'soon' | 'urgent' | 'today';

export interface ExpiryNotice {
  level: ExpiryNoticeLevel;
  daysLeft: number | null;
  message: string;
}

/** In-app renewal warning shown to the subscription owner before expiry. */
export function getExpiryNotice(
  lic: { plan: LicensePlan; status: LicenseStatus; expiresAt: string } | null | undefined,
  now = new Date()
): ExpiryNotice {
  if (!lic || lic.status !== 'active') return { level: 'none', daysLeft: null, message: '' };
  const daysLeft = daysUntilExpiry(lic, now);
  if (daysLeft === null || daysLeft < 0 || daysLeft > EXPIRY_NOTICE_DAYS) {
    return { level: 'none', daysLeft, message: '' };
  }
  if (lic.plan === 'trial') {
    if (daysLeft === 0) {
      return {
        level: 'today',
        daysLeft,
        message: 'اليوم آخر يوم في تجربة صقر المجانية — اشترك الآن حتى لا يتوقف البرنامج.',
      };
    }
    return {
      level: daysLeft <= 3 ? 'urgent' : 'soon',
      daysLeft,
      message: `تجربة صقر المجانية: متبقي ${daysLeft} ${daysLeft === 1 ? 'يوم' : 'أيام'} (تنتهي ${lic.expiresAt}) — اشترك قبل انتهائها حتى لا يتوقف البرنامج.`,
    };
  }
  if (daysLeft === 0) {
    return { level: 'today', daysLeft, message: 'اشتراك صقر ينتهي اليوم — جدّد الآن حتى لا يتوقف البرنامج.' };
  }
  if (daysLeft <= EXPIRY_URGENT_DAYS) {
    return {
      level: 'urgent',
      daysLeft,
      message: `اشتراك صقر سينتهي خلال ${daysLeft} ${daysLeft === 1 ? 'يوم' : 'أيام'} — جدّد الآن.`,
    };
  }
  return {
    level: 'soon',
    daysLeft,
    message: `اشتراك صقر سينتهي خلال ${daysLeft} يومًا (${lic.expiresAt}) — يمكنك التجديد من الآن.`,
  };
}
