import type { MenuItem, MenuModifier } from './types';

export interface QrCartLine {
  key: string;
  menuItem: MenuItem;
  qty: number;
  modifiers: MenuModifier[];
  notes: string;
}

export interface MenuFilterOptions {
  categoryId: string;
  searchQuery: string;
  availableOnly: boolean;
}

export function filterPublicMenuItems(
  items: MenuItem[],
  options: MenuFilterOptions,
): MenuItem[] {
  const q = options.searchQuery.trim().toLowerCase();
  return items.filter((item) => {
    if (options.availableOnly && !item.available) return false;
    if (options.categoryId !== 'ALL' && item.categoryId !== options.categoryId) {
      return false;
    }
    if (q) {
      const hay = `${item.name} ${item.description || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function addOrIncrementQrCartItem(
  cart: QrCartLine[],
  item: MenuItem,
  makeKey: () => string = () =>
    `${item.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
): QrCartLine[] {
  if (!item.available) return cart;
  const existing = cart.find(
    (line) =>
      line.menuItem.id === item.id &&
      line.modifiers.length === 0 &&
      !line.notes.trim(),
  );
  if (existing) {
    return cart.map((line) =>
      line.key === existing.key
        ? { ...line, qty: Math.min(100, line.qty + 1) }
        : line,
    );
  }
  return [
    ...cart,
    {
      key: makeKey(),
      menuItem: item,
      qty: 1,
      modifiers: [],
      notes: '',
    },
  ];
}

export function updateQrCartItemQty(
  cart: QrCartLine[],
  key: string,
  delta: number,
): QrCartLine[] {
  return cart
    .map((line) =>
      line.key === key
        ? { ...line, qty: Math.min(100, line.qty + delta) }
        : line,
    )
    .filter((line) => line.qty > 0);
}

export function toggleQrCartItemModifier(
  cart: QrCartLine[],
  key: string,
  mod: MenuModifier,
): QrCartLine[] {
  return cart.map((line) => {
    if (line.key !== key) return line;
    const exists = line.modifiers.some((m) => m.id === mod.id);
    return {
      ...line,
      modifiers: exists
        ? line.modifiers.filter((m) => m.id !== mod.id)
        : [...line.modifiers, mod],
    };
  });
}

export function calculateQrCartLineTotalPaisa(line: QrCartLine): number {
  const modSum = line.modifiers.reduce((sum, m) => sum + m.pricePaisa, 0);
  return (line.menuItem.pricePaisa + modSum) * line.qty;
}

export function calculateQrCartSummary(cart: QrCartLine[]): {
  itemCount: number;
  totalPaisa: number;
} {
  let itemCount = 0;
  let totalPaisa = 0;
  for (const line of cart) {
    itemCount += line.qty;
    totalPaisa += calculateQrCartLineTotalPaisa(line);
  }
  return { itemCount, totalPaisa };
}

export function getMenuItemQtyInCart(
  cart: QrCartLine[],
  menuItemId: string,
): number {
  return cart.reduce(
    (sum, line) => (line.menuItem.id === menuItemId ? sum + line.qty : sum),
    0,
  );
}
