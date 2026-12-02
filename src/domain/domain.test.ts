import test from 'node:test';
import assert from 'node:assert/strict';
import {
  nprToPaisa,
  paisaToNprString,
  calculateConsolidatedBill,
  calculatePaymentSummary,
  roundPaisaToNearestRupee,
} from './money';
import {
  canTransitionOrderStatus,
  calculateOrderSubtotalPaisa,
  consolidateSessionOrderSubtotals,
  formatOrderNumber,
} from './orders';
import {
  getBaseUnit,
  toBaseQty,
  formatBaseQty,
  computeOrderRecipeDemands,
  checkStockShortages,
  applyReserveToIngredient,
  applyConsumeReservation,
  applyReleaseReservation,
  computeWeightedAverageCostPaisa,
  computeInventoryValuationPaisa,
  computeProfitReport,
} from './inventory';
import { assertPermission, assertTenantAccess, hasPermission } from './rbac';
import { getNepaliDateKey, isDateKeyInPeriod } from './time';
import { buildWeeklyDailyRevenueSeries } from './reports';
import {
  addOrIncrementQrCartItem,
  calculateQrCartSummary,
  filterPublicMenuItems,
  getMenuItemQtyInCart,
  toggleQrCartItemModifier,
  updateQrCartItemQty,
} from './qrMenu';
import {
  buildConsolidatedReceiptLines,
  computeOrderItemLineTotalPaisa,
  formatBillReference,
  formatCustomerBillingMeta,
  formatThermalAmount,
  hasCustomerBillingDetails,
  normalizeCustomerBillingDetails,
  summarizeBillPayments,
} from './billing';
import {
  computeContainedDimensions,
  isValidLogoUrl,
  validateLogoFileMeta,
} from '../utils/logo';
import type { Ingredient, MenuItem, Order, RecipeLine, StockReservation } from './types';

test('Monetary arithmetic converts NPR <-> Paisa without floating point drift', () => {
  assert.equal(nprToPaisa('250.50'), 25050);
  assert.equal(nprToPaisa('0.10') + nprToPaisa('0.20'), 30);
  assert.equal(paisaToNprString(25050), 'रू 250.50');
  assert.equal(paisaToNprString(120000), 'रू 1,200');
  assert.equal(roundPaisaToNearestRupee(25050), 25100);
  assert.equal(roundPaisaToNearestRupee(25049), 25000);
});

test('Consolidated bill across multiple order rounds with Nepal 10% service charge & 13% VAT', () => {
  // Round 1: 2x Chicken Momo @ 220 = 440.00
  const round1Subtotal = calculateOrderSubtotalPaisa([
    { qty: 2, unitPricePaisa: 22000, modifierTotalPaisa: 0, status: 'SERVED' },
  ]);
  // Round 2: 1x Dal Bhat @ 350 + 2x Masala Chiya @ 60 = 470.00
  const round2Subtotal = calculateOrderSubtotalPaisa([
    { qty: 1, unitPricePaisa: 35000, modifierTotalPaisa: 0, status: 'READY' },
    { qty: 2, unitPricePaisa: 6000, modifierTotalPaisa: 0, status: 'READY' },
  ]);
  // Cancelled Round 3 must NOT be billed
  const orders: Pick<Order, 'status' | 'subtotalPaisa'>[] = [
    { status: 'SERVED', subtotalPaisa: round1Subtotal },
    { status: 'READY', subtotalPaisa: round2Subtotal },
    { status: 'CANCELLED', subtotalPaisa: 50000 },
  ];
  const consolidated = consolidateSessionOrderSubtotals(orders);
  assert.equal(consolidated.activeRoundCount, 2);
  assert.equal(consolidated.subtotalPaisa, 91000); // Rs. 910.00

  const bill = calculateConsolidatedBill({
    subtotalPaisa: consolidated.subtotalPaisa,
    discountPaisa: 1000, // Rs. 10.00 discount -> 900.00 net
    serviceChargeBps: 1000, // 10% -> 90.00 -> 990.00
    vatRateBps: 1300, // 13% on 990.00 -> 128.70
    pricesIncludeVat: false,
  });
  assert.equal(bill.serviceChargePaisa, 9000);
  assert.equal(bill.vatPaisa, 12870);
  assert.equal(bill.grandTotalPaisa, 111870); // Rs. 1,118.70
});

test('Partial payments, split methods, and refunds preserve accurate outstanding balance', () => {
  const grandTotal = 111870;
  // Partial payment via eSewa (500.00) + Cash (618.70)
  const partial = calculatePaymentSummary(grandTotal, [
    { type: 'PAYMENT', amountPaisa: 50000 },
  ]);
  assert.equal(partial.paidPaisa, 50000);
  assert.equal(partial.outstandingPaisa, 61870);

  const settled = calculatePaymentSummary(grandTotal, [
    { type: 'PAYMENT', amountPaisa: 50000 },
    { type: 'PAYMENT', amountPaisa: 61870 },
  ]);
  assert.equal(settled.outstandingPaisa, 0);

  // Refund of 100.00 increases outstanding back or records net collected accurately
  const afterRefund = calculatePaymentSummary(grandTotal, [
    { type: 'PAYMENT', amountPaisa: 50000 },
    { type: 'PAYMENT', amountPaisa: 61870 },
    { type: 'REFUND', amountPaisa: 10000 },
  ]);
  assert.equal(afterRefund.netCollectedPaisa, 101870);
  assert.equal(afterRefund.outstandingPaisa, 10000);
});

test('Order state machine enforces valid transitions and role boundaries', () => {
  assert.equal(canTransitionOrderStatus('SUBMITTED', 'ACCEPTED', 'KITCHEN_STAFF'), true);
  assert.equal(canTransitionOrderStatus('ACCEPTED', 'PREPARING', 'KITCHEN_STAFF'), true);
  assert.equal(canTransitionOrderStatus('PREPARING', 'READY', 'KITCHEN_STAFF'), true);
  // Kitchen staff cannot jump straight to COMPLETED or skip steps
  assert.equal(canTransitionOrderStatus('READY', 'COMPLETED', 'KITCHEN_STAFF'), false);
  assert.equal(canTransitionOrderStatus('SUBMITTED', 'READY', 'KITCHEN_STAFF'), false);
  // Owner can mark READY -> SERVED -> COMPLETED
  assert.equal(canTransitionOrderStatus('READY', 'SERVED', 'OWNER'), true);
  assert.equal(canTransitionOrderStatus('SERVED', 'COMPLETED', 'OWNER'), true);
  assert.equal(formatOrderNumber(7), 'ORD-0007');
});

test('Inventory unit conversion, recipe reservation, single consumption, and cancellation release', () => {
  assert.equal(getBaseUnit('kg'), 'g');
  assert.equal(getBaseUnit('l'), 'ml');
  assert.equal(toBaseQty(2.5, 'kg'), 2500);
  assert.equal(formatBaseQty(1750, 'kg'), '1.75 kg');

  const chicken: Ingredient = {
    id: 'ing_chicken',
    name: 'Chicken Mince',
    displayUnit: 'kg',
    baseUnit: 'g',
    currentBaseQty: 1000,
    reservedBaseQty: 0,
    minThresholdBaseQty: 300,
    avgCostPerBaseUnitPaisa: 45, // Rs. 450/kg = 45 paisa/g
  };

  const recipes: Record<string, RecipeLine[]> = {
    item_momo: [
      { id: 'r1', ingredientId: 'ing_chicken', ingredientName: 'Chicken Mince', baseUnit: 'g', baseQtyPerServing: 150 },
    ],
  };

  const demands = computeOrderRecipeDemands([{ menuItemId: 'item_momo', qty: 3 }], recipes);
  assert.equal(demands[0].requiredBaseQty, 450);
  assert.equal(checkStockShortages(demands, { ing_chicken: chicken }).length, 0);

  // Reserve 450g
  const reservedIng = applyReserveToIngredient(chicken, 450, false);
  assert.equal(reservedIng.reservedBaseQty, 450);
  assert.equal(reservedIng.currentBaseQty, 1000);

  // Shortage check blocks 4 more plates (600g needed, only 550g available)
  const overDemand = computeOrderRecipeDemands([{ menuItemId: 'item_momo', qty: 4 }], recipes);
  assert.equal(checkStockShortages(overDemand, { ing_chicken: reservedIng }).length, 1);
  assert.throws(() => applyReserveToIngredient(reservedIng, 600, false), /Insufficient stock/);

  // Consume reservation once; second attempt must be a no-op (prevents duplicate deduction)
  const reservation: StockReservation = {
    id: 'res_1',
    orderId: 'ord_1',
    orderItemId: 'oi_1',
    ingredientId: 'ing_chicken',
    baseQty: 450,
    status: 'RESERVED',
  };
  const firstConsume = applyConsumeReservation(reservedIng, reservation);
  assert.equal(firstConsume.consumedNow, true);
  assert.equal(firstConsume.ingredient.currentBaseQty, 550);
  assert.equal(firstConsume.ingredient.reservedBaseQty, 0);

  const duplicateConsume = applyConsumeReservation(firstConsume.ingredient, firstConsume.reservation);
  assert.equal(duplicateConsume.consumedNow, false);
  assert.equal(duplicateConsume.ingredient.currentBaseQty, 550);

  // Cancellation releases unused reservation
  const ingWithSecondRes = applyReserveToIngredient(firstConsume.ingredient, 300, false);
  const secondRes: StockReservation = {
    id: 'res_2',
    orderId: 'ord_2',
    orderItemId: 'oi_2',
    ingredientId: 'ing_chicken',
    baseQty: 300,
    status: 'RESERVED',
  };
  const released = applyReleaseReservation(ingWithSecondRes, secondRes);
  assert.equal(released.releasedNow, true);
  assert.equal(released.ingredient.currentBaseQty, 550);
  assert.equal(released.ingredient.reservedBaseQty, 0);
});

test('Weighted average cost, inventory valuation, and profit vs revenue separation', () => {
  const newAvg = computeWeightedAverageCostPaisa(1000, 40, 2000, 100000); // 40,000 + 100,000 / 3000 = 46.67
  assert.equal(newAvg, 46.67);

  const val = computeInventoryValuationPaisa([
    {
      id: 'i1',
      name: 'Chicken',
      displayUnit: 'kg',
      baseUnit: 'g',
      currentBaseQty: 3000,
      reservedBaseQty: 0,
      minThresholdBaseQty: 500,
      avgCostPerBaseUnitPaisa: 46.67,
    },
  ]);
  assert.equal(val, 140010);

  const report = computeProfitReport({
    grossSalesPaisa: 100000,
    collectedPaymentsPaisa: 80000,
    refundsPaisa: 5000,
    outstandingReceivablesPaisa: 25000,
    estimatedFoodCostPaisa: 35000,
    operatingExpensesPaisa: 15000,
  });
  assert.equal(report.netCollectedPaisa, 75000);
  assert.equal(report.estimatedGrossProfitPaisa, 65000);
  assert.equal(report.estimatedNetProfitPaisa, 50000);
  assert.notEqual(report.grossSalesPaisa, report.estimatedGrossProfitPaisa);
});

test('RBAC & Multi-Tenant Isolation guards deny unauthorized staff financial access & cross-tenant access', () => {
  assert.equal(hasPermission('KITCHEN_STAFF', 'UPDATE_KITCHEN_ORDER'), true);
  assert.equal(hasPermission('KITCHEN_STAFF', 'RECORD_WASTAGE'), true);
  assert.equal(hasPermission('KITCHEN_STAFF', 'TOGGLE_MENU_AVAILABILITY'), true);
  assert.equal(hasPermission('KITCHEN_STAFF', 'ACCESS_BILLING'), false);
  assert.equal(hasPermission('KITCHEN_STAFF', 'ISSUE_REFUND'), false);
  assert.equal(hasPermission('KITCHEN_STAFF', 'VIEW_REPORTS'), false);
  assert.throws(() => assertPermission('KITCHEN_STAFF', 'ACCESS_BILLING'), /Forbidden/);
  assert.throws(() => assertTenantAccess('rest_1', 'rest_2'), /cross-tenant/);
});

test('Asia/Kathmandu (+05:45) operational date grouping & period filters', () => {
  // 2026-11-26 20:00 UTC is 2026-11-27 01:45 NPT
  const utcMs = Date.UTC(2026, 10, 26, 20, 0, 0);
  assert.equal(getNepaliDateKey(utcMs), '2026-11-27');
  assert.equal(isDateKeyInPeriod('2026-11-27', 'DAILY', '2026-11-27'), true);
  assert.equal(isDateKeyInPeriod('2026-11-21', 'WEEKLY', '2026-11-27'), true);
  assert.equal(isDateKeyInPeriod('2026-11-19', 'WEEKLY', '2026-11-27'), false);
  assert.equal(isDateKeyInPeriod('2026-11-01', 'MONTHLY', '2026-11-27'), true);
});

test('Peak-hour 5-table simulation benchmark completes 500 round consolidations well under 50ms', () => {
  const start = performance.now();
  let cumulativePaisa = 0;
  for (let round = 0; round < 500; round++) {
    const sub = calculateOrderSubtotalPaisa([
      { qty: 2, unitPricePaisa: 22000, modifierTotalPaisa: 2000, status: 'SERVED' },
      { qty: 1, unitPricePaisa: 35000, modifierTotalPaisa: 0, status: 'READY' },
    ]);
    const bill = calculateConsolidatedBill({
      subtotalPaisa: sub,
      discountPaisa: 0,
      serviceChargeBps: 1000,
      vatRateBps: 1300,
      pricesIncludeVat: false,
    });
    cumulativePaisa += bill.grandTotalPaisa;
  }
  const elapsed = performance.now() - start;
  assert.ok(cumulativePaisa > 0);
  assert.ok(elapsed < 50, `Expected <50ms, got ${elapsed}ms`);
});

test('Weekly daily revenue series aggregates 7 rolling days, fills empty days with zero, and nets refunds', () => {
  const result = buildWeeklyDailyRevenueSeries({
    referenceDateKey: '2026-11-29',
    window: 'ROLLING_7D',
    sessions: [
      { nepaliDate: '2026-11-22', grandTotalPaisa: 99900 }, // outside 7-day window
      { nepaliDate: '2026-11-23', grandTotalPaisa: 125050 }, // day 0
      { nepaliDate: '2026-11-26', grandTotalPaisa: 240000 }, // day 3
      { nepaliDate: '2026-11-26', grandTotalPaisa: 60000 },  // day 3 second session
      { nepaliDate: '2026-11-29', grandTotalPaisa: 180000 }, // today
    ],
    payments: [
      { nepaliDate: '2026-11-22', type: 'PAYMENT', amountPaisa: 99900 }, // outside
      { nepaliDate: '2026-11-23', type: 'PAYMENT', amountPaisa: 125050 },
      { nepaliDate: '2026-11-26', type: 'PAYMENT', amountPaisa: 300000 },
      { nepaliDate: '2026-11-26', type: 'REFUND', amountPaisa: 25000 },
      { nepaliDate: '2026-11-29', type: 'PAYMENT', amountPaisa: 150000 },
    ],
  });

  assert.equal(result.points.length, 7);
  assert.equal(result.startDateKey, '2026-11-23');
  assert.equal(result.endDateKey, '2026-11-29');

  assert.equal(result.points[0].grossSalesNpr, 1250.5);
  assert.equal(result.points[0].netCollectedNpr, 1250.5);
  assert.equal(result.points[0].sessionCount, 1);

  // Quiet middle day filled with 0
  assert.equal(result.points[1].dateKey, '2026-11-24');
  assert.equal(result.points[1].grossSalesPaisa, 0);
  assert.equal(result.points[1].netCollectedPaisa, 0);
  assert.equal(result.points[1].sessionCount, 0);

  // Peak day nets refund accurately: 3000 - 250 = 2750 NPR
  assert.equal(result.points[3].dateKey, '2026-11-26');
  assert.equal(result.points[3].grossSalesNpr, 3000);
  assert.equal(result.points[3].netCollectedNpr, 2750);
  assert.equal(result.points[3].sessionCount, 2);

  assert.equal(result.points[6].isToday, true);
  assert.equal(result.totalGrossSalesPaisa, 605050);
  assert.equal(result.totalNetCollectedPaisa, 550050);
  assert.equal(result.totalSessions, 4);
  assert.equal(result.peakDay?.dateKey, '2026-11-26');
});

test('Weekly daily revenue series supports Sun-Sat calendar week window', () => {
  // 2026-11-26 is a Thursday -> Sun Nov 22 to Sat Nov 28
  const result = buildWeeklyDailyRevenueSeries({
    referenceDateKey: '2026-11-26',
    window: 'CALENDAR_WEEK',
    sessions: [
      { nepaliDate: '2026-11-22', grandTotalPaisa: 50000 },
      { nepaliDate: '2026-11-26', grandTotalPaisa: 100000 },
    ],
    payments: [],
  });

  assert.equal(result.points.length, 7);
  assert.equal(result.startDateKey, '2026-11-22');
  assert.equal(result.endDateKey, '2026-11-28');
  assert.equal(result.points[0].weekdayLabel, 'Sun');
  assert.equal(result.points[6].weekdayLabel, 'Sat');
  assert.equal(result.points[0].grossSalesNpr, 500);
  assert.equal(result.points[4].isToday, true);
  assert.equal(result.totalGrossSalesPaisa, 150000);
});

test('QR menu filtering and Add to Order cart calculations enforce availability and modifier totals', () => {
  const momo: MenuItem = {
    id: 'item_momo',
    categoryId: 'cat_momos',
    name: 'Chicken Steam Momo',
    description: 'Steamed dumplings',
    pricePaisa: 22000,
    available: true,
    isPublic: true,
    prepMinutes: 14,
    modifiers: [{ id: 'mod_jhol', name: 'Add Jhol', pricePaisa: 3000 }],
  };
  const soldOutThali: MenuItem = {
    id: 'item_thali',
    categoryId: 'cat_thali',
    name: 'Mutton Thali',
    description: 'Sold out special',
    pricePaisa: 55000,
    available: false,
    isPublic: true,
    prepMinutes: 20,
    modifiers: [],
  };

  const avail = filterPublicMenuItems([momo, soldOutThali], {
    categoryId: 'ALL',
    searchQuery: '',
    availableOnly: true,
  });
  assert.equal(avail.length, 1);
  assert.equal(avail[0].id, 'item_momo');

  const searched = filterPublicMenuItems([momo, soldOutThali], {
    categoryId: 'ALL',
    searchQuery: 'thali',
    availableOnly: false,
  });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].id, 'item_thali');

  // Adding sold-out item is blocked
  let cart = addOrIncrementQrCartItem([], soldOutThali, () => 'k0');
  assert.equal(cart.length, 0);

  // Add available momo twice and apply modifier (+30 NPR)
  cart = addOrIncrementQrCartItem(cart, momo, () => 'k1');
  cart = addOrIncrementQrCartItem(cart, momo, () => 'k2');
  assert.equal(cart.length, 1);
  assert.equal(getMenuItemQtyInCart(cart, 'item_momo'), 2);

  cart = toggleQrCartItemModifier(cart, 'k1', momo.modifiers[0]);
  const summary = calculateQrCartSummary(cart);
  assert.equal(summary.itemCount, 2);
  assert.equal(summary.totalPaisa, 50000); // (220 + 30) * 2 = 500 NPR

  cart = updateQrCartItemQty(cart, 'k1', -2);
  assert.equal(cart.length, 0);
});

test('Customer billing details normalization, presence check, and summary formatting', () => {
  const empty = normalizeCustomerBillingDetails({});
  assert.equal(hasCustomerBillingDetails(empty), false);
  assert.equal(formatCustomerBillingMeta(empty), 'Walk-in Guest');

  const normalized = normalizeCustomerBillingDetails({
    customerName: '  Himalayan Treks Pvt. Ltd.  ',
    customerPhone: ' +977-9841000000 ',
    customerPan: ' 601234567 ',
    customerAddress: ' Thamel, Kathmandu ',
  });
  assert.equal(hasCustomerBillingDetails(normalized), true);
  assert.equal(normalized.customerName, 'Himalayan Treks Pvt. Ltd.');
  assert.equal(normalized.customerPan, '601234567');
  assert.equal(
    formatCustomerBillingMeta(normalized),
    'Himalayan Treks Pvt. Ltd. · Ph: +977-9841000000 · PAN/VAT: 601234567 · Thamel, Kathmandu',
  );
});

test('Restaurant logo file validation, dimension scaling, and URL safety checks', () => {
  assert.doesNotThrow(() => validateLogoFileMeta({ type: 'image/png', size: 120_000, name: 'logo.png' }));
  assert.throws(() => validateLogoFileMeta({ type: 'text/html', size: 500, name: 'bad.html' }));
  assert.throws(() => validateLogoFileMeta({ type: 'image/png', size: 6 * 1024 * 1024, name: 'huge.png' }));

  const scaled = computeContainedDimensions(800, 400, 192);
  assert.deepEqual(scaled, { width: 192, height: 96 });
  assert.deepEqual(computeContainedDimensions(120, 120, 192), { width: 120, height: 120 });

  assert.equal(isValidLogoUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isValidLogoUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isValidLogoUrl('javascript:alert(1)'), false);
});

test('Consolidated receipt lines merge matching active dishes, exclude cancelled items, and summarize payments', () => {
  assert.equal(computeOrderItemLineTotalPaisa(3, 22000, 3000), 75000);
  assert.equal(formatBillReference('sess_1733_abcd12', '2026-12-02'), 'INV-20261202-BCD12');
  assert.equal(formatThermalAmount(111870), '1,118.70');
  assert.equal(formatThermalAmount(50000), '500.00');

  const lines = buildConsolidatedReceiptLines([
    {
      menuItemId: 'm1',
      name: 'Chicken Momo',
      qty: 2,
      unitPricePaisa: 22000,
      modifierTotalPaisa: 0,
      lineTotalPaisa: 44000,
      status: 'SERVED',
    },
    {
      menuItemId: 'm1',
      name: 'Chicken Momo',
      qty: 1,
      unitPricePaisa: 22000,
      modifierTotalPaisa: 0,
      lineTotalPaisa: 22000,
      status: 'READY',
    },
    {
      menuItemId: 'm1',
      name: 'Chicken Momo',
      qty: 1,
      unitPricePaisa: 22000,
      modifierTotalPaisa: 3000,
      lineTotalPaisa: 25000,
      modifierSummary: 'Add Jhol',
      status: 'SERVED',
    },
    {
      menuItemId: 'm2',
      name: 'Cancelled Coke',
      qty: 2,
      unitPricePaisa: 8000,
      modifierTotalPaisa: 0,
      lineTotalPaisa: 16000,
      status: 'CANCELLED',
    },
  ]);

  assert.equal(lines.length, 2);
  assert.equal(lines[0].name, 'Chicken Momo');
  assert.equal(lines[0].qty, 3);
  assert.equal(lines[0].lineTotalPaisa, 66000);
  assert.equal(lines[1].qty, 1);
  assert.equal(lines[1].effectiveUnitPaisa, 25000);
  assert.equal(lines[1].modifierSummary, 'Add Jhol');

  const summary = summarizeBillPayments([
    { type: 'PAYMENT', method: 'FONEPAY', amountPaisa: 50000 },
    { type: 'PAYMENT', method: 'CASH', amountPaisa: 40000 },
    { type: 'PAYMENT', method: 'CASH', amountPaisa: 20000 },
    { type: 'REFUND', method: 'CASH', amountPaisa: 10000 },
  ]);
  assert.equal(summary.totalPaidPaisa, 110000);
  assert.equal(summary.totalRefundedPaisa, 10000);
  assert.equal(summary.netCollectedPaisa, 100000);
  assert.deepEqual(summary.byMethod, [
    { method: 'FONEPAY', amountPaisa: 50000 },
    { method: 'CASH', amountPaisa: 60000 },
  ]);
});

