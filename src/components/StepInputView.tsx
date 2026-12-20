import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  HelpCircle,
  Plus,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  ColumnRole,
  DatasetConfig,
  DateOrder,
  ParsedDataset,
  PrefixInfo,
  ROLE_META,
  ServiceGroupMode,
} from '../types/jira';
import {
  autoDetectHeaderRow,
  autoMapColumns,
  detectDelimiter,
  detectHeaderLanguage,
  lookupJiraFieldStandard,
  parseDelimited,
} from '../utils/parser';
import {
  getCurrentNavState,
  pushNavPatch,
  replaceNavPatch,
  subscribeNavPop,
} from '../utils/navHistory';

interface StepInputViewProps {
  datasets: DatasetConfig[];
  parsedDatasets: ParsedDataset[];
  serviceGroupMode: ServiceGroupMode;
  prefixNames: Record<string, string>;
  discoveredPrefixes: PrefixInfo[];
  onChangeServiceGroupMode: (mode: ServiceGroupMode) => void;
  onChangePrefixName: (prefix: string, displayName: string) => void;
  onChangeDatasets: (next: DatasetConfig[]) => void;
  onLoadSample: () => void;
  onClearAll: () => void;
  onNext: () => void;
}

export const StepInputView: React.FC<StepInputViewProps> = ({
  datasets,
  parsedDatasets,
  serviceGroupMode,
  prefixNames,
  discoveredPrefixes,
  onChangeServiceGroupMode,
  onChangePrefixName,
  onChangeDatasets,
  onLoadSample,
  onClearAll,
  onNext,
}) => {
  const [selectedId, setSelectedId] = useState<string>(() => {
    const savedId = getCurrentNavState().inputDatasetId;
    if (savedId && datasets.some((d) => d.id === savedId)) return savedId;
    return datasets[0]?.id || '';
  });
  const [dragOver, setDragOver] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [showMethodGuide, setShowMethodGuide] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const datasetsRef = useRef(datasets);
  datasetsRef.current = datasets;
  const initialSelectedRef = useRef(selectedId);

  useEffect(() => {
    if (initialSelectedRef.current) {
      replaceNavPatch({ inputDatasetId: initialSelectedRef.current });
    }
    return subscribeNavPop((nav) => {
      if (nav.inputDatasetId && datasetsRef.current.some((d) => d.id === nav.inputDatasetId)) {
        setSelectedId(nav.inputDatasetId);
      }
    });
  }, []);

  const selectDatasetTab = (id: string) => {
    setSelectedId(id);
    pushNavPatch({ inputDatasetId: id });
  };

  useEffect(() => {
    if (!showMethodGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMethodGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showMethodGuide]);

  const activeId = datasets.some((d) => d.id === selectedId)
    ? selectedId
    : datasets[0]?.id || '';
  const activeConfig = datasets.find((d) => d.id === activeId);
  const activeParsed = parsedDatasets.find((d) => d.id === activeId);
  const hasAnyData = parsedDatasets.some((p) => p.dataRowCount > 0);
  const totalRows = parsedDatasets.reduce((sum, p) => sum + p.dataRowCount, 0);

  const rawRowsPreview = useMemo(() => {
    if (!showMore || !activeConfig || !activeConfig.rawText.trim()) return [];
    const sampleHead = activeConfig.rawText.slice(0, 32768);
    const delim =
      activeConfig.delimiter === 'auto'
        ? detectDelimiter(sampleHead)
        : activeConfig.delimiter;
    return parseDelimited(sampleHead, delim).slice(0, 5);
  }, [showMore, activeConfig]);

  const updateDataset = (id: string, patch: Partial<DatasetConfig>) => {
    onChangeDatasets(datasets.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const applySmartParse = (id: string, rawText: string, delimiter: DatasetConfig['delimiter']) => {
    if (!rawText.trim()) {
      updateDataset(id, { rawText, delimiter, headerRow: 0, mapping: {} });
      return;
    }
    const effective = delimiter === 'auto' ? detectDelimiter(rawText) : delimiter;
    const rows = parseDelimited(rawText, effective);
    const headerRow = autoDetectHeaderRow(rows);
    const headers = (rows[headerRow] || []).map((h, i) => h.trim() || `열 ${i + 1}`);
    const mapping = autoMapColumns(headers);
    updateDataset(id, { rawText, delimiter, headerRow, mapping });
  };

  const handleAddDataset = () => {
    const newId = `ds-${Date.now()}`;
    onChangeDatasets([
      ...datasets,
      {
        id: newId,
        serviceName: `표 ${datasets.length + 1}`,
        rawText: '',
        delimiter: 'auto',
        headerRow: 0,
        mapping: {},
        dateOrder: 'MDY',
      },
    ]);
    setSelectedId(newId);
  };

  const handleRemoveDataset = (id: string) => {
    const next = datasets.filter((d) => d.id !== id);
    if (!next.length) {
      onClearAll();
      return;
    }
    onChangeDatasets(next);
    if (selectedId === id) setSelectedId(next[0].id);
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const created: DatasetConfig[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const text = await f.text();
      const effective = detectDelimiter(text);
      const rows = parseDelimited(text, effective);
      const headerRow = autoDetectHeaderRow(rows);
      const headers = (rows[headerRow] || []).map((h, idx) => h.trim() || `열 ${idx + 1}`);
      const mapping = autoMapColumns(headers);
      created.push({
        id: `ds-${Date.now()}-${i}`,
        serviceName: f.name.replace(/\.(csv|tsv|txt)$/i, '').trim() || `파일 ${i + 1}`,
        rawText: text,
        delimiter: 'auto',
        headerRow,
        mapping,
        sourceFileName: f.name,
        dateOrder: 'MDY',
      });
    }
    const existing = datasets.filter((d) => d.rawText.trim().length > 0);
    onChangeDatasets([...existing, ...created]);
    if (created[0]) setSelectedId(created[0].id);
  };

  const handleSetHeaderRow = (rowIdx: number) => {
    if (!activeConfig) return;
    const delim =
      activeConfig.delimiter === 'auto'
        ? detectDelimiter(activeConfig.rawText)
        : activeConfig.delimiter;
    const rows = parseDelimited(activeConfig.rawText, delim);
    const safeIdx = Math.max(0, Math.min(rowIdx, Math.max(0, rows.length - 1)));
    const headers = (rows[safeIdx] || []).map((h, i) => h.trim() || `열 ${i + 1}`);
    updateDataset(activeConfig.id, { headerRow: safeIdx, mapping: autoMapColumns(headers) });
  };

  const handleRoleChange = (role: ColumnRole, val: string) => {
    if (!activeConfig) return;
    const nextMapping = { ...activeConfig.mapping };
    if (val === '') delete nextMapping[role];
    else nextMapping[role] = Number(val);
    updateDataset(activeConfig.id, { mapping: nextMapping });
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Simple, friendly title */}
      <div className="text-center space-y-2 pt-2">
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            1단계. Jira 표를 붙여넣어 주세요
          </h1>
          <button
            type="button"
            onClick={() => setShowMethodGuide(true)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-blue-400 dark:hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            결과 판정 방법
          </button>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          엑셀이나 Jira에서 복사한 표를 첫 줄(열 이름) 포함으로 붙여넣으면, 이슈 Key 앞부분(예: PAY-101 → PAY)으로 서비스를 자동 구분합니다.
        </p>
      </div>

      {/* Main Paste Box */}
      {activeConfig && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            handleFiles(e.dataTransfer.files);
          }}
          className={`rounded-xl border bg-white dark:bg-slate-900 p-5 space-y-4 transition-colors ${
            dragOver
              ? 'border-blue-500 ring-2 ring-blue-500/20'
              : 'border-slate-200 dark:border-slate-800'
          }`}
        >
          {/* Multi-table tabs only appear when user adds more than 1 */}
          {datasets.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5 pb-1">
              {datasets.map((d) => {
                const p = parsedDatasets.find((x) => x.id === d.id);
                const active = d.id === activeId;
                return (
                  <div
                    key={d.id}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${
                      active
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <button type="button" onClick={() => selectDatasetTab(d.id)}>
                      {d.serviceName} ({p?.dataRowCount ?? 0}행)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveDataset(d.id)}
                      className="text-slate-400 hover:text-rose-500"
                    >
                      ×
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                onClick={handleAddDataset}
                className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:border-slate-400 dark:hover:border-slate-500 transition-colors"
              >
                <Plus className="h-3.5 w-3.5" /> 표 추가
              </button>
            </div>
          )}

          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onLoadSample}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                임의 샘플 넣기
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".csv,.tsv,.txt"
                className="hidden"
                onChange={(e) => {
                  handleFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                파일 업로드 (CSV/TSV)
              </button>
            </div>
            <div className="flex items-center gap-2">
              {datasets.length === 1 && (
                <button
                  type="button"
                  onClick={handleAddDataset}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 whitespace-nowrap"
                >
                  + 다른 표 추가
                </button>
              )}
              {hasAnyData && (
                <button
                  type="button"
                  onClick={onClearAll}
                  className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  비우기
                </button>
              )}
            </div>
          </div>

          <textarea
            value={activeConfig.rawText}
            onChange={(e) =>
              applySmartParse(activeConfig.id, e.target.value, activeConfig.delimiter)
            }
            placeholder={`여기에 Jira 표를 붙여넣으세요 (한국어·영어 추출 모두 자동 인식 · 파일 끌어다 놓기 가능).\n\n예시 (영어): Issue key\tCreated\tStatus\tResolution\tSummary\n예시 (한국어): 이슈 키\t생성일\t상태\t해결책\t요약`}
            className="h-56 w-full resize-y rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                <span>날짜 순서</span>
                <select
                  aria-label="날짜 순서"
                  value={activeConfig.dateOrder || 'MDY'}
                  onChange={(e) =>
                    updateDataset(activeConfig.id, {
                      dateOrder: e.target.value as DateOrder,
                    })
                  }
                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-medium text-slate-800 dark:text-slate-200"
                >
                  <option value="MDY">월/일/연 (MM/DD/YYYY)</option>
                  <option value="DMY">일/월/연 (DD/MM/YYYY)</option>
                </select>
              </label>
              <span className="hidden sm:inline">입력한 데이터는 서버로 전송되지 않고 현재 브라우저 안에서만 계산됩니다.</span>
            </div>
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
            >
              인식이 안 될 때만 열기 (열 매핑 · 제목 줄)
              {showMore ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>

          {showMore && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/35 p-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    구분자
                  </label>
                  <select
                    value={activeConfig.delimiter}
                    onChange={(e) =>
                      applySmartParse(
                        activeConfig.id,
                        activeConfig.rawText,
                        e.target.value as DatasetConfig['delimiter']
                      )
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                  >
                    <option value="auto">자동 감지</option>
                    <option value="tab">탭 (엑셀 복사)</option>
                    <option value="comma">쉼표 (CSV)</option>
                    <option value="semicolon">세미콜론 (;)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    제목 줄 위치 (열 이름이 있는 줄)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, (activeParsed?.dataRowCount ?? 0) + activeConfig.headerRow + 1)}
                    value={activeConfig.headerRow + 1}
                    onChange={(e) => handleSetHeaderRow(Math.max(0, Number(e.target.value) - 1))}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    서비스 구분 기준
                  </label>
                  <select
                    value={serviceGroupMode}
                    onChange={(e) => onChangeServiceGroupMode(e.target.value as ServiceGroupMode)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                  >
                    <option value="key_prefix">이슈 Key 앞부분 (PAY-1 → PAY)</option>
                    <option value="dataset_name">업로드한 표 이름별</option>
                  </select>
                </div>
              </div>

              {rawRowsPreview.length > 0 && (
                <div className="overflow-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <table className="w-full text-left text-xs whitespace-nowrap">
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {rawRowsPreview.map((r, rIdx) => (
                        <tr
                          key={rIdx}
                          onClick={() => handleSetHeaderRow(rIdx)}
                          className={`cursor-pointer ${
                            rIdx === activeConfig.headerRow
                              ? 'bg-blue-50 dark:bg-blue-950/40 font-semibold text-blue-900 dark:text-blue-200'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <td className="px-3 py-1.5 font-mono text-[11px] text-slate-400 w-20">
                            {rIdx + 1}줄 {rIdx === activeConfig.headerRow ? '(제목)' : ''}
                          </td>
                          {r.slice(0, 7).map((c, cIdx) => (
                            <td key={cIdx} className="px-3 py-1.5 max-w-[140px] truncate">
                              {c || '-'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {activeParsed && activeParsed.headers.length > 0 && (() => {
                const lang = detectHeaderLanguage(activeParsed.headers);
                const langLabel =
                  lang === 'ko'
                    ? '한국어 헤더'
                    : lang === 'en'
                    ? '영어 헤더'
                    : lang === 'mixed'
                    ? '한·영 혼합 헤더'
                    : '헤더';
                const mappedIndices = new Set(
                  Object.values(activeConfig.mapping).filter((v): v is number => typeof v === 'number')
                );
                const mappedCount = ROLE_META.filter(
                  (r) => typeof activeConfig.mapping[r.role] === 'number'
                ).length;
                const extraStandardCols = activeParsed.headers
                  .map((h, idx) => ({ header: h, idx, entry: lookupJiraFieldStandard(h) }))
                  .filter((item) => !mappedIndices.has(item.idx) && item.entry !== null);

                return (
                  <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-700">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          열 연결 확인 ·{' '}
                          <span className="font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                            {langLabel} · {mappedCount}/{ROLE_META.length}개 연결됨
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          붙여넣은 표의 실제 열 이름(헤더)을 그대로 표시합니다. 잘못 연결된 열만 아래에서 바꾸세요.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          applySmartParse(
                            activeConfig.id,
                            activeConfig.rawText,
                            activeConfig.delimiter
                          )
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                      >
                        <Wand2 className="h-3.5 w-3.5" /> 다시 자동 연결
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {ROLE_META.map(({ role, label, koHint, enHint, required }) => {
                        const mappedIdx = activeConfig.mapping[role];
                        const mappedHeader =
                          typeof mappedIdx === 'number'
                            ? activeParsed.headers[mappedIdx]
                            : undefined;
                        return (
                          <div
                            key={role}
                            className={`rounded-lg border px-2.5 py-2 space-y-1.5 ${
                              mappedHeader
                                ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                                : 'border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40'
                            }`}
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                                {label}
                                {required && <span className="ml-0.5 text-rose-500">*</span>}
                              </label>
                              <span
                                className={`text-[10px] truncate shrink-0 max-w-[48%] ${
                                  mappedHeader
                                    ? 'font-mono font-medium text-blue-600 dark:text-blue-400'
                                    : 'text-slate-400'
                                }`}
                                title={
                                  mappedHeader
                                    ? `실제 열: ${mappedHeader}`
                                    : `인식 예시: ${koHint} / ${enHint}`
                                }
                              >
                                {mappedHeader ? `열: ${mappedHeader}` : '미연결'}
                              </span>
                            </div>
                            <select
                              value={mappedIdx === undefined ? '' : String(mappedIdx)}
                              onChange={(e) => handleRoleChange(role, e.target.value)}
                              className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs text-slate-800 dark:text-slate-200"
                            >
                              <option value="">미연결 ({koHint} / {enHint})</option>
                              {activeParsed.headers.map((h, idx) => (
                                <option key={idx} value={idx}>
                                  {h}
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      })}
                    </div>

                    {extraStandardCols.length > 0 && (
                      <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-700 dark:text-slate-300 mr-2">
                          추가 인식된 Jira 표준 열 ({extraStandardCols.length}개):
                        </span>
                        {extraStandardCols
                          .map((item) => `${item.header} (${item.entry!.ko})`)
                          .join(' · ')}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* After Data is Pasted -> Detected Services + Big Clear Next Button */}
      {hasAnyData && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                총 {totalRows.toLocaleString()}건 · 서비스 {discoveredPrefixes.length}개 자동 감지됨
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                필요하면 서비스 표시 이름만 한글로 바꾼 뒤 다음 단계로 넘어가세요.
              </p>
            </div>
            <button
              type="button"
              onClick={onNext}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
            >
              다음: 진성 / 가성 이슈 기준 정하기
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {serviceGroupMode === 'key_prefix' && discoveredPrefixes.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 pt-1">
              {discoveredPrefixes.map((info) => (
                <div
                  key={info.prefix}
                  className="flex items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3 py-2"
                >
                  <div className="w-16 shrink-0">
                    <div className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400 truncate">
                      {info.prefix}
                    </div>
                    <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {info.count}건
                    </div>
                  </div>
                  <input
                    value={prefixNames[info.prefix] ?? ''}
                    onChange={(e) => onChangePrefixName(info.prefix, e.target.value)}
                    placeholder={`예: ${info.prefix} 서비스`}
                    className="min-w-0 flex-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Common Verdict Method Modal */}
      {showMethodGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          onClick={() => setShowMethodGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="input-method-guide-title"
            className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <div>
                <h2
                  id="input-method-guide-title"
                  className="text-base font-bold text-slate-900 dark:text-slate-100"
                >
                  결과 판정 방법
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Jira 데이터를 입력한 뒤 2단계 기준 설정과 4단계 분석에서 적용되는 공통 분류 기준입니다.
                </p>
              </div>
              <button
                type="button"
                aria-label="결과 판정 방법 닫기"
                onClick={() => setShowMethodGuide(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs leading-relaxed">
              {/* 1. Valid */}
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5 space-y-1.5">
                <div className="font-bold text-emerald-800 dark:text-emerald-300">
                  1. 진성 이슈 (유효 결함)
                </div>
                <p className="text-slate-600 dark:text-slate-300">
                  실제 수정으로 이어졌거나 추후 수정하기로 확정된 결함입니다. (상태 단독 선택만으로는 진성으로 자동 확정하지 않습니다.)
                </p>
                <ul className="space-y-1 text-slate-700 dark:text-slate-300 list-disc pl-4">
                  <li>
                    <span className="font-semibold">수정 완료</span>: 상태가 종료(
                    <span className="font-mono">Closed / Done / Resolved / Verified / Completed / 종료 / 종료됨 / 완료 / 해결됨 / 배포완료 / 검증완료</span>
                    )이고, 해결책(또는 비상태 기준 열)이{' '}
                    <span className="font-mono">Fixed / Done / Resolved / Completed / 수정완료 / 조치완료 / 해결됨 / 배포완료 / 반영완료 / 패치완료 / 결함수정 / 수정</span>
                    인 경우
                    <span className="text-slate-500 dark:text-slate-400">
                      {' '}(단, <span className="font-mono">미수정 · 수정안함 · 수정불가 · 수정중 · 미완료 · 미해결 · not fixed · unfixed · unresolved</span> 등 부정어 제외)
                    </span>
                  </li>
                  <li>
                    <span className="font-semibold">추후 수정</span>: 상태·해결책(또는 상태가 기준에 없을 때 선택한 비상태 열)에{' '}
                    <span className="font-mono">Deferred / 추후수정 / 추후 수정</span>이 포함된 경우
                    <span className="text-slate-500 dark:text-slate-400">
                      {' '}(미종료 상태여도 예외 없이 진성으로 자동 분류)
                    </span>
                  </li>
                </ul>
              </div>

              {/* 2. False */}
              <div className="rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50/40 dark:bg-rose-950/20 p-3.5 space-y-1.5">
                <div className="font-bold text-rose-800 dark:text-rose-300">
                  2. 가성 이슈 (비유효 · 제외 대상)
                </div>
                <p className="text-slate-600 dark:text-slate-300">
                  선택한 열에 아래 값이 포함되면 <strong>중복 → 이슈아님 → 재현불가</strong> 순서로 자동 분류합니다.
                  단, 상태가 미종료(<span className="font-mono">Open / In Progress</span> 등)인 채로 가성 값이 들어 있으면 가성으로 확정하지 않고{' '}
                  <span className="font-semibold text-orange-700 dark:text-orange-300">확인 필요</span>로 분리합니다.
                </p>
                <ul className="space-y-1 text-slate-700 dark:text-slate-300 list-disc pl-4">
                  <li>
                    <span className="font-semibold text-amber-700 dark:text-amber-300">중복</span>:{' '}
                    <span className="font-mono">Duplicate, dup, 중복, 중복등록, 기등록, 동일이슈</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {' '}(<span className="font-mono">중복아님 · 비중복 · not duplicate · non-duplicate</span> 제외)
                    </span>
                  </li>
                  <li>
                    <span className="font-semibold text-rose-700 dark:text-rose-300">이슈아님</span>:{' '}
                    <span className="font-mono">Not a Bug, Invalid, Working as Designed, By Design, As Designed, 오탐, 이슈아님, 정상동작, 정상 케이스, 정상, 설계사양, 기획사양, 사양, 스펙, 단순문의, 문의, 질의, 반려</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {' '}(<span className="font-mono">비정상 · 정상아님 · 정상화</span> 제외)
                    </span>
                  </li>
                  <li>
                    <span className="font-semibold text-violet-700 dark:text-violet-300">재현불가</span>:{' '}
                    <span className="font-mono">Cannot Reproduce, Can&apos;t Reproduce, Unreproducible, Incomplete, Obsolete, Declined, 재현불가, 재현안됨, 미재현, 미수정, 수정안함, 수정불가, 취소, 폐기, 정보부족</span>
                  </li>
                </ul>
              </div>

              {/* 3. Open & Review */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-1.5 text-slate-600 dark:text-slate-300">
                <div className="font-bold text-slate-800 dark:text-slate-200">
                  3. 오픈이슈 · 확인 필요 · 매칭 규칙
                </div>
                <ul className="space-y-1 list-disc pl-4">
                  <li>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">오픈이슈</span>:{' '}
                    <span className="font-mono">Open, To Do, Backlog, In Progress, In Review, Reopened, Waiting, New, 진행중, 확인중, 검토중, 접수, 신규, 대기, 재오픈</span> 등 미종료 상태이면서 해결책이 비어 있거나 미해결(<span className="font-mono">Unresolved · None · - · 없음 · 미정 · 미해결</span>)로 간주되는 건
                  </li>
                  <li>
                    <span className="font-semibold text-orange-600 dark:text-orange-400">확인 필요</span>:{' '}
                    자동 기준만으로 진성/가성을 단정할 수 없는 건으로, 2단계에서 직접 분류해야 다음 단계로 진행됩니다.
                    (예: <span className="font-mono">Won&apos;t Do / Won&apos;t Fix / 보류</span>, 목록에 없는 상태·해결책 값, 종료 상태 단독 선택, 해결책 빈값 종결, 미종료+해결책 입력, 미종료+가성 값 입력, 해결책 단독 <span className="font-mono">Unresolved</span>이면서 상태가 미확정인 건)
                  </li>
                  <li>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">우선순위 · 경계 매칭</span>:{' '}
                    직접 지정한 분류(2단계 조합 변경 · 이슈 목록 개별 변경)가 자동 제안보다 항상 우선합니다.
                    짧고 모호한 단어(<span className="font-mono">dup, new, done, 정상, 사양, 문의, 질의, 취소, 반려, 보류, 접수, 신규, 대기, 완료, 수정</span>)는 부분 문자열이 아닌 단어/구분자 단위로만 매칭합니다.
                  </li>
                </ul>
              </div>

              {/* 4. Needs Confirmation */}
              <div className="rounded-lg border border-orange-200 dark:border-orange-800/60 bg-orange-50/60 dark:bg-orange-950/20 p-3.5 space-y-2">
                <div className="font-bold text-orange-800 dark:text-orange-300">
                  확인 필요한 내용
                </div>
                <ul className="space-y-1.5 text-slate-700 dark:text-slate-300 list-disc pl-4">
                  <li>
                    <span className="font-semibold">Won&apos;t Do / Won&apos;t Fix · 보류 값</span>:
                    정상 동작(<span className="font-mono">Not a Bug · Working as Designed</span>) 등은 바로 가성 이슈로 분류되지만,{' '}
                    <span className="font-mono">Won&apos;t Do / Won&apos;t Fix / 보류</span>는 실제 결함을 우선순위상 안 고친 건(진성)인지 수정이 불필요해 닫은 건(가성)인지 팀마다 해석이 달라{' '}
                    <span className="font-semibold text-orange-700 dark:text-orange-300">확인 필요</span>로 분리됩니다.
                  </li>
                  <li>
                    <span className="font-semibold">해결책 누락 및 상태 불일치</span>:{' '}
                    종료 상태인데 해결책이 비어 있거나(<span className="font-mono">Unresolved · None · - · 없음 · 미정 · 미해결</span> 포함), 미종료 상태인데 해결책(추후수정 제외) 또는 가성 값이 적힌 건은 자동 확정하지 않고 확인 필요로 표시합니다.
                  </li>
                  <li>
                    <span className="font-semibold">Deferred(추후 수정) · 미수정/재현불가 기준</span>:
                    현재 코드는 <span className="font-mono">Deferred / 추후수정</span>을 진성, <span className="font-mono">재현불가 · 미수정 · 수정안함 · 수정불가</span>를 가성(재현불가)으로 기본 제안합니다. 팀 기준이 다르면 2단계에서 조합별 판정을 바꿀 수 있습니다.
                  </li>
                  <li>
                    <span className="font-semibold">서비스별 입력 열 차이</span>:
                    서비스마다 진성/가성을 기록하는 열(해결책, 레이블, 사용자 지정 열 등)이 다르면 2단계에서 서비스별 별도 기준을 지정해 주세요.
                  </li>
                </ul>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 px-5 py-3">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                모든 데이터는 브라우저 안에서만 처리되며 2단계·4단계에서 세부 기준을 조정할 수 있습니다.
              </span>
              <button
                type="button"
                onClick={() => setShowMethodGuide(false)}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer shrink-0"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
