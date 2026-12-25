import { InventoryItem, WarehouseOpLine, WarehouseOpType } from '../types/erp';

/**
 * بناء أسطر عملية المخزن من الكميات المدخلة، بنفس منطق شاشة عمليات المخازن:
 * جرد (الفعلي مختلف عن النظام)، تحويل (كمية موجبة)، تسوية (فرق غير صفري).
 */
export function buildWarehouseOpLines(
  items: InventoryItem[],
  warehouseId: string,
  opType: WarehouseOpType,
  inputs: Record<string, number>
): WarehouseOpLine[] {
  const lines: WarehouseOpLine[] = [];
  items.forEach((itm) => {
    const sysQty = itm.stocks[warehouseId] ?? 0;
    const val = inputs[itm.id];
    if (val === undefined) return;

    if (opType === 'stocktake') {
      if (val !== sysQty) {
        lines.push({
          itemId: itm.id,
          itemName: itm.name,
          systemQty: sysQty,
          actualQty: val,
          diff: val - sysQty,
        });
      }
    } else if (opType === 'transfer') {
      if (val > 0) {
        lines.push({
          itemId: itm.id,
          itemName: itm.name,
          systemQty: sysQty,
          actualQty: val,
          diff: -val,
        });
      }
    } else {
      // adjust: val is adjustment delta (+ or -)
      if (val !== 0) {
        lines.push({
          itemId: itm.id,
          itemName: itm.name,
          systemQty: sysQty,
          actualQty: sysQty + val,
          diff: val,
        });
      }
    }
  });
  return lines;
}

/** تطبيق أسطر العملية على أرصدة الأصناف، بنفس منطق شاشة عمليات المخازن. */
export function applyWarehouseOpToItems(
  items: InventoryItem[],
  lines: WarehouseOpLine[],
  opType: WarehouseOpType,
  warehouseId: string,
  targetWarehouseId: string
): InventoryItem[] {
  return items.map((itm) => {
    const line = lines.find((l) => l.itemId === itm.id);
    if (!line) return itm;
    const curr = itm.stocks[warehouseId] ?? 0;
    if (opType === 'stocktake') {
      return { ...itm, stocks: { ...itm.stocks, [warehouseId]: line.actualQty } };
    }
    if (opType === 'transfer') {
      const targetCurr = itm.stocks[targetWarehouseId] ?? 0;
      return {
        ...itm,
        stocks: {
          ...itm.stocks,
          [warehouseId]: curr - line.actualQty,
          [targetWarehouseId]: targetCurr + line.actualQty,
        },
      };
    }
    return { ...itm, stocks: { ...itm.stocks, [warehouseId]: curr + line.diff } };
  });
}
