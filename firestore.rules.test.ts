/**
 * Phase 0 Security Rules Verification Specification for Shaheen ERP.
 * Documents the expected ALLOW and PERMISSION_DENIED assertions across all 12 Dirty Dozen attack vectors.
 */
export interface SecurityTestVector {
  name: string;
  actor: 'anonymous' | 'outsider' | 'unverified_spoof' | 'member_cashier' | 'admin';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  expected: 'ALLOW' | 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_VECTORS: SecurityTestVector[] = [
  {
    name: '1. Unauthenticated read on items',
    actor: 'anonymous',
    operation: 'get',
    path: '/workspaces/shaheen_main/items/itm_1',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Non-member read on customer PII accounts',
    actor: 'outsider',
    operation: 'get',
    path: '/workspaces/shaheen_main/accounts/acc_cust_1',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Non-member list scrape on invoices',
    actor: 'outsider',
    operation: 'list',
    path: '/workspaces/shaheen_main/invoices',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Shadow field injection on item create',
    actor: 'member_cashier',
    operation: 'create',
    path: '/workspaces/shaheen_main/items/itm_shadow',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Identity spoofing on invoice createdByUid',
    actor: 'member_cashier',
    operation: 'create',
    path: '/workspaces/shaheen_main/invoices/inv_spoof',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Self-assigned admin privilege escalation in members',
    actor: 'member_cashier',
    operation: 'create',
    path: '/workspaces/shaheen_main/members/member_cashier_uid',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Email spoofing with email_verified=false',
    actor: 'unverified_spoof',
    operation: 'create',
    path: '/workspaces/shaheen_main/items/itm_spoof',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. ID poisoning (>128 chars or invalid chars)',
    actor: 'admin',
    operation: 'create',
    path: '/workspaces/shaheen_main/items/' + 'a'.repeat(140),
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. String resource exhaustion on item name',
    actor: 'admin',
    operation: 'create',
    path: '/workspaces/shaheen_main/items/itm_huge',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Timestamp forgery on createdAt',
    actor: 'admin',
    operation: 'create',
    path: '/workspaces/shaheen_main/items/itm_fake_time',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Immutable ownerUid tampering on workspace update',
    actor: 'member_cashier',
    operation: 'update',
    path: '/workspaces/shaheen_main',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Non-admin mutation of converted quote terminal state',
    actor: 'member_cashier',
    operation: 'update',
    path: '/workspaces/shaheen_main/invoices/quote_converted',
    expected: 'PERMISSION_DENIED',
  },
];
