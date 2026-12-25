import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LicenseAdminRecord,
  buildExtensionPatch,
  calcLicenseStats,
  computeExtendedExpiry,
  daysUntilExpiry,
  filterLicenses,
  isExpiringSoon,
  nextToggleStatus,
} from '../src/lib/licenseAdmin.ts';

const NOW = new Date('2026-12-25T10:00:00Z');

function lic(partial: Partial<LicenseAdminRecord>): LicenseAdminRecord {
  return {
    code: 'SHN-AAAA-BBBB-CCCC',
    plan: 'yearly',
    status: 'active',
    customerName: 'محل النور',
    expiresAt: '2027-12-25',
    workspaceId: 'ws_x',
    ownerUid: 'uid1',
    ownerEmail: 'a@b.com',
    ...partial,
  };
}

test('daysUntilExpiry: future, expired, lifetime', () => {
  assert.equal(daysUntilExpiry(lic({ expiresAt: '2027-01-24' }), NOW), 30);
  assert.equal(daysUntilExpiry(lic({ expiresAt: '2026-12-20' }), NOW), -5);
  assert.equal(daysUntilExpiry(lic({ plan: 'lifetime', expiresAt: '' }), NOW), null);
});

test('isExpiringSoon only for active within 30 days', () => {
  assert.equal(isExpiringSoon(lic({ expiresAt: '2027-01-10' }), 30, NOW), true);
  assert.equal(isExpiringSoon(lic({ expiresAt: '2027-06-01' }), 30, NOW), false);
  assert.equal(isExpiringSoon(lic({ status: 'suspended', expiresAt: '2027-01-10' }), 30, NOW), false);
  assert.equal(isExpiringSoon(lic({ expiresAt: '2026-12-01' }), 30, NOW), false);
});

test('calcLicenseStats buckets and expiring count', () => {
  const stats = calcLicenseStats(
    [
      lic({ status: 'unused', ownerUid: '' }),
      lic({}),
      lic({ status: 'suspended' }),
      lic({ expiresAt: '2026-01-01' }),
      lic({ expiresAt: '2027-01-05' }),
    ],
    NOW
  );
  assert.deepEqual(stats, { total: 5, unused: 1, active: 2, inactive: 2, expiringSoon: 1 });
});

test('filterLicenses by status, expiring and search', () => {
  const list = [
    lic({ code: 'SHN-1', status: 'unused', ownerUid: '', customerName: 'أحمد' }),
    lic({ code: 'SHN-2', expiresAt: '2027-01-05', customerName: 'سارة' }),
    lic({ code: 'SHN-3', status: 'suspended', customerName: 'محمود' }),
  ];
  assert.equal(filterLicenses(list, 'unused', '', NOW).length, 1);
  assert.equal(filterLicenses(list, 'expiring', '', NOW)[0].code, 'SHN-2');
  assert.equal(filterLicenses(list, 'inactive', '', NOW)[0].code, 'SHN-3');
  assert.equal(filterLicenses(list, 'all', 'سارة', NOW)[0].code, 'SHN-2');
  assert.equal(filterLicenses(list, 'all', 'shn-3', NOW)[0].code, 'SHN-3');
});

test('computeExtendedExpiry extends from future expiry, else from today', () => {
  assert.equal(computeExtendedExpiry(lic({ expiresAt: '2027-01-24' }), 30, NOW), '2027-02-23');
  assert.equal(computeExtendedExpiry(lic({ expiresAt: '2026-12-01' }), 30, NOW), '2027-01-24');
  assert.equal(computeExtendedExpiry(lic({ plan: 'lifetime', expiresAt: '' }), 30, NOW), '');
  assert.equal(computeExtendedExpiry(lic({ expiresAt: '2027-01-24' }), 0, NOW), '2027-01-25');
});

test('nextToggleStatus suspends and reactivates by ownership', () => {
  assert.equal(nextToggleStatus(lic({ status: 'active' })), 'suspended');
  assert.equal(nextToggleStatus(lic({ status: 'suspended' })), 'active');
  assert.equal(nextToggleStatus(lic({ status: 'suspended', ownerUid: '' })), 'unused');
});

test('buildExtensionPatch reactivates owned, keeps unused for sale', () => {
  const owned = buildExtensionPatch(lic({ status: 'suspended', expiresAt: '2026-12-01' }), 90, NOW);
  assert.equal(owned.status, 'active');
  assert.equal(owned.expiresAt, '2027-03-25');
  const unused = buildExtensionPatch(lic({ status: 'unused', ownerUid: '' }), 30, NOW);
  assert.equal(unused.status, 'unused');
});
