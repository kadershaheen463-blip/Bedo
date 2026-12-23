#!/usr/bin/env node
/**
 * Static safety checks for firestore.rules.
 *
 * This is a guardrail, not a replacement for emulator tests: it fails fast if
 * a future edit accidentally opens the database (allow ...: if true), drops
 * the deny-all catch-all, removes a workspace collection, or deletes one of
 * the gate functions the security spec depends on. The adversarial cases
 * themselves are documented in security_spec.md and
 * firestore.rules.test.ts ("Dirty Dozen").
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rules = readFileSync(resolve(root, 'firestore.rules'), 'utf8');

const failures = [];
const check = (label, ok) => {
  if (!ok) failures.push(label);
};

// 1. Nothing may be unconditionally allowed.
check('no unconditional `allow ...: if true`', !/allow[^:]*:\s*if\s+true\s*;/.test(rules));

// 2. Deny-all catch-all must stay at the top level.
check(
  'deny-all catch-all `match /{document=**}` with `allow read, write: if false`',
  /match\s+\/\{document=\*\*\}\s*\{[^}]*allow\s+read,\s*write:\s*if\s+false\s*;/.test(rules),
);

// 3. Gate functions from the security spec must exist.
for (const fn of [
  'isValidId',
  'isSignedIn',
  'isVerifiedUser',
  'isWorkspaceOwner',
  'isWorkspaceAdmin',
  'isWorkspaceMember',
]) {
  check(`gate function ${fn}() exists`, new RegExp(`function\\s+${fn}\\s*\\(`).test(rules));
}

// 4. Writes require a verified email.
check(
  'verified-email check (email_verified == true)',
  /email_verified\s*==\s*true/.test(rules),
);

// 5. Every workspace collection from the spec must still be matched.
for (const collection of [
  'members',
  'joinRequests',
  'staff',
  'warehouses',
  'treasuryAccounts',
  'items',
  'accounts',
  'invoices',
  'vouchers',
  'warehouseOps',
  'installmentPlans',
]) {
  check(
    `workspace collection /${collection} is matched`,
    new RegExp(`match\\s+/${collection}/\\{`).test(rules),
  );
}

// 6. Top-level collections outside workspaces.
for (const collection of ['licenses', 'userProfiles', 'appSettings']) {
  check(
    `top-level collection /${collection} is matched`,
    new RegExp(`match\\s+/${collection}/\\{`).test(rules),
  );
}

// 7. Balanced braces (cheap syntax sanity before deploying rules).
const open = (rules.match(/\{/g) ?? []).length;
const close = (rules.match(/\}/g) ?? []).length;
check(`balanced braces (${open} open / ${close} close)`, open === close);

if (failures.length > 0) {
  console.error('Firestore rules check FAILED:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('Firestore rules check passed: gates, collections and deny-all are intact.');
