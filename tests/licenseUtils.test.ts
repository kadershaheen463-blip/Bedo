import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWhatsAppUrl,
  computeExpiryDate,
  generateLicenseCode,
  getLicenseStatusLabel,
  getPlanLabel,
  isLicenseExpired,
  normalizeLicenseCode,
  normalizeWhatsAppDigits,
} from '../src/lib/licenseUtils';

test('normalizeLicenseCode cleans case, spaces and symbols', () => {
  assert.equal(normalizeLicenseCode(' shn-ab12 cd34! '), 'SHN-AB12CD34');
  assert.equal(normalizeLicenseCode(''), '');
  assert.equal(normalizeLicenseCode('x'.repeat(60)).length, 40);
});

test('generateLicenseCode uses unambiguous grouped characters', () => {
  for (let i = 0; i < 50; i++) {
    assert.match(generateLicenseCode(), /^SHN-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  }
  assert.match(generateLicenseCode('BEDO'), /^BEDO-/);
});

test('computeExpiryDate extends a future base date by plan length', () => {
  assert.equal(computeExpiryDate('trial', '2999-01-01'), '2999-01-11');
  assert.equal(computeExpiryDate('monthly', '2999-01-01'), '2999-01-31');
  assert.equal(computeExpiryDate('yearly', '2999-01-01'), '3000-01-01');
  assert.equal(computeExpiryDate('lifetime', '2999-01-01'), '');
});

test('isLicenseExpired only expires dated non-lifetime licenses', () => {
  assert.equal(isLicenseExpired(null), false);
  assert.equal(isLicenseExpired({ plan: 'lifetime', expiresAt: '2000-01-01' }), false);
  assert.equal(isLicenseExpired({ plan: 'monthly', expiresAt: '' }), false);
  assert.equal(isLicenseExpired({ plan: 'monthly', expiresAt: '2000-01-01' }), true);
  assert.equal(isLicenseExpired({ plan: 'yearly', expiresAt: '2999-01-01' }), false);
});

test('plan and status labels cover every state', () => {
  assert.equal(getPlanLabel('trial'), 'تجربة مجانية (10 أيام)');
  assert.equal(getPlanLabel('monthly'), 'شهري (30 يوم)');
  assert.equal(getPlanLabel('yearly'), 'سنوي (365 يوم)');
  assert.equal(getPlanLabel('lifetime'), 'مدى الحياة');
  assert.equal(getLicenseStatusLabel({ status: 'unused', plan: 'monthly', expiresAt: '' }), 'متاح للبيع');
  assert.equal(getLicenseStatusLabel({ status: 'suspended', plan: 'monthly', expiresAt: '' }), 'موقوف');
  assert.equal(getLicenseStatusLabel({ status: 'active', plan: 'monthly', expiresAt: '2000-01-01' }), 'منتهي');
  assert.equal(getLicenseStatusLabel({ status: 'active', plan: 'lifetime', expiresAt: '' }), 'مفعّل');
});

test('normalizeWhatsAppDigits handles Egyptian and international formats', () => {
  assert.equal(normalizeWhatsAppDigits('0100 123 4567'), '201001234567');
  assert.equal(normalizeWhatsAppDigits('+20 100 123 4567'), '201001234567');
  assert.equal(normalizeWhatsAppDigits('00201001234567'), '201001234567');
  assert.equal(normalizeWhatsAppDigits(''), '');
});

test('buildWhatsAppUrl encodes the optional message', () => {
  assert.equal(buildWhatsAppUrl('01001234567'), 'https://wa.me/201001234567');
  assert.equal(
    buildWhatsAppUrl('01001234567', 'أهلاً & مرحباً'),
    `https://wa.me/201001234567?text=${encodeURIComponent('أهلاً & مرحباً')}`
  );
  assert.equal(buildWhatsAppUrl(''), '');
});
