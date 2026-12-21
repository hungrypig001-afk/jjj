import {
  AnalysisResult,
  AnalyzedIssue,
  CATEGORY_META,
  ColumnRole,
  ComboGroup,
  ComboGroupIssueItem,
  CriteriaState,
  DataWarning,
  DateBasis,
  DateOrder,
  FieldOption,
  IssueCategory,
  MonthlyMetric,
  ParsedDataset,
  PrefixInfo,
  ROLE_META,
  RoundMetric,
  ServiceCriteria,
  ServiceDiagnosis,
  ServiceGroupMode,
  ServiceMetric,
  ServiceMonthMetric,
  ServiceRoundBundle,
  WaterfallStepSummary,
} from '../types/jira';
import { extractKeyPrefix, normalizeText, normalizeTitleForDup, parseDateParts, parseMonth } from './parser';
import {
  clusterServiceDatesIntoRounds,
  createDefaultRoundConfig,
  formatShortDate,
  parseDay,
  RoundConfig,
} from './qaRounds';

export const EMPTY_VALUE_LABEL = '(빈값)';

export function createEmptyServiceCriteria(comboFields: string[] = []): ServiceCriteria {
  return {
    mode: 'combo',
    comboFields,
    comboVerdicts: {},
    waterfallOrder: 'false_first',
    falseFields: [],
    falseVerdicts: {},
    validFields: [],
    validVerdicts: {},
  };
}

export function createDefaultCriteriaState(): CriteriaState {
  return {
    global: createEmptyServiceCriteria([]),
    overrides: {},
    representativeConfigured: false,
    issueOverrides: {},
  };
}

export function getFieldLabel(field: string): string {
  if (field.startsWith('role:')) {
    const role = field.slice(5) as ColumnRole;
    const found = ROLE_META.find((r) => r.role === role);
    if (found) return found.label.split(' (')[0];
    return role;
  }
  if (field.startsWith('col:')) return field.slice(4);
  return field;
}

export function getIssueFieldValue(issue: AnalyzedIssue, field: string): string {
  if (field.startsWith('role:')) {
    const role = field.slice(5) as ColumnRole;
    switch (role) {
      case 'key':
        return issue.key;
      case 'status':
        return issue.status;
      case 'resolution':
        return issue.resolution;
      case 'summary':
        return issue.summary;
      case 'issueType':
        return issue.issueType;
      case 'labels':
        return issue.labels;
      case 'priority':
        return issue.priority;
      case 'component':
        return issue.component;
      case 'reporter':
        return issue.reporter;
      case 'assignee':
        return issue.assignee;
      case 'linkedIssues':
        return issue.linkedIssues;
      case 'created':
        return issue.createdRaw;
      case 'updated':
        return issue.updatedRaw;
      case 'resolved':
        return issue.resolvedRaw;
    }
  }
  if (field.startsWith('col:')) {
    const colName = field.slice(4);
    if (colName in issue.rawRow) return issue.rawRow[colName] || '';
    const lowerTarget = normalizeText(colName);
    const matchKey = Object.keys(issue.rawRow).find((k) => normalizeText(k) === lowerTarget);
    return matchKey ? issue.rawRow[matchKey] || '' : '';
  }
  return issue.rawRow[field] || '';
}

export function buildComboSignature(values: string[]): string {
  return values.map((v) => normalizeText(v) || '__EMPTY__').join('||');
}

const REPORTER_RAW_ALIASES = new Set([
  'reporter',
  '보고자',
  '리포터',
  '등록자',
  '제보자',
  '작성자',
  'creator',
  '생성자',
]);

const DUP_TOKENS = ['duplicate', 'dup', '중복', '중복등록', '중복 등록', '기등록', '동일이슈'];
const DUP_NEGATIONS = ['중복아님', '중복 아님', '비중복', 'not duplicate', 'non-duplicate'];

const NOT_BUG_TOKENS = [
  'not a bug',
  'not-a-bug',
  'not_a_bug',
  'not bug',
  'non-bug',
  'invalid',
  'working as designed',
  'by design',
  'as designed',
  '오탐',
  '이슈아님',
  '이슈 아님',
  '정상동작',
  '정상 동작',
  '정상 케이스',
  '정상케이스',
  '정상',
  '설계사양',
  '기획사양',
  '사양',
  '스펙',
  '단순문의',
  '문의',
  '질의',
  '반려',
];
const NOT_BUG_NEGATIONS = ['비정상', '정상아님', '정상 아님', '정상화'];

const UNREP_TOKENS = [
  'cannot reproduce',
  "can't reproduce",
  'unreproducible',
  'obsolete',
  'incomplete',
  'declined',
  '재현불가',
  '재현 불가',
  '재현안됨',
  '재현 안됨',
  '미재현',
  '미수정',
  '수정안함',
  '수정 안함',
  '수정불가',
  '수정 불가',
  '취소',
  '폐기',
  '정보부족',
  '정보 부족',
];

const DEFERRED_VALID_TOKENS = ['deferred', '추후수정', '추후 수정'];

const AMBIGUOUS_WONT_DO_TOKENS = [
  "won't do",
  'wont do',
  'wontdo',
  "won't fix",
  'wont fix',
  'wontfix',
  '보류',
];

const CLOSED_STATUS_TOKENS = [
  'closed',
  'done',
  'resolved',
  'verified',
  'completed',
  '종료',
  '종료됨',
  '완료',
  '해결됨',
  '배포완료',
  '검증완료',
];
const CLOSED_NEGATIONS = ['미완료', '미해결', 'not done', 'undone', 'incomplete', 'not resolved'];

const OPEN_STATUS_TOKENS = [
  'open',
  'to do',
  'todo',
  'backlog',
  'in progress',
  'in review',
  'reopened',
  'waiting',
  'new',
  '진행중',
  '진행 중',
  '확인중',
  '확인 중',
  '검토중',
  '검토 중',
  '접수',
  '신규',
  '대기',
  '재오픈',
];

const FIXED_RES_TOKENS = [
  'fixed',
  'done',
  'resolved',
  'completed',
  'deferred',
  '추후수정',
  '추후 수정',
  '수정완료',
  '수정 완료',
  '조치완료',
  '조치 완료',
  '해결됨',
  '배포완료',
  '배포 완료',
  '반영완료',
  '반영 완료',
  '패치완료',
  '패치 완료',
  '결함수정',
  '결함 수정',
  '수정',
];
const FIXED_NEGATIONS = [
  '미수정',
  '수정안함',
  '수정 안함',
  '수정불가',
  '수정 불가',
  '수정취소',
  '수정 취소',
  '수정대기',
  '수정 대기',
  '수정중',
  '수정 중',
  '수정전',
  '수정 전',
  '미완료',
  '미해결',
  'not fixed',
  'unfixed',
  'not done',
  'undone',
  'unresolved',
];

// Values that Jira exports as an unresolved/blank resolution
const EMPTY_EQUIV_RES_SET = new Set([
  '',
  'unresolved',
  'none',
  'null',
  'nil',
  'n/a',
  'na',
  '-',
  '--',
  '—',
  '없음',
  '미정',
  '미해결',
]);

// Short/ambiguous tokens that must match as an exact string or whole segment, never as a bare substring
const BOUNDARY_ONLY_TOKENS = new Set([
  'dup',
  'new',
  'done',
  '정상',
  '사양',
  '문의',
  '질의',
  '취소',
  '반려',
  '보류',
  '접수',
  '신규',
  '대기',
  '완료',
  '수정',
]);

function splitSegments(norm: string): string[] {
  return norm
    .split(/[\s/,;|[\]()]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function includesAnyToken(
  norm: string,
  tokens: string[],
  negations: string[] = []
): boolean {
  if (!norm) return false;
  if (negations.some((neg) => norm === neg || norm.includes(neg))) return false;
  const segments = splitSegments(norm);
  return tokens.some((t) => {
    if (norm === t) return true;
    if (BOUNDARY_ONLY_TOKENS.has(t)) {
      return segments.includes(t);
    }
    return norm.includes(t);
  });
}

function isExactOrContainsFalse(normVals: string[]): 'duplicate' | 'not_bug' | 'unreproducible' | null {
  if (normVals.some((nv) => includesAnyToken(nv, DUP_TOKENS, DUP_NEGATIONS))) return 'duplicate';
  if (normVals.some((nv) => includesAnyToken(nv, NOT_BUG_TOKENS, NOT_BUG_NEGATIONS))) return 'not_bug';
  if (normVals.some((nv) => includesAnyToken(nv, UNREP_TOKENS))) return 'unreproducible';
  return null;
}

/**
 * STRICT, CONSERVATIVE Auto-Classifier!
 * Philosophy (matches real QA discipline):
 *  0) If `role:status` is part of criteria, unknown/empty Status (e.g. `ㅋㅋ`, `fixed`) -> 확인 필요
 *  0-1) If `role:resolution` is part of criteria, unknown non-empty Resolution (e.g. `ㅎㅇ`) -> 확인 필요
 *  1) Clear false signals (`Duplicate`, `Not a Bug`, `Cannot Reproduce`, etc.) -> 가성
 *  1-0) `Deferred` (추후 수정) -> 진성
 *  1-1) Ambiguous `Won't Do` / `Won't Fix` / `보류` -> 확인 필요
 *  2) Clear `Closed/Done` AND clear `Fixed/수정완료/해결됨` (checked on Resolution/non-status field!) -> 진성
 *  3) Plain `Closed` with EMPTY/Unresolved resolution -> 확인 필요
 *  4) `Open / In Progress` with NON-EMPTY resolution (except `Deferred`) -> 확인 필요
 *  5) Plain `Open / In Progress` with EMPTY/Unresolved resolution -> 오픈이슈
 *  6) Any unknown/unrecognized value -> 확인 필요
 */
export function suggestStrictVerdict(
  fields: string[],
  displayValues: string[],
  statusVal: string,
  resolutionVal: string
): { verdict: IssueCategory; needsReview: boolean; reviewReason?: string } {
  const normStatus = normalizeText(statusVal);
  const normRes = normalizeText(resolutionVal);
  const statusIsClosed = includesAnyToken(normStatus, CLOSED_STATUS_TOKENS, CLOSED_NEGATIONS);
  const statusIsOpen = includesAnyToken(normStatus, OPEN_STATUS_TOKENS);
  const statusIsDeferred = includesAnyToken(normStatus, DEFERRED_VALID_TOKENS);
  const statusIsRecognized = statusIsClosed || statusIsOpen || statusIsDeferred;

  const resIsEmpty = EMPTY_EQUIV_RES_SET.has(normRes);
  const resIsFalse = isExactOrContainsFalse([normRes]);
  const resIsFixed = includesAnyToken(normRes, FIXED_RES_TOKENS, FIXED_NEGATIONS);
  const resIsDeferred = includesAnyToken(normRes, DEFERRED_VALID_TOKENS);
  const resIsAmbiguous = includesAnyToken(normRes, AMBIGUOUS_WONT_DO_TOKENS);
  const resIsRecognized =
    resIsEmpty || resIsFalse !== null || resIsFixed || resIsDeferred || resIsAmbiguous;

  const normVals = displayValues.map((v, idx) => {
    if (v === EMPTY_VALUE_LABEL) return '';
    const nv = normalizeText(v);
    if (fields[idx] === 'role:resolution' && EMPTY_EQUIV_RES_SET.has(nv)) return '';
    return nv;
  });

  if (fields.length === 1 && fields[0] === 'role:resolution' && resIsEmpty) {
    if (statusIsOpen) {
      return { verdict: 'pending', needsReview: false };
    }
    if (statusVal && !statusIsClosed) {
      return {
        verdict: 'review',
        needsReview: true,
        reviewReason: `상태(${statusVal})가 진행 중이거나 미확정 상태인데 해결책이 미해결(Unresolved) 상태입니다.`,
      };
    }
  }
  const nonStatusNormVals = fields
    .map((f, idx) => ({ f, nv: normVals[idx] ?? '' }))
    .filter((x) => x.f !== 'role:status')
    .map((x) => x.nv);
  const allEmpty = normVals.every((v) => v === '');

  const hasStatusInFields = fields.includes('role:status');
  const hasResInFields = fields.includes('role:resolution');

  // 0) If Status is part of selected criteria, an empty or unrecognized Status (e.g. "ㅋㅋ", "fixed") -> 확인 필요
  if (hasStatusInFields && !statusIsRecognized) {
    return {
      verdict: 'review',
      needsReview: true,
      reviewReason: normStatus
        ? `상태 값(${statusVal})이 알려진 종료/진행 상태 목록에 없어 수동 확인이 필요합니다.`
        : '상태 값이 비어 있어 수동 확인이 필요합니다.',
    };
  }

  // 0-1) If Resolution is part of selected criteria and non-empty, unrecognized values (e.g. "ㅎㅇ") -> 확인 필요
  if (hasResInFields && !resIsEmpty && !resIsRecognized) {
    return {
      verdict: 'review',
      needsReview: true,
      reviewReason: `해결책 값(${resolutionVal})이 알려진 진성/가성 기준 목록에 없어 수동 확인이 필요합니다.`,
    };
  }

  // 1) Explicit false values inside selected fields (only after validating Status & Resolution recognition!)
  const falseHit = isExactOrContainsFalse(normVals);
  if (falseHit) {
    if (statusIsOpen) {
      return {
        verdict: 'review',
        needsReview: true,
        reviewReason: `아직 미종료 상태(${statusVal})인데 가성 값(${resolutionVal || displayValues.join(', ')})이 입력되어 있어 확인이 필요합니다.`,
      };
    }
    return { verdict: falseHit, needsReview: false };
  }

  // 1-0) Deferred (추후 수정) -> 진성 이슈
  if (
    statusIsDeferred ||
    resIsDeferred ||
    (!hasStatusInFields && nonStatusNormVals.some((nv) => includesAnyToken(nv, DEFERRED_VALID_TOKENS)))
  ) {
    return { verdict: 'valid', needsReview: false };
  }

  // Detect anomalous Status + Resolution sets regardless of chosen fields
  if (statusVal || resolutionVal) {
    if (statusIsClosed && resIsEmpty) {
      return {
        verdict: 'review',
        needsReview: true,
        reviewReason: '단순 종료(Closed)만 되어 있고 해결책 값이 비어 있어 수동 확인이 필요합니다.',
      };
    }
    if (statusIsOpen && !resIsEmpty) {
      return {
        verdict: 'review',
        needsReview: true,
        reviewReason: `아직 미종료 상태(${statusVal})인데 해결책(${resolutionVal})이 적혀 있습니다.`,
      };
    }
  }

  // 1-1) Won't Do / Won't Fix / 보류 -> 확인 필요
  if (normVals.some((nv) => includesAnyToken(nv, AMBIGUOUS_WONT_DO_TOKENS))) {
    return {
      verdict: 'review',
      needsReview: true,
      reviewReason: "Won't Do / Won't Fix 등은 실제 버그(진성)인지 이슈아님·폐기(가성)인지 직접 확인해 주세요.",
    };
  }

  // 2) Both Status & Resolution included -> require Closed + Fixed for 진성!
  if (hasStatusInFields && hasResInFields) {
    if (statusIsClosed && resIsFixed) {
      return { verdict: 'valid', needsReview: false };
    }
    if (statusIsOpen && resIsEmpty) {
      return { verdict: 'pending', needsReview: false };
    }
    return {
      verdict: 'review',
      needsReview: true,
      reviewReason: allEmpty
        ? '선택한 열의 값이 모두 비어 있습니다.'
        : '명확한 진성/가성 기준에 해당하지 않는 조합입니다.',
    };
  }

  // 3) Resolution-like or custom non-status field selected (NEVER check FIXED_RES_TOKENS on role:status!)
  if (nonStatusNormVals.some((nv) => includesAnyToken(nv, FIXED_RES_TOKENS, FIXED_NEGATIONS))) {
    if (statusIsOpen) {
      return {
        verdict: 'review',
        needsReview: true,
        reviewReason: `해결됨 값이 있으나 상태가 미종료(${statusVal})입니다.`,
      };
    }
    return { verdict: 'valid', needsReview: false };
  }

  // 4) Only Status selected (or Status + non-resolution column without valid/false hit)
  if (hasStatusInFields) {
    if (statusIsOpen) return { verdict: 'pending', needsReview: false };
    if (statusIsClosed) {
      return {
        verdict: 'review',
        needsReview: true,
        reviewReason: '종료 상태만으로는 진성/가성을 단정할 수 없어 수동 확인이 필요합니다.',
      };
    }
  }

  // 5) Open row with empty selected custom values -> pending
  if (statusIsOpen && allEmpty) {
    return { verdict: 'pending', needsReview: false };
  }

  return {
    verdict: 'review',
    needsReview: true,
    reviewReason: allEmpty
      ? '선택한 열이 비어 있습니다. 직접 판정하거나 다른 열을 선택하세요.'
      : '자동 분류 목록에 없는 값입니다. 직접 선택해 주세요.',
  };
}

function buildMonthRange(from: string, to: string): string[] {
  if (!from || !to || from > to) return [];
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  const out: string[] = [];
  let y = fy;
  let m = fm;
  let guard = 0;
  while ((y < ty || (y === ty && m <= tm)) && guard < 120) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m === 13) {
      m = 1;
      y++;
    }
    guard++;
  }
  return out;
}

function formatCriteriaLabel(criteria: ServiceCriteria, isOverride: boolean): string {
  const prefix = isOverride ? '별도' : '공통';
  if (criteria.mode === 'waterfall') {
    const f = criteria.falseFields.map(getFieldLabel).join('+');
    const v = criteria.validFields.map(getFieldLabel).join('+');
    return criteria.waterfallOrder === 'false_first'
      ? `${prefix} · 2단계 (가성:${f || '-'} → 진성:${v || '-'})`
      : `${prefix} · 2단계 (진성:${v || '-'} → 가성:${f || '-'})`;
  }
  const cols = criteria.comboFields.map(getFieldLabel).join(' + ');
  return `${prefix} · ${cols || '미설정'}`;
}

function buildComboGroupsForIssues(
  targetIssues: AnalyzedIssue[],
  fields: string[],
  verdictMap: Record<string, IssueCategory>,
  totalDenominator: number,
  stepKind?: 'false' | 'valid',
  step2IssueOverrides: Record<string, IssueCategory> = {}
): ComboGroup[] {
  if (fields.length === 0) return [];
  const fieldLabels = fields.map(getFieldLabel);
  const map = new Map<
    string,
    {
      displayValues: string[];
      count: number;
      issues: AnalyzedIssue[];
      services: Map<string, number>;
      sampleKeys: string[];
    }
  >();

  for (const it of targetIssues) {
    const rawVals = fields.map((f) => getIssueFieldValue(it, f));
    const displayVals = rawVals.map((v) => v.trim() || EMPTY_VALUE_LABEL);
    const sig = buildComboSignature(rawVals);
    let entry = map.get(sig);
    if (!entry) {
      entry = {
        displayValues: displayVals,
        count: 0,
        issues: [],
        services: new Map(),
        sampleKeys: [],
      };
      map.set(sig, entry);
    }
    entry.count++;
    entry.issues.push(it);
    entry.services.set(it.service, (entry.services.get(it.service) || 0) + 1);
    entry.sampleKeys.push(it.key);
  }

  return [...map.entries()]
    .map(([signature, e]) => {
      const explicit = verdictMap[signature];
      const isAuto = explicit === undefined;
      let verdict: IssueCategory;
      let needsReview = false;
      let reviewReason: string | undefined;

      const verdictCounts: Partial<Record<IssueCategory, number>> = {};
      let individualOverrideCount = 0;

      const groupItems: ComboGroupIssueItem[] = e.issues.map((it) => {
        const rawGroupVerdict = it.groupCategory ?? it.autoCategory;
        const groupVerdict: IssueCategory =
          stepKind === undefined && explicit !== undefined ? explicit : rawGroupVerdict;
        const ov = step2IssueOverrides[it.uid];
        const isIndividuallyOverridden = ov !== undefined;
        const effVerdict = isIndividuallyOverridden ? ov : groupVerdict;
        if (isIndividuallyOverridden) individualOverrideCount++;
        verdictCounts[effVerdict] = (verdictCounts[effVerdict] || 0) + 1;
        return {
          uid: it.uid,
          key: it.key,
          service: it.service,
          summary: it.summary,
          status: it.status,
          resolution: it.resolution,
          reporter: it.reporter,
          assignee: it.assignee,
          groupVerdict,
          verdict: effVerdict,
          isIndividuallyOverridden,
          needsReviewFlag: effVerdict === 'review',
          reviewReason: effVerdict === 'review' ? it.reviewReason : undefined,
        };
      });

      const reviewCount = verdictCounts.review ?? 0;

      if (explicit !== undefined) {
        verdict = explicit;
        needsReview = stepKind === 'false' ? explicit === 'review' : reviewCount > 0;
      } else {
        const tally = new Map<IssueCategory, number>();
        for (const it of e.issues) {
          const baseCat = it.groupCategory ?? it.autoCategory;
          const cat =
            stepKind === 'false'
              ? baseCat === 'duplicate' || baseCat === 'not_bug' || baseCat === 'unreproducible'
                ? baseCat
                : 'pending'
              : baseCat;
          tally.set(cat, (tally.get(cat) || 0) + 1);
        }

        if (stepKind === 'false') {
          let maxCat: IssueCategory = 'pending';
          let maxN = -1;
          for (const [c, n] of tally.entries()) {
            if (n > maxN) {
              maxN = n;
              maxCat = c;
            }
          }
          verdict = maxCat;
          needsReview = false;
        } else if (tally.size === 1) {
          const onlyCat = [...tally.keys()][0];
          verdict = onlyCat;
          needsReview = reviewCount > 0;
        } else {
          if (reviewCount > 0) {
            verdict = 'review';
            needsReview = true;
            const parts = [...tally.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([c, n]) => `${CATEGORY_META[c]?.shortLabel || c} ${n}건`)
              .join(', ');
            reviewReason = `같은 값이어도 상태 등에 따라 판정이 갈립니다 (${parts})`;
          } else {
            // All mixed items resolved individually without remaining 'review'
            let maxCat: IssueCategory = 'valid';
            let maxN = -1;
            for (const [c, n] of Object.entries(verdictCounts) as Array<[IssueCategory, number]>) {
              if (n > maxN) {
                maxN = n;
                maxCat = c;
              }
            }
            verdict = maxCat;
            needsReview = false;
          }
        }
      }

      return {
        signature,
        displayValues: e.displayValues,
        fieldLabels,
        count: e.count,
        percent: totalDenominator > 0 ? Math.round((e.count / totalDenominator) * 1000) / 10 : 0,
        verdict,
        isAutoSuggested: isAuto,
        needsReview,
        reviewReason,
        servicesBreakdown: [...e.services.entries()]
          .map(([service, count]) => ({ service, count }))
          .sort((a, b) => b.count - a.count),
        sampleKeys: e.sampleKeys,
        warningKeys: groupItems.filter((item) => item.needsReviewFlag).map((item) => item.key),
        issues: groupItems,
        individualOverrideCount,
        reviewCount,
        verdictCounts,
      };
    })
    .sort((a, b) => b.count - a.count);
}

function createEmptyMetric(service: string, servicePrefix: string, month?: string) {
  return {
    service,
    servicePrefix,
    criteriaLabel: '',
    isCustomCriteria: false,
    roundCount: 0,
    ...(month ? { month } : {}),
    total: 0,
    valid: 0,
    falseTotal: 0,
    duplicate: 0,
    not_bug: 0,
    unreproducible: 0,
    review: 0,
    pending: 0,
    validRate: 0,
    decidedValidRate: 0,
    falseRate: 0,
  };
}

function finalizeRates<
  T extends {
    total: number;
    valid: number;
    duplicate: number;
    not_bug: number;
    unreproducible: number;
    falseTotal: number;
    validRate: number;
    decidedValidRate: number;
    falseRate: number;
  },
>(m: T): T {
  m.falseTotal = m.duplicate + m.not_bug + m.unreproducible;
  m.validRate = m.total > 0 ? Math.round((m.valid / m.total) * 1000) / 10 : 0;
  const decided = m.valid + m.falseTotal;
  m.decidedValidRate = decided > 0 ? Math.round((m.valid / decided) * 1000) / 10 : 0;
  m.falseRate = m.total > 0 ? Math.round((m.falseTotal / m.total) * 1000) / 10 : 0;
  return m;
}

export interface RunAnalysisOptions {
  datasets: ParsedDataset[];
  serviceGroupMode: ServiceGroupMode;
  prefixNames: Record<string, string>;
  criteriaState: CriteriaState;
  fromMonth: string;
  toMonth: string;
  dateBasis: DateBasis;
  overrides: Record<string, IssueCategory>;
  roundConfig?: RoundConfig;
}

/**
 * Evaluates a single issue against a ServiceCriteria (combo OR 2-step waterfall).
 * Mutually exclusive by mathematical construction: every issue lands in exactly one bucket.
 */
function classifyIssueWithCriteria(
  issue: AnalyzedIssue,
  criteria: ServiceCriteria,
  availableFieldSet: Set<string>,
  isOverride: boolean
): {
  category: IssueCategory;
  trace: string;
  needsReview: boolean;
  reviewReason?: string;
} {
  const filterValid = (fields: string[]) => fields.filter((f) => availableFieldSet.has(f));

  if (criteria.mode === 'waterfall') {
    const fFields = filterValid(criteria.falseFields);
    const vFields = filterValid(criteria.validFields);

    const runFalseStep = (): {
      hit: boolean;
      cat?: IssueCategory;
      trace?: string;
    } => {
      if (!fFields.length) return { hit: false };
      const rawVals = fFields.map((f) => getIssueFieldValue(issue, f));
      const disp = rawVals.map((v) => v.trim() || EMPTY_VALUE_LABEL);
      const sig = buildComboSignature(rawVals);
      const explicit = criteria.falseVerdicts[sig];
      const sug = suggestStrictVerdict(fFields, disp, issue.status, issue.resolution);
      const cat: IssueCategory =
        explicit !== undefined
          ? explicit
          : sug.verdict === 'duplicate' ||
              sug.verdict === 'not_bug' ||
              sug.verdict === 'unreproducible'
            ? sug.verdict
            : 'pending';
      if (cat === 'duplicate' || cat === 'not_bug' || cat === 'unreproducible') {
        return {
          hit: true,
          cat,
          trace: `가성 단계(${fFields.map(getFieldLabel).join('+')}): ${disp.join(' + ')}`,
        };
      }
      return { hit: false };
    };

    const runValidStep = (): {
      hit: boolean;
      cat?: IssueCategory;
      trace?: string;
      needsReview?: boolean;
      reviewReason?: string;
    } => {
      if (!vFields.length) return { hit: false };
      const rawVals = vFields.map((f) => getIssueFieldValue(issue, f));
      const disp = rawVals.map((v) => v.trim() || EMPTY_VALUE_LABEL);
      const sig = buildComboSignature(rawVals);
      const explicit = criteria.validVerdicts[sig];
      const sug = suggestStrictVerdict(vFields, disp, issue.status, issue.resolution);
      const cat: IssueCategory =
        explicit !== undefined ? explicit : sug.verdict;
      if (cat === 'valid' || cat === 'duplicate' || cat === 'not_bug' || cat === 'unreproducible') {
        return {
          hit: true,
          cat,
          trace: `진성 단계(${vFields.map(getFieldLabel).join('+')}): ${disp.join(' + ')}`,
        };
      }
      return {
        hit: false,
        cat,
        trace: `잔여(${vFields.map(getFieldLabel).join('+')}): ${disp.join(' + ')}`,
        needsReview: explicit === undefined ? sug.needsReview || cat === 'review' : cat === 'review',
        reviewReason: sug.reviewReason,
      };
    };

    if (criteria.waterfallOrder === 'false_first') {
      const s1 = runFalseStep();
      if (s1.hit && s1.cat) {
        return { category: s1.cat, trace: `1단계 ${s1.trace}`, needsReview: false };
      }
      const s2 = runValidStep();
      if (s2.hit && s2.cat) {
        return { category: s2.cat, trace: `2단계 ${s2.trace}`, needsReview: false };
      }
      const fallbackCat = s2.cat === 'pending' ? 'pending' : 'review';
      return {
        category: fallbackCat,
        trace: s2.trace ? `2단계 ${s2.trace}` : `${isOverride ? '별도' : '공통'} 기준 미지정`,
        needsReview: fallbackCat === 'review',
        reviewReason: s2.reviewReason || '1·2단계 모두에서 진성/가성으로 확정되지 않았습니다.',
      };
    } else {
      const s1 = runValidStep();
      if (s1.hit && s1.cat === 'valid') {
        return { category: 'valid', trace: `1단계 ${s1.trace}`, needsReview: false };
      }
      const s2 = runFalseStep();
      if (s2.hit && s2.cat) {
        return { category: s2.cat, trace: `2단계 ${s2.trace}`, needsReview: false };
      }
      const fallbackCat = s1.cat === 'pending' ? 'pending' : 'review';
      return {
        category: fallbackCat,
        trace: s1.trace ? `2단계 ${s1.trace}` : `${isOverride ? '별도' : '공통'} 기준 미지정`,
        needsReview: fallbackCat === 'review',
        reviewReason: s1.reviewReason || '1·2단계 모두에서 확정되지 않았습니다.',
      };
    }
  }

  // Standard single-matrix Combo mode
  const cFields = filterValid(criteria.comboFields);
  if (!cFields.length) {
    return {
      category: 'review',
      trace: '대표 기준 열이 아직 선택되지 않았습니다.',
      needsReview: true,
      reviewReason: '대표 기준 열을 선택해 주세요.',
    };
  }
  const rawVals = cFields.map((f) => getIssueFieldValue(issue, f));
  const disp = rawVals.map((v) => v.trim() || EMPTY_VALUE_LABEL);
  const sig = buildComboSignature(rawVals);
  const explicit = criteria.comboVerdicts[sig];
  const sug = suggestStrictVerdict(cFields, disp, issue.status, issue.resolution);
  const cat = explicit !== undefined ? explicit : sug.verdict;
  const isRev = cat === 'review';
  return {
    category: cat,
    trace: `${explicit !== undefined ? '직접지정' : '자동제안'} · ${disp.join(' + ')}`,
    needsReview: isRev,
    reviewReason: isRev ? sug.reviewReason || '확인 필요로 지정된 조합입니다.' : undefined,
  };
}

export function runAnalysis(opts: RunAnalysisOptions): AnalysisResult {
  const {
    datasets,
    serviceGroupMode,
    prefixNames,
    criteriaState,
    fromMonth,
    toMonth,
    dateBasis,
    overrides,
    roundConfig,
  } = opts;
  const effectiveRoundConfig = roundConfig || createDefaultRoundConfig();

  const warnings: DataWarning[] = [];
  const allIssuesUnfiltered: AnalyzedIssue[] = [];
  const seenIntra = new Set<string>();
  const seenServiceKey = new Map<string, { datasetId: string; fileLabel: string; rowNum: number }>();
  const keyToServices = new Map<string, Set<string>>();
  const prefixCountMap = new Map<string, number>();
  const MULTI_VALUE_ROLES = new Set<ColumnRole>(['labels', 'component', 'linkedIssues']);

  // 1. Parse rows first (without final classification yet)
  for (const ds of datasets) {
    if (!ds.rows.length) continue;
    const dsLabel = ds.serviceName.trim() || '통합 데이터';
    const dsFileLabel = ds.sourceFileName?.trim() || dsLabel;
    const dsDateOrder: DateOrder = ds.dateOrder || 'MDY';
    const orderLabel = dsDateOrder === 'DMY' ? '일/월' : '월/일';
    const map = ds.mapping;
    let ambiguousCount = 0;
    let mixedOrderCount = 0;

    if (map.key === undefined) {
      warnings.push({
        id: `warn-map-key-${ds.id}`,
        severity: 'error',
        type: 'unmapped_required',
        service: dsLabel,
        message: `"${dsLabel}"의 이슈 Key 열이 매핑되지 않았습니다.`,
      });
      continue;
    }

    const multiRoleIndices: Partial<Record<ColumnRole, number[]>> = {};
    for (const role of MULTI_VALUE_ROLES) {
      const idx = map[role];
      if (idx === undefined) continue;
      const targetHeader = normalizeText(ds.headers[idx] || '');
      const indices: number[] = [];
      ds.headers.forEach((h, i) => {
        if (normalizeText(h) === targetHeader) indices.push(i);
      });
      if (!indices.includes(idx)) indices.unshift(idx);
      multiRoleIndices[role] = indices;
    }

    const pick = (row: string[], role: ColumnRole) => {
      if (MULTI_VALUE_ROLES.has(role)) {
        const indices = multiRoleIndices[role];
        if (!indices || indices.length === 0) return '';
        const seenVals = new Set<string>();
        const out: string[] = [];
        for (const i of indices) {
          const val = (row[i] ?? '').trim();
          if (!val) continue;
          const nv = normalizeText(val);
          if (seenVals.has(nv)) continue;
          seenVals.add(nv);
          out.push(val);
        }
        return out.join(', ');
      }
      const idx = map[role];
      if (idx === undefined) return '';
      return (row[idx] ?? '').trim();
    };

    ds.rows.forEach((row, rOffset) => {
      if (!row.some((c) => c.trim() !== '')) return;
      const rowNum = ds.headerRow + 2 + rOffset;
      const key = pick(row, 'key');
      if (!key) {
        warnings.push({
          id: `warn-nokey-${ds.id}-${rowNum}`,
          severity: 'warning',
          type: 'missing_key',
          service: dsLabel,
          rowNumber: rowNum,
          message: `${rowNum}행: 이슈 Key가 비어 있어 제외했습니다.`,
        });
        return;
      }

      const prefix = extractKeyPrefix(key);
      const serviceName =
        serviceGroupMode === 'key_prefix'
          ? prefixNames[prefix]?.trim() || prefix
          : dsLabel;

      const uid = `${ds.id}::${key}`;
      if (seenIntra.has(uid)) {
        warnings.push({
          id: `warn-dup-intra-${ds.id}-${rowNum}-${key}`,
          severity: 'warning',
          type: 'duplicate_key_intra',
          service: serviceName,
          key,
          rowNumber: rowNum,
          message: `동일 이슈 Key(${key}) 중복 행(${rowNum}행)은 첫 행만 유지했습니다.`,
        });
        return;
      }

      const dedupKey = `${serviceName}::${key}`;
      const prevLoaded = seenServiceKey.get(dedupKey);
      if (prevLoaded) {
        warnings.push({
          id: `warn-dup-file-${ds.id}-${rowNum}-${key}`,
          severity: 'warning',
          type: 'duplicate_key_cross',
          service: serviceName,
          key,
          rowNumber: rowNum,
          message: `${dsFileLabel} ${rowNum}행: 동일 이슈 Key(${key})가 이전 파일(${prevLoaded.fileLabel} ${prevLoaded.rowNum}행)과 중복되어 건너뛰었습니다.`,
        });
        return;
      }

      seenIntra.add(uid);
      seenServiceKey.set(dedupKey, { datasetId: ds.id, fileLabel: dsFileLabel, rowNum });
      prefixCountMap.set(prefix, (prefixCountMap.get(prefix) || 0) + 1);

      if (!keyToServices.has(key)) keyToServices.set(key, new Set());
      keyToServices.get(key)!.add(serviceName);

      const createdRaw = pick(row, 'created');
      const updatedRaw = pick(row, 'updated');
      const resolvedRaw = pick(row, 'resolved');

      let dateUsedRaw = '';
      if (dateBasis === 'resolved') dateUsedRaw = resolvedRaw || updatedRaw || createdRaw;
      else if (dateBasis === 'updated') dateUsedRaw = updatedRaw || createdRaw;
      else dateUsedRaw = createdRaw || updatedRaw || resolvedRaw;

      const parts = parseDateParts(dateUsedRaw, dsDateOrder);
      if (parts?.wasAmbiguous) ambiguousCount++;
      if (parts?.swappedFromOrder) mixedOrderCount++;
      const month = parts ? `${parts.y}-${String(parts.m).padStart(2, '0')}` : '';
      const day =
        parts && parts.d !== null
          ? `${parts.y}-${String(parts.m).padStart(2, '0')}-${String(parts.d).padStart(2, '0')}`
          : '';
      if (!month) {
        warnings.push({
          id: `warn-date-${ds.id}-${key}`,
          severity: 'warning',
          type: 'invalid_date',
          service: serviceName,
          key,
          rowNumber: rowNum,
          message: `${serviceName} (${key}): 날짜("${dateUsedRaw || '빈값'}")를 해석할 수 없어 제외됩니다.`,
        });
      }

      const rawRow: Record<string, string> = {};
      const rawRowSeen: Record<string, Set<string>> = {};
      ds.headers.forEach((h, i) => {
        const val = (row[i] ?? '').trim();
        if (!val) {
          if (!(h in rawRow)) rawRow[h] = '';
          return;
        }
        if (!rawRowSeen[h]) {
          rawRowSeen[h] = new Set<string>();
          rawRow[h] = val;
          rawRowSeen[h].add(normalizeText(val));
        } else {
          const nv = normalizeText(val);
          if (!rawRowSeen[h].has(nv)) {
            rawRowSeen[h].add(nv);
            rawRow[h] = rawRow[h] ? `${rawRow[h]}, ${val}` : val;
          }
        }
      });

      allIssuesUnfiltered.push({
        uid,
        service: serviceName,
        servicePrefix: prefix,
        key,
        summary: pick(row, 'summary'),
        status: pick(row, 'status'),
        resolution: pick(row, 'resolution'),
        issueType: pick(row, 'issueType'),
        labels: pick(row, 'labels'),
        priority: pick(row, 'priority'),
        component: pick(row, 'component'),
        reporter:
          pick(row, 'reporter') ||
          Object.entries(rawRow).find(
            ([k, v]) =>
              REPORTER_RAW_ALIASES.has(k.trim().toLowerCase().replace(/\s+/g, ' ')) &&
              Boolean(v && v.trim())
          )?.[1]?.trim() ||
          '',
        assignee: pick(row, 'assignee'),
        linkedIssues: pick(row, 'linkedIssues'),
        createdRaw,
        updatedRaw,
        resolvedRaw,
        dateUsedRaw,
        dateOrder: dsDateOrder,
        day,
        month,
        roundId: '',
        roundName: '',
        roundPeriod: '',
        criteriaLabel: '',
        decisionTrace: '',
        needsReviewFlag: false,
        category: 'pending',
        autoCategory: 'pending',
        isOverridden: false,
        rawRow,
      });
    });

    if (ambiguousCount > 0) {
      warnings.push({
        id: `warn-ambig-date-${ds.id}`,
        severity: 'warning',
        type: 'ambiguous_date',
        service: dsLabel,
        message: `${dsFileLabel}: 모호한 날짜 ${ambiguousCount}건을 ${orderLabel} 순서로 해석했습니다.`,
      });
    }
    if (mixedOrderCount > 0) {
      warnings.push({
        id: `warn-mixed-date-${ds.id}`,
        severity: 'warning',
        type: 'mixed_date_order',
        service: dsLabel,
        message: `${dsFileLabel}: 선택한 ${orderLabel} 순서와 반대 순서로만 해석 가능한 날짜 ${mixedOrderCount}건이 섞여 있어 자동으로 보정했습니다.`,
      });
    }
  }

  // Build available field options with REAL fill % and unique count
  const mappedRoles = new Set<ColumnRole>();
  const customHeaders = new Set<string>();
  datasets.forEach((ds) => {
    (Object.keys(ds.mapping) as ColumnRole[]).forEach((r) => {
      if (ds.mapping[r] !== undefined && r !== 'key') mappedRoles.add(r);
    });
    ds.headers.forEach((h) => customHeaders.add(h));
  });

  const calcStats = (field: string) => {
    const total = allIssuesUnfiltered.length;
    if (!total) return { fillPercent: 0, uniqueCount: 0 };
    let filled = 0;
    const uniq = new Set<string>();
    for (const it of allIssuesUnfiltered) {
      const v = getIssueFieldValue(it, field).trim();
      if (v) {
        filled++;
        uniq.add(normalizeText(v));
      }
    }
    return {
      fillPercent: Math.round((filled / total) * 100),
      uniqueCount: uniq.size,
    };
  };

  const roleLabelsAlreadyCovered = new Set<string>();
  const roleOptions: FieldOption[] = ROLE_META.filter(
    (r) => mappedRoles.has(r.role) && r.role !== 'key'
  ).map((r) => {
    const val = `role:${r.role}`;
    const st = calcStats(val);
    roleLabelsAlreadyCovered.add(normalizeText(r.label.split(' (')[0]));
    return {
      value: val,
      label: r.label.split(' (')[0],
      group: 'role',
      fillPercent: st.fillPercent,
      uniqueCount: st.uniqueCount,
    };
  });

  // Add raw custom headers (skip obvious exact duplicates of mapped role headers to keep selector clean)
  const mappedColIndices = new Set<number>();
  datasets.forEach((ds) => {
    (Object.entries(ds.mapping) as Array<[ColumnRole, number | undefined]>).forEach(([, idx]) => {
      if (typeof idx === 'number') mappedColIndices.add(idx);
    });
  });

  const mappedHeaderNames = new Set<string>();
  datasets.forEach((ds) => {
    (Object.entries(ds.mapping) as Array<[ColumnRole, number | undefined]>).forEach(([role, idx]) => {
      if (typeof idx === 'number' && ds.headers[idx] && role !== 'key') {
        mappedHeaderNames.add(normalizeText(ds.headers[idx]));
      }
    });
  });
  // Also skip key column name itself
  datasets.forEach((ds) => {
    const kIdx = ds.mapping.key;
    if (typeof kIdx === 'number' && ds.headers[kIdx]) {
      mappedHeaderNames.add(normalizeText(ds.headers[kIdx]));
    }
  });

  const customOptions: FieldOption[] = [...customHeaders]
    .filter((h) => !mappedHeaderNames.has(normalizeText(h)))
    .map((h) => {
      const val = `col:${h}`;
      const st = calcStats(val);
      return {
        value: val,
        label: h,
        group: 'custom',
        fillPercent: st.fillPercent,
        uniqueCount: st.uniqueCount,
      };
    });

  const availableFields: FieldOption[] = [...roleOptions, ...customOptions];
  const availableFieldSet = new Set(availableFields.map((f) => f.value));

  // Filter date range first
  const hasFrom = Boolean(fromMonth);
  const hasTo = Boolean(toMonth);
  const issues = allIssuesUnfiltered.filter((it) => {
    if (!it.month) return false;
    if (hasFrom && it.month < fromMonth) return false;
    if (hasTo && it.month > toMonth) return false;
    return true;
  });

  // Determine effective global fields (does NOT force status+resolution if user explicitly chose others!)
  const resolvedGlobalFields = criteriaState.global.comboFields.filter((f) =>
    availableFieldSet.has(f)
  );
  const effectiveGlobalCriteria: ServiceCriteria = {
    ...criteriaState.global,
    comboFields: resolvedGlobalFields,
  };

  // Discover prefixes & services
  const discoveredPrefixes: PrefixInfo[] = [...prefixCountMap.entries()]
    .map(([prefix, count]) => ({
      prefix,
      displayName: prefixNames[prefix]?.trim() || prefix,
      count,
    }))
    .sort((a, b) => b.count - a.count);

  const servicePrefixMap = new Map<string, string>();
  issues.forEach((i) => {
    if (!servicePrefixMap.has(i.service)) servicePrefixMap.set(i.service, i.servicePrefix);
  });
  const services = [...servicePrefixMap.keys()].sort((a, b) => a.localeCompare(b, 'ko'));

  // 2. Classify every issue with its effective criteria (override > global)
  const step2IssueOverrides = criteriaState.issueOverrides || {};
  for (const it of issues) {
    const svcOverride = criteriaState.overrides[it.service];
    const isOverride = Boolean(svcOverride);
    const activeCriteria = svcOverride || effectiveGlobalCriteria;
    it.criteriaLabel = formatCriteriaLabel(activeCriteria, isOverride);

    const res = classifyIssueWithCriteria(it, activeCriteria, availableFieldSet, isOverride);
    it.groupCategory = res.category;

    const step2Ov = step2IssueOverrides[it.uid];
    if (step2Ov !== undefined) {
      const traceBody = res.trace.includes('·')
        ? res.trace.split('·').slice(1).join('·').trim()
        : res.trace.replace(/^(1단계|2단계)\s*/, '');
      let step2Trace = `개별지정 · ${traceBody || it.key}`;
      if (activeCriteria.mode === 'waterfall') {
        const isStep1False =
          activeCriteria.waterfallOrder === 'false_first' &&
          (step2Ov === 'duplicate' || step2Ov === 'not_bug' || step2Ov === 'unreproducible');
        const isStep1Valid =
          activeCriteria.waterfallOrder === 'valid_first' && step2Ov === 'valid';
        const staysInStep1 =
          activeCriteria.waterfallOrder === 'false_first' ? isStep1False : isStep1Valid;
        step2Trace = `${staysInStep1 ? '1단계' : '2단계'} 개별지정 · ${traceBody || it.key}`;
      }
      it.autoCategory = step2Ov;
      it.decisionTrace = step2Trace;
      it.needsReviewFlag = step2Ov === 'review';
      it.reviewReason =
        step2Ov === 'review'
          ? res.reviewReason || '개별 지정으로 확인 필요 상태입니다.'
          : undefined;
    } else {
      it.autoCategory = res.category;
      it.decisionTrace = res.trace;
      it.needsReviewFlag = res.needsReview;
      it.reviewReason = res.reviewReason;
    }

    const manual = overrides[it.uid];
    if (manual) {
      it.isOverridden = true;
      it.overrideCategory = manual;
      it.category = manual;
      it.needsReviewFlag = manual === 'review';
      it.reviewReason =
        manual === 'review'
          ? res.reviewReason || '수동으로 확인 필요로 지정되었습니다.'
          : undefined;
    } else {
      it.category = it.autoCategory;
    }
  }

  // 2.5. Cluster dates into QA rounds per service (excluding weekends & KR holidays)
  const roundMetrics: RoundMetric[] = [];
  const serviceRoundBundles: Record<string, ServiceRoundBundle> = {};

  for (const svc of services) {
    const svcIssues = issues.filter((i) => i.service === svc);
    const dayCounts = new Map<string, number>();
    for (const it of svcIssues) {
      const d = it.day || (it.month ? `${it.month}-01` : '');
      if (!d) continue;
      dayCounts.set(d, (dayCounts.get(d) || 0) + 1);
    }

    const {
      rounds,
      dateToRound,
      gapThresholdUsed,
      allDatePoints,
      isManualMode,
      manualWarnings,
      unassignedDates,
    } = clusterServiceDatesIntoRounds(svc, dayCounts, effectiveRoundConfig);

    const bucketMap = new Map<string, RoundMetric>();
    for (const r of rounds) {
      const periodLabel =
        r.startDate === r.endDate
          ? formatShortDate(r.startDate)
          : `${formatShortDate(r.startDate)} ~ ${formatShortDate(r.endDate)}`;
      const metric: RoundMetric = {
        roundId: r.roundId,
        service: svc,
        servicePrefix: servicePrefixMap.get(svc) || svc,
        name: r.name,
        autoName: r.autoName,
        month: r.month,
        sequenceInMonth: r.sequenceInMonth,
        startDate: r.startDate,
        endDate: r.endDate,
        periodLabel,
        businessDays: r.businessDays,
        criteriaLabel: formatCriteriaLabel(
          criteriaState.overrides[svc] || effectiveGlobalCriteria,
          Boolean(criteriaState.overrides[svc])
        ),
        total: 0,
        valid: 0,
        falseTotal: 0,
        duplicate: 0,
        not_bug: 0,
        unreproducible: 0,
        review: 0,
        pending: 0,
        validRate: 0,
        decidedValidRate: 0,
        falseRate: 0,
        datePoints: r.datePoints,
        isUnassigned: r.isUnassigned,
      };
      bucketMap.set(r.roundId, metric);
    }

    for (const it of svcIssues) {
      const d = it.day || (it.month ? `${it.month}-01` : '');
      const assigned = dateToRound.get(d);
      if (!assigned) continue;
      const rm = bucketMap.get(assigned.roundId);
      if (!rm) continue;
      it.roundId = rm.roundId;
      it.roundName = rm.name;
      it.roundPeriod = rm.periodLabel;
      rm.total++;
      rm[it.category]++;
    }

    const finalizedRounds = [...bucketMap.values()].map(finalizeRates);
    finalizedRounds.forEach((rm) => roundMetrics.push(rm));
    serviceRoundBundles[svc] = {
      service: svc,
      gapThresholdUsed,
      isCustomGap: effectiveRoundConfig.serviceGapDays[svc] !== undefined,
      isManualMode,
      manualWarnings,
      unassignedDates,
      rounds: finalizedRounds,
      allDatePoints,
    };
  }

  roundMetrics.sort((a, b) => {
    const cmp = a.startDate.localeCompare(b.startDate);
    if (cmp !== 0) return cmp;
    return a.service.localeCompare(b.service, 'ko');
  });

  // 3. Build per-service diagnoses (detect empty columns in global criteria -> gentle suggestion!)
  const globalCheckFields =
    effectiveGlobalCriteria.mode === 'waterfall'
      ? [...new Set([...effectiveGlobalCriteria.falseFields, ...effectiveGlobalCriteria.validFields])]
      : effectiveGlobalCriteria.comboFields;

  const serviceDiagnoses: ServiceDiagnosis[] = services.map((svc) => {
    const svcIssues = issues.filter((i) => i.service === svc);
    const isUsingOverride = Boolean(criteriaState.overrides[svc]);
    const activeCriteria = criteriaState.overrides[svc] || effectiveGlobalCriteria;
    const totalRows = svcIssues.length;

    const emptyColumnsInGlobal: ServiceDiagnosis['emptyColumnsInGlobal'] = [];
    for (const f of globalCheckFields) {
      if (!availableFieldSet.has(f)) continue;
      const emptyCount = svcIssues.filter((it) => !getIssueFieldValue(it, f).trim()).length;
      const emptyPercent = totalRows > 0 ? Math.round((emptyCount / totalRows) * 100) : 0;
      if (emptyPercent >= 65) {
        emptyColumnsInGlobal.push({ field: f, label: getFieldLabel(f), emptyPercent });
      }
    }

    const suggestedAltFields: ServiceDiagnosis['suggestedAltFields'] = [];
    if (emptyColumnsInGlobal.length > 0) {
      for (const opt of availableFields) {
        if (
          globalCheckFields.includes(opt.value) ||
          opt.value === 'role:summary' ||
          opt.value === 'role:created' ||
          opt.value === 'role:updated' ||
          opt.value === 'role:resolved' ||
          opt.value === 'role:reporter' ||
          opt.value === 'role:assignee'
        ) {
          continue;
        }
        const filled = svcIssues.filter((it) => getIssueFieldValue(it, opt.value).trim()).length;
        const fillPercent = totalRows > 0 ? Math.round((filled / totalRows) * 100) : 0;
        if (fillPercent >= 60 && opt.uniqueCount >= 2 && opt.uniqueCount <= 20) {
          suggestedAltFields.push({ field: opt.value, label: opt.label, fillPercent });
        }
      }
      suggestedAltFields.sort((a, b) => b.fillPercent - a.fillPercent);
    }

    const needsColumnCheck = !isUsingOverride && emptyColumnsInGlobal.length > 0;
    if (needsColumnCheck) {
      warnings.push({
        id: `warn-empty-col-${svc}`,
        severity: 'warning',
        type: 'service_empty_col',
        service: svc,
        message: `${svc} 서비스는 대표 열(${emptyColumnsInGlobal.map((e) => `${e.label} ${e.emptyPercent}% 빈값`).join(', ')})이 대부분 비어 있습니다. 별도 기준 설정을 권장합니다.`,
      });
    }

    return {
      service: svc,
      prefix: servicePrefixMap.get(svc) || svc,
      totalRows,
      isUsingOverride,
      criteriaLabel: formatCriteriaLabel(activeCriteria, isUsingOverride),
      emptyColumnsInGlobal,
      suggestedAltFields: suggestedAltFields.slice(0, 3),
      needsColumnCheck,
    };
  });

  // 4. Build Combo / Waterfall views for global & each service
  const buildViewFor = (targetIssues: AnalyzedIssue[], criteria: ServiceCriteria) => {
    if (criteria.mode === 'waterfall') {
      const fFields = criteria.falseFields.filter((f) => availableFieldSet.has(f));
      const vFields = criteria.validFields.filter((f) => availableFieldSet.has(f));
      const totalN = targetIssues.length;

      const isFalseCat = (c: IssueCategory) =>
        c === 'duplicate' || c === 'not_bug' || c === 'unreproducible';

      if (criteria.waterfallOrder === 'false_first') {
        const g1 = buildComboGroupsForIssues(
          targetIssues,
          fFields,
          criteria.falseVerdicts,
          totalN,
          'false',
          step2IssueOverrides
        );
        const remaining = targetIssues.filter((it) => !it.decisionTrace.startsWith('1단계 '));
        const g2 = buildComboGroupsForIssues(
          remaining,
          vFields,
          criteria.validVerdicts,
          totalN,
          'valid',
          step2IssueOverrides
        );
        const step1: WaterfallStepSummary = {
          step: 1,
          kind: 'false',
          fields: fFields,
          fieldLabels: fFields.map(getFieldLabel),
          inputCount: totalN,
          decidedCount: totalN - remaining.length,
          remainingCount: remaining.length,
          groups: g1,
        };
        const step2: WaterfallStepSummary = {
          step: 2,
          kind: 'valid',
          fields: vFields,
          fieldLabels: vFields.map(getFieldLabel),
          inputCount: remaining.length,
          decidedCount: remaining.filter(
            (it) => it.autoCategory === 'valid' || isFalseCat(it.autoCategory)
          ).length,
          remainingCount: remaining.filter((it) => it.autoCategory === 'review' || it.autoCategory === 'pending').length,
          groups: g2,
        };
        return {
          comboGroups: [] as ComboGroup[],
          activeFields: [] as string[],
          fieldLabels: [] as string[],
          waterfall: { step1, step2 },
        };
      } else {
        const g1 = buildComboGroupsForIssues(
          targetIssues,
          vFields,
          criteria.validVerdicts,
          totalN,
          'valid',
          step2IssueOverrides
        );
        const remaining = targetIssues.filter((it) => !it.decisionTrace.startsWith('1단계 '));
        const g2 = buildComboGroupsForIssues(
          remaining,
          fFields,
          criteria.falseVerdicts,
          totalN,
          'false',
          step2IssueOverrides
        );
        const step1: WaterfallStepSummary = {
          step: 1,
          kind: 'valid',
          fields: vFields,
          fieldLabels: vFields.map(getFieldLabel),
          inputCount: totalN,
          decidedCount: totalN - remaining.length,
          remainingCount: remaining.length,
          groups: g1,
        };
        const step2: WaterfallStepSummary = {
          step: 2,
          kind: 'false',
          fields: fFields,
          fieldLabels: fFields.map(getFieldLabel),
          inputCount: remaining.length,
          decidedCount: remaining.filter(
            (it) => it.autoCategory === 'valid' || isFalseCat(it.autoCategory)
          ).length,
          remainingCount: remaining.filter((it) => it.autoCategory === 'review' || it.autoCategory === 'pending').length,
          groups: g2,
        };
        return {
          comboGroups: [] as ComboGroup[],
          activeFields: [] as string[],
          fieldLabels: [] as string[],
          waterfall: { step1, step2 },
        };
      }
    }

    const cFields = criteria.comboFields.filter((f) => availableFieldSet.has(f));
    const comboGroups = buildComboGroupsForIssues(
      targetIssues,
      cFields,
      criteria.comboVerdicts,
      targetIssues.length,
      undefined,
      step2IssueOverrides
    );
    return {
      comboGroups,
      activeFields: cFields,
      fieldLabels: cFields.map(getFieldLabel),
      waterfall: undefined,
    };
  };

  // Global view uses all issues that are NOT using a separate override (or all if none overridden)
  const nonOverriddenIssues = issues.filter((i) => !criteriaState.overrides[i.service]);
  const globalViewTarget = nonOverriddenIssues.length > 0 ? nonOverriddenIssues : issues;
  const globalView = buildViewFor(globalViewTarget, effectiveGlobalCriteria);

  const perServiceViews: AnalysisResult['perServiceViews'] = {};
  for (const svc of services) {
    const svcIssues = issues.filter((i) => i.service === svc);
    const isOverride = Boolean(criteriaState.overrides[svc]);
    const criteria = criteriaState.overrides[svc] || effectiveGlobalCriteria;
    perServiceViews[svc] = {
      criteria,
      isOverride,
      ...buildViewFor(svcIssues, criteria),
    };
  }

  // Cross-service duplicate keys warning
  keyToServices.forEach((svcs, key) => {
    if (svcs.size > 1) {
      const list = [...svcs];
      warnings.push({
        id: `warn-cross-${key}`,
        severity: 'warning',
        type: 'duplicate_key_cross',
        service: list.join(', '),
        key,
        message: `동일 이슈 Key(${key})가 여러 서비스(${list.join(', ')})에 존재합니다.`,
      });
    }
  });

  // Review warnings summary
  for (const it of issues) {
    if (it.category === 'review' && !it.isOverridden) {
      warnings.push({
        id: `warn-rev-${it.uid}`,
        severity: 'info',
        type: 'needs_review',
        service: it.service,
        key: it.key,
        message: `${it.service} (${it.key}): ${it.reviewReason || '수동 확인이 필요한 조합입니다.'}`,
      });
    }
  }

  // Potential unmarked duplicate titles
  const titleMap = new Map<string, AnalyzedIssue[]>();
  for (const it of issues) {
    const normTitle = normalizeTitleForDup(it.summary);
    if (normTitle.length < 5) continue;
    if (!titleMap.has(normTitle)) titleMap.set(normTitle, []);
    titleMap.get(normTitle)!.push(it);
  }
  const possibleDupGroups: AnalysisResult['possibleDupGroups'] = [];
  titleMap.forEach((group, normTitle) => {
    if (group.length >= 2) {
      const nonDupCount = group.filter((g) => g.category !== 'duplicate').length;
      if (nonDupCount >= 2) {
        possibleDupGroups.push({
          normalizedTitle: normTitle,
          representativeTitle: group[0].summary,
          issues: group.map((g) => ({
            uid: g.uid,
            service: g.service,
            key: g.key,
            category: g.category,
            month: g.month,
          })),
        });
        for (const member of group) {
          member.possibleDuplicateOf = group
            .filter((g) => g.uid !== member.uid)
            .map((g) => g.key);
        }
      }
    }
  });

  // 5. Monthly & Service aggregations
  let months: string[] = [];
  if (fromMonth && toMonth && fromMonth <= toMonth) {
    months = buildMonthRange(fromMonth, toMonth);
  } else {
    months = [...new Set(issues.map((i) => i.month))].sort();
  }

  const monthlyMap = new Map<string, MonthlyMetric>();
  months.forEach((m) =>
    monthlyMap.set(m, {
      month: m,
      total: 0,
      valid: 0,
      falseTotal: 0,
      duplicate: 0,
      not_bug: 0,
      unreproducible: 0,
      review: 0,
      pending: 0,
      validRate: 0,
      decidedValidRate: 0,
      falseRate: 0,
    })
  );

  const serviceMap = new Map<string, ServiceMetric>();
  services.forEach((s) => {
    const isCustom = Boolean(criteriaState.overrides[s]);
    const label = formatCriteriaLabel(
      criteriaState.overrides[s] || effectiveGlobalCriteria,
      isCustom
    );
    const metric = createEmptyMetric(s, servicePrefixMap.get(s) || s) as ServiceMetric;
    metric.criteriaLabel = label;
    metric.isCustomCriteria = isCustom;
    metric.roundCount = serviceRoundBundles[s]?.rounds.length || 0;
    serviceMap.set(s, metric);
  });

  const smMap = new Map<string, ServiceMonthMetric>();
  services.forEach((s) =>
    months.forEach((m) => {
      const metric = createEmptyMetric(s, servicePrefixMap.get(s) || s, m) as ServiceMonthMetric;
      smMap.set(`${s}::${m}`, metric);
    })
  );

  let valid = 0;
  let duplicate = 0;
  let not_bug = 0;
  let unreproducible = 0;
  let review = 0;
  let pending = 0;
  let overriddenCount = 0;
  let possibleDupCount = 0;

  for (const it of issues) {
    if (it.category === 'valid') valid++;
    else if (it.category === 'duplicate') duplicate++;
    else if (it.category === 'not_bug') not_bug++;
    else if (it.category === 'unreproducible') unreproducible++;
    else if (it.category === 'review') review++;
    else pending++;

    if (it.isOverridden) overriddenCount++;
    if (it.possibleDuplicateOf && it.possibleDuplicateOf.length > 0) possibleDupCount++;

    const mm = monthlyMap.get(it.month);
    if (mm) {
      mm.total++;
      mm[it.category]++;
    }
    const sm = serviceMap.get(it.service);
    if (sm) {
      sm.total++;
      sm[it.category]++;
    }
    const smm = smMap.get(`${it.service}::${it.month}`);
    if (smm) {
      smm.total++;
      smm[it.category]++;
    }
  }

  const total = issues.length;
  const falseTotal = duplicate + not_bug + unreproducible;
  const decidedTotal = valid + falseTotal;
  const nonPendingTotal = total - pending;

  const monthlyMetrics = [...monthlyMap.values()].map(finalizeRates);
  const serviceMetrics = [...serviceMap.values()].map(finalizeRates);
  const serviceMonthMetrics = [...smMap.values()].map(finalizeRates);

  const reasonCounts = new Map<string, { category: IssueCategory; count: number }>();
  for (const it of issues) {
    if (it.category === 'duplicate' || it.category === 'not_bug' || it.category === 'unreproducible') {
      const label = it.isOverridden
        ? `수동 판단 · ${it.overrideCategory === 'duplicate' ? '중복' : it.overrideCategory === 'not_bug' ? '이슈아님' : '재현불가'}`
        : it.decisionTrace.replace(/^(1단계|2단계)\s*/, '').replace(/^직접지정 · |^자동제안 · /, '');
      const prev = reasonCounts.get(label);
      if (prev) prev.count++;
      else reasonCounts.set(label, { category: it.category, count: 1 });
    }
  }
  const reasonPareto = [...reasonCounts.entries()]
    .map(([name, info]) => ({
      name,
      category: info.category,
      count: info.count,
      percent: falseTotal > 0 ? Math.round((info.count / falseTotal) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    issues,
    allIssuesUnfiltered,
    warnings,
    months,
    services,
    discoveredPrefixes,
    availableFields,
    serviceDiagnoses,
    globalComboGroups: globalView.comboGroups,
    globalFieldLabels: globalView.fieldLabels,
    globalActiveFields: globalView.activeFields,
    globalWaterfall: globalView.waterfall,
    perServiceViews,
    roundMetrics,
    serviceRoundBundles,
    totals: {
      total,
      valid,
      falseTotal,
      duplicate,
      not_bug,
      unreproducible,
      review,
      pending,
      nonPendingTotal,
      roundTotal: roundMetrics.length,
      validRate: total > 0 ? Math.round((valid / total) * 1000) / 10 : 0,
      falseRate: total > 0 ? Math.round((falseTotal / total) * 1000) / 10 : 0,
      decidedTotal,
      decidedValidRate: decidedTotal > 0 ? Math.round((valid / decidedTotal) * 1000) / 10 : 0,
      overriddenCount,
      possibleDupCount,
    },
    monthlyMetrics,
    serviceMetrics,
    serviceMonthMetrics,
    reasonPareto,
    possibleDupGroups,
  };
}

export function pruneStaleStep4Overrides(
  params: Omit<RunAnalysisOptions, 'criteriaState' | 'overrides'>,
  prevCriteriaState: CriteriaState,
  nextCriteriaState: CriteriaState,
  overrides: Record<string, IssueCategory>
): Record<string, IssueCategory> {
  const overrideUids = Object.keys(overrides);
  if (overrideUids.length === 0) return overrides;

  const prevIssueOv = prevCriteriaState.issueOverrides || {};
  const nextIssueOv = nextCriteriaState.issueOverrides || {};

  const prevBase = runAnalysis({
    ...params,
    criteriaState: prevCriteriaState,
    overrides: {},
  });
  const nextBase = runAnalysis({
    ...params,
    criteriaState: nextCriteriaState,
    overrides: {},
  });

  const prevByUid = new Map(prevBase.issues.map((it) => [it.uid, it]));
  const nextByUid = new Map(nextBase.issues.map((it) => [it.uid, it]));

  let changed = false;
  const result: Record<string, IssueCategory> = { ...overrides };
  for (const uid of overrideUids) {
    if (prevIssueOv[uid] !== nextIssueOv[uid]) {
      delete result[uid];
      changed = true;
      continue;
    }
    const prevIt = prevByUid.get(uid);
    const nextIt = nextByUid.get(uid);
    if (
      prevIt &&
      nextIt &&
      (prevIt.category !== nextIt.category ||
        prevIt.decisionTrace !== nextIt.decisionTrace ||
        prevIt.criteriaLabel !== nextIt.criteriaLabel)
    ) {
      delete result[uid];
      changed = true;
    }
  }
  return changed ? result : overrides;
}

