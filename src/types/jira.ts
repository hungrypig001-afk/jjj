import {
  DetectedDatePoint,
  ManualRangeWarning,
  ManualRoundRange,
  RoundConfig,
} from '../utils/qaRounds';

export type { RoundConfig, DetectedDatePoint, ManualRoundRange, ManualRangeWarning };

export type DateOrder = 'MDY' | 'DMY';

export type IssueCategory =
  | 'valid'
  | 'duplicate'
  | 'not_bug'
  | 'unreproducible'
  | 'review'
  | 'pending';

export type ColumnRole =
  | 'key'
  | 'created'
  | 'updated'
  | 'resolved'
  | 'status'
  | 'resolution'
  | 'summary'
  | 'issueType'
  | 'labels'
  | 'priority'
  | 'component'
  | 'reporter'
  | 'assignee'
  | 'linkedIssues';

export type ServiceGroupMode = 'key_prefix' | 'dataset_name';
export type DateBasis = 'created' | 'updated' | 'resolved';
export type AppStep = 'input' | 'criteria' | 'rounds' | 'results';
export type ResultsTab = 'summary' | 'list' | 'export';

export interface DatasetConfig {
  id: string;
  serviceName: string;
  rawText: string;
  delimiter: 'auto' | 'tab' | 'comma' | 'semicolon';
  headerRow: number; // 0-indexed
  mapping: Partial<Record<ColumnRole, number>>;
  sourceFileName?: string;
  dateOrder?: DateOrder;
}

export interface ParsedDataset {
  id: string;
  serviceName: string;
  headers: string[];
  rows: string[][];
  headerRow: number;
  detectedDelimiter: 'tab' | 'comma' | 'semicolon';
  mapping: Partial<Record<ColumnRole, number>>;
  dataRowCount: number;
  sourceFileName?: string;
  dateOrder?: DateOrder;
}

export interface ColumnProfile {
  index: number;
  header: string;
  role?: ColumnRole;
  emptyCount: number;
  uniqueCount: number;
  topValues: Array<{ value: string; count: number }>;
}

export type CriteriaMode = 'combo' | 'waterfall';
export type WaterfallOrder = 'false_first' | 'valid_first';

/**
 * Classification criteria for either Global Representative (`전체 공통`)
 * or a single overridden service (`이 서비스만 별도 설정`).
 */
export interface ServiceCriteria {
  mode: CriteriaMode;
  /** Used when mode === 'combo': exact tuple of columns */
  comboFields: string[];
  /** Explicit verdict assigned to each normalized tuple signature */
  comboVerdicts: Record<string, IssueCategory>;

  /** Used when mode === 'waterfall': separate columns for false vs valid */
  waterfallOrder: WaterfallOrder;
  falseFields: string[];
  falseVerdicts: Record<string, IssueCategory>;
  validFields: string[];
  validVerdicts: Record<string, IssueCategory>;
}

export interface CriteriaState {
  global: ServiceCriteria;
  /** Keyed by resolved service name (only services that opted out of global) */
  overrides: Record<string, ServiceCriteria>;
  /** Whether the user has explicitly picked/confirmed representative columns */
  representativeConfigured: boolean;
  /** Step 2 per-issue exceptions keyed by AnalyzedIssue.uid */
  issueOverrides?: Record<string, IssueCategory>;
}

export interface ComboGroupIssueItem {
  uid: string;
  key: string;
  service: string;
  summary: string;
  status: string;
  resolution: string;
  reporter: string;
  assignee: string;
  /** Group/auto verdict before Step 2 individual issueOverrides */
  groupVerdict: IssueCategory;
  /** Effective Step 2 verdict (individual override if present, else groupVerdict) */
  verdict: IssueCategory;
  isIndividuallyOverridden: boolean;
  needsReviewFlag: boolean;
  reviewReason?: string;
}

export interface ComboGroup {
  signature: string;
  displayValues: string[];
  fieldLabels: string[];
  count: number;
  percent: number;
  verdict: IssueCategory;
  isAutoSuggested: boolean;
  needsReview: boolean;
  reviewReason?: string;
  servicesBreakdown: Array<{ service: string; count: number }>;
  sampleKeys: string[];
  warningKeys?: string[];
  issues: ComboGroupIssueItem[];
  individualOverrideCount: number;
  reviewCount: number;
  verdictCounts: Partial<Record<IssueCategory, number>>;
}

export interface WaterfallStepSummary {
  step: 1 | 2;
  kind: 'false' | 'valid';
  fields: string[];
  fieldLabels: string[];
  inputCount: number;
  decidedCount: number;
  remainingCount: number;
  groups: ComboGroup[];
}

export interface ServiceDiagnosis {
  service: string;
  prefix: string;
  totalRows: number;
  isUsingOverride: boolean;
  criteriaLabel: string;
  emptyColumnsInGlobal: Array<{ field: string; label: string; emptyPercent: number }>;
  suggestedAltFields: Array<{ field: string; label: string; fillPercent: number }>;
  needsColumnCheck: boolean;
}

export interface AnalyzedIssue {
  uid: string;
  service: string;
  servicePrefix: string;
  key: string;
  summary: string;
  status: string;
  resolution: string;
  issueType: string;
  labels: string;
  priority: string;
  component: string;
  reporter: string;
  assignee: string;
  linkedIssues: string;
  createdRaw: string;
  updatedRaw: string;
  resolvedRaw: string;
  dateUsedRaw: string;
  dateOrder?: DateOrder;
  day: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  roundId: string;
  roundName: string;
  roundPeriod: string;
  criteriaLabel: string;
  decisionTrace: string;
  needsReviewFlag: boolean;
  reviewReason?: string;
  category: IssueCategory;
  autoCategory: IssueCategory;
  groupCategory?: IssueCategory;
  isOverridden: boolean;
  overrideCategory?: IssueCategory;
  possibleDuplicateOf?: string[];
  rawRow: Record<string, string>;
}

export interface DataWarning {
  id: string;
  severity: 'error' | 'warning' | 'info';
  type:
    | 'unmapped_required'
    | 'missing_key'
    | 'invalid_date'
    | 'duplicate_key_intra'
    | 'duplicate_key_cross'
    | 'needs_review'
    | 'possible_dup_title'
    | 'service_empty_col'
    | 'ambiguous_date'
    | 'mixed_date_order';
  service: string;
  key?: string;
  rowNumber?: number;
  message: string;
}

export interface MonthlyMetric {
  month: string;
  total: number;
  valid: number;
  falseTotal: number;
  duplicate: number;
  not_bug: number;
  unreproducible: number;
  review: number;
  pending: number;
  validRate: number;
  decidedValidRate: number;
  falseRate: number;
}

export interface RoundMetric {
  roundId: string;
  service: string;
  servicePrefix: string;
  name: string;
  autoName: string;
  month: string;
  sequenceInMonth: number;
  startDate: string;
  endDate: string;
  periodLabel: string;
  businessDays: number;
  criteriaLabel: string;
  total: number;
  valid: number;
  falseTotal: number;
  duplicate: number;
  not_bug: number;
  unreproducible: number;
  review: number;
  pending: number;
  validRate: number;
  decidedValidRate: number;
  falseRate: number;
  datePoints: DetectedDatePoint[];
  isUnassigned?: boolean;
}

export interface ServiceRoundBundle {
  service: string;
  gapThresholdUsed: number;
  isCustomGap: boolean;
  isManualMode: boolean;
  manualWarnings: ManualRangeWarning[];
  unassignedDates: Array<{ date: string; count: number }>;
  rounds: RoundMetric[];
  allDatePoints: DetectedDatePoint[];
}

export interface ServiceMetric {
  service: string;
  servicePrefix: string;
  criteriaLabel: string;
  isCustomCriteria: boolean;
  roundCount: number;
  total: number;
  valid: number;
  falseTotal: number;
  duplicate: number;
  not_bug: number;
  unreproducible: number;
  review: number;
  pending: number;
  validRate: number;
  decidedValidRate: number;
  falseRate: number;
}

export interface ServiceMonthMetric extends ServiceMetric {
  month: string;
}

export interface PrefixInfo {
  prefix: string;
  displayName: string;
  count: number;
}

export interface FieldOption {
  value: string;
  label: string;
  group: 'role' | 'custom';
  fillPercent: number;
  uniqueCount: number;
}

export interface AnalysisResult {
  issues: AnalyzedIssue[];
  allIssuesUnfiltered: AnalyzedIssue[];
  warnings: DataWarning[];
  months: string[];
  services: string[];
  discoveredPrefixes: PrefixInfo[];
  availableFields: FieldOption[];
  serviceDiagnoses: ServiceDiagnosis[];
  globalComboGroups: ComboGroup[];
  globalFieldLabels: string[];
  globalActiveFields: string[];
  globalWaterfall?: { step1: WaterfallStepSummary; step2: WaterfallStepSummary };
  perServiceViews: Record<
    string,
    {
      criteria: ServiceCriteria;
      isOverride: boolean;
      comboGroups: ComboGroup[];
      activeFields: string[];
      fieldLabels: string[];
      waterfall?: { step1: WaterfallStepSummary; step2: WaterfallStepSummary };
    }
  >;
  /** All QA rounds sorted chronologically + grouped by service */
  roundMetrics: RoundMetric[];
  serviceRoundBundles: Record<string, ServiceRoundBundle>;
  totals: {
    total: number;
    valid: number;
    falseTotal: number;
    duplicate: number;
    not_bug: number;
    unreproducible: number;
    review: number;
    pending: number;
    nonPendingTotal: number;
    roundTotal: number;
    validRate: number;
    falseRate: number;
    decidedTotal: number;
    decidedValidRate: number;
    overriddenCount: number;
    possibleDupCount: number;
  };
  monthlyMetrics: MonthlyMetric[];
  serviceMetrics: ServiceMetric[];
  serviceMonthMetrics: ServiceMonthMetric[];
  reasonPareto: Array<{
    name: string;
    category: IssueCategory;
    count: number;
    percent: number;
  }>;
  possibleDupGroups: Array<{
    normalizedTitle: string;
    representativeTitle: string;
    issues: Array<{
      uid: string;
      service: string;
      key: string;
      category: IssueCategory;
      month: string;
    }>;
  }>;
}

export interface CategoryMeta {
  id: IssueCategory;
  label: string;
  shortLabel: string;
  group: 'valid' | 'false' | 'review' | 'pending';
  color: string;
  darkColor: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
  description: string;
}

export const CATEGORY_META: Record<IssueCategory, CategoryMeta> = {
  valid: {
    id: 'valid',
    label: '진성 이슈',
    shortLabel: '진성',
    group: 'valid',
    color: '#2f856d',
    darkColor: '#4fa88d',
    bgClass: 'bg-[#2f856d]/10',
    textClass: 'text-[#246956] dark:text-[#7ac0a9]',
    borderClass: 'border-[#2f856d]/25',
    description: '종료 + 해결됨이 명확히 확인된 실제 결함',
  },
  duplicate: {
    id: 'duplicate',
    label: '가성 · 중복',
    shortLabel: '중복',
    group: 'false',
    color: '#b07b3a',
    darkColor: '#c49a5c',
    bgClass: 'bg-[#b07b3a]/10',
    textClass: 'text-[#875c28] dark:text-[#d4b078]',
    borderClass: 'border-[#b07b3a]/25',
    description: '기존 이슈와 중복 등록된 건',
  },
  not_bug: {
    id: 'not_bug',
    label: '가성 · 이슈아님',
    shortLabel: '이슈아님',
    group: 'false',
    color: '#b84a5e',
    darkColor: '#c96e7d',
    bgClass: 'bg-[#b84a5e]/10',
    textClass: 'text-[#923848] dark:text-[#d88d99]',
    borderClass: 'border-[#b84a5e]/25',
    description: '정상동작, 오탐, 단순문의, 설계사양 등 비결함 건',
  },
  unreproducible: {
    id: 'unreproducible',
    label: '가성 · 재현불가',
    shortLabel: '재현불가',
    group: 'false',
    color: '#6e639e',
    darkColor: '#9187b8',
    bgClass: 'bg-[#6e639e]/10',
    textClass: 'text-[#554c7c] dark:text-[#aca3cb]',
    borderClass: 'border-[#6e639e]/25',
    description: '재현불가, 정보부족, 미확인 종결 건',
  },
  review: {
    id: 'review',
    label: '확인 필요',
    shortLabel: '확인 필요',
    group: 'review',
    color: '#b86b3a',
    darkColor: '#c9885c',
    bgClass: 'bg-[#b86b3a]/10',
    textClass: 'text-[#8c4f27] dark:text-[#d69f78]',
    borderClass: 'border-[#b86b3a]/25',
    description: '단순 Closed, 미종료+해결책, 낯선 값 등 수동 판단이 필요한 건',
  },
  pending: {
    id: 'pending',
    label: '오픈이슈',
    shortLabel: '오픈이슈',
    group: 'pending',
    color: '#64748b',
    darkColor: '#8b97a8',
    bgClass: 'bg-slate-500/10',
    textClass: 'text-slate-600 dark:text-slate-400',
    borderClass: 'border-slate-500/20',
    description: '아직 처리 중인 Open / In Progress 등 미종료 건',
  },
};

export const ROLE_META: Array<{
  role: ColumnRole;
  label: string;
  koHint: string;
  enHint: string;
  required?: boolean;
}> = [
  { role: 'key', label: '이슈 키 (Issue key)', koHint: '이슈 키 · 키', enHint: 'Issue key', required: true },
  { role: 'created', label: '생성일 (Created)', koHint: '생성일 · 만듦 · 만든 날짜 · 생성됨', enHint: 'Created', required: true },
  { role: 'updated', label: '수정일 (Updated)', koHint: '수정일 · 업데이트됨', enHint: 'Updated' },
  { role: 'resolved', label: '해결일 (Resolved)', koHint: '해결일 · 해결됨 · 해결 날짜', enHint: 'Resolved' },
  { role: 'status', label: '상태 (Status)', koHint: '상태', enHint: 'Status' },
  { role: 'resolution', label: '해결책 (Resolution)', koHint: '해결책 · 해결 · 해결 방법', enHint: 'Resolution' },
  { role: 'summary', label: '요약 (Summary)', koHint: '요약 · 제목', enHint: 'Summary' },
  { role: 'issueType', label: '이슈 유형 (Issue Type)', koHint: '이슈 유형 · 업무 유형', enHint: 'Issue Type' },
  { role: 'labels', label: '레이블 (Labels)', koHint: '레이블 · 라벨', enHint: 'Labels' },
  { role: 'priority', label: '우선순위 (Priority)', koHint: '우선순위', enHint: 'Priority' },
  { role: 'component', label: '구성 요소 (Components)', koHint: '구성 요소 · 구성요소 · 컴포넌트', enHint: 'Components · Component' },
  { role: 'reporter', label: '보고자 (Reporter)', koHint: '보고자 · 리포터 · 등록자 · 작성자', enHint: 'Reporter' },
  { role: 'assignee', label: '담당자 · 개발자 (Assignee)', koHint: '담당자 · 개발자 · 처리자 · 어싸이니', enHint: 'Assignee' },
  { role: 'linkedIssues', label: '연결된 이슈 (Linked Issues)', koHint: '연결된 이슈 · 이슈 링크', enHint: 'Linked Issues' },
];

export const JIRA_ISSUE_BASE_URL = 'https://kakao.atlassian.net/browse/';

export function getIssueKeyUrl(key: string): string {
  return `${JIRA_ISSUE_BASE_URL}${encodeURIComponent(key.trim())}`;
}
