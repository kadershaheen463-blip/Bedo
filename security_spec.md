# Security Specification — Shaheen ERP Firestore Rules

## 1. Data Invariants
1. Every business record (`/items`, `/accounts`, `/invoices`, `/vouchers`, `/warehouseOps`, `/installmentPlans`, `/warehouses`, `/treasuryAccounts`, `/staff`) resides inside `/workspaces/{workspaceId}` and requires the Master Gate `isWorkspaceMember(workspaceId)` (either the bootstrapped admin email `kadershaheen463@gmail.com` with verified email, workspace `ownerUid == request.auth.uid`, or an approved doc in `/workspaces/{workspaceId}/members/{request.auth.uid}`).
2. All write operations require `isSignedIn()` and `request.auth.token.email_verified == true`.
3. Every single-document ID path parameter (`workspaceId`, `memberUid`, `requesterUid`, `staffId`, `warehouseId`, `accountId`, `itemId`, `invoiceId`, `voucherId`, `opId`, `planId`) must match `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, length 1..128).
4. Every entity enforces strict key allowlisting (`keys().hasAll(...) && keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update) and standalone `isValid*()` helpers with mandatory `.size()` checks on every string and bounded array/map limits (`lines.size() <= 100`, `installments.size() <= 60`, `stocks.size() <= 30`).
5. Temporal integrity: `createdAt == request.time` on create, `createdAt == existing().createdAt` and `updatedAt == request.time` on update.
6. Identity integrity: `ownerUid` on Workspace, `uid` on Member/JoinRequest, and `createdByUid` on Invoices/Vouchers/WarehouseOps/InstallmentPlans must match `request.auth.uid` on create and remain immutable on update.
7. Terminal state locking: Quotes (`docType == 'quote'`) with a non-empty `convertedToSaleId` cannot be modified except by `isWorkspaceAdmin(workspaceId)`.
8. PII isolation: Customer/supplier `phone`/`address` in `/accounts` and staff PINs in `/staff` are only accessible to verified workspace members (never blanket `isSignedIn()`). `joinRequests` only expose own request to requester or full list to `isWorkspaceAdmin`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: Read `/workspaces/shaheen_main/items/itm_1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Non-Member Read of Customer PII**: Authenticated outsider `uid: outsider_1` reads `/workspaces/shaheen_main/accounts/acc_cust_1` -> `PERMISSION_DENIED`.
3. **Non-Member List Scrape**: Authenticated outsider queries `collection(db, 'workspaces/shaheen_main/invoices')` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection on Create**: Member creates item with extra `isAdmin: true` field -> `PERMISSION_DENIED` (blocked by `hasOnly`).
5. **Identity Spoofing on Invoice**: Member creates invoice with `createdByUid: 'someone_else'` -> `PERMISSION_DENIED`.
6. **Self-Assigned Admin Escalation**: Non-admin member creates `/workspaces/shaheen_main/members/attacker` with `role: 'admin'` -> `PERMISSION_DENIED`.
7. **Email Spoofing**: Token with `email: 'kadershaheen463@gmail.com'` and `email_verified: false` attempts write -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Attempt to create item with document ID containing `/` or > 128 chars -> `PERMISSION_DENIED`.
9. **String Resource Exhaustion**: Create item with 200KB `name` string -> `PERMISSION_DENIED`.
10. **Timestamp Forgery**: Create item with client-supplied `createdAt` string instead of `request.time` -> `PERMISSION_DENIED`.
11. **Immutable Owner Tampering**: Update workspace trying to change `ownerUid` -> `PERMISSION_DENIED`.
12. **Terminal Quote Bypass**: Non-admin updates an already-converted quote (`existing().convertedToSaleId != ''`) -> `PERMISSION_DENIED`.
