import { describe, expect, test } from 'bun:test';
import ExcelJS from 'exceljs';
import { strFromU8, unzipSync } from 'fflate';
import { CATEGORY_META, CriteriaState, IssueCategory } from '../src/types/jira';
import { createDefaultCriteriaState, runAnalysis } from '../src/utils/engine';
import { buildExportXlsxBuffer, buildFilteredIssuesXlsxBuffer } from '../src/utils/exporter';
import { parseDatasetConfig } from '../src/utils/parser';
import { createSixServiceSampleDatasets } from '../src/utils/sampleData';

function colToIndex(col: string): number {
  let res = 0;
  for (let i = 0; i < col.length; i++) {
    res = res * 26 + (col.charCodeAt(i) - 64);
  }
  return res;
}

function getNumericCellVal(ws: ExcelJS.Worksheet, ref: string): number {
  const cell = ws.getCell(ref);
  const v = cell.value;
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'result' in v && typeof v.result === 'number') {
    return v.result;
  }
  return Number(v) || 0;
}

function evalSimpleSumFormula(ws: ExcelJS.Worksheet, formula: string): number {
  const rangeMatch = formula.match(/^SUM\(([A-Z]+)(\d+):([A-Z]+)(\d+)\)$/);
  if (rangeMatch) {
    const c1 = colToIndex(rangeMatch[1]);
    const r1 = Number(rangeMatch[2]);
    const c2 = colToIndex(rangeMatch[3]);
    const r2 = Number(rangeMatch[4]);
    let sum = 0;
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const cell = ws.getRow(r).getCell(c);
        const v = cell.value;
        if (typeof v === 'number') sum += v;
        else if (v && typeof v === 'object' && 'result' in v && typeof v.result === 'number') {
          sum += v.result;
        }
      }
    }
    return sum;
  }

  const listMatch = formula.match(/^SUM\(([^:]+)\)$/);
  if (listMatch) {
    const refs = listMatch[1].split(',').map((s) => s.trim());
    return refs.reduce((acc, ref) => acc + getNumericCellVal(ws, ref), 0);
  }

  const singleRef = formula.match(/^[A-Z]+\d+$/);
  if (singleRef) {
    return getNumericCellVal(ws, formula);
  }

  throw new Error(`Unsupported sum formula syntax in test: ${formula}`);
}

function buildMixedAnalysis() {
  const sample = createSixServiceSampleDatasets();
  const parsed = sample.datasets.map(parseDatasetConfig);

  const initial = runAnalysis({
    datasets: parsed,
    serviceGroupMode: 'key_prefix',
    prefixNames: sample.prefixNames,
    criteriaState: createDefaultCriteriaState(),
    fromMonth: '2026-01',
    toMonth: '2026-06',
    dateBasis: 'created',
    overrides: {},
  });

  const criteria: CriteriaState = {
    global: {
      mode: 'combo',
      comboFields: ['role:status', 'role:resolution'],
      comboVerdicts: {
        'done||fixed': 'valid',
        'closed||duplicate': 'duplicate',
      },
      waterfallOrder: 'false_first',
      falseFields: ['role:resolution'],
      falseVerdicts: {},
      validFields: ['role:status', 'role:resolution'],
      validVerdicts: {},
    },
    overrides: {
      [initial.services[0]]: {
        mode: 'waterfall',
        comboFields: ['role:status', 'role:resolution'],
        comboVerdicts: {},
        waterfallOrder: 'false_first',
        falseFields: ['role:resolution'],
        falseVerdicts: {},
        validFields: ['role:status', 'role:resolution'],
        validVerdicts: {},
      },
    },
    representativeConfigured: true,
    issueOverrides: {},
  };

  // Pick one issue for Step 2 individual override and one for Step 4 manual override
  const step2Issue = initial.issues.find((it) => it.service === initial.services[1] && it.category === 'review') || initial.issues[1];
  const step4Issue = initial.issues.find((it) => it.uid !== step2Issue.uid) || initial.issues[0];
  criteria.issueOverrides = { [step2Issue.uid]: 'valid' };
  const overrides: Record<string, IssueCategory> = { [step4Issue.uid]: 'not_bug' };

  const result = runAnalysis({
    datasets: parsed,
    serviceGroupMode: 'key_prefix',
    prefixNames: sample.prefixNames,
    criteriaState: criteria,
    fromMonth: '2026-01',
    toMonth: '2026-06',
    dateBasis: 'created',
    overrides,
  });

  return { result, step2Issue, step4Issue };
}

function assertSummaryRowFormulas(
  ws: ExcelJS.Worksheet,
  rowNum: number,
  totalColLetter: string
) {
  const cIdx = colToIndex(totalColLetter);
  const cTotal = ws.getRow(rowNum).getCell(cIdx).address.replace(/\d+$/, '');
  const cValid = ws.getRow(rowNum).getCell(cIdx + 1).address.replace(/\d+$/, '');
  const cDup = ws.getRow(rowNum).getCell(cIdx + 2).address.replace(/\d+$/, '');
  const cUnrep = ws.getRow(rowNum).getCell(cIdx + 4).address.replace(/\d+$/, '');
  const cFalseSum = ws.getRow(rowNum).getCell(cIdx + 5).address.replace(/\d+$/, '');

  const totalVal = getNumericCellVal(ws, `${cTotal}${rowNum}`);
  const validVal = getNumericCellVal(ws, `${cValid}${rowNum}`);
  const falseVal = getNumericCellVal(ws, `${cFalseSum}${rowNum}`);

  const falseSumCell = ws.getCell(`${cFalseSum}${rowNum}`).value as ExcelJS.CellFormulaValue;
  expect(falseSumCell.formula).toBe(`SUM(${cDup}${rowNum}:${cUnrep}${rowNum})`);
  expect(evalSimpleSumFormula(ws, falseSumCell.formula)).toBe(falseVal);

  const vRateCell = ws.getRow(rowNum).getCell(cIdx + 8).value as ExcelJS.CellFormulaValue;
  expect(vRateCell.formula).toBe(`IF(${cTotal}${rowNum}>0,${cValid}${rowNum}/${cTotal}${rowNum},0)`);
  expect(vRateCell.result).toBeCloseTo(totalVal > 0 ? validVal / totalVal : 0, 10);

  const decRateCell = ws.getRow(rowNum).getCell(cIdx + 9).value as ExcelJS.CellFormulaValue;
  expect(decRateCell.formula).toBe(
    `IF((${cValid}${rowNum}+${cFalseSum}${rowNum})>0,${cValid}${rowNum}/(${cValid}${rowNum}+${cFalseSum}${rowNum}),0)`
  );
  expect(decRateCell.result).toBeCloseTo(
    validVal + falseVal > 0 ? validVal / (validVal + falseVal) : 0,
    10
  );

  const fRateCell = ws.getRow(rowNum).getCell(cIdx + 10).value as ExcelJS.CellFormulaValue;
  expect(fRateCell.formula).toBe(`IF(${cTotal}${rowNum}>0,${cFalseSum}${rowNum}/${cTotal}${rowNum},0)`);
  expect(fRateCell.result).toBeCloseTo(totalVal > 0 ? falseVal / totalVal : 0, 10);
}

describe('Excel (.xlsx) Formula & Value Verification', () => {
  const { result, step2Issue, step4Issue } = buildMixedAnalysis();

  test('unified workbook contains all 4 sheets with valid formulas, evaluated sums, rates, and traces', async () => {
    const { buffer } = await buildExportXlsxBuffer('unified', result);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);

    const zipEntries = unzipSync(new Uint8Array(buffer));
    const workbookXml = strFromU8(zipEntries['xl/workbook.xml']);
    expect(workbookXml).toContain('fullCalcOnLoad="1"');
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      '서비스별 합계',
      'QA 차수별 집계',
      '월별 집계',
      '전체 이슈 상세',
    ]);

    // 1. 서비스별 합계 (total col = C, col index 3 in 1-based)
    const wsSvc = wb.getWorksheet('서비스별 합계')!;
    const svcLastDataRow = result.serviceMetrics.length + 1;
    const svcTotalRow = svcLastDataRow + 1;
    for (let r = 2; r <= svcTotalRow; r++) {
      assertSummaryRowFormulas(wsSvc, r, 'C');
    }
    const svcRoundsSum = wsSvc.getCell(`B${svcTotalRow}`).value as ExcelJS.CellFormulaValue;
    expect(svcRoundsSum.formula).toBe(`SUM(B2:B${svcLastDataRow})`);
    expect(evalSimpleSumFormula(wsSvc, svcRoundsSum.formula)).toBe(result.totals.roundTotal);
    for (const col of ['C', 'D', 'E', 'F', 'G', 'I', 'J']) {
      const fCell = wsSvc.getCell(`${col}${svcTotalRow}`).value as ExcelJS.CellFormulaValue;
      expect(fCell.formula).toBe(`SUM(${col}2:${col}${svcLastDataRow})`);
      expect(evalSimpleSumFormula(wsSvc, fCell.formula)).toBe(
        getNumericCellVal(wsSvc, `${col}${svcTotalRow}`)
      );
    }
    expect(getNumericCellVal(wsSvc, `C${svcTotalRow}`)).toBe(result.totals.total);
    expect(getNumericCellVal(wsSvc, `D${svcTotalRow}`)).toBe(result.totals.valid);
    expect(getNumericCellVal(wsSvc, `H${svcTotalRow}`)).toBe(result.totals.falseTotal);
    expect(getNumericCellVal(wsSvc, `I${svcTotalRow}`)).toBe(result.totals.review);
    expect(getNumericCellVal(wsSvc, `J${svcTotalRow}`)).toBe(result.totals.pending);

    // 2. QA 차수별 집계 (total col = E, col index 5 in 1-based)
    const wsRnd = wb.getWorksheet('QA 차수별 집계')!;
    const rndTotalRow = wsRnd.rowCount;
    const rndSubtotalRows: number[] = [];
    for (let r = 2; r < rndTotalRow; r++) {
      assertSummaryRowFormulas(wsRnd, r, 'E');
      if (wsRnd.getCell(`B${r}`).value === '소계') {
        rndSubtotalRows.push(r);
      }
    }
    expect(rndSubtotalRows.length).toBe(result.services.length);
    assertSummaryRowFormulas(wsRnd, rndTotalRow, 'E');
    for (const col of ['D', 'E', 'F', 'G', 'H', 'I', 'K', 'L']) {
      const fCell = wsRnd.getCell(`${col}${rndTotalRow}`).value as ExcelJS.CellFormulaValue;
      expect(evalSimpleSumFormula(wsRnd, fCell.formula)).toBe(
        getNumericCellVal(wsRnd, `${col}${rndTotalRow}`)
      );
    }
    expect(getNumericCellVal(wsRnd, `E${rndTotalRow}`)).toBe(result.totals.total);
    expect(getNumericCellVal(wsRnd, `F${rndTotalRow}`)).toBe(result.totals.valid);
    expect(getNumericCellVal(wsRnd, `J${rndTotalRow}`)).toBe(result.totals.falseTotal);
    expect(getNumericCellVal(wsRnd, `K${rndTotalRow}`)).toBe(result.totals.review);
    expect(getNumericCellVal(wsRnd, `L${rndTotalRow}`)).toBe(result.totals.pending);

    // 3. 월별 집계 (total col = C, col index 3 in 1-based)
    const wsMon = wb.getWorksheet('월별 집계')!;
    const monTotalRow = wsMon.rowCount;
    const monSubtotalRows: number[] = [];
    for (let r = 2; r < monTotalRow; r++) {
      assertSummaryRowFormulas(wsMon, r, 'C');
      const labelB = String(wsMon.getCell(`B${r}`).value || '');
      if (labelB.startsWith('소계')) {
        monSubtotalRows.push(r);
      }
    }
    expect(monSubtotalRows.length).toBe(result.services.length);
    assertSummaryRowFormulas(wsMon, monTotalRow, 'C');
    expect(getNumericCellVal(wsMon, `C${monTotalRow}`)).toBe(result.totals.total);
    expect(getNumericCellVal(wsMon, `D${monTotalRow}`)).toBe(result.totals.valid);
    expect(getNumericCellVal(wsMon, `H${monTotalRow}`)).toBe(result.totals.falseTotal);

    // 4. 전체 이슈 상세
    const wsDet = wb.getWorksheet('전체 이슈 상세')!;
    expect(wsDet.rowCount - 1).toBe(result.totals.total);
    const detByKey = new Map<string, { cat: string; trace: string; ovr: string }>();
    for (let r = 2; r <= wsDet.rowCount; r++) {
      const kCell = wsDet.getCell(`A${r}`).value;
      const key =
        kCell && typeof kCell === 'object' && 'text' in kCell ? String(kCell.text) : String(kCell || '');
      detByKey.set(key, {
        cat: String(wsDet.getCell(`H${r}`).value || ''),
        trace: String(wsDet.getCell(`I${r}`).value || ''),
        ovr: String(wsDet.getCell(`J${r}`).value || ''),
      });
    }
    const detStep2 = detByKey.get(step2Issue.key)!;
    expect(detStep2.cat).toBe(CATEGORY_META.valid.label);
    expect(detStep2.trace).toContain('개별지정');
    expect(detStep2.ovr).toBe('N');

    const detStep4 = detByKey.get(step4Issue.key)!;
    expect(detStep4.cat).toBe(CATEGORY_META.not_bug.label);
    expect(detStep4.ovr).toBe('Y');
  });

  test('single-service scoped Excel exports handle single-subtotal sumRefsFormula without syntax error', async () => {
    const targetSvc = result.services[0];
    const { buffer } = await buildExportXlsxBuffer('rounds', result, targetSvc);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.getWorksheet('QA 차수별 집계')!;
    const totalRow = ws.rowCount;
    const svcMetric = result.serviceMetrics.find((m) => m.service === targetSvc)!;

    // With 1 service subtotal row, sumRefsFormula produces e.g. E{subRow}
    const totalCell = ws.getCell(`E${totalRow}`).value as ExcelJS.CellFormulaValue;
    expect(totalCell.formula).toMatch(/^E\d+$/);
    expect(evalSimpleSumFormula(ws, totalCell.formula)).toBe(svcMetric.total);
    assertSummaryRowFormulas(ws, totalRow, 'E');

    const filteredBuf = await buildFilteredIssuesXlsxBuffer(
      result.issues.filter((i) => i.service === targetSvc),
      targetSvc
    );
    const wbFlt = new ExcelJS.Workbook();
    await wbFlt.xlsx.load(filteredBuf.buffer);
    expect(wbFlt.getWorksheet('필터 이슈 목록')!.rowCount - 1).toBe(svcMetric.total);
  });
});
