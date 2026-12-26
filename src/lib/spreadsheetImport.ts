export function normalizeDigits(str: string): string {
  return str
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function parseSmartNumber(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : fallback;
  }
  const normalized = normalizeDigits(String(raw ?? ''))
    .replace(/[%٪]/g, '')
    .replace(/(ج\.م|ر\.س|د\.إ|د\.ك|egp|sar|aed|usd)/gi, '')
    .trim();
  if (!normalized) return fallback;
  // Remove thousand separators like 1,250.50 -> 1250.50
  const cleaned = normalized.replace(/,(?=\d{3}(\D|$))/g, '').replace(/٬/g, '').replace(/٫/g, '.');
  const match = cleaned.match(/-?\d+(\.\d+)?/);
  if (!match) return fallback;
  const n = Number(match[0]);
  return Number.isFinite(n) ? n : fallback;
}

function isNumericLike(val: string): boolean {
  const s = normalizeDigits(val).trim();
  if (!s) return false;
  return /^-?\d+([.,]\d+)?\s*%?$/.test(s.replace(/,(?=\d{3}(\D|$))/g, ''));
}

function decodeTextBuffer(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('windows-1256').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

function parseDelimitedText(text: string): string[][] {
  const cleanText = text.replace(/^\uFEFF/, '');
  const lines = cleanText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];

  const first = lines[0];
  const delimiter = first.includes('\t')
    ? '\t'
    : first.includes(';') && !first.includes(',')
      ? ';'
      : first.includes(';') && (first.match(/;/g)?.length || 0) >= (first.match(/,/g)?.length || 0)
        ? ';'
        : ',';

  const rows: string[][] = [];
  for (const line of lines) {
    const row: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        row.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    row.push(current.trim());
    // Trim trailing empty cells added by Excel
    while (row.length > 0 && row[row.length - 1] === '') {
      row.pop();
    }
    if (row.some((c) => c !== '')) {
      rows.push(row);
    }
  }
  return rows;
}

export async function readSpreadsheetRows(file: File): Promise<string[][]> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  const isZipXlsx = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOleXls = bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;

  if (ext === 'xlsx' || ext === 'xls' || ext === 'xlsm' || ext === 'ods' || isZipXlsx || isOleXls) {
    // Load the heavy Excel parser only when a binary spreadsheet is actually
    // imported, so invoice/inventory screens stay light for everyday use and
    // CSV/TSV imports never download it at all.
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(buf, { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return [];
    const sheet = workbook.Sheets[firstSheetName];
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      raw: false,
    });
    return rawRows
      .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').trim()) : []))
      .map((r) => {
        const copy = [...r];
        while (copy.length > 0 && copy[copy.length - 1] === '') copy.pop();
        return copy;
      })
      .filter((r) => r.some((c) => c !== ''));
  }

  const text = decodeTextBuffer(buf);
  return parseDelimitedText(text);
}

export interface ParsedInventoryRow {
  sku: string;
  name: string;
  category: string;
  unit: string;
  costPrice?: number;
  salePrice?: number;
  discountPercent?: number;
  qty?: number;
  minStock?: number;
}

type ExtendedImportCol =
  | keyof ParsedInventoryRow
  | 'brand'
  | 'system'
  | 'size'
  | 'notes';

function matchHeaderColumn(headerCell: string): ExtendedImportCol | null {
  const h = headerCell.toLowerCase().replace(/[\s_\-]+/g, ' ').trim();
  if (!h) return null;
  if (/(^|\s)(كود|الكود|باركود|رقم الصنف|sku|barcode|code|id)(\s|$)/.test(h)) return 'sku';
  if (/(اسم الصنف|اسم|الصنف|البيان|الوصف|المادة|name|item|product|title|description)/.test(h)) return 'name';
  if (/(علامة تجارية|العلامة التجارية|ماركة|الماركة|brand|maker)/.test(h)) return 'brand';
  if (/(نظام|النظام|system|series)/.test(h)) return 'system';
  if (/(مقاس|المقاس|حجم|الحجم|قياس|size|dimension)/.test(h)) return 'size';
  if (/(ملاحظات|ملاحظة|note|notes|remark)/.test(h)) return 'notes';
  if (/(تصنيف|التصنيف|فئة|الفئة|قسم|القسم|مجموعة|category|cat|group)/.test(h)) return 'category';
  if (/(وحدة|الوحدة|unit|uom)/.test(h)) return 'unit';
  if (/(تكلفة|التكلفة|شراء|سعر الشراء|cost|buy)/.test(h)) return 'costPrice';
  if (/(خصم|الخصم|نسبة الخصم|discount|disc)/.test(h)) return 'discountPercent';
  if (/(سعر|السعر|بيع|سعر البيع|المستهلك|price|sale|sell)/.test(h)) return 'salePrice';
  if (/(كمية|الكمية|رصيد|الرصيد|مخزون|المخزون|العدد|qty|quantity|stock)/.test(h)) return 'qty';
  if (/(حد الطلب|الحد الادنى|الحد الأدنى|min)/.test(h)) return 'minStock';
  return null;
}

function inferUnitFromName(name: string, size: string): string {
  if (/مواسير|ماسورة/.test(name)) return 'ماسورة';
  if (/غراء|معجون/.test(name) || /مل|لتر/.test(size)) return 'عبوة';
  if (/بكرة/.test(name)) return 'بكرة';
  if (/طقم/.test(name)) return 'طقم';
  return 'قطعة';
}

export function parseInventoryRows(rows: string[][]): ParsedInventoryRow[] {
  if (rows.length === 0) return [];

  const headerMapping = rows[0].map(matchHeaderColumn);
  const matchedHeadersCount = headerMapping.filter(Boolean).length;
  const hasHeader = matchedHeadersCount >= 1 && (matchedHeadersCount >= 2 || !isNumericLike(rows[0][1] || ''));

  const result: ParsedInventoryRow[] = [];

  if (hasHeader) {
    const colIndex: Partial<Record<ExtendedImportCol, number>> = {};
    headerMapping.forEach((key, idx) => {
      if (key && colIndex[key] === undefined) {
        colIndex[key] = idx;
      }
    });

    for (let i = 1; i < rows.length; i++) {
      const cols = rows[i];
      const rawSku = colIndex.sku !== undefined ? (cols[colIndex.sku] || '').trim() : '';
      const rawName = colIndex.name !== undefined ? (cols[colIndex.name] || '').trim() : '';
      const rawBrand = colIndex.brand !== undefined ? (cols[colIndex.brand] || '').trim() : '';
      const rawSystem = colIndex.system !== undefined ? (cols[colIndex.system] || '').trim() : '';
      const rawSize = colIndex.size !== undefined ? (cols[colIndex.size] || '').trim() : '';
      if (!rawSku && !rawName) continue;

      const combinedBase = [rawName, rawSize].filter(Boolean).join(' - ');
      const fullName = rawBrand && combinedBase ? `${combinedBase} (${rawBrand})` : combinedBase || rawSku;
      const rawCategory = colIndex.category !== undefined ? (cols[colIndex.category] || '').trim() : '';
      const resolvedCategory =
        rawCategory ||
        (rawSystem && rawBrand ? `${rawSystem} (${rawBrand})` : rawSystem || rawBrand || 'عام');
      const rawUnit = colIndex.unit !== undefined ? (cols[colIndex.unit] || '').trim() : '';
      const resolvedUnit = rawUnit || inferUnitFromName(rawName, rawSize);

      const rowObj: ParsedInventoryRow = {
        sku: rawSku,
        name: fullName.slice(0, 160),
        category: resolvedCategory.slice(0, 80),
        unit: resolvedUnit.slice(0, 40),
      };

      if (colIndex.costPrice !== undefined && cols[colIndex.costPrice] !== undefined && cols[colIndex.costPrice] !== '') {
        rowObj.costPrice = Math.max(0, parseSmartNumber(cols[colIndex.costPrice], 0));
      }
      if (colIndex.salePrice !== undefined && cols[colIndex.salePrice] !== undefined && cols[colIndex.salePrice] !== '') {
        rowObj.salePrice = Math.max(0, parseSmartNumber(cols[colIndex.salePrice], 0));
      }
      if (
        colIndex.discountPercent !== undefined &&
        cols[colIndex.discountPercent] !== undefined &&
        cols[colIndex.discountPercent] !== ''
      ) {
        rowObj.discountPercent = Math.max(0, Math.min(100, parseSmartNumber(cols[colIndex.discountPercent], 0)));
      }
      if (colIndex.qty !== undefined && cols[colIndex.qty] !== undefined && cols[colIndex.qty] !== '') {
        rowObj.qty = Math.max(0, parseSmartNumber(cols[colIndex.qty], 0));
      }
      if (colIndex.minStock !== undefined && cols[colIndex.minStock] !== undefined && cols[colIndex.minStock] !== '') {
        rowObj.minStock = Math.max(0, parseSmartNumber(cols[colIndex.minStock], 5));
      }

      result.push(rowObj);
    }
    return result;
  }

  // Headerless fallback
  for (const cols of rows) {
    if (cols.length === 0 || !cols[0]) continue;
    if (cols.length === 1) {
      result.push({ sku: '', name: cols[0], category: 'عام', unit: 'قطعة' });
    } else if (cols.length === 2) {
      if (isNumericLike(cols[1])) {
        result.push({
          sku: '',
          name: cols[0],
          category: 'عام',
          unit: 'قطعة',
          salePrice: Math.max(0, parseSmartNumber(cols[1], 0)),
        });
      } else {
        result.push({ sku: cols[0], name: cols[1], category: 'عام', unit: 'قطعة' });
      }
    } else if (cols.length === 3) {
      if (!isNumericLike(cols[1])) {
        result.push({
          sku: cols[0],
          name: cols[1],
          category: 'عام',
          unit: 'قطعة',
          salePrice: Math.max(0, parseSmartNumber(cols[2], 0)),
        });
      } else {
        result.push({
          sku: /^\d+$/.test(normalizeDigits(cols[0])) ? normalizeDigits(cols[0]) : '',
          name: cols[0],
          category: 'عام',
          unit: 'قطعة',
          salePrice: Math.max(0, parseSmartNumber(cols[1], 0)),
          discountPercent: Math.max(0, Math.min(100, parseSmartNumber(cols[2], 0))),
        });
      }
    } else if (cols.length === 4) {
      if (!isNumericLike(cols[1])) {
        result.push({
          sku: cols[0],
          name: cols[1],
          category: 'عام',
          unit: 'قطعة',
          salePrice: Math.max(0, parseSmartNumber(cols[2], 0)),
          discountPercent: Math.max(0, Math.min(100, parseSmartNumber(cols[3], 0))),
        });
      } else {
        result.push({
          sku: /^\d+$/.test(normalizeDigits(cols[0])) ? normalizeDigits(cols[0]) : '',
          name: cols[0],
          category: 'عام',
          unit: 'قطعة',
          salePrice: Math.max(0, parseSmartNumber(cols[1], 0)),
          discountPercent: Math.max(0, Math.min(100, parseSmartNumber(cols[2], 0))),
          costPrice: Math.max(0, parseSmartNumber(cols[3], 0)),
        });
      }
    } else {
      const [cSku, cName, cCat, cUnit, cCost, cSale, cDiscPct, cQty, cMin] = cols;
      if (!cSku && !cName) continue;
      result.push({
        sku: cSku || '',
        name: cName || cSku,
        category: cCat || 'عام',
        unit: cUnit || 'قطعة',
        costPrice: cCost !== undefined && cCost !== '' ? Math.max(0, parseSmartNumber(cCost, 0)) : undefined,
        salePrice: cSale !== undefined && cSale !== '' ? Math.max(0, parseSmartNumber(cSale, 0)) : undefined,
        discountPercent:
          cDiscPct !== undefined && cDiscPct !== ''
            ? Math.max(0, Math.min(100, parseSmartNumber(cDiscPct, 0)))
            : undefined,
        qty: cQty !== undefined && cQty !== '' ? Math.max(0, parseSmartNumber(cQty, 0)) : undefined,
        minStock: cMin !== undefined && cMin !== '' ? Math.max(0, parseSmartNumber(cMin, 5)) : undefined,
      });
    }
  }

  return result;
}

export interface ParsedPriceLineRow {
  key: string;
  nameHint?: string;
  qty: number;
  price?: number;
  discountPercent?: number;
}

export function parsePriceLineRows(rows: string[][]): ParsedPriceLineRow[] {
  if (rows.length === 0) return [];
  const headerMapping = rows[0].map(matchHeaderColumn);
  const matchedCount = headerMapping.filter(Boolean).length;
  const hasHeader = matchedCount >= 1;
  const startIdx = hasHeader ? 1 : 0;

  const colIdx: Partial<Record<ExtendedImportCol, number>> = {};
  if (hasHeader) {
    headerMapping.forEach((k, idx) => {
      if (k && colIdx[k] === undefined) colIdx[k] = idx;
    });
  }

  const out: ParsedPriceLineRow[] = [];
  for (let i = startIdx; i < rows.length; i++) {
    const cols = rows[i];
    if (hasHeader && (colIdx.sku !== undefined || colIdx.name !== undefined)) {
      const k = (colIdx.sku !== undefined ? cols[colIdx.sku] : '') || (colIdx.name !== undefined ? cols[colIdx.name] : '') || cols[0];
      if (!k) continue;
      const nameHint = colIdx.name !== undefined ? cols[colIdx.name] : undefined;
      const rawQty = colIdx.qty !== undefined && cols[colIdx.qty] ? parseSmartNumber(cols[colIdx.qty], 1) : 1;
      const qty = rawQty > 0 ? Math.round(rawQty * 1000) / 1000 : 1;
      const price =
        colIdx.salePrice !== undefined && cols[colIdx.salePrice] !== undefined && cols[colIdx.salePrice] !== ''
          ? Math.max(0, parseSmartNumber(cols[colIdx.salePrice], 0))
          : undefined;
      const discountPercent =
        colIdx.discountPercent !== undefined && cols[colIdx.discountPercent] !== undefined && cols[colIdx.discountPercent] !== ''
          ? Math.max(0, Math.min(100, parseSmartNumber(cols[colIdx.discountPercent], 0)))
          : undefined;
      out.push({ key: k.trim(), nameHint: nameHint?.trim(), qty, price, discountPercent });
    } else {
      const key = cols[0];
      if (!key) continue;
      const rawQty = cols[1] !== undefined && cols[1] !== '' ? parseSmartNumber(cols[1], 1) : 1;
      const qty = rawQty > 0 ? Math.round(rawQty * 1000) / 1000 : 1;
      const price = cols[2] !== undefined && cols[2] !== '' ? Math.max(0, parseSmartNumber(cols[2], 0)) : undefined;
      const discountPercent =
        cols[3] !== undefined && cols[3] !== ''
          ? Math.max(0, Math.min(100, parseSmartNumber(cols[3], 0)))
          : undefined;
      out.push({ key: key.trim(), qty, price, discountPercent });
    }
  }
  return out;
}

export async function exportWorkbookXlsx(
  filename: string,
  sheetName: string,
  headers: string[],
  rows: (string | number)[][]
): Promise<void> {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, filename);
}
