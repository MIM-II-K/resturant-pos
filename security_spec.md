# Security Specification — Bhatti & Hearth (Restaurant Operations System)

## 1. Data Invariants
1. **Strict Multi-Tenant Isolation**: Every document lives under `/restaurants/{restaurantId}/...`. A user who is not an active `members/{uid}` entry for `{restaurantId}` (and not the bootstrapped owner for the primary restaurant) cannot read or write any operational data in that tenant.
2. **RBAC Enforcement (OWNER vs KITCHEN_STAFF)**:
   - `KITCHEN_STAFF` can read tables, sessions, menu items, orders, order items, ingredients, recipes, and stock reservations; can update order/item preparation statuses (`ACCEPTED`, `PREPARING`, `READY`, `CANCELLED`), toggle menu item `available` status, and record `WASTAGE` inventory transactions.
   - `KITCHEN_STAFF` is strictly forbidden from reading or writing `payments`, `expenses`, `purchases`, `suppliers`, `auditLogs`, `invites`, `members`, or restaurant financial settings, and cannot issue refunds or modify historical prices.
3. **Immutability & Financial Integrity**:
   - `payments`, `inventoryTransactions`, `orderStatusHistory`, `auditLogs`, and `idempotency` records are append-only (`allow update, delete: if false;`).
   - `orders/{orderId}/items/{itemId}` snapshots `unitPricePaisa` at creation and forbids mutating `unitPricePaisa` or `lineTotalPaisa` during kitchen status updates.
4. **Privilege Escalation Prevention**:
   - Users cannot self-assign `role: 'OWNER'` when creating a `members/{uid}` profile unless they are the restaurant's `ownerUid` or hold an active `PENDING` invite for their verified email matching that exact role.
5. **QR Ordering Isolation**:
   - Unauthenticated QR diners can only `get` the exact `qrTokens/{qrToken}` doc they possess (no `list`), read `isPublic == true` menu categories/items, and `create` a `qrOrders/{id}` document only if the referenced `qrToken` exists and `qrOrderingEnabled == true`, with `status == 'PENDING'` and `idempotencyKey == qrOrderId`. QR diners can never write to `orders`, `tableSessions`, or `payments`.
6. **Temporal & Structural Integrity**:
   - All `createdAt` / `updatedAt` timestamps must equal `request.time`.
   - All string fields have explicit `.size()` bounds and IDs match `^[a-zA-Z0-9_-]+$`.
7. **User PII Isolation & Credential Boundaries**:
   - User profiles (`/users/{userId}`) isolate contact PII (`email`, `phone`) inside `/users/{userId}/private/{docId}` readable strictly by `request.auth.uid == userId` (`allow list: if false`).
   - Password hashes (`scrypt`) and JWT signing secrets stay strictly server-side (`src/server/auth/`) and are never persisted in client-readable Firestore documents or returned in API responses.
   - System roles (`/roles/{roleId}`) cannot be created, altered, or escalated by non-admin users, and self-created `/users/{userId}` profiles cannot self-assign `OWNER` unless verified atomically against `members/{uid}` (`getAfter`).

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Collection | Expected Outcome |
|---|---------------|-------------------|------------------|
| 1 | **Cross-Tenant Read/Write**: Signed-in owner of Restaurant A attempts `get`/`create` on `/restaurants/rest_b/orders/o1` | `orders` | `PERMISSION_DENIED` |
| 2 | **Kitchen Staff Financial Snooping**: Authenticated `KITCHEN_STAFF` attempts `list` or `get` on `/restaurants/{id}/payments` or `/expenses` | `payments`, `expenses` | `PERMISSION_DENIED` |
| 3 | **Kitchen Staff Refund Injection**: Authenticated `KITCHEN_STAFF` attempts `create` on `/restaurants/{id}/payments` with `type: 'REFUND'` | `payments` | `PERMISSION_DENIED` |
| 4 | **Self-Role Escalation**: Authenticated `KITCHEN_STAFF` updates `/restaurants/{id}/members/{uid}` to `{ role: 'OWNER' }` | `members` | `PERMISSION_DENIED` |
| 5 | **Shadow Ghost Field Injection**: Owner/Staff sends `create` on `menuItems` with unexpected extra key `isAdminApproved: true` | `menuItems` | `PERMISSION_DENIED` |
| 6 | **ID Poisoning (1KB+ Doc ID)**: Attacker attempts `create` with a 1,500-character document ID | `orders` | `PERMISSION_DENIED` |
| 7 | **Unverified Email Spoofing**: User with `email_verified: false` attempts write even with matching owner email | `restaurants` | `PERMISSION_DENIED` |
| 8 | **Timestamp Forgery**: Client attempts `create` on `payments` with backdated `createdAt` (`!= request.time`) | `payments` | `PERMISSION_DENIED` |
| 9 | **Payment Overwrite / Tampering**: Authenticated user attempts `update` or `delete` on an existing `payments/{paymentId}` doc | `payments` | `PERMISSION_DENIED` |
| 10 | **Kitchen Price Tampering**: Cook attempts `update` on `orders/{oid}/items/{iid}` changing `unitPricePaisa` alongside `status` | `orderItems` | `PERMISSION_DENIED` |
| 11 | **QR Payment Forgery**: Unauthenticated QR user attempts `create` on `/restaurants/{id}/payments/p1` | `payments` | `PERMISSION_DENIED` |
| 12 | **QR Token Enumeration**: Unauthenticated user attempts `list` on `/restaurants/{id}/qrTokens` to scrape all table tokens | `qrTokens` | `PERMISSION_DENIED` |
