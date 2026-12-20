import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  LabelList,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileSpreadsheet,
  HelpCircle,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  AnalysisResult,
  AnalyzedIssue,
  CATEGORY_META,
  getIssueKeyUrl,
  IssueCategory,
  ResultsTab,
} from '../types/jira';
import {
  buildMarkdownReport,
  DEFAULT_HTML_EXPORT_OPTIONS,
  downloadDetailedIssuesCSV,
  downloadDetailedIssuesXLSX,
  downloadFilteredIssuesXLSX,
  downloadRoundSummaryCSV,
  downloadRoundSummaryXLSX,
  downloadServiceTotalsCSV,
  downloadServiceTotalsXLSX,
  downloadStandaloneHTMLReport,
  downloadSummaryCSV,
  downloadSummaryXLSX,
  downloadUnifiedReportXLSX,
  filterResultByService,
  HTML_EXPORT_PRESETS,
  HtmlExportOptions,
} from '../utils/exporter';
import {
  buildDimensionStats,
  buildHqOperationalSummary,
  DimensionKey,
  DimensionRow,
  DimensionSort,
  getAvailableDimensionTabs,
  getReporterValue,
  isHighPriorityLabel,
} from '../utils/hqStats';

interface StepResultsViewProps {
  result: AnalysisResult;
  fromMonth: string;
  toMonth: string;
  isDark: boolean;
  onSetOverride: (uid: string, category: IssueCategory | null) => void;
  onClearOverrides: () => void;
  onGoToCriteria: () => void;
  onGoToRounds: () => void;
  onGoToInput: () => void;
}

type ListFilterCat = IssueCategory | 'all' | 'false';
type HeatmapMode = 'validRate' | 'valid' | 'falseTotal' | 'total';
type SortKey = 'day' | 'month' | 'roundName' | 'service' | 'key' | 'category';
type SummaryView = 'overview' | 'breakdown' | 'rounds' | 'monthly';
type BreakdownTabId = DimensionKey | 'reasons';

const VALID_RATE_ALL_TIP = '전체 대비 = 진성 ÷ 전체 (오픈이슈·확인 필요 포함)';
const VALID_RATE_DECIDED_TIP = '확정 건 기준 = 진성 ÷ (진성+가성). 오픈이슈와 확인 필요는 확정 건에서 제외.';
const FALSE_RATE_ALL_TIP = '전체 대비 = 가성 ÷ 전체 (오픈이슈·확인 필요 포함)';

const VERDICT_SELECT_OPTIONS: IssueCategory[] = [
  'valid',
  'duplicate',
  'not_bug',
  'unreproducible',
  'review',
  'pending',
];

const SELECT_TONE_CLASS: Record<IssueCategory, string> = {
  valid:
    'border-[#2f856d]/35 bg-[#2f856d]/[0.06] text-[#246956] dark:border-[#4fa88d]/35 dark:bg-[#4fa88d]/[0.08] dark:text-[#7ac0a9]',
  duplicate:
    'border-[#b07b3a]/35 bg-[#b07b3a]/[0.06] text-[#875c28] dark:border-[#c49a5c]/35 dark:bg-[#c49a5c]/[0.08] dark:text-[#d4b078]',
  not_bug:
    'border-[#b84a5e]/35 bg-[#b84a5e]/[0.06] text-[#923848] dark:border-[#c96e7d]/35 dark:bg-[#c96e7d]/[0.08] dark:text-[#d88d99]',
  unreproducible:
    'border-[#6e639e]/35 bg-[#6e639e]/[0.06] text-[#554c7c] dark:border-[#9187b8]/35 dark:bg-[#9187b8]/[0.08] dark:text-[#aca3cb]',
  review:
    'border-[#b86b3a]/35 bg-[#b86b3a]/[0.06] text-[#8c4f27] dark:border-[#c9885c]/35 dark:bg-[#c9885c]/[0.08] dark:text-[#d69f78]',
  pending:
    'border-slate-300 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300',
};

export const StepResultsView: React.FC<StepResultsViewProps> = ({
  result,
  fromMonth,
  toMonth,
  isDark,
  onSetOverride,
  onClearOverrides,
  onGoToCriteria,
  onGoToRounds,
  onGoToInput,
}) => {
  const [tab, setTab] = useState<ResultsTab>('summary');
  const [summaryView, setSummaryView] = useState<SummaryView>('overview');
  const [selectedService, setSelectedService] = useState<string>('__all__');
  const [heatmapMode, setHeatmapMode] = useState<HeatmapMode>('validRate');
  const [barDetailMode, setBarDetailMode] = useState<'simple' | 'detail'>('simple');
  const [rateMetric, setRateMetric] = useState<'validRate' | 'decidedValidRate'>('validRate');
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTabId>('assignee');
  const [breakdownScope, setBreakdownScope] = useState<'all' | 'byService'>('all');
  const [breakdownSort, setBreakdownSort] = useState<DimensionSort>('total');
  const [roundGroupBy, setRoundGroupBy] = useState<'service' | 'month' | 'flat'>('service');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  // List tab state
  const [listCat, setListCat] = useState<ListFilterCat>('all');
  const [listService, setListService] = useState<string>('');
  const [listMonth, setListMonth] = useState<string>('');
  const [listRoundId, setListRoundId] = useState<string>('');
  const [listQuery, setListQuery] = useState<string>('');
  const [onlyHighPriority, setOnlyHighPriority] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('day');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [activeIssueUid, setActiveIssueUid] = useState<string | null>(null);
  const [showCriteriaGuide, setShowCriteriaGuide] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [exportScope, setExportScope] = useState<string>('__all__');
  const [htmlOptions, setHtmlOptions] = useState<HtmlExportOptions>(() => ({
    ...DEFAULT_HTML_EXPORT_OPTIONS,
  }));

  const updateHtmlOption = <K extends keyof HtmlExportOptions>(
    key: K,
    value: HtmlExportOptions[K]
  ) => {
    setHtmlOptions((prev) => ({ ...prev, [key]: value }));
  };

  const applyHtmlPreset = (preset: 'full' | 'summary' | 'external') => {
    setHtmlOptions({ ...DEFAULT_HTML_EXPORT_OPTIONS, ...HTML_EXPORT_PRESETS[preset] });
  };

  const effectiveExportScope =
    exportScope === '__all__' || !result.services.includes(exportScope) ? '__all__' : exportScope;
  const scopedExportResult = useMemo(
    () => filterResultByService(result, effectiveExportScope),
    [result, effectiveExportScope]
  );

  useEffect(() => {
    if (!showCriteriaGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowCriteriaGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCriteriaGuide]);

  const criteriaGuide = useMemo(() => {
    const collectGroups = (
      groups: Array<{
        displayValues: string[];
        count: number;
        verdict: IssueCategory;
      }>,
      bucket: Map<IssueCategory, Map<string, number>>
    ) => {
      for (const g of groups) {
        const label = g.displayValues.join(' + ');
        if (!bucket.has(g.verdict)) bucket.set(g.verdict, new Map());
        const m = bucket.get(g.verdict)!;
        m.set(label, (m.get(label) || 0) + g.count);
      }
    };

    const bucket = new Map<IssueCategory, Map<string, number>>();
    if (result.globalWaterfall) {
      collectGroups(result.globalWaterfall.step1.groups, bucket);
      collectGroups(result.globalWaterfall.step2.groups, bucket);
    } else {
      collectGroups(result.globalComboGroups, bucket);
    }
    Object.values(result.perServiceViews).forEach((v) => {
      if (!v.isOverride) return;
      if (v.waterfall) {
        collectGroups(v.waterfall.step1.groups, bucket);
        collectGroups(v.waterfall.step2.groups, bucket);
      } else {
        collectGroups(v.comboGroups, bucket);
      }
    });

    const toSortedList = (cat: IssueCategory) => {
      const m = bucket.get(cat);
      if (!m) return [];
      return [...m.entries()]
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count);
    };

    const criteriaLabels = [...new Set(result.serviceDiagnoses.map((d) => d.criteriaLabel))];

    let deferredCount = 0;
    let wontDoCount = 0;
    let closedEmptyResCount = 0;
    for (const it of result.issues) {
      const combined = `${it.status} ${it.resolution} ${it.labels}`.toLowerCase();
      if (combined.includes('deferred') || combined.includes('추후수정') || combined.includes('추후 수정')) {
        deferredCount++;
      }
      if (
        combined.includes("won't do") ||
        combined.includes('wont do') ||
        combined.includes("won't fix") ||
        combined.includes('wont fix') ||
        combined.includes('보류')
      ) {
        wontDoCount++;
      }
      if (it.reviewReason?.includes('해결책 값이 비어 있어')) {
        closedEmptyResCount++;
      }
    }

    return {
      criteriaLabels,
      validCombos: toSortedList('valid'),
      duplicateCombos: toSortedList('duplicate'),
      notBugCombos: toSortedList('not_bug'),
      unrepCombos: toSortedList('unreproducible'),
      reviewCombos: toSortedList('review'),
      pendingCombos: toSortedList('pending'),
      deferredCount,
      wontDoCount,
      closedEmptyResCount,
    };
  }, [result]);

  const axisColor = isDark ? '#94a3b8' : '#64748b';
  const gridColor = isDark ? '#1e293b' : '#eef1f5';
  const barStroke = isDark ? '#0f172a' : '#ffffff';

  const jumpToList = (opts: {
    service?: string;
    month?: string;
    roundId?: string;
    cat?: ListFilterCat;
    query?: string;
    highPriority?: boolean;
  }) => {
    setListService(opts.service ?? '');
    setListMonth(opts.month ?? '');
    setListRoundId(opts.roundId ?? '');
    setListCat(opts.cat ?? 'all');
    setListQuery(opts.query ?? '');
    setOnlyHighPriority(Boolean(opts.highPriority));
    setTab('list');
  };

  const scoped = useMemo(() => {
    const active =
      selectedService === '__all__'
        ? result.issues
        : result.issues.filter((i) => i.service === selectedService);

    let valid = 0;
    let duplicate = 0;
    let not_bug = 0;
    let unreproducible = 0;
    let review = 0;
    let pending = 0;
    for (const it of active) {
      if (it.category === 'valid') valid++;
      else if (it.category === 'duplicate') duplicate++;
      else if (it.category === 'not_bug') not_bug++;
      else if (it.category === 'unreproducible') unreproducible++;
      else if (it.category === 'review') review++;
      else pending++;
    }
    const total = active.length;
    const falseTotal = duplicate + not_bug + unreproducible;
    const validRate = total > 0 ? Math.round((valid / total) * 1000) / 10 : 0;
    const decidedTotal = valid + falseTotal;
    const decidedValidRate = decidedTotal > 0 ? Math.round((valid / decidedTotal) * 1000) / 10 : 0;
    const falseRate = total > 0 ? Math.round((falseTotal / total) * 1000) / 10 : 0;

    const rounds =
      selectedService === '__all__'
        ? result.roundMetrics
        : result.roundMetrics.filter((r) => r.service === selectedService);

    const monthly = result.months.map((m) => {
      const slice = active.filter((i) => i.month === m);
      const mv = slice.filter((i) => i.category === 'valid').length;
      const md = slice.filter((i) => i.category === 'duplicate').length;
      const mn = slice.filter((i) => i.category === 'not_bug').length;
      const mu = slice.filter((i) => i.category === 'unreproducible').length;
      const mr = slice.filter((i) => i.category === 'review').length;
      const mp = slice.filter((i) => i.category === 'pending').length;
      const mt = slice.length;
      const mf = md + mn + mu;
      return {
        month: m,
        label: `${Number(m.slice(5))}월`,
        total: mt,
        valid: mv,
        falseTotal: mf,
        duplicate: md,
        not_bug: mn,
        unreproducible: mu,
        review: mr,
        pending: mp,
        validRate: mt > 0 ? Math.round((mv / mt) * 1000) / 10 : 0,
        decidedValidRate: mv + mf > 0 ? Math.round((mv / (mv + mf)) * 1000) / 10 : 0,
      };
    });

    const roundChartData = rounds.map((r) => ({
      roundId: r.roundId,
      service: r.service,
      periodLabel: r.periodLabel,
      label: selectedService === '__all__' ? `${r.servicePrefix} ${r.name}` : r.name,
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
    }));

    const reasonMap = new Map<string, { category: IssueCategory; count: number }>();
    for (const it of active) {
      if (
        it.category === 'duplicate' ||
        it.category === 'not_bug' ||
        it.category === 'unreproducible'
      ) {
        const key = it.isOverridden
          ? `수동 판단 · ${CATEGORY_META[it.category].shortLabel}`
          : it.decisionTrace
              .replace(/^(1단계|2단계)\s*/, '')
              .replace(/^직접지정 · |^자동제안 · /, '');
        const prev = reasonMap.get(key);
        if (prev) prev.count++;
        else reasonMap.set(key, { category: it.category, count: 1 });
      }
    }
    const reasons = [...reasonMap.entries()]
      .map(([name, info]) => ({
        name,
        category: info.category,
        count: info.count,
        percent: falseTotal > 0 ? Math.round((info.count / falseTotal) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.count - a.count);

    return {
      activeIssues: active,
      total,
      valid,
      duplicate,
      not_bug,
      unreproducible,
      falseTotal,
      review,
      pending,
      validRate,
      decidedValidRate,
      falseRate,
      monthly,
      rounds,
      roundChartData,
      reasons,
    };
  }, [result, selectedService]);

  const ops = useMemo(
    () => buildHqOperationalSummary(scoped.activeIssues, scoped.rounds),
    [scoped.activeIssues, scoped.rounds]
  );

  const compositionData = useMemo(
    () =>
      [
        { name: '진성 이슈', value: scoped.valid, color: isDark ? '#4fa88d' : '#2f856d', cat: 'valid' as IssueCategory },
        { name: '중복', value: scoped.duplicate, color: isDark ? '#c49a5c' : '#b07b3a', cat: 'duplicate' as IssueCategory },
        { name: '이슈아님', value: scoped.not_bug, color: isDark ? '#c96e7d' : '#b84a5e', cat: 'not_bug' as IssueCategory },
        { name: '재현불가', value: scoped.unreproducible, color: isDark ? '#9187b8' : '#6e639e', cat: 'unreproducible' as IssueCategory },
        { name: '확인 필요', value: scoped.review, color: isDark ? '#c9885c' : '#b86b3a', cat: 'review' as IssueCategory },
        { name: '오픈이슈', value: scoped.pending, color: isDark ? '#64748b' : '#94a3b8', cat: 'pending' as IssueCategory },
      ].filter((d) => d.value > 0),
    [scoped, isDark]
  );

  const hasMultiYear = useMemo(
    () => new Set(result.months.map((m) => m.slice(0, 4))).size > 1,
    [result.months]
  );

  const availableBreakdownTabs = useMemo(() => {
    const dimTabs = getAvailableDimensionTabs(scoped.activeIssues);
    const tabs: Array<{ id: BreakdownTabId; label: string }> = [...dimTabs];
    if (scoped.reasons.length > 0) tabs.push({ id: 'reasons', label: '가성 사유' });
    return tabs;
  }, [scoped.activeIssues, scoped.reasons.length]);

  const effectiveBreakdownTab: BreakdownTabId = useMemo(() => {
    if (availableBreakdownTabs.some((t) => t.id === breakdownTab)) return breakdownTab;
    return availableBreakdownTabs[0]?.id ?? 'reasons';
  }, [availableBreakdownTabs, breakdownTab]);

  const activeDimensionStats = useMemo(() => {
    if (effectiveBreakdownTab === 'reasons') return null;
    const targetServices =
      selectedService === '__all__' ? result.services : [selectedService];
    return buildDimensionStats(
      scoped.activeIssues,
      effectiveBreakdownTab,
      breakdownSort,
      targetServices
    );
  }, [
    effectiveBreakdownTab,
    scoped.activeIssues,
    breakdownSort,
    selectedService,
    result.services,
  ]);

  const effectiveBreakdownScope: 'all' | 'byService' =
    selectedService !== '__all__' || result.services.length <= 1
      ? 'all'
      : breakdownScope;

  const groupedRounds = useMemo(() => {
    const map = new Map<string, typeof scoped.rounds>();
    if (roundGroupBy === 'service') {
      for (const r of scoped.rounds) {
        const list = map.get(r.service) ?? [];
        list.push(r);
        map.set(r.service, list);
      }
      const order = result.services;
      return [...map.entries()]
        .sort(([a], [b]) => {
          const ia = order.indexOf(a);
          const ib = order.indexOf(b);
          if (ia === -1 && ib === -1) return a.localeCompare(b, 'ko');
          if (ia === -1) return 1;
          if (ib === -1) return -1;
          return ia - ib;
        })
        .map(([key, items]) => {
          const sorted = [...items].sort((a, b) => a.startDate.localeCompare(b.startDate));
          const total = sorted.reduce((acc, x) => acc + x.total, 0);
          const valid = sorted.reduce((acc, x) => acc + x.valid, 0);
          const falseTotal = sorted.reduce((acc, x) => acc + x.falseTotal, 0);
          const duplicate = sorted.reduce((acc, x) => acc + x.duplicate, 0);
          const not_bug = sorted.reduce((acc, x) => acc + x.not_bug, 0);
          const unreproducible = sorted.reduce((acc, x) => acc + x.unreproducible, 0);
          const review = sorted.reduce((acc, x) => acc + x.review, 0);
          const pending = sorted.reduce((acc, x) => acc + x.pending, 0);
          const businessDays = sorted.reduce((acc, x) => acc + x.businessDays, 0);
          return {
            key,
            label: key,
            meta: `${sorted.length}개 차수`,
            periodSpan:
              sorted.length > 0
                ? `${sorted[0].periodLabel.split('~')[0].trim()} ~ ${sorted[sorted.length - 1].periodLabel.split('~').slice(-1)[0].trim()}`
                : '',
            businessDays,
            total,
            valid,
            falseTotal,
            duplicate,
            not_bug,
            unreproducible,
            review,
            pending,
            validRate: total > 0 ? Math.round((valid / total) * 1000) / 10 : 0,
            decidedValidRate: valid + falseTotal > 0 ? Math.round((valid / (valid + falseTotal)) * 1000) / 10 : 0,
            items: sorted,
          };
        });
    }

    for (const r of scoped.rounds) {
      const mKey = r.startDate ? r.startDate.slice(0, 7) : '미분류';
      const list = map.get(mKey) ?? [];
      list.push(r);
      map.set(mKey, list);
    }
    return [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, items]) => {
        const sorted = [...items].sort(
          (a, b) => a.startDate.localeCompare(b.startDate) || a.service.localeCompare(b.service, 'ko')
        );
        const total = sorted.reduce((acc, x) => acc + x.total, 0);
        const valid = sorted.reduce((acc, x) => acc + x.valid, 0);
        const falseTotal = sorted.reduce((acc, x) => acc + x.falseTotal, 0);
        const duplicate = sorted.reduce((acc, x) => acc + x.duplicate, 0);
        const not_bug = sorted.reduce((acc, x) => acc + x.not_bug, 0);
        const unreproducible = sorted.reduce((acc, x) => acc + x.unreproducible, 0);
        const review = sorted.reduce((acc, x) => acc + x.review, 0);
        const pending = sorted.reduce((acc, x) => acc + x.pending, 0);
        const businessDays = sorted.reduce((acc, x) => acc + x.businessDays, 0);
        const monLabel =
          key.length === 7 ? `${key.slice(0, 4)}년 ${Number(key.slice(5))}월` : key;
        const svcCount = new Set(sorted.map((x) => x.service)).size;
        return {
          key,
          label: monLabel,
          meta: `${svcCount}개 서비스 · ${sorted.length}개 차수`,
          periodSpan: '',
          businessDays,
          total,
          valid,
          falseTotal,
          duplicate,
          not_bug,
          unreproducible,
          review,
          pending,
          validRate: total > 0 ? Math.round((valid / total) * 1000) / 10 : 0,
          decidedValidRate: valid + falseTotal > 0 ? Math.round((valid / (valid + falseTotal)) * 1000) / 10 : 0,
          items: sorted,
        };
      });
  }, [scoped.rounds, roundGroupBy, result.services]);

  const defaultExpandedGroupKey = useMemo(() => {
    if (groupedRounds.length === 0) return null;
    return roundGroupBy === 'month'
      ? groupedRounds[groupedRounds.length - 1].key
      : groupedRounds[0].key;
  }, [groupedRounds, roundGroupBy]);

  const isGroupExpanded = (groupKey: string) => {
    if (selectedService !== '__all__' && roundGroupBy === 'service') return true;
    if (groupKey in expandedGroups) return expandedGroups[groupKey];
    return groupKey === defaultExpandedGroupKey;
  };

  const toggleGroup = (groupKey: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupKey]: !isGroupExpanded(groupKey) }));
  };

  const setAllGroupsExpanded = (expand: boolean) => {
    const next: Record<string, boolean> = {};
    for (const g of groupedRounds) next[g.key] = expand;
    setExpandedGroups(next);
  };

  const numTone = (n: number, activeClass = 'text-slate-800 dark:text-slate-200') =>
    n > 0 ? activeClass : 'text-slate-300 dark:text-slate-600';

  const getRateBarClass = (rate: number) => {
    if (rate >= 75) return 'bg-[#2f856d] dark:bg-[#4fa88d]';
    if (rate >= 55) return 'bg-[#335c85] dark:bg-[#6d9bc4]';
    if (rate >= 35) return 'bg-[#b07b3a] dark:bg-[#c49a5c]';
    return 'bg-[#b84a5e] dark:bg-[#c96e7d]';
  };

  const getRateTextClass = (rate: number) => {
    if (rate >= 75) return 'text-[#246956] dark:text-[#7ac0a9]';
    if (rate >= 55) return 'text-[#2b4d70] dark:text-[#89b2d6]';
    if (rate >= 35) return 'text-[#875c28] dark:text-[#d4b078]';
    return 'text-[#923848] dark:text-[#d88d99]';
  };

  const formatMonthHeader = (m: string) => {
    const mon = Number(m.slice(5));
    return hasMultiYear ? `${m.slice(2, 4)}년 ${mon}월` : `${mon}월`;
  };

  type ChartTooltipProps = {
    active?: boolean;
    payload?: ReadonlyArray<{
      name?: string | number;
      value?: unknown;
      color?: string;
      dataKey?: string | number | ((obj: unknown) => unknown);
      payload?: Record<string, unknown>;
    }>;
    label?: string | number;
  };

  const renderComposedTooltip = ({ active, payload, label }: ChartTooltipProps) => {
    if (!active || !payload || payload.length === 0) return null;
    const row = payload[0]?.payload ?? {};
    const periodLabel = typeof row.periodLabel === 'string' ? row.periodLabel : '';
    const total = typeof row.total === 'number' ? row.total : 0;
    return (
      <div className="min-w-[175px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-xs shadow-lg backdrop-blur">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-1 mb-1.5">
          <div className="font-bold text-slate-900 dark:text-slate-100">{String(label ?? '')}</div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {periodLabel ? `${periodLabel} · ` : ''}전체 {total}건
          </div>
        </div>
        <div className="space-y-1">
          {payload.map((entry, idx) => {
            const val = typeof entry.value === 'number' ? entry.value : Number(entry.value ?? 0);
            const isRate = entry.dataKey === 'validRate' || entry.dataKey === 'decidedValidRate';
            if (!isRate && val === 0) return null;
            const share = !isRate && total > 0 ? Math.round((val / total) * 1000) / 10 : 0;
            const keyStr =
              typeof entry.dataKey === 'string' || typeof entry.dataKey === 'number'
                ? String(entry.dataKey)
                : String(entry.name ?? idx);
            return (
              <div key={keyStr} className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span
                    className="h-2 w-2 rounded-sm shrink-0"
                    style={{ backgroundColor: entry.color }}
                  />
                  {String(entry.name ?? '')}
                </span>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {isRate ? `${val}%` : `${val}건 (${share}%)`}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderServiceBarTooltip = ({ active, payload, label }: ChartTooltipProps) => {
    if (!active || !payload || payload.length === 0) return null;
    const row = payload[0]?.payload ?? {};
    const total = typeof row.total === 'number' ? row.total : 0;
    const validRate = typeof row.validRate === 'number' ? row.validRate : 0;
    const decidedValidRate = typeof row.decidedValidRate === 'number' ? row.decidedValidRate : 0;
    return (
      <div className="min-w-[185px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-xs shadow-lg backdrop-blur">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-1 mb-1.5 flex flex-col gap-0.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-bold text-slate-900 dark:text-slate-100">{String(label ?? '')}</span>
            <span className="font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
              전체 대비 {validRate}%
            </span>
          </div>
          <div className="text-right font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
            확정 건 기준 {decidedValidRate}%
          </div>
        </div>
        <div className="space-y-1">
          {payload.map((entry, idx) => {
            const val = typeof entry.value === 'number' ? entry.value : Number(entry.value ?? 0);
            if (val === 0) return null;
            const share = total > 0 ? Math.round((val / total) * 1000) / 10 : 0;
            const keyStr =
              typeof entry.dataKey === 'string' || typeof entry.dataKey === 'number'
                ? String(entry.dataKey)
                : String(entry.name ?? idx);
            return (
              <div key={keyStr} className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span
                    className="h-2 w-2 rounded-sm shrink-0"
                    style={{ backgroundColor: entry.color }}
                  />
                  {String(entry.name ?? '')}
                </span>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {val}건 ({share}%)
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const heatmapLookup = useMemo(() => {
    const map = new Map<string, (typeof result.serviceMonthMetrics)[number]>();
    result.serviceMonthMetrics.forEach((m) => map.set(`${m.service}::${m.month}`, m));
    return map;
  }, [result.serviceMonthMetrics]);

  const maxHeat = useMemo(
    () =>
      heatmapMode === 'validRate'
        ? 100
        : Math.max(1, ...result.serviceMonthMetrics.map((m) => m[heatmapMode])),
    [result.serviceMonthMetrics, heatmapMode]
  );

  const getHeatStyle = (val: number, hasData: boolean): React.CSSProperties => {
    if (!hasData) return {};
    if (heatmapMode === 'validRate') {
      if (val >= 75)
        return { backgroundColor: isDark ? 'rgba(79,168,141,0.18)' : 'rgba(47,133,109,0.12)' };
      if (val >= 55)
        return { backgroundColor: isDark ? 'rgba(109,155,196,0.16)' : 'rgba(51,92,133,0.10)' };
      if (val >= 35)
        return { backgroundColor: isDark ? 'rgba(196,154,92,0.18)' : 'rgba(176,123,58,0.11)' };
      return { backgroundColor: isDark ? 'rgba(201,110,125,0.18)' : 'rgba(184,74,94,0.11)' };
    }
    const r = Math.min(1, val / maxHeat);
    const alpha = isDark ? 0.06 + r * 0.24 : 0.04 + r * 0.19;
    if (heatmapMode === 'falseTotal') return { backgroundColor: `rgba(184,74,94,${alpha})` };
    if (heatmapMode === 'valid') return { backgroundColor: `rgba(47,133,109,${alpha})` };
    return { backgroundColor: `rgba(51,92,133,${alpha})` };
  };

  const availableRoundOptions = useMemo(
    () =>
      listService
        ? result.roundMetrics.filter((r) => r.service === listService)
        : result.roundMetrics,
    [result.roundMetrics, listService]
  );

  const filteredIssues = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    const list = result.issues.filter((i) => {
      if (listService && i.service !== listService) return false;
      if (listMonth && i.month !== listMonth) return false;
      if (listRoundId && i.roundId !== listRoundId) return false;
      if (listCat === 'false') {
        if (
          i.category !== 'duplicate' &&
          i.category !== 'not_bug' &&
          i.category !== 'unreproducible'
        )
          return false;
      } else if (listCat !== 'all' && i.category !== listCat) {
        return false;
      }
      if (onlyHighPriority && !isHighPriorityLabel(i.priority)) return false;
      if (q) {
        const hay = [
          i.key,
          i.summary,
          i.service,
          i.roundName,
          i.status,
          i.resolution,
          i.labels,
          i.decisionTrace,
          i.assignee,
          i.priority,
          i.issueType,
          i.component,
          getReporterValue(i),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    list.sort((a, b) => {
      const cmp = String(a[sortKey] || '').localeCompare(String(b[sortKey] || ''), 'ko');
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [
    result.issues,
    listService,
    listMonth,
    listRoundId,
    listCat,
    listQuery,
    onlyHighPriority,
    sortKey,
    sortDir,
  ]);

  const activeIssue: AnalyzedIssue | undefined = useMemo(
    () => result.issues.find((i) => i.uid === activeIssueUid),
    [result.issues, activeIssueUid]
  );

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(k);
      setSortDir('asc');
    }
  };

  const handleCopyMd = async () => {
    const md = buildMarkdownReport(result, fromMonth, toMonth);
    try {
      await navigator.clipboard.writeText(md);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = md;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 2000);
  };

  const handleExportHtml = () => {
    downloadStandaloneHTMLReport(
      result,
      fromMonth,
      toMonth,
      isDark ? 'dark' : 'light',
      undefined,
      htmlOptions
    );
  };

  const renderDimensionRowBar = (row: DimensionRow, maxTotal: number) => {
    const widthScale = (row.total / Math.max(1, maxTotal)) * 100;
    const pct = (n: number) => (row.total > 0 ? (n / row.total) * 100 : 0);
    return (
      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
        <div
          className="flex h-full rounded-full overflow-hidden"
          style={{ width: `${Math.max(4, widthScale)}%` }}
        >
          {row.valid > 0 && <div style={{ width: `${pct(row.valid)}%` }} className="bg-[#2f856d] dark:bg-[#4fa88d]" />}
          {row.falseTotal > 0 && <div style={{ width: `${pct(row.falseTotal)}%` }} className="bg-[#b84a5e] dark:bg-[#c96e7d]" />}
          {row.review > 0 && <div style={{ width: `${pct(row.review)}%` }} className="bg-[#b86b3a] dark:bg-[#c9885c]" />}
          {row.pending > 0 && <div style={{ width: `${pct(row.pending)}%` }} className="bg-slate-400/80 dark:bg-slate-500" />}
        </div>
      </div>
    );
  };

  const dimensionEntityLabel = (dim: BreakdownTabId) => {
    if (dim === 'assignee') return '담당자';
    if (dim === 'priority') return '우선순위';
    if (dim === 'issueType') return '이슈 유형';
    if (dim === 'component') return '구성 요소';
    if (dim === 'labels') return '레이블';
    if (dim === 'reporter') return '보고자';
    return '가성 사유';
  };

  const hasLeadTimeAny = ops.leadTimeSampleCount > 0;
  const visibleServicesForCards =
    selectedService === '__all__' ? result.services : [selectedService];

  if (result.totals.total === 0) {
    return (
      <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-3">
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
          선택한 기간({fromMonth} ~ {toMonth})에 데이터가 없습니다
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          기간 필터를 조정하거나 1단계에서 Jira 표를 입력해 주세요.
        </p>
        <button
          type="button"
          onClick={onGoToInput}
          className="mt-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          1단계로 이동
        </button>
      </div>
    );
  }

  const renderLegend = (showRateLine = false) => (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
      <span className="inline-flex items-center gap-1">
        <span className="h-2 w-2 rounded-sm bg-[#2f856d] dark:bg-[#4fa88d]" />
        진성 이슈 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.valid}</strong>
      </span>
      {barDetailMode === 'simple' ? (
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-[#b84a5e] dark:bg-[#c96e7d]" />
          가성 이슈 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.falseTotal}</strong>
        </span>
      ) : (
        <>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-[#b07b3a] dark:bg-[#c49a5c]" />
            중복 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.duplicate}</strong>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-[#b84a5e] dark:bg-[#c96e7d]" />
            이슈아님 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.not_bug}</strong>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-[#6e639e] dark:bg-[#9187b8]" />
            재현불가 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.unreproducible}</strong>
          </span>
        </>
      )}
      {scoped.review > 0 && (
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-[#b86b3a] dark:bg-[#c9885c]" />
          확인 필요 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.review}</strong>
        </span>
      )}
      {scoped.pending > 0 && (
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-slate-400 dark:bg-slate-500" />
          오픈이슈 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.pending}</strong>
        </span>
      )}
      {showRateLine && (
        <span
          className="inline-flex items-center gap-1 cursor-help"
          title={rateMetric === 'validRate' ? VALID_RATE_ALL_TIP : VALID_RATE_DECIDED_TIP}
        >
          <span className="h-0.5 w-3 bg-blue-500" />
          {rateMetric === 'validRate' ? '진성률(전체 대비)' : '진성률(확정 건 기준)'}
        </span>
      )}
    </div>
  );

  const renderRateMetricToggle = () => (
    <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 shrink-0">
      <button
        type="button"
        onClick={() => setRateMetric('validRate')}
        title={VALID_RATE_ALL_TIP}
        className={`rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
          rateMetric === 'validRate'
            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
        }`}
      >
        전체 대비
      </button>
      <button
        type="button"
        onClick={() => setRateMetric('decidedValidRate')}
        title={VALID_RATE_DECIDED_TIP}
        className={`rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
          rateMetric === 'decidedValidRate'
            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
        }`}
      >
        확정 건
      </button>
    </div>
  );

  const renderBarModeToggle = () => (
    <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 shrink-0">
      <button
        type="button"
        onClick={() => setBarDetailMode('simple')}
        className={`rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
          barDetailMode === 'simple'
            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
        }`}
      >
        3색
      </button>
      <button
        type="button"
        onClick={() => setBarDetailMode('detail')}
        className={`rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
          barDetailMode === 'detail'
            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
        }`}
      >
        6색
      </button>
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {/* Compact Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              4단계. 분석 결과
            </h1>
            <button
              type="button"
              onClick={() => setShowCriteriaGuide(true)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-blue-400 dark:hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              판정 조건
            </button>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {fromMonth} ~ {toMonth} · 서비스 {result.services.length}개 · 차수{' '}
            {result.totals.roundTotal}개 · 총 {result.totals.total.toLocaleString()}건
            {result.totals.overriddenCount > 0 && ` · 수동 변경 ${result.totals.overriddenCount}건`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg bg-slate-200/75 dark:bg-slate-800 p-0.5">
            {(
              [
                { id: 'summary', label: '요약' },
                {
                  id: 'list',
                  label: `이슈 목록${result.totals.review > 0 ? ` (${result.totals.review})` : ''}`,
                },
                { id: 'export', label: '내보내기' },
              ] as Array<{ id: ResultsTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  tab === t.id
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleCopyMd}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            {copiedMd ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedMd ? '복사됨' : '복사'}
          </button>
          <button
            type="button"
            onClick={handleExportHtml}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" /> HTML 저장
          </button>
        </div>
      </div>

      {(() => {
        const dataWarnings = result.warnings.filter(
          (w) =>
            w.type === 'ambiguous_date' ||
            w.type === 'mixed_date_order' ||
            w.type === 'duplicate_key_cross'
        );
        if (dataWarnings.length === 0) return null;
        return (
          <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              데이터 확인 필요 ({dataWarnings.length}건)
            </div>
            <ul className="list-disc pl-5 space-y-0.5 text-[11px] text-amber-800 dark:text-amber-300">
              {dataWarnings.slice(0, 6).map((w, idx) => (
                <li key={`${w.type}-${idx}`}>{w.message}</li>
              ))}
              {dataWarnings.length > 6 && (
                <li>외 {dataWarnings.length - 6}건</li>
              )}
            </ul>
          </div>
        );
      })()}

      {/* TAB 1: COMPACT SUMMARY */}
      {tab === 'summary' && (
        <div className="space-y-4">
          {/* Single Tight KPI + Ratio Strip */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 space-y-3.5">
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-5">
              <button
                type="button"
                onClick={() =>
                  jumpToList({
                    service: selectedService === '__all__' ? '' : selectedService,
                    cat: 'all',
                  })
                }
                className="text-left group cursor-pointer"
              >
                <div className="text-[11px] text-slate-500 dark:text-slate-400">전체 이슈</div>
                <div className="mt-0.5 flex items-baseline gap-1.5">
                  <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {scoped.total.toLocaleString()}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {scoped.rounds.length}개 차수
                  </span>
                </div>
              </button>

              <button
                type="button"
                title={`${VALID_RATE_ALL_TIP}\n${VALID_RATE_DECIDED_TIP}`}
                onClick={() =>
                  jumpToList({
                    service: selectedService === '__all__' ? '' : selectedService,
                    cat: 'valid',
                  })
                }
                className="text-left group cursor-pointer"
              >
                <div className="text-[11px] text-slate-500 dark:text-slate-400">진성 이슈</div>
                <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <span className="font-mono text-2xl font-semibold tabular-nums text-[#246956] dark:text-[#7ac0a9]">
                    {scoped.valid.toLocaleString()}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    전체 대비 {scoped.validRate}%
                  </span>
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                  확정 건 기준 {scoped.decidedValidRate}%
                  {ops.hasPriorityData
                    ? ` · 높음 이상 ${ops.highValid}건${ops.highOpen > 0 ? ` (남은 ${ops.highOpen}건)` : ''}`
                    : ''}
                </div>
              </button>

              <button
                type="button"
                title={FALSE_RATE_ALL_TIP}
                onClick={() =>
                  jumpToList({
                    service: selectedService === '__all__' ? '' : selectedService,
                    cat: 'false',
                  })
                }
                className="text-left group cursor-pointer"
              >
                <div className="text-[11px] text-slate-500 dark:text-slate-400">가성 이슈</div>
                <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <span className="font-mono text-2xl font-semibold tabular-nums text-[#923848] dark:text-[#d88d99]">
                    {scoped.falseTotal.toLocaleString()}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    전체 대비 {scoped.falseRate}%
                  </span>
                </div>
                {ops.actionPoint && (
                  <div className="text-[10.5px] text-slate-400 tabular-nums truncate">
                    최다: {ops.actionPoint.dominantLabel} {ops.actionPoint.dominantPercent}%
                  </div>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  jumpToList({
                    service: selectedService === '__all__' ? '' : selectedService,
                    cat: 'review',
                  })
                }
                className="text-left group cursor-pointer"
              >
                <div className="text-[11px] text-slate-500 dark:text-slate-400">확인 필요</div>
                <div className="mt-0.5 flex items-baseline gap-1.5">
                  <span className="font-mono text-2xl font-semibold tabular-nums text-[#8c4f27] dark:text-[#d69f78]">
                    {scoped.review.toLocaleString()}
                  </span>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    오픈이슈 {scoped.pending}
                  </span>
                </div>
              </button>

              {ops.leadTimeSampleCount > 0 ? (
                <div className="col-span-2 sm:col-span-1 text-left">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">평균 처리일</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {ops.leadTimeAvgDays !== null ? `${ops.leadTimeAvgDays}일` : '—'}
                    </span>
                    {ops.issuesPerBusinessDay !== null && (
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        하루 {ops.issuesPerBusinessDay}건
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400 tabular-nums">
                    중앙 {ops.leadTimeMedianDays}일 · 최장 {ops.leadTimeMaxDays}일
                  </div>
                </div>
              ) : (
                <div className="col-span-2 sm:col-span-1 text-left">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">QA 투입 · 일평균</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {ops.issuesPerBusinessDay !== null
                        ? `${ops.issuesPerBusinessDay}건/일`
                        : scoped.rounds.length > 0
                          ? `${Math.round((scoped.total / scoped.rounds.length) * 10) / 10}건`
                          : '—'}
                    </span>
                    {ops.totalBusinessDays > 0 && (
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        총 {ops.totalBusinessDays}영업일
                      </span>
                    )}
                  </div>
                  {scoped.rounds.length > 0 && (
                    <div className="text-[10px] text-slate-400 tabular-nums">
                      차수당 평균 {Math.round((scoped.total / scoped.rounds.length) * 10) / 10}건 (진성{' '}
                      {Math.round((scoped.valid / scoped.rounds.length) * 10) / 10}건)
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Compact 100% Ratio Bar */}
            {scoped.total > 0 && (
              <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  {compositionData.map((seg) => {
                    const pct = (seg.value / scoped.total) * 100;
                    return (
                      <button
                        key={seg.name}
                        type="button"
                        title={`${seg.name}: ${seg.value}건 (${Math.round(pct * 10) / 10}%)`}
                        onClick={() =>
                          jumpToList({
                            service: selectedService === '__all__' ? '' : selectedService,
                            cat: seg.cat,
                          })
                        }
                        style={{ width: `${pct}%`, backgroundColor: seg.color }}
                        className="h-full hover:opacity-80 transition-opacity cursor-pointer"
                      />
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                  {compositionData.map((seg) => {
                    const pct = Math.round((seg.value / scoped.total) * 1000) / 10;
                    return (
                      <button
                        key={seg.name}
                        type="button"
                        onClick={() =>
                          jumpToList({
                            service: selectedService === '__all__' ? '' : selectedService,
                            cat: seg.cat,
                          })
                        }
                        className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
                      >
                        <span
                          className="h-2 w-2 rounded-sm shrink-0"
                          style={{ backgroundColor: seg.color }}
                        />
                        <span>{seg.name}</span>
                        <span className="font-mono text-slate-400">
                          {seg.value} ({pct}%)
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Compact Review Notice (only when review > 0) */}
          {result.totals.review > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-orange-200 dark:border-orange-800/70 bg-orange-50/70 dark:bg-orange-950/25 px-4 py-2.5 text-xs text-orange-900 dark:text-orange-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 text-orange-600 dark:text-orange-400 shrink-0" />
                <span>
                  <strong>확인 필요 {result.totals.review}건</strong> — 해결책이 빈 단순 종료나 애매한 항목입니다.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onGoToCriteria}
                  className="text-xs font-medium underline underline-offset-2 hover:opacity-80 whitespace-nowrap"
                >
                  기준 수정
                </button>
                <button
                  type="button"
                  onClick={() => jumpToList({ cat: 'review' })}
                  className="inline-flex items-center gap-1 rounded-md bg-orange-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-orange-700 whitespace-nowrap"
                >
                  확인하기 <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}

          {/* Single Control Row: Service Filter + Compact Section Tabs */}
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedService('__all__')}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  selectedService === '__all__'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                전체
              </button>
              {result.services.map((svc) => (
                <button
                  key={svc}
                  type="button"
                  onClick={() => setSelectedService(svc)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    selectedService === svc
                      ? 'bg-blue-600 text-white font-semibold'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {svc}
                </button>
              ))}
            </div>

            <div className="inline-flex self-start rounded-lg bg-slate-200/75 dark:bg-slate-800 p-0.5 shrink-0 overflow-x-auto max-w-full">
              {(
                [
                  { id: 'overview', label: '추이 · 카드' },
                  { id: 'breakdown', label: '담당자 · 우선순위' },
                  { id: 'rounds', label: '차수 집계표' },
                  { id: 'monthly', label: '월별 비교' },
                ] as Array<{ id: SummaryView; label: string }>
              ).map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSummaryView(v.id)}
                  className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    summaryView === v.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>

          {/* VIEW 1: OVERVIEW (Trend + Service Bars + Round Cards — fits in ~1.2 screens!) */}
          {summaryView === 'overview' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-stretch">
                <div className="lg:col-span-8 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                  <div className="mb-2.5 flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-baseline gap-2">
                        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          차수별 추이
                        </h2>
                        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                          {scoped.roundChartData.length}개 차수
                        </span>
                      </div>
                      {renderLegend(true)}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {renderRateMetricToggle()}
                      {renderBarModeToggle()}
                    </div>
                  </div>
                  <div className="mt-auto w-full overflow-x-auto pb-1">
                    <div
                      className="h-64"
                      style={{
                        minWidth:
                          scoped.roundChartData.length > 14
                            ? `${Math.max(640, scoped.roundChartData.length * 40)}px`
                            : '100%',
                      }}
                    >
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart
                          data={scoped.roundChartData}
                          margin={{ top: 10, right: 6, left: -16, bottom: scoped.roundChartData.length > 8 ? 26 : 8 }}
                          onClick={(state) => {
                            const payload = (
                              state as {
                                activePayload?: Array<{
                                  payload: { roundId: string; service: string };
                                }>;
                              }
                            )?.activePayload?.[0]?.payload;
                            if (payload?.roundId) {
                              jumpToList({
                                service: payload.service,
                                roundId: payload.roundId,
                              });
                            }
                          }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                          <XAxis
                            dataKey="label"
                            tick={{ fill: axisColor, fontSize: 10 }}
                            axisLine={{ stroke: gridColor }}
                            tickLine={false}
                            angle={scoped.roundChartData.length > 8 ? -30 : 0}
                            textAnchor={scoped.roundChartData.length > 8 ? 'end' : 'middle'}
                            interval={0}
                            height={scoped.roundChartData.length > 8 ? 44 : 26}
                          />
                          <YAxis yAxisId="left" allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                          <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: isDark ? '#6d9bc4' : '#335c85', fontSize: 11 }} axisLine={false} tickLine={false} />
                          <Tooltip
                            content={renderComposedTooltip}
                            cursor={{ fill: isDark ? 'rgba(148,163,184,0.07)' : 'rgba(15,23,42,0.04)', radius: 4 }}
                            offset={14}
                            isAnimationActive={false}
                            wrapperStyle={{ zIndex: 50, pointerEvents: 'none', outline: 'none' }}
                          />
                          <Bar yAxisId="left" dataKey="valid" name="진성 이슈" stackId="r" fill={isDark ? '#4fa88d' : '#2f856d'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                          {barDetailMode === 'simple' ? (
                            <Bar yAxisId="left" dataKey="falseTotal" name="가성 이슈" stackId="r" fill={isDark ? '#c96e7d' : '#b84a5e'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                          ) : (
                            <>
                              <Bar yAxisId="left" dataKey="duplicate" name="중복" stackId="r" fill={isDark ? '#c49a5c' : '#b07b3a'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                              <Bar yAxisId="left" dataKey="not_bug" name="이슈아님" stackId="r" fill={isDark ? '#c96e7d' : '#b84a5e'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                              <Bar yAxisId="left" dataKey="unreproducible" name="재현불가" stackId="r" fill={isDark ? '#9187b8' : '#6e639e'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                            </>
                          )}
                          <Bar yAxisId="left" dataKey="review" name="확인 필요" stackId="r" fill={isDark ? '#c9885c' : '#b86b3a'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                          <Bar yAxisId="left" dataKey="pending" name="오픈이슈" stackId="r" fill={isDark ? '#64748b' : '#94a3b8'} stroke={barStroke} strokeWidth={1} radius={[3, 3, 0, 0]} maxBarSize={32} className="cursor-pointer" />
                          <Line
                            yAxisId="right"
                            type="monotone"
                            dataKey={rateMetric}
                            name={rateMetric === 'validRate' ? '진성률(전체 대비)' : '진성률(확정 건 기준)'}
                            stroke={isDark ? '#6d9bc4' : '#335c85'}
                            strokeWidth={2}
                            dot={{ r: 2.5 }}
                            activeDot={{ r: 4.5 }}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-4 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                  <div className="mb-2.5 flex items-baseline justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      서비스별 비교
                    </h2>
                    <span className="text-[11px] text-slate-400">클릭 시 필터</span>
                  </div>
                  <div className="h-64 w-full mt-auto">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={[...result.serviceMetrics].sort((a, b) => b.total - a.total)}
                        layout="vertical"
                        margin={{ top: 2, right: 38, left: 0, bottom: 2 }}
                        onClick={(state) => {
                          const payload = (
                            state as { activePayload?: Array<{ payload: { service: string } }> }
                          )?.activePayload?.[0]?.payload;
                          if (payload?.service) {
                            setSelectedService((prev) =>
                              prev === payload.service ? '__all__' : payload.service
                            );
                          }
                        }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
                        <XAxis type="number" allowDecimals={false} tick={{ fill: axisColor, fontSize: 10 }} axisLine={false} tickLine={false} />
                        <YAxis type="category" dataKey="service" width={76} tick={{ fill: isDark ? '#cbd5e1' : '#334155', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <Tooltip
                          content={renderServiceBarTooltip}
                          cursor={{ fill: isDark ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.04)', radius: 4 }}
                          offset={14}
                          allowEscapeViewBox={{ x: true, y: true }}
                          isAnimationActive={false}
                          wrapperStyle={{ zIndex: 50, pointerEvents: 'none', outline: 'none' }}
                        />
                        <Bar dataKey="valid" name="진성 이슈" stackId="s" fill={isDark ? '#4fa88d' : '#2f856d'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                        {barDetailMode === 'simple' ? (
                          <Bar dataKey="falseTotal" name="가성 이슈" stackId="s" fill={isDark ? '#c96e7d' : '#b84a5e'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                        ) : (
                          <>
                            <Bar dataKey="duplicate" name="중복" stackId="s" fill={isDark ? '#c49a5c' : '#b07b3a'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                            <Bar dataKey="not_bug" name="이슈아님" stackId="s" fill={isDark ? '#c96e7d' : '#b84a5e'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                            <Bar dataKey="unreproducible" name="재현불가" stackId="s" fill={isDark ? '#9187b8' : '#6e639e'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                          </>
                        )}
                        <Bar dataKey="review" name="확인 필요" stackId="s" fill={isDark ? '#c9885c' : '#b86b3a'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                        <Bar dataKey="pending" name="오픈이슈" stackId="s" fill={isDark ? '#64748b' : '#94a3b8'} stroke={barStroke} strokeWidth={1} radius={[0, 4, 4, 0]} barSize={18} className="cursor-pointer">
                          <LabelList
                            dataKey="total"
                            position="right"
                            formatter={(v: unknown) => `${String(v ?? '')}건`}
                            style={{ fill: axisColor, fontSize: 10, fontFamily: '"IBM Plex Mono", "Pretendard Variable", Pretendard, ui-monospace, monospace', fontWeight: 500 }}
                          />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Service-Grouped QA Round Cards */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      차수 목록
                    </h2>
                    <span className="text-xs text-slate-400 dark:text-slate-500">
                      클릭 시 해당 차수 이슈 보기
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onGoToRounds}
                    className="text-xs font-medium text-[#335c85] dark:text-[#7da8d0] hover:underline whitespace-nowrap shrink-0"
                  >
                    차수 수정
                  </button>
                </div>

                <div className="p-3.5 space-y-3.5 bg-slate-100/70 dark:bg-slate-950/60">
                  {(() => {
                    const svcTones = isDark
                      ? [
                          { accent: '#6f97c0', headBg: 'rgba(111,151,192,0.12)', text: '#a3c3e2' },
                          { accent: '#5ea392', headBg: 'rgba(94,163,146,0.12)', text: '#95cbbe' },
                          { accent: '#928bb8', headBg: 'rgba(146,139,184,0.12)', text: '#bdb8da' },
                          { accent: '#bfa06b', headBg: 'rgba(191,160,107,0.12)', text: '#dac49c' },
                          { accent: '#c0808f', headBg: 'rgba(192,128,143,0.12)', text: '#dbb0ba' },
                          { accent: '#8396a8', headBg: 'rgba(131,150,168,0.12)', text: '#b3c1cf' },
                        ]
                      : [
                          { accent: '#446b94', headBg: 'rgba(68,107,148,0.08)', text: '#2e4e6e' },
                          { accent: '#3c7f6f', headBg: 'rgba(60,127,111,0.08)', text: '#265c4f' },
                          { accent: '#6e6699', headBg: 'rgba(110,102,153,0.08)', text: '#4a436c' },
                          { accent: '#9c7640', headBg: 'rgba(156,118,64,0.08)', text: '#6e5025' },
                          { accent: '#9c5968', headBg: 'rgba(156,89,104,0.08)', text: '#6f3a47' },
                          { accent: '#586b7d', headBg: 'rgba(88,107,125,0.08)', text: '#3a4a58' },
                        ];
                    return visibleServicesForCards.map((svc, svcIdx) => {
                      const bundle = result.serviceRoundBundles[svc];
                      if (!bundle || bundle.rounds.length === 0) return null;
                      const tone = svcTones[svcIdx % svcTones.length];
                      const svcMetric = result.serviceMetrics.find((m) => m.service === svc);
                      const svcTotal = svcMetric ? svcMetric.total : bundle.rounds.reduce((a, r) => a + r.total, 0);
                      const svcValid = svcMetric ? svcMetric.valid : bundle.rounds.reduce((a, r) => a + r.valid, 0);
                      const svcFalseTotal = svcMetric ? svcMetric.falseTotal : bundle.rounds.reduce((a, r) => a + r.falseTotal, 0);
                      const svcRate = svcMetric
                        ? svcMetric.validRate
                        : svcTotal > 0
                          ? Math.round((svcValid / svcTotal) * 1000) / 10
                          : 0;
                      const svcDecidedRate = svcMetric
                        ? svcMetric.decidedValidRate
                        : svcValid + svcFalseTotal > 0
                          ? Math.round((svcValid / (svcValid + svcFalseTotal)) * 1000) / 10
                          : 0;
                      return (
                        <section
                          key={svc}
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none"
                          style={{ borderLeft: `3px solid ${tone.accent}` }}
                        >
                          <div
                            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800"
                            style={{ backgroundColor: tone.headBg }}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="inline-flex h-2 w-2 rounded-[2px] shrink-0"
                                style={{ backgroundColor: tone.accent }}
                                aria-hidden="true"
                              />
                              <span
                                className="text-[13.5px] font-bold tracking-[-0.01em] truncate"
                                style={{ color: tone.text }}
                              >
                                {svc}
                              </span>
                              <span className="rounded bg-white/75 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-700/70 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                                {bundle.rounds.length}개 차수
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-[11px] tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
                              <span>
                                전체 <strong className="font-semibold text-slate-900 dark:text-slate-100">{svcTotal}</strong>
                              </span>
                              <span>
                                진성 <strong className="font-semibold text-[#246956] dark:text-[#7ac0a9]">{svcValid}</strong>
                              </span>
                              <span title={VALID_RATE_ALL_TIP}>
                                전체 대비 <strong className={`font-semibold ${getRateTextClass(svcRate)}`}>{svcRate}%</strong>
                              </span>
                              <span title={VALID_RATE_DECIDED_TIP}>
                                확정 건 기준 <strong className={`font-semibold ${getRateTextClass(svcDecidedRate)}`}>{svcDecidedRate}%</strong>
                              </span>
                            </div>
                          </div>

                          <div className="p-3 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2">
                            {bundle.rounds.map((r) => {
                              const pct = (n: number) => (r.total > 0 ? (n / r.total) * 100 : 0);
                              return (
                                <button
                                  key={r.roundId}
                                  type="button"
                                  title={`${VALID_RATE_ALL_TIP}\n${VALID_RATE_DECIDED_TIP}`}
                                  onClick={() => jumpToList({ service: svc, roundId: r.roundId })}
                                  className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/35 px-2.5 py-2 text-left transition-colors hover:border-slate-400 dark:hover:border-slate-600 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 cursor-pointer"
                                >
                                  <div className="flex items-baseline justify-between gap-1.5">
                                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                      {r.name}
                                    </span>
                                    <span
                                      className={`text-[11px] font-semibold tabular-nums shrink-0 ${getRateTextClass(r.validRate)}`}
                                    >
                                      {r.validRate}%
                                    </span>
                                  </div>
                                  <div className="mt-0.5 text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                                    {r.periodLabel}
                                  </div>
                                  <div className="mt-2 flex h-1 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-700/80">
                                    {r.valid > 0 && <div style={{ width: `${pct(r.valid)}%` }} className="bg-[#2f856d] dark:bg-[#4fa88d]" />}
                                    {r.falseTotal > 0 && <div style={{ width: `${pct(r.falseTotal)}%` }} className="bg-[#b84a5e] dark:bg-[#c96e7d]" />}
                                    {r.review > 0 && <div style={{ width: `${pct(r.review)}%` }} className="bg-[#b86b3a] dark:bg-[#c9885c]" />}
                                    {r.pending > 0 && <div style={{ width: `${pct(r.pending)}%` }} className="bg-slate-400/70 dark:bg-slate-500" />}
                                  </div>
                                  <div className="mt-1.5 flex items-center justify-between text-[10.5px] tabular-nums text-slate-500 dark:text-slate-400">
                                    <span>진성 {r.valid}/{r.total}</span>
                                    <span>확정 {r.decidedValidRate}%</span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      );
                    });
                  })()}
                </div>
              </div>
            </div>
          )}

          {/* VIEW 2: ASSIGNEE & PRIORITY RANKINGS (Assignee FIRST & DEFAULT!) */}
          {summaryView === 'breakdown' && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="flex flex-col gap-2.5 px-4 py-3 border-b border-slate-200 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
                <div className="inline-flex flex-wrap rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
                  {availableBreakdownTabs.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setBreakdownTab(t.id)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                        effectiveBreakdownTab === t.id
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {effectiveBreakdownTab !== 'reasons' && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {selectedService === '__all__' && result.services.length > 1 && (
                      <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
                        <button
                          type="button"
                          onClick={() => setBreakdownScope('all')}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                            breakdownScope === 'all'
                              ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          전체 순위
                        </button>
                        <button
                          type="button"
                          onClick={() => setBreakdownScope('byService')}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                            breakdownScope === 'byService'
                              ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          서비스별
                        </button>
                      </div>
                    )}
                    {effectiveBreakdownTab !== 'priority' && (
                      <div className="inline-flex items-center gap-1 text-[11px]">
                        {(
                          [
                            { id: 'total', label: '전체순' },
                            { id: 'valid', label: '진성순' },
                            { id: 'validRate', label: '진성률(전체 대비)순' },
                          ] as Array<{ id: DimensionSort; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            title={opt.id === 'validRate' ? VALID_RATE_ALL_TIP : undefined}
                            onClick={() => setBreakdownSort(opt.id)}
                            className={`rounded-md px-2 py-1 font-medium whitespace-nowrap transition-colors ${
                              breakdownSort === opt.id
                                ? 'bg-blue-600 text-white'
                                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {effectiveBreakdownTab === 'reasons' ? (
                <div className="p-4">
                  {scoped.reasons.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-500">
                      분류된 가성 이슈가 없습니다.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-x-8 gap-y-3 md:grid-cols-2">
                      {scoped.reasons.slice(0, 12).map((r) => {
                        const meta = CATEGORY_META[r.category];
                        return (
                          <div key={r.name} className="space-y-1">
                            <div className="flex items-center justify-between gap-3 text-xs">
                              <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                {r.name}
                              </span>
                              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                <strong className="text-slate-900 dark:text-slate-100">{r.count}건</strong> · {r.percent}%
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(4, r.percent)}%`,
                                  backgroundColor: isDark ? meta.darkColor : meta.color,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : !activeDimensionStats || activeDimensionStats.global.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  표시할 데이터가 없습니다.
                </div>
              ) : effectiveBreakdownScope === 'all' ? (
                <div className="overflow-x-auto">
                  {(() => {
                    const rows = activeDimensionStats.global;
                    const maxTotal = Math.max(1, ...rows.map((x) => x.total));
                    const isPriority = effectiveBreakdownTab === 'priority';
                    const showServiceCol =
                      !isPriority && selectedService === '__all__' && result.services.length > 1;
                    return (
                      <table className="w-full text-xs whitespace-nowrap tabular-nums">
                        <thead className="bg-slate-50/70 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                          <tr>
                            {!isPriority && <th className="px-4 py-2.5 text-center font-semibold w-12">순위</th>}
                            <th className="px-4 py-2.5 text-left font-semibold">
                              {dimensionEntityLabel(effectiveBreakdownTab)}
                            </th>
                            {showServiceCol && <th className="px-3 py-2.5 text-left font-semibold">서비스</th>}
                            <th className="px-3 py-2.5 text-left font-semibold min-w-[140px]">비율</th>
                            <th className="px-3 py-2.5 text-right font-semibold">전체</th>
                            <th className="px-3 py-2.5 text-right font-semibold text-[#246956] dark:text-[#7ac0a9]">진성</th>
                            <th className="px-3 py-2.5 text-right font-semibold text-[#923848] dark:text-[#d88d99]">가성</th>
                            <th className="px-3 py-2.5 text-right font-semibold">미해결</th>
                            <th className="px-3 py-2.5 text-right font-semibold cursor-help" title={VALID_RATE_ALL_TIP}>진성률(전체 대비)</th>
                            <th className="px-3 py-2.5 text-right font-semibold cursor-help" title={VALID_RATE_DECIDED_TIP}>진성률(확정 건 기준)</th>
                            {hasLeadTimeAny && <th className="px-4 py-2.5 text-right font-semibold">처리일</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {rows.slice(0, 20).map((row) => {
                            const openCount = row.review + row.pending;
                            return (
                              <tr
                                key={row.label}
                                onClick={() => {
                                  if (row.isUnassigned) return;
                                  jumpToList({
                                    service: selectedService === '__all__' ? '' : selectedService,
                                    query: row.label,
                                  });
                                }}
                                className={`transition-colors ${
                                  row.isUnassigned
                                    ? 'opacity-65 cursor-default'
                                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/55 cursor-pointer'
                                }`}
                              >
                                {!isPriority && (
                                  <td className="px-4 py-2 text-center font-mono font-bold">
                                    {row.rank > 0 ? (
                                      <span className={row.rank <= 3 ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'}>
                                        {row.rank}
                                      </span>
                                    ) : (
                                      '—'
                                    )}
                                  </td>
                                )}
                                <td className="px-4 py-2 font-semibold text-slate-900 dark:text-slate-100">
                                  {row.label}
                                </td>
                                {showServiceCol && (
                                  <td className="px-3 py-2 text-slate-500 dark:text-slate-400 max-w-[160px] truncate">
                                    {row.services.join(', ')}
                                  </td>
                                )}
                                <td className="px-3 py-2">{renderDimensionRowBar(row, maxTotal)}</td>
                                <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                                  {row.total}
                                  <span className="ml-1 text-[10px] font-normal text-slate-400">
                                    {row.shareOfTotal}%
                                  </span>
                                </td>
                                <td className={`px-3 py-2 text-right font-mono font-semibold ${numTone(row.valid, 'text-[#246956] dark:text-[#7ac0a9]')}`}>
                                  {row.valid}
                                </td>
                                <td className={`px-3 py-2 text-right font-mono ${numTone(row.falseTotal, 'text-[#923848] dark:text-[#d88d99]')}`}>
                                  {row.falseTotal}
                                </td>
                                <td className={`px-3 py-2 text-right font-mono ${numTone(openCount, 'text-[#8c4f27] dark:text-[#d69f78]')}`}>
                                  {openCount}
                                </td>
                                <td className="px-3 py-2 text-right font-mono font-bold">
                                  <span className={getRateTextClass(row.validRate)}>{row.validRate}%</span>
                                </td>
                                <td className="px-3 py-2 text-right font-mono font-bold">
                                  <span className={getRateTextClass(row.decidedValidRate)}>{row.decidedValidRate}%</span>
                                </td>
                                {hasLeadTimeAny && (
                                  <td className="px-4 py-2 text-right font-mono text-slate-600 dark:text-slate-300">
                                    {row.avgLeadDays !== null ? `${row.avgLeadDays}일` : '—'}
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    );
                  })()}
                </div>
              ) : (
                <div className="grid grid-cols-1 divide-y divide-slate-200 dark:divide-slate-800 lg:grid-cols-2 lg:divide-y-0 lg:gap-px lg:bg-slate-200 lg:dark:bg-slate-800">
                  {activeDimensionStats.byService.map((group) => {
                    const maxTotal = Math.max(1, ...group.rows.map((x) => x.total));
                    const isPriority = effectiveBreakdownTab === 'priority';
                    return (
                      <div key={group.service} className="bg-white dark:bg-slate-900 p-4 space-y-2.5">
                        <div className="flex items-baseline justify-between gap-2 pb-1.5 border-b border-slate-100 dark:border-slate-800">
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                            {group.service}
                          </span>
                          <span
                            className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 cursor-help"
                            title={`${VALID_RATE_ALL_TIP}\n${VALID_RATE_DECIDED_TIP}`}
                          >
                            {group.total}건 · 전체 대비{' '}
                            <strong className={getRateTextClass(group.validRate)}>
                              {group.validRate}%
                            </strong>{' '}
                            · 확정{' '}
                            <strong className={getRateTextClass(group.decidedValidRate)}>
                              {group.decidedValidRate}%
                            </strong>
                          </span>
                        </div>
                        <div className="space-y-1">
                          {group.rows.slice(0, 6).map((row) => (
                            <button
                              key={row.label}
                              type="button"
                              disabled={row.isUnassigned}
                              onClick={() =>
                                jumpToList({
                                  service: group.service,
                                  query: row.isUnassigned ? '' : row.label,
                                })
                              }
                              className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left transition-colors ${
                                row.isUnassigned
                                  ? 'opacity-65 cursor-default'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer'
                              }`}
                            >
                              {!isPriority && (
                                <span
                                  className={`w-5 shrink-0 font-mono text-[11px] font-bold tabular-nums ${
                                    row.rank === 1 ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'
                                  }`}
                                >
                                  {row.rank > 0 ? row.rank : '—'}
                                </span>
                              )}
                              <span className="w-20 shrink-0 text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                                {row.label}
                              </span>
                              <div className="flex-1">{renderDimensionRowBar(row, maxTotal)}</div>
                              <span
                                className="w-28 shrink-0 text-right font-mono text-[11px] tabular-nums"
                                title={`${VALID_RATE_ALL_TIP}\n${VALID_RATE_DECIDED_TIP}`}
                              >
                                <span className="text-slate-500 dark:text-slate-400">
                                  {row.valid}/{row.total}
                                </span>{' '}
                                <span className={`font-bold ${getRateTextClass(row.validRate)}`}>
                                  {row.validRate}%
                                </span>{' '}
                                <span className="text-[10px] text-slate-400">
                                  ({row.decidedValidRate}%)
                                </span>
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* VIEW 3: ROUND SUMMARY TABLE */}
          {summaryView === 'rounds' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="flex flex-col gap-2.5 px-4 py-3 border-b border-slate-200 dark:border-slate-800 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    차수별 집계표
                  </h2>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {scoped.rounds.length}개
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
                    {(
                      [
                        { id: 'service', label: '서비스별' },
                        { id: 'month', label: '월별' },
                        { id: 'flat', label: '시간순' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRoundGroupBy(opt.id)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                          roundGroupBy === opt.id
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {roundGroupBy !== 'flat' && groupedRounds.length > 0 && (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setAllGroupsExpanded(true)}
                        className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        전체 펼침
                      </button>
                      <button
                        type="button"
                        onClick={() => setAllGroupsExpanded(false)}
                        className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        전체 접기
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => downloadRoundSummaryXLSX(result)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                    title="헤더 색상과 수식이 적용된 Excel(.xlsx) 파일로 저장"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-500" /> Excel
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs whitespace-nowrap tabular-nums">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-semibold">
                        {roundGroupBy === 'service'
                          ? '서비스 / 차수'
                          : roundGroupBy === 'month'
                            ? '월 / 서비스 · 차수'
                            : '서비스'}
                      </th>
                      {roundGroupBy === 'flat' && <th className="px-3 py-2.5 text-left font-semibold">차수</th>}
                      <th className="px-3 py-2.5 text-left font-semibold">기간</th>
                      <th className="px-3 py-2.5 text-right font-semibold">영업일</th>
                      <th className="px-3 py-2.5 text-right font-semibold">전체</th>
                      <th className="px-3 py-2.5 text-right font-semibold text-[#246956] dark:text-[#7ac0a9]">진성 이슈</th>
                      <th className="px-3 py-2.5 text-right font-medium text-slate-500 dark:text-slate-400">중복</th>
                      <th className="px-3 py-2.5 text-right font-medium text-slate-500 dark:text-slate-400">이슈아님</th>
                      <th className="px-3 py-2.5 text-right font-medium text-slate-500 dark:text-slate-400">재현불가</th>
                      <th className="px-3 py-2.5 text-right font-semibold text-[#923848] dark:text-[#d88d99]">가성 합계</th>
                      <th className="px-3 py-2.5 text-right font-semibold text-[#8c4f27] dark:text-[#d69f78]">확인 필요</th>
                      <th className="px-3 py-2.5 text-right font-semibold">오픈이슈</th>
                      <th className="px-4 py-2.5 text-right font-semibold cursor-help" title={VALID_RATE_ALL_TIP}>진성률(전체 대비)</th>
                      <th className="px-4 py-2.5 text-right font-semibold cursor-help" title={VALID_RATE_DECIDED_TIP}>진성률(확정 건 기준)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {roundGroupBy === 'flat'
                      ? scoped.rounds.map((r) => (
                          <tr
                            key={r.roundId}
                            onClick={() => jumpToList({ service: r.service, roundId: r.roundId })}
                            className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                          >
                            <td className="px-4 py-2 font-semibold text-slate-900 dark:text-slate-100">{r.service}</td>
                            <td className="px-3 py-2 text-blue-700 dark:text-blue-300 font-medium">{r.name}</td>
                            <td className="px-3 py-2 font-mono text-slate-500 dark:text-slate-400">{r.periodLabel}</td>
                            <td className="px-3 py-2 text-right font-mono text-slate-500 dark:text-slate-400">{r.businessDays}일</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">{r.total}</td>
                            <td className={`px-3 py-2 text-right font-mono font-bold ${numTone(r.valid, 'text-[#246956] dark:text-[#7ac0a9]')}`}>{r.valid}</td>
                            <td className={`px-3 py-2 text-right font-mono ${numTone(r.duplicate, 'text-[#875c28] dark:text-[#d4b078]')}`}>{r.duplicate}</td>
                            <td className={`px-3 py-2 text-right font-mono ${numTone(r.not_bug)}`}>{r.not_bug}</td>
                            <td className={`px-3 py-2 text-right font-mono ${numTone(r.unreproducible)}`}>{r.unreproducible}</td>
                            <td className={`px-3 py-2 text-right font-mono font-semibold ${numTone(r.falseTotal, 'text-[#923848] dark:text-[#d88d99]')}`}>{r.falseTotal}</td>
                            <td className={`px-3 py-2 text-right font-mono ${numTone(r.review, 'font-semibold text-[#8c4f27] dark:text-[#d69f78]')}`}>{r.review}</td>
                            <td className={`px-3 py-2 text-right font-mono ${numTone(r.pending, 'text-slate-500 dark:text-slate-400')}`}>{r.pending}</td>
                            <td className="px-4 py-2 text-right">
                              <div className="inline-flex items-center gap-2">
                                <div className="w-12 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                  <div className={`h-full rounded-full ${getRateBarClass(r.validRate)}`} style={{ width: `${r.validRate}%` }} />
                                </div>
                                <span className={`font-mono font-bold w-10 text-right ${getRateTextClass(r.validRate)}`}>{r.validRate}%</span>
                              </div>
                            </td>
                            <td className="px-4 py-2 text-right font-mono font-bold">
                              <span className={getRateTextClass(r.decidedValidRate)}>{r.decidedValidRate}%</span>
                            </td>
                          </tr>
                        ))
                      : groupedRounds.map((g) => {
                          const expanded = isGroupExpanded(g.key);
                          return (
                            <React.Fragment key={g.key}>
                              <tr
                                onClick={() => toggleGroup(g.key)}
                                className="cursor-pointer bg-slate-50/70 dark:bg-slate-800/40 hover:bg-slate-100/90 dark:hover:bg-slate-800/80 transition-colors"
                              >
                                <td className="px-4 py-2.5">
                                  <div className="flex items-center gap-2">
                                    {expanded ? (
                                      <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                    ) : (
                                      <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                    )}
                                    <span className="font-bold text-slate-900 dark:text-slate-100">{g.label}</span>
                                    <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">{g.meta}</span>
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">{g.periodSpan || '-'}</td>
                                <td className="px-3 py-2.5 text-right font-mono text-slate-600 dark:text-slate-300">{g.businessDays}일</td>
                                <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900 dark:text-slate-100">{g.total}</td>
                                <td className={`px-3 py-2.5 text-right font-mono font-bold ${numTone(g.valid, 'text-[#246956] dark:text-[#7ac0a9]')}`}>{g.valid}</td>
                                <td className={`px-3 py-2.5 text-right font-mono ${numTone(g.duplicate, 'text-[#875c28] dark:text-[#d4b078]')}`}>{g.duplicate}</td>
                                <td className={`px-3 py-2.5 text-right font-mono ${numTone(g.not_bug)}`}>{g.not_bug}</td>
                                <td className={`px-3 py-2.5 text-right font-mono ${numTone(g.unreproducible)}`}>{g.unreproducible}</td>
                                <td className={`px-3 py-2.5 text-right font-mono font-semibold ${numTone(g.falseTotal, 'text-[#923848] dark:text-[#d88d99]')}`}>{g.falseTotal}</td>
                                <td className={`px-3 py-2.5 text-right font-mono ${numTone(g.review, 'font-semibold text-[#8c4f27] dark:text-[#d69f78]')}`}>{g.review}</td>
                                <td className={`px-3 py-2.5 text-right font-mono ${numTone(g.pending, 'text-slate-500 dark:text-slate-400')}`}>{g.pending}</td>
                                <td className="px-4 py-2.5 text-right">
                                  <div className="inline-flex items-center gap-2">
                                    <div className="w-12 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                                      <div className={`h-full rounded-full ${getRateBarClass(g.validRate)}`} style={{ width: `${g.validRate}%` }} />
                                    </div>
                                    <span className={`font-mono font-bold w-10 text-right ${getRateTextClass(g.validRate)}`}>{g.validRate}%</span>
                                  </div>
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono font-bold">
                                  <span className={getRateTextClass(g.decidedValidRate)}>{g.decidedValidRate}%</span>
                                </td>
                              </tr>
                              {expanded &&
                                g.items.map((r) => (
                                  <tr
                                    key={r.roundId}
                                    onClick={() => jumpToList({ service: r.service, roundId: r.roundId })}
                                    className="cursor-pointer bg-white dark:bg-slate-900/60 hover:bg-blue-50/60 dark:hover:bg-slate-800/70 transition-colors"
                                  >
                                    <td className="pl-10 pr-3 py-2">
                                      <div className="flex items-center gap-2">
                                        {roundGroupBy === 'month' && (
                                          <span className="font-semibold text-slate-700 dark:text-slate-200">{r.service}</span>
                                        )}
                                        <span className="font-medium text-blue-700 dark:text-blue-300">{r.name}</span>
                                      </div>
                                    </td>
                                    <td className="px-3 py-2 font-mono text-slate-500 dark:text-slate-400">{r.periodLabel}</td>
                                    <td className="px-3 py-2 text-right font-mono text-slate-500 dark:text-slate-400">{r.businessDays}일</td>
                                    <td className="px-3 py-2 text-right font-mono font-semibold text-slate-800 dark:text-slate-200">{r.total}</td>
                                    <td className={`px-3 py-2 text-right font-mono font-semibold ${numTone(r.valid, 'text-[#246956] dark:text-[#7ac0a9]')}`}>{r.valid}</td>
                                    <td className={`px-3 py-2 text-right font-mono ${numTone(r.duplicate, 'text-[#875c28] dark:text-[#d4b078]')}`}>{r.duplicate}</td>
                                    <td className={`px-3 py-2 text-right font-mono ${numTone(r.not_bug)}`}>{r.not_bug}</td>
                                    <td className={`px-3 py-2 text-right font-mono ${numTone(r.unreproducible)}`}>{r.unreproducible}</td>
                                    <td className={`px-3 py-2 text-right font-mono font-semibold ${numTone(r.falseTotal, 'text-[#923848] dark:text-[#d88d99]')}`}>{r.falseTotal}</td>
                                    <td className={`px-3 py-2 text-right font-mono ${numTone(r.review, 'font-semibold text-[#8c4f27] dark:text-[#d69f78]')}`}>{r.review}</td>
                                    <td className={`px-3 py-2 text-right font-mono ${numTone(r.pending, 'text-slate-500 dark:text-slate-400')}`}>{r.pending}</td>
                                    <td className="px-4 py-2 text-right">
                                      <div className="inline-flex items-center gap-2">
                                        <div className="w-12 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                          <div className={`h-full rounded-full ${getRateBarClass(r.validRate)}`} style={{ width: `${r.validRate}%` }} />
                                        </div>
                                        <span className={`font-mono font-semibold w-10 text-right ${getRateTextClass(r.validRate)}`}>{r.validRate}%</span>
                                      </div>
                                    </td>
                                    <td className="px-4 py-2 text-right font-mono font-semibold">
                                      <span className={getRateTextClass(r.decidedValidRate)}>{r.decidedValidRate}%</span>
                                    </td>
                                  </tr>
                                ))}
                            </React.Fragment>
                          );
                        })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* VIEW 4: MONTHLY COMPARISON */}
          {summaryView === 'monthly' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-stretch">
                <div className="lg:col-span-8 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                  <div className="mb-2.5 flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        월별 추이
                      </h2>
                      {renderLegend(true)}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {renderRateMetricToggle()}
                      {renderBarModeToggle()}
                    </div>
                  </div>
                  <div className="h-56 w-full mt-auto">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={scoped.monthly}
                        margin={{ top: 8, right: 6, left: -18, bottom: 0 }}
                        onClick={(state) => {
                          const payload = (
                            state as { activePayload?: Array<{ payload: { month: string } }> }
                          )?.activePayload?.[0]?.payload;
                          if (payload?.month) {
                            jumpToList({
                              service: selectedService === '__all__' ? '' : selectedService,
                              month: payload.month,
                            });
                          }
                        }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                        <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 12 }} axisLine={{ stroke: gridColor }} tickLine={false} />
                        <YAxis yAxisId="left" allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                        <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: isDark ? '#6d9bc4' : '#335c85', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <Tooltip
                          content={renderComposedTooltip}
                          cursor={{ fill: isDark ? 'rgba(148,163,184,0.07)' : 'rgba(15,23,42,0.04)', radius: 4 }}
                          offset={14}
                          isAnimationActive={false}
                          wrapperStyle={{ zIndex: 50, pointerEvents: 'none', outline: 'none' }}
                        />
                        <Bar yAxisId="left" dataKey="valid" name="진성 이슈" stackId="a" fill={isDark ? '#4fa88d' : '#2f856d'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                        {barDetailMode === 'simple' ? (
                          <Bar yAxisId="left" dataKey="falseTotal" name="가성 이슈" stackId="a" fill={isDark ? '#c96e7d' : '#b84a5e'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                        ) : (
                          <>
                            <Bar yAxisId="left" dataKey="duplicate" name="중복" stackId="a" fill={isDark ? '#c49a5c' : '#b07b3a'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                            <Bar yAxisId="left" dataKey="not_bug" name="이슈아님" stackId="a" fill={isDark ? '#c96e7d' : '#b84a5e'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                            <Bar yAxisId="left" dataKey="unreproducible" name="재현불가" stackId="a" fill={isDark ? '#9187b8' : '#6e639e'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                          </>
                        )}
                        <Bar yAxisId="left" dataKey="review" name="확인 필요" stackId="a" fill={isDark ? '#c9885c' : '#b86b3a'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                        <Bar yAxisId="left" dataKey="pending" name="오픈이슈" stackId="a" fill={isDark ? '#64748b' : '#94a3b8'} stroke={barStroke} strokeWidth={1} radius={[3, 3, 0, 0]} maxBarSize={42} className="cursor-pointer" />
                        <Line
                          yAxisId="right"
                          type="monotone"
                          dataKey={rateMetric}
                          name={rateMetric === 'validRate' ? '진성률(전체 대비)' : '진성률(확정 건 기준)'}
                          stroke={isDark ? '#6d9bc4' : '#335c85'}
                          strokeWidth={2}
                          dot={{ r: 2.5 }}
                          activeDot={{ r: 4.5 }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="lg:col-span-4 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                  <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-slate-100">
                    가성 주요 사유
                  </h2>
                  {scoped.reasons.length === 0 ? (
                    <div className="my-auto py-8 text-center text-xs text-slate-500">
                      분류된 가성 이슈가 없습니다.
                    </div>
                  ) : (
                    <div className="space-y-2.5 my-auto">
                      {scoped.reasons.slice(0, 6).map((r) => {
                        const meta = CATEGORY_META[r.category];
                        return (
                          <div key={r.name} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                {r.name}
                              </span>
                              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                <strong className="text-slate-900 dark:text-slate-100">{r.count}건</strong> · {r.percent}%
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(4, r.percent)}%`,
                                  backgroundColor: isDark ? meta.darkColor : meta.color,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    서비스 × 월별 비교
                  </h2>
                  <div className="inline-flex self-start rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 shrink-0">
                    {(
                      [
                        { id: 'validRate', label: '진성률(전체 대비)' },
                        { id: 'valid', label: '진성' },
                        { id: 'falseTotal', label: '가성' },
                        { id: 'total', label: '전체' },
                      ] as Array<{ id: HeatmapMode; label: string }>
                    ).map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        title={o.id === 'validRate' ? VALID_RATE_ALL_TIP : undefined}
                        onClick={() => setHeatmapMode(o.id)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                          heatmapMode === o.id
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-xs whitespace-nowrap tabular-nums">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                        <th className="px-4 py-2 text-left font-semibold">서비스</th>
                        {result.months.map((m) => (
                          <th key={m} className="px-3 py-2 text-center font-semibold">
                            {formatMonthHeader(m)}
                          </th>
                        ))}
                        <th className="px-4 py-2 text-right font-semibold">
                          {heatmapMode === 'validRate' ? '평균' : '합계'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {result.serviceMetrics.map((svc) => (
                        <tr key={svc.service}>
                          <td className="px-4 py-2 font-semibold text-slate-900 dark:text-slate-100">
                            {svc.service}
                          </td>
                          {result.months.map((m) => {
                            const cell = heatmapLookup.get(`${svc.service}::${m}`);
                            const hasData = Boolean(cell && cell.total > 0);
                            const val = cell ? cell[heatmapMode] : 0;
                            const subLabel = !cell
                              ? ''
                              : heatmapMode === 'validRate'
                                ? `${cell.valid}/${cell.total}건`
                                : `${cell.validRate}%`;
                            return (
                              <td key={m} className="p-1">
                                <button
                                  type="button"
                                  disabled={!hasData}
                                  title={
                                    hasData && cell
                                      ? `진성률(전체 대비) ${cell.validRate}% (${cell.valid}/${cell.total}건)\n진성률(확정 건 기준) ${cell.decidedValidRate}% (${cell.valid}/${cell.valid + cell.falseTotal}건)`
                                      : undefined
                                  }
                                  onClick={() => jumpToList({ service: svc.service, month: m })}
                                  style={getHeatStyle(val, hasData)}
                                  className={`w-full min-w-[78px] rounded-md px-2 py-1.5 text-center transition-opacity ${
                                    hasData
                                      ? 'hover:opacity-80 cursor-pointer'
                                      : 'text-slate-300 dark:text-slate-700'
                                  }`}
                                >
                                  {hasData ? (
                                    <>
                                      <div className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                                        {heatmapMode === 'validRate' ? `${val}%` : `${val}건`}
                                      </div>
                                      <div className="text-[10px] text-slate-600 dark:text-slate-300">
                                        {subLabel}
                                      </div>
                                    </>
                                  ) : (
                                    '—'
                                  )}
                                </button>
                              </td>
                            );
                          })}
                          <td className="px-4 py-2 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                            {heatmapMode === 'validRate' ? `${svc.validRate}%` : `${svc[heatmapMode]}건`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ISSUE LIST */}
      {tab === 'list' && (
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              {(
                [
                  { id: 'all', label: `전체 ${result.totals.total}` },
                  { id: 'review', label: `확인 필요 ${result.totals.review}` },
                  { id: 'valid', label: `진성 ${result.totals.valid}` },
                  { id: 'false', label: `가성 전체 ${result.totals.falseTotal}` },
                  { id: 'duplicate', label: `중복 ${result.totals.duplicate}` },
                  { id: 'not_bug', label: `이슈아님 ${result.totals.not_bug}` },
                  { id: 'unreproducible', label: `재현불가 ${result.totals.unreproducible}` },
                  { id: 'pending', label: `오픈이슈 ${result.totals.pending}` },
                ] as Array<{ id: ListFilterCat; label: string }>
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setListCat(c.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                    listCat === c.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  value={listQuery}
                  onChange={(e) => setListQuery(e.target.value)}
                  placeholder="Key, 제목, 담당자, 보고자, 우선순위 검색"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-9 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <select
                value={listService}
                onChange={(e) => {
                  setListService(e.target.value);
                  setListRoundId('');
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">전체 서비스</option>
                {result.services.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                value={listRoundId}
                onChange={(e) => setListRoundId(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 max-w-[200px]"
              >
                <option value="">전체 차수</option>
                {availableRoundOptions.map((r) => (
                  <option key={r.roundId} value={r.roundId}>
                    {listService ? `${r.name} (${r.periodLabel})` : `${r.service} · ${r.name}`}
                  </option>
                ))}
              </select>
              <select
                value={listMonth}
                onChange={(e) => setListMonth(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">전체 월</option>
                {result.months.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              {ops.hasPriorityData && (
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyHighPriority}
                    onChange={(e) => setOnlyHighPriority(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600"
                  />
                  높음 이상만
                </label>
              )}
              {result.totals.overriddenCount > 0 && (
                <button
                  type="button"
                  onClick={onClearOverrides}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> 초기화 ({result.totals.overriddenCount})
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="tabular-nums font-medium">{filteredIssues.length.toLocaleString()}건</span>
              <div className="flex items-center gap-3">
                <span>행 클릭 시 원본 전체 보기</span>
                <button
                  type="button"
                  disabled={filteredIssues.length === 0}
                  onClick={() => {
                    const labelParts = [
                      listService || '전체',
                      listMonth || '',
                      listCat !== 'all' ? listCat : '',
                    ].filter(Boolean);
                    downloadFilteredIssuesXLSX(filteredIssues, labelParts.join('_'));
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  title="현재 검색·필터 조건에 맞는 이슈만 Excel(.xlsx)로 저장"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-500" />
                  목록 Excel
                </button>
              </div>
            </div>
            <div className="overflow-x-auto max-h-[580px]">
              <table className="w-full text-xs whitespace-nowrap">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-2 text-left">
                      <button type="button" onClick={() => toggleSort('service')} className="inline-flex items-center gap-1 font-semibold">
                        서비스 <ArrowUpDown className="h-3 w-3 opacity-50" />
                      </button>
                    </th>
                    <th className="px-3 py-2 text-left">
                      <button type="button" onClick={() => toggleSort('roundName')} className="inline-flex items-center gap-1 font-semibold">
                        차수 <ArrowUpDown className="h-3 w-3 opacity-50" />
                      </button>
                    </th>
                    <th className="px-3 py-2 text-left">
                      <button type="button" onClick={() => toggleSort('day')} className="inline-flex items-center gap-1 font-semibold">
                        날짜 <ArrowUpDown className="h-3 w-3 opacity-50" />
                      </button>
                    </th>
                    <th className="px-3 py-2 text-left">
                      <button type="button" onClick={() => toggleSort('key')} className="inline-flex items-center gap-1 font-semibold">
                        Key <ArrowUpDown className="h-3 w-3 opacity-50" />
                      </button>
                    </th>
                    <th className="px-3 py-2 text-left font-semibold">제목</th>
                    <th className="px-3 py-2 text-left font-semibold">담당 · 우선순위</th>
                    <th className="px-3 py-2 text-left font-semibold">상태 / 해결책</th>
                    <th className="px-4 py-2 text-left">
                      <button type="button" onClick={() => toggleSort('category')} className="inline-flex items-center gap-1 font-semibold">
                        판정 <ArrowUpDown className="h-3 w-3 opacity-50" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredIssues.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-6 py-10 text-center text-slate-500">
                        해당 조건의 이슈가 없습니다.
                      </td>
                    </tr>
                  ) : (
                    filteredIssues.map((it) => {
                      return (
                        <tr
                          key={it.uid}
                          onClick={() => setActiveIssueUid(it.uid)}
                          className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                        >
                          <td className="px-4 py-2 font-medium text-slate-900 dark:text-slate-100">{it.service}</td>
                          <td className="px-3 py-2 font-medium text-blue-700 dark:text-blue-300">{it.roundName}</td>
                          <td className="px-3 py-2 font-mono text-slate-500 dark:text-slate-400 tabular-nums">{it.day || it.month}</td>
                          <td className="px-3 py-2 font-mono font-semibold">
                            <a
                              href={getIssueKeyUrl(it.key)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              {it.key}
                            </a>
                          </td>
                          <td className="px-3 py-2 max-w-[260px]">
                            <div className="truncate text-slate-900 dark:text-slate-100">{it.summary || '(제목 없음)'}</div>
                            {it.needsReviewFlag && it.reviewReason && (
                              <div className="truncate text-[11px] text-orange-600 dark:text-orange-400">{it.reviewReason}</div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                            <span>{it.assignee || '—'}</span>
                            {it.priority && (
                              <>
                                <span className="mx-1 text-slate-300 dark:text-slate-600">·</span>
                                <span className={isHighPriorityLabel(it.priority) ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}>
                                  {it.priority}
                                </span>
                              </>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                            {it.status || '-'} / <span className="font-medium text-slate-900 dark:text-slate-100">{it.resolution || '(빈값)'}</span>
                          </td>
                          <td className="px-4 py-1.5" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center gap-1.5">
                              <select
                                aria-label={`${it.key} 판정 선택`}
                                value={it.category}
                                onChange={(e) => {
                                  const nextCat = e.target.value as IssueCategory;
                                  onSetOverride(it.uid, nextCat === it.autoCategory ? null : nextCat);
                                }}
                                className={`rounded-md border px-2 py-1 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500 ${SELECT_TONE_CLASS[it.category]}`}
                              >
                                {VERDICT_SELECT_OPTIONS.map((cat) => (
                                  <option
                                    key={cat}
                                    value={cat}
                                    className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                                  >
                                    {CATEGORY_META[cat].label}
                                  </option>
                                ))}
                              </select>
                              {it.isOverridden && (
                                <button
                                  type="button"
                                  title={`자동 판정(${CATEGORY_META[it.autoCategory].label})으로 되돌리기`}
                                  onClick={() => onSetOverride(it.uid, null)}
                                  className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors"
                                >
                                  수동
                                  <RotateCcw className="h-2.5 w-2.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: EXPORT & CHECKS */}
      {tab === 'export' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  파일 저장 · 공유
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  HTML은 현재 {isDark ? '다크모드' : '라이트모드'} 테마로, Excel은 서비스별 병합·소계 및 수식/색상 서식이 포함되어 저장됩니다.
                </p>
              </div>
              {result.services.length > 1 && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="export-scope-select"
                    className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap"
                  >
                    내보내기 범위
                  </label>
                  <select
                    id="export-scope-select"
                    value={effectiveExportScope}
                    onChange={(e) => setExportScope(e.target.value)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
                  >
                    <option value="__all__">
                      전체 서비스 ({result.services.length}개 · {result.issues.length.toLocaleString()}건)
                    </option>
                    {result.services.map((svc) => {
                      const cnt = result.serviceMetrics.find((m) => m.service === svc)?.total ?? 0;
                      return (
                        <option key={svc} value={svc}>
                          {svc} ({cnt.toLocaleString()}건)
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <button
                type="button"
                onClick={() =>
                  downloadUnifiedReportXLSX(result, effectiveExportScope)
                }
                className="flex flex-col items-start gap-2 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50/80 dark:bg-emerald-950/35 p-4 text-left hover:bg-emerald-100/80 dark:hover:bg-emerald-900/50 dark:hover:border-emerald-500 transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <div className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                    통합 Excel (4시트)
                  </div>
                  <div className="mt-0.5 text-xs text-emerald-700/80 dark:text-emerald-300/80">
                    서비스·차수·월·상세 전체
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadRoundSummaryXLSX(result, effectiveExportScope)
                }
                className="flex flex-col items-start gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/50 p-4 text-left hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:border-slate-500 transition-colors cursor-pointer"
              >
                <CalendarDays className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    차수별 Excel
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    서비스별 병합·소계 · {scopedExportResult.totals.roundTotal}차
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadSummaryXLSX(result, effectiveExportScope)
                }
                className="flex flex-col items-start gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/50 p-4 text-left hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:border-slate-500 transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="h-5 w-5 text-slate-700 dark:text-slate-300" />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    월별 Excel
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    서비스별 병합·소계 · 월 추이
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadDetailedIssuesXLSX(result, effectiveExportScope)
                }
                className="flex flex-col items-start gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/50 p-4 text-left hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:border-slate-500 transition-colors cursor-pointer"
              >
                <Download className="h-5 w-5 text-slate-700 dark:text-slate-300" />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    전체 상세 Excel
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {scopedExportResult.issues.length.toLocaleString()}건 · 이슈 링크 포함
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadStandaloneHTMLReport(
                    result,
                    fromMonth,
                    toMonth,
                    isDark ? 'dark' : 'light',
                    effectiveExportScope,
                    htmlOptions
                  )
                }
                className="flex flex-col items-start gap-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/35 p-4 text-left hover:bg-blue-100/70 dark:hover:bg-blue-900/45 dark:hover:border-blue-600 transition-colors cursor-pointer"
              >
                <FileCode2 className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                <div>
                  <div className="text-sm font-semibold text-blue-900 dark:text-blue-200">
                    HTML 리포트
                  </div>
                  <div className="mt-0.5 text-xs text-blue-700/80 dark:text-blue-300/80">
                    아래 옵션 적용 · 단독 실행
                  </div>
                </div>
              </button>
            </div>

            {/* HTML Export Options Panel */}
            {(() => {
              const selectedSectionCount = [
                htmlOptions.includeMonthly,
                htmlOptions.includeServices,
                htmlOptions.includeRounds,
                htmlOptions.includeHeatmap,
                htmlOptions.includeBreakdown,
                htmlOptions.includeRoundTable,
                htmlOptions.includeIssueList,
              ].filter(Boolean).length;
              const effLinks = htmlOptions.includeIssueList && htmlOptions.includeIssueLinks;

              const sectionItems: Array<{
                key: keyof HtmlExportOptions;
                label: string;
                hint: string;
              }> = [
                { key: 'includeMonthly', label: '월별 추이 · 가성 사유', hint: '월별 막대 차트 및 주요 사유' },
                { key: 'includeServices', label: '서비스별 종합 비교', hint: '가로 누적 막대 및 집계표' },
                { key: 'includeRounds', label: 'QA 차수 추이 · 카드', hint: '차수별 차트 및 서비스 카드' },
                { key: 'includeHeatmap', label: '서비스 × 월별 비교표', hint: '교차 히트맵 표' },
                { key: 'includeBreakdown', label: '세부 집계', hint: htmlOptions.includeAssignee ? '담당자·우선순위·유형별' : '우선순위·유형·구성 요소별' },
                { key: 'includeRoundTable', label: 'QA 차수별 집계표', hint: '서비스/월별 그룹 집계표' },
                { key: 'includeIssueList', label: '상세 이슈 목록', hint: '끄면 목록·키·제목 데이터 제거' },
              ];

              return (
                <div className="rounded-lg border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/35 dark:bg-slate-800/40 p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                          HTML 리포트 내보내기 옵션
                        </h3>
                        <span className="text-[11px] font-medium text-blue-700 dark:text-blue-300 tabular-nums">
                          섹션 {selectedSectionCount}/7 · 이슈 목록 {htmlOptions.includeIssueList ? '포함' : '제외'} · 링크 {effLinks ? '포함' : '제거'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        해제한 항목은 화면뿐 아니라 HTML 내부 데이터(키·제목·링크·담당자·근거)에서도 제외됩니다. 상단 &lsquo;HTML 저장&rsquo; 버튼에도 동일하게 적용됩니다.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => applyHtmlPreset('full')}
                        className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        전체 포함
                      </button>
                      <button
                        type="button"
                        onClick={() => applyHtmlPreset('summary')}
                        className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        요약만
                      </button>
                      <button
                        type="button"
                        onClick={() => applyHtmlPreset('external')}
                        className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        외부 공유용
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadStandaloneHTMLReport(
                            result,
                            fromMonth,
                            toMonth,
                            isDark ? 'dark' : 'light',
                            effectiveExportScope,
                            htmlOptions
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md bg-blue-600 hover:bg-blue-700 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        <Download className="h-3 w-3" />
                        옵션 적용해 저장
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3 pt-2 border-t border-blue-200/60 dark:border-slate-700/70">
                    {/* Column 1: Sections */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                        포함할 섹션
                      </div>
                      {sectionItems.map((item) => (
                        <label
                          key={item.key}
                          className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(htmlOptions[item.key])}
                            onChange={(e) =>
                              updateHtmlOption(item.key, e.target.checked as never)
                            }
                            className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-blue-600"
                          />
                          <span className="leading-tight">
                            <span className="font-medium">{item.label}</span>
                            <span className="block text-[10.5px] text-slate-400 dark:text-slate-500">
                              {item.hint}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>

                    {/* Column 2: Details & Security */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                        세부 표시 · 링크 · 개인정보
                      </div>
                      <label
                        className={`flex items-start gap-2 text-xs select-none ${
                          htmlOptions.includeIssueList
                            ? 'text-slate-700 dark:text-slate-200 cursor-pointer'
                            : 'text-slate-400 dark:text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!htmlOptions.includeIssueList}
                          checked={effLinks}
                          onChange={(e) =>
                            updateHtmlOption('includeIssueLinks', e.target.checked)
                          }
                          className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-blue-600 disabled:opacity-50"
                        />
                        <span className="leading-tight">
                          <span className="font-medium">이슈 Key 하이퍼링크</span>
                          <span className="block text-[10.5px] text-slate-400 dark:text-slate-500">
                            끄면 &lt;a&gt; 링크와 Jira URL 완전 제거
                          </span>
                        </span>
                      </label>
                      <label
                        className={`flex items-start gap-2 text-xs select-none ${
                          htmlOptions.includeIssueList
                            ? 'text-slate-700 dark:text-slate-200 cursor-pointer'
                            : 'text-slate-400 dark:text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!htmlOptions.includeIssueList}
                          checked={htmlOptions.includeIssueList && htmlOptions.includeDecisionTrace}
                          onChange={(e) =>
                            updateHtmlOption('includeDecisionTrace', e.target.checked)
                          }
                          className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-blue-600 disabled:opacity-50"
                        />
                        <span className="leading-tight">
                          <span className="font-medium">판정 근거 열</span>
                          <span className="block text-[10.5px] text-slate-400 dark:text-slate-500">
                            끄면 근거 열과 검토 메모 제거
                          </span>
                        </span>
                      </label>
                      <label
                        className={`flex items-start gap-2 text-xs select-none ${
                          htmlOptions.includeIssueList
                            ? 'text-slate-700 dark:text-slate-200 cursor-pointer'
                            : 'text-slate-400 dark:text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!htmlOptions.includeIssueList}
                          checked={
                            htmlOptions.includeIssueList && htmlOptions.includeStatusResolution
                          }
                          onChange={(e) =>
                            updateHtmlOption('includeStatusResolution', e.target.checked)
                          }
                          className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-blue-600 disabled:opacity-50"
                        />
                        <span className="leading-tight">
                          <span className="font-medium">상태 / 해결책 열</span>
                          <span className="block text-[10.5px] text-slate-400 dark:text-slate-500">
                            끄면 원문 상태·해결책 값 제거
                          </span>
                        </span>
                      </label>
                      <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={htmlOptions.includeAssignee}
                          onChange={(e) =>
                            updateHtmlOption('includeAssignee', e.target.checked)
                          }
                          className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-blue-600"
                        />
                        <span className="leading-tight">
                          <span className="font-medium">담당자 · 보고자 정보</span>
                          <span className="block text-[10.5px] text-slate-400 dark:text-slate-500">
                            끄면 이름과 담당자/보고자 탭 제거
                          </span>
                        </span>
                      </label>
                    </div>

                    {/* Column 3: UI Controls & Defaults */}
                    <div className="space-y-2.5">
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                          화면 도구 · 내비게이션
                        </div>
                        {(
                          [
                            ['includeNavBar', '섹션 이동 바'],
                            ['includeServiceFilter', '상단 서비스 필터 바'],
                            ['includeThemeToggle', '다크/라이트 전환 버튼'],
                            ['includePrintButton', '인쇄 / PDF 버튼'],
                          ] as const
                        ).map(([key, label]) => (
                          <label
                            key={key}
                            className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none"
                          >
                            <input
                              type="checkbox"
                              checked={htmlOptions[key]}
                              onChange={(e) => updateHtmlOption(key, e.target.checked)}
                              className="rounded border-slate-300 dark:border-slate-600 accent-blue-600"
                            />
                            <span className="font-medium">{label}</span>
                          </label>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <div>
                          <label
                            htmlFor="html-opt-barmode"
                            className="block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 mb-1"
                          >
                            기본 막대 모드
                          </label>
                          <select
                            id="html-opt-barmode"
                            value={htmlOptions.defaultBarMode}
                            onChange={(e) =>
                              updateHtmlOption(
                                'defaultBarMode',
                                e.target.value as 'simple' | 'detail'
                              )
                            }
                            className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] text-slate-800 dark:text-slate-100"
                          >
                            <option value="simple">3색 (요약)</option>
                            <option value="detail">6색 (세부)</option>
                          </select>
                        </div>
                        <div>
                          <label
                            htmlFor="html-opt-theme"
                            className="block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 mb-1"
                          >
                            저장 테마
                          </label>
                          <select
                            id="html-opt-theme"
                            value={htmlOptions.themeMode}
                            onChange={(e) =>
                              updateHtmlOption(
                                'themeMode',
                                e.target.value as 'auto' | 'dark' | 'light'
                              )
                            }
                            className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] text-slate-800 dark:text-slate-100"
                          >
                            <option value="auto">현재 앱 ({isDark ? '다크' : '라이트'})</option>
                            <option value="light">라이트 고정</option>
                            <option value="dark">다크 고정</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-slate-800/80">
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={async () => {
                    const md = buildMarkdownReport(
                      result,
                      fromMonth,
                      toMonth,
                      effectiveExportScope
                    );
                    try {
                      await navigator.clipboard.writeText(md);
                    } catch {
                      const ta = document.createElement('textarea');
                      ta.value = md;
                      document.body.appendChild(ta);
                      ta.select();
                      document.execCommand('copy');
                      ta.remove();
                    }
                    setCopiedMd(true);
                    setTimeout(() => setCopiedMd(false), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  {copiedMd ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedMd ? '마크다운 복사됨' : '마크다운 복사 (노션 · 슬랙)'}
                </button>
                <button
                  type="button"
                  onClick={() => downloadServiceTotalsXLSX(result, effectiveExportScope)}
                  className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                >
                  서비스별 합계 Excel 저장
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2 text-[11px] text-slate-400 dark:text-slate-500">
                <span>순수 CSV:</span>
                <button
                  type="button"
                  onClick={() => downloadRoundSummaryCSV(result, effectiveExportScope)}
                  className="hover:text-slate-600 dark:hover:text-slate-300 hover:underline cursor-pointer"
                >
                  차수별
                </button>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => downloadSummaryCSV(result, effectiveExportScope)}
                  className="hover:text-slate-600 dark:hover:text-slate-300 hover:underline cursor-pointer"
                >
                  월별
                </button>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => downloadServiceTotalsCSV(result, effectiveExportScope)}
                  className="hover:text-slate-600 dark:hover:text-slate-300 hover:underline cursor-pointer"
                >
                  서비스별
                </button>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => downloadDetailedIssuesCSV(result, effectiveExportScope)}
                  className="hover:text-slate-600 dark:hover:text-slate-300 hover:underline cursor-pointer"
                >
                  상세
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            {(() => {
              const visibleWarnings = result.warnings.filter((w) => w.type !== 'possible_dup_title');
              return (
                <>
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      데이터 점검 ({visibleWarnings.length}건)
                    </h2>
                  </div>
                  {visibleWarnings.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">이상 항목이 없습니다.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto text-xs">
                      {visibleWarnings.slice(0, 50).map((w) => (
                        <div key={w.id} className="flex items-start gap-2.5 px-4 py-2">
                          <AlertTriangle
                      className={`h-3.5 w-3.5 shrink-0 mt-0.5 ${
                        w.severity === 'error'
                          ? 'text-red-500'
                          : w.severity === 'warning'
                            ? 'text-amber-500'
                            : 'text-slate-400'
                      }`}
                    />
                    <span className="flex-1 text-slate-700 dark:text-slate-300">{w.message}</span>
                    {w.key && (
                      <button
                        type="button"
                        onClick={() => jumpToList({ query: w.key })}
                        className="text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                      >
                        열기
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Slide-over raw issue drawer */}
      {activeIssue && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/35"
          onClick={() => setActiveIssueUid(null)}
        >
          <div
            className="flex h-full w-full max-w-lg flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-6 py-4">
              <div className="min-w-0">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {activeIssue.service} ·{' '}
                  <a
                    href={getIssueKeyUrl(activeIssue.key)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {activeIssue.key}
                  </a>{' '}
                  ·{' '}
                  <span className="font-medium text-blue-600 dark:text-blue-400">
                    {activeIssue.roundName}
                  </span>{' '}
                  <span className="font-mono">({activeIssue.roundPeriod})</span>
                </div>
                <h3 className="mt-1 text-base font-bold leading-snug text-slate-900 dark:text-slate-100">
                  {activeIssue.summary || '(제목 없음)'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveIssueUid(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4 text-xs">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-sm font-bold ${CATEGORY_META[activeIssue.category].textClass}`}>
                    {CATEGORY_META[activeIssue.category].label}
                    {activeIssue.isOverridden ? ' (수동)' : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    {activeIssue.isOverridden && (
                      <button
                        type="button"
                        onClick={() => onSetOverride(activeIssue.uid, null)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <RotateCcw className="h-3 w-3" /> 기준 복원
                      </button>
                    )}
                    <select
                      aria-label={`${activeIssue.key} 상세 판정 선택`}
                      value={activeIssue.category}
                      onChange={(e) => {
                        const nextCat = e.target.value as IssueCategory;
                        onSetOverride(
                          activeIssue.uid,
                          nextCat === activeIssue.autoCategory ? null : nextCat
                        );
                      }}
                      className={`rounded-md border px-2.5 py-1 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500 ${SELECT_TONE_CLASS[activeIssue.category]}`}
                    >
                      {VERDICT_SELECT_OPTIONS.map((cat) => (
                        <option
                          key={cat}
                          value={cat}
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          {CATEGORY_META[cat].label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="text-slate-600 dark:text-slate-400">기준: {activeIssue.criteriaLabel}</div>
                <div className="text-slate-600 dark:text-slate-400">근거: {activeIssue.decisionTrace}</div>
                {activeIssue.reviewReason && (
                  <div className="text-orange-600 dark:text-orange-400 font-medium">
                    {activeIssue.reviewReason}
                  </div>
                )}
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800">
                {Object.entries(activeIssue.rawRow).map(([k, v]) => (
                  <div key={k} className="grid grid-cols-12 gap-2 px-3.5 py-2">
                    <div className="col-span-4 text-slate-500 dark:text-slate-400 font-medium break-all">{k}</div>
                    <div className="col-span-8 break-words text-slate-900 dark:text-slate-100">
                      {v || <span className="text-slate-300 dark:text-slate-600">(빈값)</span>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Criteria & Team Discussion Guide Modal */}
      {showCriteriaGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          onClick={() => setShowCriteriaGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="criteria-guide-title"
            className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <div>
                <h2
                  id="criteria-guide-title"
                  className="text-base font-bold text-slate-900 dark:text-slate-100"
                >
                  현재 판정 조건
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  적용 기준:{' '}
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    {criteriaGuide.criteriaLabels.join(' / ') || '미설정'}
                  </span>
                </p>
              </div>
              <button
                type="button"
                aria-label="판정 조건 닫기"
                onClick={() => setShowCriteriaGuide(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs leading-relaxed">
              {/* 1. Valid */}
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-emerald-800 dark:text-emerald-300">
                    1. 진성 이슈로 포함되는 값 · 조합
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                    {result.totals.valid}건 (전체 대비 {result.totals.validRate}% · 확정 건 기준 {result.totals.decidedValidRate}%)
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-300">
                  종료(<span className="font-mono">Closed / Done / Resolved</span>) 상태에서 수정
                  완료(<span className="font-mono">Fixed / Done / 수정완료 / 해결됨</span>)되었거나,{' '}
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                    Deferred(추후 수정)
                  </span>
                  로 분류된 유효 결함입니다.
                </p>
                {criteriaGuide.validCombos.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {criteriaGuide.validCombos.map((c) => (
                      <span
                        key={c.label}
                        className="inline-flex items-center gap-1 rounded border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px] text-slate-700 dark:text-slate-200"
                      >
                        <span className="font-mono">{c.label}</span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                          {c.count}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. False */}
              <div className="rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50/40 dark:bg-rose-950/20 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-rose-800 dark:text-rose-300">
                    2. 가성 이슈로 포함되는 값 · 조합
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                    {result.totals.falseTotal}건 (전체 대비 {result.totals.falseRate}%)
                  </span>
                </div>
                <div className="space-y-2 text-slate-600 dark:text-slate-300">
                  <div>
                    <span className="font-semibold text-amber-700 dark:text-amber-300">
                      · 중복 ({result.totals.duplicate}건)
                    </span>
                    : <span className="font-mono">Duplicate, 중복, 기등록</span>
                    {criteriaGuide.duplicateCombos.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {criteriaGuide.duplicateCombos.map((c) => (
                          <span
                            key={c.label}
                            className="inline-flex items-center gap-1 rounded border border-amber-200 dark:border-amber-800/70 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px]"
                          >
                            <span className="font-mono">{c.label}</span>
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">
                              {c.count}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <span className="font-semibold text-rose-700 dark:text-rose-300">
                      · 이슈아님 ({result.totals.not_bug}건)
                    </span>
                    : <span className="font-mono">Not a Bug, Invalid, Normal, 정상동작, 설계사양, 단순문의, 오탐</span>
                    {criteriaGuide.notBugCombos.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {criteriaGuide.notBugCombos.map((c) => (
                          <span
                            key={c.label}
                            className="inline-flex items-center gap-1 rounded border border-rose-200 dark:border-rose-800/70 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px]"
                          >
                            <span className="font-mono">{c.label}</span>
                            <span className="text-rose-600 dark:text-rose-400 font-semibold">
                              {c.count}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <span className="font-semibold text-violet-700 dark:text-violet-300">
                      · 재현불가 ({result.totals.unreproducible}건)
                    </span>
                    : <span className="font-mono">Cannot Reproduce, Incomplete, Obsolete, Declined, 재현불가, 정보부족, 취소, 폐기</span>
                    {criteriaGuide.unrepCombos.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {criteriaGuide.unrepCombos.map((c) => (
                          <span
                            key={c.label}
                            className="inline-flex items-center gap-1 rounded border border-violet-200 dark:border-violet-800/70 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px]"
                          >
                            <span className="font-mono">{c.label}</span>
                            <span className="text-violet-600 dark:text-violet-400 font-semibold">
                              {c.count}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* 3. Review & Open */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-1.5 text-slate-600 dark:text-slate-300">
                <div className="font-bold text-slate-800 dark:text-slate-200">
                  3. 확인 필요 · 오픈이슈 기준
                </div>
                <div>
                  <span className="font-semibold text-orange-600 dark:text-orange-400">
                    · 확인 필요 ({result.totals.review}건)
                  </span>
                  : <span className="font-mono">Won&apos;t Do / Won&apos;t Fix</span>, 해결책 없이{' '}
                  <span className="font-mono">Closed</span>만 된 건, 미종료 상태인데 해결책이 입력된 건
                </div>
                <div>
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    · 오픈이슈 ({result.totals.pending}건)
                  </span>
                  : <span className="font-mono">Open / In Progress / To Do</span> 등 아직 해결책 없이 진행 중인 건
                </div>
              </div>

              {/* 4. Discussion Points */}
              <div className="rounded-lg border border-orange-200 dark:border-orange-800/60 bg-orange-50/60 dark:bg-orange-950/20 p-3.5 space-y-2">
                <div className="font-bold text-orange-800 dark:text-orange-300">
                  논의 필요
                </div>
                <ul className="space-y-1.5 text-slate-700 dark:text-slate-300 list-disc pl-4">
                  <li>
                    <span className="font-semibold">Won&apos;t Do / Won&apos;t Fix 처리 기준</span>
                    {criteriaGuide.wontDoCount > 0 && (
                      <span className="ml-1 font-mono text-[11px] text-orange-700 dark:text-orange-300">
                        (현재 {criteriaGuide.wontDoCount}건)
                      </span>
                    )}
                    : 정상 동작은 가성 이슈로 자동 분류되지만, Won&apos;t Do는 실제 버그를 우선순위상 안 고친 건(진성)인지 수정 불필요로 닫은 건(가성)인지 팀 기준 정리가 필요합니다.
                  </li>
                  <li>
                    <span className="font-semibold">Deferred(추후 수정)의 진성 포함 여부</span>
                    {criteriaGuide.deferredCount > 0 && (
                      <span className="ml-1 font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                        (현재 {criteriaGuide.deferredCount}건)
                      </span>
                    )}
                    : 현재는 유효 결함으로 보고 진성에 포함했습니다. 당장 수정되지 않은 건을 이번 차수 진성률에 넣을지 확인이 필요합니다.
                  </li>
                  <li>
                    <span className="font-semibold">재현불가의 가성 인정 범위</span>
                    {result.totals.unreproducible > 0 && (
                      <span className="ml-1 font-mono text-[11px] text-violet-700 dark:text-violet-300">
                        (현재 {result.totals.unreproducible}건)
                      </span>
                    )}
                    : 현재는 수정 불가·정보 부족으로 가성에 포함됩니다. 간헐 버그·특정 단말 장애 등 실제 이슈 가능성을 예외로 둘지 확인이 필요합니다.
                  </li>
                  <li>
                    <span className="font-semibold">해결책 누락 종결 및 오픈이슈 분모 기준</span>
                    {criteriaGuide.closedEmptyResCount > 0 && (
                      <span className="ml-1 font-mono text-[11px] text-orange-700 dark:text-orange-300">
                        (해결책 빈값 {criteriaGuide.closedEmptyResCount}건)
                      </span>
                    )}
                    : 해결책 없이 Closed된 건의 처리 원칙을 정하세요. 리포트에는 <strong>진성률(전체 대비)</strong> = 진성 ÷ 전체와 <strong>진성률(확정 건 기준)</strong> = 진성 ÷ (진성+가성, 오픈이슈 {result.totals.pending}건·확인 필요 {result.totals.review}건 제외)를 함께 표시합니다.
                  </li>
                </ul>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 px-5 py-3">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                2단계 기준 또는 이슈 목록 드롭다운에서 판정을 바로 변경할 수 있습니다.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setShowCriteriaGuide(false);
                    onGoToCriteria();
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                >
                  2단계 기준 수정
                </button>
                <button
                  type="button"
                  onClick={() => setShowCriteriaGuide(false)}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
                >
                  닫기
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
