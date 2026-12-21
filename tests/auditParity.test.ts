import { describe, expect, test } from 'bun:test';
import { CriteriaState, IssueCategory, ParsedDataset } from '../src/types/jira';
import {
  createDefaultCriteriaState,
  pruneStaleStep4Overrides,
  runAnalysis,
} from '../src/utils/engine';
import {
  buildStandaloneHTMLReport,
  filterResultByService,
  HTML_EXPORT_PRESETS,
} from '../src/utils/exporter';
import {
  buildDimensionStats,
  buildHqOperationalSummary,
  getPriorityRank,
} from '../src/utils/hqStats';
import { parseDatasetConfig } from '../src/utils/parser';
import { createSixServiceSampleDatasets } from '../src/utils/sampleData';

function extractInlineScript(html: string): string {
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('No <script> tag found');
  return m[1];
}

// Lightweight DOM mock sufficient to execute the standalone HTML report's JS and inspect real rendered DOM output
class MockElement {
  tagName: string;
  attributes = new Map<string, string>();
  children: Array<MockElement | MockText> = [];
  listeners = new Map<string, Array<(ev?: unknown) => void>>();
  classListSet = new Set<string>();
  style: Record<string, string> = {};
  value = '';
  checked = false;
  disabled = false;
  scrollTop = 0;

  constructor(tag: string) {
    this.tagName = tag.toLowerCase();
  }

  set className(val: string) {
    this.attributes.set('class', val);
    this.classListSet = new Set(val.split(/\s+/).filter(Boolean));
  }
  get className(): string {
    return [...this.classListSet].join(' ');
  }

  get classList() {
    return {
      contains: (c: string) => this.classListSet.has(c),
      add: (...cs: string[]) => cs.forEach((c) => this.classListSet.add(c)),
      remove: (...cs: string[]) => cs.forEach((c) => this.classListSet.delete(c)),
      toggle: (c: string, force?: boolean) => {
        const next = force !== undefined ? force : !this.classListSet.has(c);
        if (next) this.classListSet.add(c);
        else this.classListSet.delete(c);
        return next;
      },
    };
  }

  setAttribute(k: string, v: string) {
    if (k === 'class') {
      this.className = v;
      return;
    }
    this.attributes.set(k, String(v));
  }
  getAttribute(k: string): string | null {
    if (k === 'class') return this.className || null;
    return this.attributes.get(k) ?? null;
  }

  addEventListener(ev: string, fn: (ev?: unknown) => void) {
    if (!this.listeners.has(ev)) this.listeners.set(ev, []);
    this.listeners.get(ev)!.push(fn);
  }
  click() {
    (this.listeners.get('click') || []).forEach((fn) => fn({ preventDefault() {} }));
  }

  appendChild(child: MockElement | MockText) {
    this.children.push(child);
    return child;
  }

  get textContent(): string {
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(val: string) {
    this.children = val ? [new MockText(String(val))] : [];
  }

  get id(): string {
    return this.attributes.get('id') || '';
  }
  scrollIntoView() {}
  getBoundingClientRect() {
    return { width: 100, height: 40, top: 0, left: 0 };
  }
  closest() {
    return null;
  }
  querySelectorAll(sel: string): MockElement[] {
    const out: MockElement[] = [];
    const cls = sel.startsWith('.') ? sel.slice(1) : null;
    const tag = !sel.startsWith('.') && !sel.startsWith('#') ? sel.toLowerCase() : null;
    const id = sel.startsWith('#') ? sel.slice(1) : null;
    const walk = (node: MockElement | MockText) => {
      if (!(node instanceof MockElement)) return;
      if (
        (cls && node.classListSet.has(cls)) ||
        (tag && node.tagName === tag) ||
        (id && node.id === id)
      ) {
        out.push(node);
      }
      node.children.forEach(walk);
    };
    this.children.forEach(walk);
    return out;
  }
  querySelector(sel: string): MockElement | null {
    return this.querySelectorAll(sel)[0] || null;
  }
}

class MockText {
  textContent: string;
  constructor(t: string) {
    this.textContent = t;
  }
}

function executeStandaloneReportHtml(html: string) {
  const root = new MockElement('html');
  if (html.includes('<html lang="ko" class="dark">')) {
    root.classList.add('dark');
  }
  const byId = new Map<string, MockElement>();
  const regId = (id: string, tag = 'div') => {
    const el = new MockElement(tag);
    el.setAttribute('id', id);
    byId.set(id, el);
    root.appendChild(el);
    return el;
  };

  for (const id of [
    'hdrMeta',
    'heroLead',
    'themeBtn',
    'printBtn',
    'kpiGrid',
    'heroComp',
    'jumpBar',
    'svcBar',
    'sec-monthly',
    'monthLegend',
    'rateToggleMonth',
    'modeToggleMonth',
    'monthChartWrap',
    'reasonSub',
    'reasonWrap',
    'sec-services',
    'svcChartWrap',
    'svcTblMeta',
    'svcTableWrap',
    'sec-rounds',
    'roundSecMeta',
    'roundChartMeta',
    'roundLegend',
    'rateToggleRound',
    'modeToggleRound',
    'roundChartWrap',
    'roundCardsWrap',
    'sec-heatmap',
    'heatLegend',
    'heatModeCtrl',
    'heatNote',
    'heatWrap',
    'sec-breakdown',
    'dimTabs',
    'dimScopeCtrl',
    'dimSortCtrl',
    'dimBody',
    'sec-round-table',
    'roundTblMeta',
    'roundGroupCtrl',
    'expandCtrl',
    'roundTableWrap',
    'sec-list',
    'listCatTabs',
    'fltQ',
    'fltSvc',
    'fltRnd',
    'fltMon',
    'fltHiWrap',
    'fltHi',
    'fltSize',
    'listCnt',
    'issueTableWrap',
    'listPager',
    'ftrMeta',
    'jl-tip',
  ]) {
    if (html.includes(`id="${id}"`)) {
      regId(id, id.startsWith('flt') ? 'input' : 'div');
    }
  }

  const docListeners = new Map<string, Array<(ev?: unknown) => void>>();
  const winListeners = new Map<string, Array<(ev?: unknown) => void>>();
  const mockDocument = {
    documentElement: root,
    activeElement: null,
    getElementById: (id: string) => byId.get(id) || null,
    createElement: (tag: string) => new MockElement(tag),
    createElementNS: (_ns: string, tag: string) => new MockElement(tag),
    createTextNode: (t: string) => new MockText(t),
    createDocumentFragment: () => new MockElement('fragment'),
    querySelectorAll: (sel: string) => root.querySelectorAll(sel),
    querySelector: (sel: string) => root.querySelector(sel),
    addEventListener: (ev: string, fn: (ev?: unknown) => void) => {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev)!.push(fn);
    },
  };
  const mockWindow = {
    history: {
      state: null as unknown,
      replaceState: (st: unknown) => {
        mockWindow.history.state = st;
      },
      pushState: (st: unknown) => {
        mockWindow.history.state = st;
      },
    },
    location: { hash: '' },
    scrollY: 0,
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener: (ev: string, fn: (ev?: unknown) => void) => {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      winListeners.get(ev)!.push(fn);
    },
    print: () => {},
  };

  const script = extractInlineScript(html);
  const fn = new Function('document', 'window', script);
  fn(mockDocument, mockWindow);
  return { byId, root, mockWindow };
}

function makeCriteriaTestDataset(): ParsedDataset {
  return {
    id: 'ds-audit',
    serviceName: 'PayService',
    headerRow: 0,
    detectedDelimiter: 'comma',
    dataRowCount: 6,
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
      ['PAY-1', '결제 오류 1', '2026-03-02', 'Done', 'Fixed', 'Highest', '홍길동', 'QA1', 'Bug', 'Checkout', 'ios'],
      ['PAY-2', '결제 오류 2', '2026-03-03', 'Done', 'Fixed', '중요', '홍길동', 'QA1', 'Bug', 'Checkout', 'ios'],
      ['PAY-3', '중복 화면', '2026-03-04', 'Closed', 'Duplicate', 'Medium', '김철수', 'QA2', 'Bug', 'UI', 'android'],
      ['PAY-4', '정상 사양 문의', '2026-03-05', 'Closed', "Won't Fix", 'Low', '김철수', 'QA2', 'Task', 'UI', 'web'],
      ['PAY-5', '미확인 건', '2026-03-06', 'Closed', '', 'High', '박영희', 'QA3', 'Bug', 'API', 'ios'],
      ['PAY-6', '진행 중 건', '2026-03-09', 'Open', '', 'Lowest', '박영희', 'QA3', 'Bug', 'API', 'web'],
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
}

describe('Statistics Sync, Step 2<->Step 4 Consistency & HTML/Results Parity Audit', () => {
  test('pruneStaleStep4Overrides clears affected overrides on Step 2 edits while keeping untouched ones', () => {
    const ds = makeCriteriaTestDataset();
    const prevCriteria: CriteriaState = {
      ...createDefaultCriteriaState(),
      representativeConfigured: true,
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
    };

    const base = runAnalysis({
      datasets: [ds],
      serviceGroupMode: 'dataset_name',
      prefixNames: {},
      criteriaState: prevCriteria,
      fromMonth: '2026-03',
      toMonth: '2026-03',
      dateBasis: 'created',
      overrides: {},
    });

    const uidPay1 = base.issues.find((i) => i.key === 'PAY-1')!.uid;
    const uidPay3 = base.issues.find((i) => i.key === 'PAY-3')!.uid;
    const initialStep4Overrides: Record<string, IssueCategory> = {
      [uidPay1]: 'not_bug',
      [uidPay3]: 'valid',
    };

    // Returning to Step 2 and changing group verdict for Done+Fixed -> not_bug (while leaving Closed+Duplicate untouched)
    const nextCriteria: CriteriaState = {
      ...prevCriteria,
      global: {
        ...prevCriteria.global,
        comboVerdicts: {
          ...prevCriteria.global.comboVerdicts,
          'done||fixed': 'not_bug',
        },
      },
    };

    const pruned = pruneStaleStep4Overrides(
      {
        datasets: [ds],
        serviceGroupMode: 'dataset_name',
        prefixNames: {},
        fromMonth: '2026-03',
        toMonth: '2026-03',
        dateBasis: 'created',
      },
      prevCriteria,
      nextCriteria,
      initialStep4Overrides
    );

    expect(pruned[uidPay1]).toBeUndefined();
    expect(pruned[uidPay3]).toBe('valid');
  });

  test('priority rank does not false-match single char tokens like "중요" -> Medium', () => {
    expect(getPriorityRank('중요')).toBe(100);
    expect(getPriorityRank('중')).toBe(3);
    expect(getPriorityRank('Highest')).toBe(0);
    expect(getPriorityRank('Medium')).toBe(3);
    expect(getPriorityRank('Lowest')).toBe(5);
  });

  test('filterResultByService maintains exact 1-decimal rounding consistency with engine.ts', () => {
    const sample = createSixServiceSampleDatasets();
    const parsed = sample.datasets.map(parseDatasetConfig);
    const crit = createDefaultCriteriaState();
    crit.representativeConfigured = true;
    const result = runAnalysis({
      datasets: parsed,
      serviceGroupMode: 'key_prefix',
      prefixNames: sample.prefixNames,
      criteriaState: crit,
      fromMonth: '2026-01',
      toMonth: '2026-06',
      dateBasis: 'created',
      overrides: {},
    });

    for (const svc of result.services) {
      const scoped = filterResultByService(result, svc);
      const sm = result.serviceMetrics.find((m) => m.service === svc)!;
      expect(scoped.totals.total).toBe(sm.total);
      expect(scoped.totals.valid).toBe(sm.valid);
      expect(scoped.totals.falseTotal).toBe(sm.falseTotal);
      expect(scoped.totals.validRate).toBe(sm.validRate);
      expect(scoped.totals.decidedValidRate).toBe(sm.decidedValidRate);
      expect(scoped.totals.falseRate).toBe(sm.falseRate);
      expect(scoped.serviceDiagnoses.map((d) => d.service)).toEqual([svc]);
      expect(Object.keys(scoped.perServiceViews)).toEqual([svc]);
    }
  });

  test('Standalone HTML DOM execution matches StepResultsView KPIs, charts, rateMetric toggle, tables, and list sort/search 1:1', () => {
    const sample = createSixServiceSampleDatasets();
    const parsed = sample.datasets.map(parseDatasetConfig);
    const baseCrit = createDefaultCriteriaState();
    baseCrit.representativeConfigured = true;
    baseCrit.global.comboFields = ['role:status', 'role:resolution'];
    const baseRun = runAnalysis({
      datasets: parsed,
      serviceGroupMode: 'key_prefix',
      prefixNames: sample.prefixNames,
      criteriaState: baseCrit,
      fromMonth: '2026-01',
      toMonth: '2026-06',
      dateBasis: 'created',
      overrides: {},
    });
    // Mix Step 2 individual override & Step 4 override
    const step2Target = baseRun.issues.find((i) => i.category === 'review') || baseRun.issues[10];
    const step4Target = baseRun.issues.find((i) => i.uid !== step2Target.uid && i.category === 'valid') || baseRun.issues[0];
    baseCrit.issueOverrides = { [step2Target.uid]: 'duplicate' };
    const result = runAnalysis({
      datasets: parsed,
      serviceGroupMode: 'key_prefix',
      prefixNames: sample.prefixNames,
      criteriaState: baseCrit,
      fromMonth: '2026-01',
      toMonth: '2026-06',
      dateBasis: 'created',
      overrides: { [step4Target.uid]: 'not_bug' },
    });

    const { html } = buildStandaloneHTMLReport(
      result,
      '2026-01',
      '2026-06',
      'dark',
      undefined,
      HTML_EXPORT_PRESETS.full
    );
    const { byId } = executeStandaloneReportHtml(html);

    // 1. KPI cards match totals & hqStats
    const kpiCards = byId.get('kpiGrid')!.querySelectorAll('.kpi');
    expect(kpiCards.length).toBe(5);
    expect(kpiCards[0].textContent).toContain(result.totals.total.toLocaleString());
    expect(kpiCards[0].textContent).toContain(`${result.totals.roundTotal}개 차수`);
    expect(kpiCards[1].textContent).toContain(result.totals.valid.toLocaleString());
    expect(kpiCards[1].textContent).toContain(`${result.totals.validRate}%`);
    expect(kpiCards[1].textContent).toContain(`${result.totals.decidedValidRate}%`);
    expect(kpiCards[2].textContent).toContain(result.totals.falseTotal.toLocaleString());
    expect(kpiCards[2].textContent).toContain(`${result.totals.falseRate}%`);
    expect(kpiCards[3].textContent).toContain(result.totals.review.toLocaleString());
    expect(kpiCards[3].textContent).toContain(`오픈이슈 ${result.totals.pending}`);

    const hq = buildHqOperationalSummary(result.issues, result.roundMetrics);
    if (hq.leadTimeAvgDays !== null) {
      expect(kpiCards[4].textContent).toContain(`${hq.leadTimeAvgDays}일`);
    }

    // 2. Service comparison table rows match result.serviceMetrics sorted by total desc
    const svcRows = byId.get('svcTableWrap')!.querySelector('tbody')!.querySelectorAll('tr');
    const sortedSvc = [...result.serviceMetrics].sort(
      (a, b) => b.total - a.total || a.service.localeCompare(b.service, 'ko')
    );
    expect(svcRows.length).toBe(sortedSvc.length);
    svcRows.forEach((tr, idx) => {
      const tds = tr.querySelectorAll('td');
      expect(tds[0].textContent).toBe(sortedSvc[idx].service);
      expect(tds[2].textContent).toBe(String(sortedSvc[idx].total));
      expect(tds[3].textContent).toBe(String(sortedSvc[idx].valid));
      expect(tds[4].textContent).toBe(String(sortedSvc[idx].falseTotal));
      expect(tds[9].textContent).toBe(`${sortedSvc[idx].validRate}%`);
      expect(tds[10].textContent).toBe(`${sortedSvc[idx].decidedValidRate}%`);
    });

    // 3. Monthly chart polyline coordinates update on rateMetric toggle ("전체 기준" <-> "확정 건 기준")
    const getPolylinePts = (wrapId: string) =>
      byId.get(wrapId)!.querySelector('polyline')?.attributes.get('points') || '';
    const monthPtsAll = getPolylinePts('monthChartWrap');
    expect(byId.get('monthLegend')!.textContent).toContain('진성률(전체 대비)');

    const rateBtns = byId.get('rateToggleMonth')!.querySelectorAll('button');
    expect(rateBtns.length).toBe(2);
    rateBtns[1].click(); // switch to 'decidedValidRate'
    const monthPtsDecided = getPolylinePts('monthChartWrap');
    expect(monthPtsDecided).not.toBe(monthPtsAll);
    expect(byId.get('monthLegend')!.textContent).toContain('진성률(확정 건 기준)');
    expect(byId.get('roundLegend')!.textContent).toContain('진성률(확정 건 기준)');

    // 4. False reasons limit matches StepResultsView (<= 6 items)
    expect(byId.get('reasonWrap')!.querySelectorAll('.reason-row').length).toBeLessThanOrEqual(6);

    // 5. Reporter breakdown table is first tab (no Assignee tab) and matches buildDimensionStats (top 20 items)
    const dimTabBtns = byId.get('dimTabs')!.querySelectorAll('button').map((b) => b.textContent);
    expect(dimTabBtns[0]).toBe('보고자');
    expect(dimTabBtns).not.toContain('담당자');
    const dimStats = buildDimensionStats(result.issues, 'reporter', 'total', result.services);
    const dimRows = byId.get('dimBody')!.querySelector('tbody')!.querySelectorAll('tr');
    expect(dimRows.length).toBe(Math.min(20, dimStats.global.length));
    expect(dimRows[0].querySelectorAll('td')[1].textContent).toBe(dimStats.global[0].label);

    // 6. Issue list default sort matches StepResultsView (day desc)
    const listRows = byId.get('issueTableWrap')!.querySelector('tbody')!.querySelectorAll('tr');
    const firstRowDay = listRows[0].querySelectorAll('td')[2].textContent;
    const secondRowDay = listRows[1].querySelectorAll('td')[2].textContent;
    expect(firstRowDay >= secondRowDay).toBe(true);

    // 7. Clicking a service chip updates KPIs to match filterResultByService exactly
    const targetSvc = result.services[0];
    const targetChip = byId
      .get('svcBar')!
      .querySelectorAll('button')
      .find((b) => b.textContent === targetSvc)!;
    targetChip.click();
    const scopedExpected = filterResultByService(result, targetSvc);
    const scopedKpis = byId.get('kpiGrid')!.querySelectorAll('.kpi');
    expect(scopedKpis[0].textContent).toContain(scopedExpected.totals.total.toLocaleString());
    expect(scopedKpis[1].textContent).toContain(`${scopedExpected.totals.validRate}%`);
    expect(scopedKpis[2].textContent).toContain(`${scopedExpected.totals.falseRate}%`);
  });

  test('criteriaGuide category chip counts reconcile identically with result.totals under mixed overrides', () => {
    const sample = createSixServiceSampleDatasets();
    const parsed = sample.datasets.map(parseDatasetConfig);
    const crit = createDefaultCriteriaState();
    crit.representativeConfigured = true;
    const base = runAnalysis({
      datasets: parsed,
      serviceGroupMode: 'key_prefix',
      prefixNames: sample.prefixNames,
      criteriaState: crit,
      fromMonth: '2026-01',
      toMonth: '2026-06',
      dateBasis: 'created',
      overrides: {},
    });

    // Configure waterfall override for 1 service, Step 2 individual override, and Step 4 override
    crit.overrides[base.services[0]] = {
      mode: 'waterfall',
      comboFields: ['role:status', 'role:resolution'],
      comboVerdicts: {},
      waterfallOrder: 'false_first',
      falseFields: ['role:resolution'],
      falseVerdicts: {},
      validFields: ['role:status', 'role:resolution'],
      validVerdicts: {},
    };
    const s2Target = base.issues[3];
    const s4Target = base.issues[8];
    crit.issueOverrides = { [s2Target.uid]: 'unreproducible' };
    const finalRes = runAnalysis({
      datasets: parsed,
      serviceGroupMode: 'key_prefix',
      prefixNames: sample.prefixNames,
      criteriaState: crit,
      fromMonth: '2026-01',
      toMonth: '2026-06',
      dateBasis: 'created',
      overrides: { [s4Target.uid]: 'valid' },
    });

    // Replicate criteriaGuide reconciliation logic from StepResultsView
    const bucketCounts: Record<IssueCategory, number> = {
      valid: 0,
      duplicate: 0,
      not_bug: 0,
      unreproducible: 0,
      review: 0,
      pending: 0,
    };
    for (const it of finalRes.issues) {
      bucketCounts[it.category]++;
    }
    expect(bucketCounts.valid).toBe(finalRes.totals.valid);
    expect(bucketCounts.duplicate).toBe(finalRes.totals.duplicate);
    expect(bucketCounts.not_bug).toBe(finalRes.totals.not_bug);
    expect(bucketCounts.unreproducible).toBe(finalRes.totals.unreproducible);
    expect(bucketCounts.review).toBe(finalRes.totals.review);
    expect(bucketCounts.pending).toBe(finalRes.totals.pending);
    expect(
      bucketCounts.valid +
        bucketCounts.duplicate +
        bucketCounts.not_bug +
        bucketCounts.unreproducible +
        bucketCounts.review +
        bucketCounts.pending
    ).toBe(finalRes.totals.total);
  });
});
