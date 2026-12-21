import { AnalyzedIssue, IssueCategory, RoundMetric } from '../types/jira';
import { parseDay } from './qaRounds';

export type DimensionKey =
  | 'assignee'
  | 'priority'
  | 'issueType'
  | 'component'
  | 'labels'
  | 'reporter';

export type DimensionSort = 'total' | 'valid' | 'validRate';

export interface DimensionRow {
  rank: number;
  label: string;
  services: string[];
  total: number;
  valid: number;
  falseTotal: number;
  duplicate: number;
  not_bug: number;
  unreproducible: number;
  review: number;
  pending: number;
  highCount: number;
  validRate: number;
  decidedValidRate: number;
  falseRate: number;
  shareOfTotal: number;
  avgLeadDays: number | null;
  leadSampleCount: number;
  isUnassigned: boolean;
}

export interface ServiceDimensionGroup {
  service: string;
  total: number;
  valid: number;
  falseTotal: number;
  validRate: number;
  decidedValidRate: number;
  avgLeadDays: number | null;
  rows: DimensionRow[];
}

export interface HqOperationalSummary {
  total: number;
  valid: number;
  falseTotal: number;
  review: number;
  pending: number;
  highTotal: number;
  highValid: number;
  highOpen: number;
  highValidShare: number;
  hasPriorityData: boolean;
  leadTimeAvgDays: number | null;
  leadTimeMedianDays: number | null;
  leadTimeMaxDays: number | null;
  leadTimeSampleCount: number;
  validLeadTimeAvgDays: number | null;
  totalBusinessDays: number;
  issuesPerBusinessDay: number | null;
  validPerBusinessDay: number | null;
  actionPoint: {
    dominantLabel: string;
    dominantCount: number;
    dominantPercent: number;
  } | null;
}

const PRIORITY_RANK_TOKENS: Array<{ tokens: string[]; rank: number }> = [
  { tokens: ['highest', 'blocker', '매우 높음', '최상', '긴급', 'p0'], rank: 0 },
  { tokens: ['critical', '심각', '치명', 'p1'], rank: 1 },
  { tokens: ['high', 'major', '높음', '상', 'p2'], rank: 2 },
  { tokens: ['medium', 'normal', '보통', '중간', '중', 'p3'], rank: 3 },
  { tokens: ['low', 'minor', '낮음', '하', 'p4'], rank: 4 },
  { tokens: ['lowest', 'trivial', '매우 낮음', '최하', 'p5'], rank: 5 },
];

const HIGH_PRIORITY_TOKENS = [
  'highest',
  'blocker',
  'critical',
  'high',
  'major',
  '매우 높음',
  '최상',
  '긴급',
  '심각',
  '치명',
  '높음',
  'p0',
  'p1',
];

const REPORTER_HEADER_ALIASES = [
  'reporter',
  '보고자',
  '리포터',
  '등록자',
  '제보자',
  '작성자',
  'creator',
  '생성자',
];

export function getPriorityRank(label: string): number {
  const norm = label.trim().toLowerCase();
  if (!norm || norm === '(미지정)') return 999;

  // 1. Exact match first
  for (const entry of PRIORITY_RANK_TOKENS) {
    if (entry.tokens.some((t) => norm === t)) {
      return entry.rank;
    }
  }

  // 2. Substring match sorted by token length descending (skip 1-char tokens like '상', '중', '하')
  const allPairs: Array<{ token: string; rank: number }> = [];
  for (const entry of PRIORITY_RANK_TOKENS) {
    for (const t of entry.tokens) {
      if (t.length > 1) {
        allPairs.push({ token: t, rank: entry.rank });
      }
    }
  }
  allPairs.sort((a, b) => b.token.length - a.token.length);

  for (const pair of allPairs) {
    if (norm.includes(pair.token)) {
      return pair.rank;
    }
  }

  return 100;
}

export function isHighPriorityLabel(label: string): boolean {
  const norm = label.trim().toLowerCase();
  if (!norm) return false;

  if (HIGH_PRIORITY_TOKENS.some((t) => norm === t)) return true;
  const rank = getPriorityRank(label);
  if (rank >= 3 && rank !== 100 && rank !== 999) return false;

  return HIGH_PRIORITY_TOKENS.some((t) => t.length > 1 && norm.includes(t));
}

function dayToUTC(dayStr: string): number {
  const [y, m, d] = dayStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/**
 * Computes calendar lead time (Resolved - Created) in days.
 * Returns null if either date is missing/invalid or Resolved < Created.
 */
export function computeLeadTimeDays(issue: AnalyzedIssue): number | null {
  const dateOrder = issue.dateOrder || 'MDY';
  const start = parseDay(issue.createdRaw, dateOrder);
  const end = parseDay(issue.resolvedRaw, dateOrder);
  if (!start || !end) return null;
  const diff = Math.round((dayToUTC(end) - dayToUTC(start)) / 86400000);
  if (!Number.isFinite(diff) || diff < 0 || diff > 3650) return null;
  return diff;
}

export function getReporterValue(issue: AnalyzedIssue): string {
  if (issue.reporter && issue.reporter.trim()) {
    return issue.reporter.trim();
  }
  const entries = Object.entries(issue.rawRow || {});
  for (const [k, v] of entries) {
    const norm = k.trim().toLowerCase().replace(/\s+/g, ' ');
    if (REPORTER_HEADER_ALIASES.includes(norm) && v && v.trim()) {
      return v.trim();
    }
  }
  return '';
}

export function isFalseCategory(cat: IssueCategory): boolean {
  return cat === 'duplicate' || cat === 'not_bug' || cat === 'unreproducible';
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return round1(sorted[mid]);
  return round1((sorted[mid - 1] + sorted[mid]) / 2);
}

export function buildHqOperationalSummary(
  issues: AnalyzedIssue[],
  rounds: RoundMetric[]
): HqOperationalSummary {
  const total = issues.length;
  let valid = 0;
  let duplicate = 0;
  let not_bug = 0;
  let unreproducible = 0;
  let review = 0;
  let pending = 0;
  let highTotal = 0;
  let highValid = 0;
  let highOpen = 0;
  let hasPriorityData = false;

  const allLeads: number[] = [];
  const validLeads: number[] = [];

  for (const it of issues) {
    if (it.category === 'valid') valid++;
    else if (it.category === 'duplicate') duplicate++;
    else if (it.category === 'not_bug') not_bug++;
    else if (it.category === 'unreproducible') unreproducible++;
    else if (it.category === 'review') review++;
    else pending++;

    if (it.priority && it.priority.trim()) {
      hasPriorityData = true;
      if (isHighPriorityLabel(it.priority)) {
        highTotal++;
        if (it.category === 'valid') highValid++;
        if (it.category === 'review' || it.category === 'pending') highOpen++;
      }
    }

    const lt = computeLeadTimeDays(it);
    if (lt !== null) {
      allLeads.push(lt);
      if (it.category === 'valid') validLeads.push(lt);
    }
  }

  const falseTotal = duplicate + not_bug + unreproducible;
  const totalBusinessDays = rounds.reduce((acc, r) => acc + Math.max(0, r.businessDays), 0);

  let actionPoint: HqOperationalSummary['actionPoint'] = null;
  if (falseTotal > 0) {
    const candidates = [
      { dominantLabel: '중복', dominantCount: duplicate },
      { dominantLabel: '이슈아님', dominantCount: not_bug },
      { dominantLabel: '재현불가', dominantCount: unreproducible },
    ].sort((a, b) => b.dominantCount - a.dominantCount);
    const top = candidates[0];
    if (top && top.dominantCount > 0) {
      actionPoint = {
        dominantLabel: top.dominantLabel,
        dominantCount: top.dominantCount,
        dominantPercent: round1((top.dominantCount / falseTotal) * 100),
      };
    }
  }

  return {
    total,
    valid,
    falseTotal,
    review,
    pending,
    highTotal,
    highValid,
    highOpen,
    highValidShare: valid > 0 ? round1((highValid / valid) * 100) : 0,
    hasPriorityData,
    leadTimeAvgDays:
      allLeads.length > 0
        ? round1(allLeads.reduce((a, b) => a + b, 0) / allLeads.length)
        : null,
    leadTimeMedianDays: median(allLeads),
    leadTimeMaxDays: allLeads.length > 0 ? Math.max(...allLeads) : null,
    leadTimeSampleCount: allLeads.length,
    validLeadTimeAvgDays:
      validLeads.length > 0
        ? round1(validLeads.reduce((a, b) => a + b, 0) / validLeads.length)
        : null,
    totalBusinessDays,
    issuesPerBusinessDay:
      totalBusinessDays > 0 ? round1(total / totalBusinessDays) : null,
    validPerBusinessDay:
      totalBusinessDays > 0 ? round1(valid / totalBusinessDays) : null,
    actionPoint,
  };
}

function extractDimensionValues(issue: AnalyzedIssue, dim: DimensionKey): string[] {
  if (dim === 'assignee') return [(issue.assignee || '').trim() || '(미지정)'];
  if (dim === 'priority') return [(issue.priority || '').trim() || '(미지정)'];
  if (dim === 'issueType') return [(issue.issueType || '').trim() || '(미지정)'];
  if (dim === 'component') {
    const raw = (issue.component || '').trim();
    if (!raw) return ['(미지정)'];
    return raw.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
  }
  if (dim === 'labels') {
    const raw = (issue.labels || '').trim();
    if (!raw) return ['(미지정)'];
    return raw.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
  }
  if (dim === 'reporter') return [getReporterValue(issue) || '(미지정)'];
  return ['(미지정)'];
}

export function getAvailableDimensionTabs(
  issues: AnalyzedIssue[]
): Array<{ id: DimensionKey; label: string }> {
  const candidates: Array<{ id: DimensionKey; label: string }> = [
    { id: 'reporter', label: '보고자' },
    { id: 'priority', label: '우선순위' },
    { id: 'issueType', label: '이슈 유형' },
    { id: 'component', label: '구성 요소' },
    { id: 'labels', label: '레이블' },
  ];
  return candidates.filter((c) =>
    issues.some((it) => {
      const vals = extractDimensionValues(it, c.id);
      return vals.some((v) => v && v !== '(미지정)');
    })
  );
}

function aggregateRows(
  issues: AnalyzedIssue[],
  dim: DimensionKey,
  sortBy: DimensionSort
): DimensionRow[] {
  interface Acc {
    label: string;
    services: Set<string>;
    total: number;
    valid: number;
    duplicate: number;
    not_bug: number;
    unreproducible: number;
    review: number;
    pending: number;
    highCount: number;
    leadSum: number;
    leadCount: number;
  }

  const map = new Map<string, Acc>();
  let totalWeight = 0;

  for (const it of issues) {
    const values = extractDimensionValues(it, dim);
    const lt = computeLeadTimeDays(it);
    const isHigh = isHighPriorityLabel(it.priority);

    for (const label of values) {
      totalWeight++;
      let acc = map.get(label);
      if (!acc) {
        acc = {
          label,
          services: new Set<string>(),
          total: 0,
          valid: 0,
          duplicate: 0,
          not_bug: 0,
          unreproducible: 0,
          review: 0,
          pending: 0,
          highCount: 0,
          leadSum: 0,
          leadCount: 0,
        };
        map.set(label, acc);
      }
      acc.services.add(it.service);
      acc.total++;
      if (it.category === 'valid') acc.valid++;
      else if (it.category === 'duplicate') acc.duplicate++;
      else if (it.category === 'not_bug') acc.not_bug++;
      else if (it.category === 'unreproducible') acc.unreproducible++;
      else if (it.category === 'review') acc.review++;
      else acc.pending++;
      if (isHigh) acc.highCount++;
      if (lt !== null) {
        acc.leadSum += lt;
        acc.leadCount++;
      }
    }
  }

  const rows: DimensionRow[] = [...map.values()].map((acc) => {
    const falseTotal = acc.duplicate + acc.not_bug + acc.unreproducible;
    const isUnassigned = acc.label === '(미지정)';
    return {
      rank: 0,
      label: acc.label,
      services: [...acc.services],
      total: acc.total,
      valid: acc.valid,
      falseTotal,
      duplicate: acc.duplicate,
      not_bug: acc.not_bug,
      unreproducible: acc.unreproducible,
      review: acc.review,
      pending: acc.pending,
      highCount: acc.highCount,
      validRate: acc.total > 0 ? round1((acc.valid / acc.total) * 100) : 0,
      decidedValidRate:
        acc.valid + falseTotal > 0 ? round1((acc.valid / (acc.valid + falseTotal)) * 100) : 0,
      falseRate: acc.total > 0 ? round1((falseTotal / acc.total) * 100) : 0,
      shareOfTotal: totalWeight > 0 ? round1((acc.total / totalWeight) * 100) : 0,
      avgLeadDays: acc.leadCount > 0 ? round1(acc.leadSum / acc.leadCount) : null,
      leadSampleCount: acc.leadCount,
      isUnassigned,
    };
  });

  if (dim === 'priority') {
    rows.sort((a, b) => {
      const ra = getPriorityRank(a.label);
      const rb = getPriorityRank(b.label);
      if (ra !== rb) return ra - rb;
      return b.total - a.total;
    });
  } else {
    rows.sort((a, b) => {
      if (a.isUnassigned !== b.isUnassigned) return a.isUnassigned ? 1 : -1;
      if (sortBy === 'valid') {
        return b.valid - a.valid || b.validRate - a.validRate || b.total - a.total;
      }
      if (sortBy === 'validRate') {
        return b.validRate - a.validRate || b.valid - a.valid || b.total - a.total;
      }
      return b.total - a.total || b.valid - a.valid;
    });
  }

  let rankCounter = 1;
  for (const r of rows) {
    r.rank = r.isUnassigned ? 0 : rankCounter++;
  }
  return rows;
}

export function buildDimensionStats(
  issues: AnalyzedIssue[],
  dim: DimensionKey,
  sortBy: DimensionSort,
  services: string[]
): { global: DimensionRow[]; byService: ServiceDimensionGroup[] } {
  const global = aggregateRows(issues, dim, sortBy);

  const byService: ServiceDimensionGroup[] = services
    .map((svc) => {
      const slice = issues.filter((i) => i.service === svc);
      if (slice.length === 0) return null;
      const valid = slice.filter((i) => i.category === 'valid').length;
      const falseTotal = slice.filter((i) => isFalseCategory(i.category)).length;
      const leads = slice
        .map(computeLeadTimeDays)
        .filter((v): v is number => v !== null);
      return {
        service: svc,
        total: slice.length,
        valid,
        falseTotal,
        validRate: round1((valid / slice.length) * 100),
        decidedValidRate:
          valid + falseTotal > 0 ? round1((valid / (valid + falseTotal)) * 100) : 0,
        avgLeadDays:
          leads.length > 0
            ? round1(leads.reduce((a, b) => a + b, 0) / leads.length)
            : null,
        rows: aggregateRows(slice, dim, sortBy),
      };
    })
    .filter((g): g is ServiceDimensionGroup => g !== null);

  return { global, byService };
}

export interface ServiceOperationalRow {
  service: string;
  roundCount: number;
  businessDays: number;
  total: number;
  valid: number;
  falseTotal: number;
  review: number;
  pending: number;
  validRate: number;
  decidedValidRate: number;
  highValid: number;
  highOpen: number;
  avgLeadDays: number | null;
  issuesPerBusinessDay: number | null;
}

export function buildServiceOperationalRows(
  issues: AnalyzedIssue[],
  rounds: RoundMetric[],
  services: string[]
): ServiceOperationalRow[] {
  return services
    .map((svc) => {
      const slice = issues.filter((i) => i.service === svc);
      const svcRounds = rounds.filter((r) => r.service === svc);
      const businessDays = svcRounds.reduce((a, r) => a + Math.max(0, r.businessDays), 0);
      const total = slice.length;
      const valid = slice.filter((i) => i.category === 'valid').length;
      const falseTotal = slice.filter((i) => isFalseCategory(i.category)).length;
      const review = slice.filter((i) => i.category === 'review').length;
      const pending = slice.filter((i) => i.category === 'pending').length;
      const highValid = slice.filter(
        (i) => isHighPriorityLabel(i.priority) && i.category === 'valid'
      ).length;
      const highOpen = slice.filter(
        (i) =>
          isHighPriorityLabel(i.priority) &&
          (i.category === 'review' || i.category === 'pending')
      ).length;
      const leads = slice
        .map(computeLeadTimeDays)
        .filter((v): v is number => v !== null);
      return {
        service: svc,
        roundCount: svcRounds.length,
        businessDays,
        total,
        valid,
        falseTotal,
        review,
        pending,
        validRate: total > 0 ? round1((valid / total) * 100) : 0,
        decidedValidRate:
          valid + falseTotal > 0 ? round1((valid / (valid + falseTotal)) * 100) : 0,
        highValid,
        highOpen,
        avgLeadDays:
          leads.length > 0
            ? round1(leads.reduce((a, b) => a + b, 0) / leads.length)
            : null,
        issuesPerBusinessDay: businessDays > 0 ? round1(total / businessDays) : null,
      };
    })
    .filter((r) => r.total > 0);
}
