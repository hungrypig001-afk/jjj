import ExcelJS from 'exceljs';

export type HeaderColorRole =
  | 'meta'
  | 'total'
  | 'valid'
  | 'false'
  | 'review'
  | 'pending'
  | 'validRate'
  | 'falseRate';

export type CellHighlight = 'valid' | 'false' | 'review' | 'pending' | 'validRate' | 'falseRate';

export type XlsxCellInput =
  | string
  | number
  | null
  | undefined
  | {
      text: string;
      highlight?: CellHighlight;
      align?: 'left' | 'right' | 'center';
      bold?: boolean;
    }
  | {
      value: number;
      kind?: 'int' | 'pct';
      highlight?: CellHighlight;
    }
  | {
      text: string;
      hyperlink: string;
    }
  | {
      formula: string;
      value: number | string;
      kind?: 'int' | 'pct' | 'text' | 'link';
      highlight?: CellHighlight;
    };

export interface XlsxColumnDef {
  header: string;
  role: HeaderColorRole;
  align?: 'left' | 'right' | 'center';
  minWidth?: number;
  maxWidth?: number;
  /** Subtle column highlight for body cells (e.g. 가성 합계 subtotal column) */
  bodyHighlight?: 'falseSum' | 'valid' | 'link';
  numFmt?: 'int' | 'pct';
  note?: string;
}

export interface XlsxRowDef {
  cells: XlsxCellInput[];
  kind?: 'data' | 'subtotal';
}

export interface XlsxMergeDef {
  startRow: number; // 1-based Excel row
  startCol: number; // 1-based Excel col
  endRow: number;
  endCol: number;
}

export interface XlsxSheetDef {
  name: string;
  columns: XlsxColumnDef[];
  rows: Array<XlsxCellInput[] | XlsxRowDef>;
  totalRow?: XlsxCellInput[];
  merges?: XlsxMergeDef[];
  disableAutoFilter?: boolean;
}

/** Converts 0-based column index to Excel column letter (0 -> A, 25 -> Z, 26 -> AA). */
export function colLetter(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetName(raw: string, used: Set<string>): string {
  let base = raw.replace(/[\\/*?:[\]]/g, ' ').trim() || 'Sheet';
  if (base.length > 31) base = base.slice(0, 31).trim();
  let candidate = base;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${n++})`;
    candidate = base.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function displayWidth(text: string): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x1100 && code <= 0x11ff) ||
      (code >= 0x3000 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xff01 && code <= 0xff60)
    ) {
      w += 1.85;
    } else {
      w += 1.0;
    }
  }
  return w;
}

const HEADER_PALETTE: Record<HeaderColorRole, { fill: string; font: string }> = {
  meta: { fill: 'FF334155', font: 'FFFFFFFF' },
  total: { fill: 'FFDBEAFE', font: 'FF1E3A8A' },
  valid: { fill: 'FFD1FAE5', font: 'FF065F46' },
  false: { fill: 'FFFFE4E6', font: 'FF9F1239' },
  review: { fill: 'FFFFEDD5', font: 'FF9A3412' },
  pending: { fill: 'FFE2E8F0', font: 'FF334155' },
  validRate: { fill: 'FFD1FAE5', font: 'FF065F46' },
  falseRate: { fill: 'FFFFE4E6', font: 'FF9F1239' },
};

const HIGHLIGHT_STYLE: Record<CellHighlight, { fill: string; strongFill: string; font: string }> = {
  valid: { fill: 'FFECFDF5', strongFill: 'FFD1FAE5', font: 'FF065F46' },
  validRate: { fill: 'FFECFDF5', strongFill: 'FFD1FAE5', font: 'FF065F46' },
  false: { fill: 'FFFFF1F2', strongFill: 'FFFFE4E6', font: 'FF9F1239' },
  falseRate: { fill: 'FFFFF1F2', strongFill: 'FFFFE4E6', font: 'FF9F1239' },
  review: { fill: 'FFFFF7ED', strongFill: 'FFFFEDD5', font: 'FF9A3412' },
  pending: { fill: 'FFF8FAFC', strongFill: 'FFE2E8F0', font: 'FF475569' },
};

const THIN_BODY_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
  left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
  bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
  right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
};

const SUBTOTAL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF94A3B8' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'medium', color: { argb: 'FF64748B' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const HEADER_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF94A3B8' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'medium', color: { argb: 'FF475569' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const TOTAL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'medium', color: { argb: 'FF334155' } },
  left: { style: 'thin', color: { argb: 'FF94A3B8' } },
  bottom: { style: 'double', color: { argb: 'FF334155' } },
  right: { style: 'thin', color: { argb: 'FF94A3B8' } },
};

function getCellDisplayText(val: XlsxCellInput, col: XlsxColumnDef): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object' && 'text' in val) return val.text;
  if (typeof val === 'object' && 'formula' in val) {
    if (val.kind === 'pct' && typeof val.value === 'number') {
      return `${(val.value * 100).toFixed(1)}%`;
    }
    return String(val.value ?? '');
  }
  if (typeof val === 'object' && 'value' in val) {
    return col.numFmt === 'pct' || val.kind === 'pct'
      ? `${(val.value * 100).toFixed(1)}%`
      : val.value.toLocaleString('en-US');
  }
  if (typeof val === 'number') {
    return col.numFmt === 'pct' ? `${(val * 100).toFixed(1)}%` : val.toLocaleString('en-US');
  }
  return String(val);
}

function assignCell(
  cell: ExcelJS.Cell,
  val: XlsxCellInput,
  col: XlsxColumnDef,
  rowIdx: number,
  rowMode: 'data' | 'subtotal' | 'total'
) {
  const isOdd = rowIdx % 2 === 1;
  const isStrongRow = rowMode === 'subtotal' || rowMode === 'total';
  let fillArgb: string | undefined =
    rowMode === 'total'
      ? 'FFE2E8F0'
      : rowMode === 'subtotal'
        ? 'FFF1F5F9'
        : isOdd
          ? 'FFF8FAFC'
          : undefined;
  let fontColor = isStrongRow ? 'FF0F172A' : 'FF1E293B';
  let bold = isStrongRow;
  let underline = false;
  let horizontal: ExcelJS.Alignment['horizontal'] = col.align || 'left';
  let numFmt: string | undefined;

  if (val === null || val === undefined) {
    cell.value = '';
  } else if (typeof val === 'number') {
    cell.value = Number.isFinite(val) ? val : 0;
    horizontal = 'right';
    numFmt = col.numFmt === 'pct' ? '0.0%' : '#,##0';
  } else if (typeof val === 'object' && 'hyperlink' in val) {
    cell.value = { text: val.text, hyperlink: val.hyperlink };
    fontColor = 'FF2563EB';
    underline = true;
    horizontal = col.align || 'left';
  } else if (typeof val === 'object' && 'text' in val) {
    cell.value = val.text;
    if (val.align) horizontal = val.align;
    if (val.bold) bold = true;
    if (val.highlight) {
      const hs = HIGHLIGHT_STYLE[val.highlight];
      fillArgb = isStrongRow ? hs.strongFill : hs.fill;
      fontColor = hs.font;
      bold = true;
    }
  } else if (typeof val === 'object' && 'formula' in val) {
    const result =
      typeof val.value === 'number'
        ? Number.isFinite(val.value)
          ? val.value
          : 0
        : String(val.value ?? '');
    cell.value = { formula: val.formula, result };
    horizontal = val.kind === 'link' || val.kind === 'text' ? col.align || 'left' : 'right';
    if (val.kind === 'pct') numFmt = '0.0%';
    else if (val.kind === 'int') numFmt = '#,##0';

    if (val.highlight) {
      const hs = HIGHLIGHT_STYLE[val.highlight];
      fillArgb = isStrongRow ? hs.strongFill : hs.fill;
      fontColor = hs.font;
      bold = true;
    } else if (val.kind === 'link') {
      fontColor = 'FF2563EB';
      underline = true;
    }
  } else if (typeof val === 'object' && 'value' in val) {
    cell.value = Number.isFinite(val.value) ? val.value : 0;
    horizontal = 'right';
    numFmt = val.kind === 'pct' || col.numFmt === 'pct' ? '0.0%' : '#,##0';
    if (val.highlight) {
      const hs = HIGHLIGHT_STYLE[val.highlight];
      fillArgb = isStrongRow ? hs.strongFill : hs.fill;
      fontColor = hs.font;
      bold = true;
    }
  } else {
    cell.value = String(val);
  }

  if (col.bodyHighlight === 'falseSum' && !(typeof val === 'object' && val !== null && 'highlight' in val && val.highlight)) {
    fillArgb = isStrongRow ? 'FFFFE4E6' : 'FFFFF1F2';
    fontColor = 'FF9F1239';
    bold = true;
  } else if (col.bodyHighlight === 'valid' && !(typeof val === 'object' && val !== null && 'highlight' in val && val.highlight)) {
    fillArgb = isStrongRow ? 'FFD1FAE5' : 'FFECFDF5';
    fontColor = 'FF065F46';
    bold = true;
  }

  cell.font = {
    name: 'Malgun Gothic',
    size: 10,
    bold,
    underline,
    color: { argb: fontColor },
  };
  if (fillArgb) {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: fillArgb },
    };
  }
  cell.border =
    rowMode === 'total'
      ? TOTAL_BORDER
      : rowMode === 'subtotal'
        ? SUBTOTAL_BORDER
        : THIN_BODY_BORDER;
  cell.alignment = { horizontal, vertical: 'middle', wrapText: horizontal === 'center' };
  if (numFmt) {
    cell.numFmt = numFmt;
  }
}

export async function buildXlsxBuffer(sheets: XlsxSheetDef[]): Promise<ArrayBuffer> {
  const ExcelNamespace = (
    (ExcelJS as unknown as { Workbook?: typeof ExcelJS.Workbook; default?: typeof ExcelJS }).Workbook
      ? ExcelJS
      : (ExcelJS as unknown as { default?: typeof ExcelJS }).default
  ) ?? ExcelJS;
  const wb = new ExcelNamespace.Workbook();
  wb.creator = 'WETA JIRA';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  const usedNames = new Set<string>();

  for (const sheetDef of sheets) {
    const safeName = sanitizeSheetName(sheetDef.name, usedNames);
    const ws = wb.addWorksheet(safeName, {
      views: [{ state: 'frozen', ySplit: 1 }],
      pageSetup: {
        orientation: 'landscape',
        paperSize: 9,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });

    const normalizedRows: XlsxRowDef[] = sheetDef.rows.map((r) =>
      Array.isArray(r) ? { cells: r, kind: 'data' } : r
    );

    const cols = sheetDef.columns;
    const widths = cols.map((c) => Math.max(c.minWidth ?? 8, displayWidth(c.header) + 4));
    const updateWidth = (ci: number, val: XlsxCellInput) => {
      const col = cols[ci];
      const w = displayWidth(getCellDisplayText(val, col)) + 3;
      const cap = col.maxWidth ?? 48;
      widths[ci] = Math.min(cap, Math.max(widths[ci], w));
    };
    normalizedRows.forEach((r) => r.cells.forEach((cell, ci) => updateWidth(ci, cell)));
    if (sheetDef.totalRow) {
      sheetDef.totalRow.forEach((cell, ci) => updateWidth(ci, cell));
    }

    ws.columns = cols.map((c, idx) => ({
      header: c.header,
      key: `c${idx}`,
      width: Number(widths[idx].toFixed(1)),
    }));

    // Style header row
    const headerRow = ws.getRow(1);
    headerRow.height = 26;
    cols.forEach((col, ci) => {
      const cell = headerRow.getCell(ci + 1);
      const pal = HEADER_PALETTE[col.role];
      cell.font = {
        name: 'Malgun Gothic',
        size: 10,
        bold: true,
        color: { argb: pal.font },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: pal.fill },
      };
      cell.border = HEADER_BORDER;
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      if (col.note) {
        cell.note = col.note;
      }
    });

    // Data & subtotal rows
    normalizedRows.forEach((r, rIdx) => {
      const row = ws.getRow(rIdx + 2);
      row.height = r.kind === 'subtotal' ? 21 : 20;
      cols.forEach((col, ci) => {
        assignCell(row.getCell(ci + 1), r.cells[ci], col, rIdx, r.kind ?? 'data');
      });
    });

    // Total row
    if (sheetDef.totalRow) {
      const totalRow = ws.getRow(normalizedRows.length + 2);
      totalRow.height = 23;
      cols.forEach((col, ci) => {
        assignCell(totalRow.getCell(ci + 1), sheetDef.totalRow![ci], col, normalizedRows.length, 'total');
      });
    }

    // Apply vertical/horizontal cell merges (e.g. merged service blocks)
    if (sheetDef.merges && sheetDef.merges.length > 0) {
      for (const m of sheetDef.merges) {
        ws.mergeCells(m.startRow, m.startCol, m.endRow, m.endCol);
        const master = ws.getCell(m.startRow, m.startCol);
        master.font = {
          name: 'Malgun Gothic',
          size: 10,
          bold: true,
          color: { argb: 'FF0F172A' },
        };
        master.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' },
        };
        master.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        // Ensure clean outer border around merged vertical block
        for (let r = m.startRow; r <= m.endRow; r++) {
          const c = ws.getCell(r, m.startCol);
          c.border = {
            left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            top: r === m.startRow ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
            bottom: r === m.endRow ? { style: 'medium', color: { argb: 'FF64748B' } } : undefined,
          };
        }
      }
    }

    if (!sheetDef.disableAutoFilter && cols.length > 0) {
      ws.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: Math.max(1, normalizedRows.length + 1), column: cols.length },
      };
    }
  }

  const raw = await wb.xlsx.writeBuffer();
  if (raw instanceof ArrayBuffer) return raw;
  const u8 = new Uint8Array(raw as ArrayBufferLike);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}
