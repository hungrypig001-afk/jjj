import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  AnalysisResult,
  CATEGORY_META,
  ComboGroup,
  ComboGroupIssueItem,
  CriteriaState,
  getIssueKeyUrl,
  IssueCategory,
  ServiceCriteria,
  WaterfallOrder,
  WaterfallStepSummary,
} from '../types/jira';
import { createEmptyServiceCriteria } from '../utils/engine';
import {
  getCurrentNavState,
  pushNavPatch,
  replaceNavPatch,
  subscribeNavPop,
} from '../utils/navHistory';
import { UndoRedoButtons } from './UndoRedoButtons';

interface StepCriteriaViewProps {
  result: AnalysisResult;
  criteriaState: CriteriaState;
  showValidationAttempt?: boolean;
  onChangeCriteriaState: (next: CriteriaState) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  undoCount?: number;
  redoCount?: number;
  onUndo?: () => void;
  onRedo?: () => void;
  onBackToInput: () => void;
  onNext: () => void;
}

const VERDICT_OPTIONS: Array<{ id: IssueCategory; label: string; activeClass: string }> = [
  { id: 'valid', label: '진성', activeClass: 'bg-emerald-600 text-white' },
  { id: 'duplicate', label: '중복', activeClass: 'bg-amber-600 text-white' },
  { id: 'not_bug', label: '이슈아님', activeClass: 'bg-rose-600 text-white' },
  { id: 'unreproducible', label: '재현불가', activeClass: 'bg-violet-600 text-white' },
  { id: 'review', label: '확인필요', activeClass: 'bg-orange-600 text-white' },
  { id: 'pending', label: '오픈이슈', activeClass: 'bg-slate-600 text-white' },
];

const FALSE_STEP_OPTIONS = (
  isFirstStep: boolean
): Array<{ id: IssueCategory; label: string; activeClass: string; title: string }> => [
  { id: 'duplicate', label: '중복', activeClass: 'bg-amber-600 text-white', title: '가성(중복)으로 즉시 확정' },
  { id: 'not_bug', label: '이슈아님', activeClass: 'bg-rose-600 text-white', title: '가성(이슈아님)으로 즉시 확정' },
  { id: 'unreproducible', label: '재현불가', activeClass: 'bg-violet-600 text-white', title: '가성(재현불가)으로 즉시 확정' },
  {
    id: 'pending',
    label: isFirstStep ? '②로 넘김' : '확인필요·미분류',
    activeClass: 'bg-slate-600 text-white',
    title: isFirstStep
      ? '가성으로 빼지 않고 아래 ②번 단계로 넘겨서 다시 판정합니다'
      : '가성으로 빼지 않고 미분류(확인필요 또는 오픈이슈)로 남깁니다',
  },
];

const VALID_STEP_OPTIONS = (
  isFirstStep: boolean
): Array<{ id: IssueCategory; label: string; activeClass: string; title: string }> => [
  { id: 'valid', label: '진성', activeClass: 'bg-emerald-600 text-white', title: '진성 이슈로 즉시 확정' },
  ...(isFirstStep
    ? [
        {
          id: 'pending' as IssueCategory,
          label: '②로 넘김',
          activeClass: 'bg-slate-600 text-white',
          title: '진성이 확실하지 않으므로 아래 ②번(가성 걸러내기) 단계로 넘깁니다',
        },
      ]
    : [
        {
          id: 'review' as IssueCategory,
          label: '확인필요',
          activeClass: 'bg-orange-600 text-white',
          title: '미확정 상태입니다. 다음 단계로 가려면 진성·가성·오픈이슈로 확정해 주세요.',
        },
        {
          id: 'pending' as IssueCategory,
          label: '오픈이슈',
          activeClass: 'bg-slate-600 text-white',
          title: '아직 처리 중인 미종료 건으로 분류합니다',
        },
      ]),
];

export const StepCriteriaView: React.FC<StepCriteriaViewProps> = ({
  result,
  criteriaState,
  showValidationAttempt = false,
  onChangeCriteriaState,
  canUndo = false,
  canRedo = false,
  undoCount = 0,
  redoCount = 0,
  onUndo,
  onRedo,
  onBackToInput,
  onNext,
}) => {
  const [activeTab, setActiveTab] = useState<'__global__' | string>(() => {
    const saved = getCurrentNavState().criteriaTab;
    if (saved && (saved === '__global__' || result.services.includes(saved))) {
      return saved;
    }
    return '__global__';
  });
  const [expandedGroupRows, setExpandedGroupRows] = useState<Record<string, boolean>>({});
  const [groupSearchQuery, setGroupSearchQuery] = useState<Record<string, string>>({});
  const [groupPageMap, setGroupPageMap] = useState<Record<string, number>>({});
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const initialTabRef = useRef(activeTab);
  useEffect(() => {
    replaceNavPatch({ criteriaTab: initialTabRef.current });
    return subscribeNavPop((nav) => {
      if (nav.criteriaTab) {
        setActiveTab(nav.criteriaTab);
      }
    });
  }, []);

  const selectTab = (next: '__global__' | string) => {
    setActiveTab(next);
    pushNavPatch({ criteriaTab: next });
  };

  useEffect(() => {
    if (!showResetConfirm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowResetConfirm(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showResetConfirm]);

  const isGlobal = activeTab === '__global__' || !result.services.includes(activeTab);
  const currentService = isGlobal ? null : activeTab;

  const isUsingOverride = currentService
    ? Boolean(criteriaState.overrides[currentService])
    : false;

  const activeCriteria: ServiceCriteria = isGlobal
    ? criteriaState.global
    : criteriaState.overrides[currentService!] || criteriaState.global;

  const activeView = isGlobal
    ? {
        comboGroups: result.globalComboGroups,
        fieldLabels: result.globalFieldLabels,
        activeFields: result.globalActiveFields,
        waterfall: result.globalWaterfall,
      }
    : result.perServiceViews[currentService!] || {
        comboGroups: [],
        fieldLabels: [],
        activeFields: [],
        waterfall: undefined,
      };

  const activeDiagnosis = currentService
    ? result.serviceDiagnoses.find((d) => d.service === currentService)
    : undefined;

  const hasSelectedFields =
    activeCriteria.mode === 'waterfall'
      ? activeCriteria.falseFields.length > 0 || activeCriteria.validFields.length > 0
      : activeCriteria.comboFields.length > 0;

  const updateCurrentCriteria = (updater: (prev: ServiceCriteria) => ServiceCriteria) => {
    if (isGlobal) {
      const nextGlobal = updater(criteriaState.global);
      onChangeCriteriaState({
        ...criteriaState,
        global: nextGlobal,
        representativeConfigured: true,
      });
    } else if (currentService) {
      const prev = criteriaState.overrides[currentService] || { ...criteriaState.global };
      onChangeCriteriaState({
        ...criteriaState,
        overrides: {
          ...criteriaState.overrides,
          [currentService]: updater(prev),
        },
      });
    }
  };

  const enableOverrideForService = (svc: string) => {
    const diag = result.serviceDiagnoses.find((d) => d.service === svc);
    const seedFields =
      diag && diag.suggestedAltFields.length > 0
        ? [diag.suggestedAltFields[0].field]
        : [...criteriaState.global.comboFields];
    onChangeCriteriaState({
      ...criteriaState,
      overrides: {
        ...criteriaState.overrides,
        [svc]: createEmptyServiceCriteria(seedFields),
      },
    });
  };

  const revertServiceToGlobal = (svc: string) => {
    const nextOverrides = { ...criteriaState.overrides };
    delete nextOverrides[svc];
    onChangeCriteriaState({
      ...criteriaState,
      overrides: nextOverrides,
    });
  };

  const toggleFieldInList = (
    target: 'comboFields' | 'falseFields' | 'validFields',
    fieldVal: string
  ) => {
    updateCurrentCriteria((prev) => {
      const list = prev[target];
      const exists = list.includes(fieldVal);
      const nextList = exists
        ? list.filter((f) => f !== fieldVal)
        : list.length >= 3
          ? list
          : [...list, fieldVal];
      if (target === 'comboFields') {
        return { ...prev, comboFields: nextList, comboVerdicts: {} };
      }
      if (target === 'falseFields') {
        return { ...prev, falseFields: nextList, falseVerdicts: {} };
      }
      return { ...prev, validFields: nextList, validVerdicts: {} };
    });
  };

  const issueOverridesMap = criteriaState.issueOverrides || {};

  const scopedIssueUids = useMemo(() => {
    const set = new Set<string>();
    for (const it of result.issues) {
      if (isGlobal) {
        if (!criteriaState.overrides[it.service]) {
          set.add(it.uid);
        }
      } else if (it.service === currentService) {
        set.add(it.uid);
      }
    }
    return set;
  }, [result.issues, isGlobal, currentService, criteriaState.overrides]);

  const scopedIssueOverrideCount = useMemo(() => {
    let count = 0;
    for (const uid of Object.keys(issueOverridesMap)) {
      if (scopedIssueUids.has(uid)) count++;
    }
    return count;
  }, [issueOverridesMap, scopedIssueUids]);

  const setGroupVerdict = (
    target: 'comboVerdicts' | 'falseVerdicts' | 'validVerdicts',
    sig: string,
    verdict: IssueCategory,
    groupUids: string[]
  ) => {
    const nextIssueOverrides = { ...issueOverridesMap };
    let overridesChanged = false;
    for (const uid of groupUids) {
      if (nextIssueOverrides[uid] !== undefined) {
        delete nextIssueOverrides[uid];
        overridesChanged = true;
      }
    }
    if (isGlobal) {
      onChangeCriteriaState({
        ...criteriaState,
        global: {
          ...criteriaState.global,
          [target]: {
            ...criteriaState.global[target],
            [sig]: verdict,
          },
        },
        ...(overridesChanged ? { issueOverrides: nextIssueOverrides } : {}),
        representativeConfigured: true,
      });
    } else if (currentService) {
      const prev = criteriaState.overrides[currentService] || { ...criteriaState.global };
      onChangeCriteriaState({
        ...criteriaState,
        overrides: {
          ...criteriaState.overrides,
          [currentService]: {
            ...prev,
            [target]: {
              ...prev[target],
              [sig]: verdict,
            },
          },
        },
        ...(overridesChanged ? { issueOverrides: nextIssueOverrides } : {}),
      });
    }
  };

  const setIssueVerdict = (
    item: ComboGroupIssueItem,
    nextVerdict: IssueCategory,
    waterfallPassThrough?: 'false' | 'valid'
  ) => {
    const isAlreadyActive =
      nextVerdict === item.verdict ||
      (waterfallPassThrough === 'false' &&
        nextVerdict === 'pending' &&
        item.verdict !== 'duplicate' &&
        item.verdict !== 'not_bug' &&
        item.verdict !== 'unreproducible') ||
      (waterfallPassThrough === 'valid' &&
        nextVerdict === 'pending' &&
        item.verdict !== 'valid');
    if (isAlreadyActive) return;

    const nextIssueOverrides = { ...issueOverridesMap };
    const matchesGroupPassThrough =
      (waterfallPassThrough === 'false' &&
        nextVerdict === 'pending' &&
        item.groupVerdict !== 'duplicate' &&
        item.groupVerdict !== 'not_bug' &&
        item.groupVerdict !== 'unreproducible') ||
      (waterfallPassThrough === 'valid' &&
        nextVerdict === 'pending' &&
        item.groupVerdict !== 'valid');

    if (nextVerdict === item.groupVerdict || matchesGroupPassThrough) {
      delete nextIssueOverrides[item.uid];
    } else {
      nextIssueOverrides[item.uid] = nextVerdict;
    }

    onChangeCriteriaState({
      ...criteriaState,
      issueOverrides: nextIssueOverrides,
    });
  };

  const clearGroupIssueOverrides = (groupUids: string[]) => {
    const nextIssueOverrides = { ...issueOverridesMap };
    let changed = false;
    for (const uid of groupUids) {
      if (nextIssueOverrides[uid] !== undefined) {
        delete nextIssueOverrides[uid];
        changed = true;
      }
    }
    if (!changed) return;
    onChangeCriteriaState({
      ...criteriaState,
      issueOverrides: nextIssueOverrides,
    });
  };

  const manualVerdictCount =
    (isGlobal || isUsingOverride
      ? Object.keys(activeCriteria.comboVerdicts).length +
        Object.keys(activeCriteria.falseVerdicts).length +
        Object.keys(activeCriteria.validVerdicts).length
      : 0) + scopedIssueOverrideCount;
  const hasManualVerdicts = manualVerdictCount > 0;

  const resetVerdicts = () => {
    const nextIssueOverrides = { ...issueOverridesMap };
    for (const uid of Object.keys(nextIssueOverrides)) {
      if (scopedIssueUids.has(uid)) {
        delete nextIssueOverrides[uid];
      }
    }
    if (isGlobal) {
      onChangeCriteriaState({
        ...criteriaState,
        global: {
          ...criteriaState.global,
          comboVerdicts: {},
          falseVerdicts: {},
          validVerdicts: {},
        },
        issueOverrides: nextIssueOverrides,
        representativeConfigured: true,
      });
    } else if (currentService && isUsingOverride) {
      const prev = criteriaState.overrides[currentService];
      onChangeCriteriaState({
        ...criteriaState,
        overrides: {
          ...criteriaState.overrides,
          [currentService]: {
            ...prev,
            comboVerdicts: {},
            falseVerdicts: {},
            validVerdicts: {},
          },
        },
        issueOverrides: nextIssueOverrides,
      });
    } else {
      onChangeCriteriaState({
        ...criteriaState,
        issueOverrides: nextIssueOverrides,
      });
    }
    setShowResetConfirm(false);
  };

  const scopedTotals = useMemo(() => {
    const list = isGlobal
      ? result.issues
      : result.issues.filter((i) => i.service === currentService);
    const t = { total: list.length, valid: 0, falseTotal: 0, review: 0, pending: 0 };
    for (const it of list) {
      if (it.category === 'valid') t.valid++;
      else if (it.category === 'duplicate' || it.category === 'not_bug' || it.category === 'unreproducible') {
        t.falseTotal++;
      } else if (it.category === 'review') t.review++;
      else t.pending++;
    }
    return t;
  }, [result.issues, isGlobal, currentService]);

  const pct = (n: number) => (scopedTotals.total > 0 ? (n / scopedTotals.total) * 100 : 0);

  const reviewByService = useMemo(() => {
    const map: Record<string, number> = {};
    for (const it of result.issues) {
      if (it.category === 'review') {
        map[it.service] = (map[it.service] ?? 0) + 1;
      }
    }
    return map;
  }, [result.issues]);

  const missingGlobalFields =
    criteriaState.global.mode === 'waterfall'
      ? criteriaState.global.falseFields.length === 0 &&
        criteriaState.global.validFields.length === 0
      : criteriaState.global.comboFields.length === 0;

  const missingOverrideServices = result.services.filter((svc) => {
    const ov = criteriaState.overrides[svc];
    if (!ov) return false;
    return ov.mode === 'waterfall'
      ? ov.falseFields.length === 0 && ov.validFields.length === 0
      : ov.comboFields.length === 0;
  });

  const totalReviewCount = result.totals.review;
  const isBlocked =
    missingGlobalFields || missingOverrideServices.length > 0 || totalReviewCount > 0;

  const servicesWithReview = result.services.filter((s) => (reviewByService[s] ?? 0) > 0);
  const blockerFocusService =
    missingOverrideServices[0] ||
    servicesWithReview.find((s) => Boolean(criteriaState.overrides[s])) ||
    null;

  if (result.allIssuesUnfiltered.length === 0) {
    return (
      <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-3">
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
          아직 입력된 Jira 데이터가 없습니다
        </h2>
        <p className="text-sm text-slate-500">1단계에서 Jira 표를 먼저 붙여넣거나 샘플을 불러와 주세요.</p>
        <button
          type="button"
          onClick={onBackToInput}
          className="mt-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          1단계로 이동
        </button>
      </div>
    );
  }

  const SUBMENU_PAGE_SIZE = 50;

  const toggleGroupRow = (rowKey: string) => {
    setExpandedGroupRows((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  const renderGroupTable = (
    groups: ComboGroup[],
    fieldLabels: string[],
    verdictKey: 'comboVerdicts' | 'falseVerdicts' | 'validVerdicts',
    options: Array<{ id: IssueCategory; label: string; activeClass: string; title?: string }>,
    emptyText: string,
    waterfallPassThrough?: 'false' | 'valid'
  ) => {
    if (fieldLabels.length === 0) {
      return (
        <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500">
          {emptyText}
        </div>
      );
    }
    if (groups.length === 0) {
      return (
        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/40 p-6 text-center text-xs text-slate-500">
          이 단계에 해당하는 남은 이슈가 없습니다.
        </div>
      );
    }
    const isOptActive = (optId: IssueCategory, targetVerdict: IssueCategory) =>
      optId === targetVerdict ||
      (waterfallPassThrough === 'false' &&
        optId === 'pending' &&
        targetVerdict !== 'duplicate' &&
        targetVerdict !== 'not_bug' &&
        targetVerdict !== 'unreproducible') ||
      (waterfallPassThrough === 'valid' &&
        optId === 'pending' &&
        targetVerdict !== 'valid');

    const totalColSpan = fieldLabels.length + 4;

    return (
      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <table className="w-full text-xs whitespace-nowrap">
          <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
            <tr>
              <th className="w-9 px-2.5 py-2.5 text-center font-semibold">
                <span className="sr-only">개별 지라 펼치기</span>
              </th>
              {fieldLabels.map((lbl) => (
                <th key={lbl} className="px-4 py-2.5 text-left font-semibold">
                  {lbl}
                </th>
              ))}
              <th className="px-3 py-2.5 text-right font-semibold">건수</th>
              <th className="px-3 py-2.5 text-left font-semibold">관련 지라</th>
              <th className="px-4 py-2.5 text-right font-semibold">분류 선택 (일괄)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {groups.map((g) => {
              const rowKey = `${verdictKey}::${g.signature}`;
              const isExpanded = Boolean(expandedGroupRows[rowKey]);
              const hasWarning = Boolean(g.needsReview && g.reviewReason);
              const keysToShow = hasWarning
                ? g.warningKeys && g.warningKeys.length > 0
                  ? g.warningKeys
                  : g.sampleKeys
                : g.sampleKeys;
              const previewKeys = keysToShow.slice(0, 5);
              const morePreviewCount = Math.max(0, g.count - previewKeys.length);

              const verdictEntries = (
                Object.entries(g.verdictCounts || {}) as Array<[IssueCategory, number]>
              )
                .filter(([, n]) => n > 0)
                .sort((a, b) => b[1] - a[1]);
              const hasMixedVerdicts = verdictEntries.length > 1 || g.individualOverrideCount > 0;

              const q = (groupSearchQuery[rowKey] || '').trim().toLowerCase();
              const filteredIssues =
                isExpanded && q
                  ? g.issues.filter(
                      (item) =>
                        item.key.toLowerCase().includes(q) ||
                        item.summary.toLowerCase().includes(q) ||
                        item.status.toLowerCase().includes(q) ||
                        item.resolution.toLowerCase().includes(q) ||
                        item.reporter.toLowerCase().includes(q) ||
                        item.service.toLowerCase().includes(q)
                    )
                  : g.issues;
              const totalPages = Math.max(1, Math.ceil(filteredIssues.length / SUBMENU_PAGE_SIZE));
              const currentPage = Math.min(groupPageMap[rowKey] || 1, totalPages);
              const pagedIssues = isExpanded
                ? filteredIssues.slice(
                    (currentPage - 1) * SUBMENU_PAGE_SIZE,
                    currentPage * SUBMENU_PAGE_SIZE
                  )
                : [];

              return (
                <React.Fragment key={g.signature}>
                  <tr
                    className={
                      g.reviewCount > 0
                        ? 'bg-orange-50/45 dark:bg-orange-950/15'
                        : isExpanded
                          ? 'bg-blue-50/35 dark:bg-blue-950/15'
                          : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'
                    }
                  >
                    <td className="px-2 py-2.5 text-center align-middle">
                      <button
                        type="button"
                        onClick={() => toggleGroupRow(rowKey)}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? '개별 지라 접기' : '개별 지라 펼치기'}
                        title={
                          isExpanded
                            ? '개별 지라 목록 접기'
                            : `이 조합의 개별 지라 ${g.count}건 펼쳐서 보기/조정`
                        }
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-md border transition-colors cursor-pointer ${
                          isExpanded
                            ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </td>
                    {g.displayValues.map((val, i) => (
                      <td
                        key={i}
                        className={`px-4 py-3 font-medium ${
                          val === '(빈값)' ? 'text-slate-400 italic' : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {val}
                      </td>
                    ))}
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                      {g.count}건 <span className="font-normal text-slate-400">{g.percent}%</span>
                    </td>
                    <td className="px-3 py-3 max-w-[340px] whitespace-normal">
                      {hasWarning && (
                        <div
                          className="flex items-center gap-1 text-orange-700 dark:text-orange-300 font-medium truncate"
                          title={g.reviewReason}
                        >
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{g.reviewReason}</span>
                        </div>
                      )}
                      <div
                        className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] ${
                          hasWarning ? 'mt-0.5' : ''
                        }`}
                      >
                        {previewKeys.map((k, idx) => (
                          <React.Fragment key={k}>
                            {idx > 0 && <span className="text-slate-400">,</span>}
                            <a
                              href={getIssueKeyUrl(k)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              {k}
                            </a>
                          </React.Fragment>
                        ))}
                        {morePreviewCount > 0 && (
                          <span className="font-sans text-[10px] text-slate-400">
                            외 {morePreviewCount}건
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2 text-right">
                      <div className="inline-flex flex-col items-end gap-1">
                        <div className="inline-flex items-center gap-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
                          {options.map((opt) => {
                            const active =
                              g.individualOverrideCount === 0 && isOptActive(opt.id, g.verdict);
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                title={opt.title}
                                onClick={() =>
                                  setGroupVerdict(
                                    verdictKey,
                                    g.signature,
                                    opt.id,
                                    g.issues.map((item) => item.uid)
                                  )
                                }
                                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                                  active
                                    ? opt.activeClass
                                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                          <span
                            className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700 shrink-0"
                            aria-hidden="true"
                          />
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            title={
                              isExpanded
                                ? '개별 지라 목록 접기'
                                : `개별 지라 ${g.count}건을 펼쳐서 건별로 분류 조정`
                            }
                            onClick={() => toggleGroupRow(rowKey)}
                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                              g.individualOverrideCount > 0
                                ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                                : isExpanded
                                  ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-300 shadow-xs'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                            }`}
                          >
                            <span>
                              {g.individualOverrideCount > 0
                                ? `개별조정 (${g.individualOverrideCount})`
                                : '개별조정'}
                            </span>
                            {isExpanded ? (
                              <ChevronDown className="h-3 w-3 shrink-0" />
                            ) : (
                              <ChevronRight className="h-3 w-3 shrink-0" />
                            )}
                          </button>
                        </div>
                        {hasMixedVerdicts && (
                          <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                            실제 반영:{' '}
                            {verdictEntries
                              .map(
                                ([cat, cnt]) =>
                                  `${CATEGORY_META[cat]?.shortLabel || cat} ${cnt}건`
                              )
                              .join(' · ')}
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>

                  {isExpanded && (
                    <tr className="bg-slate-50/80 dark:bg-slate-950/50">
                      <td colSpan={totalColSpan} className="p-0 whitespace-normal">
                        <div className="my-2 ml-6 sm:ml-10 mr-3 rounded-lg border border-slate-200 dark:border-slate-700 border-l-4 border-l-blue-500 dark:border-l-blue-400 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
                          {/* Submenu header */}
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 px-3.5 py-2">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                              <span className="inline-flex items-center gap-1 font-bold text-slate-800 dark:text-slate-100">
                                <CornerDownRight className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                                개별 지라 조정 ({g.count}건)
                              </span>
                              <span className="text-slate-300 dark:text-slate-600">|</span>
                              <span className="text-slate-500 dark:text-slate-400">
                                대표값:{' '}
                                <strong className="font-semibold text-slate-700 dark:text-slate-200">
                                  {CATEGORY_META[g.verdict]?.shortLabel || g.verdict}
                                </strong>
                              </span>
                              {g.individualOverrideCount > 0 && (
                                <>
                                  <span className="text-slate-300 dark:text-slate-600">·</span>
                                  <span className="font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">
                                    개별 변경 {g.individualOverrideCount}건
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      clearGroupIssueOverrides(g.issues.map((item) => item.uid))
                                    }
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:underline cursor-pointer"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    모두 대표값으로
                                  </button>
                                </>
                              )}
                            </div>

                            {g.issues.length > 8 && (
                              <div className="relative flex items-center">
                                <Search className="pointer-events-none absolute left-2 h-3 w-3 text-slate-400" />
                                <input
                                  type="text"
                                  value={groupSearchQuery[rowKey] || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setGroupSearchQuery((prev) => ({ ...prev, [rowKey]: val }));
                                    setGroupPageMap((prev) => ({ ...prev, [rowKey]: 1 }));
                                  }}
                                  placeholder="키·요약·보고자 검색"
                                  className="w-48 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-6 pr-2 py-1 text-[11px] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                                />
                              </div>
                            )}
                          </div>

                          {/* Submenu items */}
                          {pagedIssues.length === 0 ? (
                            <div className="px-4 py-6 text-center text-[11px] text-slate-500">
                              검색 조건에 맞는 지라가 없습니다.
                            </div>
                          ) : (
                            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                              {pagedIssues.map((item) => (
                                <div
                                  key={item.uid}
                                  className={`flex flex-col gap-2 px-3.5 py-2.5 lg:flex-row lg:items-center lg:justify-between ${
                                    item.needsReviewFlag
                                      ? 'bg-orange-50/40 dark:bg-orange-950/15'
                                      : item.isIndividuallyOverridden
                                        ? 'bg-indigo-50/35 dark:bg-indigo-950/15'
                                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1 space-y-0.5 pl-1">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                      <CornerDownRight className="h-3 w-3 text-slate-300 dark:text-slate-600 shrink-0" />
                                      <a
                                        href={getIssueKeyUrl(item.key)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="font-mono text-[11.5px] font-bold text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                                      >
                                        {item.key}
                                      </a>
                                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                                        [{item.service}]
                                      </span>
                                      <span
                                        className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate max-w-[460px]"
                                        title={item.summary}
                                      >
                                        {item.summary || '(제목 없음)'}
                                      </span>
                                      {item.isIndividuallyOverridden && (
                                        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-indigo-600 dark:text-indigo-400">
                                          <span>
                                            개별 변경 (대표:{' '}
                                            {CATEGORY_META[item.groupVerdict]?.shortLabel ||
                                              item.groupVerdict}
                                            )
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setIssueVerdict(
                                                item,
                                                item.groupVerdict,
                                                waterfallPassThrough
                                              )
                                            }
                                            className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline cursor-pointer"
                                          >
                                            되돌리기
                                          </button>
                                        </span>
                                      )}
                                    </div>
                                    <div className="pl-5 text-[11px] text-slate-500 dark:text-slate-400">
                                      상태: {item.status || '-'} · 해결책: {item.resolution || '-'}
                                      {item.reporter ? ` · 보고자: ${item.reporter}` : ''}
                                      {item.needsReviewFlag && item.reviewReason && (
                                        <span className="ml-2 text-orange-600 dark:text-orange-400 font-medium">
                                          · {item.reviewReason}
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  <div className="pl-5 lg:pl-0 shrink-0 flex items-center justify-end">
                                    <div className="inline-flex items-center gap-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
                                      {options.map((opt) => {
                                        const active = isOptActive(opt.id, item.verdict);
                                        return (
                                          <button
                                            key={opt.id}
                                            type="button"
                                            title={opt.title}
                                            onClick={() =>
                                              setIssueVerdict(item, opt.id, waterfallPassThrough)
                                            }
                                            className={`rounded-md px-2 py-1 text-[10.5px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                                              active
                                                ? opt.activeClass
                                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                                            }`}
                                          >
                                            {opt.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {/* Submenu pagination */}
                          {totalPages > 1 && (
                            <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3.5 py-2 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                              <span>
                                총 {filteredIssues.length}건 중{' '}
                                {(currentPage - 1) * SUBMENU_PAGE_SIZE + 1}–
                                {Math.min(currentPage * SUBMENU_PAGE_SIZE, filteredIssues.length)}건
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={currentPage <= 1}
                                  onClick={() =>
                                    setGroupPageMap((prev) => ({
                                      ...prev,
                                      [rowKey]: Math.max(1, currentPage - 1),
                                    }))
                                  }
                                  className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 font-medium disabled:opacity-40 cursor-pointer disabled:cursor-default"
                                >
                                  이전
                                </button>
                                <span className="font-mono">
                                  {currentPage} / {totalPages}
                                </span>
                                <button
                                  type="button"
                                  disabled={currentPage >= totalPages}
                                  onClick={() =>
                                    setGroupPageMap((prev) => ({
                                      ...prev,
                                      [rowKey]: Math.min(totalPages, currentPage + 1),
                                    }))
                                  }
                                  className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 font-medium disabled:opacity-40 cursor-pointer disabled:cursor-default"
                                >
                                  다음
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  const renderWaterfallBlock = (summary: WaterfallStepSummary, isFirstStep: boolean) => {
    const isFalse = summary.kind === 'false';
    const fieldKey = isFalse ? 'falseFields' : 'validFields';
    const verdictKey = isFalse ? 'falseVerdicts' : 'validVerdicts';
    const opts = isFalse ? FALSE_STEP_OPTIONS(isFirstStep) : VALID_STEP_OPTIONS(isFirstStep);
    const stepNumCircle = isFirstStep ? '①' : '②';

    const titleText = isFalse
      ? isFirstStep
        ? '가성 이슈 먼저 골라내기'
        : '남은 이슈 중 가성 골라내기'
      : isFirstStep
        ? '진성 이슈 먼저 확정하기'
        : '남은 이슈 중 진성 확인하기';

    const descText = isFalse
      ? isFirstStep
        ? '예: 레이블·해결책처럼 가성 표시가 들어 있는 열을 고르세요. 중복·이슈아님·재현불가는 바로 빼고, 나머지는 "②로 넘김"으로 두면 아래 표에서 다시 확인합니다.'
        : '위 ①번에서 진성으로 확정되지 않은 건만 모았습니다. 여기서 중복·이슈아님·재현불가를 골라내고, 나머지는 미분류로 남깁니다.'
      : isFirstStep
        ? '예: 상태·해결책 열처럼 진성 완료 표시가 들어 있는 열을 고르세요. 확실한 진성만 먼저 확정하고, 나머지는 "②로 넘김"으로 두면 아래에서 가성 여부를 확인합니다.'
        : '위 ①번에서 가성으로 빠지지 않은 건만 모았습니다. 여기서 진성·확인필요·오픈이슈를 고르면 모든 분류가 끝납니다.';

    const outcomeLabel = isFalse ? '가성 확정' : isFirstStep ? '진성 확정' : '분류 확정';
    const leftoverLabel = isFirstStep ? '②번으로 넘어감' : '미분류 · 확인필요';

    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {stepNumCircle} {titleText}
            </h3>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400 max-w-2xl">
              {descText}
            </p>
          </div>

          {/* Crisp numeric funnel readout */}
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 text-xs tabular-nums shrink-0">
            <div>
              <span className="text-slate-400 mr-1.5">대상</span>
              <strong className="font-mono text-slate-900 dark:text-slate-100">{summary.inputCount}건</strong>
            </div>
            <span className="text-slate-300 dark:text-slate-600">→</span>
            <div>
              <span className="text-slate-400 mr-1.5">{outcomeLabel}</span>
              <strong
                className={`font-mono ${
                  isFalse
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {summary.decidedCount}건
              </strong>
            </div>
            <span className="text-slate-300 dark:text-slate-600">·</span>
            <div>
              <span className="text-slate-400 mr-1.5">{leftoverLabel}</span>
              <strong className="font-mono text-slate-700 dark:text-slate-200">{summary.remainingCount}건</strong>
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            {isFalse ? '가성 여부를 확인할 열 선택 (최대 3개)' : '진성 여부를 확인할 열 선택 (최대 3개)'}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {result.availableFields.map((f) => {
              const selected = summary.fields.includes(f.value);
              return (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => toggleFieldInList(fieldKey, f.value)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    selected
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-500 dark:hover:bg-slate-700/80'
                  }`}
                >
                  {selected && <Check className="h-3.5 w-3.5" />}
                  <span>{f.label}</span>
                  <span className={`font-mono text-[11px] tabular-nums ${selected ? 'text-blue-100' : 'text-slate-400'}`}>
                    {f.fillPercent}%
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {renderGroupTable(
          summary.groups,
          summary.fieldLabels,
          verdictKey,
          opts,
          isFalse
            ? '위에서 가성 여부를 확인할 열을 1개 이상 선택하세요. (예: 해결책, 레이블)'
            : '위에서 진성 여부를 확인할 열을 1개 이상 선택하세요. (예: 상태, 해결책)',
          isFirstStep ? (isFalse ? 'false' : 'valid') : undefined
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Friendly Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            2단계. 진성 / 가성 이슈 기준 정하기
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            판정에 쓸 대표 열을 직접 고르세요. 종료+해결됨만 진성 이슈로 잡고, 애매한 값은 자동으로 확인 필요로 분리합니다.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {onUndo && onRedo && (
              <UndoRedoButtons
                canUndo={canUndo}
                canRedo={canRedo}
                undoCount={undoCount}
                redoCount={redoCount}
                onUndo={onUndo}
                onRedo={onRedo}
              />
            )}
            {hasManualVerdicts && (
              <button
                type="button"
                onClick={() => setShowResetConfirm(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" /> 자동 제안 초기화
                <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-400">
                  {manualVerdictCount}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onNext}
              aria-disabled={isBlocked}
              className={`inline-flex items-center gap-1.5 rounded-lg px-5 py-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                isBlocked
                  ? 'bg-slate-300 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-400/70 dark:hover:bg-slate-600'
                  : 'bg-blue-600 text-white hover:bg-blue-700'
              }`}
            >
              다음: 차수 나누기
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
          {isBlocked && (
            <span className="text-[11px] font-medium text-orange-600 dark:text-orange-400 tabular-nums">
              {missingGlobalFields
                ? '대표 기준 열을 선택하세요'
                : missingOverrideServices.length > 0
                  ? `${missingOverrideServices[0]} 기준 열 선택 필요`
                  : `확인 필요 ${totalReviewCount}건 남음`}
            </span>
          )}
        </div>
      </div>

      {/* Blocking Notice Banner when criteria incomplete or review issues remain */}
      {isBlocked && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs ${
            showValidationAttempt
              ? 'border-orange-400 dark:border-orange-500 bg-orange-50 dark:bg-orange-950/40 text-orange-900 dark:text-orange-100'
              : 'border-orange-200 dark:border-orange-800/70 bg-orange-50/70 dark:bg-orange-950/25 text-orange-900 dark:text-orange-200'
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-orange-600 dark:text-orange-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              {missingGlobalFields ? (
                <span>
                  <strong>전체 대표 기준 열</strong>을 1개 이상 선택해야 다음 단계로 이동할 수 있습니다.
                </span>
              ) : missingOverrideServices.length > 0 ? (
                <span>
                  별도 기준을 사용 중인 <strong>{missingOverrideServices.join(', ')}</strong>의 기준 열을 1개 이상 선택해야 다음 단계로 이동할 수 있습니다.
                </span>
              ) : (
                <span>
                  <strong>확인 필요 {totalReviewCount}건</strong>이 남아 있어 다음 단계로 이동할 수 없습니다. 모두 진성·가성·오픈이슈 중 하나로 지정해 주세요.
                  {servicesWithReview.length > 0 && (
                    <span className="ml-1 text-orange-700/80 dark:text-orange-300/80">
                      ({servicesWithReview.map((s) => `${s} ${reviewByService[s]}건`).join(', ')})
                    </span>
                  )}
                </span>
              )}
            </div>
          </div>
          {blockerFocusService && activeTab !== blockerFocusService && (
            <button
              type="button"
              onClick={() => selectTab(blockerFocusService)}
              className="rounded-md bg-orange-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-orange-700 whitespace-nowrap shrink-0"
            >
              {blockerFocusService} 탭으로 이동
            </button>
          )}
        </div>
      )}

      {/* Live 100% Sum Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm tabular-nums">
          <div className="font-semibold text-slate-900 dark:text-slate-100">
            {isGlobal ? '전체' : currentService} {scopedTotals.total}건
            <span className="mx-2 text-slate-300 dark:text-slate-600">=</span>
            <span className="text-emerald-600 dark:text-emerald-400">진성 이슈 {scopedTotals.valid}</span>
            <span className="mx-1.5 text-slate-300 dark:text-slate-600">+</span>
            <span className="text-rose-600 dark:text-rose-400">가성 이슈 {scopedTotals.falseTotal}</span>
            <span className="mx-1.5 text-slate-300 dark:text-slate-600">+</span>
            <span className="text-orange-600 dark:text-orange-400">확인 필요 {scopedTotals.review}</span>
            <span className="mx-1.5 text-slate-300 dark:text-slate-600">+</span>
            <span className="text-slate-500">오픈이슈 {scopedTotals.pending}</span>
          </div>
          <span className="text-[11px] text-slate-400">중복 계산 없이 정확히 100%</span>
        </div>
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          {scopedTotals.valid > 0 && <div style={{ width: `${pct(scopedTotals.valid)}%` }} className="bg-emerald-600" />}
          {scopedTotals.falseTotal > 0 && <div style={{ width: `${pct(scopedTotals.falseTotal)}%` }} className="bg-rose-500" />}
          {scopedTotals.review > 0 && <div style={{ width: `${pct(scopedTotals.review)}%` }} className="bg-orange-500" />}
          {scopedTotals.pending > 0 && <div style={{ width: `${pct(scopedTotals.pending)}%` }} className="bg-slate-300 dark:bg-slate-600" />}
        </div>
      </div>

      {/* Service Tabs (Global Representative + Per-Service Exceptions) */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => selectTab('__global__')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
            isGlobal
              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          전체 대표 기준
        </button>
        {result.serviceDiagnoses.map((d) => {
          const active = activeTab === d.service;
          return (
            <button
              key={d.service}
              type="button"
              onClick={() => selectTab(d.service)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-blue-600 text-white font-semibold'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <span>{d.service}</span>
              {d.isUsingOverride && (
                <span className={`text-[10px] ${active ? 'text-blue-100' : 'text-blue-600 dark:text-blue-400'}`}>
                  별도
                </span>
              )}
              {d.needsColumnCheck && (
                <span className={`text-[10px] font-semibold ${active ? 'text-amber-200' : 'text-orange-600 dark:text-orange-400'}`}>
                  열 확인
                </span>
              )}
              {(reviewByService[d.service] ?? 0) > 0 && (
                <span className={`font-mono text-[10px] font-bold tabular-nums ${active ? 'text-amber-200' : 'text-orange-600 dark:text-orange-400'}`}>
                  확인 {reviewByService[d.service]}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Per-service override prompt (only shown inside a specific service tab) */}
      {currentService && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5">
          <div className="space-y-0.5 text-xs">
            <div className="font-bold text-slate-900 dark:text-slate-100">
              {currentService} 서비스 기준 설정
            </div>
            {isUsingOverride ? (
              <p className="text-blue-600 dark:text-blue-400">
                현재 이 서비스만의 별도 열 기준을 사용 중입니다.
              </p>
            ) : activeDiagnosis?.needsColumnCheck ? (
              <p className="text-orange-600 dark:text-orange-400">
                대표 열 중 {activeDiagnosis.emptyColumnsInGlobal.map((e) => `${e.label}(${e.emptyPercent}% 빈값)`).join(', ')}이 비어 있습니다.
                {activeDiagnosis.suggestedAltFields.length > 0 &&
                  ` 대신 "${activeDiagnosis.suggestedAltFields.map((s) => s.label).join(', ')}" 열 사용을 권장합니다.`}
              </p>
            ) : (
              <p className="text-slate-500 dark:text-slate-400">
                현재 전체 대표 기준을 그대로 상속하고 있습니다. 다른 열을 써야 하면 아래 버튼을 누르세요.
              </p>
            )}
          </div>
          <div className="shrink-0">
            {isUsingOverride ? (
              <button
                type="button"
                onClick={() => revertServiceToGlobal(currentService)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                공통 기준으로 되돌리기
              </button>
            ) : (
              <button
                type="button"
                onClick={() => enableOverrideForService(currentService)}
                className="rounded-lg bg-slate-900 dark:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 whitespace-nowrap"
              >
                이 서비스만 다른 열 사용
              </button>
            )}
          </div>
        </div>
      )}

      {/* Criteria Editor (editable for global OR overridden service) */}
      {(isGlobal || isUsingOverride) && (
        <div className="space-y-5">
          {/* Mode Switch: Single Combo vs 2-Step Waterfall */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                판정 방식
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {activeCriteria.mode === 'combo'
                  ? '고른 열(1~3개)의 실제 값 조합을 한 표에서 바로 분류합니다. 대부분은 이 방식으로 충분합니다.'
                  : '가성을 확인하는 열과 진성을 확인하는 열이 서로 다를 때 씁니다. ①번에서 확실한 것만 먼저 걸러내고, 남은 건만 ②번으로 내려보내 마저 판정합니다.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                <button
                  type="button"
                  onClick={() =>
                    updateCurrentCriteria((prev) => ({ ...prev, mode: 'combo' }))
                  }
                  className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                    activeCriteria.mode === 'combo'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  한 표에서 바로 분류
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateCurrentCriteria((prev) => ({
                      ...prev,
                      mode: 'waterfall',
                      falseFields:
                        prev.falseFields.length > 0 ? prev.falseFields : prev.comboFields.slice(0, 1),
                      validFields:
                        prev.validFields.length > 0 ? prev.validFields : prev.comboFields.slice(0, 2),
                    }))
                  }
                  className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                    activeCriteria.mode === 'waterfall'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  ①→② 순서대로 거르기
                </button>
              </div>
              {activeCriteria.mode === 'waterfall' && (
                <select
                  value={activeCriteria.waterfallOrder}
                  onChange={(e) =>
                    updateCurrentCriteria((prev) => ({
                      ...prev,
                      waterfallOrder: e.target.value as WaterfallOrder,
                    }))
                  }
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                  aria-label="거르는 순서"
                >
                  <option value="false_first">순서: ① 가성 제외 → ② 남은 건 진성 확인</option>
                  <option value="valid_first">순서: ① 진성 확정 → ② 남은 건 가성 확인</option>
                </select>
              )}
            </div>
          </div>

          {activeCriteria.mode === 'combo' ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {isGlobal ? '대표 기준 열 직접 선택 (최대 3개)' : `${currentService} 전용 기준 열 선택 (최대 3개)`}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  괄호 안 퍼센트는 실제 데이터가 채워진 비율입니다. 원하는 열을 자유롭게 눌러 조합하세요.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {result.availableFields.map((f) => {
                  const selected = activeCriteria.comboFields.includes(f.value);
                  return (
                    <button
                      key={f.value}
                      type="button"
                      onClick={() => toggleFieldInList('comboFields', f.value)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        selected
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-500 dark:hover:bg-slate-800'
                      }`}
                    >
                      {selected && <Check className="h-3.5 w-3.5" />}
                      <span>{f.label}</span>
                      <span className={`font-mono text-[11px] tabular-nums ${selected ? 'text-blue-100' : 'text-slate-400'}`}>
                        {f.fillPercent}%
                      </span>
                    </button>
                  );
                })}
              </div>

              {hasSelectedFields ? (
                <div className="space-y-2 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      실제 값 조합 {activeView.comboGroups.length}개 · 행을 펼치면 개별 지라별로도 분류를 조정할 수 있습니다.
                    </span>
                    <span><strong>확인필요</strong> 항목을 모두 지정해야 다음 단계로 이동할 수 있습니다. (미해결은 <strong>오픈이슈</strong>)</span>
                  </div>
                  {renderGroupTable(
                    activeView.comboGroups,
                    activeView.fieldLabels,
                    'comboVerdicts',
                    VERDICT_OPTIONS,
                    '위에서 대표 기준 열을 1개 이상 선택해 주세요.'
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-blue-300 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-950/20 p-8 text-center space-y-2">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    위에서 진성 / 가성 이슈를 구분할 열을 직접 선택해 주세요
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    예: <strong>상태</strong> + <strong>해결책</strong>을 누르면 두 열의 실제 값 조합표가 즉시 만들어집니다.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {activeView.waterfall && (() => {
                const { step1, step2 } = activeView.waterfall;
                const s1IsFalse = step1.kind === 'false';
                return (
                  <>
                    {/* Compact visual flow summary strip */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_1fr_auto_1fr] items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 px-4 py-3 text-xs tabular-nums">
                      <div className="space-y-0.5">
                        <div className="text-[11px] font-semibold text-slate-500">전체 대상</div>
                        <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                          {step1.inputCount}건
                        </div>
                      </div>
                      <ArrowRight className="hidden sm:block h-4 w-4 text-slate-400" />
                      <div className="space-y-0.5">
                        <div className="text-[11px] font-semibold text-slate-500">
                          ① {s1IsFalse ? '가성 먼저 제외' : '진성 먼저 확정'}
                        </div>
                        <div className="font-mono text-sm font-bold">
                          <span className={s1IsFalse ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}>
                            {step1.decidedCount}건 확정
                          </span>
                          <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                            · {step1.remainingCount}건 ②로 이동
                          </span>
                        </div>
                      </div>
                      <ArrowRight className="hidden sm:block h-4 w-4 text-slate-400" />
                      <div className="space-y-0.5">
                        <div className="text-[11px] font-semibold text-slate-500">
                          ② {s1IsFalse ? '남은 건 진성 확인' : '남은 건 가성 확인'}
                        </div>
                        <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                          {step2.decidedCount}건 확정
                          <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                            · {step2.remainingCount}건 미분류
                          </span>
                        </div>
                      </div>
                    </div>

                    {renderWaterfallBlock(step1, true)}

                    {/* Explicit handoff connector between ① and ② */}
                    <div className="flex items-center justify-center gap-2 py-0.5 text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                      <ArrowDown className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span>
                        위 ①번에서 <strong>②로 넘김</strong>으로 둔 <strong className="font-mono text-slate-900 dark:text-slate-100">{step1.remainingCount}건</strong>이 아래 ②번 표로 내려옵니다 (이미 확정된 {step1.decidedCount}건은 다시 계산하지 않습니다)
                      </span>
                    </div>

                    {renderWaterfallBlock(step2, false)}
                  </>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* Read-only preview when viewing a non-overridden service tab */}
      {currentService && !isUsingOverride && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
            {currentService} 서비스에 현재 적용 중인 공통 기준 미리보기
          </div>
          {criteriaState.global.mode === 'waterfall' && activeView.waterfall ? (
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/40 p-4 text-xs text-slate-600 dark:text-slate-300 tabular-nums space-y-1">
              <div>
                현재 <strong>전체 대표 기준(①→② 순서대로 거르기)</strong>을 그대로 따르고 있습니다.
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                ① {activeView.waterfall.step1.kind === 'false' ? '가성 먼저 제외' : '진성 먼저 확정'}:{' '}
                <strong className="text-slate-800 dark:text-slate-100">{activeView.waterfall.step1.decidedCount}건 확정</strong>
                {' → '}
                ② {activeView.waterfall.step2.kind === 'false' ? '남은 건 가성 확인' : '남은 건 진성 확인'}:{' '}
                <strong className="text-slate-800 dark:text-slate-100">{activeView.waterfall.step2.decidedCount}건 확정</strong>
                {' · '}미분류 {activeView.waterfall.step2.remainingCount}건
              </div>
            </div>
          ) : (
            renderGroupTable(
              activeView.comboGroups,
              activeView.fieldLabels,
              'comboVerdicts',
              VERDICT_OPTIONS,
              '먼저 "전체 대표 기준" 탭에서 대표 열을 선택해 주세요.'
            )
          )}
        </div>
      )}

      {/* Bottom Next CTA */}
      <div className="flex flex-col items-end gap-1 pt-1">
        <button
          type="button"
          onClick={onNext}
          aria-disabled={isBlocked}
          className={`inline-flex items-center gap-1.5 rounded-lg px-6 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors ${
            isBlocked
              ? 'bg-slate-300 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-400/70 dark:hover:bg-slate-600'
              : 'bg-blue-600 text-white hover:bg-blue-700'
          }`}
        >
          다음: 차수 나누기
          <ArrowRight className="h-4 w-4" />
        </button>
        {isBlocked && (
          <span className="text-xs font-medium text-orange-600 dark:text-orange-400 tabular-nums">
            {missingGlobalFields
              ? '대표 기준 열을 1개 이상 선택해 주세요'
              : missingOverrideServices.length > 0
                ? `${missingOverrideServices.join(', ')} 기준 열을 선택해 주세요`
                : `확인 필요 ${totalReviewCount}건을 모두 분류해 주세요`}
          </span>
        )}
      </div>
      {/* Custom Reset Confirmation Modal */}
      {showResetConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          onClick={() => setShowResetConfirm(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-verdicts-modal-title"
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div>
                  <h2
                    id="reset-verdicts-modal-title"
                    className="text-sm font-bold text-slate-900 dark:text-slate-100"
                  >
                    자동 제안으로 초기화할까요?
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    <strong className="font-semibold text-slate-800 dark:text-slate-200">
                      {isGlobal ? '전체 대표 기준' : `${currentService} 별도 기준`}
                    </strong>
                    에서 직접 변경한 분류{' '}
                    <strong className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {manualVerdictCount}건
                    </strong>
                    이 기본 자동 제안 값으로 되돌아갑니다.
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="초기화 확인 팝업 닫기"
                onClick={() => setShowResetConfirm(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-5 py-3 bg-slate-50/70 dark:bg-slate-800/40 text-[11.5px] text-slate-500 dark:text-slate-400">
              초기화 후에도 취소 버튼(Ctrl+Z)으로 되돌릴 수 있습니다.
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowResetConfirm(false)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={resetVerdicts}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#b84a5e] hover:bg-[#9f3d4f] px-3.5 py-2 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" /> 초기화
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
