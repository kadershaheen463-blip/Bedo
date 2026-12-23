import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  isBootstrappedOwnerEmail,
  isTransientNetworkError,
  sanitizeFirestoreId,
} from '../src/lib/syncUtils';

test('sanitizeFirestoreId keeps valid ids and replaces unsafe characters', () => {
  assert.equal(sanitizeFirestoreId('itm_123-ABC'), 'itm_123-ABC');
  assert.equal(sanitizeFirestoreId('  a/b c.d  '), 'a_b_c_d');
  assert.equal(sanitizeFirestoreId('صنف'), '___');
  assert.equal(sanitizeFirestoreId('x'.repeat(200)).length, 128);
});

test('sanitizeFirestoreId falls back with the given prefix for empty ids', () => {
  assert.match(sanitizeFirestoreId('', 'ws'), /^ws_[a-z0-9]+$/);
  assert.match(sanitizeFirestoreId('   '), /^doc_[a-z0-9]+$/);
});

test('isBootstrappedOwnerEmail requires the verified owner email', () => {
  assert.equal(isBootstrappedOwnerEmail(null), false);
  assert.equal(isBootstrappedOwnerEmail({ email: BOOTSTRAPPED_ADMIN_EMAIL, emailVerified: true }), true);
  assert.equal(
    isBootstrappedOwnerEmail({ email: BOOTSTRAPPED_ADMIN_EMAIL.toUpperCase(), emailVerified: true }),
    true
  );
  assert.equal(isBootstrappedOwnerEmail({ email: BOOTSTRAPPED_ADMIN_EMAIL, emailVerified: false }), false);
  assert.equal(isBootstrappedOwnerEmail({ email: 'other@example.com', emailVerified: true }), false);
  assert.equal(isBootstrappedOwnerEmail({ email: null, emailVerified: true }), false);
});

test('isTransientNetworkError detects retryable network failures', () => {
  for (const msg of ['client is offline', 'service unavailable', 'network error', 'timeout', 'Failed to fetch', 'deadline exceeded', 'aborted']) {
    assert.equal(isTransientNetworkError(new Error(msg)), true, msg);
  }
  assert.equal(isTransientNetworkError('offline'), true);
});

test('isTransientNetworkError never retries permission failures', () => {
  assert.equal(isTransientNetworkError(new Error('permission denied while offline')), false);
  assert.equal(isTransientNetworkError(new Error('insufficient permissions')), false);
  assert.equal(isTransientNetworkError(new Error('invalid argument')), false);
  assert.equal(isTransientNetworkError(null), false);
});
