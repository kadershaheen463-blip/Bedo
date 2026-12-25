import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampBulkQuantity,
  formatPlanPrice,
  generateUniqueLicenseCodes,
  getExpiryNotice,
  DEFAULT_PLAN_PRICING,
  normalizePlanPricing,
  priceForPlan,
} from '../src/lib/subscriptionPlans.ts';

const NOW = new Date('2026-12-25T10:00:00Z');

test('plan pricing normalizes monthly/yearly/lifetime prices', () => {
  const pricing = normalizePlanPricing({
    monthlyPrice: 299.555,
    yearlyPrice: 2990,
    lifetimePrice: -5,
    currency: ' ج.م ',
  });
  assert.deepEqual(pricing, {
    monthlyPrice: 299.56,
    yearlyPrice: 2990,
    lifetimePrice: 5990,
    currency: 'ج.م',
  });
  assert.equal(priceForPlan(pricing, 'trial'), 0);
  assert.equal(priceForPlan(pricing, 'monthly'), 299.56);
  assert.equal(priceForPlan(pricing, 'yearly'), 2990);
  assert.equal(priceForPlan(pricing, 'lifetime'), 5990);
  assert.equal(formatPlanPrice(0), 'السعر غير محدد');
});

test('published launch prices are the defaults when pricing is missing or zero', () => {
  assert.deepEqual(DEFAULT_PLAN_PRICING, {
    monthlyPrice: 199,
    yearlyPrice: 1990,
    lifetimePrice: 5990,
    currency: 'ج.م',
  });
  assert.deepEqual(normalizePlanPricing(), DEFAULT_PLAN_PRICING);
  assert.deepEqual(
    normalizePlanPricing({ monthlyPrice: 0, yearlyPrice: 0, lifetimePrice: 0 }),
    DEFAULT_PLAN_PRICING
  );
});

test('bulk quantity is clamped and codes are unique', () => {
  assert.equal(clampBulkQuantity(0), 1);
  assert.equal(clampBulkQuantity(999), 50);
  let i = 0;
  const codes = generateUniqueLicenseCodes(3, ['SQR-AAAA'], () => {
    i += 1;
    return i === 1 ? 'SQR-AAAA' : `SQR-CODE-${i}`;
  });
  assert.deepEqual(codes, ['SQR-CODE-2', 'SQR-CODE-3', 'SQR-CODE-4']);
});

test('free trial notice shows remaining days and warns before it ends', () => {
  const trial = { plan: 'trial' as const, status: 'active' as const, expiresAt: '2027-01-04' };
  const notice = getExpiryNotice(trial, NOW);
  assert.equal(notice.daysLeft, 10);
  assert.equal(notice.level, 'soon');
  assert.match(notice.message, /متبقي 10 أيام/);
  assert.equal(getExpiryNotice({ ...trial, expiresAt: '2026-12-28' }, NOW).level, 'urgent');
  assert.equal(getExpiryNotice({ ...trial, expiresAt: '2026-12-25' }, NOW).level, 'today');
});

test('expiry notice warns at 30 days, urgently at 7, and on the last day', () => {
  const base = { plan: 'yearly' as const, status: 'active' as const };
  assert.equal(getExpiryNotice({ ...base, expiresAt: '2027-02-01' }, NOW).level, 'none');
  assert.equal(getExpiryNotice({ ...base, expiresAt: '2027-01-20' }, NOW).level, 'soon');
  assert.equal(getExpiryNotice({ ...base, expiresAt: '2027-01-01' }, NOW).level, 'urgent');
  assert.equal(getExpiryNotice({ ...base, expiresAt: '2026-12-25' }, NOW).level, 'today');
  assert.equal(
    getExpiryNotice({ plan: 'lifetime', status: 'active', expiresAt: '' }, NOW).level,
    'none'
  );
  assert.equal(
    getExpiryNotice({ ...base, status: 'suspended', expiresAt: '2026-12-26' }, NOW).level,
    'none'
  );
});
