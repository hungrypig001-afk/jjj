import React, { useMemo, useState } from 'react';
import { AlertCircle, ArrowRight } from 'lucide-react';
import { AnalysisResult, RoundConfig } from '../types/jira';
import { validateManualRanges } from '../utils/qaRounds';
import { RoundEditorPanel } from './RoundEditorPanel';

interface StepRoundsViewProps {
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
  onBackToInput: () => void;
  onNext: () => void;
  externalFocusRequest?: { service: string; rangeId?: string; nonce: number } | null;
  showValidationAttempt?: boolean;
}

export const StepRoundsView: React.FC<StepRoundsViewProps> = ({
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
  onBackToInput,
  onNext,
  externalFocusRequest,
  showValidationAttempt = false,
}) => {
  const [localValidationShown, setLocalValidationShown] = useState(false);
  const [localFocusRequest, setLocalFocusRequest] = useState<{
    service: string;
    rangeId?: string;
    nonce: number;
  } | null>(null);

  const validationIssues = useMemo(
    () => validateManualRanges(roundConfig, result.services),
    [roundConfig, result.services]
  );

  const showErrors = (localValidationShown || showValidationAttempt) && validationIssues.length > 0;
  const activeFocusRequest = localFocusRequest || externalFocusRequest || null;

  const handleTryNext = () => {
    if (validationIssues.length > 0) {
      setLocalValidationShown(true);
      const first = validationIssues[0];
      setLocalFocusRequest({
        service: first.service,
        rangeId: first.rangeId,
        nonce: Date.now(),
      });
      return;
    }
    setLocalValidationShown(false);
    onNext();
  };

  if (result.allIssuesUnfiltered.length === 0) {
    return (
      <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-3">
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
          아직 입력된 Jira 데이터가 없습니다
        </h2>
        <p className="text-sm text-slate-500">
          1단계에서 Jira 표를 먼저 붙여넣거나 샘플을 불러와 주세요.
        </p>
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

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Clean Header with ONE primary Next button */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            3단계. QA 차수 나누기
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            주말·한국 공휴일을 제외하고 서비스별 차수를 자동 감지했습니다. 서비스마다 공백 기준을 바꾸거나 <strong>직접 설정</strong>으로 날짜 구간을 지정할 수 있습니다.
          </p>
        </div>
        <button
          type="button"
          onClick={handleTryNext}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          다음: 결과 보기
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {showErrors && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 px-5 py-4 space-y-2 text-xs text-rose-900 dark:text-rose-200"
        >
          <div className="flex items-center gap-2 font-bold text-rose-700 dark:text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>
              미입력 또는 날짜 오류가 있는 차수 구간이 {validationIssues.length}건 있어 결과 화면으로 이동할 수 없습니다.
            </span>
          </div>
          <p className="text-rose-700/90 dark:text-rose-300/90">
            아래 항목의 차수명·시작일·종료일을 모두 입력하거나 불필요한 빈 구간을 삭제해 주세요.
          </p>
          <ul className="space-y-1 pt-1">
            {validationIssues.map((iss) => (
              <li key={`${iss.service}-${iss.rangeId}`} className="flex flex-wrap items-center justify-between gap-2">
                <span>· {iss.message}</span>
                <button
                  type="button"
                  onClick={() =>
                    setLocalFocusRequest({
                      service: iss.service,
                      rangeId: iss.rangeId,
                      nonce: Date.now(),
                    })
                  }
                  className="font-semibold text-rose-700 dark:text-rose-300 underline hover:opacity-80 whitespace-nowrap"
                >
                  해당 구간으로 이동
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <RoundEditorPanel
        result={result}
        roundConfig={roundConfig}
        onChangeRoundConfig={(next) => {
          onChangeRoundConfig(next);
          if (validateManualRanges(next, result.services).length === 0) {
            setLocalValidationShown(false);
          }
        }}
        onResetRounds={() => {
          setLocalValidationShown(false);
          onResetRounds();
        }}
        canUndo={canUndo}
        canRedo={canRedo}
        undoCount={undoCount}
        redoCount={redoCount}
        onUndo={onUndo}
        onRedo={onRedo}
        focusRequest={activeFocusRequest}
      />

      {/* Bottom Next CTA so user doesn't have to scroll back up */}
      <div className="flex justify-end pt-1">
        <button
          type="button"
          onClick={handleTryNext}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
        >
          다음: 결과 보기
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};
