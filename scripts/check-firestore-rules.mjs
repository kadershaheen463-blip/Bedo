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
  'isBootstrappedAdmin',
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

// 8. Every allow statement must carry an explicit condition.
const allowStatements = rules.match(/^\s*allow\b[^;]*;/gm) ?? [];
check('at least one allow statement exists', allowStatements.length > 0);
check(
  'every allow statement has an `if` condition',
  allowStatements.every((stmt) => /:\s*if\b/.test(stmt)),
);

// 9. Broad read/write grants are only allowed as the deny-all `if false`.
check(
  'no broad `allow read`/`allow write` grant other than deny-all',
  !/allow\s+(read|write)\b(?!\s*,\s*write\s*:\s*if\s+false)/.test(rules),
);

// 10. Sensitive top-level collections stay locked down.
check('licenses list is admin-only', /match\s+\/licenses\/\{[\s\S]*?allow\s+list:\s*if\s+isBootstrappedAdmin\(\)/.test(rules));
check('userProfiles list is admin-only', /match\s+\/userProfiles\/\{[\s\S]*?allow\s+list:\s*if\s+isBootstrappedAdmin\(\)/.test(rules));
check('appSettings list is denied', /match\s+\/appSettings\/\{[\s\S]*?allow\s+list:\s*if\s+false/.test(rules));
check('appSettings delete is denied', /match\s+\/appSettings\/\{[\s\S]*?allow\s+delete:\s*if\s+false/.test(rules));

// 11. Schema allowlists and temporal integrity must not be stripped out.
const count = (re) => (rules.match(re) ?? []).length;
check('key allowlists (hasOnly) still present', count(/\.hasOnly\(/g) >= 20);
check('update field allowlists (affectedKeys) still present', count(/affectedKeys\(\)\.hasOnly\(/g) >= 10);
check('server-time checks (request.time) still present', count(/request\.time/g) >= 20);
check('id validation (isValidId) still widely applied', count(/isValidId\(/g) >= 30);

if (failures.length > 0) {
  console.error('Firestore rules check FAILED:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('Firestore rules check passed: gates, collections and deny-all are intact.');
