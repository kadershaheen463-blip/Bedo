import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampBulkQuantity,
  formatPlanPrice,
  generateUniqueLicenseCodes,
  getExpiryNotice,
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
    lifetimePrice: 0,
    currency: 'ج.م',
  });
  assert.equal(priceForPlan(pricing, 'monthly'), 299.56);
  assert.equal(priceForPlan(pricing, 'yearly'), 2990);
  assert.equal(priceForPlan(pricing, 'lifetime'), 0);
  assert.equal(formatPlanPrice(0), 'السعر غير محدد');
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
