import { describe, expect, test } from 'bun:test';
import { CriteriaState, JIRA_ISSUE_BASE_URL, ParsedDataset } from '../src/types/jira';
import { createDefaultCriteriaState, runAnalysis } from '../src/utils/engine';
import {
  buildStandaloneHTMLReport,
  DEFAULT_HTML_EXPORT_OPTIONS,
  HTML_EXPORT_PRESETS,
} from '../src/utils/exporter';

function makeSampleResult() {
  const ds: ParsedDataset = {
    id: 'ds-html-test',
    fileName: 'html_test.csv',
    serviceName: 'PayService',
    headerRow: 0,
    detectedDelimiter: 'comma',
    dataRowCount: 3,
    headers: [
      'Key',
      'Summary',
      'Created',
      'Status',
      'Resolution',
      'Priority',
      'Assignee',
      'Reporter',
      'Issue Type',
      'Components',
      'Labels',
    ],
    rows: [
      [
        'PAY-901',
        '결제 버튼 응답 없음 시크릿제목',
        '2026-03-02',
        'Done',
        'Fixed',
        'High',
        '김철수담당',
        '이영희보고',
        'Bug',
        'Checkout',
        'ios',
      ],
      [
        'PAY-902',
        '중복 결제 화면 노출 테스트제목',
        '2026-03-04',
        'Closed',
        'Duplicate',
        'Medium',
        '박민수담당',
        '최지우보고',
        'Bug',
        'Billing',
        'android',
      ],
      [
        'PAY-903',
        '검토 대기 이슈 메모테스트',
        '2026-03-06',
        'Closed',
        '',
        'Low',
        '정수진담당',
        '한도윤보고',
        'Bug',
        'UI',
        'web',
      ],
    ],
    mapping: {
      key: 0,
      summary: 1,
      created: 2,
      status: 3,
      resolution: 4,
      priority: 5,
      assignee: 6,
      reporter: 7,
      issueType: 8,
      component: 9,
      labels: 10,
    },
  };

  const criteria: CriteriaState = createDefaultCriteriaState();
  criteria.representativeConfigured = true;
  criteria.global.mode = 'combo';
  criteria.global.comboFields = ['role:status', 'role:resolution'];

  return runAnalysis({
    datasets: [ds],
    serviceGroupMode: 'file',
    prefixNames: {},
    criteriaState: criteria,
    fromMonth: '2026-03',
    toMonth: '2026-03',
    dateBasis: 'created',
    overrides: {},
  });
}

function extractInlineScript(html: string): string {
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('No <script> tag found');
  return m[1];
}

function extractDataJson(html: string): {
  meta: Record<string, unknown>;
  issues: Array<Record<string, unknown>>;
} {
  const m = html.match(/const DATA=([\s\S]*?);\n  const OPTS=/);
  if (!m) throw new Error('DATA payload not found');
  return JSON.parse(m[1]);
}

describe('HTML Export Options', () => {
  const result = makeSampleResult();

  test('default options omit #sec-list (includeIssueList: false) and preserve 6 summary sections and valid JS', () => {
    expect(DEFAULT_HTML_EXPORT_OPTIONS.includeIssueList).toBe(false);
    const { html, filename } = buildStandaloneHTMLReport(
      result,
      '2026-03',
      '2026-03',
      'dark',
      undefined,
      DEFAULT_HTML_EXPORT_OPTIONS
    );
    expect(filename).toBe('jira_qa_report_2026-03_2026-03.html');
    expect(() => new Function(extractInlineScript(html))).not.toThrow();

    for (const id of [
      'sec-monthly',
      'sec-services',
      'sec-rounds',
      'sec-heatmap',
      'sec-breakdown',
      'sec-round-table',
    ]) {
      expect(html).toContain(`id="${id}"`);
      expect(html).toContain(`href="#${id}"`);
    }
    expect(html).not.toContain('id="sec-list"');
    expect(html).not.toContain('href="#sec-list"');
    expect(html).toContain('id="themeBtn"');
    expect(html).toContain('id="printBtn"');
    expect(html).toContain('id="jumpBar"');
    expect(html).toContain('id="svcBar"');
    expect(html).toContain('html lang="ko" class="dark"');
    expect(html).toContain('Pretendard Variable');
    expect(html).toContain('IBM Plex Mono');
    expect(html).not.toContain('svc-rdot');
    expect(html).not.toContain('border-left-width:4px');
    expect(html).not.toContain('border-top-width:3px');

    const data = extractDataJson(html);
    expect(data.meta.issueBaseUrl).toBeUndefined();
    expect(data.issues[0].key).toBeUndefined();
    expect(data.issues[0].sum).toBeUndefined();
    expect(data.issues[0].rep).toBe('이영희보고');
    expect(data.issues[0].asg).toBeUndefined();
    expect(html).toContain('보고자 · 우선순위');
    expect(html).not.toContain('담당자 · 우선순위');
  });

  test('full preset includes all 7 sections, links, traces, status, reporter, and valid JS', () => {
    const { html } = buildStandaloneHTMLReport(
      result,
      '2026-03',
      '2026-03',
      'dark',
      undefined,
      HTML_EXPORT_PRESETS.full
    );
    expect(() => new Function(extractInlineScript(html))).not.toThrow();

    for (const id of [
      'sec-monthly',
      'sec-services',
      'sec-rounds',
      'sec-heatmap',
      'sec-breakdown',
      'sec-round-table',
      'sec-list',
    ]) {
      expect(html).toContain(`id="${id}"`);
      expect(html).toContain(`href="#${id}"`);
    }

    const data = extractDataJson(html);
    expect(data.meta.issueBaseUrl).toBe(JIRA_ISSUE_BASE_URL);
    expect(data.issues[0].key).toBe('PAY-901');
    expect(data.issues[0].sum).toBe('결제 버튼 응답 없음 시크릿제목');
    expect(data.issues[0].st).toBe('Done');
    expect(data.issues[0].rep).toBe('이영희보고');
    expect(typeof data.issues[0].trace).toBe('string');
  });

  test('includeIssueList: false omits #sec-list, jump link, URL, keys, summaries, status, and traces', () => {
    const { html } = buildStandaloneHTMLReport(result, '2026-03', '2026-03', 'light', undefined, {
      includeIssueList: false,
    });
    expect(() => new Function(extractInlineScript(html))).not.toThrow();
    expect(html).not.toContain('id="sec-list"');
    expect(html).not.toContain('href="#sec-list"');
    expect(html).not.toContain(JIRA_ISSUE_BASE_URL);
    expect(html).not.toContain('PAY-901');
    expect(html).not.toContain('결제 버튼 응답 없음 시크릿제목');
    expect(html).not.toContain('1단계');

    const data = extractDataJson(html);
    expect(data.meta.issueBaseUrl).toBeUndefined();
    for (const row of data.issues) {
      expect(row.key).toBeUndefined();
      expect(row.sum).toBeUndefined();
      expect(row.st).toBeUndefined();
      expect(row.res).toBeUndefined();
      expect(row.trace).toBeUndefined();
      expect(row.revNote).toBeUndefined();
    }
  });

  test('includeIssueLinks: false removes base URL while keeping issue keys as plain text', () => {
    const { html } = buildStandaloneHTMLReport(result, '2026-03', '2026-03', 'light', undefined, {
      includeIssueList: true,
      includeIssueLinks: false,
    });
    expect(() => new Function(extractInlineScript(html))).not.toThrow();
    expect(html).toContain('id="sec-list"');
    expect(html).toContain('PAY-901');
    expect(html).not.toContain(JIRA_ISSUE_BASE_URL);

    const data = extractDataJson(html);
    expect(data.meta.issueBaseUrl).toBeUndefined();
  });

  test('includeDecisionTrace: false and includeStatusResolution: false scrub corresponding fields', () => {
    const { html } = buildStandaloneHTMLReport(result, '2026-03', '2026-03', 'light', undefined, {
      includeIssueList: true,
      includeDecisionTrace: false,
      includeStatusResolution: false,
    });
    expect(() => new Function(extractInlineScript(html))).not.toThrow();
    const data = extractDataJson(html);
    for (const row of data.issues) {
      expect(row.trace).toBeUndefined();
      expect(row.crit).toBeUndefined();
      expect(row.revNote).toBeUndefined();
      expect(row.st).toBeUndefined();
      expect(row.res).toBeUndefined();
    }
  });

  test('includeAssignee: false removes reporter names and updates breakdown heading', () => {
    const { html } = buildStandaloneHTMLReport(result, '2026-03', '2026-03', 'light', undefined, {
      includeAssignee: false,
    });
    expect(() => new Function(extractInlineScript(html))).not.toThrow();
    expect(html).not.toContain('김철수담당');
    expect(html).not.toContain('박민수담당');
    expect(html).not.toContain('이영희보고');
    expect(html).not.toContain('최지우보고');
    expect(html).toContain('우선순위 · 유형 세부 집계');

    const data = extractDataJson(html);
    for (const row of data.issues) {
      expect(row.asg).toBeUndefined();
      expect(row.rep).toBeUndefined();
    }
  });

  test('disabling sections renumbers remaining sections sequentially', () => {
    const { html } = buildStandaloneHTMLReport(result, '2026-03', '2026-03', 'light', undefined, {
      includeMonthly: false,
      includeServices: true,
      includeRounds: false,
      includeHeatmap: false,
      includeBreakdown: false,
      includeRoundTable: true,
      includeIssueList: false,
    });
    expect(() => new Function(extractInlineScript(html))).not.toThrow();
    expect(html).not.toContain('id="sec-monthly"');
    expect(html).not.toContain('id="sec-rounds"');
    expect(html).not.toContain('id="sec-heatmap"');
    expect(html).not.toContain('id="sec-breakdown"');
    expect(html).not.toContain('id="sec-list"');
    expect(html).toMatch(/id="sec-services"[\s\S]*?<span class="sec-num mono">01<\/span>/);
    expect(html).toMatch(/id="sec-round-table"[\s\S]*?<span class="sec-num mono">02<\/span>/);
  });

  test('UI control toggles remove navstrip, actions, theme/print buttons and apply barMode/themeMode', () => {
    const { html } = buildStandaloneHTMLReport(result, '2026-03', '2026-03', 'dark', undefined, {
      includeNavBar: false,
      includeServiceFilter: false,
      includeThemeToggle: false,
      includePrintButton: false,
      defaultBarMode: 'detail',
      themeMode: 'light',
    });
    expect(() => new Function(extractInlineScript(html))).not.toThrow();
    expect(html).not.toContain('<nav class="navstrip"');
    expect(html).not.toContain('<div class="actions">');
    expect(html).not.toContain('id="themeBtn"');
    expect(html).not.toContain('id="printBtn"');
    expect(html).toContain('barMode:"detail"');
    expect(html).toContain('<html lang="ko" class="">');
  });

  test('all presets and all-sections-off produce syntactically valid JS', () => {
    for (const preset of Object.values(HTML_EXPORT_PRESETS)) {
      const { html } = buildStandaloneHTMLReport(result, '2026-03', '2026-03', 'dark', undefined, preset);
      expect(() => new Function(extractInlineScript(html))).not.toThrow();
    }

    const { html: minimal } = buildStandaloneHTMLReport(
      result,
      '2026-03',
      '2026-03',
      'light',
      undefined,
      {
        includeMonthly: false,
        includeServices: false,
        includeRounds: false,
        includeHeatmap: false,
        includeBreakdown: false,
        includeRoundTable: false,
        includeIssueList: false,
        includeIssueLinks: false,
        includeDecisionTrace: false,
        includeStatusResolution: false,
        includeAssignee: false,
        includeNavBar: false,
        includeServiceFilter: false,
        includeThemeToggle: false,
        includePrintButton: false,
      }
    );
    expect(() => new Function(extractInlineScript(minimal))).not.toThrow();
    expect(minimal).not.toContain('<main class="main">');
  });
});
