import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rules = fs.readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');
const blueprint = JSON.parse(fs.readFileSync(new URL('./firebase-blueprint.json', import.meta.url), 'utf8'));

test('firestore.rules starts with global deny-all catch-all and enforces rules_version 2', () => {
  assert.match(rules, /rules_version\s*=\s*'2';/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('firestore.rules covers every collection declared in firebase-blueprint.json', () => {
  const expectedMatchers = [
    'match /restaurants/{restaurantId}',
    'match /members/{memberId}',
    'match /invites/{inviteId}',
    'match /tables/{tableId}',
    'match /qrTokens/{qrToken}',
    'match /tableSessions/{sessionId}',
    'match /menuCategories/{categoryId}',
    'match /menuItems/{itemId}',
    'match /orders/{orderId}',
    'match /items/{itemId}',
    'match /statusHistory/{historyId}',
    'match /qrOrders/{qrOrderId}',
    'match /ingredients/{ingredientId}',
    'match /recipes/{menuItemId}',
    'match /lines/{lineId}',
    'match /suppliers/{supplierId}',
    'match /purchases/{purchaseId}',
    'match /stockReservations/{reservationId}',
    'match /inventoryTransactions/{txId}',
    'match /payments/{paymentId}',
    'match /expenses/{expenseId}',
    'match /auditLogs/{logId}',
    'match /idempotency/{key}',
    'match /roles/{roleId}',
    'match /users/{userId}',
    'match /private/{docId}',
  ];
  for (const m of expectedMatchers) {
    assert.ok(rules.includes(m), `Missing rule matcher: ${m}`);
  }
  assert.ok(Object.keys(blueprint.firestore).length >= 26);
});

test('Dirty Dozen security invariants are enforced in firestore.rules', () => {
  // No blanket open reads/writes
  assert.equal(/allow\s+(read|write)\s*:\s*if\s+true\s*;/.test(rules), false);
  // Email verification required
  assert.ok(rules.includes('request.auth.token.email_verified == true'));
  // Financial collections restricted to isRestaurantOwner
  assert.ok(/match \/payments\/\{paymentId\}[\s\S]*?allow create: if[\s\S]*?isRestaurantOwner/.test(rules));
  assert.ok(/match \/payments\/\{paymentId\}[\s\S]*?allow update, delete: if false;/.test(rules));
  assert.ok(/match \/expenses\/\{expenseId\}[\s\S]*?allow get: if[\s\S]*?isRestaurantOwner/.test(rules));
  // Kitchen price tampering blocked on orderItems
  assert.ok(rules.includes('incoming().unitPricePaisa == existing().unitPricePaisa'));
  assert.ok(rules.includes('incoming().lineTotalPaisa == existing().lineTotalPaisa'));
  // QR token enumeration blocked
  assert.ok(/match \/qrTokens\/\{qrToken\}[\s\S]*?allow list: if isRestaurantOwner\(restaurantId\)/.test(rules));
  // QR order creation checks token existence & qrOrderingEnabled
  assert.ok(rules.includes('qrOrderingEnabled == true'));
  // User PII private isolation & role lock
  assert.ok(/match \/private\/\{docId\}[\s\S]*?allow list: if false;/.test(rules));
  assert.ok(/match \/users\/\{userId\}[\s\S]*?incoming\(\)\.roleId == existing\(\)\.roleId/.test(rules));
  // Strict key checks prevent shadow/ghost fields
  assert.ok(rules.includes('hasOnly('));
  // Temporal integrity
  assert.ok(rules.includes('request.time'));
  // Logo upload XSS / size guard & customer billing field bounds
  assert.ok(rules.includes('isValidLogoUrl('));
  assert.ok(rules.includes('customerName'));
  assert.ok(rules.includes('customerPan'));
  // Owner can edit bill item qty/totals while kitchen staff remains locked
  assert.ok(rules.includes("isRestaurantOwner(restaurantId) && incoming().diff(existing()).affectedKeys().hasOnly([\n                'name', 'qty', 'unitPricePaisa'"));
});
