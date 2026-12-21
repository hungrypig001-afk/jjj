import {
  AnalysisResult,
  AnalyzedIssue,
  CATEGORY_META,
  getIssueKeyUrl,
  JIRA_ISSUE_BASE_URL,
  MonthlyMetric,
  RoundMetric,
  ServiceMonthMetric,
} from '../types/jira';
import {
  buildDimensionStats,
  buildHqOperationalSummary,
  computeLeadTimeDays,
  getAvailableDimensionTabs,
  getReporterValue,
  isHighPriorityLabel,
} from './hqStats';
import {
  buildXlsxBuffer,
  colLetter,
  XlsxCellInput,
  XlsxColumnDef,
  XlsxMergeDef,
  XlsxRowDef,
  XlsxSheetDef,
} from './xlsxWriter';

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function downloadXlsxSheets(sheets: XlsxSheetDef[], filename: string) {
  const buffer = await buildXlsxBuffer(sheets);
  downloadBlob(
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    filename
  );
}

function sanitizeFilenameToken(raw: string): string {
  return raw
    .trim()
    .replace(/[/\\:*?"<>|\s]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function getResultPeriodTag(result: AnalysisResult): string {
  if (result.months.length === 0) return '';
  if (result.months.length === 1) return result.months[0];
  return `${result.months[0]}~${result.months[result.months.length - 1]}`;
}

function buildExportFilename(
  base: string,
  ext: string,
  result: AnalysisResult,
  scopeService?: string
): string {
  const svcTag =
    scopeService && scopeService !== '__all__' ? sanitizeFilenameToken(scopeService) : '';
  const periodTag = getResultPeriodTag(result);
  const parts = [base, svcTag, periodTag].filter(Boolean);
  return `${parts.join('_')}.${ext}`;
}

function round1Pct(num: number, den: number): number {
  return den > 0 ? Math.round((num / den) * 1000) / 10 : 0;
}

export function filterResultByService(
  result: AnalysisResult,
  scopeService?: string
): AnalysisResult {
  if (!scopeService || scopeService === '__all__' || !result.services.includes(scopeService)) {
    return result;
  }
  const issues = result.issues.filter((i) => i.service === scopeService);
  const roundMetrics = result.roundMetrics.filter((r) => r.service === scopeService);
  const serviceMetrics = result.serviceMetrics.filter((m) => m.service === scopeService);
  const serviceMonthMetrics = result.serviceMonthMetrics.filter((m) => m.service === scopeService);

  const monthSet = new Set<string>();
  issues.forEach((i) => {
    if (i.month) monthSet.add(i.month);
  });
  serviceMonthMetrics.forEach((m) => {
    if (m.month) monthSet.add(m.month);
  });
  const months = Array.from(monthSet).sort();

  const monthlyMap = new Map<string, MonthlyMetric>();
  serviceMonthMetrics.forEach((m) => {
    const prev = monthlyMap.get(m.month);
    const decided = m.valid + m.falseTotal;
    const decidedValidRate = round1Pct(m.valid, decided);
    if (!prev) {
      monthlyMap.set(m.month, {
        month: m.month,
        total: m.total,
        valid: m.valid,
        falseTotal: m.falseTotal,
        duplicate: m.duplicate,
        not_bug: m.not_bug,
        unreproducible: m.unreproducible,
        review: m.review,
        pending: m.pending,
        validRate: m.validRate,
        decidedValidRate,
        falseRate: m.falseRate,
      });
    } else {
      prev.total += m.total;
      prev.valid += m.valid;
      prev.falseTotal += m.falseTotal;
      prev.duplicate += m.duplicate;
      prev.not_bug += m.not_bug;
      prev.unreproducible += m.unreproducible;
      prev.review += m.review;
      prev.pending += m.pending;
      prev.validRate = round1Pct(prev.valid, prev.total);
      const decTotal = prev.valid + prev.falseTotal;
      prev.decidedValidRate = round1Pct(prev.valid, decTotal);
      prev.falseRate = round1Pct(prev.falseTotal, prev.total);
    }
  });
  const monthlyMetrics = Array.from(monthlyMap.values()).sort((a, b) =>
    a.month.localeCompare(b.month)
  );

  let valid = 0;
  let duplicate = 0;
  let not_bug = 0;
  let unreproducible = 0;
  let review = 0;
  let pending = 0;
  let overriddenCount = 0;
  let possibleDupCount = 0;
  const reasonCounts = new Map<string, { category: AnalyzedIssue['category']; count: number }>();

  issues.forEach((i) => {
    if (i.category === 'valid') valid++;
    else if (i.category === 'duplicate') duplicate++;
    else if (i.category === 'not_bug') not_bug++;
    else if (i.category === 'unreproducible') unreproducible++;
    else if (i.category === 'review') review++;
    else if (i.category === 'pending') pending++;
    if (i.isOverridden) overriddenCount++;
    if (i.possibleDuplicateOf && i.possibleDuplicateOf.length > 0) possibleDupCount++;
    if (
      i.category === 'duplicate' ||
      i.category === 'not_bug' ||
      i.category === 'unreproducible'
    ) {
      const label = i.isOverridden
        ? `수동 판단 · ${i.overrideCategory === 'duplicate' ? '중복' : i.overrideCategory === 'not_bug' ? '이슈아님' : '재현불가'}`
        : i.decisionTrace.replace(/^(1단계|2단계)\s*/, '').replace(/^직접지정 · |^자동제안 · /, '');
      const prev = reasonCounts.get(label);
      if (prev) prev.count++;
      else reasonCounts.set(label, { category: i.category, count: 1 });
    }
  });
  const total = issues.length;
  const falseTotal = duplicate + not_bug + unreproducible;
  const nonPendingTotal = total - pending;
  const decidedTotal = valid + falseTotal;

  const reasonPareto = [...reasonCounts.entries()]
    .map(([name, info]) => ({
      name,
      category: info.category,
      count: info.count,
      percent: round1Pct(info.count, falseTotal),
    }))
    .sort((a, b) => b.count - a.count);

  const scopedServiceRoundBundles = result.serviceRoundBundles[scopeService]
    ? { [scopeService]: result.serviceRoundBundles[scopeService] }
    : {};
  const scopedPerServiceViews = result.perServiceViews[scopeService]
    ? { [scopeService]: result.perServiceViews[scopeService] }
    : {};

  return {
    ...result,
    issues,
    services: [scopeService],
    months,
    roundMetrics,
    serviceMetrics,
    serviceMonthMetrics,
    monthlyMetrics,
    serviceRoundBundles: scopedServiceRoundBundles,
    serviceDiagnoses: result.serviceDiagnoses.filter((d) => d.service === scopeService),
    perServiceViews: scopedPerServiceViews,
    reasonPareto,
    warnings: result.warnings.filter((w) => w.service === scopeService),
    totals: {
      total,
      valid,
      falseTotal,
      duplicate,
      not_bug,
      unreproducible,
      review,
      pending,
      nonPendingTotal,
      roundTotal: roundMetrics.length,
      validRate: round1Pct(valid, total),
      falseRate: round1Pct(falseTotal, total),
      decidedTotal,
      decidedValidRate: round1Pct(valid, decidedTotal),
      overriddenCount,
      possibleDupCount,
    },
  };
}

interface SummaryStatLike {
  total: number;
  valid: number;
  duplicate: number;
  not_bug: number;
  unreproducible: number;
  falseTotal: number;
  review: number;
  pending: number;
}

function accumulateSummaryStats(items: SummaryStatLike[]): SummaryStatLike {
  return items.reduce<SummaryStatLike>(
    (acc, x) => {
      acc.total += x.total;
      acc.valid += x.valid;
      acc.duplicate += x.duplicate;
      acc.not_bug += x.not_bug;
      acc.unreproducible += x.unreproducible;
      acc.falseTotal += x.falseTotal;
      acc.review += x.review;
      acc.pending += x.pending;
      return acc;
    },
    {
      total: 0,
      valid: 0,
      duplicate: 0,
      not_bug: 0,
      unreproducible: 0,
      falseTotal: 0,
      review: 0,
      pending: 0,
    }
  );
}

function sumRefsFormula(col: string, rowNums: number[]): string {
  if (rowNums.length === 0) return '0';
  if (rowNums.length === 1) return `${col}${rowNums[0]}`;
  return `SUM(${rowNums.map((r) => `${col}${r}`).join(',')})`;
}

function buildSummaryStatColumns(): XlsxColumnDef[] {
  return [
    { header: '전체', role: 'total', numFmt: 'int', minWidth: 9 },
    { header: '진성 이슈', role: 'valid', numFmt: 'int', bodyHighlight: 'valid', minWidth: 11 },
    { header: '중복', role: 'false', numFmt: 'int', minWidth: 9 },
    { header: '이슈아님', role: 'false', numFmt: 'int', minWidth: 10 },
    { header: '재현불가', role: 'false', numFmt: 'int', minWidth: 10 },
    {
      header: '가성 합계',
      role: 'false',
      numFmt: 'int',
      bodyHighlight: 'falseSum',
      minWidth: 11,
      note: '가성 합계 = 중복 + 이슈아님 + 재현불가',
    },
    { header: '확인 필요', role: 'review', numFmt: 'int', minWidth: 10 },
    { header: '오픈이슈', role: 'pending', numFmt: 'int', minWidth: 10 },
    {
      header: '진성률(전체 대비)',
      role: 'validRate',
      numFmt: 'pct',
      minWidth: 16,
      note: '전체 대비 = 진성 ÷ 전체 (오픈이슈·확인 필요 포함)',
    },
    {
      header: '진성률(확정 건 기준)',
      role: 'validRate',
      numFmt: 'pct',
      minWidth: 18,
      note: '확정 건 기준 = 진성 ÷ (진성+가성). 오픈이슈와 확인 필요는 확정 건에서 제외.',
    },
    {
      header: '가성률(전체 대비)',
      role: 'falseRate',
      numFmt: 'pct',
      minWidth: 16,
      note: '전체 대비 = 가성 ÷ 전체 (오픈이슈·확인 필요 포함)',
    },
  ];
}

function buildSummaryStatCells(
  item: SummaryStatLike,
  excelRow: number,
  totalColIdx: number
): XlsxCellInput[] {
  const cTotal = colLetter(totalColIdx);
  const cValid = colLetter(totalColIdx + 1);
  const cDup = colLetter(totalColIdx + 2);
  const cUnrep = colLetter(totalColIdx + 4);
  const cFalseSum = colLetter(totalColIdx + 5);

  const validRatio = item.total > 0 ? item.valid / item.total : 0;
  const decidedTotal = item.valid + item.falseTotal;
  const decidedValidRatio = decidedTotal > 0 ? item.valid / decidedTotal : 0;
  const falseRatio = item.total > 0 ? item.falseTotal / item.total : 0;

  return [
    item.total,
    item.valid,
    item.duplicate,
    item.not_bug,
    item.unreproducible,
    {
      formula: `SUM(${cDup}${excelRow}:${cUnrep}${excelRow})`,
      value: item.falseTotal,
      kind: 'int',
      highlight: 'false',
    },
    item.review > 0 ? { value: item.review, kind: 'int', highlight: 'review' } : 0,
    item.pending,
    {
      formula: `IF(${cTotal}${excelRow}>0,${cValid}${excelRow}/${cTotal}${excelRow},0)`,
      value: validRatio,
      kind: 'pct',
      highlight: 'validRate',
    },
    {
      formula: `IF((${cValid}${excelRow}+${cFalseSum}${excelRow})>0,${cValid}${excelRow}/(${cValid}${excelRow}+${cFalseSum}${excelRow}),0)`,
      value: decidedValidRatio,
      kind: 'pct',
      highlight: 'validRate',
    },
    {
      formula: `IF(${cTotal}${excelRow}>0,${cFalseSum}${excelRow}/${cTotal}${excelRow},0)`,
      value: falseRatio,
      kind: 'pct',
      highlight: 'falseRate',
    },
  ];
}

function buildSummaryRangeTotalCells(
  items: SummaryStatLike[],
  totalColIdx: number,
  startRow: number,
  endRow: number,
  targetRow: number
): XlsxCellInput[] {
  if (items.length === 0 || endRow < startRow) {
    return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  const cTotal = colLetter(totalColIdx);
  const cValid = colLetter(totalColIdx + 1);
  const cDup = colLetter(totalColIdx + 2);
  const cNotBug = colLetter(totalColIdx + 3);
  const cUnrep = colLetter(totalColIdx + 4);
  const cFalseSum = colLetter(totalColIdx + 5);
  const cReview = colLetter(totalColIdx + 6);
  const cPending = colLetter(totalColIdx + 7);
  const s = accumulateSummaryStats(items);

  return [
    { formula: `SUM(${cTotal}${startRow}:${cTotal}${endRow})`, value: s.total, kind: 'int' },
    {
      formula: `SUM(${cValid}${startRow}:${cValid}${endRow})`,
      value: s.valid,
      kind: 'int',
      highlight: 'valid',
    },
    { formula: `SUM(${cDup}${startRow}:${cDup}${endRow})`, value: s.duplicate, kind: 'int' },
    { formula: `SUM(${cNotBug}${startRow}:${cNotBug}${endRow})`, value: s.not_bug, kind: 'int' },
    {
      formula: `SUM(${cUnrep}${startRow}:${cUnrep}${endRow})`,
      value: s.unreproducible,
      kind: 'int',
    },
    {
      formula: `SUM(${cDup}${targetRow}:${cUnrep}${targetRow})`,
      value: s.falseTotal,
      kind: 'int',
      highlight: 'false',
    },
    {
      formula: `SUM(${cReview}${startRow}:${cReview}${endRow})`,
      value: s.review,
      kind: 'int',
      highlight: s.review > 0 ? 'review' : undefined,
    },
    { formula: `SUM(${cPending}${startRow}:${cPending}${endRow})`, value: s.pending, kind: 'int' },
    {
      formula: `IF(${cTotal}${targetRow}>0,${cValid}${targetRow}/${cTotal}${targetRow},0)`,
      value: s.total > 0 ? s.valid / s.total : 0,
      kind: 'pct',
      highlight: 'validRate',
    },
    {
      formula: `IF((${cValid}${targetRow}+${cFalseSum}${targetRow})>0,${cValid}${targetRow}/(${cValid}${targetRow}+${cFalseSum}${targetRow}),0)`,
      value: s.valid + s.falseTotal > 0 ? s.valid / (s.valid + s.falseTotal) : 0,
      kind: 'pct',
      highlight: 'validRate',
    },
    {
      formula: `IF(${cTotal}${targetRow}>0,${cFalseSum}${targetRow}/${cTotal}${targetRow},0)`,
      value: s.total > 0 ? s.falseTotal / s.total : 0,
      kind: 'pct',
      highlight: 'falseRate',
    },
  ];
}

function buildSummaryDisjointTotalCells(
  items: SummaryStatLike[],
  totalColIdx: number,
  subtotalRowNums: number[],
  targetRow: number
): XlsxCellInput[] {
  if (items.length === 0 || subtotalRowNums.length === 0) {
    return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  const cTotal = colLetter(totalColIdx);
  const cValid = colLetter(totalColIdx + 1);
  const cDup = colLetter(totalColIdx + 2);
  const cNotBug = colLetter(totalColIdx + 3);
  const cUnrep = colLetter(totalColIdx + 4);
  const cFalseSum = colLetter(totalColIdx + 5);
  const cReview = colLetter(totalColIdx + 6);
  const cPending = colLetter(totalColIdx + 7);
  const s = accumulateSummaryStats(items);

  return [
    { formula: sumRefsFormula(cTotal, subtotalRowNums), value: s.total, kind: 'int' },
    {
      formula: sumRefsFormula(cValid, subtotalRowNums),
      value: s.valid,
      kind: 'int',
      highlight: 'valid',
    },
    { formula: sumRefsFormula(cDup, subtotalRowNums), value: s.duplicate, kind: 'int' },
    { formula: sumRefsFormula(cNotBug, subtotalRowNums), value: s.not_bug, kind: 'int' },
    { formula: sumRefsFormula(cUnrep, subtotalRowNums), value: s.unreproducible, kind: 'int' },
    {
      formula: `SUM(${cDup}${targetRow}:${cUnrep}${targetRow})`,
      value: s.falseTotal,
      kind: 'int',
      highlight: 'false',
    },
    {
      formula: sumRefsFormula(cReview, subtotalRowNums),
      value: s.review,
      kind: 'int',
      highlight: s.review > 0 ? 'review' : undefined,
    },
    { formula: sumRefsFormula(cPending, subtotalRowNums), value: s.pending, kind: 'int' },
    {
      formula: `IF(${cTotal}${targetRow}>0,${cValid}${targetRow}/${cTotal}${targetRow},0)`,
      value: s.total > 0 ? s.valid / s.total : 0,
      kind: 'pct',
      highlight: 'validRate',
    },
    {
      formula: `IF((${cValid}${targetRow}+${cFalseSum}${targetRow})>0,${cValid}${targetRow}/(${cValid}${targetRow}+${cFalseSum}${targetRow}),0)`,
      value: s.valid + s.falseTotal > 0 ? s.valid / (s.valid + s.falseTotal) : 0,
      kind: 'pct',
      highlight: 'validRate',
    },
    {
      formula: `IF(${cTotal}${targetRow}>0,${cFalseSum}${targetRow}/${cTotal}${targetRow},0)`,
      value: s.total > 0 ? s.falseTotal / s.total : 0,
      kind: 'pct',
      highlight: 'falseRate',
    },
  ];
}

function groupRoundsByService(result: AnalysisResult): Array<{ service: string; rounds: RoundMetric[] }> {
  const map = new Map<string, RoundMetric[]>();
  result.services.forEach((s) => map.set(s, []));
  result.roundMetrics.forEach((r) => {
    const arr = map.get(r.service);
    if (arr) arr.push(r);
    else map.set(r.service, [r]);
  });
  const out: Array<{ service: string; rounds: RoundMetric[] }> = [];
  map.forEach((rounds, service) => {
    if (rounds.length === 0) return;
    const sorted = [...rounds].sort((a, b) => {
      const cmp = (a.startDate || '').localeCompare(b.startDate || '');
      return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
    });
    out.push({ service, rounds: sorted });
  });
  return out;
}

function groupMonthlyByService(
  result: AnalysisResult
): Array<{ service: string; months: ServiceMonthMetric[] }> {
  const map = new Map<string, ServiceMonthMetric[]>();
  result.services.forEach((s) => map.set(s, []));
  result.serviceMonthMetrics.forEach((m) => {
    const arr = map.get(m.service);
    if (arr) arr.push(m);
    else map.set(m.service, [m]);
  });
  const out: Array<{ service: string; months: ServiceMonthMetric[] }> = [];
  map.forEach((months, service) => {
    if (months.length === 0) return;
    const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month));
    out.push({ service, months: sorted });
  });
  return out;
}

function buildRoundSummarySheet(result: AnalysisResult): XlsxSheetDef {
  const columns: XlsxColumnDef[] = [
    { header: '서비스', role: 'meta', minWidth: 16 },
    { header: 'QA 차수', role: 'meta', minWidth: 12 },
    { header: '기간', role: 'meta', align: 'center', minWidth: 15 },
    { header: 'WD', role: 'meta', numFmt: 'int', minWidth: 9 },
    ...buildSummaryStatColumns(),
    { header: '적용 기준', role: 'meta', minWidth: 18 },
  ];

  const groups = groupRoundsByService(result);
  const rows: XlsxRowDef[] = [];
  const merges: XlsxMergeDef[] = [];
  const subtotalRowNums: number[] = [];

  groups.forEach(({ service, rounds }) => {
    const startRow = rows.length + 2;
    rounds.forEach((r) => {
      const excelRow = rows.length + 2;
      rows.push({
        kind: 'data',
        cells: [
          service,
          r.name,
          r.periodLabel,
          r.businessDays,
          ...buildSummaryStatCells(r, excelRow, 4),
          r.criteriaLabel,
        ],
      });
    });
    const endDataRow = rows.length + 1;
    const subtotalRow = rows.length + 2;
    const groupBizDays = rounds.reduce((a, r) => a + r.businessDays, 0);

    rows.push({
      kind: 'subtotal',
      cells: [
        service,
        { text: '소계', bold: true },
        { text: `${rounds.length}개 차수`, align: 'center' },
        { formula: `SUM(D${startRow}:D${endDataRow})`, value: groupBizDays, kind: 'int' },
        ...buildSummaryRangeTotalCells(rounds, 4, startRow, endDataRow, subtotalRow),
        rounds[0]?.criteriaLabel || '',
      ],
    });

    subtotalRowNums.push(subtotalRow);
    if (subtotalRow > startRow) {
      merges.push({ startRow, startCol: 1, endRow: subtotalRow, endCol: 1 });
    }
  });

  const totalRowNum = rows.length + 2;
  const sumBizDays = result.roundMetrics.reduce((a, r) => a + r.businessDays, 0);
  const totalRow: XlsxCellInput[] = [
    '합계',
    `${groups.length}개 서비스 · ${result.roundMetrics.length}차`,
    { text: '-', align: 'center' },
    subtotalRowNums.length > 0
      ? { formula: sumRefsFormula('D', subtotalRowNums), value: sumBizDays, kind: 'int' }
      : 0,
    ...buildSummaryDisjointTotalCells(result.roundMetrics, 4, subtotalRowNums, totalRowNum),
    '',
  ];

  return {
    name: 'QA 차수별 집계',
    columns,
    rows,
    totalRow,
    merges,
    disableAutoFilter: true,
  };
}

function buildMonthlySummarySheet(result: AnalysisResult): XlsxSheetDef {
  const columns: XlsxColumnDef[] = [
    { header: '서비스', role: 'meta', minWidth: 16 },
    { header: '월', role: 'meta', align: 'center', minWidth: 14 },
    ...buildSummaryStatColumns(),
  ];

  const groups = groupMonthlyByService(result);
  const rows: XlsxRowDef[] = [];
  const merges: XlsxMergeDef[] = [];
  const subtotalRowNums: number[] = [];

  groups.forEach(({ service, months }) => {
    const startRow = rows.length + 2;
    months.forEach((m) => {
      const excelRow = rows.length + 2;
      rows.push({
        kind: 'data',
        cells: [service, m.month, ...buildSummaryStatCells(m, excelRow, 2)],
      });
    });
    const endDataRow = rows.length + 1;
    const subtotalRow = rows.length + 2;

    rows.push({
      kind: 'subtotal',
      cells: [
        service,
        { text: `소계 (${months.length}개월)`, align: 'center', bold: true },
        ...buildSummaryRangeTotalCells(months, 2, startRow, endDataRow, subtotalRow),
      ],
    });

    subtotalRowNums.push(subtotalRow);
    if (subtotalRow > startRow) {
      merges.push({ startRow, startCol: 1, endRow: subtotalRow, endCol: 1 });
    }
  });

  const totalRowNum = rows.length + 2;
  const totalRow: XlsxCellInput[] = [
    '합계',
    { text: `${groups.length}개 서비스`, align: 'center' },
    ...buildSummaryDisjointTotalCells(result.serviceMonthMetrics, 2, subtotalRowNums, totalRowNum),
  ];

  return {
    name: '월별 집계',
    columns,
    rows,
    totalRow,
    merges,
    disableAutoFilter: true,
  };
}

function buildServiceTotalsSheet(result: AnalysisResult): XlsxSheetDef {
  const columns: XlsxColumnDef[] = [
    { header: '서비스', role: 'meta', minWidth: 16 },
    { header: 'QA 차수 수', role: 'meta', numFmt: 'int', minWidth: 11 },
    ...buildSummaryStatColumns(),
    { header: '적용 기준', role: 'meta', minWidth: 18 },
  ];
  const rows: XlsxCellInput[][] = result.serviceMetrics.map((m, idx) => [
    m.service,
    m.roundCount,
    ...buildSummaryStatCells(m, idx + 2, 2),
    m.criteriaLabel,
  ]);
  const lastDataRow = result.serviceMetrics.length + 1;
  const totalRowNum = lastDataRow + 1;
  const sumRounds = result.serviceMetrics.reduce((a, m) => a + m.roundCount, 0);
  const totalRow: XlsxCellInput[] = [
    '합계',
    lastDataRow >= 2
      ? { formula: `SUM(B2:B${lastDataRow})`, value: sumRounds, kind: 'int' }
      : 0,
    ...buildSummaryRangeTotalCells(result.serviceMetrics, 2, 2, lastDataRow, totalRowNum),
    '',
  ];
  return { name: '서비스별 합계', columns, rows, totalRow };
}

function buildDetailedIssuesSheet(
  issues: AnalyzedIssue[],
  sheetName = '전체 이슈 상세'
): XlsxSheetDef {
  const columns: XlsxColumnDef[] = [
    { header: '이슈 Key', role: 'meta', bodyHighlight: 'link', minWidth: 13 },
    { header: '서비스', role: 'meta', minWidth: 15 },
    { header: 'QA 차수', role: 'meta', minWidth: 11 },
    { header: '차수 기간', role: 'meta', align: 'center', minWidth: 15 },
    { header: '월', role: 'meta', align: 'center', minWidth: 10 },
    { header: '기준일', role: 'meta', align: 'center', minWidth: 12 },
    { header: '제목', role: 'meta', minWidth: 28, maxWidth: 52 },
    { header: '최종 분류', role: 'total', minWidth: 15 },
    { header: '판정 근거', role: 'meta', minWidth: 24, maxWidth: 42 },
    { header: '수동 변경', role: 'meta', align: 'center', minWidth: 10 },
    { header: '상태', role: 'meta', minWidth: 12 },
    { header: '해결책', role: 'meta', minWidth: 14 },
    { header: '유형', role: 'meta', minWidth: 11 },
    { header: '라벨', role: 'meta', minWidth: 14 },
    { header: '보고자', role: 'meta', minWidth: 11 },
    { header: '적용 기준', role: 'meta', minWidth: 18 },
  ];
  const rows: XlsxCellInput[][] = issues.map((i) => {
    const key = i.key || '';
    const keyCell: XlsxCellInput = key
      ? {
          text: key,
          hyperlink: getIssueKeyUrl(key),
        }
      : '';
    const catHighlight =
      i.category === 'valid'
        ? 'valid'
        : i.category === 'duplicate' || i.category === 'not_bug' || i.category === 'unreproducible'
          ? 'false'
          : i.category === 'review'
            ? 'review'
            : 'pending';
    return [
      keyCell,
      i.service,
      i.roundName,
      i.roundPeriod,
      i.month,
      i.dateUsedRaw,
      i.summary,
      {
        text: CATEGORY_META[i.category].label,
        highlight: catHighlight,
      },
      i.decisionTrace,
      i.isOverridden ? { text: 'Y', align: 'center', highlight: 'review' } : 'N',
      i.status,
      i.resolution,
      i.issueType,
      i.labels,
      getReporterValue(i),
      i.criteriaLabel,
    ];
  });
  return { name: sheetName, columns, rows };
}

export type XlsxExportKind =
  | 'rounds'
  | 'monthly'
  | 'services'
  | 'issues'
  | 'unified';

export async function buildExportXlsxBuffer(
  kind: XlsxExportKind,
  result: AnalysisResult,
  scopeService?: string
): Promise<{ buffer: ArrayBuffer; filename: string }> {
  const scoped = filterResultByService(result, scopeService);
  if (kind === 'rounds') {
    return {
      buffer: await buildXlsxBuffer([buildRoundSummarySheet(scoped)]),
      filename: buildExportFilename('jira_qa_round_summary', 'xlsx', scoped, scopeService),
    };
  }
  if (kind === 'monthly') {
    return {
      buffer: await buildXlsxBuffer([buildMonthlySummarySheet(scoped)]),
      filename: buildExportFilename('jira_service_monthly_summary', 'xlsx', scoped, scopeService),
    };
  }
  if (kind === 'services') {
    return {
      buffer: await buildXlsxBuffer([buildServiceTotalsSheet(scoped)]),
      filename: buildExportFilename('jira_service_totals', 'xlsx', scoped, scopeService),
    };
  }
  if (kind === 'issues') {
    return {
      buffer: await buildXlsxBuffer([buildDetailedIssuesSheet(scoped.issues, '전체 이슈 상세')]),
      filename: buildExportFilename('jira_classified_issues_detail', 'xlsx', scoped, scopeService),
    };
  }
  return {
    buffer: await buildXlsxBuffer([
      buildServiceTotalsSheet(scoped),
      buildRoundSummarySheet(scoped),
      buildMonthlySummarySheet(scoped),
      buildDetailedIssuesSheet(scoped.issues, '전체 이슈 상세'),
    ]),
    filename: buildExportFilename('jira_qa_full_report', 'xlsx', scoped, scopeService),
  };
}

export async function buildFilteredIssuesXlsxBuffer(
  issues: AnalyzedIssue[],
  scopeLabel?: string
): Promise<{ buffer: ArrayBuffer; filename: string }> {
  const token = scopeLabel ? sanitizeFilenameToken(scopeLabel) : '';
  const filename = token ? `jira_filtered_issues_${token}.xlsx` : 'jira_filtered_issues.xlsx';
  return {
    buffer: await buildXlsxBuffer([buildDetailedIssuesSheet(issues, '필터 이슈 목록')]),
    filename,
  };
}

export function downloadRoundSummaryXLSX(result: AnalysisResult, scopeService?: string) {
  const scoped = filterResultByService(result, scopeService);
  downloadXlsxSheets(
    [buildRoundSummarySheet(scoped)],
    buildExportFilename('jira_qa_round_summary', 'xlsx', scoped, scopeService)
  );
}

export function downloadSummaryXLSX(result: AnalysisResult, scopeService?: string) {
  const scoped = filterResultByService(result, scopeService);
  downloadXlsxSheets(
    [buildMonthlySummarySheet(scoped)],
    buildExportFilename('jira_service_monthly_summary', 'xlsx', scoped, scopeService)
  );
}

export function downloadServiceTotalsXLSX(result: AnalysisResult, scopeService?: string) {
  const scoped = filterResultByService(result, scopeService);
  downloadXlsxSheets(
    [buildServiceTotalsSheet(scoped)],
    buildExportFilename('jira_service_totals', 'xlsx', scoped, scopeService)
  );
}

export function downloadDetailedIssuesXLSX(result: AnalysisResult, scopeService?: string) {
  const scoped = filterResultByService(result, scopeService);
  downloadXlsxSheets(
    [buildDetailedIssuesSheet(scoped.issues, '전체 이슈 상세')],
    buildExportFilename('jira_classified_issues_detail', 'xlsx', scoped, scopeService)
  );
}

export function downloadFilteredIssuesXLSX(issues: AnalyzedIssue[], scopeLabel?: string) {
  const token = scopeLabel ? sanitizeFilenameToken(scopeLabel) : '';
  const filename = token ? `jira_filtered_issues_${token}.xlsx` : 'jira_filtered_issues.xlsx';
  downloadXlsxSheets([buildDetailedIssuesSheet(issues, '필터 이슈 목록')], filename);
}

export function downloadUnifiedReportXLSX(result: AnalysisResult, scopeService?: string) {
  const scoped = filterResultByService(result, scopeService);
  downloadXlsxSheets(
    [
      buildServiceTotalsSheet(scoped),
      buildRoundSummarySheet(scoped),
      buildMonthlySummarySheet(scoped),
      buildDetailedIssuesSheet(scoped.issues, '전체 이슈 상세'),
    ],
    buildExportFilename('jira_qa_full_report', 'xlsx', scoped, scopeService)
  );
}

export function downloadRoundSummaryCSV(result: AnalysisResult, scopeService?: string) {
  const scoped = filterResultByService(result, scopeService);
  const groupedRounds = groupRoundsByService(scoped).flatMap((g) => g.rounds);
  const rows: unknown[][] = [
    [
      '서비스',
      'QA 차수',
      '기간',
      'WD',
      '전체',
      '진성 이슈',
      '중복',
      '이슈아님',
      '재현불가',
      '가성 합계',
      '확인 필요',
      '오픈이슈',
      '진성률(전체 대비)(%)',
      '진성률(확정 건 기준)(%)',
      '가성률(전체 대비)(%)',
      '적용 기준',
    ],
  ];
  groupedRounds.forEach((r, idx) => {
    const rowNum = idx + 2;
    rows.push([
      r.service,
      r.name,
      r.periodLabel,
      r.businessDays,
      r.total,
      r.valid,
      r.duplicate,
      r.not_bug,
      r.unreproducible,
      `=SUM(G${rowNum}:I${rowNum})`,
      r.review,
      r.pending,
      `=IF(E${rowNum}>0,ROUND(F${rowNum}/E${rowNum}*100,1),0)`,
      `=IF((F${rowNum}+J${rowNum})>0,ROUND(F${rowNum}/(F${rowNum}+J${rowNum})*100,1),0)`,
      `=IF(E${rowNum}>0,ROUND(J${rowNum}/E${rowNum}*100,1),0)`,
      r.criteriaLabel,
    ]);
  });
  const csv = '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    buildExportFilename('jira_qa_round_summary', 'csv', scoped, scopeService)
  );
}

export function downloadSummaryCSV(result: AnalysisResult, scopeService?: string) {
  const scoped = filterResultByService(result, scopeService);
  const groupedMonths = groupMonthlyByService(scoped).flatMap((g) => g.months);
  const rows: unknown[][] = [
    [
      '서비스',
      '월',
      '전체',
      '진성 이슈',
      '중복',
      '이슈아님',
      '재현불가',
      '가성 합계',
      '확인 필요',
      '오픈이슈',
      '진성률(전체 대비)(%)',
      '진성률(확정 건 기준)(%)',
      '가성률(전체 대비)(%)',
    ],
  ];
  groupedMonths.forEach((m, idx) => {
    const rowNum = idx + 2;
    rows.push([
      m.service,
      m.month,
      m.total,
      m.valid,
      m.duplicate,
      m.not_bug,
      m.unreproducible,
      `=SUM(E${rowNum}:G${rowNum})`,
      m.review,
      m.pending,
      `=IF(C${rowNum}>0,ROUND(D${rowNum}/C${rowNum}*100,1),0)`,
      `=IF((D${rowNum}+H${rowNum})>0,ROUND(D${rowNum}/(D${rowNum}+H${rowNum})*100,1),0)`,
      `=IF(C${rowNum}>0,ROUND(H${rowNum}/C${rowNum}*100,1),0)`,
    ]);
  });
  const csv = '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    buildExportFilename('jira_service_monthly_summary', 'csv', scoped, scopeService)
  );
}

export function downloadServiceTotalsCSV(result: AnalysisResult, scopeService?: string) {
  const scoped = filterResultByService(result, scopeService);
  const rows: unknown[][] = [
    [
      '서비스',
      'QA 차수 수',
      '전체',
      '진성 이슈',
      '중복',
      '이슈아님',
      '재현불가',
      '가성 합계',
      '확인 필요',
      '오픈이슈',
      '진성률(전체 대비)(%)',
      '진성률(확정 건 기준)(%)',
      '가성률(전체 대비)(%)',
      '적용 기준',
    ],
  ];
  scoped.serviceMetrics.forEach((m, idx) => {
    const rowNum = idx + 2;
    rows.push([
      m.service,
      m.roundCount,
      m.total,
      m.valid,
      m.duplicate,
      m.not_bug,
      m.unreproducible,
      `=SUM(E${rowNum}:G${rowNum})`,
      m.review,
      m.pending,
      `=IF(C${rowNum}>0,ROUND(D${rowNum}/C${rowNum}*100,1),0)`,
      `=IF((D${rowNum}+H${rowNum})>0,ROUND(D${rowNum}/(D${rowNum}+H${rowNum})*100,1),0)`,
      `=IF(C${rowNum}>0,ROUND(H${rowNum}/C${rowNum}*100,1),0)`,
      m.criteriaLabel,
    ]);
  });
  const csv = '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    buildExportFilename('jira_service_totals', 'csv', scoped, scopeService)
  );
}

export function downloadDetailedIssuesCSV(result: AnalysisResult, scopeService?: string) {
  const scoped = filterResultByService(result, scopeService);
  const rows: unknown[][] = [
    [
      '이슈 Key',
      '서비스',
      'QA 차수',
      '차수 기간',
      '월',
      '기준일',
      '제목',
      '최종 분류',
      '판정 근거',
      '수동 변경',
      '상태',
      '해결책',
      '유형',
      '라벨',
      '보고자',
      '적용 기준',
    ],
  ];
  scoped.issues.forEach((i) => {
    rows.push([
      i.key,
      i.service,
      i.roundName,
      i.roundPeriod,
      i.month,
      i.dateUsedRaw,
      i.summary,
      CATEGORY_META[i.category].label,
      i.decisionTrace,
      i.isOverridden ? 'Y' : 'N',
      i.status,
      i.resolution,
      i.issueType,
      i.labels,
      getReporterValue(i),
      i.criteriaLabel,
    ]);
  });
  const csv = '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    buildExportFilename('jira_classified_issues_detail', 'csv', scoped, scopeService)
  );
}

export function buildMarkdownReport(
  rawResult: AnalysisResult,
  fromMonth: string,
  toMonth: string,
  scopeService?: string
): string {
  const result = filterResultByService(rawResult, scopeService);
  const t = result.totals;
  const hq = buildHqOperationalSummary(result.issues, result.roundMetrics);
  const availDims = getAvailableDimensionTabs(result.issues);
  const scopeLabel =
    scopeService && scopeService !== '__all__' ? ` · ${scopeService}` : '';
  const lines: string[] = [];
  lines.push(`### QA 분석 리포트 (${fromMonth} ~ ${toMonth}${scopeLabel})`);
  lines.push('');
  lines.push(
    `- 요약: **${result.services.length}개 서비스 · 총 ${t.roundTotal}개 QA 차수** | 전체 **${t.total.toLocaleString()}건** | 진성 이슈 **${t.valid.toLocaleString()}건 (전체 대비 ${t.validRate}% · 확정 건 기준 ${t.decidedValidRate}%)** | 가성 이슈 **${t.falseTotal.toLocaleString()}건 (전체 대비 ${t.falseRate}%)** | 확인 필요 **${t.review}건** | 오픈이슈 **${t.pending}건**`
  );
  lines.push(
    `- 가성 세부: 중복 ${t.duplicate}건 · 이슈아님 ${t.not_bug}건 · 재현불가 ${t.unreproducible}건`
  );
  lines.push(
    `- 비율 기준: 전체 대비 = 진성(또는 가성) ÷ 전체 | 확정 건 기준 = 진성 ÷ (진성+가성, 오픈이슈·확인 필요 제외)`
  );
  const extraBits: string[] = [];
  if (hq.hasPriorityData) {
    extraBits.push(`높음 이상 진성 이슈 **${hq.highValid}건** (남은 건 ${hq.highOpen}건)`);
  }
  if (hq.leadTimeAvgDays !== null) {
    extraBits.push(
      `평균 처리일 **${hq.leadTimeAvgDays}일**${hq.validLeadTimeAvgDays !== null ? ` (진성 이슈 ${hq.validLeadTimeAvgDays}일)` : ''}`
    );
  }
  if (hq.issuesPerBusinessDay !== null) {
    extraBits.push(`하루 평균 **${hq.issuesPerBusinessDay}건** (총 WD ${hq.totalBusinessDays}일)`);
  }
  if (hq.actionPoint) {
    extraBits.push(
      `최다 가성 사유: **${hq.actionPoint.dominantLabel}** (${hq.actionPoint.dominantCount}건 · 가성의 ${hq.actionPoint.dominantPercent}%)`
    );
  }
  if (extraBits.length > 0) {
    lines.push(`- 참고: ${extraBits.join(' | ')}`);
  }
  lines.push('');
  lines.push('#### 1. 서비스별 집계');
  lines.push('| 서비스 | 차수 | 전체 | 진성 이슈 | 중복 | 이슈아님 | 재현불가 | 가성 합계 | 확인 필요 | 오픈이슈 | 진성률(전체 대비) | 진성률(확정 건 기준) | 가성률(전체 대비) | 적용 기준 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  result.serviceMetrics.forEach((s) => {
    lines.push(
      `| ${s.service} | ${s.roundCount}차 | ${s.total} | ${s.valid} | ${s.duplicate} | ${s.not_bug} | ${s.unreproducible} | ${s.falseTotal} | ${s.review} | ${s.pending} | ${s.validRate}% | ${s.decidedValidRate}% | ${s.falseRate}% | ${s.criteriaLabel} |`
    );
  });
  if (availDims.some((d) => d.id === 'reporter')) {
    const rep = buildDimensionStats(result.issues, 'reporter', 'total', result.services);
    lines.push('');
    lines.push('#### 2. 전체 보고자 순위 (상위 10명)');
    lines.push('| 순위 | 보고자 | 서비스 | 전체 | 진성 이슈 | 가성 합계 | 진성률(전체 대비) | 진성률(확정 건 기준) | 평균 처리일 |');
    lines.push('| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    rep.global.slice(0, 10).forEach((r) => {
      lines.push(
        `| ${r.rank > 0 ? `#${r.rank}` : '-'} | ${r.label} | ${r.services.join(', ')} | ${r.total} | ${r.valid} | ${r.falseTotal} | ${r.validRate}% | ${r.decidedValidRate}% | ${r.avgLeadDays !== null ? `${r.avgLeadDays}일` : '-'} |`
      );
    });
  }
  if (availDims.some((d) => d.id === 'priority')) {
    const pri = buildDimensionStats(result.issues, 'priority', 'total', result.services);
    lines.push('');
    lines.push('#### 3. 우선순위별 현황');
    lines.push('| 우선순위 | 전체 | 진성 이슈 | 가성 합계 | 확인·오픈 | 진성률(전체 대비) | 진성률(확정 건 기준) | 평균 처리일 |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    pri.global.forEach((r) => {
      lines.push(
        `| ${r.label} | ${r.total} | ${r.valid} | ${r.falseTotal} | ${r.review + r.pending} | ${r.validRate}% | ${r.decidedValidRate}% | ${r.avgLeadDays !== null ? `${r.avgLeadDays}일` : '-'} |`
      );
    });
  }
  lines.push('');
  lines.push('#### 4. QA 차수별 집계');
  lines.push('| 서비스 | 차수 | 기간 | WD | 전체 | 진성 이슈 | 중복 | 이슈아님 | 재현불가 | 가성 합계 | 확인 필요 | 오픈이슈 | 진성률(전체 대비) | 진성률(확정 건 기준) | 가성률(전체 대비) |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  groupRoundsByService(result)
    .flatMap((g) => g.rounds)
    .forEach((r) => {
      lines.push(
        `| ${r.service} | ${r.name} | ${r.periodLabel} | WD ${r.businessDays}일 | ${r.total} | ${r.valid} | ${r.duplicate} | ${r.not_bug} | ${r.unreproducible} | ${r.falseTotal} | ${r.review} | ${r.pending} | ${r.validRate}% | ${r.decidedValidRate}% | ${r.falseRate}% |`
      );
    });
  return lines.join('\n');
}

const escHtml = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c
  );

const safeJsonForScript = (obj: unknown) =>
  JSON.stringify(obj).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export interface HtmlExportOptions {
  // Sections
  includeMonthly: boolean;
  includeServices: boolean;
  includeRounds: boolean;
  includeHeatmap: boolean;
  includeBreakdown: boolean;
  includeRoundTable: boolean;
  includeIssueList: boolean;
  // Details & security / anonymization
  includeIssueLinks: boolean;
  includeDecisionTrace: boolean;
  includeStatusResolution: boolean;
  includeAssignee: boolean;
  // Controls & layout
  includeNavBar: boolean;
  includeServiceFilter: boolean;
  includeThemeToggle: boolean;
  includePrintButton: boolean;
  defaultBarMode: 'simple' | 'detail';
  themeMode: 'auto' | 'dark' | 'light';
}

export const DEFAULT_HTML_EXPORT_OPTIONS: HtmlExportOptions = {
  includeMonthly: true,
  includeServices: true,
  includeRounds: true,
  includeHeatmap: true,
  includeBreakdown: true,
  includeRoundTable: true,
  includeIssueList: false,
  includeIssueLinks: true,
  includeDecisionTrace: true,
  includeStatusResolution: true,
  includeAssignee: true,
  includeNavBar: true,
  includeServiceFilter: true,
  includeThemeToggle: true,
  includePrintButton: true,
  defaultBarMode: 'simple',
  themeMode: 'auto',
};

export const HTML_EXPORT_PRESETS: Record<'full' | 'summary' | 'external', Partial<HtmlExportOptions>> = {
  full: {
    ...DEFAULT_HTML_EXPORT_OPTIONS,
    includeIssueList: true,
  },
  summary: {
    ...DEFAULT_HTML_EXPORT_OPTIONS,
    includeIssueList: false,
    includeIssueLinks: false,
    includeDecisionTrace: false,
    includeStatusResolution: false,
  },
  external: {
    ...DEFAULT_HTML_EXPORT_OPTIONS,
    includeIssueList: false,
    includeIssueLinks: false,
    includeDecisionTrace: false,
    includeStatusResolution: false,
    includeAssignee: false,
    includeThemeToggle: false,
  },
};

export function buildStandaloneHTMLReport(
  rawResult: AnalysisResult,
  fromMonth: string,
  toMonth: string,
  theme: 'dark' | 'light' = 'dark',
  scopeService?: string,
  rawOptions?: Partial<HtmlExportOptions>
): { html: string; filename: string } {
  const opts: HtmlExportOptions = { ...DEFAULT_HTML_EXPORT_OPTIONS, ...(rawOptions || {}) };
  const effectiveTheme: 'dark' | 'light' =
    opts.themeMode === 'dark' || opts.themeMode === 'light' ? opts.themeMode : theme;
  const isDarkInit = effectiveTheme === 'dark';

  const effIssueLinks = opts.includeIssueList && opts.includeIssueLinks;
  const effDecisionTrace = opts.includeIssueList && opts.includeDecisionTrace;
  const effStatusRes = opts.includeIssueList && opts.includeStatusResolution;
  const effAssignee = opts.includeAssignee;

  const result = filterResultByService(rawResult, scopeService);
  const generatedAt = new Date().toLocaleString('ko-KR');

  const sectionDefs: Array<{
    key: string;
    enabled: boolean;
    id: string;
    navLabel: string;
  }> = [
    { key: 'monthly', enabled: opts.includeMonthly, id: 'sec-monthly', navLabel: '월별 추이' },
    { key: 'services', enabled: opts.includeServices, id: 'sec-services', navLabel: '서비스 비교' },
    { key: 'rounds', enabled: opts.includeRounds, id: 'sec-rounds', navLabel: '차수 추이 · 목록' },
    { key: 'heatmap', enabled: opts.includeHeatmap, id: 'sec-heatmap', navLabel: '월별 비교표' },
    {
      key: 'breakdown',
      enabled: opts.includeBreakdown,
      id: 'sec-breakdown',
      navLabel: effAssignee ? '보고자 · 우선순위' : '세부 집계',
    },
    { key: 'roundTable', enabled: opts.includeRoundTable, id: 'sec-round-table', navLabel: '차수 집계표' },
    { key: 'list', enabled: opts.includeIssueList, id: 'sec-list', navLabel: '이슈 목록' },
  ];
  const visibleSections = sectionDefs
    .filter((s) => s.enabled)
    .map((s, idx) => ({ ...s, num: String(idx + 1).padStart(2, '0') }));
  const secNumMap = Object.fromEntries(visibleSections.map((s) => [s.key, s.num]));

  const needsReason = opts.includeMonthly || opts.includeBreakdown;
  const needsDimMeta = opts.includeBreakdown || opts.includeIssueList;

  // Compact client-side dataset scrubbed according to selected options.
  // Disabled fields (keys, summaries, URLs, traces, status/resolution, assignees) are omitted completely.
  const payload = {
    meta: {
      fromMonth,
      toMonth,
      generatedAt,
      overriddenCount: result.totals.overriddenCount,
      ...(effIssueLinks ? { issueBaseUrl: JIRA_ISSUE_BASE_URL } : {}),
    },
    services: result.services,
    serviceCriteria: Object.fromEntries(
      result.serviceMetrics.map((m) => [m.service, m.criteriaLabel])
    ),
    months: result.months,
    rounds: result.roundMetrics.map((r) => ({
      id: r.roundId,
      service: r.service,
      prefix: r.servicePrefix,
      name: r.name,
      periodLabel: r.periodLabel,
      startDate: r.startDate,
      businessDays: r.businessDays,
      total: r.total,
      valid: r.valid,
      falseTotal: r.falseTotal,
      duplicate: r.duplicate,
      not_bug: r.not_bug,
      unreproducible: r.unreproducible,
      review: r.review,
      pending: r.pending,
      validRate: r.validRate,
      decidedValidRate: r.decidedValidRate,
    })),
    issues: result.issues.map((i) => {
      const row: Record<string, unknown> = {
        svc: i.service,
        mon: i.month,
        cat: i.category,
        pri: i.priority || '',
        hi: isHighPriorityLabel(i.priority) ? 1 : 0,
        lt: computeLeadTimeDays(i),
      };
      if (needsReason) {
        row.reason =
          i.category === 'duplicate' || i.category === 'not_bug' || i.category === 'unreproducible'
            ? i.isOverridden
              ? `수동 판단 · ${CATEGORY_META[i.category].shortLabel}`
              : i.decisionTrace
                  .replace(/^(1단계|2단계)\s*/, '')
                  .replace(/^직접지정 · |^자동제안 · /, '')
            : '';
      }
      if (needsDimMeta) {
        row.type = i.issueType || '';
        row.comp = i.component || '';
        row.lbl = i.labels || '';
        if (effAssignee) {
          row.rep = getReporterValue(i);
        }
      }
      if (opts.includeIssueList) {
        row.day = i.day || i.month;
        row.rid = i.roundId;
        row.rname = i.roundName;
        row.key = i.key;
        row.ovr = i.isOverridden ? 1 : 0;
        row.sum = i.summary || '(제목 없음)';
        if (effStatusRes) {
          row.st = i.status || '';
          row.res = i.resolution || '';
        }
        if (effDecisionTrace) {
          row.trace = i.decisionTrace || '';
          row.crit = i.criteriaLabel || '';
          row.revNote = i.needsReviewFlag && i.reviewReason ? i.reviewReason : '';
        }
      }
      return row;
    }),
  };

  const clientOpts = {
    monthly: opts.includeMonthly,
    services: opts.includeServices,
    rounds: opts.includeRounds,
    heatmap: opts.includeHeatmap,
    breakdown: opts.includeBreakdown,
    roundTable: opts.includeRoundTable,
    issueList: opts.includeIssueList,
    issueLinks: effIssueLinks,
    decisionTrace: effDecisionTrace,
    statusRes: effStatusRes,
    assignee: effAssignee,
    navBar: opts.includeNavBar && visibleSections.length > 0,
    serviceFilter: opts.includeServiceFilter,
    themeToggle: opts.includeThemeToggle,
    printBtn: opts.includePrintButton,
  };

  const html = `<!doctype html>
<html lang="ko" class="${isDarkInit ? 'dark' : ''}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WETA JIRA QA 분석 리포트 (${escHtml(fromMonth)} ~ ${escHtml(toMonth)})</title>
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" rel="stylesheet">
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  :root{
    color-scheme:light;
    --bg:#e6ebf1;
    --surface:#f6f8fb;
    --surface-sub:#edf1f6;
    --surface-group:#e1e6ee;
    --surface-hover:#e7edf5;
    --seg-bg:#d7dfe9;
    --seg-active:#fcfdff;
    --border:#c9d2df;
    --border-soft:#dde3ec;
    --text:#18202c;
    --text-2:#3f4c60;
    --muted:#5e6d82;
    --zero:#a3afbf;
    --grid:#dce3ec;
    --accent:#335c85;
    --accent-hover:#27496b;
    --accent-soft:rgba(51,92,133,0.12);
    --slate-active:#2f435a;
    --slate-active-hover:#243549;
    --valid:#2f856d;
    --false:#b84a5e;
    --dup:#b07b3a;
    --unrep:#6e639e;
    --review:#b86b3a;
    --pending:#8a96a8;
    --rate:#335c85;
    --h-good:rgba(47,133,109,0.13);
    --h-ok:rgba(51,92,133,0.11);
    --h-warn:rgba(176,123,58,0.12);
    --h-bad:rgba(184,74,94,0.12);
    --tip-bg:rgba(252,253,255,0.98);
    --tip-border:#bcc7d6;
    --tip-text:#18202c;
    --tip-muted:#3f4c60;
    --tip-shadow:0 8px 24px rgba(24,32,44,0.14);
    --card-shadow:0 1px 3px rgba(24,32,44,0.06),0 1px 1px rgba(24,32,44,0.03);
    --hero-glow:none;
    --nav-bg:rgba(230,235,241,0.94);
    --track:#d4dce7;
    --input-bg:#fcfdff;
    --input-border:#bcc7d6;
    --sb-track:transparent;
    --sb-thumb:rgba(100,116,139,0.28);
    --sb-thumb-hover:rgba(71,85,105,0.48);
  }
  html.dark{
    color-scheme:dark;
    --bg:#0f1217;
    --surface:#151921;
    --surface-sub:#1b202b;
    --surface-group:#1f2532;
    --surface-hover:#222937;
    --seg-bg:#1f2532;
    --seg-active:#2d3546;
    --border:#272e3c;
    --border-soft:#1e2430;
    --text:#eceff4;
    --text-2:#c5ccd8;
    --muted:#8f99a8;
    --zero:#4b5563;
    --grid:#202736;
    --accent:#6d9bc4;
    --accent-soft:rgba(109,155,196,0.14);
    --valid:#4fa88d;
    --false:#c96e7d;
    --dup:#c49a5c;
    --unrep:#9187b8;
    --review:#c9885c;
    --pending:#64748b;
    --rate:#6d9bc4;
    --h-good:rgba(79,168,141,0.18);
    --h-ok:rgba(109,155,196,0.16);
    --h-warn:rgba(196,154,92,0.18);
    --h-bad:rgba(201,110,125,0.18);
    --tip-bg:rgba(21,25,33,0.98);
    --tip-border:#333d4f;
    --tip-text:#eceff4;
    --tip-muted:#c5ccd8;
    --tip-shadow:0 10px 28px rgba(0,0,0,0.42);
    --card-shadow:none;
    --hero-glow:none;
    --nav-bg:rgba(15,18,23,0.92);
    --track:#252c3b;
    --input-bg:#11151d;
    --input-border:#2e3748;
    --sb-track:rgba(15,23,42,0.35);
    --sb-thumb:rgba(100,116,139,0.4);
    --sb-thumb-hover:rgba(148,163,184,0.6);
  }
  html{scroll-behavior:smooth}
  *{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:var(--sb-thumb) var(--sb-track)}
  ::-webkit-scrollbar{width:8px;height:8px}
  ::-webkit-scrollbar-track{background:var(--sb-track);border-radius:999px}
  ::-webkit-scrollbar-thumb{background-color:var(--sb-thumb);border-radius:999px;border:2px solid transparent;background-clip:content-box}
  ::-webkit-scrollbar-thumb:hover{background-color:var(--sb-thumb-hover)}
  ::-webkit-scrollbar-corner{background:transparent}
  body{margin:0;background:var(--bg);color:var(--text);font:13.5px/1.55 "Pretendard Variable",Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,-apple-system,sans-serif;font-feature-settings:"tnum" 1,"ss01" 1;text-rendering:optimizeLegibility;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;transition:background .15s,color .15s}
  html.dark body{letter-spacing:0.005em}
  .mono{font-family:"IBM Plex Mono","Pretendard Variable",Pretendard,ui-monospace,"SF Mono",Menlo,monospace;font-variant-numeric:tabular-nums lining-nums;font-feature-settings:"tnum" 1,"lnum" 1}
  .tnum{font-variant-numeric:tabular-nums lining-nums;font-feature-settings:"tnum" 1,"lnum" 1}
  button,select,input{font:inherit;color:inherit}

  /* Unified Masthead Header matching page & card palette */
  .hero{padding:20px 22px 10px}
  .hero-in{max-width:1280px;margin:0 auto;background:var(--hero-glow),var(--surface);border:1px solid var(--border);border-radius:14px;padding:22px 24px 18px;box-shadow:var(--card-shadow)}
  .hero-top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap}
  .eyebrow{font-size:11.5px;color:var(--muted);letter-spacing:0.015em;margin-bottom:6px;font-weight:500}
  .hero h1{margin:0 0 6px;font-size:22px;font-weight:800;letter-spacing:-0.025em;color:var(--text);line-height:1.25}
  .hero-lead{margin:0;color:var(--text-2);font-size:13px;max-width:1040px;line-height:1.55;text-wrap:balance}
  .hero-lead b{color:var(--text);font-weight:700}
  .actions{display:flex;align-items:center;gap:7px;flex-shrink:0}
  .abtn{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--border);background:var(--surface-sub);color:var(--text);border-radius:8px;padding:7px 13px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;transition:background .12s,color .12s,border-color .12s}
  .abtn:hover{background:var(--surface-hover);border-color:var(--input-border)}
  .abtn-primary{background:var(--accent);border-color:var(--accent);color:#fcfdff;box-shadow:0 1px 2px rgba(24,32,44,0.14)}
  .abtn-primary:hover{background:var(--accent-hover);border-color:var(--accent-hover);color:#fcfdff}

  .hero-kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin-top:18px}
  .kpi{text-align:left;background:var(--surface-sub);border:1px solid var(--border-soft);border-radius:10px;padding:12px 14px;cursor:pointer;min-width:0;transition:border-color .12s,background .12s}
  .kpi:hover{border-color:var(--input-border);background:var(--surface-hover)}
  .kpi.static{cursor:default}.kpi.static:hover{border-color:var(--border-soft);background:var(--surface-sub)}
  .kpi-lbl{font-size:11px;font-weight:600;color:var(--muted);margin-bottom:5px}
  .kpi-lbl.v{color:var(--valid)}.kpi-lbl.f{color:var(--false)}.kpi-lbl.r{color:var(--review)}
  .kpi-val{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
  .kpi-val strong{font-size:23px;line-height:1.1;font-weight:800;letter-spacing:-0.025em;color:var(--text)}
  .kpi-val strong.v{color:var(--valid)}.kpi-val strong.f{color:var(--false)}.kpi-val strong.r{color:var(--review)}
  .kpi-val span{font-size:11.5px;color:var(--muted);font-weight:600}
  .kpi-sub{font-size:10.5px;color:var(--muted);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

  .comp-wrap{margin-top:14px;padding-top:14px;border-top:1px solid var(--border-soft)}
  .comp-bar{display:flex;height:8px;width:100%;border-radius:999px;overflow:hidden;background:var(--track)}
  .comp-seg{height:100%;transition:opacity .12s;cursor:pointer}
  .comp-seg:hover{opacity:0.8}
  .legend{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:11.5px;color:var(--text-2);margin-top:9px}
  .leg-item{display:inline-flex;align-items:center;gap:5px;border:0;background:transparent;padding:0;color:var(--text-2);cursor:pointer;font-size:11.5px}
  .leg-item:hover{color:var(--text)}
  .sw{display:inline-block;width:9px;height:9px;border-radius:2px;flex-shrink:0}
  .sw-line{display:inline-block;width:13px;height:2.5px;border-radius:2px;background:var(--rate)}

  /* Sticky Quick-Jump Nav & Global Service Filter Bar */
  .navstrip{position:sticky;top:0;z-index:40;background:var(--nav-bg);border-bottom:1px solid var(--border);backdrop-filter:blur(12px)}
  .navstrip-in{max-width:1280px;margin:0 auto;padding:9px 22px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
  .jump-bar{display:flex;align-items:center;gap:4px;overflow-x:auto;max-width:100%;padding-bottom:1px}
  .jump-link{display:inline-flex;align-items:center;text-decoration:none;border-radius:6px;padding:5px 10px;font-size:12px;font-weight:600;color:var(--muted);white-space:nowrap;transition:background .12s,color .12s}
  .jump-link:hover{color:var(--text);background:var(--surface-hover)}
  .jump-link.active{color:var(--accent);background:var(--accent-soft)}
  .svc-bar{display:flex;align-items:center;gap:5px;overflow-x:auto;max-width:100%;padding-bottom:1px}
  .svc-chip{border:1px solid var(--border);background:var(--surface);color:var(--text-2);border-radius:7px;padding:4.5px 10px;font-size:11.5px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background .12s,color .12s,border-color .12s}
  .svc-chip:hover{color:var(--text);background:var(--surface-hover);border-color:var(--input-border)}
  .svc-chip.active{background:var(--surface-group);border-color:var(--text-2);color:var(--text);font-weight:600}
  html:not(.dark) .svc-chip.active{background:var(--slate-active);border-color:var(--slate-active);color:#fcfdff;box-shadow:0 1px 2px rgba(24,32,44,0.14)}
  html:not(.dark) .svc-chip.active:hover{background:var(--slate-active-hover);border-color:var(--slate-active-hover);color:#fcfdff}
  .svc-chip.svc-active{background:var(--accent);border-color:var(--accent);color:#fcfdff;font-weight:600}
  html:not(.dark) .svc-chip.svc-active{box-shadow:0 1px 2px rgba(24,32,44,0.14)}
  html:not(.dark) .svc-chip.svc-active:hover{background:var(--accent-hover);border-color:var(--accent-hover);color:#fcfdff}

  .main{max-width:1280px;margin:0 auto;padding:22px 22px 64px;display:flex;flex-direction:column;gap:28px}
  .report-sec{scroll-margin-top:64px;display:flex;flex-direction:column;gap:14px}
  .sec-hd{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-bottom:8px;border-bottom:1px solid var(--border)}
  .sec-title-wrap{display:flex;align-items:baseline;gap:9px}
  .sec-num{font-size:12px;font-weight:800;color:var(--accent);letter-spacing:0.04em}
  .sec-title{margin:0;font-size:17px;font-weight:800;color:var(--text);letter-spacing:-0.02em}
  .sec-desc{font-size:12px;color:var(--muted)}

  .card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:18px 20px;box-shadow:var(--card-shadow)}
  .card-flush{padding:0;overflow:hidden}
  .card-hd{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap}
  .card-hd-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 18px;border-bottom:1px solid var(--border);flex-wrap:wrap}
  .card-title{margin:0;font-size:14px;font-weight:700;color:var(--text);letter-spacing:-0.015em}
  .card-sub{font-size:11.5px;color:var(--muted);margin-left:6px;font-weight:400}

  .seg-ctrl{display:inline-flex;background:var(--seg-bg);border-radius:7px;padding:2px;gap:2px}
  html:not(.dark) .seg-ctrl{border:1px solid #bfc9d8;box-shadow:inset 0 1px 2px rgba(24,32,44,0.07)}
  .seg-btn{border:0;background:transparent;color:var(--muted);border-radius:5px;padding:3.5px 9px;font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap;transition:background .12s,color .12s}
  .seg-btn:hover{color:var(--text)}
  .seg-btn.active{background:var(--seg-active);color:var(--text);box-shadow:0 1px 2px rgba(0,0,0,0.12)}
  html:not(.dark) .seg-btn.active{box-shadow:0 1px 2px rgba(24,32,44,0.14),0 0 0 1px rgba(24,32,44,0.07)}
  html:not(.dark) .abtn:not(.abtn-primary),html:not(.dark) .svc-chip:not(.svc-active):not(.active),html:not(.dark) .pager-btn{background:#fcfdff;border-color:#bcc7d6;box-shadow:0 1px 2px rgba(24,32,44,0.05)}
  html:not(.dark) .abtn:not(.abtn-primary):hover,html:not(.dark) .svc-chip:not(.svc-active):not(.active):hover,html:not(.dark) .pager-btn:hover:not(:disabled){background:#e9eff6;border-color:#9fb0c4}

  .grid-12{display:grid;grid-template-columns:8fr 4fr;gap:14px;align-items:stretch}
  .grid-57{display:grid;grid-template-columns:5fr 7fr;gap:14px;align-items:stretch}
  .grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
  .chart-scroll{overflow-x:auto;padding-bottom:4px}
  .chart-svg{display:block}
  .bar-seg{transition:filter .1s;cursor:pointer}
  .bar-seg:hover{filter:brightness(1.14)}
  .bar-col-hit{fill:transparent;cursor:pointer;transition:fill .1s}
  .bar-col-hit:hover{fill:rgba(148,163,184,0.09)}

  /* Service Comparison horizontal stacked bars */
  .sbar-list{display:flex;flex-direction:column;gap:10px;margin-top:4px}
  .sbar-row{display:grid;grid-template-columns:76px 1fr 122px;gap:8px;align-items:center;border-radius:6px;padding:3px 4px;cursor:pointer;transition:background .12s}
  .sbar-row:hover{background:var(--surface-hover)}
  .sbar-row.selected{background:var(--accent-soft)}
  .sbar-name{font-size:12px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sbar-track{display:flex;height:16px;background:var(--track);border-radius:4px;overflow:hidden}
  .sbar-seg{height:100%;transition:filter .1s}
  .sbar-seg:hover{filter:brightness(1.14)}
  .sbar-val{font-size:11px;text-align:right;color:var(--text-2);white-space:nowrap}

  /* Service-Grouped QA Round Cards (calm distinct panels per service) */
  .svc-rlist{display:flex;flex-direction:column;gap:12px;padding:14px;background:var(--surface-group)}
  .svc-rgroup{background:var(--surface);border:1px solid var(--border);border-left:3px solid var(--svc-accent,var(--accent));border-radius:8px;overflow:hidden;box-shadow:var(--card-shadow)}
  .svc-tone-0{--svc-accent:#446b94;--svc-head:rgba(68,107,148,0.08);--svc-text:#2e4e6e}
  .svc-tone-1{--svc-accent:#3c7f6f;--svc-head:rgba(60,127,111,0.08);--svc-text:#265c4f}
  .svc-tone-2{--svc-accent:#6e6699;--svc-head:rgba(110,102,153,0.08);--svc-text:#4a436c}
  .svc-tone-3{--svc-accent:#9c7640;--svc-head:rgba(156,118,64,0.08);--svc-text:#6e5025}
  .svc-tone-4{--svc-accent:#9c5968;--svc-head:rgba(156,89,104,0.08);--svc-text:#6f3a47}
  .svc-tone-5{--svc-accent:#586b7d;--svc-head:rgba(88,107,125,0.08);--svc-text:#3a4a58}
  html.dark .svc-tone-0{--svc-accent:#6f97c0;--svc-head:rgba(111,151,192,0.12);--svc-text:#a3c3e2}
  html.dark .svc-tone-1{--svc-accent:#5ea392;--svc-head:rgba(94,163,146,0.12);--svc-text:#95cbbe}
  html.dark .svc-tone-2{--svc-accent:#928bb8;--svc-head:rgba(146,139,184,0.12);--svc-text:#bdb8da}
  html.dark .svc-tone-3{--svc-accent:#bfa06b;--svc-head:rgba(191,160,107,0.12);--svc-text:#dac49c}
  html.dark .svc-tone-4{--svc-accent:#c0808f;--svc-head:rgba(192,128,143,0.12);--svc-text:#dbb0ba}
  html.dark .svc-tone-5{--svc-accent:#8396a8;--svc-head:rgba(131,150,168,0.12);--svc-text:#b3c1cf}
  .svc-rhd{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;background:var(--svc-head,var(--surface-sub));border-bottom:1px solid var(--border-soft)}
  .svc-rname{display:flex;align-items:center;gap:8px;min-width:0}
  .svc-rmark{width:8px;height:8px;border-radius:2px;background:var(--svc-accent,var(--accent));flex-shrink:0}
  .svc-rname b{font-size:13.5px;font-weight:700;letter-spacing:-0.01em;color:var(--svc-text,var(--text));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .svc-rcnt{font-size:10.5px;font-weight:500;color:var(--muted);background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:1px 6px;flex-shrink:0}
  .svc-rstats{display:flex;align-items:center;gap:12px;font-size:11px;color:var(--text-2);white-space:nowrap;font-variant-numeric:tabular-nums}
  .svc-rstats strong{color:var(--text);font-weight:600}
  .tl-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(156px,1fr));gap:8px;padding:12px}
  .rcard{background:var(--surface-sub);border:1px solid var(--border);border-radius:8px;padding:9px 11px;text-align:left;cursor:pointer;transition:border-color .14s,background .14s}
  .rcard:hover{border-color:var(--muted);background:var(--surface-hover)}
  .rtop{display:flex;justify-content:space-between;align-items:baseline;gap:6px;font-size:12px}
  .rtop b{color:var(--text);font-weight:600;white-space:nowrap}
  .rper{font-size:10.5px;color:var(--muted);margin-top:2px}
  .rbar{display:flex;height:4px;border-radius:999px;background:var(--track);overflow:hidden;margin:8px 0 6px}
  .rfoot{display:flex;justify-content:space-between;font-size:10.5px;color:var(--muted);font-variant-numeric:tabular-nums}

  /* Tables */
  .twrap{overflow:auto}
  table{width:100%;border-collapse:collapse;font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}
  th,td{padding:8px 12px;border-bottom:1px solid var(--border-soft);text-align:right;color:var(--text)}
  th{background:var(--surface-sub);color:var(--text-2);font-weight:600;border-bottom:1px solid var(--border);position:sticky;top:0;z-index:1}
  tbody tr:hover{background:var(--surface-hover)}
  tbody tr.clickable{cursor:pointer}
  tr.group-row{background:var(--surface-group);cursor:pointer}
  tr.group-row:hover{background:var(--surface-hover)}
  .left{text-align:left}.center{text-align:center}
  .c-v{color:var(--valid)}.c-f{color:var(--false)}.c-r{color:var(--review)}.c-d{color:var(--dup)}.c-z{color:var(--zero)}.c-m{color:var(--muted)}
  .bold{font-weight:700}
  .rate-cell{display:inline-flex;align-items:center;gap:7px;justify-content:flex-end}
  .rate-bar{width:46px;height:5px;background:var(--track);border-radius:999px;overflow:hidden}
  .rate-bar>div{height:100%;border-radius:999px}
  .dim-bar-track{height:7px;width:100%;min-width:110px;border-radius:999px;background:var(--track);overflow:hidden}
  .dim-bar-fill{display:flex;height:100%;border-radius:999px;overflow:hidden}

  .svc-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1px;background:var(--border)}
  .svc-box{background:var(--surface);padding:14px 16px}
  .svc-box-hd{display:flex;flex-direction:column;gap:3px;font-size:12px;padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid var(--border-soft);cursor:help}
  .svc-box-top{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
  .svc-box-sub{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:10.5px;color:var(--muted);font-variant-numeric:tabular-nums}
  .mini-row{display:flex;align-items:center;gap:8px;width:100%;border:0;background:transparent;padding:4px 5px;border-radius:5px;cursor:pointer;text-align:left;font-size:11.5px;transition:background .1s}
  .mini-row:hover{background:var(--surface-hover)}
  .mini-rank{width:18px;font-weight:700;color:var(--muted);flex:0 0 18px}
  .mini-rank.top{color:var(--accent)}
  .mini-lbl{width:76px;flex:0 0 76px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text)}
  .mini-stat{width:112px;flex:0 0 112px;text-align:right;font-size:11px;color:var(--muted);white-space:nowrap;font-variant-numeric:tabular-nums}

  /* Reason Bars */
  .reason-list{display:flex;flex-direction:column;gap:9px}
  .reason-row{padding:3px 4px;border-radius:6px;transition:background .1s}
  .reason-row:hover{background:var(--surface-hover)}
  .reason-top{display:flex;justify-content:space-between;gap:8px;font-size:12px;margin-bottom:4px;color:var(--text-2)}
  .reason-track{height:7px;background:var(--track);border-radius:999px;overflow:hidden}
  .reason-track>div{height:100%;border-radius:999px}

  /* Service x Month Heatmap */
  .h-cell{border:0;width:100%;min-width:74px;border-radius:6px;padding:6px 8px;text-align:center;cursor:pointer;transition:opacity .12s;background:transparent;display:block}
  .h-cell:hover{opacity:0.82}
  .h-cell.empty{cursor:default;color:var(--zero)}
  .h-pct{font-size:12px;font-weight:700;color:var(--text)}
  .h-sub{font-size:10px;color:var(--text-2)}
  .heat-legend{display:flex;flex-wrap:wrap;gap:10px;font-size:11px;color:var(--muted)}
  .heat-legend span{display:inline-flex;align-items:center;gap:4px}
  .heat-legend i{display:inline-block;width:10px;height:10px;border-radius:2px}

  /* Filters */
  .filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  .inp,.sel{border:1px solid var(--input-border);background:var(--input-bg);color:var(--text);border-radius:7px;padding:6px 10px;font-size:12px}
  .sel option{background:var(--surface);color:var(--text)}
  .inp::placeholder{color:var(--muted)}
  .inp{min-width:210px;flex:1}
  .chk{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--text-2);cursor:pointer;user-select:none;white-space:nowrap}
  .ovr-tag{font-size:10px;color:var(--accent);font-weight:700;margin-left:4px}
  .key-link{color:var(--accent);text-decoration:none}
  .key-link:hover{text-decoration:underline}
  .empty-state{padding:32px 16px;text-align:center;font-size:12.5px;color:var(--muted)}

  .sort-pill{border:0;background:transparent;color:var(--muted);border-radius:5px;padding:3.5px 8px;font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap}
  .sort-pill:hover{color:var(--text);background:var(--surface-hover)}
  .sort-pill.active{background:var(--accent);color:#fff}
  .list-pager{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 16px;border-top:1px solid var(--border);background:var(--surface-sub);font-size:11.5px;color:var(--muted);flex-wrap:wrap}
  .list-pager-btns{display:inline-flex;align-items:center;gap:6px}
  .pager-btn{border:1px solid var(--border);background:var(--surface);color:var(--text);border-radius:6px;padding:4px 10px;font-size:11.5px;font-weight:600;cursor:pointer;transition:background .12s,border-color .12s}
  .pager-btn:hover:not(:disabled){background:var(--surface-hover);border-color:var(--input-border)}
  .pager-btn:disabled{opacity:0.35;cursor:not-allowed}

  .report-footer{max-width:1280px;margin:0 auto;padding:0 22px 40px;font-size:11.5px;color:var(--muted);display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;border-top:1px solid var(--border);padding-top:16px}

  /* Floating cursor-tracking tooltip */
  #jl-tip{position:fixed;z-index:9999;pointer-events:none;opacity:0;max-width:280px;background:var(--tip-bg);border:1px solid var(--tip-border);border-radius:8px;padding:8px 11px;font-size:11.5px;line-height:1.45;box-shadow:var(--tip-shadow);color:var(--tip-text)}
  #jl-tip.show{opacity:1}
  #jl-tip.rich{width:264px;max-width:264px;padding:8px 12px;backdrop-filter:blur(8px)}
  #jl-tip .t-hd{font-weight:700;color:var(--tip-text);padding-bottom:3px;margin-bottom:3px;border-bottom:1px solid var(--border-soft)}
  #jl-tip .t-ln{color:var(--tip-muted)}
  #jl-tip .t-rhd{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding-bottom:4px;margin-bottom:6px;border-bottom:1px solid var(--border-soft)}
  #jl-tip .t-rhd b{font-size:12px;font-weight:700;color:var(--tip-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #jl-tip .t-rhd span{font-size:11px;color:var(--muted);flex-shrink:0}
  #jl-tip .t-rows{display:flex;flex-direction:column;gap:4px;font-size:11px}
  #jl-tip .t-kv{display:flex;align-items:center;justify-content:space-between;gap:12px}
  #jl-tip .t-kv .k{color:var(--tip-muted)}
  #jl-tip .t-kv .v{font-weight:600;color:var(--tip-text);white-space:nowrap}
  #jl-tip .t-kv .v.c-v{color:var(--valid)}
  #jl-tip .t-kv .v.c-f{color:var(--false)}
  #jl-tip .t-foot{margin-top:4px;padding-top:4px;border-top:1px solid var(--border-soft);font-size:10.5px;color:var(--muted)}

  @media(max-width:960px){
    .hero-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
    .grid-12,.grid-57,.grid-2,.svc-grid{grid-template-columns:1fr}
  }
  @media print{
    :root,html.dark{
      color-scheme:light;
      --bg:#fff;--surface:#fff;--surface-sub:#f8f9fb;--surface-group:#f1f5f9;--surface-hover:#fff;
      --hero-glow:none;
      --border:#e2e8f0;--border-soft:#eef0f4;--text:#0f172a;--text-2:#334155;--muted:#64748b;--zero:#cbd5e1;
      --grid:#e5e7eb;--valid:#2f856d;--false:#b84a5e;--dup:#b07b3a;--unrep:#6e639e;--review:#b86b3a;--pending:#94a3b8;--rate:#335c85;
      --track:#e5e7eb;--h-good:rgba(47,133,109,0.12);--h-ok:rgba(51,92,133,0.10);--h-warn:rgba(176,123,58,0.11);--h-bad:rgba(184,74,94,0.11);
      --card-shadow:none;
    }
    body{background:#fff;color:#0f172a}
    .hero{padding:0 0 12px}
    .hero-in{box-shadow:none}
    .actions,.navstrip,#jl-tip,.seg-ctrl,.filters,#expandCtrl,.list-pager{display:none!important}
    .report-sec{break-inside:auto;margin-bottom:18px}
    .card,.kpi{break-inside:avoid}
    .chart-scroll,.twrap{overflow:visible!important}
    .bar-seg,.comp-seg,.h-cell{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  }
</style>
</head>
<body>
<header class="hero">
  <div class="hero-in">
    <div class="hero-top">
      <div>
        <div class="eyebrow mono" id="hdrMeta"></div>
        <h1>서비스 · QA 차수별 진성 · 가성 이슈 리포트</h1>
        <p class="hero-lead" id="heroLead"></p>
      </div>
      ${opts.includeThemeToggle || opts.includePrintButton ? `<div class="actions">
        ${opts.includeThemeToggle ? `<button type="button" class="abtn" id="themeBtn">${isDarkInit ? '라이트 모드' : '다크 모드'}</button>` : ''}
        ${opts.includePrintButton ? `<button type="button" class="abtn abtn-primary" id="printBtn">인쇄 / PDF</button>` : ''}
      </div>` : ''}
    </div>
    <div class="hero-kpis" id="kpiGrid"></div>
    <div class="comp-wrap" id="heroComp"></div>
  </div>
</header>

${clientOpts.navBar || clientOpts.serviceFilter ? `<nav class="navstrip" aria-label="리포트 섹션 이동">
  <div class="navstrip-in">
    ${clientOpts.navBar ? `<div class="jump-bar" id="jumpBar">
      ${visibleSections.map((s, idx) => `<a class="jump-link${idx === 0 ? ' active' : ''}" href="#${s.id}">${escHtml(s.navLabel)}</a>`).join('\n      ')}
    </div>` : ''}
    ${clientOpts.serviceFilter ? `<div class="svc-bar" id="svcBar"></div>` : ''}
  </div>
</nav>` : ''}

${visibleSections.length > 0 ? `<main class="main">

  ${opts.includeMonthly ? `<!-- MONTHLY TREND & FALSE REASONS -->
  <section class="report-sec" id="sec-monthly">
    <div class="sec-hd">
      <div class="sec-title-wrap">
        <span class="sec-num mono">${secNumMap.monthly}</span>
        <h2 class="sec-title">월별 진성 · 가성 이슈 추이 및 가성 주요 사유</h2>
      </div>
      <span class="sec-desc">${opts.includeIssueList ? '막대를 클릭하면 아래 이슈 목록이 해당 월로 필터됩니다.' : '월별 진성 · 가성 건수와 진성률 추이입니다.'}</span>
    </div>
    <div class="grid-12">
      <div class="card" style="display:flex;flex-direction:column">
        <div class="card-hd">
          <div>
            <span class="card-title">월별 진성 · 가성 이슈 추이</span>
            <div class="legend" id="monthLegend"></div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <div class="seg-ctrl" id="rateToggleMonth"></div>
            <div class="seg-ctrl" id="modeToggleMonth"></div>
          </div>
        </div>
        <div class="chart-scroll" id="monthChartWrap" style="margin-top:auto"></div>
      </div>
      <div class="card" style="display:flex;flex-direction:column">
        <div class="card-hd">
          <span class="card-title">가성 주요 사유</span>
          <span class="card-sub" id="reasonSub"></span>
        </div>
        <div id="reasonWrap" style="margin:auto 0"></div>
      </div>
    </div>
  </section>` : ''}

  ${opts.includeServices ? `<!-- SERVICE COMPARISON -->
  <section class="report-sec" id="sec-services">
    <div class="sec-hd">
      <div class="sec-title-wrap">
        <span class="sec-num mono">${secNumMap.services}</span>
        <h2 class="sec-title">서비스별 종합 비교</h2>
      </div>
      <span class="sec-desc">서비스 행이나 막대를 클릭하면 전체 리포트가 해당 서비스로 필터됩니다.</span>
    </div>
    <div class="grid-57">
      <div class="card" style="display:flex;flex-direction:column">
        <div class="card-hd">
          <span class="card-title">서비스별 진성 · 가성 이슈 분포</span>
          <span class="card-sub">클릭 시 필터</span>
        </div>
        <div id="svcChartWrap" style="margin:auto 0"></div>
      </div>
      <div class="card card-flush">
        <div class="card-hd-bar">
          <span class="card-title">서비스별 집계표</span>
          <span class="card-sub mono" id="svcTblMeta"></span>
        </div>
        <div class="twrap" id="svcTableWrap"></div>
      </div>
    </div>
  </section>` : ''}

  ${opts.includeRounds ? `<!-- QA ROUND TREND & CARDS -->
  <section class="report-sec" id="sec-rounds">
    <div class="sec-hd">
      <div class="sec-title-wrap">
        <span class="sec-num mono">${secNumMap.rounds}</span>
        <h2 class="sec-title">QA 차수별 추이 및 차수 목록</h2>
      </div>
      <span class="sec-desc" id="roundSecMeta">${opts.includeIssueList ? '차수 막대 또는 카드를 클릭하면 해당 차수 이슈를 바로 확인합니다.' : '서비스별 QA 차수 진행 추이와 요약 카드입니다.'}</span>
    </div>
    <div class="card" style="display:flex;flex-direction:column">
      <div class="card-hd">
        <div>
          <span class="card-title">QA 차수별 진성 · 가성 이슈 추이</span>
          <span class="card-sub" id="roundChartMeta"></span>
          <div class="legend" id="roundLegend"></div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <div class="seg-ctrl" id="rateToggleRound"></div>
          <div class="seg-ctrl" id="modeToggleRound"></div>
        </div>
      </div>
      <div class="chart-scroll" id="roundChartWrap" style="margin-top:auto"></div>
    </div>
    <div class="card card-flush">
      <div class="card-hd-bar">
        <span class="card-title">서비스별 QA 차수 목록</span>
        <span class="card-sub">${opts.includeIssueList ? '클릭 시 해당 차수 이슈 보기' : '차수별 진행 요약'}</span>
      </div>
      <div id="roundCardsWrap"></div>
    </div>
  </section>` : ''}

  ${opts.includeHeatmap ? `<!-- SERVICE x MONTH HEATMAP -->
  <section class="report-sec" id="sec-heatmap">
    <div class="sec-hd">
      <div class="sec-title-wrap">
        <span class="sec-num mono">${secNumMap.heatmap}</span>
        <h2 class="sec-title">서비스 × 월별 비교표</h2>
      </div>
      <span class="sec-desc">${opts.includeIssueList ? '칸 안의 분수는 (진성 건수 / 전체 건수)이며, 클릭 시 해당 서비스·월 이슈로 이동합니다.' : '칸 안의 분수는 (진성 건수 / 전체 건수)입니다.'}</span>
    </div>
    <div class="card">
      <div class="card-hd">
        <div class="heat-legend" id="heatLegend"></div>
        <div class="seg-ctrl" id="heatModeCtrl"></div>
      </div>
      <div id="heatNote" style="display:none;font-size:11px;color:var(--muted);padding:0 16px 8px"></div>
      <div class="twrap" id="heatWrap" style="border:1px solid var(--border);border-radius:8px"></div>
    </div>
  </section>` : ''}

  ${opts.includeBreakdown ? `<!-- BREAKDOWN DIMENSIONS -->
  <section class="report-sec" id="sec-breakdown">
    <div class="sec-hd">
      <div class="sec-title-wrap">
        <span class="sec-num mono">${secNumMap.breakdown}</span>
        <h2 class="sec-title">${effAssignee ? '보고자 · 우선순위 세부 집계' : '우선순위 · 유형 세부 집계'}</h2>
      </div>
      <span class="sec-desc">${opts.includeIssueList ? '행을 클릭하면 해당 조건의 이슈 목록으로 이동합니다.' : '유형·우선순위·구성 요소별 세부 집계입니다.'}</span>
    </div>
    <div class="card card-flush">
      <div class="card-hd-bar">
        <div class="seg-ctrl" id="dimTabs" style="flex-wrap:wrap"></div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <div class="seg-ctrl" id="dimScopeCtrl"></div>
          <div style="display:inline-flex;gap:3px" id="dimSortCtrl"></div>
        </div>
      </div>
      <div id="dimBody"></div>
    </div>
  </section>` : ''}

  ${opts.includeRoundTable ? `<!-- QA ROUND SUMMARY TABLE -->
  <section class="report-sec" id="sec-round-table">
    <div class="sec-hd">
      <div class="sec-title-wrap">
        <span class="sec-num mono">${secNumMap.roundTable}</span>
        <h2 class="sec-title">QA 차수별 종합 집계표</h2>
      </div>
      <span class="sec-desc">주말·공휴일을 제외한 WD(영업일) 기준 차수별 진성·가성 이슈 집계입니다.</span>
    </div>
    <div class="card card-flush">
      <div class="card-hd-bar">
        <div>
          <span class="card-title">차수별 상세 집계</span>
          <span class="card-sub mono" id="roundTblMeta"></span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <div class="seg-ctrl" id="roundGroupCtrl"></div>
          <div id="expandCtrl" style="display:inline-flex;gap:4px"></div>
        </div>
      </div>
      <div class="twrap" id="roundTableWrap"></div>
    </div>
  </section>` : ''}

  ${opts.includeIssueList ? `<!-- FULL ISSUE LIST -->
  <section class="report-sec" id="sec-list">
    <div class="sec-hd">
      <div class="sec-title-wrap">
        <span class="sec-num mono">${secNumMap.list}</span>
        <h2 class="sec-title">상세 이슈 목록</h2>
      </div>
      <span class="sec-desc">검색어와 필터로 개별 이슈의 분류 결과${effDecisionTrace ? '와 판정 근거' : ''}를 확인합니다.</span>
    </div>
    <div class="card" style="display:flex;flex-direction:column;gap:10px">
      <div class="seg-ctrl" id="listCatTabs" style="flex-wrap:wrap"></div>
      <div class="filters">
        <input class="inp" id="fltQ" type="text" placeholder="${[
          'Key',
          '제목',
          ...(effAssignee ? ['보고자'] : []),
          '우선순위',
          ...(effDecisionTrace ? ['근거'] : []),
        ].join(' · ')} 검색">
        <select class="sel" id="fltSvc"></select>
        <select class="sel" id="fltRnd" style="max-width:220px"></select>
        <select class="sel" id="fltMon"></select>
        <label class="chk" id="fltHiWrap"><input type="checkbox" id="fltHi">높음 이상만</label>
        <select class="sel" id="fltSize" aria-label="페이지당 표시 건수" style="padding:5px 8px;font-size:11.5px">
          <option value="50">50건씩</option>
          <option value="100" selected>100건씩</option>
          <option value="200">200건씩</option>
        </select>
        <span class="mono c-m" id="listCnt" style="margin-left:auto;font-size:11.5px"></span>
      </div>
    </div>
    <div class="card card-flush">
      <div class="twrap" style="max-height:620px" id="issueTableWrap"></div>
      <div class="list-pager" id="listPager" style="display:none"></div>
    </div>
  </section>` : ''}

</main>` : ''}

<footer class="report-footer">
  <span class="mono" id="ftrMeta"></span>
  <span>WETA JIRA · 브라우저 로컬 분석 리포트</span>
</footer>

<div id="jl-tip" role="tooltip" aria-hidden="true"></div>

<script>
(function(){
  const DATA=${safeJsonForScript(payload)};
  const OPTS=${safeJsonForScript(clientOpts)};
  const CAT_LABEL={valid:'진성 이슈',duplicate:'중복',not_bug:'이슈아님',unreproducible:'재현불가',review:'확인 필요',pending:'오픈이슈'};
  const FALSE_CATS=new Set(['duplicate','not_bug','unreproducible']);
  const CAT_COUNTS={all:DATA.issues.length,valid:0,false:0,duplicate:0,not_bug:0,unreproducible:0,review:0,pending:0};
  DATA.issues.forEach(i=>{
    if(i.cat==='valid')CAT_COUNTS.valid++;
    else if(i.cat==='duplicate'){CAT_COUNTS.duplicate++;CAT_COUNTS.false++;}
    else if(i.cat==='not_bug'){CAT_COUNTS.not_bug++;CAT_COUNTS.false++;}
    else if(i.cat==='unreproducible'){CAT_COUNTS.unreproducible++;CAT_COUNTS.false++;}
    else if(i.cat==='review')CAT_COUNTS.review++;
    else CAT_COUNTS.pending++;
    const parts=[i.key,i.sum,i.svc,i.rname,i.pri,i.type,i.lbl,i.comp];
    if(OPTS.assignee){parts.push(i.rep);}
    if(OPTS.statusRes){parts.push(i.st,i.res);}
    if(OPTS.decisionTrace){parts.push(i.trace);}
    i._q=parts.join(' ').toLowerCase();
  });

  const state={
    service:'__all__',
    barMode:${safeJsonForScript(opts.defaultBarMode)},
    rateMetric:'validRate',
    dim:${safeJsonForScript(effAssignee ? 'rep' : 'pri')},
    dimScope:'all',
    dimSort:'total',
    roundGroup:'service',
    expanded:{},
    heatMode:'validRate',
    listCat:'all',
    listQ:'',
    listSvc:'',
    listRnd:'',
    listMon:'',
    listHi:false,
    listPage:1,
    listPageSize:100,
  };
  const VALID_RATE_ALL_TIP='전체 진성률 = 진성 ÷ 전체 (오픈이슈·확인 필요 포함)';
  const VALID_RATE_DEC_TIP='확정 건 진성률 = 진성 ÷ (진성 + 가성). 오픈이슈·확인 필요 제외.';
  const FALSE_RATE_ALL_TIP='전체 가성률 = 가성 ÷ 전체 (오픈이슈·확인 필요 포함)';

  // Browser back/forward history sync for all tabs, filters, and section jumps
  let isPopping=false;
  const getActiveSec=()=>{
    const act=document.querySelector('.jump-link.active');
    const href=act?act.getAttribute('href'):'';
    if(href&&href.charAt(0)==='#')return href.slice(1);
    const first=document.querySelector('section.report-sec');
    return first?first.id:'';
  };
  const snapState=sec=>({
    service:state.service,barMode:state.barMode,rateMetric:state.rateMetric,dim:state.dim,dimScope:state.dimScope,
    dimSort:state.dimSort,roundGroup:state.roundGroup,heatMode:state.heatMode,
    listCat:state.listCat,listSvc:state.listSvc,listRnd:state.listRnd,listMon:state.listMon,
    listHi:state.listHi,listPage:state.listPage,listPageSize:state.listPageSize,sec:sec||getActiveSec()
  });
  const sameSnap=(a,b)=>Boolean(a&&b&&Object.keys(b).every(k=>a[k]===b[k]));
  function replaceHist(sec){
    try{
      const prev=window.history.state&&typeof window.history.state==='object'?window.history.state:{};
      const next=snapState(sec);
      if(sameSnap(prev.__wetaExport,next))return;
      window.history.replaceState({...prev,__wetaExport:next},'');
    }catch(_){}
  }
  function pushHist(sec){
    if(isPopping)return;
    try{
      const prev=window.history.state&&typeof window.history.state==='object'?window.history.state:{};
      const next=snapState(sec);
      if(sameSnap(prev.__wetaExport,next))return;
      window.history.pushState({...prev,__wetaExport:next},'');
    }catch(_){}
  }

  const el=(tag,attrs,children)=>{
    const node=document.createElement(tag);
    if(attrs){
      Object.keys(attrs).forEach(k=>{
        const v=attrs[k];
        if(v===null||v===undefined||v===false)return;
        if(k==='class')node.className=v;
        else if(k==='style')node.setAttribute('style',v);
        else if(k==='text')node.textContent=String(v);
        else if(k.startsWith('on')&&typeof v==='function')node.addEventListener(k.slice(2).toLowerCase(),v);
        else node.setAttribute(k,String(v));
      });
    }
    if(children){
      (Array.isArray(children)?children:[children]).forEach(c=>{
        if(c===null||c===undefined||c===false)return;
        node.appendChild(typeof c==='string'||typeof c==='number'?document.createTextNode(String(c)):c);
      });
    }
    return node;
  };
  const svgEl=(tag,attrs)=>{
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    if(attrs){
      Object.keys(attrs).forEach(k=>{
        if(attrs[k]!==null&&attrs[k]!==undefined)node.setAttribute(k,String(attrs[k]));
      });
    }
    return node;
  };

  const rnd1=n=>Math.round(n*10)/10;
  const pct=(n,tot)=>tot>0?rnd1((n/tot)*100):0;
  const isDark=()=>document.documentElement.classList.contains('dark');
  const getColors=()=>isDark()
    ?{valid:'#4fa88d',falseTotal:'#c96e7d',duplicate:'#c49a5c',not_bug:'#c96e7d',unreproducible:'#9187b8',review:'#c9885c',pending:'#64748b',rate:'#6d9bc4',axis:'#8f99a8',grid:'#202736',stroke:'#151921',txt:'#eceff4',darkTxt:'#0f1217'}
    :{valid:'#2f856d',falseTotal:'#b84a5e',duplicate:'#b07b3a',not_bug:'#b84a5e',unreproducible:'#6e639e',review:'#b86b3a',pending:'#8a96a8',rate:'#335c85',axis:'#56657a',grid:'#dce3ec',stroke:'#f6f8fb',txt:'#18202c',darkTxt:'#fcfdff'};
  const rateColor=r=>r>=75?'var(--valid)':r>=55?'var(--accent)':r>=35?'var(--dup)':'var(--false)';

  const priRank=lbl=>{
    const s=(lbl||'').trim().toLowerCase();
    if(!s||s==='(미지정)')return 999;
    const groups=[
      ['highest','blocker','매우 높음','최상','긴급','p0'],
      ['critical','심각','치명','p1'],
      ['high','major','높음','상','p2'],
      ['medium','normal','보통','중간','중','p3'],
      ['low','minor','낮음','하','p4'],
      ['lowest','trivial','매우 낮음','최하','p5'],
    ];
    for(let i=0;i<groups.length;i++){
      if(groups[i].some(t=>s===t))return i;
    }
    const subMatches=[];
    groups.forEach((tokens,idx)=>{
      tokens.forEach(t=>{if(t.length>1)subMatches.push({t,idx});});
    });
    subMatches.sort((a,b)=>b.t.length-a.t.length);
    for(const item of subMatches){
      if(s.includes(item.t))return item.idx;
    }
    return 100;
  };
  const median=arr=>{
    if(!arr.length)return null;
    const s=[...arr].sort((a,b)=>a-b);
    const m=Math.floor(s.length/2);
    return s.length%2===1?rnd1(s[m]):rnd1((s[m-1]+s[m])/2);
  };

  function getScoped(){
    const issues=state.service==='__all__'?DATA.issues:DATA.issues.filter(i=>i.svc===state.service);
    const rounds=state.service==='__all__'?DATA.rounds:DATA.rounds.filter(r=>r.service===state.service);
    let valid=0,duplicate=0,not_bug=0,unreproducible=0,review=0,pending=0,highValid=0,highOpen=0,hasPri=false;
    const leads=[];
    for(const it of issues){
      if(it.cat==='valid')valid++;
      else if(it.cat==='duplicate')duplicate++;
      else if(it.cat==='not_bug')not_bug++;
      else if(it.cat==='unreproducible')unreproducible++;
      else if(it.cat==='review')review++;
      else pending++;
      if(it.pri){
        hasPri=true;
        if(it.hi){
          if(it.cat==='valid')highValid++;
          if(it.cat==='review'||it.cat==='pending')highOpen++;
        }
      }
      if(it.lt!==null&&it.lt!==undefined)leads.push(it.lt);
    }
    const total=issues.length;
    const falseTotal=duplicate+not_bug+unreproducible;
    const bDays=rounds.reduce((a,r)=>a+Math.max(0,r.businessDays),0);
    const reasonMap=new Map();
    for(const it of issues){
      if(it.reason){
        const prev=reasonMap.get(it.reason);
        if(prev)prev.count++;else reasonMap.set(it.reason,{cat:it.cat,count:1});
      }
    }
    const reasons=[...reasonMap.entries()].map(([name,info])=>({name,cat:info.cat,count:info.count,pct:pct(info.count,falseTotal)})).sort((a,b)=>b.count-a.count);
    const topFalse=[{l:'중복',c:duplicate},{l:'이슈아님',c:not_bug},{l:'재현불가',c:unreproducible}].sort((a,b)=>b.c-a.c)[0];

    const monBuckets=new Map();
    DATA.months.forEach(m=>monBuckets.set(m,{v:0,d:0,n:0,u:0,rv:0,pd:0,tot:0}));
    for(const it of issues){
      const b=monBuckets.get(it.mon);
      if(!b)continue;
      b.tot++;
      if(it.cat==='valid')b.v++;
      else if(it.cat==='duplicate')b.d++;
      else if(it.cat==='not_bug')b.n++;
      else if(it.cat==='unreproducible')b.u++;
      else if(it.cat==='review')b.rv++;
      else b.pd++;
    }
    const monthly=DATA.months.map(m=>{
      const b=monBuckets.get(m);
      const ft=b.d+b.n+b.u;
      return {label:Number(m.slice(5))+'월',fullLabel:m.slice(0,4)+'년 '+Number(m.slice(5))+'월',sub:'',month:m,total:b.tot,valid:b.v,falseTotal:ft,duplicate:b.d,not_bug:b.n,unreproducible:b.u,review:b.rv,pending:b.pd,validRate:pct(b.v,b.tot),decidedValidRate:pct(b.v,b.v+ft)};
    });

    return {
      issues,rounds,total,valid,duplicate,not_bug,unreproducible,falseTotal,review,pending,
      validRate:pct(valid,total),decidedValidRate:pct(valid,valid+falseTotal),falseRate:pct(falseTotal,total),
      hasPri,highValid,highOpen,
      leadAvg:leads.length?rnd1(leads.reduce((a,b)=>a+b,0)/leads.length):null,
      leadMed:median(leads),
      leadMax:leads.length?Math.max(...leads):null,
      bDays,perDay:bDays>0?rnd1(total/bDays):null,
      topFalse:topFalse&&topFalse.c>0?{label:topFalse.l,count:topFalse.c,pct:pct(topFalse.c,falseTotal)}:null,
      reasons,monthly
    };
  }

  function jumpToList(opts){
    if(!OPTS.issueList)return;
    state.listSvc=opts.svc||'';
    state.listMon=opts.mon||'';
    state.listRnd=opts.rnd||'';
    state.listCat=opts.cat||'all';
    state.listQ=opts.q||'';
    state.listHi=Boolean(opts.hi);
    state.listPage=1;
    renderList();
    pushHist('sec-list');
    const sec=document.getElementById('sec-list');
    if(sec)sec.scrollIntoView({behavior:'smooth',block:'start'});
  }

  function buildDualAxisSvg(items,opts){
    const c=getColors();
    const isSimple=state.barMode==='simple';
    const H=opts.height||256;
    const padL=36,padR=40,padT=22,padB=opts.rotate?54:32;
    const plotH=H-padT-padB;
    const slotW=opts.slotW||44;
    const minW=opts.minW||560;
    const W=Math.max(minW,padL+padR+items.length*slotW);
    const plotW=W-padL-padR;
    const stepX=items.length?plotW/items.length:plotW;
    const barW=Math.min(opts.maxBarW||34,Math.max(14,stepX*0.62));
    const maxVal=Math.max(1,...items.map(d=>d.total));
    const niceMax=Math.max(2,Math.ceil(maxVal*1.12/2)*2);
    const yLeft=v=>padT+plotH-(v/niceMax)*plotH;
    const yRight=r=>padT+plotH-(Math.min(100,Math.max(0,r))/100)*plotH;

    const svg=svgEl('svg',{width:W,height:H,viewBox:'0 0 '+W+' '+H,class:'chart-svg',style:'min-width:'+W+'px;width:'+(opts.stretch?'100%':W+'px')});

    const ticks=4;
    for(let i=0;i<=ticks;i++){
      const frac=i/ticks;
      const y=padT+plotH*(1-frac);
      const line=svgEl('line',{x1:padL,x2:W-padR,y1:y,y2:y,stroke:c.grid,'stroke-width':1,'stroke-dasharray':i===0?'':'3 3'});
      svg.appendChild(line);
      const lTxt=svgEl('text',{x:padL-7,y:y+3.5,'text-anchor':'end',fill:c.axis,'font-size':10.5,'font-family':'IBM Plex Mono, Pretendard Variable, Pretendard, ui-monospace, monospace'});
      lTxt.textContent=String(Math.round(niceMax*frac));
      svg.appendChild(lTxt);
      if(i===0||i===2||i===4){
        const rTxt=svgEl('text',{x:W-padR+6,y:y+3.5,'text-anchor':'start',fill:c.rate,'font-size':10.5,'font-family':'IBM Plex Mono, Pretendard Variable, Pretendard, ui-monospace, monospace'});
        rTxt.textContent=(frac*100)+'%';
        svg.appendChild(rTxt);
      }
    }

    const keys=isSimple
      ?[{k:'valid',l:'진성 이슈',col:c.valid},{k:'falseTotal',l:'가성 이슈',col:c.falseTotal},{k:'review',l:'확인 필요',col:c.review},{k:'pending',l:'오픈이슈',col:c.pending}]
      :[{k:'valid',l:'진성 이슈',col:c.valid},{k:'duplicate',l:'중복',col:c.duplicate},{k:'not_bug',l:'이슈아님',col:c.not_bug},{k:'unreproducible',l:'재현불가',col:c.unreproducible},{k:'review',l:'확인 필요',col:c.review},{k:'pending',l:'오픈이슈',col:c.pending}];

    const pts=[];
    items.forEach((d,idx)=>{
      const cx=padL+stepX*idx+stepX/2;
      const tipLines=[
        d.fullLabel||d.label,
        ...(d.sub?[d.sub]:[]),
        '전체 '+d.total+'건 · 진성률(전체 대비) '+d.validRate+'% · 진성률(확정 건 기준) '+d.decidedValidRate+'%',
        '진성 이슈 '+d.valid+' · 가성 이슈 '+d.falseTotal+' (중복 '+d.duplicate+' / 이슈아님 '+d.not_bug+' / 재현불가 '+d.unreproducible+')',
        ...((d.review||d.pending)?['확인 필요 '+d.review+' · 오픈이슈 '+d.pending]:[])
      ];
      const hit=svgEl('rect',{x:padL+stepX*idx+1,y:padT,width:Math.max(4,stepX-2),height:plotH,rx:4,class:'bar-col-hit','data-tip':tipLines.join('\\n')});
      if(opts.onClick)hit.addEventListener('click',()=>opts.onClick(d));
      svg.appendChild(hit);

      let acc=0;
      keys.forEach(s=>{
        const val=d[s.k]||0;
        if(val<=0)return;
        const y0=yLeft(acc);
        const y1=yLeft(acc+val);
        const h=Math.max(1.5,y0-y1);
        const segTip=[
          d.fullLabel||d.label,
          s.l+': '+val+'건 ('+pct(val,d.total)+'%)',
          '진성률(전체 대비) '+d.validRate+'% · 확정 건 기준 '+d.decidedValidRate+'%'
        ].join('\\n');
        const rect=svgEl('rect',{x:cx-barW/2,y:y1,width:barW,height:h,rx:1.5,fill:s.col,stroke:c.stroke,'stroke-width':0.9,class:'bar-seg','data-tip':segTip});
        if(opts.onClick)rect.addEventListener('click',()=>opts.onClick(d));
        svg.appendChild(rect);
        if(h>=15&&barW>=20){
          const txtFill=s.k==='pending'?'#ffffff':c.darkTxt;
          const txt=svgEl('text',{x:cx,y:y1+h/2+3.5,'text-anchor':'middle',fill:txtFill,'font-size':9.5,'font-weight':700,'font-family':'IBM Plex Mono, Pretendard Variable, Pretendard, ui-monospace, monospace','pointer-events':'none'});
          txt.textContent=String(val);
          svg.appendChild(txt);
        }
        acc+=val;
      });

      if(d.total>0){
        const topY=yLeft(d.total)-5;
        const tLbl=svgEl('text',{x:cx,y:Math.max(11,topY),'text-anchor':'middle',fill:c.axis,'font-size':9.5,'font-weight':600,'font-family':'IBM Plex Mono, Pretendard Variable, Pretendard, ui-monospace, monospace','pointer-events':'none'});
        tLbl.textContent=String(d.total);
        svg.appendChild(tLbl);
      }

      const xY=padT+plotH+14;
      const xLbl=svgEl('text',{
        x:cx,y:xY,
        'text-anchor':opts.rotate?'end':'middle',
        fill:c.axis,'font-size':opts.rotate?9.5:11,
        transform:opts.rotate?'rotate(-32 '+cx+' '+xY+')':null
      });
      xLbl.textContent=d.label;
      svg.appendChild(xLbl);

      const rateVal=state.rateMetric==='decidedValidRate'?d.decidedValidRate:d.validRate;
      pts.push({x:cx,y:yRight(rateVal),d});
    });

    if(pts.length>1){
      const poly=svgEl('polyline',{points:pts.map(p=>p.x.toFixed(1)+','+p.y.toFixed(1)).join(' '),fill:'none',stroke:c.rate,'stroke-width':2,'stroke-linejoin':'round','stroke-linecap':'round','pointer-events':'none'});
      svg.appendChild(poly);
    }
    pts.forEach(p=>{
      const dot=svgEl('circle',{cx:p.x,cy:p.y,r:3,fill:c.rate,stroke:c.stroke,'stroke-width':1.2,style:'cursor:pointer','data-tip':(p.d.fullLabel||p.d.label)+'\\n진성률(전체 대비) '+p.d.validRate+'% ('+p.d.valid+'/'+p.d.total+'건)\\n진성률(확정 건 기준) '+p.d.decidedValidRate+'% ('+p.d.valid+'/'+(p.d.valid+p.d.falseTotal)+'건)'});
      if(opts.onClick)dot.addEventListener('click',()=>opts.onClick(p.d));
      svg.appendChild(dot);
    });

    return svg;
  }

  function buildLegend(sc,withRate){
    const c=getColors();
    const items=state.barMode==='simple'
      ?[{l:'진성 이슈',v:sc.valid,col:c.valid},{l:'가성 이슈',v:sc.falseTotal,col:c.falseTotal}]
      :[{l:'진성 이슈',v:sc.valid,col:c.valid},{l:'중복',v:sc.duplicate,col:c.duplicate},{l:'이슈아님',v:sc.not_bug,col:c.not_bug},{l:'재현불가',v:sc.unreproducible,col:c.unreproducible}];
    if(sc.review>0)items.push({l:'확인 필요',v:sc.review,col:c.review});
    if(sc.pending>0)items.push({l:'오픈이슈',v:sc.pending,col:c.pending});
    const frag=document.createDocumentFragment();
    items.forEach(it=>{
      frag.appendChild(el('span',{class:'leg-item',style:'cursor:default'},[
        el('i',{class:'sw',style:'background:'+it.col}),
        it.l+' ',
        el('strong',{class:'mono',style:'color:var(--text)',text:it.v})
      ]));
    });
    if(withRate){
      const isDec=state.rateMetric==='decidedValidRate';
      frag.appendChild(el('span',{class:'leg-item',style:'cursor:default',title:isDec?VALID_RATE_DEC_TIP:VALID_RATE_ALL_TIP},[
        el('i',{class:'sw-line'}),isDec?'진성률(확정 건 기준)':'진성률(전체 대비)'
      ]));
    }
    return frag;
  }

  function renderRateToggle(container){
    if(!container)return;
    container.textContent='';
    [{id:'validRate',l:'전체 기준',t:VALID_RATE_ALL_TIP},{id:'decidedValidRate',l:'확정 건 기준',t:VALID_RATE_DEC_TIP}].forEach(opt=>{
      container.appendChild(el('button',{type:'button',class:'seg-btn'+(state.rateMetric===opt.id?' active':''),title:opt.t,text:opt.l,onClick:()=>{state.rateMetric=opt.id;renderMonthlySection(getScoped());renderRoundsSection(getScoped());pushHist();}}));
    });
  }

  function renderModeToggle(container){
    container.textContent='';
    [{id:'simple',l:'3색'},{id:'detail',l:'6색'}].forEach(opt=>{
      container.appendChild(el('button',{type:'button',class:'seg-btn'+(state.barMode===opt.id?' active':''),text:opt.l,onClick:()=>{state.barMode=opt.id;renderMonthlySection(getScoped());renderRoundsSection(getScoped());renderServicesSection();pushHist();}}));
    });
  }

  function renderHeader(sc){
    const scopeLabel=state.service==='__all__'?'전체 서비스 통합':state.service;
    const metaTxt='WETA JIRA · '+DATA.meta.fromMonth+' ~ '+DATA.meta.toMonth+' · 생성 '+DATA.meta.generatedAt+' · '+scopeLabel;
    document.getElementById('hdrMeta').textContent=metaTxt;
    document.getElementById('ftrMeta').textContent='생성 '+DATA.meta.generatedAt+' · 분석 기간 '+DATA.meta.fromMonth+' ~ '+DATA.meta.toMonth;

    const lead=document.getElementById('heroLead');
    lead.textContent='';
    const addB=txt=>lead.appendChild(el('b',{text:txt}));
    lead.appendChild(document.createTextNode(DATA.meta.fromMonth+' ~ '+DATA.meta.toMonth+' 기간 '));
    if(state.service==='__all__'){addB(DATA.services.length+'개 서비스');lead.appendChild(document.createTextNode('에서 '));}
    else{addB(state.service);lead.appendChild(document.createTextNode(' 서비스에서 '));}
    addB(sc.rounds.length+'개 QA 차수');
    lead.appendChild(document.createTextNode('를 진행했고, 전체 '));
    addB(sc.total.toLocaleString()+'건');
    lead.appendChild(document.createTextNode(' 중 진성 이슈는 '));
    addB(sc.valid.toLocaleString()+'건(전체 진성률 '+sc.validRate+'% · 확정 건 진성률 '+sc.decidedValidRate+'%)');
    lead.appendChild(document.createTextNode(', 가성 이슈는 '));
    addB(sc.falseTotal.toLocaleString()+'건(전체의 '+sc.falseRate+'%)');
    lead.appendChild(document.createTextNode(', 오픈이슈는 '));
    addB(sc.pending.toLocaleString()+'건');
    lead.appendChild(document.createTextNode('입니다.'));

    const sb=document.getElementById('svcBar');
    if(sb){
      sb.textContent='';
      sb.appendChild(el('button',{type:'button',class:'svc-chip'+(state.service==='__all__'?' active':''),text:'전체',onClick:()=>{state.service='__all__';renderAll();pushHist();}}));
      DATA.services.forEach(svc=>{
        sb.appendChild(el('button',{type:'button',class:'svc-chip'+(state.service===svc?' svc-active':''),text:svc,onClick:()=>{state.service=svc;renderAll();pushHist();}}));
      });
    }
  }

  function renderKpis(sc){
    const grid=document.getElementById('kpiGrid');
    const comp=document.getElementById('heroComp');
    grid.textContent='';
    comp.textContent='';
    const svcArg=state.service==='__all__'?'':state.service;
    const kpiTag=OPTS.issueList?'button':'div';
    const kpiCls=OPTS.issueList?'kpi':'kpi static';
    const kpiClick=cat=>OPTS.issueList?(()=>jumpToList({svc:svcArg,cat})):null;

    grid.appendChild(el(kpiTag,{type:OPTS.issueList?'button':null,class:kpiCls,onClick:kpiClick('all')},[
      el('div',{class:'kpi-lbl',text:'전체 이슈 · 차수'}),
      el('div',{class:'kpi-val'},[el('strong',{class:'mono',text:sc.total.toLocaleString()}),el('span',{class:'mono',text:sc.rounds.length+'개 차수'})])
    ]));

    const decExcl=(sc.pending+sc.review>0)?' (오픈·확인 제외)':'';
    const vSub=(sc.hasPri?('높음 이상 '+sc.highValid+'건'+(sc.highOpen>0?' · 남은 '+sc.highOpen+'건':'')+' · '):'')+'확정 건 진성률 '+sc.decidedValidRate+'%'+decExcl;
    grid.appendChild(el(kpiTag,{type:OPTS.issueList?'button':null,class:kpiCls,title:VALID_RATE_ALL_TIP+' / '+VALID_RATE_DEC_TIP,onClick:kpiClick('valid')},[
      el('div',{class:'kpi-lbl v',text:'진성 이슈'}),
      el('div',{class:'kpi-val'},[el('strong',{class:'mono v',text:sc.valid.toLocaleString()}),el('span',{class:'mono',text:'전체의 '+sc.validRate+'%'})]),
      el('div',{class:'kpi-sub tnum',text:vSub})
    ]));

    const fSub=sc.topFalse?('최다: '+sc.topFalse.label+' '+sc.topFalse.pct+'%'):'';
    grid.appendChild(el(kpiTag,{type:OPTS.issueList?'button':null,class:kpiCls,title:FALSE_RATE_ALL_TIP,onClick:kpiClick('false')},[
      el('div',{class:'kpi-lbl f',text:'가성 이슈'}),
      el('div',{class:'kpi-val'},[el('strong',{class:'mono f',text:sc.falseTotal.toLocaleString()}),el('span',{class:'mono',text:'전체의 '+sc.falseRate+'%'})]),
      fSub?el('div',{class:'kpi-sub tnum',text:fSub}):null
    ]));

    grid.appendChild(el(kpiTag,{type:OPTS.issueList?'button':null,class:kpiCls,onClick:kpiClick('review')},[
      el('div',{class:'kpi-lbl r',text:'확인 필요 · 오픈이슈'}),
      el('div',{class:'kpi-val'},[el('strong',{class:'mono r',text:sc.review.toLocaleString()}),el('span',{class:'tnum',text:'오픈이슈 '+sc.pending})])
    ]));

    const avgPerRnd=sc.rounds.length>0?rnd1(sc.total/sc.rounds.length):null;
    const avgValPerRnd=sc.rounds.length>0?rnd1(sc.valid/sc.rounds.length):null;
    if(sc.leadAvg!==null){
      grid.appendChild(el('div',{class:'kpi static'},[
        el('div',{class:'kpi-lbl',text:'평균 처리일'}),
        el('div',{class:'kpi-val'},[
          el('strong',{class:'mono',text:sc.leadAvg+'일'}),
          sc.perDay!==null?el('span',{class:'mono',text:'하루 '+sc.perDay+'건'}):null
        ]),
        sc.leadMed!==null?el('div',{class:'kpi-sub tnum',text:'중앙 '+sc.leadMed+'일 · 최장 '+sc.leadMax+'일'}):null
      ]));
    }else{
      grid.appendChild(el('div',{class:'kpi static'},[
        el('div',{class:'kpi-lbl',text:'QA 투입 · 일평균'}),
        el('div',{class:'kpi-val'},[
          el('strong',{class:'mono',text:sc.perDay!==null?(sc.perDay+'건/일'):(avgPerRnd!==null?(avgPerRnd+'건'):'—')}),
          sc.bDays>0?el('span',{class:'mono',text:'총 WD '+sc.bDays+'일'}):null
        ]),
        avgPerRnd!==null?el('div',{class:'kpi-sub tnum',text:'차수당 평균 '+avgPerRnd+'건 (진성 '+avgValPerRnd+'건)'}):null
      ]));
    }

    if(sc.total>0){
      const c=getColors();
      const segs=[
        {l:'진성 이슈',cat:'valid',v:sc.valid,col:c.valid},
        {l:'중복',cat:'duplicate',v:sc.duplicate,col:c.duplicate},
        {l:'이슈아님',cat:'not_bug',v:sc.not_bug,col:c.falseTotal},
        {l:'재현불가',cat:'unreproducible',v:sc.unreproducible,col:c.unreproducible},
        {l:'확인 필요',cat:'review',v:sc.review,col:c.review},
        {l:'오픈이슈',cat:'pending',v:sc.pending,col:c.pending},
      ].filter(x=>x.v>0);
      const bar=el('div',{class:'comp-bar'});
      const leg=el('div',{class:'legend'});
      segs.forEach(s=>{
        const p=pct(s.v,sc.total);
        bar.appendChild(el('div',{class:'comp-seg',style:'width:'+p+'%;background:'+s.col+(OPTS.issueList?'':';cursor:default'),'data-tip':s.l+'\\n'+s.v+'건 ('+p+'%)\\n전체 '+sc.total+'건 기준',onClick:OPTS.issueList?(()=>jumpToList({svc:svcArg,cat:s.cat})):null}));
        leg.appendChild(el(OPTS.issueList?'button':'span',{type:OPTS.issueList?'button':null,class:'leg-item',style:OPTS.issueList?null:'cursor:default',onClick:OPTS.issueList?(()=>jumpToList({svc:svcArg,cat:s.cat})):null},[
          el('i',{class:'sw',style:'background:'+s.col}),s.l+' ',el('strong',{class:'mono',text:s.v+'건'}),' ('+p+'%)'
        ]));
      });
      comp.appendChild(bar);
      comp.appendChild(leg);
    }
  }

  function renderMonthlySection(sc){
    if(!OPTS.monthly||!document.getElementById('modeToggleMonth'))return;
    renderRateToggle(document.getElementById('rateToggleMonth'));
    renderModeToggle(document.getElementById('modeToggleMonth'));
    const ml=document.getElementById('monthLegend');
    ml.textContent='';ml.appendChild(buildLegend(sc,true));
    const mw=document.getElementById('monthChartWrap');mw.textContent='';
    if(sc.monthly.length===0){
      mw.appendChild(el('div',{class:'empty-state',text:'월별 데이터가 없습니다.'}));
    }else{
      mw.appendChild(buildDualAxisSvg(sc.monthly,{
        height:256,slotW:64,minW:460,maxBarW:44,rotate:false,stretch:true,
        onClick:d=>jumpToList({svc:state.service==='__all__'?'':state.service,mon:d.month})
      }));
    }

    document.getElementById('reasonSub').textContent=sc.falseTotal>0?('가성 '+sc.falseTotal+'건 기준'):'';
    const rsw=document.getElementById('reasonWrap');rsw.textContent='';
    if(!sc.reasons.length){
      rsw.appendChild(el('div',{class:'empty-state',text:'분류된 가성 이슈가 없습니다.'}));
    }else{
      const list=el('div',{class:'reason-list'});
      sc.reasons.slice(0,6).forEach(r=>{
        const col=r.cat==='duplicate'?'var(--dup)':r.cat==='unreproducible'?'var(--unrep)':'var(--false)';
        list.appendChild(el('div',{class:'reason-row','data-tip':r.name+'\\n'+r.count+'건 (가성 전체 '+sc.falseTotal+'건 중 '+r.pct+'%)'},[
          el('div',{class:'reason-top'},[el('span',{text:r.name,style:'overflow:hidden;text-overflow:ellipsis;white-space:nowrap'}),el('span',{class:'mono'},[el('strong',{style:'color:var(--text)',text:r.count+'건'}),' · '+r.pct+'%'])]),
          el('div',{class:'reason-track'},[el('div',{style:'width:'+Math.max(4,r.pct)+'%;background:'+col})])
        ]));
      });
      rsw.appendChild(list);
    }
  }

  function renderServicesSection(){
    if(!OPTS.services||!document.getElementById('svcChartWrap'))return;
    const c=getColors();
    const svcAgg=DATA.services.map(svc=>{
      const sl=DATA.issues.filter(i=>i.svc===svc);
      const rds=DATA.rounds.filter(r=>r.service===svc).length;
      const v=sl.filter(i=>i.cat==='valid').length;
      const d=sl.filter(i=>i.cat==='duplicate').length;
      const n=sl.filter(i=>i.cat==='not_bug').length;
      const u=sl.filter(i=>i.cat==='unreproducible').length;
      const rv=sl.filter(i=>i.cat==='review').length;
      const pd=sl.filter(i=>i.cat==='pending').length;
      return {svc,rounds:rds,total:sl.length,valid:v,falseTotal:d+n+u,duplicate:d,not_bug:n,unreproducible:u,review:rv,pending:pd,validRate:pct(v,sl.length),decidedValidRate:pct(v,v+d+n+u),crit:DATA.serviceCriteria[svc]||''};
    }).filter(x=>x.total>0).sort((a,b)=>b.total-a.total||a.svc.localeCompare(b.svc,'ko'));

    const sw=document.getElementById('svcChartWrap');sw.textContent='';
    const maxSvc=Math.max(1,...svcAgg.map(x=>x.total));
    const list=el('div',{class:'sbar-list'});
    svcAgg.forEach(s=>{
      const track=el('div',{class:'sbar-track'});
      const segs=state.barMode==='simple'
        ?[{l:'진성 이슈',v:s.valid,col:c.valid},{l:'가성 이슈',v:s.falseTotal,col:c.falseTotal},{l:'확인 필요',v:s.review,col:c.review},{l:'오픈이슈',v:s.pending,col:c.pending}]
        :[{l:'진성 이슈',v:s.valid,col:c.valid},{l:'중복',v:s.duplicate,col:c.duplicate},{l:'이슈아님',v:s.not_bug,col:c.falseTotal},{l:'재현불가',v:s.unreproducible,col:c.unreproducible},{l:'확인 필요',v:s.review,col:c.review},{l:'오픈이슈',v:s.pending,col:c.pending}];
      segs.forEach(sg=>{
        if(sg.v<=0)return;
        track.appendChild(el('div',{class:'sbar-seg',style:'width:'+(sg.v/maxSvc*100).toFixed(1)+'%;background:'+sg.col,'data-tip':s.svc+'\\n'+sg.l+': '+sg.v+'건 ('+pct(sg.v,s.total)+'%)\\n전체 진성률 '+s.validRate+'% · 확정 건 진성률 '+s.decidedValidRate+'%'}));
      });
      const rowTip=s.svc+'\\n전체 '+s.total+'건 = 진성 '+s.valid+' · 가성 '+s.falseTotal+(s.review?' · 확인 필요 '+s.review:'')+(s.pending?' · 오픈이슈 '+s.pending:'')+'\\n전체 진성률 '+s.validRate+'% (진성 ÷ 전체)\\n확정 건 진성률 '+s.decidedValidRate+'% (진성 ÷ (진성+가성))';
      const row=el('div',{class:'sbar-row'+(state.service===s.svc?' selected':''),'data-tip':rowTip,onClick:()=>{state.service=state.service===s.svc?'__all__':s.svc;renderAll();pushHist('sec-services');}},[
        el('div',{class:'sbar-name',text:s.svc}),
        track,
        el('div',{class:'sbar-val mono'},[el('strong',{style:'color:var(--text)',text:s.total+'건'}),' · 진성 ',el('span',{style:'color:'+rateColor(s.validRate)+';font-weight:700',text:s.validRate+'%'})])
      ]);
      list.appendChild(row);
    });
    sw.appendChild(list);

    document.getElementById('svcTblMeta').textContent=svcAgg.length+'개 서비스';
    const stw=document.getElementById('svcTableWrap');stw.textContent='';
    const tbl=el('table');
    const htr=el('tr');
    ['서비스','차수','전체','진성','가성','중복','이슈아님','재현불가','오픈이슈','진성률(전체 대비)','진성률(확정 건 기준)'].forEach((h,idx)=>{
      const tip=idx===9?VALID_RATE_ALL_TIP:idx===10?VALID_RATE_DEC_TIP:null;
      htr.appendChild(el('th',{class:idx===0?'left':idx===3?'c-v':idx===4?'c-f':'',title:tip,text:h}));
    });
    tbl.appendChild(el('thead',null,[htr]));
    const tb=el('tbody');
    const numTd=(n,cls)=>el('td',{class:'mono '+(n>0?cls:'c-z'),text:n});
    svcAgg.forEach(s=>{
      const tr=el('tr',{class:'clickable',style:state.service===s.svc?'background:var(--accent-soft)':'',onClick:()=>{state.service=state.service===s.svc?'__all__':s.svc;renderAll();pushHist('sec-services');}});
      tr.appendChild(el('td',{class:'left bold',text:s.svc}));
      tr.appendChild(el('td',{class:'mono c-m',text:s.rounds+'차'}));
      tr.appendChild(el('td',{class:'mono bold',text:s.total}));
      tr.appendChild(numTd(s.valid,'c-v bold'));
      tr.appendChild(numTd(s.falseTotal,'c-f bold'));
      tr.appendChild(numTd(s.duplicate,'c-d'));
      tr.appendChild(numTd(s.not_bug,''));
      tr.appendChild(numTd(s.unreproducible,''));
      tr.appendChild(numTd(s.pending,'c-m'));
      tr.appendChild(el('td',null,[el('div',{class:'rate-cell'},[
        el('div',{class:'rate-bar'},[el('div',{style:'width:'+s.validRate+'%;background:'+rateColor(s.validRate)})]),
        el('strong',{class:'mono',style:'min-width:38px;color:'+rateColor(s.validRate),text:s.validRate+'%'})
      ])]));
      tr.appendChild(el('td',{class:'mono bold',style:'color:'+rateColor(s.decidedValidRate),text:s.decidedValidRate+'%'}));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    stw.appendChild(tbl);
  }

  function renderRoundsSection(sc){
    if(!OPTS.rounds||!document.getElementById('modeToggleRound'))return;
    renderRateToggle(document.getElementById('rateToggleRound'));
    renderModeToggle(document.getElementById('modeToggleRound'));
    const rl=document.getElementById('roundLegend');
    rl.textContent='';rl.appendChild(buildLegend(sc,true));
    document.getElementById('roundChartMeta').textContent=sc.rounds.length+'개 차수';

    const rw=document.getElementById('roundChartWrap');rw.textContent='';
    if(sc.rounds.length===0){
      rw.appendChild(el('div',{class:'empty-state',text:'차수 데이터가 없습니다.'}));
    }else{
      const items=sc.rounds.map(r=>({
        label:state.service==='__all__'?(r.prefix+' '+r.name):r.name,
        fullLabel:r.service+' · '+r.name,
        sub:'기간 '+r.periodLabel+' (WD '+r.businessDays+'일)',
        roundId:r.id,service:r.service,
        total:r.total,valid:r.valid,falseTotal:r.falseTotal,duplicate:r.duplicate,not_bug:r.not_bug,unreproducible:r.unreproducible,review:r.review,pending:r.pending,validRate:r.validRate,decidedValidRate:r.decidedValidRate
      }));
      rw.appendChild(buildDualAxisSvg(items,{
        height:268,slotW:42,minW:560,maxBarW:30,
        rotate:items.length>7,stretch:items.length<=12,
        onClick:d=>jumpToList({svc:d.service,rnd:d.roundId})
      }));
    }

    const cw=document.getElementById('roundCardsWrap');cw.textContent='';
    const wrap=el('div',{class:'svc-rlist'});
    const visSvcs=state.service==='__all__'?DATA.services:[state.service];
    visSvcs.forEach((svc,svcIdx)=>{
      const rds=DATA.rounds.filter(r=>r.service===svc).sort((a,b)=>a.startDate.localeCompare(b.startDate));
      if(!rds.length)return;
      const sTot=rds.reduce((a,r)=>a+r.total,0);
      const sVal=rds.reduce((a,r)=>a+r.valid,0);
      const sFt=rds.reduce((a,r)=>a+r.falseTotal,0);
      const sRate=pct(sVal,sTot);
      const sDecRate=pct(sVal,sVal+sFt);
      const cards=el('div',{class:'tl-cards'});
      rds.forEach(r=>{
        const bar=el('div',{class:'rbar'});
        if(r.valid>0)bar.appendChild(el('div',{style:'width:'+pct(r.valid,r.total)+'%;background:var(--valid)'}));
        if(r.falseTotal>0)bar.appendChild(el('div',{style:'width:'+pct(r.falseTotal,r.total)+'%;background:var(--false)'}));
        if(r.review>0)bar.appendChild(el('div',{style:'width:'+pct(r.review,r.total)+'%;background:var(--review)'}));
        if(r.pending>0)bar.appendChild(el('div',{style:'width:'+pct(r.pending,r.total)+'%;background:var(--pending)'}));
        const tierCol=rateColor(r.validRate);
        const openOrReview=r.pending+r.review;
        const tip=svc+' · '+r.name+'\\n기간 '+r.periodLabel+' (WD '+r.businessDays+'일)\\n전체 '+r.total+'건 = 진성 '+r.valid+' · 가성 '+r.falseTotal+' · 확인 필요 '+r.review+' · 오픈이슈 '+r.pending+'\\n전체 진성률 '+r.validRate+'% (진성 ÷ 전체)\\n확정 건 진성률 '+r.decidedValidRate+'% (진성 ÷ (진성+가성)'+(openOrReview>0?', 미확정 '+openOrReview+'건 제외':'')+')';
        cards.appendChild(el('button',{type:'button',class:'rcard','data-tip':tip,onClick:()=>jumpToList({svc:svc,rnd:r.id})},[
          el('div',{class:'rtop'},[el('b',{text:r.name}),el('span',{class:'tnum',style:'font-weight:600;font-size:11px;color:'+tierCol,text:r.validRate+'%'})]),
          el('div',{class:'rper tnum',text:r.periodLabel}),
          bar,
          el('div',{class:'rfoot tnum'},[el('span',{text:'진성 '+r.valid+' · 가성 '+r.falseTotal}),el('strong',{style:'font-weight:500;color:var(--text-2)',text:'총 '+r.total+'건'})])
        ]));
      });
      wrap.appendChild(el('section',{class:'svc-rgroup svc-tone-'+(svcIdx%6)},[
        el('div',{class:'svc-rhd'},[
          el('div',{class:'svc-rname'},[
            el('span',{class:'svc-rmark','aria-hidden':'true'}),
            el('b',{text:svc}),
            el('span',{class:'svc-rcnt tnum',text:rds.length+'개 차수'})
          ]),
          el('div',{class:'svc-rstats tnum'},[
            el('span',null,['전체 ',el('strong',{text:sTot})]),
            el('span',null,['진성 ',el('strong',{style:'color:var(--valid)',text:sVal})]),
            el('span',{title:VALID_RATE_ALL_TIP},['전체 진성률 ',el('strong',{style:'color:'+rateColor(sRate),text:sRate+'%'})]),
            el('span',{title:VALID_RATE_DEC_TIP},['확정 건 진성률 ',el('strong',{style:'color:'+rateColor(sDecRate),text:sDecRate+'%'})])
          ])
        ]),
        cards
      ]));
    });
    cw.appendChild(wrap);
  }

  function renderHeatmapSection(){
    if(!OPTS.heatmap||!document.getElementById('heatModeCtrl'))return;
    const hmc=document.getElementById('heatModeCtrl');hmc.textContent='';
    [{id:'validRate',l:'진성률(전체 대비)'},{id:'valid',l:'진성'},{id:'falseTotal',l:'가성'},{id:'total',l:'전체'}].forEach(o=>{
      hmc.appendChild(el('button',{type:'button',class:'seg-btn'+(state.heatMode===o.id?' active':''),title:o.id==='validRate'?VALID_RATE_ALL_TIP:null,text:o.l,onClick:()=>{state.heatMode=o.id;renderHeatmapSection();pushHist('sec-heatmap');}}));
    });
    const hl=document.getElementById('heatLegend');hl.textContent='';
    if(state.heatMode==='validRate'){
      [{b:'var(--h-good)',t:'75% 이상'},{b:'var(--h-ok)',t:'55~74%'},{b:'var(--h-warn)',t:'35~54%'},{b:'var(--h-bad)',t:'35% 미만'}].forEach(x=>{
        hl.appendChild(el('span',null,[el('i',{style:'background:'+x.b}),x.t]));
      });
    }else{
      hl.appendChild(el('span',{text:'색이 진할수록 건수가 많습니다.'}));
    }

    const hw=document.getElementById('heatWrap');hw.textContent='';
    const lookup=new Map();
    let maxVal=1;
    let totPend=0,totRev=0;
    DATA.services.forEach(svc=>{
      DATA.months.forEach(mon=>{
        const sl=DATA.issues.filter(i=>i.svc===svc&&i.mon===mon);
        if(!sl.length)return;
        const v=sl.filter(i=>i.cat==='valid').length;
        const ft=sl.filter(i=>FALSE_CATS.has(i.cat)).length;
        const rv=sl.filter(i=>i.cat==='review').length;
        const pd=sl.filter(i=>i.cat==='pending').length;
        totRev+=rv;totPend+=pd;
        const cell={total:sl.length,valid:v,falseTotal:ft,review:rv,pending:pd,validRate:pct(v,sl.length),decidedValidRate:pct(v,v+ft),falseRate:pct(ft,sl.length)};
        lookup.set(svc+'::'+mon,cell);
        if(state.heatMode!=='validRate'&&cell[state.heatMode]>maxVal)maxVal=cell[state.heatMode];
      });
    });
    const hNote=document.getElementById('heatNote');
    if(hNote){
      if(totPend>0||totRev>0){
        const parts=[];
        if(totPend>0)parts.push('오픈이슈 '+totPend.toLocaleString()+'건');
        if(totRev>0)parts.push('확인 필요 '+totRev.toLocaleString()+'건');
        hNote.textContent='※ 비율은 전체 대비 기준 ('+parts.join(' · ')+' 포함 — 진성+가성과 전체가 다를 수 있음)';
        hNote.style.display='block';
      }else{
        hNote.textContent='';
        hNote.style.display='none';
      }
    }

    const multiYr=new Set(DATA.months.map(m=>m.slice(0,4))).size>1;
    const tbl=el('table');
    const htr=el('tr');
    htr.appendChild(el('th',{class:'left',text:'서비스'}));
    DATA.months.forEach(m=>htr.appendChild(el('th',{class:'center',text:(multiYr?m.slice(2,4)+'년 ':'')+Number(m.slice(5))+'월'})));
    htr.appendChild(el('th',{text:state.heatMode==='validRate'?'평균':'합계'}));
    tbl.appendChild(el('thead',null,[htr]));

    const tb=el('tbody');
    DATA.services.forEach(svc=>{
      const allS=DATA.issues.filter(i=>i.svc===svc);
      if(!allS.length)return;
      const sv=allS.filter(i=>i.cat==='valid').length;
      const sft=allS.filter(i=>FALSE_CATS.has(i.cat)).length;
      const svr=pct(sv,allS.length);
      const tr=el('tr');
      tr.appendChild(el('td',{class:'left bold',text:svc}));
      DATA.months.forEach(m=>{
        const cell=lookup.get(svc+'::'+m);
        if(!cell){tr.appendChild(el('td',{class:'center c-z',text:'—'}));return;}
        const val=cell[state.heatMode];
        let bg='transparent';
        if(state.heatMode==='validRate')bg=val>=75?'var(--h-good)':val>=55?'var(--h-ok)':val>=35?'var(--h-warn)':'var(--h-bad)';
        else{
          const a=(isDark()?0.08:0.05)+(val/maxVal)*(isDark()?0.22:0.18);
          bg=state.heatMode==='falseTotal'?'rgba(184,74,94,'+a.toFixed(2)+')':state.heatMode==='valid'?'rgba(47,133,109,'+a.toFixed(2)+')':'rgba(51,92,133,'+a.toFixed(2)+')';
        }
        const tipData=JSON.stringify({
          title:svc+' · '+(multiYr?m.slice(2,4)+'년 ':'')+Number(m.slice(5))+'월',
          total:cell.total,
          valid:cell.valid,
          validRate:cell.validRate,
          decidedValidRate:cell.decidedValidRate,
          falseTotal:cell.falseTotal,
          falseRate:cell.falseRate,
          pending:cell.pending,
          review:cell.review
        });
        const subTxt=state.heatMode==='validRate'?(cell.valid+'/'+cell.total+'건'):state.heatMode==='falseTotal'?('가성 '+cell.falseRate+'%'):('진성 '+cell.validRate+'%');
        tr.appendChild(el('td',{style:'padding:4px'},[
          el('button',{type:'button',class:'h-cell',style:'background:'+bg,'data-tip-heat':tipData,onClick:()=>jumpToList({svc:svc,mon:m})},[
            el('div',{class:'h-pct mono',text:state.heatMode==='validRate'?val+'%':val+'건'}),
            el('div',{class:'h-sub mono',text:subTxt})
          ])
        ]));
      });
      const totStr=state.heatMode==='validRate'?svr+'%':state.heatMode==='valid'?sv+'건':state.heatMode==='falseTotal'?sft+'건':allS.length+'건';
      tr.appendChild(el('td',{class:'mono bold',text:totStr}));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    hw.appendChild(tbl);
  }

  function extractDimVals(it,dim){
    if(dim==='asg')return [(it.asg||'').trim()||'(미지정)'];
    if(dim==='pri')return [(it.pri||'').trim()||'(미지정)'];
    if(dim==='type')return [(it.type||'').trim()||'(미지정)'];
    if(dim==='comp'){const raw=(it.comp||'').trim();return raw?raw.split(/[,;]+/).map(s=>s.trim()).filter(Boolean):['(미지정)'];}
    if(dim==='lbl'){const raw=(it.lbl||'').trim();return raw?raw.split(/[,;]+/).map(s=>s.trim()).filter(Boolean):['(미지정)'];}
    if(dim==='rep')return [(it.rep||'').trim()||'(미지정)'];
    return ['(미지정)'];
  }

  function aggregateDim(issues,dim,sortBy){
    const map=new Map();
    let totalW=0;
    issues.forEach(it=>{
      extractDimVals(it,dim).forEach(lbl=>{
        totalW++;
        let a=map.get(lbl);
        if(!a){a={label:lbl,svcs:new Set(),total:0,valid:0,falseTotal:0,review:0,pending:0,leadSum:0,leadCnt:0};map.set(lbl,a);}
        a.svcs.add(it.svc);a.total++;
        if(it.cat==='valid')a.valid++;
        else if(FALSE_CATS.has(it.cat))a.falseTotal++;
        else if(it.cat==='review')a.review++;
        else a.pending++;
        if(it.lt!==null&&it.lt!==undefined){a.leadSum+=it.lt;a.leadCnt++;}
      });
    });
    const rows=[...map.values()].map(a=>({
      label:a.label,svcs:[...a.svcs],total:a.total,valid:a.valid,falseTotal:a.falseTotal,review:a.review,pending:a.pending,
      validRate:pct(a.valid,a.total),decidedValidRate:pct(a.valid,a.valid+a.falseTotal),share:pct(a.total,totalW),
      avgLead:a.leadCnt?rnd1(a.leadSum/a.leadCnt):null,isUn:a.label==='(미지정)'
    }));
    if(dim==='pri'){
      rows.sort((a,b)=>priRank(a.label)-priRank(b.label)||b.total-a.total);
    }else{
      rows.sort((a,b)=>{
        if(a.isUn!==b.isUn)return a.isUn?1:-1;
        if(sortBy==='valid')return b.valid-a.valid||b.validRate-a.validRate||b.total-a.total;
        if(sortBy==='validRate')return b.validRate-a.validRate||b.valid-a.valid||b.total-a.total;
        return b.total-a.total||b.valid-a.valid;
      });
    }
    let rk=1;
    rows.forEach(r=>{r.rank=r.isUn?0:rk++;});
    return rows;
  }

  function renderDimBar(r,maxTot){
    const w=Math.max(4,(r.total/Math.max(1,maxTot))*100);
    const fill=el('div',{class:'dim-bar-fill',style:'width:'+w+'%'});
    if(r.valid>0)fill.appendChild(el('div',{style:'width:'+pct(r.valid,r.total)+'%;background:var(--valid)'}));
    if(r.falseTotal>0)fill.appendChild(el('div',{style:'width:'+pct(r.falseTotal,r.total)+'%;background:var(--false)'}));
    if(r.review>0)fill.appendChild(el('div',{style:'width:'+pct(r.review,r.total)+'%;background:var(--review)'}));
    if(r.pending>0)fill.appendChild(el('div',{style:'width:'+pct(r.pending,r.total)+'%;background:var(--pending)'}));
    return el('div',{class:'dim-bar-track'},[fill]);
  }

  function renderBreakdown(sc){
    if(!OPTS.breakdown||!document.getElementById('dimTabs'))return;
    const candidates=[
      ...(OPTS.assignee?[{id:'rep',l:'보고자'}]:[]),
      {id:'pri',l:'우선순위'},{id:'type',l:'이슈 유형'},
      {id:'comp',l:'구성 요소'},{id:'lbl',l:'레이블'}
    ].filter(c=>sc.issues.some(it=>extractDimVals(it,c.id).some(v=>v&&v!=='(미지정)')));
    if(sc.reasons.length>0)candidates.push({id:'reasons',l:'가성 사유'});
    if(!candidates.some(c=>c.id===state.dim))state.dim=candidates[0]?candidates[0].id:'reasons';

    const dt=document.getElementById('dimTabs');dt.textContent='';
    candidates.forEach(c=>{
      dt.appendChild(el('button',{type:'button',class:'seg-btn'+(state.dim===c.id?' active':''),text:c.l,onClick:()=>{state.dim=c.id;renderBreakdown(sc);pushHist('sec-breakdown');}}));
    });

    const ds=document.getElementById('dimScopeCtrl');ds.textContent='';
    const dr=document.getElementById('dimSortCtrl');dr.textContent='';
    const body=document.getElementById('dimBody');body.textContent='';

    if(state.dim==='reasons'){
      ds.style.display='none';dr.style.display='none';
      const grid=el('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px 24px;padding:16px 18px'});
      sc.reasons.slice(0,12).forEach(r=>{
        const col=r.cat==='duplicate'?'var(--dup)':r.cat==='unreproducible'?'var(--unrep)':'var(--false)';
        grid.appendChild(el('div',{class:'reason-row','data-tip':r.name+'\\n'+r.count+'건 (가성 전체 '+sc.falseTotal+'건 중 '+r.pct+'%)'},[
          el('div',{class:'reason-top'},[el('span',{text:r.name}),el('span',{class:'mono'},[el('strong',{style:'color:var(--text)',text:r.count+'건'}),' · '+r.pct+'%'])]),
          el('div',{class:'reason-track'},[el('div',{style:'width:'+Math.max(4,r.pct)+'%;background:'+col})])
        ]));
      });
      body.appendChild(sc.reasons.length?grid:el('div',{class:'empty-state',text:'분류된 가성 이슈가 없습니다.'}));
      return;
    }

    const canSvcSplit=state.service==='__all__'&&DATA.services.length>1;
    ds.style.display=canSvcSplit?'inline-flex':'none';
    if(canSvcSplit){
      [{id:'all',l:'전체 순위'},{id:'bySvc',l:'서비스별'}].forEach(o=>{
        ds.appendChild(el('button',{type:'button',class:'seg-btn'+(state.dimScope===o.id?' active':''),text:o.l,onClick:()=>{state.dimScope=o.id;renderBreakdown(sc);pushHist('sec-breakdown');}}));
      });
    }
    const effScope=canSvcSplit?state.dimScope:'all';
    if(state.dim!=='pri'){
      [{id:'total',l:'전체순'},{id:'valid',l:'진성순'},{id:'validRate',l:'진성률(전체 대비)순'}].forEach(o=>{
        dr.appendChild(el('button',{type:'button',class:'sort-pill'+(state.dimSort===o.id?' active':''),title:o.id==='validRate'?VALID_RATE_ALL_TIP:null,text:o.l,onClick:()=>{state.dimSort=o.id;renderBreakdown(sc);pushHist('sec-breakdown');}}));
      });
    }

    const entLabel=candidates.find(c=>c.id===state.dim)?.l||'항목';
    const hasLead=sc.leadAvg!==null;

    if(effScope==='all'){
      const rows=aggregateDim(sc.issues,state.dim,state.dimSort);
      if(!rows.length){body.appendChild(el('div',{class:'empty-state',text:'표시할 데이터가 없습니다.'}));return;}
      const maxT=Math.max(1,...rows.map(x=>x.total));
      const isPri=state.dim==='pri';
      const showSvc=!isPri&&canSvcSplit;
      const tbl=el('table');
      const headTr=el('tr');
      if(!isPri)headTr.appendChild(el('th',{class:'center',style:'width:46px',text:'순위'}));
      headTr.appendChild(el('th',{class:'left',text:entLabel}));
      if(showSvc)headTr.appendChild(el('th',{class:'left',text:'서비스'}));
      headTr.appendChild(el('th',{class:'left',style:'min-width:130px',text:'비율'}));
      headTr.appendChild(el('th',{text:'전체'}));
      headTr.appendChild(el('th',{class:'c-v',text:'진성'}));
      headTr.appendChild(el('th',{class:'c-f',text:'가성'}));
      headTr.appendChild(el('th',{text:'미해결'}));
      headTr.appendChild(el('th',{title:VALID_RATE_ALL_TIP,text:'진성률(전체 대비)'}));
      headTr.appendChild(el('th',{title:VALID_RATE_DEC_TIP,text:'진성률(확정 건 기준)'}));
      if(hasLead)headTr.appendChild(el('th',{text:'처리일'}));
      tbl.appendChild(el('thead',null,[headTr]));

      const tb=el('tbody');
      rows.slice(0,20).forEach(r=>{
        const open=r.review+r.pending;
        const tr=el('tr',{class:r.isUn?'':'clickable',style:r.isUn?'opacity:0.65':'',onClick:()=>{if(!r.isUn)jumpToList({svc:state.service==='__all__'?'':state.service,q:r.label});}});
        if(!isPri)tr.appendChild(el('td',{class:'center mono bold',style:r.rank>0&&r.rank<=3?'color:var(--accent)':'color:var(--muted)',text:r.rank>0?r.rank:'—'}));
        tr.appendChild(el('td',{class:'left bold',text:r.label}));
        if(showSvc)tr.appendChild(el('td',{class:'left c-m',style:'max-width:160px;overflow:hidden;text-overflow:ellipsis',text:r.svcs.join(', ')}));
        tr.appendChild(el('td',null,[renderDimBar(r,maxT)]));
        tr.appendChild(el('td',{class:'mono bold'},[String(r.total),' ',el('span',{class:'c-m',style:'font-weight:400;font-size:10px',text:r.share+'%'})]));
        tr.appendChild(el('td',{class:'mono bold '+(r.valid?'c-v':'c-z'),text:r.valid}));
        tr.appendChild(el('td',{class:'mono '+(r.falseTotal?'c-f':'c-z'),text:r.falseTotal}));
        tr.appendChild(el('td',{class:'mono '+(open?'c-r':'c-z'),text:open}));
        tr.appendChild(el('td',{class:'mono bold',style:'color:'+rateColor(r.validRate),text:r.validRate+'%'}));
        tr.appendChild(el('td',{class:'mono bold',style:'color:'+rateColor(r.decidedValidRate),text:r.decidedValidRate+'%'}));
        if(hasLead)tr.appendChild(el('td',{class:'mono c-m',text:r.avgLead!==null?r.avgLead+'일':'—'}));
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      body.appendChild(el('div',{class:'twrap'},[tbl]));
    }else{
      const grid=el('div',{class:'svc-grid'});
      DATA.services.forEach(svc=>{
        const sl=sc.issues.filter(i=>i.svc===svc);
        if(!sl.length)return;
        const rows=aggregateDim(sl,state.dim,state.dimSort);
        const v=sl.filter(i=>i.cat==='valid').length;
        const ft=sl.filter(i=>FALSE_CATS.has(i.cat)).length;
        const und=Math.max(0,sl.length-v-ft);
        const vr=pct(v,sl.length);
        const dvr=pct(v,v+ft);
        const maxT=Math.max(1,...rows.map(x=>x.total));
        const svcTip=svc+' · 총 '+sl.length+'건 (진성 '+v+' · 가성 '+ft+(und>0?' · 미확정 '+und:'')+')\\n전체 진성률 '+vr+'% (진성 ÷ 전체)\\n확정 건 진성률 '+dvr+'% (진성 ÷ (진성+가성)'+(und>0?', 미확정 '+und+'건 제외':'')+')';
        const box=el('div',{class:'svc-box'});
        box.appendChild(el('div',{class:'svc-box-hd','data-tip':svcTip},[
          el('div',{class:'svc-box-top'},[
            el('b',{text:svc}),
            el('span',{class:'mono c-m'},['총 ',el('strong',{style:'color:var(--text)',text:sl.length+'건'}),' · 진성률 ',el('strong',{style:'color:'+rateColor(vr),text:vr+'%'})])
          ]),
          el('div',{class:'svc-box-sub'},[
            el('span',{text:'진성 '+v+' · 가성 '+ft+(und>0?' · 미확정 '+und:'')}),
            und>0?el('span',null,['확정 건 진성률 ',el('strong',{style:'color:'+rateColor(dvr),text:dvr+'%'})]):null
          ])
        ]));
        rows.slice(0,6).forEach(r=>{
          const rUnd=r.review+r.pending;
          const rTip=r.label+' · 총 '+r.total+'건 (진성 '+r.valid+' · 가성 '+r.falseTotal+(rUnd>0?' · 미확정 '+rUnd:'')+')\\n전체 진성률 '+r.validRate+'% (진성 ÷ 전체)\\n확정 건 진성률 '+r.decidedValidRate+'% (진성 ÷ (진성+가성)'+(rUnd>0?', 미확정 '+rUnd+'건 제외':'')+')';
          const mRow=el('button',{type:'button',class:'mini-row','data-tip':rTip,onClick:()=>{if(!r.isUn)jumpToList({svc:svc,q:r.label});}},[
            state.dim!=='pri'?el('span',{class:'mini-rank mono'+(r.rank===1?' top':''),text:r.rank>0?r.rank:'—'}):null,
            el('span',{class:'mini-lbl',text:r.label}),
            el('div',{style:'flex:1'},[renderDimBar(r,maxT)]),
            el('span',{class:'mini-stat mono'},['진성 '+r.valid+'/'+r.total+' · ',el('strong',{style:'color:'+rateColor(r.validRate),text:r.validRate+'%'})])
          ]);
          box.appendChild(mRow);
        });
        grid.appendChild(box);
      });
      body.appendChild(grid);
    }
  }

  function renderRoundsTable(sc){
    if(!OPTS.roundTable||!document.getElementById('roundTblMeta'))return;
    document.getElementById('roundTblMeta').textContent=sc.rounds.length+'개 차수';
    const rg=document.getElementById('roundGroupCtrl');rg.textContent='';
    [{id:'service',l:'서비스별'},{id:'month',l:'월별'},{id:'flat',l:'시간순'}].forEach(o=>{
      rg.appendChild(el('button',{type:'button',class:'seg-btn'+(state.roundGroup===o.id?' active':''),text:o.l,onClick:()=>{state.roundGroup=o.id;renderRoundsTable(sc);pushHist('sec-round-table');}}));
    });

    const ec=document.getElementById('expandCtrl');ec.textContent='';
    const wrap=document.getElementById('roundTableWrap');wrap.textContent='';
    const tbl=el('table');
    const head=el('tr');
    head.appendChild(el('th',{class:'left',text:state.roundGroup==='service'?'서비스 / 차수':state.roundGroup==='month'?'월 / 서비스 · 차수':'서비스'}));
    if(state.roundGroup==='flat')head.appendChild(el('th',{class:'left',text:'차수'}));
    ['기간','WD','전체','진성 이슈','중복','이슈아님','재현불가','가성 합계','확인 필요','오픈이슈','진성률(전체 대비)','진성률(확정 건 기준)'].forEach((h,idx)=>{
      const tip=idx===1?'주말·공휴일 제외 영업일(Working Days)':idx===10?VALID_RATE_ALL_TIP:idx===11?VALID_RATE_DEC_TIP:null;
      head.appendChild(el('th',{class:idx===0?'left':idx===3?'c-v':idx===7?'c-f':idx===8?'c-r':'',title:tip,text:h}));
    });
    tbl.appendChild(el('thead',null,[head]));
    const tb=el('tbody');

    const numTd=(n,cls)=>el('td',{class:'mono '+(n>0?cls:'c-z'),text:n});
    const rateTd=r=>el('td',null,[el('div',{class:'rate-cell'},[
      el('div',{class:'rate-bar'},[el('div',{style:'width:'+r+'%;background:'+rateColor(r)})]),
      el('strong',{class:'mono',style:'min-width:38px;color:'+rateColor(r),text:r+'%'})
    ])]);

    const addRoundRow=(r,indented,showSvc)=>{
      const tr=el('tr',{class:'clickable',onClick:()=>jumpToList({svc:r.service,rnd:r.id})});
      if(indented){
        tr.appendChild(el('td',{class:'left',style:'padding-left:28px'},[
          showSvc?el('span',{style:'font-weight:600;margin-right:6px',text:r.service}):null,
          el('span',{style:'color:var(--accent);font-weight:600',text:r.name})
        ]));
      }else{
        tr.appendChild(el('td',{class:'left bold',text:r.service}));
        tr.appendChild(el('td',{class:'left',style:'color:var(--accent);font-weight:600',text:r.name}));
      }
      tr.appendChild(el('td',{class:'left mono c-m',text:r.periodLabel}));
      tr.appendChild(el('td',{class:'mono c-m',text:'WD '+r.businessDays+'일'}));
      tr.appendChild(el('td',{class:'mono bold',text:r.total}));
      tr.appendChild(numTd(r.valid,'c-v bold'));
      tr.appendChild(numTd(r.duplicate,'c-d'));
      tr.appendChild(numTd(r.not_bug,''));
      tr.appendChild(numTd(r.unreproducible,''));
      tr.appendChild(numTd(r.falseTotal,'c-f bold'));
      tr.appendChild(numTd(r.review,'c-r bold'));
      tr.appendChild(numTd(r.pending,'c-m'));
      tr.appendChild(rateTd(r.validRate));
      tr.appendChild(el('td',{class:'mono bold',style:'color:'+rateColor(r.decidedValidRate),text:r.decidedValidRate+'%'}));
      tb.appendChild(tr);
    };

    if(state.roundGroup==='flat'){
      sc.rounds.forEach(r=>addRoundRow(r,false,true));
    }else{
      const map=new Map();
      sc.rounds.forEach(r=>{
        const key=state.roundGroup==='service'?r.service:(r.startDate?r.startDate.slice(0,7):'미분류');
        if(!map.has(key))map.set(key,[]);
        map.get(key).push(r);
      });
      const keys=[...map.keys()].sort((a,b)=>state.roundGroup==='service'?DATA.services.indexOf(a)-DATA.services.indexOf(b):a.localeCompare(b));
      const defKey=state.roundGroup==='month'?keys[keys.length-1]:keys[0];
      const isExp=k=>state.service!=='__all__'&&state.roundGroup==='service'?true:(k in state.expanded?state.expanded[k]:k===defKey);

      if(keys.length>1){
        ec.appendChild(el('button',{type:'button',class:'abtn',style:'padding:4px 9px;font-size:11px',text:'전체 펼침',onClick:()=>{keys.forEach(k=>state.expanded[k]=true);renderRoundsTable(sc);}}));
        ec.appendChild(el('button',{type:'button',class:'abtn',style:'padding:4px 9px;font-size:11px',text:'전체 접기',onClick:()=>{keys.forEach(k=>state.expanded[k]=false);renderRoundsTable(sc);}}));
      }

      keys.forEach(k=>{
        const items=map.get(k).sort((a,b)=>a.startDate.localeCompare(b.startDate));
        const tot=items.reduce((a,x)=>a+x.total,0);
        const v=items.reduce((a,x)=>a+x.valid,0);
        const ft=items.reduce((a,x)=>a+x.falseTotal,0);
        const d=items.reduce((a,x)=>a+x.duplicate,0);
        const n=items.reduce((a,x)=>a+x.not_bug,0);
        const u=items.reduce((a,x)=>a+x.unreproducible,0);
        const rv=items.reduce((a,x)=>a+x.review,0);
        const pd=items.reduce((a,x)=>a+x.pending,0);
        const bd=items.reduce((a,x)=>a+x.businessDays,0);
        const vr=pct(v,tot);
        const dvr=pct(v,v+ft);
        const lbl=state.roundGroup==='month'&&k.length===7?(k.slice(0,4)+'년 '+Number(k.slice(5))+'월'):k;
        const span=items.length?items[0].periodLabel.split('~')[0].trim()+' ~ '+items[items.length-1].periodLabel.split('~').slice(-1)[0].trim():'-';
        const expanded=isExp(k);
        const gtr=el('tr',{class:'group-row',onClick:()=>{state.expanded[k]=!expanded;renderRoundsTable(sc);}});
        gtr.appendChild(el('td',{class:'left bold'},[
          el('span',{class:'mono c-m',style:'display:inline-block;width:14px',text:expanded?'▾':'▸'}),
          lbl+' ',
          el('span',{class:'mono c-m',style:'font-weight:400;font-size:11px',text:items.length+'개 차수'})
        ]));
        gtr.appendChild(el('td',{class:'left mono c-m',style:'font-size:11px',text:span}));
        gtr.appendChild(el('td',{class:'mono',text:'WD '+bd+'일'}));
        gtr.appendChild(el('td',{class:'mono bold',text:tot}));
        gtr.appendChild(numTd(v,'c-v bold'));
        gtr.appendChild(numTd(d,'c-d'));
        gtr.appendChild(numTd(n,''));
        gtr.appendChild(numTd(u,''));
        gtr.appendChild(numTd(ft,'c-f bold'));
        gtr.appendChild(numTd(rv,'c-r bold'));
        gtr.appendChild(numTd(pd,'c-m'));
        gtr.appendChild(rateTd(vr));
        gtr.appendChild(el('td',{class:'mono bold',style:'color:'+rateColor(dvr),text:dvr+'%'}));
        tb.appendChild(gtr);
        if(expanded)items.forEach(r=>addRoundRow(r,true,state.roundGroup==='month'));
      });
    }
    tbl.appendChild(tb);
    wrap.appendChild(tbl);
  }

  function renderList(){
    if(!OPTS.issueList||!document.getElementById('listCatTabs'))return;
    const ct=document.getElementById('listCatTabs');ct.textContent='';
    [
      {id:'all',l:'전체'},{id:'review',l:'확인 필요'},{id:'valid',l:'진성'},
      {id:'false',l:'가성 전체'},{id:'duplicate',l:'중복'},{id:'not_bug',l:'이슈아님'},
      {id:'unreproducible',l:'재현불가'},{id:'pending',l:'오픈이슈'}
    ].forEach(c=>{
      ct.appendChild(el('button',{type:'button',class:'seg-btn'+(state.listCat===c.id?' active':''),text:c.l+' '+(CAT_COUNTS[c.id]||0),onClick:()=>{state.listCat=c.id;state.listPage=1;renderList();pushHist('sec-list');}}));
    });

    const fSvc=document.getElementById('fltSvc');
    fSvc.textContent='';fSvc.appendChild(el('option',{value:'',text:'전체 서비스'}));
    DATA.services.forEach(s=>fSvc.appendChild(el('option',{value:s,text:s})));
    fSvc.value=state.listSvc;

    const fRnd=document.getElementById('fltRnd');
    fRnd.textContent='';fRnd.appendChild(el('option',{value:'',text:'전체 차수'}));
    DATA.rounds.filter(r=>!state.listSvc||r.service===state.listSvc).forEach(r=>{
      fRnd.appendChild(el('option',{value:r.id,text:state.listSvc?(r.name+' ('+r.periodLabel+')'):(r.service+' · '+r.name)}));
    });
    fRnd.value=state.listRnd;

    const fMon=document.getElementById('fltMon');
    fMon.textContent='';fMon.appendChild(el('option',{value:'',text:'전체 월'}));
    DATA.months.forEach(m=>fMon.appendChild(el('option',{value:m,text:m})));
    fMon.value=state.listMon;

    const fQ=document.getElementById('fltQ');
    if(fQ&&document.activeElement!==fQ)fQ.value=state.listQ;
    document.getElementById('fltHi').checked=state.listHi;
    document.getElementById('fltHiWrap').style.display=DATA.issues.some(i=>i.pri)?'inline-flex':'none';
    const fSize=document.getElementById('fltSize');
    if(fSize)fSize.value=String(state.listPageSize);

    const q=state.listQ.trim().toLowerCase();
    const list=DATA.issues.filter(i=>{
      if(state.listSvc&&i.svc!==state.listSvc)return false;
      if(state.listRnd&&i.rid!==state.listRnd)return false;
      if(state.listMon&&i.mon!==state.listMon)return false;
      if(state.listCat==='false'&&!FALSE_CATS.has(i.cat))return false;
      if(state.listCat!=='all'&&state.listCat!=='false'&&i.cat!==state.listCat)return false;
      if(state.listHi&&!i.hi)return false;
      if(q&&!i._q.includes(q))return false;
      return true;
    }).sort((a,b)=>{
      const dc=(b.day||'').localeCompare(a.day||'','ko');
      return dc!==0?dc:(String(a.key||'')).localeCompare(String(b.key||''),'ko');
    });

    const pageSize=state.listPageSize||100;
    const totalPages=Math.max(1,Math.ceil(list.length/pageSize));
    if(state.listPage>totalPages)state.listPage=totalPages;
    if(state.listPage<1)state.listPage=1;
    const startIdx=(state.listPage-1)*pageSize;
    const endIdx=Math.min(list.length,startIdx+pageSize);
    const pageRows=list.slice(startIdx,endIdx);

    const cntEl=document.getElementById('listCnt');
    if(cntEl){
      cntEl.textContent=list.length===0
        ?'0건'
        :(list.length>pageSize
          ?((startIdx+1).toLocaleString()+'~'+endIdx.toLocaleString()+' / 전체 '+list.length.toLocaleString()+'건')
          :(list.length.toLocaleString()+'건'));
    }

    const wrap=document.getElementById('issueTableWrap');wrap.textContent='';
    const pager=document.getElementById('listPager');
    if(!list.length){
      wrap.appendChild(el('div',{class:'empty-state',text:'해당 조건의 이슈가 없습니다.'}));
      if(pager){pager.style.display='none';pager.textContent='';}
      return;
    }
    const tbl=el('table');
    const htr=el('tr');
    const headers=['서비스','차수','기준일','Key','분류','제목',OPTS.assignee?'보고자 · 우선순위':'우선순위'];
    if(OPTS.statusRes)headers.push('상태 / 해결책');
    if(OPTS.decisionTrace)headers.push('판정 근거');
    headers.forEach(h=>htr.appendChild(el('th',{class:'left',text:h})));
    tbl.appendChild(el('thead',null,[htr]));
    const tb=el('tbody');
    const frag=document.createDocumentFragment();
    const issueLinkBase=OPTS.issueLinks&&DATA.meta.issueBaseUrl?DATA.meta.issueBaseUrl:'';
    pageRows.forEach(i=>{
      const catCol=i.cat==='valid'?'var(--valid)':i.cat==='duplicate'?'var(--dup)':i.cat==='unreproducible'?'var(--unrep)':i.cat==='not_bug'?'var(--false)':i.cat==='review'?'var(--review)':'var(--muted)';
      const tr=el('tr');
      tr.appendChild(el('td',{class:'left bold',text:i.svc}));
      tr.appendChild(el('td',{class:'left',style:'color:var(--accent);font-weight:500',text:i.rname}));
      tr.appendChild(el('td',{class:'left mono c-m',text:i.day}));
      tr.appendChild(el('td',{class:'left mono bold'},[
        issueLinkBase
          ?el('a',{class:'key-link',href:issueLinkBase+encodeURIComponent(String(i.key).trim()),target:'_blank',rel:'noopener noreferrer',text:i.key})
          :document.createTextNode(String(i.key))
      ]));
      tr.appendChild(el('td',{class:'left',style:'color:'+catCol+';font-weight:700'},[CAT_LABEL[i.cat]||i.cat,i.ovr?el('span',{class:'ovr-tag',text:'수동'}):null]));
      tr.appendChild(el('td',{class:'left',style:'max-width:260px;overflow:hidden;text-overflow:ellipsis'},[i.sum,(OPTS.decisionTrace&&i.revNote)?el('div',{style:'font-size:10px;color:var(--review)',text:i.revNote}):null]));
      if(OPTS.assignee){
        tr.appendChild(el('td',{class:'left'},[i.rep||'—',i.pri?el('span',{style:'color:'+(i.hi?'var(--false)':'var(--muted)')+';font-weight:'+(i.hi?'600':'400'),text:' · '+i.pri}):null]));
      }else{
        tr.appendChild(el('td',{class:'left'},[i.pri?el('span',{style:'color:'+(i.hi?'var(--false)':'var(--muted)')+';font-weight:'+(i.hi?'600':'400'),text:i.pri}):'—']));
      }
      if(OPTS.statusRes)tr.appendChild(el('td',{class:'left c-m',text:(i.st||'-')+' / '+(i.res||'(빈값)')}));
      if(OPTS.decisionTrace)tr.appendChild(el('td',{class:'left c-m',style:'max-width:220px;overflow:hidden;text-overflow:ellipsis',text:i.trace}));
      frag.appendChild(tr);
    });
    tb.appendChild(frag);
    tbl.appendChild(tb);
    wrap.appendChild(tbl);

    if(pager){
      pager.textContent='';
      if(totalPages<=1){
        pager.style.display='none';
      }else{
        pager.style.display='flex';
        const goPage=p=>{state.listPage=Math.max(1,Math.min(totalPages,p));renderList();wrap.scrollTop=0;};
        pager.appendChild(el('span',{class:'mono',text:(startIdx+1).toLocaleString()+'~'+endIdx.toLocaleString()+' / 전체 '+list.length.toLocaleString()+'건'}));
        pager.appendChild(el('div',{class:'list-pager-btns'},[
          el('button',{type:'button',class:'pager-btn',disabled:state.listPage<=1,text:'처음',onClick:()=>goPage(1)}),
          el('button',{type:'button',class:'pager-btn',disabled:state.listPage<=1,text:'이전',onClick:()=>goPage(state.listPage-1)}),
          el('span',{class:'mono',style:'padding:0 6px;color:var(--text);font-weight:600',text:state.listPage+' / '+totalPages}),
          el('button',{type:'button',class:'pager-btn',disabled:state.listPage>=totalPages,text:'다음',onClick:()=>goPage(state.listPage+1)}),
          el('button',{type:'button',class:'pager-btn',disabled:state.listPage>=totalPages,text:'끝',onClick:()=>goPage(totalPages)})
        ]));
      }
    }
  }

  function renderThemeCharts(){
    const sc=getScoped();
    renderKpis(sc);
    renderMonthlySection(sc);
    renderServicesSection();
    renderRoundsSection(sc);
    renderHeatmapSection();
    renderBreakdown(sc);
  }

  function renderAll(){
    const sc=getScoped();
    renderHeader(sc);
    renderKpis(sc);
    renderMonthlySection(sc);
    renderServicesSection();
    renderRoundsSection(sc);
    renderHeatmapSection();
    renderBreakdown(sc);
    renderRoundsTable(sc);
    renderList();
  }

  // Controls
  const themeBtn=document.getElementById('themeBtn');
  if(themeBtn){
    themeBtn.addEventListener('click',function(){
      const dark=document.documentElement.classList.toggle('dark');
      this.textContent=dark?'라이트 모드':'다크 모드';
      renderThemeCharts();
    });
  }
  const printBtn=document.getElementById('printBtn');
  if(printBtn)printBtn.addEventListener('click',()=>window.print());
  const fltQ=document.getElementById('fltQ');
  let fltQTimer=null;
  if(fltQ)fltQ.addEventListener('input',e=>{
    state.listQ=e.target.value;
    state.listPage=1;
    if(fltQTimer)clearTimeout(fltQTimer);
    fltQTimer=setTimeout(renderList,180);
  });
  const fltSvc=document.getElementById('fltSvc');
  if(fltSvc)fltSvc.addEventListener('change',e=>{state.listSvc=e.target.value;state.listRnd='';state.listPage=1;renderList();});
  const fltRnd=document.getElementById('fltRnd');
  if(fltRnd)fltRnd.addEventListener('change',e=>{state.listRnd=e.target.value;state.listPage=1;renderList();});
  const fltMon=document.getElementById('fltMon');
  if(fltMon)fltMon.addEventListener('change',e=>{state.listMon=e.target.value;state.listPage=1;renderList();});
  const fltHi=document.getElementById('fltHi');
  if(fltHi)fltHi.addEventListener('change',e=>{state.listHi=e.target.checked;state.listPage=1;renderList();});
  const fltSize=document.getElementById('fltSize');
  if(fltSize)fltSize.addEventListener('change',e=>{state.listPageSize=Number(e.target.value)||100;state.listPage=1;renderList();});

  // Scroll spy for sticky quick-jump navigation bar
  const jumpLinks=[...document.querySelectorAll('.jump-link')];
  const secEls=jumpLinks.map(a=>document.querySelector(a.getAttribute('href'))).filter(Boolean);
  let spyTick=false;
  function updateSpy(){
    spyTick=false;
    if(!secEls.length)return;
    const y=window.scrollY+110;
    let activeId=secEls[0]?secEls[0].id:'';
    for(const s of secEls){
      if(s.style.display==='none')continue;
      if(s.offsetTop<=y)activeId=s.id;
    }
    jumpLinks.forEach(a=>{
      a.classList.toggle('active',a.getAttribute('href')==='#'+activeId);
    });
  }
  if(jumpLinks.length){
    jumpLinks.forEach(a=>{
      a.addEventListener('click',function(e){
        const href=a.getAttribute('href')||'';
        if(href.charAt(0)!=='#')return;
        const secId=href.slice(1);
        const secEl=document.getElementById(secId);
        if(!secEl)return;
        e.preventDefault();
        jumpLinks.forEach(l=>l.classList.toggle('active',l===a));
        pushHist(secId);
        secEl.scrollIntoView({behavior:'smooth',block:'start'});
      });
    });
    window.addEventListener('scroll',()=>{if(!spyTick){spyTick=true;requestAnimationFrame(updateSpy);}},{passive:true});
  }
  window.addEventListener('popstate',function(e){
    const snap=e.state&&e.state.__wetaExport;
    if(!snap)return;
    isPopping=true;
    state.service=snap.service||'__all__';
    state.barMode=snap.barMode||state.barMode;
    state.rateMetric=snap.rateMetric||'validRate';
    state.dim=snap.dim||state.dim;
    state.dimScope=snap.dimScope||'all';
    state.dimSort=snap.dimSort||'total';
    state.roundGroup=snap.roundGroup||'service';
    state.heatMode=snap.heatMode||'validRate';
    state.listCat=snap.listCat||'all';
    state.listSvc=snap.listSvc||'';
    state.listRnd=snap.listRnd||'';
    state.listMon=snap.listMon||'';
    state.listHi=Boolean(snap.listHi);
    state.listPage=snap.listPage||1;
    state.listPageSize=snap.listPageSize||100;
    renderAll();
    if(snap.sec){
      const secEl=document.getElementById(snap.sec);
      if(secEl)secEl.scrollIntoView({behavior:'smooth',block:'start'});
      jumpLinks.forEach(a=>a.classList.toggle('active',a.getAttribute('href')==='#'+snap.sec));
    }
    setTimeout(()=>{isPopping=false;},0);
  });

  // Floating cursor-tracking tooltip
  const tip=document.getElementById('jl-tip');
  let activeTipEl=null;
  function showTip(raw){
    tip.classList.remove('rich');
    tip.textContent='';
    raw.split('\\n').filter(Boolean).forEach((ln,idx)=>{
      tip.appendChild(el('div',{class:idx===0?'t-hd':'t-ln',text:ln}));
    });
    tip.classList.add('show');
    tip.setAttribute('aria-hidden','false');
  }
  function showHeatTip(d){
    tip.classList.add('rich');
    tip.textContent='';
    const undCnt=(d.pending||0)+(d.review||0);
    tip.appendChild(el('div',{class:'t-rhd'},[
      el('b',{text:d.title}),
      el('span',{class:'mono',text:'전체 '+d.total+'건'})
    ]));
    const rows=el('div',{class:'t-rows'});
    rows.appendChild(el('div',{class:'t-kv'},[
      el('span',{class:'k',text:'진성률(전체 대비)'}),
      el('span',{class:'v mono c-v',text:d.validRate+'% ('+d.valid+'/'+d.total+'건)'})
    ]));
    rows.appendChild(el('div',{class:'t-kv'},[
      el('span',{class:'k',text:'진성률(확정 건'+(undCnt>0?' · 제외':'')+')'}),
      el('span',{class:'v mono',text:d.decidedValidRate+'% ('+d.valid+'/'+(d.valid+d.falseTotal)+'건)'})
    ]));
    rows.appendChild(el('div',{class:'t-kv'},[
      el('span',{class:'k',text:'가성률(전체 대비)'}),
      el('span',{class:'v mono c-f',text:d.falseRate+'% ('+d.falseTotal+'/'+d.total+'건)'})
    ]));
    if(undCnt>0){
      const undParts=[];
      if(d.pending>0)undParts.push('오픈이슈 '+d.pending+'건');
      if(d.review>0)undParts.push('확인 필요 '+d.review+'건');
      rows.appendChild(el('div',{class:'t-foot',text:'미확정 포함: '+undParts.join(' · ')}));
    }
    tip.appendChild(rows);
    tip.classList.add('show');
    tip.setAttribute('aria-hidden','false');
  }
  function placeTip(x,y){
    const pad=14,rect=tip.getBoundingClientRect();
    let left=x+pad,top=y+pad;
    if(left+rect.width>window.innerWidth-10)left=x-rect.width-pad;
    if(top+rect.height>window.innerHeight-10)top=y-rect.height-pad;
    if(left<8)left=8;if(top<8)top=8;
    tip.style.left=left+'px';tip.style.top=top+'px';
  }
  function hideTip(){
    activeTipEl=null;
    tip.classList.remove('show','rich');
    tip.setAttribute('aria-hidden','true');
  }
  document.addEventListener('pointermove',function(e){
    const node=e.target&&e.target.closest?e.target.closest('[data-tip-heat],[data-tip]'):null;
    if(!node){if(activeTipEl)hideTip();return;}
    const heatRaw=node.getAttribute('data-tip-heat');
    if(heatRaw){
      if(node!==activeTipEl){
        activeTipEl=node;
        try{showHeatTip(JSON.parse(heatRaw));}catch(err){hideTip();return;}
      }
      placeTip(e.clientX,e.clientY);
      return;
    }
    const raw=node.getAttribute('data-tip');
    if(!raw){hideTip();return;}
    if(node!==activeTipEl){activeTipEl=node;showTip(raw);}
    placeTip(e.clientX,e.clientY);
  },{passive:true});
  document.addEventListener('pointerleave',hideTip);
  window.addEventListener('scroll',hideTip,{passive:true,capture:true});

  renderAll();
  replaceHist(window.location.hash?window.location.hash.slice(1):undefined);
})();
</script>
</body>
</html>`;

  const svcFileSuffix =
    scopeService && scopeService !== '__all__' ? `_${sanitizeFilenameToken(scopeService)}` : '';
  return {
    html,
    filename: `jira_qa_report${svcFileSuffix}_${fromMonth}_${toMonth}.html`,
  };
}

export function downloadStandaloneHTMLReport(
  rawResult: AnalysisResult,
  fromMonth: string,
  toMonth: string,
  theme: 'dark' | 'light' = 'dark',
  scopeService?: string,
  options?: Partial<HtmlExportOptions>
) {
  const { html, filename } = buildStandaloneHTMLReport(
    rawResult,
    fromMonth,
    toMonth,
    theme,
    scopeService,
    options
  );
  downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8;' }), filename);
}

