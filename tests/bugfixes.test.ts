import { describe, expect, test } from 'bun:test';
import { ParsedDataset, CriteriaState } from '../src/types/jira';
import { createDefaultCriteriaState, runAnalysis, suggestStrictVerdict } from '../src/utils/engine';
import { buildDimensionStats, computeLeadTimeDays, getPriorityRank } from '../src/utils/hqStats';
import { buildMarkdownReport } from '../src/utils/exporter';

function makeDataset(partial: Partial<ParsedDataset> & Pick<ParsedDataset, 'id' | 'serviceName' | 'headers' | 'rows' | 'mapping'>): ParsedDataset {
  return {
    headerRow: 0,
    detectedDelimiter: 'comma',
    dataRowCount: partial.rows.length,
    ...partial,
  };
}

function makeComboCriteria(fields: string[] = ['role:status', 'role:resolution']): CriteriaState {
  const state = createDefaultCriteriaState();
  state.representativeConfigured = true;
  state.global.mode = 'combo';
  state.global.comboFields = fields;
  return state;
}

describe('Priority Ranking (B.5)', () => {
  test('maps English and Korean priority labels to expected rank order', () => {
    const testCases = [
      { label: 'Highest', expected: 0 },
      { label: '최상', expected: 0 },
      { label: '매우 높음', expected: 0 },
      { label: 'High', expected: 2 },
      { label: '상', expected: 2 },
      { label: 'Medium', expected: 3 },
      { label: '중', expected: 3 },
      { label: 'Low', expected: 4 },
      { label: '하', expected: 4 },
      { label: 'Lowest', expected: 5 },
      { label: '최하', expected: 5 },
      { label: '매우 낮음', expected: 5 },
      { label: 'Trivial', expected: 5 },
    ];
    for (const tc of testCases) {
      expect(getPriorityRank(tc.label)).toBe(tc.expected);
    }
  });
});

describe('Resolution Unresolved (A.1)', () => {
  test('resolution-only criterion treats Unresolved as empty', () => {
    expect(suggestStrictVerdict(['role:resolution'], ['Unresolved'], 'Open', 'Unresolved').verdict).toBe('pending');
    expect(suggestStrictVerdict(['role:resolution'], ['Unresolved'], 'In Progress', 'Unresolved').verdict).toBe('pending');
    expect(suggestStrictVerdict(['role:resolution'], ['Unresolved'], 'QA Testing', 'Unresolved').verdict).toBe('review');
  });

  test('status + resolution combo preserves existing classification', () => {
    expect(suggestStrictVerdict(['role:status', 'role:resolution'], ['Open', 'Unresolved'], 'Open', 'Unresolved').verdict).toBe('pending');
    expect(suggestStrictVerdict(['role:status', 'role:resolution'], ['In Progress', 'Unresolved'], 'In Progress', 'Unresolved').verdict).toBe('pending');
    expect(suggestStrictVerdict(['role:status', 'role:resolution'], ['QA Testing', 'Unresolved'], 'QA Testing', 'Unresolved').verdict).toBe('review');
  });
});

describe('Item 1: Cross-file duplicate issue key dedup', () => {
  test('keeps first row and emits 1 warning mentioning filename, row, and key in key_prefix mode', () => {
    const headers = ['Issue key', 'Summary', 'Status', 'Resolution', 'Created'];
    const mapping = { key: 0, summary: 1, status: 2, resolution: 3, created: 4 };
    const ds1 = makeDataset({
      id: 'ds1',
      serviceName: 'FileA',
      sourceFileName: 'file_a.csv',
      headers,
      mapping,
      rows: [
        ['PAY-1', 'One', 'Done', 'Fixed', '2026-03-01'],
        ['PAY-2', 'Two Original', 'Done', 'Fixed', '2026-03-02'],
      ],
    });
    const ds2 = makeDataset({
      id: 'ds2',
      serviceName: 'FileB',
      sourceFileName: 'file_b.csv',
      headers,
      mapping,
      rows: [
        ['PAY-2', 'Two Duplicate', 'Closed', 'Duplicate', '2026-03-03'],
        ['PAY-3', 'Three', 'Done', 'Fixed', '2026-03-04'],
      ],
    });

    const result = runAnalysis({
      datasets: [ds1, ds2],
      serviceGroupMode: 'key_prefix',
      prefixNames: { PAY: '결제' },
      criteriaState: makeComboCriteria(),
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });

    expect(result.totals.total).toBe(3);
    const dupRow = result.issues.find((i) => i.key === 'PAY-2');
    expect(dupRow?.summary).toBe('Two Original');

    const crossWarnings = result.warnings.filter((w) => w.type === 'duplicate_key_cross');
    expect(crossWarnings).toHaveLength(1);
    expect(crossWarnings[0].message).toContain('file_b.csv');
    expect(crossWarnings[0].message).toContain('PAY-2');
    expect(crossWarnings[0].message).toContain('2행');
  });
});

describe('Item 2: Repeated multi-value column header merging', () => {
  test('merges duplicate Labels, Sprint, and single non-empty values without overwriting', () => {
    const ds = makeDataset({
      id: 'ds-multi',
      serviceName: '결제',
      headers: [
        'Issue key',
        'Summary',
        'Status',
        'Resolution',
        'Created',
        'Labels',
        'Labels',
        'Labels',
        'Sprint',
        'Sprint',
        'Components',
        'Components',
        'Components',
      ],
      mapping: {
        key: 0,
        summary: 1,
        status: 2,
        resolution: 3,
        created: 4,
        labels: 5,
        component: 10,
      },
      rows: [
        [
          'PAY-10',
          'Multi',
          'Done',
          'Fixed',
          '2026-03-10',
          'login',
          'crash',
          'ios',
          'S1',
          'S2',
          'pay',
          '',
          '',
        ],
        [
          'PAY-11',
          'Dedup',
          'Done',
          'Fixed',
          '2026-03-11',
          'ios',
          'ios',
          'login',
          'S1',
          '',
          '',
          'wallet',
          'wallet',
        ],
      ],
    });

    const result = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: makeComboCriteria(),
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });

    const i1 = result.issues.find((i) => i.key === 'PAY-10')!;
    expect(i1.labels).toBe('login, crash, ios');
    expect(i1.rawRow['Labels']).toBe('login, crash, ios');
    expect(i1.rawRow['Sprint']).toBe('S1, S2');
    expect(i1.component).toBe('pay');
    expect(i1.rawRow['Components']).toBe('pay');

    const i2 = result.issues.find((i) => i.key === 'PAY-11')!;
    expect(i2.labels).toBe('ios, login');
    expect(i2.rawRow['Labels']).toBe('ios, login');
    expect(i2.rawRow['Sprint']).toBe('S1');
    expect(i2.component).toBe('wallet');
  });
});

describe('Item 3: Waterfall step counts match actual classification', () => {
  test('false_first waterfall counts only issues decided in step 1', () => {
    const ds = makeDataset({
      id: 'ds-wf',
      serviceName: '결제',
      headers: ['Issue key', 'Summary', 'Status', 'Resolution', 'Created'],
      mapping: { key: 0, summary: 1, status: 2, resolution: 3, created: 4 },
      rows: [
        ['PAY-1', 'Dup but Open', 'Open', 'Duplicate', '2026-03-01'],
        ['PAY-2', 'Dup Closed', 'Closed', 'Duplicate', '2026-03-02'],
        ['PAY-3', 'Dup Done', 'Done', 'Duplicate', '2026-03-03'],
      ],
    });

    const state = createDefaultCriteriaState();
    state.representativeConfigured = true;
    state.global.mode = 'waterfall';
    state.global.waterfallOrder = 'false_first';
    state.global.falseFields = ['role:resolution'];
    state.global.validFields = ['role:status'];
    state.global.falseVerdicts = {};
    state.global.validVerdicts = {};

    const result = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: state,
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });

    const wf = result.globalWaterfall!;
    expect(wf.step1.decidedCount).toBe(2);
    expect(result.totals.falseTotal).toBe(2);
    expect(result.totals.review).toBe(1);
    expect(wf.step2.groups.reduce((a, g) => a + g.count, 0)).toBe(1);
  });

  test('valid_first waterfall step 2 fallback trace uses 2단계 prefix and counts false remaining', () => {
    const ds = makeDataset({
      id: 'ds-wf2',
      serviceName: '결제',
      headers: ['Issue key', 'Summary', 'Status', 'Resolution', 'Created'],
      mapping: { key: 0, summary: 1, status: 2, resolution: 3, created: 4 },
      rows: [
        ['PAY-1', 'Valid Fixed', 'Closed', 'Fixed', '2026-03-01'],
        ['PAY-2', 'Dup Closed', 'Closed', 'Duplicate', '2026-03-02'],
      ],
    });

    const state = createDefaultCriteriaState();
    state.representativeConfigured = true;
    state.global.mode = 'waterfall';
    state.global.waterfallOrder = 'valid_first';
    state.global.validFields = ['role:resolution'];
    state.global.falseFields = ['role:resolution'];
    state.global.validVerdicts = { fixed: 'valid' };
    state.global.falseVerdicts = { duplicate: 'duplicate' };

    const result = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: state,
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });

    const wf = result.globalWaterfall!;
    expect(wf.step1.decidedCount).toBe(1);
    expect(wf.step2.decidedCount).toBe(1);
    expect(result.issues.find((i) => i.key === 'PAY-2')?.decisionTrace.startsWith('2단계 ')).toBe(true);
  });
});

describe('Item 4: dateOrder propagation and warnings', () => {
  test('parses MDY vs DMY per dataset, emits ambiguous/mixed warnings, and uses dateOrder for lead time', () => {
    const dsMdy = makeDataset({
      id: 'ds-mdy',
      serviceName: 'MDY서비스',
      sourceFileName: 'mdy.csv',
      dateOrder: 'MDY',
      headers: ['Issue key', 'Summary', 'Status', 'Resolution', 'Created', 'Resolved'],
      mapping: { key: 0, summary: 1, status: 2, resolution: 3, created: 4, resolved: 5 },
      rows: [
        ['MDY-1', 'Ambig', 'Done', 'Fixed', '05/03/2026', '05/08/2026'],
        ['MDY-2', 'Explicit DMY', 'Done', 'Fixed', '15/03/2026', '18/03/2026'],
      ],
    });
    const dsDmy = makeDataset({
      id: 'ds-dmy',
      serviceName: 'DMY서비스',
      sourceFileName: 'dmy.csv',
      dateOrder: 'DMY',
      headers: ['Issue key', 'Summary', 'Status', 'Resolution', 'Created', 'Resolved'],
      mapping: { key: 0, summary: 1, status: 2, resolution: 3, created: 4, resolved: 5 },
      rows: [['DMY-1', 'DmyRow', 'Done', 'Fixed', '05/03/2026', '10/03/2026']],
    });

    const result = runAnalysis({
      datasets: [dsMdy, dsDmy],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: makeComboCriteria(),
      fromMonth: '2026-01',
      toMonth: '2026-12',
      dateBasis: 'created',
      overrides: {},
    });

    const mdy1 = result.issues.find((i) => i.key === 'MDY-1')!;
    const mdy2 = result.issues.find((i) => i.key === 'MDY-2')!;
    const dmy1 = result.issues.find((i) => i.key === 'DMY-1')!;

    expect(mdy1.day).toBe('2026-05-03');
    expect(mdy1.dateOrder).toBe('MDY');
    expect(mdy2.day).toBe('2026-03-15');
    expect(dmy1.day).toBe('2026-03-05');
    expect(dmy1.dateOrder).toBe('DMY');

    expect(computeLeadTimeDays(mdy1)).toBe(5);
    expect(computeLeadTimeDays(dmy1)).toBe(5);

    const ambigWarnings = result.warnings.filter((w) => w.type === 'ambiguous_date');
    const mixedWarnings = result.warnings.filter((w) => w.type === 'mixed_date_order');
    expect(ambigWarnings.length).toBeGreaterThanOrEqual(2);
    expect(ambigWarnings.some((w) => w.message.includes('월/일') && w.message.includes('mdy.csv'))).toBe(true);
    expect(ambigWarnings.some((w) => w.message.includes('일/월') && w.message.includes('dmy.csv'))).toBe(true);
    expect(mixedWarnings).toHaveLength(1);
  });
});

describe('Item 6: decidedValidRate and denominator labeling', () => {
  test('computes validRate (all) vs decidedValidRate (excluding open/review) across stats and markdown report', () => {
    const ds = makeDataset({
      id: 'ds-rate',
      serviceName: '결제',
      headers: ['Issue key', 'Summary', 'Status', 'Resolution', 'Created', 'Assignee'],
      mapping: { key: 0, summary: 1, status: 2, resolution: 3, created: 4, assignee: 5 },
      rows: [
        ['PAY-1', 'Valid1', 'Done', 'Fixed', '2026-03-01', 'Alice'],
        ['PAY-2', 'Dup1', 'Closed', 'Duplicate', '2026-03-02', 'Alice'],
        ['PAY-3', 'Open1', 'Open', 'Unresolved', '2026-03-03', 'Alice'],
        ['PAY-4', 'Review1', 'QA Testing', 'Unresolved', '2026-03-04', 'Alice'],
      ],
    });

    const result = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: makeComboCriteria(),
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });

    // 1 valid, 1 false, 1 open, 1 review => total=4 => all=25%, decided=50%
    expect(result.totals.validRate).toBe(25);
    expect(result.totals.decidedValidRate).toBe(50);
    expect(result.serviceMetrics[0].decidedValidRate).toBe(50);
    expect(result.roundMetrics[0].decidedValidRate).toBe(50);
    expect(result.monthlyMetrics[0].decidedValidRate).toBe(50);

    const dims = buildDimensionStats(result.issues, 'assignee', 'total', result.services);
    expect(dims.global[0].validRate).toBe(25);
    expect(dims.global[0].decidedValidRate).toBe(50);

    const md = buildMarkdownReport(result, '2026-03', '2026-03');
    expect(md).toContain('진성률(전체 대비)');
    expect(md).toContain('진성률(확정 건 기준)');
    expect(md).toContain('가성률(전체 대비)');
  });
});
