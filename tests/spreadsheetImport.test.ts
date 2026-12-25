import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeDigits,
  parseInventoryRows,
  parsePriceLineRows,
  parseSmartNumber,
  readSpreadsheetRows,
} from '../src/lib/spreadsheetImport';

test('normalizeDigits converts Arabic-Indic and Eastern digits', () => {
  assert.equal(normalizeDigits('١٢٣٤٥'), '12345');
  assert.equal(normalizeDigits('۱۲۳'), '123');
  assert.equal(normalizeDigits('A1ب2'), 'A1ب2');
});

test('parseSmartNumber handles separators, currency, percent and Arabic digits', () => {
  assert.equal(parseSmartNumber('1,250.50'), 1250.5);
  assert.equal(parseSmartNumber('٢٥٠ ج.م'), 250);
  assert.equal(parseSmartNumber('15%'), 15);
  assert.equal(parseSmartNumber('١٬٢٥٠٫٥'), 1250.5);
  assert.equal(parseSmartNumber(42), 42);
  assert.equal(parseSmartNumber(''), 0);
  assert.equal(parseSmartNumber('لا يوجد', 7), 7);
  assert.equal(parseSmartNumber(Number.NaN, 3), 3);
});

test('parseInventoryRows maps Arabic headers and clamps values', () => {
  const rows = parseInventoryRows([
    ['الكود', 'اسم الصنف', 'التصنيف', 'الوحدة', 'سعر الشراء', 'سعر البيع', 'الخصم', 'الكمية', 'الحد الأدنى'],
    ['A1', 'ماسورة صرف', 'سباكة', 'ماسورة', '٨٠', '1,200', '150', '-5', '3'],
    ['', '', 'سباكة', '', '', '', '', '', ''],
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    sku: 'A1',
    name: 'ماسورة صرف',
    category: 'سباكة',
    unit: 'ماسورة',
    costPrice: 80,
    salePrice: 1200,
    discountPercent: 100,
    qty: 0,
    minStock: 3,
  });
});

test('parseInventoryRows combines brand, system and size and infers unit', () => {
  const rows = parseInventoryRows([
    ['اسم الصنف', 'الماركة', 'النظام', 'المقاس', 'سعر البيع'],
    ['غراء لاصق', 'براند', 'صرف', '250 مل', '95'],
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'غراء لاصق - 250 مل (براند)');
  assert.equal(rows[0].category, 'صرف (براند)');
  assert.equal(rows[0].unit, 'عبوة');
  assert.equal(rows[0].salePrice, 95);
});

test('parseInventoryRows headerless fallbacks by column count', () => {
  assert.deepEqual(parseInventoryRows([['صنف واحد']]), [
    { sku: '', name: 'صنف واحد', category: 'عام', unit: 'قطعة' },
  ]);
  assert.equal(parseInventoryRows([['صنف', '250']])[0].salePrice, 250);
  assert.deepEqual(parseInventoryRows([['SKU1', 'صنف']])[0].sku, 'SKU1');
  const three = parseInventoryRows([['SKU2', 'صنف', '300']])[0];
  assert.equal(three.sku, 'SKU2');
  assert.equal(three.salePrice, 300);
  const numericFirst = parseInventoryRows([['12345', '300', '10']])[0];
  assert.equal(numericFirst.sku, '12345');
  assert.equal(numericFirst.discountPercent, 10);
});

test('parseInventoryRows empty input and blank rows', () => {
  assert.deepEqual(parseInventoryRows([]), []);
  assert.deepEqual(parseInventoryRows([[], ['']]), []);
});

test('parsePriceLineRows with headers keeps qty at least 1 and clamps discount', () => {
  const rows = parsePriceLineRows([
    ['الكود', 'اسم الصنف', 'الكمية', 'السعر', 'الخصم'],
    ['A1', 'صنف', '0', '200', '120'],
    ['', '', '2', '50', '5'],
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { key: 'A1', nameHint: 'صنف', qty: 1, price: 200, discountPercent: 100 });
});

test('parsePriceLineRows headerless positional columns', () => {
  const rows = parsePriceLineRows([
    ['A1', '٣', '150', '10'],
    ['A2'],
    [''],
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { key: 'A1', qty: 3, price: 150, discountPercent: 10 });
  assert.deepEqual(rows[1], { key: 'A2', qty: 1, price: undefined, discountPercent: undefined });
  assert.deepEqual(parsePriceLineRows([]), []);
});

test('readSpreadsheetRows reads CSV text without the Excel parser path', async () => {
  const file = new File(['الكود,اسم الصنف,السعر\nA1,"صنف, خاص",250\n'], 'items.csv', {
    type: 'text/csv',
  });
  assert.deepEqual(await readSpreadsheetRows(file), [
    ['الكود', 'اسم الصنف', 'السعر'],
    ['A1', 'صنف, خاص', '250'],
  ]);
});
