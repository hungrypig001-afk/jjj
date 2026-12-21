import { describe, expect, test } from 'bun:test';
import { ParsedDataset, CriteriaState } from '../src/types/jira';
import { createDefaultCriteriaState, runAnalysis, suggestStrictVerdict } from '../src/utils/engine';
import {
  buildDimensionStats,
  computeLeadTimeDays,
  getAvailableDimensionTabs,
  getPriorityRank,
} from '../src/utils/hqStats';
import { autoMapColumns, parseDatasetConfig } from '../src/utils/parser';
import { buildMarkdownReport } from '../src/utils/exporter';
import { createSixServiceSampleDatasets } from '../src/utils/sampleData';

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
      headers: ['Issue key', 'Summary', 'Status', 'Resolution', 'Created', 'Reporter'],
      mapping: { key: 0, summary: 1, status: 2, resolution: 3, created: 4, reporter: 5 },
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

    const dims = buildDimensionStats(result.issues, 'reporter', 'total', result.services);
    expect(dims.global[0].validRate).toBe(25);
    expect(dims.global[0].decidedValidRate).toBe(50);

    const md = buildMarkdownReport(result, '2026-03', '2026-03');
    expect(md).toContain('진성률(전체 대비)');
    expect(md).toContain('진성률(확정 건 기준)');
    expect(md).toContain('가성률(전체 대비)');
    expect(md).toContain('전체 보고자 순위');
  });
});

describe('Step 2 per-issue overrides inside ComboGroup', () => {
  test('applies criteriaState.issueOverrides to individual Jira issues, group metadata, totals, and clears review blockers', () => {
    const ds = makeDataset({
      id: 'ds-sub',
      serviceName: '결제',
      headers: ['Issue key', 'Summary', 'Status', 'Resolution', 'Created'],
      mapping: { key: 0, summary: 1, status: 2, resolution: 3, created: 4 },
      rows: [
        ['PAY-1', 'Actual bug 1', 'Done', 'Fixed', '2026-03-01'],
        ['PAY-2', 'Actually not a bug', 'Done', 'Fixed', '2026-03-02'],
        ['PAY-3', 'Actual bug 2', 'Done', 'Fixed', '2026-03-03'],
        ['PAY-4', 'Ambiguous QA issue', 'QA Testing', 'Unresolved', '2026-03-04'],
      ],
    });

    const baseResult = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: makeComboCriteria(),
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });

    const pay2 = baseResult.issues.find((i) => i.key === 'PAY-2')!;
    const pay4 = baseResult.issues.find((i) => i.key === 'PAY-4')!;
    expect(baseResult.totals.valid).toBe(3);
    expect(baseResult.totals.review).toBe(1);

    const criteriaWithSubOverrides = makeComboCriteria();
    criteriaWithSubOverrides.issueOverrides = {
      [pay2.uid]: 'not_bug',
      [pay4.uid]: 'pending',
    };

    const updated = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: criteriaWithSubOverrides,
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });

    expect(updated.totals.valid).toBe(2);
    expect(updated.totals.not_bug).toBe(1);
    expect(updated.totals.falseTotal).toBe(1);
    expect(updated.totals.pending).toBe(1);
    expect(updated.totals.review).toBe(0);
    expect(updated.serviceMetrics[0].valid).toBe(2);
    expect(updated.serviceMetrics[0].not_bug).toBe(1);
    expect(updated.roundMetrics[0].valid).toBe(2);

    const uPay1 = updated.issues.find((i) => i.key === 'PAY-1')!;
    const uPay2 = updated.issues.find((i) => i.key === 'PAY-2')!;
    const uPay4 = updated.issues.find((i) => i.key === 'PAY-4')!;
    expect(uPay1.category).toBe('valid');
    expect(uPay2.autoCategory).toBe('not_bug');
    expect(uPay2.category).toBe('not_bug');
    expect(uPay2.groupCategory).toBe('valid');
    expect(uPay2.decisionTrace.startsWith('개별지정 ·')).toBe(true);
    expect(uPay4.category).toBe('pending');
    expect(uPay4.needsReviewFlag).toBe(false);

    const fixedGroup = updated.globalComboGroups.find((g) => g.displayValues.includes('Done'))!;
    expect(fixedGroup.verdict).toBe('valid');
    expect(fixedGroup.individualOverrideCount).toBe(1);
    expect(fixedGroup.verdictCounts).toEqual({ valid: 2, not_bug: 1 });
    expect(fixedGroup.issues.find((item) => item.key === 'PAY-2')?.isIndividuallyOverridden).toBe(true);
    expect(fixedGroup.issues.find((item) => item.key === 'PAY-2')?.groupVerdict).toBe('valid');
    expect(fixedGroup.issues.find((item) => item.key === 'PAY-1')?.isIndividuallyOverridden).toBe(false);

    const qaGroup = updated.globalComboGroups.find((g) => g.displayValues.includes('QA Testing'))!;
    expect(qaGroup.reviewCount).toBe(0);
    expect(qaGroup.needsReview).toBe(false);
    expect(qaGroup.verdict).toBe('review');
    expect(qaGroup.verdictCounts).toEqual({ pending: 1 });

    // Step 4 manual override still takes precedence over Step 2 individual override
    const withStep4Override = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: criteriaWithSubOverrides,
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: { [pay2.uid]: 'duplicate' },
    });
    const finalPay2 = withStep4Override.issues.find((i) => i.key === 'PAY-2')!;
    expect(finalPay2.autoCategory).toBe('not_bug');
    expect(finalPay2.category).toBe('duplicate');
    expect(finalPay2.isOverridden).toBe(true);
  });

  test('supports individual Step 2 overrides in waterfall mode without breaking step funnel counts', () => {
    const ds = makeDataset({
      id: 'ds-sub-wf',
      serviceName: '결제',
      headers: ['Issue key', 'Summary', 'Status', 'Resolution', 'Created'],
      mapping: { key: 0, summary: 1, status: 2, resolution: 3, created: 4 },
      rows: [
        ['PAY-1', 'Real Dup', 'Closed', 'Duplicate', '2026-03-01'],
        ['PAY-2', 'Mistakenly marked Dup', 'Closed', 'Duplicate', '2026-03-02'],
        ['PAY-3', 'Normal Valid', 'Done', 'Fixed', '2026-03-03'],
      ],
    });

    const state = createDefaultCriteriaState();
    state.representativeConfigured = true;
    state.global.mode = 'waterfall';
    state.global.waterfallOrder = 'false_first';
    state.global.falseFields = ['role:resolution'];
    state.global.validFields = ['role:status'];
    state.global.falseVerdicts = { duplicate: 'duplicate' };
    state.global.validVerdicts = { done: 'valid', closed: 'valid' };

    const base = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: state,
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });
    const pay2 = base.issues.find((i) => i.key === 'PAY-2')!;

    state.issueOverrides = { [pay2.uid]: 'pending' };
    const movedToStep2 = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: state,
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });

    const wf = movedToStep2.globalWaterfall!;
    expect(wf.step1.decidedCount).toBe(1);
    expect(wf.step1.remainingCount).toBe(2);
    expect(wf.step2.inputCount).toBe(2);
  });

  test('recomputes monthly, service, round, reasonPareto, and reporter stats when individual Step 2 overrides change', () => {
    const ds = makeDataset({
      id: 'ds-stats-recalc',
      serviceName: '결제',
      headers: ['Issue key', 'Summary', 'Status', 'Resolution', 'Created', 'Reporter'],
      mapping: { key: 0, summary: 1, status: 2, resolution: 3, created: 4, reporter: 5 },
      rows: [
        ['PAY-1', 'Bug 1', 'Done', 'Fixed', '2026-03-01', '홍길동'],
        ['PAY-2', 'Bug 2 changed to not bug', 'Done', 'Fixed', '2026-03-02', '홍길동'],
      ],
    });

    const criteria = makeComboCriteria();
    const before = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: criteria,
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });
    expect(before.totals.validRate).toBe(100);
    expect(before.monthlyMetrics[0].valid).toBe(2);
    expect(before.reasonPareto.length).toBe(0);

    const pay2 = before.issues.find((i) => i.key === 'PAY-2')!;
    criteria.issueOverrides = { [pay2.uid]: 'not_bug' };

    const after = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: criteria,
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });
    expect(after.totals.valid).toBe(1);
    expect(after.totals.falseTotal).toBe(1);
    expect(after.totals.validRate).toBe(50);
    expect(after.totals.decidedValidRate).toBe(50);
    expect(after.monthlyMetrics[0].valid).toBe(1);
    expect(after.monthlyMetrics[0].not_bug).toBe(1);
    expect(after.serviceMetrics[0].validRate).toBe(50);
    expect(after.serviceMonthMetrics[0].not_bug).toBe(1);
    expect(after.roundMetrics[0].valid).toBe(1);
    expect(after.roundMetrics[0].not_bug).toBe(1);
    expect(after.reasonPareto).toHaveLength(1);
    expect(after.reasonPareto[0].category).toBe('not_bug');

    const reporterStats = buildDimensionStats(after.issues, 'reporter', 'total', after.services);
    expect(reporterStats.global[0].valid).toBe(1);
    expect(reporterStats.global[0].falseTotal).toBe(1);
    expect(reporterStats.global[0].validRate).toBe(50);

    const group = after.globalComboGroups.find((g) => g.displayValues.includes('Done'))!;
    expect(group.issues[0].reporter).toBe('홍길동');
  });
});

describe('Reporter & Assignee bilingual detection and sample data parity', () => {
  test('autoMapColumns recognizes both Assignee and Reporter in Korean and English without created/key collisions', () => {
    const koMap = autoMapColumns(['이슈 키', '등록일', '상태', '해결책', '개발자', '보고자', '요약']);
    expect(koMap.key).toBe(0);
    expect(koMap.created).toBe(1);
    expect(koMap.status).toBe(2);
    expect(koMap.resolution).toBe(3);
    expect(koMap.assignee).toBe(4);
    expect(koMap.reporter).toBe(5);
    expect(koMap.summary).toBe(6);

    const enMap = autoMapColumns(['Issue key', 'Created', 'Assignee', 'Reporter', 'Summary']);
    expect(enMap.assignee).toBe(2);
    expect(enMap.reporter).toBe(3);

    const koVariantMap = autoMapColumns(['키', '생성일', '담당자', '등록자', '제목']);
    expect(koVariantMap.created).toBe(1);
    expect(koVariantMap.assignee).toBe(2);
    expect(koVariantMap.reporter).toBe(3);
  });

  test('sample datasets populate Reporter (not Assignee), keep 위타짱짱맨 top reporter, and place 보고자 first without 담당자 tab', () => {
    const sample = createSixServiceSampleDatasets();
    const parsed = sample.datasets.map(parseDatasetConfig);
    expect(parsed[0].headers).toContain('Reporter');
    expect(parsed[0].headers).not.toContain('Assignee');
    expect(parsed[0].mapping.reporter).toBeDefined();
    expect(parsed[0].mapping.assignee).toBeUndefined();

    const criteria = makeComboCriteria();
    const result = runAnalysis({
      datasets: parsed,
      serviceGroupMode: 'key_prefix',
      prefixNames: sample.prefixNames,
      criteriaState: criteria,
      fromMonth: '2026-01',
      toMonth: '2026-06',
      dateBasis: 'created',
      overrides: {},
    });

    const tabs = getAvailableDimensionTabs(result.issues);
    expect(tabs[0]).toEqual({ id: 'reporter', label: '보고자' });
    expect(tabs.some((t) => t.id === 'assignee')).toBe(false);

    const payIssues = result.issues.filter((i) => i.service === sample.prefixNames.PAY);
    const payReporters = buildDimensionStats(payIssues, 'reporter', 'total', [sample.prefixNames.PAY]);
    expect(payReporters.global[0].label).toBe('위타짱짱맨');
  });
});


