import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Merge,
  Minus,
  Plus,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { AnalysisResult, ManualRoundRange, RoundConfig } from '../types/jira';
import {
  formatShortDate,
  getDayOfWeekLabel,
} from '../utils/qaRounds';
import {
  getCurrentNavState,
  pushNavPatch,
  replaceNavPatch,
  subscribeNavPop,
} from '../utils/navHistory';
import { UndoRedoButtons } from './UndoRedoButtons';

interface RoundEditorPanelProps {
  result: AnalysisResult;
  roundConfig: RoundConfig;
  onChangeRoundConfig: (next: RoundConfig) => void;
  onResetRounds: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  undoCount?: number;
  redoCount?: number;
  onUndo?: () => void;
  onRedo?: () => void;
  focusRequest?: { service: string; rangeId?: string; nonce: number } | null;
}

const ROUND_PALETTE = [
  'bg-blue-600',
  'bg-emerald-600',
  'bg-indigo-600',
  'bg-teal-600',
  'bg-sky-600',
  'bg-violet-600',
];

function dayToMs(d: string): number {
  const [y, m, da] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, da);
}

function makeRangeId(): string {
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export const RoundEditorPanel: React.FC<RoundEditorPanelProps> = ({
  result,
  roundConfig,
  onChangeRoundConfig,
  onResetRounds,
  canUndo = false,
  canRedo = false,
  undoCount = 0,
  redoCount = 0,
  onUndo,
  onRedo,
  focusRequest,
}) => {
  const [selectedService, setSelectedService] = useState<string>(() => {
    const saved = getCurrentNavState().roundsService;
    if (saved && result.services.includes(saved)) return saved;
    return result.services[0] || '';
  });
  const [expandedRoundId, setExpandedRoundId] = useState<string | null>(null);
  // Two-click quick-range picker state on extracted date chips
  const [draftStart, setDraftStart] = useState<string | null>(null);
  const [pendingFocusRangeId, setPendingFocusRangeId] = useState<string | null>(null);
  const [lastActionMsg, setLastActionMsg] = useState<string | null>(null);
  const nameInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const prevUndoCountRef = useRef(undoCount);

  useEffect(() => {
    if (undoCount < prevUndoCountRef.current) {
      setLastActionMsg(null);
    }
    prevUndoCountRef.current = undoCount;
  }, [undoCount]);

  const servicesRef = useRef(result.services);
  servicesRef.current = result.services;
  const initialServiceRef = useRef(selectedService);

  useEffect(() => {
    if (initialServiceRef.current) {
      replaceNavPatch({ roundsService: initialServiceRef.current });
    }
    return subscribeNavPop((nav) => {
      if (nav.roundsService && servicesRef.current.includes(nav.roundsService)) {
        setSelectedService(nav.roundsService);
      }
    });
  }, []);

  const selectServiceTab = (svc: string) => {
    setSelectedService(svc);
    pushNavPatch({ roundsService: svc });
  };

  useEffect(() => {
    if (!focusRequest) return;
    if (result.services.includes(focusRequest.service)) {
      selectServiceTab(focusRequest.service);
      setExpandedRoundId(null);
      setDraftStart(null);
      if (focusRequest.rangeId) {
        setPendingFocusRangeId(focusRequest.rangeId);
      }
    }
  }, [focusRequest, result.services]);

  useEffect(() => {
    if (!pendingFocusRangeId) return;
    const el = nameInputRefs.current[pendingFocusRangeId];
    if (el) {
      el.focus();
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setPendingFocusRangeId(null);
    }
  }, [pendingFocusRangeId, selectedService, roundConfig.manualRangesByService]);

  const activeService = result.services.includes(selectedService)
    ? selectedService
    : result.services[0] || '';

  const bundle = activeService ? result.serviceRoundBundles[activeService] : undefined;
  const manualRangesMap = roundConfig.manualRangesByService || {};
  const activeManualRanges = activeService ? manualRangesMap[activeService] : undefined;
  const isManualMode = Array.isArray(activeManualRanges);

  const hasManualChanges = useMemo(() => {
    return (
      Object.keys(roundConfig.manualSplits).length > 0 ||
      Object.keys(roundConfig.manualMerges).length > 0 ||
      Object.keys(roundConfig.customNames).length > 0 ||
      Object.keys(roundConfig.serviceGapDays).length > 0 ||
      Object.keys(manualRangesMap).length > 0
    );
  }, [roundConfig, manualRangesMap]);

  const timelineRange = useMemo(() => {
    if (!bundle || bundle.rounds.length === 0) return null;
    const validRounds = bundle.rounds.filter((r) => !r.isUnassigned);
    const list = validRounds.length > 0 ? validRounds : bundle.rounds;
    const minDate = list.reduce(
      (min, r) => (r.startDate < min ? r.startDate : min),
      list[0].startDate
    );
    const maxDate = list.reduce(
      (max, r) => (r.endDate > max ? r.endDate : max),
      list[0].endDate
    );
    const minMs = dayToMs(minDate);
    const maxMs = dayToMs(maxDate);
    const totalSpan = Math.max(86400 * 1000, maxMs - minMs + 86400 * 1000);
    return { minDate, maxDate, minMs, maxMs, totalSpan };
  }, [bundle]);

  // All extracted dates sorted ascending for the active service
  const extractedDates = useMemo(() => {
    if (!bundle) return [];
    const map = new Map<string, { date: string; count: number; roundId: string; isUnassigned: boolean }>();
    const unassignedSet = new Set(bundle.unassignedDates.map((d) => d.date));
    for (const pt of bundle.allDatePoints) {
      map.set(pt.date, {
        date: pt.date,
        count: pt.count,
        roundId: pt.roundId,
        isUnassigned: unassignedSet.has(pt.date),
      });
    }
    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [bundle]);

  const setGlobalGap = (val: number) => {
    const clamped = Math.max(1, Math.min(10, val));
    onChangeRoundConfig({ ...roundConfig, defaultGapDays: clamped });
  };

  const setServiceGap = (svc: string, val: number | null) => {
    const next = { ...roundConfig.serviceGapDays };
    if (val === null) delete next[svc];
    else next[svc] = Math.max(1, Math.min(10, val));
    onChangeRoundConfig({ ...roundConfig, serviceGapDays: next });
  };

  const enableManualRanges = (svc: string) => {
    const svcBundle = result.serviceRoundBundles[svc];
    const seeded: ManualRoundRange[] = (svcBundle?.rounds || [])
      .filter((r) => !r.isUnassigned)
      .map((r) => ({
        id: makeRangeId(),
        name: r.name,
        startDate: r.startDate,
        endDate: r.endDate,
      }));
    onChangeRoundConfig({
      ...roundConfig,
      manualRangesByService: {
        ...manualRangesMap,
        [svc]: seeded,
      },
    });
    setDraftStart(null);
  };

  const disableManualRanges = (svc: string) => {
    const next = { ...manualRangesMap };
    delete next[svc];
    onChangeRoundConfig({
      ...roundConfig,
      manualRangesByService: next,
    });
    setDraftStart(null);
  };

  const updateManualRanges = (svc: string, nextList: ManualRoundRange[]) => {
    onChangeRoundConfig({
      ...roundConfig,
      manualRangesByService: {
        ...manualRangesMap,
        [svc]: nextList,
      },
    });
  };

  const addManualRange = (svc: string, startDate?: string, endDate?: string, name?: string) => {
    const current = manualRangesMap[svc] || [];
    const newId = makeRangeId();

    // When user clicks "+ 차수 구간 추가" without choosing dates, create a blank row
    // so it NEVER collides with an existing round or triggers a fake overlap warning.
    if (!startDate && !endDate) {
      updateManualRanges(svc, [
        ...current,
        { id: newId, name: name ?? '', startDate: '', endDate: '' },
      ]);
      setPendingFocusRangeId(newId);
      return;
    }

    const s = startDate || endDate || '';
    const e = endDate || s;
    const monthNum = Number(s.slice(5, 7));
    const sameMonthCount = current.filter(
      (r) => r.startDate && r.startDate.slice(0, 7) === s.slice(0, 7)
    ).length;
    const autoName = name || `${monthNum}월 ${sameMonthCount + 1}차`;
    updateManualRanges(svc, [
      ...current,
      { id: newId, name: autoName, startDate: s, endDate: e },
    ]);
  };

  const handleDateChipClick = (date: string) => {
    if (!isManualMode || !activeService) return;
    if (!draftStart) {
      setDraftStart(date);
      return;
    }
    const [s, e] = draftStart <= date ? [draftStart, date] : [date, draftStart];
    addManualRange(activeService, s, e);
    setDraftStart(null);
  };

  const handleSplitAtDate = (svc: string, date: string) => {
    const key = `${svc}::${date}`;
    const nextSplits = { ...roundConfig.manualSplits, [key]: true };
    const nextMerges = { ...roundConfig.manualMerges };
    delete nextMerges[key];
    onChangeRoundConfig({
      ...roundConfig,
      manualSplits: nextSplits,
      manualMerges: nextMerges,
    });
    setLastActionMsg(`${svc} · ${formatShortDate(date)}에서 새 차수로 나눴습니다.`);
  };

  const handleMergeAtDate = (svc: string, date: string) => {
    const key = `${svc}::${date}`;
    const nextSplits = { ...roundConfig.manualSplits };
    delete nextSplits[key];
    const nextMerges = { ...roundConfig.manualMerges, [key]: true };
    onChangeRoundConfig({
      ...roundConfig,
      manualSplits: nextSplits,
      manualMerges: nextMerges,
    });
    setLastActionMsg(`${svc} · ${formatShortDate(date)} 차수를 이전 차수와 합쳤습니다.`);
  };

  const handleRenameRound = (roundId: string, name: string) => {
    const nextNames = { ...roundConfig.customNames };
    if (!name.trim()) delete nextNames[roundId];
    else nextNames[roundId] = name;
    onChangeRoundConfig({ ...roundConfig, customNames: nextNames });
  };

  if (result.services.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-xs text-slate-500">
        차수를 나눌 서비스 데이터가 없습니다.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Global Round Detection Controls */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              전체 기본 자동 감지 기준
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              주말과 한국 공휴일을 제외하고 이슈가 연속으로 없는 기간이 기준 이상이면 새 QA 차수로 자동 구분합니다. 아래에서 서비스별로 <strong>공백 기준 변경</strong> 또는 <strong>직접 설정</strong>을 선택할 수 있습니다.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto shrink-0">
            {onUndo && onRedo && (
              <UndoRedoButtons
                canUndo={canUndo}
                canRedo={canRedo}
                undoCount={undoCount}
                redoCount={redoCount}
                onUndo={() => {
                  onUndo();
                  setLastActionMsg(null);
                }}
                onRedo={() => {
                  onRedo();
                  setLastActionMsg(null);
                }}
              />
            )}
            {hasManualChanges && (
              <button
                type="button"
                onClick={() => {
                  setDraftStart(null);
                  onResetRounds();
                  setLastActionMsg('전체 차수를 자동 감지 기준으로 재계산했습니다.');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" /> 전체 자동 재계산
              </button>
            )}
          </div>
        </div>

        {lastActionMsg && canUndo && onUndo && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3.5 py-2 text-xs text-slate-700 dark:text-slate-200">
            <span>{lastActionMsg}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onUndo();
                  setLastActionMsg(null);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                <Undo2 className="h-3 w-3" /> 되돌리기 (Ctrl+Z)
              </button>
              <button
                type="button"
                onClick={() => setLastActionMsg(null)}
                aria-label="알림 닫기"
                className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-slate-100 dark:border-slate-800 pt-4 text-xs">
          <label className="inline-flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={roundConfig.enabled}
              onChange={(e) =>
                onChangeRoundConfig({ ...roundConfig, enabled: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            자동 감지 사용
          </label>

          <label className="inline-flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={roundConfig.excludeHolidays}
              disabled={!roundConfig.enabled}
              onChange={(e) =>
                onChangeRoundConfig({ ...roundConfig, excludeHolidays: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-40"
            />
            주말 · 한국 공휴일 제외 (설·추석·대체공휴일)
          </label>

          <div className="inline-flex items-center gap-2">
            <span className="text-slate-600 dark:text-slate-400">기본 공백 기준</span>
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
              <button
                type="button"
                disabled={!roundConfig.enabled || roundConfig.defaultGapDays <= 1}
                onClick={() => setGlobalGap(roundConfig.defaultGapDays - 1)}
                className="px-2 py-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-30"
                aria-label="WD 감소"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[64px] text-center font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                WD {roundConfig.defaultGapDays}일
              </span>
              <button
                type="button"
                disabled={!roundConfig.enabled || roundConfig.defaultGapDays >= 10}
                onClick={() => setGlobalGap(roundConfig.defaultGapDays + 1)}
                className="px-2 py-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-30"
                aria-label="WD 증가"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <span className="text-slate-400">이상 → 새 차수</span>
          </div>
        </div>
      </div>

      {/* Service Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {result.services.map((svc) => {
          const svcBundle = result.serviceRoundBundles[svc];
          const active = svc === activeService;
          const warnCount = svcBundle?.manualWarnings?.length || 0;
          return (
            <button
              key={svc}
              type="button"
              onClick={() => {
                selectServiceTab(svc);
                setExpandedRoundId(null);
                setDraftStart(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <span>{svc}</span>
              <span
                className={`font-mono tabular-nums text-[11px] ${
                  active ? 'opacity-80' : 'text-slate-400'
                }`}
              >
                {svcBundle?.rounds.filter((r) => !r.isUnassigned).length || 0}차
              </span>
              {svcBundle?.isManualMode ? (
                <span
                  className={
                    active
                      ? 'text-blue-300 dark:text-blue-600 text-[10px] font-semibold'
                      : 'text-blue-600 dark:text-blue-400 text-[10px] font-semibold'
                  }
                >
                  직접
                </span>
              ) : (
                svcBundle?.isCustomGap && (
                  <span
                    className={
                      active
                        ? 'text-amber-300 dark:text-amber-600 text-[10px]'
                        : 'text-amber-600 dark:text-amber-400 text-[10px]'
                    }
                  >
                    공백별도
                  </span>
                )
              )}
              {warnCount > 0 && (
                <span className="text-[10px] font-bold text-orange-500">!</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Selected Service Timeline & Round Editor */}
      {bundle && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {/* Header + per-service gap override + 직접 설정 button right beside it */}
          <div className="flex flex-col gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-2.5">
              <CalendarDays className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {activeService} ·{' '}
                  {isManualMode
                    ? `날짜 구간 직접 설정 (${bundle.rounds.filter((r) => !r.isUnassigned).length}차)`
                    : `총 ${bundle.rounds.length}개 QA 차수 감지됨`}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {isManualMode
                    ? '추출된 날짜를 참고해 시작일~종료일로 차수를 직접 조합하고 있습니다.'
                    : bundle.isCustomGap
                      ? `이 서비스 전용 공백 기준 WD ${bundle.gapThresholdUsed}일 적용 중`
                      : `공통 기준 WD ${bundle.gapThresholdUsed}일 적용 중`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {isManualMode ? (
                <>
                  <button
                    type="button"
                    onClick={() => addManualRange(activeService)}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" /> 차수 구간 추가
                  </button>
                  <button
                    type="button"
                    onClick={() => disableManualRanges(activeService)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    자동 감지로 되돌리기
                  </button>
                </>
              ) : (
                <>
                  {bundle.isCustomGap ? (
                    <>
                      <div className="inline-flex items-center rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30">
                        <button
                          type="button"
                          onClick={() => setServiceGap(activeService, bundle.gapThresholdUsed - 1)}
                          className="px-2 py-1 text-blue-700 dark:text-blue-300"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="min-w-[58px] text-center font-mono font-semibold tabular-nums text-blue-800 dark:text-blue-200">
                          WD {bundle.gapThresholdUsed}일
                        </span>
                        <button
                          type="button"
                          onClick={() => setServiceGap(activeService, bundle.gapThresholdUsed + 1)}
                          className="px-2 py-1 text-blue-700 dark:text-blue-300"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setServiceGap(activeService, null)}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        기본값
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setServiceGap(activeService, roundConfig.defaultGapDays)}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      이 서비스만 공백 기준 변경
                    </button>
                  )}

                  {/* 직접 설정 button right next to 공백 기준 변경 */}
                  <button
                    type="button"
                    onClick={() => enableManualRanges(activeService)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/35 px-3 py-1.5 font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/40 whitespace-nowrap"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    직접 설정
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Horizontal Proportional Timeline Strip */}
          {timelineRange && bundle.rounds.length > 0 && (
            <div className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-5 py-4 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
                <span>{formatShortDate(timelineRange.minDate)}</span>
                <span className="font-sans text-slate-400">
                  {isManualMode
                    ? '아래 날짜 구간 수정 시 실시간 반영됩니다'
                    : '막대를 눌러 해당 차수 날짜별 상세 열기'}
                </span>
                <span>{formatShortDate(timelineRange.maxDate)}</span>
              </div>
              <div className="relative h-8 w-full rounded-lg bg-slate-200/70 dark:bg-slate-800 overflow-hidden">
                {bundle.rounds
                  .filter((r) => !r.isUnassigned)
                  .map((r, idx) => {
                    const leftPct =
                      ((dayToMs(r.startDate) - timelineRange.minMs) / timelineRange.totalSpan) *
                      100;
                    const rawWidthPct =
                      ((dayToMs(r.endDate) - dayToMs(r.startDate) + 86400 * 1000) /
                        timelineRange.totalSpan) *
                      100;
                    const widthPct = Math.max(2.2, rawWidthPct);
                    const isExp = expandedRoundId === r.roundId;
                    return (
                      <button
                        key={r.roundId}
                        type="button"
                        onClick={() => !isManualMode && setExpandedRoundId(isExp ? null : r.roundId)}
                        title={`${r.name} (${r.periodLabel}) · ${r.total}건 · 진성 ${r.validRate}%`}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        className={`absolute top-1 bottom-1 rounded-md transition-opacity ${
                          ROUND_PALETTE[idx % ROUND_PALETTE.length]
                        } ${isExp ? 'ring-2 ring-slate-900 dark:ring-white opacity-100' : 'opacity-85 hover:opacity-100'}`}
                      />
                    );
                  })}
              </div>
            </div>
          )}

          {/* MODE A: MANUAL DATE-RANGE EDITOR */}
          {isManualMode && activeManualRanges && (
            <div className="space-y-0">
              {/* Validation warnings (Incomplete / Invalid Order / Overlap / Empty / Unassigned) */}
              {bundle.manualWarnings.length > 0 && (
                <div className="border-b border-slate-200 dark:border-slate-800 divide-y divide-slate-200/70 dark:divide-slate-800">
                  {bundle.manualWarnings.map((w, i) => {
                    const isBlocking = w.type === 'incomplete' || w.type === 'invalid_order';
                    return (
                      <div
                        key={`${w.type}-${w.rangeId || i}`}
                        className={`flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-xs ${
                          isBlocking
                            ? 'bg-rose-50/75 dark:bg-rose-950/25 text-rose-900 dark:text-rose-200'
                            : 'bg-orange-50/75 dark:bg-orange-950/25 text-orange-900 dark:text-orange-200'
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <AlertTriangle
                            className={`h-4 w-4 shrink-0 mt-0.5 ${
                              isBlocking
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-orange-600 dark:text-orange-400'
                            }`}
                          />
                          <span>{w.message}</span>
                        </div>
                        {w.type === 'unassigned' && bundle.unassignedDates.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const sorted = [...bundle.unassignedDates].sort((a, b) =>
                                a.date.localeCompare(b.date)
                              );
                              addManualRange(
                                activeService,
                                sorted[0].date,
                                sorted[sorted.length - 1].date
                              );
                            }}
                            className="rounded-md bg-orange-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-orange-700 whitespace-nowrap"
                          >
                            미지정 날짜로 차수 추가
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Extracted Date Chips Quick-Picker */}
              <div className="border-b border-slate-100 dark:border-slate-800 px-5 py-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    추출된 이슈 날짜 ({extractedDates.length}일)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {draftStart ? (
                      <span className="font-semibold text-blue-600 dark:text-blue-400">
                        시작일 {formatShortDate(draftStart)} 선택됨 — 종료일 날짜를 누르면 새 차수가 추가됩니다.{' '}
                        <button
                          type="button"
                          onClick={() => setDraftStart(null)}
                          className="underline text-slate-500 ml-1"
                        >
                          취소
                        </button>
                      </span>
                    ) : (
                      '날짜 2개를 차례로 누르면 새 차수 구간이 바로 추가됩니다.'
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {extractedDates.map((d) => {
                    const isPicked = draftStart === d.date;
                    return (
                      <button
                        key={d.date}
                        type="button"
                        onClick={() => handleDateChipClick(d.date)}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[11px] tabular-nums transition-colors ${
                          isPicked
                            ? 'border-blue-600 bg-blue-600 text-white font-bold'
                            : d.isUnassigned
                              ? 'border-orange-300 dark:border-orange-700 bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-200 hover:border-orange-500'
                              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:border-blue-400'
                        }`}
                        title={d.isUnassigned ? '미지정 날짜' : '배정됨'}
                      >
                        <span>
                          {formatShortDate(d.date)}({getDayOfWeekLabel(d.date)})
                        </span>
                        <span className={isPicked ? 'text-blue-100' : 'opacity-65'}>
                          {d.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Editable Manual Range Rows */}
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {activeManualRanges.length === 0 ? (
                  <div className="px-5 py-10 text-center text-xs text-slate-500 space-y-2">
                    <p>등록된 차수 구간이 없습니다.</p>
                    <p>위 날짜 칩 2개를 누르거나 <strong>차수 구간 추가</strong> 버튼을 눌러 일정을 만들어 주세요.</p>
                  </div>
                ) : (
                  activeManualRanges.map((rng, idx) => {
                    const matchedIdx = bundle.rounds.findIndex(
                      (r) => r.roundId === `${activeService}::manual::${rng.id}`
                    );
                    const matchedMetric = matchedIdx >= 0 ? bundle.rounds[matchedIdx] : undefined;
                    const colorClass =
                      matchedIdx >= 0
                        ? ROUND_PALETTE[matchedIdx % ROUND_PALETTE.length]
                        : 'bg-slate-300 dark:bg-slate-600';

                    const missingName = !rng.name.trim();
                    const missingStart = !rng.startDate;
                    const missingEnd = !rng.endDate;
                    const hasMissing = missingName || missingStart || missingEnd;
                    const invalidOrder =
                      !missingStart && !missingEnd && rng.startDate > rng.endDate;
                    const hasRowError = hasMissing || invalidOrder;

                    const calDays =
                      !missingStart && !missingEnd && !invalidOrder
                        ? Math.round((dayToMs(rng.endDate) - dayToMs(rng.startDate)) / 86400000) + 1
                        : 0;

                    const missingLabels: string[] = [];
                    if (missingName) missingLabels.push('차수명');
                    if (missingStart) missingLabels.push('시작일');
                    if (missingEnd) missingLabels.push('종료일');

                    return (
                      <div
                        key={rng.id}
                        className={`flex flex-col gap-3 px-5 py-3.5 lg:flex-row lg:items-center lg:justify-between ${
                          hasRowError ? 'bg-rose-50/45 dark:bg-rose-950/15' : ''
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span
                            className={`h-2.5 w-2.5 rounded-sm shrink-0 ${colorClass}`}
                          />
                          <input
                            ref={(el) => {
                              nameInputRefs.current[rng.id] = el;
                            }}
                            type="text"
                            value={rng.name}
                            onChange={(e) => {
                              const next = activeManualRanges.map((x) =>
                                x.id === rng.id ? { ...x, name: e.target.value } : x
                              );
                              updateManualRanges(activeService, next);
                            }}
                            placeholder={`차수명 입력 (예: 구간 #${idx + 1})`}
                            aria-invalid={missingName}
                            className={`w-40 rounded-md border px-2.5 py-1.5 text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none ${
                              missingName
                                ? 'border-rose-400 dark:border-rose-600 bg-white dark:bg-slate-900 focus:border-rose-500 placeholder:font-normal placeholder:text-rose-400'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 focus:border-blue-500'
                            }`}
                          />
                          <div className="flex items-center gap-1.5 text-xs">
                            <input
                              type="date"
                              value={rng.startDate}
                              onChange={(e) => {
                                const next = activeManualRanges.map((x) =>
                                  x.id === rng.id ? { ...x, startDate: e.target.value } : x
                                );
                                updateManualRanges(activeService, next);
                              }}
                              aria-label="시작일"
                              aria-invalid={missingStart || invalidOrder}
                              className={`rounded-md border px-2 py-1 font-mono text-xs focus:outline-none ${
                                missingStart || invalidOrder
                                  ? 'border-rose-400 dark:border-rose-600 bg-white dark:bg-slate-900 focus:border-rose-500'
                                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:border-blue-500'
                              }`}
                            />
                            <span className="text-slate-400">~</span>
                            <input
                              type="date"
                              value={rng.endDate}
                              onChange={(e) => {
                                const next = activeManualRanges.map((x) =>
                                  x.id === rng.id ? { ...x, endDate: e.target.value } : x
                                );
                                updateManualRanges(activeService, next);
                              }}
                              aria-label="종료일"
                              aria-invalid={missingEnd || invalidOrder}
                              className={`rounded-md border px-2 py-1 font-mono text-xs focus:outline-none ${
                                missingEnd || invalidOrder
                                  ? 'border-rose-400 dark:border-rose-600 bg-white dark:bg-slate-900 focus:border-rose-500'
                                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:border-blue-500'
                              }`}
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-4 lg:justify-end text-xs font-mono tabular-nums">
                          {hasMissing ? (
                            <span className="font-sans font-semibold text-rose-600 dark:text-rose-400">
                              {missingLabels.join(', ')} 입력 필요
                            </span>
                          ) : invalidOrder ? (
                            <span className="font-sans font-semibold text-rose-600 dark:text-rose-400">
                              시작일이 종료일보다 늦음
                            </span>
                          ) : (
                            <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400">
                              <span>
                                {calDays}일 (WD {matchedMetric?.businessDays || 0}일)
                              </span>
                              <span
                                className={
                                  (matchedMetric?.total || 0) === 0
                                    ? 'text-orange-600 font-semibold'
                                    : 'text-slate-900 dark:text-slate-100 font-semibold'
                                }
                              >
                                {matchedMetric?.total || 0}건
                              </span>
                              {(matchedMetric?.total || 0) > 0 && (
                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                  진성 {matchedMetric?.validRate}%
                                </span>
                              )}
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              updateManualRanges(
                                activeService,
                                activeManualRanges.filter((x) => x.id !== rng.id)
                              );
                              setLastActionMsg(
                                `${activeService} · '${rng.name || '미입력 구간'}' 구간을 삭제했습니다.`
                              );
                            }}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 transition-colors"
                            aria-label="구간 삭제"
                            title="이 차수 구간 삭제"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* MODE B: AUTO-DETECTED ROUND LIST */}
          {!isManualMode && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {bundle.rounds.map((r, idx) => {
                const isExpanded = expandedRoundId === r.roundId;
                const isCustomName = Boolean(roundConfig.customNames[r.roundId]?.trim());
                const pct = (n: number) => (r.total > 0 ? (n / r.total) * 100 : 0);

                return (
                  <div key={r.roundId}>
                    <div className="flex flex-col gap-3 px-5 py-3.5 lg:flex-row lg:items-center lg:justify-between hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors">
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => setExpandedRoundId(isExpanded ? null : r.roundId)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                          aria-label="날짜별 상세 펼치기"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </button>

                        <span
                          className={`h-2.5 w-2.5 rounded-sm shrink-0 ${
                            ROUND_PALETTE[idx % ROUND_PALETTE.length]
                          }`}
                        />

                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="text"
                            value={roundConfig.customNames[r.roundId] ?? r.autoName}
                            onChange={(e) => handleRenameRound(r.roundId, e.target.value)}
                            aria-label={`${r.autoName} 이름`}
                            className="w-40 sm:w-48 rounded-md border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-blue-500 focus:bg-white dark:focus:bg-slate-800 bg-transparent px-2 py-1 text-sm font-bold text-slate-900 dark:text-slate-100 focus:outline-none"
                          />
                          {isCustomName && (
                            <button
                              type="button"
                              onClick={() => handleRenameRound(r.roundId, '')}
                              className="text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 whitespace-nowrap"
                              title="자동 이름으로 되돌리기"
                            >
                              원래대로
                            </button>
                          )}
                        </div>

                        <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums whitespace-nowrap">
                          <span>{r.periodLabel}</span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span>WD {r.businessDays}일</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 pl-9 lg:pl-0">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-2 w-24 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                            {r.valid > 0 && (
                              <div style={{ width: `${pct(r.valid)}%` }} className="bg-emerald-600" />
                            )}
                            {r.falseTotal > 0 && (
                              <div style={{ width: `${pct(r.falseTotal)}%` }} className="bg-rose-500" />
                            )}
                            {r.review > 0 && (
                              <div style={{ width: `${pct(r.review)}%` }} className="bg-orange-500" />
                            )}
                            {r.pending > 0 && (
                              <div
                                style={{ width: `${pct(r.pending)}%` }}
                                className="bg-slate-300 dark:bg-slate-600"
                              />
                            )}
                          </div>
                          <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            <strong>{r.total}건</strong>
                            <span className="ml-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                              {r.validRate}%
                            </span>
                          </span>
                        </div>

                        {idx > 0 && (
                          <button
                            type="button"
                            onClick={() => handleMergeAtDate(activeService, r.startDate)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                          >
                            <Merge className="h-3 w-3" /> 이전 차수와 합치기
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="sm:hidden px-12 pb-2 -mt-2 text-[11px] font-mono text-slate-500 tabular-nums">
                      {r.periodLabel} · WD {r.businessDays}일
                    </div>

                    {isExpanded && (
                      <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/35 px-5 py-3">
                        <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-xs">
                          {r.datePoints.map((pt, ptIdx) => {
                            const key = `${activeService}::${pt.date}`;
                            const isManualSplit = Boolean(roundConfig.manualSplits[key]);
                            const isFirstInService = idx === 0 && ptIdx === 0;

                            return (
                              <div
                                key={pt.date}
                                className="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
                                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                                    {pt.date} ({getDayOfWeekLabel(pt.date)})
                                  </span>
                                  <span className="font-sans text-slate-600 dark:text-slate-400">
                                    이슈{' '}
                                    <strong className="text-slate-900 dark:text-slate-100">
                                      {pt.count}건
                                    </strong>
                                  </span>
                                  {!isFirstInService && (
                                    <span className="font-sans text-[11px] text-slate-500">
                                      이전 대비 공백 WD {pt.gapFromPrevBusinessDays}일
                                      {pt.holidaysSkipped > 0 && (
                                        <span className="ml-1 text-blue-600 dark:text-blue-400 font-medium">
                                          (주말·공휴일 {pt.holidaysSkipped}일 제외됨)
                                        </span>
                                      )}
                                    </span>
                                  )}
                                  {pt.splitReason === 'auto_gap' && (
                                    <span className="font-sans text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                      자동 분리됨
                                    </span>
                                  )}
                                  {isManualSplit && (
                                    <span className="font-sans text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                                      수동 분리됨
                                    </span>
                                  )}
                                  {pt.isAutoSplitSuppressed && (
                                    <span className="font-sans text-[11px] font-medium text-amber-700 dark:text-amber-400">
                                      자동 분리 합쳐짐
                                    </span>
                                  )}
                                </div>

                                <div className="shrink-0">
                                  {!isFirstInService && ptIdx > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => handleSplitAtDate(activeService, pt.date)}
                                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:text-blue-600 dark:hover:border-blue-500 dark:hover:text-blue-400 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                                    >
                                      <Scissors className="h-3 w-3" /> 여기서 새 차수로 나누기
                                    </button>
                                  )}
                                  {!isFirstInService && ptIdx === 0 && (
                                    <button
                                      type="button"
                                      onClick={() => handleMergeAtDate(activeService, pt.date)}
                                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-amber-400 hover:text-amber-600 dark:hover:border-amber-500 dark:hover:text-amber-400 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                                    >
                                      <Merge className="h-3 w-3" /> 앞 차수에 붙이기
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
