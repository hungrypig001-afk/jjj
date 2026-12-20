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
    'border-emerald-300 dark:border-emerald-700/70 bg-emerald-50 dark:bg-[#0e241d] text-emerald-800 dark:text-emerald-300',
  duplicate:
    'border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-[#241c0d] text-amber-800 dark:text-amber-300',
  not_bug:
    'border-rose-300 dark:border-rose-700/70 bg-rose-50 dark:bg-[#281219] text-rose-800 dark:text-rose-300',
  unreproducible:
    'border-violet-300 dark:border-violet-700/70 bg-violet-50 dark:bg-[#1e142d] text-violet-800 dark:text-violet-300',
  review:
    'border-orange-300 dark:border-orange-700/70 bg-orange-50 dark:bg-[#29180b] text-orange-800 dark:text-orange-300',
  pending:
    'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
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
        { name: '진성 이슈', value: scoped.valid, color: isDark ? '#34d399' : '#059669', cat: 'valid' as IssueCategory },
        { name: '중복', value: scoped.duplicate, color: isDark ? '#fbbf24' : '#d97706', cat: 'duplicate' as IssueCategory },
        { name: '이슈아님', value: scoped.not_bug, color: isDark ? '#fb7185' : '#e11d48', cat: 'not_bug' as IssueCategory },
        { name: '재현불가', value: scoped.unreproducible, color: isDark ? '#a78bfa' : '#7c3aed', cat: 'unreproducible' as IssueCategory },
        { name: '확인 필요', value: scoped.review, color: isDark ? '#fb923c' : '#ea580c', cat: 'review' as IssueCategory },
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
    if (rate >= 75) return 'bg-emerald-500';
    if (rate >= 55) return 'bg-blue-500';
    if (rate >= 35) return 'bg-amber-500';
    return 'bg-rose-500';
  };

  const getRateTextClass = (rate: number) => {
    if (rate >= 75) return 'text-emerald-700 dark:text-emerald-400';
    if (rate >= 55) return 'text-blue-700 dark:text-blue-400';
    if (rate >= 35) return 'text-amber-700 dark:text-amber-400';
    return 'text-rose-700 dark:text-rose-400';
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
            const isRate = entry.dataKey === 'validRate';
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
    return (
      <div className="min-w-[175px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-xs shadow-lg backdrop-blur">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-1 mb-1.5 flex items-baseline justify-between gap-3">
          <span className="font-bold text-slate-900 dark:text-slate-100">{String(label ?? '')}</span>
          <span className="font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {validRate}%
          </span>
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
        return { backgroundColor: isDark ? 'rgba(16,185,129,0.28)' : 'rgba(5,150,105,0.16)' };
      if (val >= 55)
        return { backgroundColor: isDark ? 'rgba(59,130,246,0.24)' : 'rgba(37,99,235,0.12)' };
      if (val >= 35)
        return { backgroundColor: isDark ? 'rgba(245,158,11,0.25)' : 'rgba(217,119,6,0.14)' };
      return { backgroundColor: isDark ? 'rgba(225,29,72,0.28)' : 'rgba(225,29,72,0.14)' };
    }
    const r = Math.min(1, val / maxHeat);
    const alpha = isDark ? 0.08 + r * 0.42 : 0.05 + r * 0.3;
    if (heatmapMode === 'falseTotal') return { backgroundColor: `rgba(225,29,72,${alpha})` };
    if (heatmapMode === 'valid') return { backgroundColor: `rgba(5,150,105,${alpha})` };
    return { backgroundColor: `rgba(37,99,235,${alpha})` };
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
    downloadStandaloneHTMLReport(result, fromMonth, toMonth, isDark ? 'dark' : 'light');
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
          {row.valid > 0 && <div style={{ width: `${pct(row.valid)}%` }} className="bg-emerald-500" />}
          {row.falseTotal > 0 && <div style={{ width: `${pct(row.falseTotal)}%` }} className="bg-rose-500" />}
          {row.review > 0 && <div style={{ width: `${pct(row.review)}%` }} className="bg-orange-400" />}
          {row.pending > 0 && <div style={{ width: `${pct(row.pending)}%` }} className="bg-slate-400" />}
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
        <span className="h-2 w-2 rounded-sm bg-emerald-500" />
        진성 이슈 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.valid}</strong>
      </span>
      {barDetailMode === 'simple' ? (
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-rose-500" />
          가성 이슈 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.falseTotal}</strong>
        </span>
      ) : (
        <>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-amber-500" />
            중복 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.duplicate}</strong>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-rose-500" />
            이슈아님 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.not_bug}</strong>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-violet-500" />
            재현불가 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.unreproducible}</strong>
          </span>
        </>
      )}
      {scoped.review > 0 && (
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-orange-400" />
          확인 필요 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.review}</strong>
        </span>
      )}
      {scoped.pending > 0 && (
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-slate-500" />
          오픈이슈 <strong className="font-mono text-slate-800 dark:text-slate-200">{scoped.pending}</strong>
        </span>
      )}
      {showRateLine && (
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-3 bg-blue-500" />
          진성률(%)
        </span>
      )}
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
                onClick={() =>
                  jumpToList({
                    service: selectedService === '__all__' ? '' : selectedService,
                    cat: 'valid',
                  })
                }
                className="text-left group cursor-pointer"
              >
                <div className="text-[11px] text-emerald-700 dark:text-emerald-400">진성 이슈</div>
                <div className="mt-0.5 flex items-baseline gap-1.5">
                  <span className="font-mono text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {scoped.valid.toLocaleString()}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {scoped.validRate}%
                  </span>
                </div>
                {ops.hasPriorityData && (
                  <div className="text-[10px] text-slate-400 tabular-nums">
                    높음 이상 {ops.highValid}건
                    {ops.highOpen > 0 ? ` · 남은 ${ops.highOpen}건` : ''}
                  </div>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  jumpToList({
                    service: selectedService === '__all__' ? '' : selectedService,
                    cat: 'false',
                  })
                }
                className="text-left group cursor-pointer"
              >
                <div className="text-[11px] text-rose-700 dark:text-rose-400">가성 이슈</div>
                <div className="mt-0.5 flex items-baseline gap-1.5">
                  <span className="font-mono text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                    {scoped.falseTotal.toLocaleString()}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {scoped.falseRate}%
                  </span>
                </div>
                {ops.actionPoint && (
                  <div className="text-[10px] text-slate-400 tabular-nums truncate">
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
                <div className="text-[11px] text-orange-600 dark:text-orange-400">확인 필요</div>
                <div className="mt-0.5 flex items-baseline gap-1.5">
                  <span className="font-mono text-2xl font-bold tabular-nums text-orange-600 dark:text-orange-400">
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
                    {renderBarModeToggle()}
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
                          <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: isDark ? '#60a5fa' : '#2563eb', fontSize: 11 }} axisLine={false} tickLine={false} />
                          <Tooltip
                            content={renderComposedTooltip}
                            cursor={{ fill: isDark ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.05)', radius: 4 }}
                            offset={14}
                            isAnimationActive={false}
                            wrapperStyle={{ zIndex: 50, pointerEvents: 'none', outline: 'none' }}
                          />
                          <Bar yAxisId="left" dataKey="valid" name="진성 이슈" stackId="r" fill={isDark ? '#34d399' : '#059669'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                          {barDetailMode === 'simple' ? (
                            <Bar yAxisId="left" dataKey="falseTotal" name="가성 이슈" stackId="r" fill={isDark ? '#fb7185' : '#e11d48'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                          ) : (
                            <>
                              <Bar yAxisId="left" dataKey="duplicate" name="중복" stackId="r" fill={isDark ? '#fbbf24' : '#d97706'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                              <Bar yAxisId="left" dataKey="not_bug" name="이슈아님" stackId="r" fill={isDark ? '#fb7185' : '#e11d48'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                              <Bar yAxisId="left" dataKey="unreproducible" name="재현불가" stackId="r" fill={isDark ? '#a78bfa' : '#7c3aed'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                            </>
                          )}
                          <Bar yAxisId="left" dataKey="review" name="확인 필요" stackId="r" fill={isDark ? '#fb923c' : '#ea580c'} stroke={barStroke} strokeWidth={1} maxBarSize={32} className="cursor-pointer" />
                          <Bar yAxisId="left" dataKey="pending" name="오픈이슈" stackId="r" fill={isDark ? '#64748b' : '#94a3b8'} stroke={barStroke} strokeWidth={1} radius={[3, 3, 0, 0]} maxBarSize={32} className="cursor-pointer" />
                          <Line yAxisId="right" type="monotone" dataKey="validRate" name="진성률" stroke={isDark ? '#60a5fa' : '#2563eb'} strokeWidth={2.25} dot={{ r: 2.5 }} activeDot={{ r: 4.5 }} />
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
                        <Bar dataKey="valid" name="진성 이슈" stackId="s" fill={isDark ? '#34d399' : '#059669'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                        {barDetailMode === 'simple' ? (
                          <Bar dataKey="falseTotal" name="가성 이슈" stackId="s" fill={isDark ? '#fb7185' : '#e11d48'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                        ) : (
                          <>
                            <Bar dataKey="duplicate" name="중복" stackId="s" fill={isDark ? '#fbbf24' : '#d97706'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                            <Bar dataKey="not_bug" name="이슈아님" stackId="s" fill={isDark ? '#fb7185' : '#e11d48'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                            <Bar dataKey="unreproducible" name="재현불가" stackId="s" fill={isDark ? '#a78bfa' : '#7c3aed'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                          </>
                        )}
                        <Bar dataKey="review" name="확인 필요" stackId="s" fill={isDark ? '#fb923c' : '#ea580c'} stroke={barStroke} strokeWidth={1} barSize={18} className="cursor-pointer" />
                        <Bar dataKey="pending" name="오픈이슈" stackId="s" fill={isDark ? '#64748b' : '#94a3b8'} stroke={barStroke} strokeWidth={1} radius={[0, 4, 4, 0]} barSize={18} className="cursor-pointer">
                          <LabelList
                            dataKey="total"
                            position="right"
                            formatter={(v: unknown) => `${String(v ?? '')}건`}
                            style={{ fill: axisColor, fontSize: 10, fontFamily: 'JetBrains Mono, ui-monospace, monospace', fontWeight: 600 }}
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
                    <CalendarDays className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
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
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    차수 수정
                  </button>
                </div>

                <div className="p-4 space-y-3.5 bg-slate-50/40 dark:bg-slate-950/30">
                  {visibleServicesForCards.map((svc, svcIdx) => {
                    const bundle = result.serviceRoundBundles[svc];
                    if (!bundle || bundle.rounds.length === 0) return null;
                    const svcMetric = result.serviceMetrics.find((m) => m.service === svc);
                    const svcPalette = [
                      { border: 'border-l-blue-500', dot: 'bg-blue-500' },
                      { border: 'border-l-emerald-500', dot: 'bg-emerald-500' },
                      { border: 'border-l-violet-500', dot: 'bg-violet-500' },
                      { border: 'border-l-amber-500', dot: 'bg-amber-500' },
                      { border: 'border-l-cyan-500', dot: 'bg-cyan-500' },
                      { border: 'border-l-rose-500', dot: 'bg-rose-500' },
                    ][svcIdx % 6];
                    const svcTotal = svcMetric ? svcMetric.total : bundle.rounds.reduce((a, r) => a + r.total, 0);
                    const svcValid = svcMetric ? svcMetric.valid : bundle.rounds.reduce((a, r) => a + r.valid, 0);
                    const svcRate = svcMetric
                      ? svcMetric.validRate
                      : svcTotal > 0
                        ? Math.round((svcValid / svcTotal) * 1000) / 10
                        : 0;
                    const rateBorderClass = (rate: number) =>
                      rate >= 75
                        ? 'border-t-emerald-500'
                        : rate >= 55
                          ? 'border-t-blue-500'
                          : rate >= 35
                            ? 'border-t-amber-500'
                            : 'border-t-rose-500';
                    return (
                      <div
                        key={svc}
                        className={`rounded-xl border border-slate-200 dark:border-slate-800 border-l-4 ${svcPalette.border} bg-white dark:bg-slate-900 overflow-hidden shadow-xs`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50/90 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${svcPalette.dot}`} />
                            <span className="text-[13px] font-bold text-slate-900 dark:text-slate-100 truncate">
                              {svc}
                            </span>
                            <span className="font-mono text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              {bundle.rounds.length}개 차수
                            </span>
                          </div>
                          <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                            <span>
                              전체 <strong className="text-slate-800 dark:text-slate-200">{svcTotal}</strong>
                            </span>
                            <span>
                              진성 <strong className="text-emerald-600 dark:text-emerald-400">{svcValid}</strong>
                            </span>
                            <span>
                              진성률{' '}
                              <strong className={getRateTextClass(svcRate)}>{svcRate}%</strong>
                            </span>
                          </div>
                        </div>

                        <div className="p-3 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
                          {bundle.rounds.map((r) => {
                            const pct = (n: number) => (r.total > 0 ? (n / r.total) * 100 : 0);
                            return (
                              <button
                                key={r.roundId}
                                type="button"
                                onClick={() => jumpToList({ service: svc, roundId: r.roundId })}
                                className={`group rounded-lg border border-slate-200 dark:border-slate-700/80 border-t-[3px] ${rateBorderClass(r.validRate)} bg-slate-50/60 dark:bg-slate-800/40 px-2.5 py-2 text-left transition-all hover:border-blue-400 dark:hover:border-blue-500 hover:bg-blue-50/50 dark:hover:bg-slate-800 hover:-translate-y-0.5 hover:shadow-sm cursor-pointer`}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                                    {r.name}
                                  </span>
                                  <span
                                    className={`font-mono text-[11px] font-bold tabular-nums shrink-0 ${getRateTextClass(r.validRate)}`}
                                  >
                                    {r.validRate}%
                                  </span>
                                </div>
                                <div className="mt-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                                  {r.periodLabel}
                                </div>
                                <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                                  {r.valid > 0 && <div style={{ width: `${pct(r.valid)}%` }} className="bg-emerald-500" />}
                                  {r.falseTotal > 0 && <div style={{ width: `${pct(r.falseTotal)}%` }} className="bg-rose-500" />}
                                  {r.review > 0 && <div style={{ width: `${pct(r.review)}%` }} className="bg-orange-400" />}
                                  {r.pending > 0 && <div style={{ width: `${pct(r.pending)}%` }} className="bg-slate-400" />}
                                </div>
                                <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                                  <span>진성 {r.valid}/{r.total}</span>
                                  <span>{r.businessDays}일</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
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
                            { id: 'validRate', label: '진성률순' },
                          ] as Array<{ id: DimensionSort; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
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
                            <th className="px-3 py-2.5 text-right font-semibold text-emerald-700 dark:text-emerald-400">진성</th>
                            <th className="px-3 py-2.5 text-right font-semibold text-rose-700 dark:text-rose-400">가성</th>
                            <th className="px-3 py-2.5 text-right font-semibold">미해결</th>
                            <th className="px-3 py-2.5 text-right font-semibold">진성률</th>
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
                                <td className={`px-3 py-2 text-right font-mono font-bold ${numTone(row.valid, 'text-emerald-600 dark:text-emerald-400')}`}>
                                  {row.valid}
                                </td>
                                <td className={`px-3 py-2 text-right font-mono ${numTone(row.falseTotal, 'text-rose-600 dark:text-rose-400')}`}>
                                  {row.falseTotal}
                                </td>
                                <td className={`px-3 py-2 text-right font-mono ${numTone(openCount, 'text-orange-600 dark:text-orange-400')}`}>
                                  {openCount}
                                </td>
                                <td className="px-3 py-2 text-right font-mono font-bold">
                                  <span className={getRateTextClass(row.validRate)}>{row.validRate}%</span>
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
                          <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            {group.total}건 · 진성률{' '}
                            <strong className={getRateTextClass(group.validRate)}>
                              {group.validRate}%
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
                              <span className="w-20 shrink-0 text-right font-mono text-[11px] tabular-nums">
                                <span className="text-slate-500 dark:text-slate-400">
                                  {row.valid}/{row.total}
                                </span>{' '}
                                <span className={`font-bold ${getRateTextClass(row.validRate)}`}>
                                  {row.validRate}%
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
                      <th className="px-3 py-2.5 text-right font-semibold text-emerald-700 dark:text-emerald-400">진성 이슈</th>
                      <th className="px-3 py-2.5 text-right font-semibold text-rose-700/80 dark:text-rose-300/80">중복</th>
                      <th className="px-3 py-2.5 text-right font-semibold text-rose-700/80 dark:text-rose-300/80">이슈아님</th>
                      <th className="px-3 py-2.5 text-right font-semibold text-rose-700/80 dark:text-rose-300/80">재현불가</th>
                      <th className="px-3 py-2.5 text-right font-semibold text-rose-700 dark:text-rose-400">가성 합계</th>
                      <th className="px-3 py-2.5 text-right font-semibold text-orange-600 dark:text-orange-400">확인 필요</th>
                      <th className="px-3 py-2.5 text-right font-semibold">오픈이슈</th>
                      <th className="px-4 py-2.5 text-right font-semibold">진성률</th>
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
                            <td className={`px-3 py-2 text-right font-mono font-bold ${numTone(r.valid, 'text-emerald-600 dark:text-emerald-400')}`}>{r.valid}</td>
                            <td className={`px-3 py-2 text-right font-mono ${numTone(r.duplicate, 'text-amber-600 dark:text-amber-400')}`}>{r.duplicate}</td>
                            <td className={`px-3 py-2 text-right font-mono ${numTone(r.not_bug)}`}>{r.not_bug}</td>
                            <td className={`px-3 py-2 text-right font-mono ${numTone(r.unreproducible)}`}>{r.unreproducible}</td>
                            <td className={`px-3 py-2 text-right font-mono font-semibold ${numTone(r.falseTotal, 'text-rose-600 dark:text-rose-400')}`}>{r.falseTotal}</td>
                            <td className={`px-3 py-2 text-right font-mono ${numTone(r.review, 'font-bold text-orange-600 dark:text-orange-400')}`}>{r.review}</td>
                            <td className={`px-3 py-2 text-right font-mono ${numTone(r.pending, 'text-slate-500 dark:text-slate-400')}`}>{r.pending}</td>
                            <td className="px-4 py-2 text-right">
                              <div className="inline-flex items-center gap-2">
                                <div className="w-12 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                  <div className={`h-full rounded-full ${getRateBarClass(r.validRate)}`} style={{ width: `${r.validRate}%` }} />
                                </div>
                                <span className={`font-mono font-bold w-10 text-right ${getRateTextClass(r.validRate)}`}>{r.validRate}%</span>
                              </div>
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
                                <td className={`px-3 py-2.5 text-right font-mono font-bold ${numTone(g.valid, 'text-emerald-600 dark:text-emerald-400')}`}>{g.valid}</td>
                                <td className={`px-3 py-2.5 text-right font-mono ${numTone(g.duplicate, 'text-amber-600 dark:text-amber-400')}`}>{g.duplicate}</td>
                                <td className={`px-3 py-2.5 text-right font-mono ${numTone(g.not_bug)}`}>{g.not_bug}</td>
                                <td className={`px-3 py-2.5 text-right font-mono ${numTone(g.unreproducible)}`}>{g.unreproducible}</td>
                                <td className={`px-3 py-2.5 text-right font-mono font-semibold ${numTone(g.falseTotal, 'text-rose-600 dark:text-rose-400')}`}>{g.falseTotal}</td>
                                <td className={`px-3 py-2.5 text-right font-mono ${numTone(g.review, 'font-bold text-orange-600 dark:text-orange-400')}`}>{g.review}</td>
                                <td className={`px-3 py-2.5 text-right font-mono ${numTone(g.pending, 'text-slate-500 dark:text-slate-400')}`}>{g.pending}</td>
                                <td className="px-4 py-2.5 text-right">
                                  <div className="inline-flex items-center gap-2">
                                    <div className="w-12 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                                      <div className={`h-full rounded-full ${getRateBarClass(g.validRate)}`} style={{ width: `${g.validRate}%` }} />
                                    </div>
                                    <span className={`font-mono font-bold w-10 text-right ${getRateTextClass(g.validRate)}`}>{g.validRate}%</span>
                                  </div>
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
                                    <td className={`px-3 py-2 text-right font-mono font-semibold ${numTone(r.valid, 'text-emerald-600 dark:text-emerald-400')}`}>{r.valid}</td>
                                    <td className={`px-3 py-2 text-right font-mono ${numTone(r.duplicate, 'text-amber-600 dark:text-amber-400')}`}>{r.duplicate}</td>
                                    <td className={`px-3 py-2 text-right font-mono ${numTone(r.not_bug)}`}>{r.not_bug}</td>
                                    <td className={`px-3 py-2 text-right font-mono ${numTone(r.unreproducible)}`}>{r.unreproducible}</td>
                                    <td className={`px-3 py-2 text-right font-mono font-semibold ${numTone(r.falseTotal, 'text-rose-600 dark:text-rose-400')}`}>{r.falseTotal}</td>
                                    <td className={`px-3 py-2 text-right font-mono ${numTone(r.review, 'font-bold text-orange-600 dark:text-orange-400')}`}>{r.review}</td>
                                    <td className={`px-3 py-2 text-right font-mono ${numTone(r.pending, 'text-slate-500 dark:text-slate-400')}`}>{r.pending}</td>
                                    <td className="px-4 py-2 text-right">
                                      <div className="inline-flex items-center gap-2">
                                        <div className="w-12 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                          <div className={`h-full rounded-full ${getRateBarClass(r.validRate)}`} style={{ width: `${r.validRate}%` }} />
                                        </div>
                                        <span className={`font-mono font-semibold w-10 text-right ${getRateTextClass(r.validRate)}`}>{r.validRate}%</span>
                                      </div>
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
                    {renderBarModeToggle()}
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
                        <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: isDark ? '#60a5fa' : '#2563eb', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <Tooltip
                          content={renderComposedTooltip}
                          cursor={{ fill: isDark ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.05)', radius: 4 }}
                          offset={14}
                          isAnimationActive={false}
                          wrapperStyle={{ zIndex: 50, pointerEvents: 'none', outline: 'none' }}
                        />
                        <Bar yAxisId="left" dataKey="valid" name="진성 이슈" stackId="a" fill={isDark ? '#34d399' : '#059669'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                        {barDetailMode === 'simple' ? (
                          <Bar yAxisId="left" dataKey="falseTotal" name="가성 이슈" stackId="a" fill={isDark ? '#fb7185' : '#e11d48'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                        ) : (
                          <>
                            <Bar yAxisId="left" dataKey="duplicate" name="중복" stackId="a" fill={isDark ? '#fbbf24' : '#d97706'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                            <Bar yAxisId="left" dataKey="not_bug" name="이슈아님" stackId="a" fill={isDark ? '#fb7185' : '#e11d48'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                            <Bar yAxisId="left" dataKey="unreproducible" name="재현불가" stackId="a" fill={isDark ? '#a78bfa' : '#7c3aed'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                          </>
                        )}
                        <Bar yAxisId="left" dataKey="review" name="확인 필요" stackId="a" fill={isDark ? '#fb923c' : '#ea580c'} stroke={barStroke} strokeWidth={1} maxBarSize={42} className="cursor-pointer" />
                        <Bar yAxisId="left" dataKey="pending" name="오픈이슈" stackId="a" fill={isDark ? '#64748b' : '#94a3b8'} stroke={barStroke} strokeWidth={1} radius={[3, 3, 0, 0]} maxBarSize={42} className="cursor-pointer" />
                        <Line yAxisId="right" type="monotone" dataKey="validRate" name="진성률" stroke={isDark ? '#60a5fa' : '#2563eb'} strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 5 }} />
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
                        { id: 'validRate', label: '진성률' },
                        { id: 'valid', label: '진성' },
                        { id: 'falseTotal', label: '가성' },
                        { id: 'total', label: '전체' },
                      ] as Array<{ id: HeatmapMode; label: string }>
                    ).map((o) => (
                      <button
                        key={o.id}
                        type="button"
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
                    effectiveExportScope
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
                    단독 실행 · 차트 · 필터 · 인쇄
                  </div>
                </div>
              </button>
            </div>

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
                    {result.totals.valid}건 ({result.totals.validRate}%)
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
                    {result.totals.falseTotal}건 ({result.totals.falseRate}%)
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
                    : 해결책 없이 Closed된 건의 처리 원칙과, 진성률 계산 시 오픈이슈({result.totals.pending}건)를 전체 분모에 넣을지 확정 건(진성+가성)만 분모로 쓸지 확인이 필요합니다.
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
