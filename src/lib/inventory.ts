import { InventoryItem } from '../types/erp';

// Pure inventory logic extracted from InventoryView (Phase 15), same calculations.

export function itemQty(item: InventoryItem, warehouseFilter: string, totalStock: (i: InventoryItem) => number): number {
  return warehouseFilter === 'all' ? totalStock(item) : item.stocks[warehouseFilter] ?? 0;
}

export function listCategories(items: InventoryItem[]): string[] {
  return Array.from(new Set(items.map((i) => i.category).filter(Boolean)));
}

export interface InventoryFilter {
  search: string;
  categoryFilter: string;
  warehouseFilter: string;
  onlyLowStock: boolean;
}

export function filterInventoryItems(
  items: InventoryItem[],
  filter: InventoryFilter,
  helpers: {
    totalStock: (i: InventoryItem) => number;
    normalize: (s: string) => string;
    rank: (q: string, primary: string, secondary: (string | undefined)[]) => number;
  },
): InventoryItem[] {
  const q = helpers.normalize(filter.search);
  const base = items.filter((item) => {
    if (filter.categoryFilter !== 'all' && item.category !== filter.categoryFilter) return false;
    const qty = itemQty(item, filter.warehouseFilter, helpers.totalStock);
    if (filter.onlyLowStock && qty > item.minStock) return false;
    return true;
  });
  if (!q) return base;
  return base
    .map((item) => ({ item, rank: helpers.rank(q, item.name, [item.sku, item.category]) }))
    .filter((entry) => entry.rank !== -1)
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.item);
}

export function totalInventoryCostValue(
  items: InventoryItem[],
  warehouseFilter: string,
  totalStock: (i: InventoryItem) => number,
): number {
  return items.reduce((sum, item) => sum + itemQty(item, warehouseFilter, totalStock) * item.costPrice, 0);
}
