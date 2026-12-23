import { InventoryItem, InvoiceDocument, InvoiceLine } from '../types/erp';

/** Line discount/total with the discount rounded to piasters. Extracted
 * unchanged from DocumentEditorView so the math is unit-testable. */
export function calcLineTotals(qty: number, price: number, discountPercent: number) {
  const gross = qty * price;
  const discount = Math.round(((gross * discountPercent) / 100) * 100) / 100;
  return { discount, total: Math.max(0, gross - discount) };
}

export function sumQtyByItemId(docLines: InvoiceLine[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const l of docLines) {
    map.set(l.itemId, (map.get(l.itemId) || 0) + l.qty);
  }
  return map;
}

/** Clone an invoice's lines for editing, clamping qty/price/discount and
 * backfilling sku/name/unit/cost from the catalog when missing. */
export function cloneInvoiceLinesWithCatalog(
  inv: InvoiceDocument,
  items: InventoryItem[]
): InvoiceLine[] {
  return (inv.lines || []).map((l) => {
    const catalogItem = items.find((it) => it.id === l.itemId);
    const qty = Math.max(1, Number(l.qty) || 1);
    const price = Math.max(0, Number(l.price) || 0);
    const pct = Math.max(0, Math.min(100, Number(l.discountPercent) || 0));
    const computed =
      pct > 0
        ? calcLineTotals(qty, price, pct)
        : {
            discount: Math.max(0, Math.min(qty * price, Number(l.discount) || 0)),
            total: Math.max(0, qty * price - Math.max(0, Number(l.discount) || 0)),
          };
    return {
      itemId: l.itemId,
      sku: l.sku || catalogItem?.sku || '',
      itemName: l.itemName || catalogItem?.name || 'صنف',
      unit: l.unit || catalogItem?.unit || 'قطعة',
      qty,
      price,
      costAtSale: Number(l.costAtSale) || catalogItem?.costPrice || price,
      discountPercent: pct,
      discount: computed.discount,
      total: computed.total,
    };
  });
}
