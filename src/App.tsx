import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Moon, Sun } from 'lucide-react';
import {
  AppStep,
  CriteriaState,
  DatasetConfig,
  DateBasis,
  IssueCategory,
  RoundConfig,
  ServiceGroupMode,
} from './types/jira';
import { parseDatasetConfig } from './utils/parser';
import {
  createDefaultCriteriaState,
  pruneStaleStep4Overrides,
  runAnalysis,
} from './utils/engine';
import { createDefaultRoundConfig, validateManualRanges } from './utils/qaRounds';
import {
  createEmptyDatasets,
  createSixServiceSampleDatasets,
} from './utils/sampleData';
import {
  getCurrentNavState,
  pushNavPatch,
  replaceNavPatch,
  subscribeNavPop,
} from './utils/navHistory';
import { useUndoRedo } from './hooks/useUndoRedo';
import { StepInputView } from './components/StepInputView';
import { StepCriteriaView } from './components/StepCriteriaView';
import { StepRoundsView } from './components/StepRoundsView';
import { StepResultsView } from './components/StepResultsView';

const STORAGE_KEY = 'wetajira_workspace_v4';

interface SavedState {
  datasets?: DatasetConfig[];
  serviceGroupMode?: ServiceGroupMode;
  prefixNames?: Record<string, string>;
  criteriaState?: CriteriaState;
  roundConfig?: RoundConfig;
  fromMonth?: string;
  toMonth?: string;
  dateBasis?: DateBasis;
  overrides?: Record<string, IssueCategory>;
  dark?: boolean;
}

function loadSavedState(): SavedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as SavedState;
  } catch {
    return {};
  }
}

export default function App() {
  const saved = useMemo(() => loadSavedState(), []);

  const initialDatasets = useMemo(() => {
    if (saved.datasets && saved.datasets.length > 0) return saved.datasets;
    return createEmptyDatasets();
  }, [saved.datasets]);

  const [step, setStep] = useState<AppStep>(() => {
    const canLeaveInput = initialDatasets.some((d) => d.rawText.trim().length > 0);
    const savedNavStep = getCurrentNavState().step;
    if (
      canLeaveInput &&
      (savedNavStep === 'input' ||
        savedNavStep === 'criteria' ||
        savedNavStep === 'rounds' ||
        savedNavStep === 'results')
    ) {
      return savedNavStep;
    }
    return canLeaveInput ? 'criteria' : 'input';
  });
  const [isDark, setIsDark] = useState<boolean>(() => saved.dark ?? true);

  const [datasets, setDatasets] = useState<DatasetConfig[]>(initialDatasets);
  const [serviceGroupMode, setServiceGroupMode] = useState<ServiceGroupMode>(
    () => saved.serviceGroupMode || 'key_prefix'
  );
  const [prefixNames, setPrefixNames] = useState<Record<string, string>>(
    () => saved.prefixNames || {}
  );
  const criteriaHistory = useUndoRedo<CriteriaState>(
    () => saved.criteriaState || createDefaultCriteriaState()
  );
  const roundHistory = useUndoRedo<RoundConfig>(
    () => saved.roundConfig || createDefaultRoundConfig()
  );
  const overrideHistory = useUndoRedo<Record<string, IssueCategory>>(
    () => saved.overrides || {}
  );
  const criteriaState = criteriaHistory.value;
  const setCriteriaState = criteriaHistory.set;
  const roundConfig = roundHistory.value;
  const setRoundConfig = roundHistory.set;
  const overrides = overrideHistory.value;
  const setOverrides = overrideHistory.set;
  const [fromMonth, setFromMonth] = useState<string>(() => saved.fromMonth || '2026-01');
  const [toMonth, setToMonth] = useState<string>(() => saved.toMonth || '2026-06');
  const [dateBasis, setDateBasis] = useState<DateBasis>(() => saved.dateBasis || 'created');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  const latestStoragePayloadRef = useRef<SavedState | null>(null);
  const storageDirtyRef = useRef(false);

  latestStoragePayloadRef.current = {
    datasets,
    serviceGroupMode,
    prefixNames,
    criteriaState,
    roundConfig,
    fromMonth,
    toMonth,
    dateBasis,
    overrides,
    dark: isDark,
  };
  storageDirtyRef.current = true;

  useEffect(() => {
    const flush = () => {
      if (!storageDirtyRef.current || !latestStoragePayloadRef.current) return;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(latestStoragePayloadRef.current));
        storageDirtyRef.current = false;
      } catch {
        // Ignore storage quota overflow
      }
    };
    const timer = window.setTimeout(flush, 400);
    return () => window.clearTimeout(timer);
  }, [
    datasets,
    serviceGroupMode,
    prefixNames,
    criteriaState,
    roundConfig,
    fromMonth,
    toMonth,
    dateBasis,
    overrides,
    isDark,
  ]);

  useEffect(() => {
    const flushNow = () => {
      if (!storageDirtyRef.current || !latestStoragePayloadRef.current) return;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(latestStoragePayloadRef.current));
        storageDirtyRef.current = false;
      } catch {
        // Ignore storage quota overflow
      }
    };
    window.addEventListener('pagehide', flushNow);
    window.addEventListener('beforeunload', flushNow);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      window.removeEventListener('beforeunload', flushNow);
      flushNow();
    };
  }, []);

  const parsedDatasets = useMemo(
    () => datasets.map((cfg) => parseDatasetConfig(cfg)),
    [datasets]
  );

  const hasData = parsedDatasets.some((p) => p.dataRowCount > 0);

  const analysis = useMemo(
    () =>
      runAnalysis({
        datasets: parsedDatasets,
        serviceGroupMode,
        prefixNames,
        criteriaState,
        fromMonth,
        toMonth,
        dateBasis,
        overrides,
        roundConfig,
      }),
    [
      parsedDatasets,
      serviceGroupMode,
      prefixNames,
      criteriaState,
      fromMonth,
      toMonth,
      dateBasis,
      overrides,
      roundConfig,
    ]
  );

  const handleLoadSample = () => {
    const sample = createSixServiceSampleDatasets();
    setDatasets(sample.datasets);
    setPrefixNames(sample.prefixNames);
    setServiceGroupMode('key_prefix');
    // Do NOT silently lock universal criteria; leave comboFields blank so user picks freely!
    criteriaHistory.reset(createDefaultCriteriaState());
    roundHistory.reset(createDefaultRoundConfig());
    setFromMonth('2026-01');
    setToMonth('2026-06');
    overrideHistory.reset({});
  };

  const handleClearAll = () => {
    setDatasets(createEmptyDatasets());
    setPrefixNames({});
    criteriaHistory.reset(createDefaultCriteriaState());
    roundHistory.reset(createDefaultRoundConfig());
    overrideHistory.reset({});
    setStep('input');
    pushNavPatch({ step: 'input' });
  };

  const handleSetOverride = (uid: string, category: IssueCategory | null) => {
    setOverrides((prev) => {
      const next = { ...prev };
      if (category === null) delete next[uid];
      else next[uid] = category;
      return next;
    });
  };

  const [criteriaValidationAttempt, setCriteriaValidationAttempt] = useState(false);
  const [roundsValidationAttempt, setRoundsValidationAttempt] = useState(false);
  const [roundsFocusRequest, setRoundsFocusRequest] = useState<{
    service: string;
    rangeId?: string;
    nonce: number;
  } | null>(null);

  const isCriteriaIncomplete = (() => {
    const g = criteriaState.global;
    const missingGlobal =
      g.mode === 'waterfall'
        ? g.falseFields.length === 0 && g.validFields.length === 0
        : g.comboFields.length === 0;
    const missingOverride = analysis.services.some((svc) => {
      const ov = criteriaState.overrides[svc];
      if (!ov) return false;
      return ov.mode === 'waterfall'
        ? ov.falseFields.length === 0 && ov.validFields.length === 0
        : ov.comboFields.length === 0;
    });
    return missingGlobal || missingOverride || analysis.totals.review > 0;
  })();

  const hasDataRef = useRef(hasData);
  hasDataRef.current = hasData;
  const initialStepRef = useRef(step);

  useEffect(() => {
    const isEditable = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      return el.isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (isEditable(e.target)) return;
      if (document.querySelector('[role="dialog"]')) return;
      const key = e.key.toLowerCase();
      const isUndo = key === 'z' && !e.shiftKey;
      const isRedo = key === 'y' || (key === 'z' && e.shiftKey);
      if (!isUndo && !isRedo) return;

      if (step === 'criteria') {
        const can = isUndo ? criteriaHistory.canUndo : criteriaHistory.canRedo;
        if (!can) return;
        e.preventDefault();
        if (isUndo) criteriaHistory.undo();
        else criteriaHistory.redo();
      } else if (step === 'rounds') {
        const can = isUndo ? roundHistory.canUndo : roundHistory.canRedo;
        if (!can) return;
        e.preventDefault();
        if (isUndo) roundHistory.undo();
        else roundHistory.redo();
      } else if (step === 'results') {
        const can = isUndo ? overrideHistory.canUndo : overrideHistory.canRedo;
        if (!can) return;
        e.preventDefault();
        if (isUndo) overrideHistory.undo();
        else overrideHistory.redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [step, criteriaHistory, roundHistory, overrideHistory]);

  useEffect(() => {
    replaceNavPatch({ step: initialStepRef.current });
    return subscribeNavPop((nav) => {
      const target = nav.step;
      if (!target) return;
      if (target !== 'input' && !hasDataRef.current) {
        setStep('input');
        return;
      }
      if (
        target === 'input' ||
        target === 'criteria' ||
        target === 'rounds' ||
        target === 'results'
      ) {
        setStep(target);
      }
    });
  }, []);

  const commitStep = (target: AppStep) => {
    setStep(target);
    pushNavPatch({ step: target });
  };

  const navigateToStep = (target: AppStep) => {
    if (target === 'rounds' || target === 'results') {
      if (isCriteriaIncomplete) {
        setCriteriaValidationAttempt(true);
        commitStep('criteria');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      setCriteriaValidationAttempt(false);
    }
    if (target === 'results') {
      const invalid = validateManualRanges(roundConfig, analysis.services);
      if (invalid.length > 0) {
        setRoundsValidationAttempt(true);
        setRoundsFocusRequest({
          service: invalid[0].service,
          rangeId: invalid[0].rangeId,
          nonce: Date.now(),
        });
        commitStep('rounds');
        return;
      }
      setRoundsValidationAttempt(false);
    }
    commitStep(target);
  };

  const steps: Array<{ id: AppStep; num: string; label: string; done: boolean }> = [
    { id: 'input', num: '1', label: '데이터 넣기', done: hasData },
    {
      id: 'criteria',
      num: '2',
      label: '기준 정하기',
      done: hasData && !isCriteriaIncomplete,
    },
    {
      id: 'rounds',
      num: '3',
      label: '차수 나누기',
      done: hasData && !isCriteriaIncomplete && step === 'results',
    },
    { id: 'results', num: '4', label: '결과 보기', done: false },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#e6ebf1] dark:bg-[#0b0e14] text-slate-900 dark:text-slate-100">
      {/* Clean Single-Row Top Bar with Guided 3-Step Stepper */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-[#f6f8fb]/95 dark:bg-[#121721]/95 backdrop-blur shadow-[0_1px_3px_rgba(24,32,44,0.05)] dark:shadow-none">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-4 px-4 sm:px-6">
          {/* Brand */}
          <button
            type="button"
            onClick={() => navigateToStep('input')}
            className="font-display text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            WETA <span className="font-semibold text-[#335c85] dark:text-[#6d9bc4]">JIRA</span>
          </button>

          {/* 3-Step Horizontal Stepper */}
          <nav className="flex items-center gap-1 sm:gap-2 overflow-x-auto">
            {steps.map((s, idx) => {
              const active = step === s.id;
              const disabled = s.id !== 'input' && !hasData;
              return (
                <div key={s.id} className="flex items-center gap-1 sm:gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => navigateToStep(s.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 sm:px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                        active
                          ? 'bg-white/20 text-white'
                          : s.done
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {s.done && !active ? <Check className="h-3 w-3" /> : s.num}
                    </span>
                    {s.label}
                  </button>
                  {idx < steps.length - 1 && (
                    <span className="text-slate-300 dark:text-slate-700 select-none" aria-hidden="true">
                      ›
                    </span>
                  )}
                </div>
              );
            })}
          </nav>

          {/* Compact right controls */}
          <div className="flex items-center gap-2 shrink-0">
            {hasData && (
              <div className="hidden lg:flex items-center gap-1.5 text-xs">
                <input
                  type="month"
                  value={fromMonth}
                  onChange={(e) => setFromMonth(e.target.value)}
                  aria-label="시작월"
                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 font-mono text-xs focus:border-blue-500 focus:outline-none"
                />
                <span className="text-slate-400">~</span>
                <input
                  type="month"
                  value={toMonth}
                  onChange={(e) => setToMonth(e.target.value)}
                  aria-label="종료월"
                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 font-mono text-xs focus:border-blue-500 focus:outline-none"
                />
                <select
                  value={dateBasis}
                  onChange={(e) => setDateBasis(e.target.value as DateBasis)}
                  aria-label="날짜 기준"
                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                >
                  <option value="created">생성일</option>
                  <option value="updated">수정일</option>
                  <option value="resolved">해결일</option>
                </select>
              </div>
            )}
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              aria-label="테마 전환"
              title={isDark ? '라이트 모드' : '다크 모드'}
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile date strip (only when data is loaded) */}
      {hasData && (
        <div className="flex lg:hidden items-center justify-center gap-1.5 border-b border-slate-200 dark:border-slate-800 bg-[#f6f8fb] dark:bg-[#121721] px-4 py-2 text-xs">
          <input
            type="month"
            value={fromMonth}
            onChange={(e) => setFromMonth(e.target.value)}
            className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-1.5 py-1 font-mono text-[11px]"
          />
          <span className="text-slate-400">~</span>
          <input
            type="month"
            value={toMonth}
            onChange={(e) => setToMonth(e.target.value)}
            className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-1.5 py-1 font-mono text-[11px]"
          />
          <select
            value={dateBasis}
            onChange={(e) => setDateBasis(e.target.value as DateBasis)}
            className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-1.5 py-1 text-[11px]"
          >
            <option value="created">생성일</option>
            <option value="updated">수정일</option>
            <option value="resolved">해결일</option>
          </select>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {step === 'input' && (
          <StepInputView
            datasets={datasets}
            parsedDatasets={parsedDatasets}
            serviceGroupMode={serviceGroupMode}
            prefixNames={prefixNames}
            discoveredPrefixes={analysis.discoveredPrefixes}
            onChangeServiceGroupMode={setServiceGroupMode}
            onChangePrefixName={(prefix, displayName) =>
              setPrefixNames((prev) => ({ ...prev, [prefix]: displayName }))
            }
            onChangeDatasets={setDatasets}
            onLoadSample={handleLoadSample}
            onClearAll={handleClearAll}
            onNext={() => commitStep('criteria')}
          />
        )}

        {step === 'criteria' && (
          <StepCriteriaView
            result={analysis}
            criteriaState={criteriaState}
            showValidationAttempt={criteriaValidationAttempt}
            onChangeCriteriaState={(next) => {
              const pruned = pruneStaleStep4Overrides(
                {
                  datasets: parsedDatasets,
                  serviceGroupMode,
                  prefixNames,
                  fromMonth,
                  toMonth,
                  dateBasis,
                  roundConfig,
                },
                criteriaState,
                next,
                overrides
              );
              setCriteriaState(next);
              if (pruned !== overrides) {
                setOverrides(pruned);
              }
            }}
            canUndo={criteriaHistory.canUndo}
            canRedo={criteriaHistory.canRedo}
            undoCount={criteriaHistory.undoCount}
            redoCount={criteriaHistory.redoCount}
            onUndo={criteriaHistory.undo}
            onRedo={criteriaHistory.redo}
            onBackToInput={() => commitStep('input')}
            onNext={() => navigateToStep('rounds')}
          />
        )}

        {step === 'rounds' && (
          <StepRoundsView
            result={analysis}
            roundConfig={roundConfig}
            onChangeRoundConfig={(next) => {
              setRoundConfig(next);
              if (validateManualRanges(next, analysis.services).length === 0) {
                setRoundsValidationAttempt(false);
              }
            }}
            onResetRounds={() => {
              setRoundsValidationAttempt(false);
              setRoundConfig(createDefaultRoundConfig());
            }}
            canUndo={roundHistory.canUndo}
            canRedo={roundHistory.canRedo}
            undoCount={roundHistory.undoCount}
            redoCount={roundHistory.redoCount}
            onUndo={roundHistory.undo}
            onRedo={roundHistory.redo}
            onBackToInput={() => navigateToStep('input')}
            onNext={() => navigateToStep('results')}
            externalFocusRequest={roundsFocusRequest}
            showValidationAttempt={roundsValidationAttempt}
          />
        )}

        {step === 'results' && (
          <StepResultsView
            result={analysis}
            fromMonth={fromMonth}
            toMonth={toMonth}
            isDark={isDark}
            onSetOverride={handleSetOverride}
            onClearOverrides={() => setOverrides({})}
            canUndo={overrideHistory.canUndo}
            canRedo={overrideHistory.canRedo}
            undoCount={overrideHistory.undoCount}
            redoCount={overrideHistory.redoCount}
            onUndo={overrideHistory.undo}
            onRedo={overrideHistory.redo}
            onGoToCriteria={() => commitStep('criteria')}
            onGoToRounds={() => commitStep('rounds')}
            onGoToInput={() => commitStep('input')}
          />
        )}
      </main>
    </div>
  );
}
