import type { BaseUnit, Ingredient, MeasurementUnit, RecipeLine, StockReservation } from './types';

export function getBaseUnit(unit: MeasurementUnit): BaseUnit {
  if (unit === 'kg' || unit === 'g') return 'g';
  if (unit === 'l' || unit === 'ml') return 'ml';
  return 'pcs';
}

export function toBaseQty(qty: number, unit: MeasurementUnit): number {
  if (!Number.isFinite(qty) || qty < 0) {
    throw new Error('Quantity must be a non-negative number');
  }
  if (unit === 'kg' || unit === 'l') {
    return Math.round(qty * 1000);
  }
  return Math.round(qty);
}

export function formatBaseQty(baseQty: number, displayUnit: MeasurementUnit): string {
  const safe = Math.trunc(baseQty);
  if (displayUnit === 'kg') {
    return `${(safe / 1000).toFixed(2).replace(/\.?0+$/, '')} kg`;
  }
  if (displayUnit === 'l') {
    return `${(safe / 1000).toFixed(2).replace(/\.?0+$/, '')} l`;
  }
  return `${safe} ${displayUnit}`;
}

export function getAvailableBaseQty(ing: Pick<Ingredient, 'currentBaseQty' | 'reservedBaseQty'>): number {
  return Math.trunc(ing.currentBaseQty) - Math.trunc(ing.reservedBaseQty);
}

export interface RecipeDemand {
  ingredientId: string;
  ingredientName: string;
  requiredBaseQty: number;
}

export function computeOrderRecipeDemands(
  items: { menuItemId: string; qty: number }[],
  recipesByMenuItemId: Record<string, RecipeLine[]>,
): RecipeDemand[] {
  const aggregated = new Map<string, RecipeDemand>();
  for (const item of items) {
    const lines = recipesByMenuItemId[item.menuItemId] || [];
    for (const line of lines) {
      const need = Math.trunc(line.baseQtyPerServing) * Math.max(0, Math.trunc(item.qty));
      if (need <= 0) continue;
      const prev = aggregated.get(line.ingredientId);
      if (prev) {
        prev.requiredBaseQty += need;
      } else {
        aggregated.set(line.ingredientId, {
          ingredientId: line.ingredientId,
          ingredientName: line.ingredientName,
          requiredBaseQty: need,
        });
      }
    }
  }
  return Array.from(aggregated.values());
}

export interface StockShortage {
  ingredientId: string;
  ingredientName: string;
  requiredBaseQty: number;
  availableBaseQty: number;
}

export function checkStockShortages(
  demands: RecipeDemand[],
  ingredientsById: Record<string, Ingredient>,
): StockShortage[] {
  const shortages: StockShortage[] = [];
  for (const d of demands) {
    const ing = ingredientsById[d.ingredientId];
    const available = ing ? getAvailableBaseQty(ing) : 0;
    if (available < d.requiredBaseQty) {
      shortages.push({
        ingredientId: d.ingredientId,
        ingredientName: ing?.name || d.ingredientName,
        requiredBaseQty: d.requiredBaseQty,
        availableBaseQty: available,
      });
    }
  }
  return shortages;
}

/**
 * Pure simulation helpers for transaction-safe inventory lifecycle:
 * Reserve -> Consume (idempotent) -> Release
 */
export function applyReserveToIngredient(
  ing: Ingredient,
  baseQty: number,
  allowNegativeOverride: boolean,
): Ingredient {
  const available = getAvailableBaseQty(ing);
  if (!allowNegativeOverride && available < baseQty) {
    throw new Error(`Insufficient stock for ${ing.name}: need ${baseQty}${ing.baseUnit}, available ${available}${ing.baseUnit}`);
  }
  return {
    ...ing,
    reservedBaseQty: ing.reservedBaseQty + baseQty,
  };
}

export function applyConsumeReservation(
  ing: Ingredient,
  reservation: StockReservation,
): { ingredient: Ingredient; reservation: StockReservation; consumedNow: boolean } {
  if (reservation.status !== 'RESERVED') {
    // Duplicate deduction guard: already CONSUMED or RELEASED
    return { ingredient: ing, reservation, consumedNow: false };
  }
  return {
    ingredient: {
      ...ing,
      currentBaseQty: ing.currentBaseQty - reservation.baseQty,
      reservedBaseQty: Math.max(0, ing.reservedBaseQty - reservation.baseQty),
    },
    reservation: {
      ...reservation,
      status: 'CONSUMED',
    },
    consumedNow: true,
  };
}

export function applyReleaseReservation(
  ing: Ingredient,
  reservation: StockReservation,
): { ingredient: Ingredient; reservation: StockReservation; releasedNow: boolean } {
  if (reservation.status !== 'RESERVED') {
    return { ingredient: ing, reservation, releasedNow: false };
  }
  return {
    ingredient: {
      ...ing,
      reservedBaseQty: Math.max(0, ing.reservedBaseQty - reservation.baseQty),
    },
    reservation: {
      ...reservation,
      status: 'RELEASED',
    },
    releasedNow: true,
  };
}

export function computeWeightedAverageCostPaisa(
  existingBaseQty: number,
  existingAvgCostPaisa: number,
  purchasedBaseQty: number,
  purchaseTotalCostPaisa: number,
): number {
  const safeExistingQty = Math.max(0, existingBaseQty);
  const safePurchasedQty = Math.max(0, purchasedBaseQty);
  const totalQty = safeExistingQty + safePurchasedQty;
  if (totalQty <= 0) return 0;
  const existingValue = safeExistingQty * Math.max(0, existingAvgCostPaisa);
  const totalValue = existingValue + Math.max(0, purchaseTotalCostPaisa);
  return Math.round((totalValue / totalQty) * 100) / 100;
}

export function computeInventoryValuationPaisa(ingredients: Ingredient[]): number {
  let total = 0;
  for (const ing of ingredients) {
    if (ing.currentBaseQty <= 0) continue;
    total += Math.round(ing.currentBaseQty * ing.avgCostPerBaseUnitPaisa);
  }
  return total;
}

export function computeProfitReport(params: {
  grossSalesPaisa: number;
  collectedPaymentsPaisa: number;
  refundsPaisa: number;
  outstandingReceivablesPaisa: number;
  estimatedFoodCostPaisa: number;
  operatingExpensesPaisa: number;
}) {
  // Never represent revenue as profit: Gross Profit = Gross Sales - Estimated COGS;
  // Net Operating Estimate = Gross Profit - Operating Expenses
  const netSalesPaisa = params.grossSalesPaisa;
  const netCollectedPaisa = params.collectedPaymentsPaisa - params.refundsPaisa;
  const estimatedGrossProfitPaisa = netSalesPaisa - params.estimatedFoodCostPaisa;
  const estimatedNetProfitPaisa = estimatedGrossProfitPaisa - params.operatingExpensesPaisa;
  return {
    grossSalesPaisa: params.grossSalesPaisa,
    collectedPaymentsPaisa: params.collectedPaymentsPaisa,
    refundsPaisa: params.refundsPaisa,
    netCollectedPaisa,
    outstandingReceivablesPaisa: params.outstandingReceivablesPaisa,
    estimatedFoodCostPaisa: params.estimatedFoodCostPaisa,
    operatingExpensesPaisa: params.operatingExpensesPaisa,
    estimatedGrossProfitPaisa,
    estimatedNetProfitPaisa,
  };
}
