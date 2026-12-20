/**
 * Korean Public Holiday Calendar + Business-Day Calculator
 * + Hybrid Auto QA Round Clustering Engine
 */

// Official Korean public holidays & substitute holidays (2024–2027)
const KR_HOLIDAYS = new Set<string>([
  // 2024
  '2024-01-01', '2024-02-09', '2024-02-10', '2024-02-11', '2024-02-12',
  '2024-03-01', '2024-04-10', '2024-05-05', '2024-05-06', '2024-05-15',
  '2024-06-06', '2024-08-15', '2024-09-16', '2024-09-17', '2024-09-18',
  '2024-10-01', '2024-10-03', '2024-10-09', '2024-12-25',
  // 2025
  '2025-01-01', '2025-01-28', '2025-01-29', '2025-01-30',
  '2025-03-01', '2025-03-03', '2025-05-05', '2025-05-06',
  '2025-06-06', '2025-08-15', '2025-10-03',
  '2025-10-05', '2025-10-06', '2025-10-07', '2025-10-08', '2025-10-09',
  '2025-12-25',
  // 2026
  '2026-01-01', // 신정
  '2026-02-16', '2026-02-17', '2026-02-18', // 설날 연휴
  '2026-03-01', '2026-03-02', // 삼일절 + 대체공휴일
  '2026-05-05', // 어린이날
  '2026-05-24', '2026-05-25', // 부처님오신날 + 대체공휴일
  '2026-06-03', // 지방선거
  '2026-06-06', // 현충일
  '2026-08-15', '2026-08-17', // 광복절 + 대체공휴일
  '2026-09-24', '2026-09-25', '2026-09-26', // 추석 연휴
  '2026-10-03', '2026-10-05', // 개천절 + 대체공휴일
  '2026-10-09', // 한글날
  '2026-12-25', // 성탄절
  // 2027
  '2027-01-01',
  '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
  '2027-03-01', '2027-05-05', '2027-05-13', '2027-06-06', '2027-06-07',
  '2027-08-15', '2027-08-16',
  '2027-09-14', '2027-09-15', '2027-09-16',
  '2027-10-03', '2027-10-04', '2027-10-09', '2027-10-11',
  '2027-12-25', '2027-12-27',
]);

const MONTH_MAP: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Parses a Jira/Excel date cell into canonical `YYYY-MM-DD` (local calendar date, no TZ shift).
 */
export function parseDay(raw: string): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;

  // YYYY-MM-DD / YYYY.MM.DD / YYYY/MM/DD / YYYY년 MM월 DD일
  let m = s.match(/^(\d{4})[-/.년\s]+(\d{1,2})[-/.월\s]+(\d{1,2})/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y >= 1990 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(mo)}-${pad2(d)}`;
    }
  }

  // Jira English export: 04/Jan/26 2:15 PM
  m = s.match(/^(\d{1,2})[/\s-]+([A-Za-z]{3})[a-z]*[/\s-]+(\d{2,4})/);
  if (m) {
    const mo = MONTH_MAP[m[2].toLowerCase()];
    if (mo) {
      let y = Number(m[3]);
      if (y < 100) y += 2000;
      const d = Number(m[1]);
      if (d >= 1 && d <= 31) return `${y}-${pad2(mo)}-${pad2(d)}`;
    }
  }

  // Excel serial number
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = parseFloat(s);
    const utcDays = Math.floor(serial - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    if (!isNaN(dt.getTime())) {
      return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
    }
  }

  const dt = new Date(s);
  if (!isNaN(dt.getTime())) {
    const y = dt.getFullYear();
    if (y >= 1990 && y <= 2100) {
      return `${y}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
    }
  }
  return null;
}

function dayToUTC(dayStr: string): number {
  const [y, m, d] = dayStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function isWeekend(dayStr: string): boolean {
  const dt = new Date(dayToUTC(dayStr));
  const dow = dt.getUTCDay();
  return dow === 0 || dow === 6;
}

export function isHoliday(dayStr: string): boolean {
  return KR_HOLIDAYS.has(dayStr);
}

export function isBusinessDay(dayStr: string): boolean {
  return !isWeekend(dayStr) && !isHoliday(dayStr);
}

/**
 * Counts how many STRICTLY BETWEEN business days (Mon-Fri excluding KR holidays)
 * have NO issues between two YYYY-MM-DD dates.
 * Example:
 *  - Thu (02-12) -> Fri (02-13) : 0 empty business days
 *  - Fri (02-13) -> Mon (02-16) : 0 empty business days (weekend skipped!)
 *  - Fri (02-13) -> Thu (02-19) with Seollal (02-16~18) : 0 empty business days (holidays skipped!)
 *  - Fri (01-09) -> Mon (01-19) : 5 empty business days (01-12,13,14,15,16)
 */
export function countEmptyBusinessDaysBetween(
  dayA: string,
  dayB: string,
  excludeHolidays = true
): number {
  const startMs = dayToUTC(dayA);
  const endMs = dayToUTC(dayB);
  if (endMs <= startMs) return 0;

  let count = 0;
  const DAY_MS = 86400 * 1000;
  for (let ms = startMs + DAY_MS; ms < endMs; ms += DAY_MS) {
    const dt = new Date(ms);
    const key = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    if (excludeHolidays && KR_HOLIDAYS.has(key)) continue;
    count++;
  }
  return count;
}

export function countInclusiveBusinessDays(
  startDay: string,
  endDay: string,
  excludeHolidays = true
): number {
  const startMs = dayToUTC(startDay);
  const endMs = dayToUTC(endDay);
  if (endMs < startMs) return 0;
  let count = 0;
  const DAY_MS = 86400 * 1000;
  for (let ms = startMs; ms <= endMs; ms += DAY_MS) {
    const dt = new Date(ms);
    const key = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    if (excludeHolidays && KR_HOLIDAYS.has(key)) continue;
    count++;
  }
  return Math.max(1, count);
}

export function formatShortDate(dayStr: string): string {
  if (!dayStr || dayStr.length < 10) return dayStr;
  return `${dayStr.slice(5, 7)}.${dayStr.slice(8, 10)}`;
}

export function getDayOfWeekLabel(dayStr: string): string {
  const names = ['일', '월', '화', '수', '목', '금', '토'];
  return names[new Date(dayToUTC(dayStr)).getUTCDay()] || '';
}

export interface ManualRoundRange {
  id: string;
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
}

export interface ManualRangeWarning {
  rangeId?: string;
  type: 'incomplete' | 'overlap' | 'invalid_order' | 'empty_range' | 'unassigned';
  message: string;
  dates?: string[];
  issueCount?: number;
}

export interface ManualRangeValidationIssue {
  service: string;
  rangeId: string;
  rowIndex: number; // 1-based display index in that service's manual list
  name: string;
  missingFields: Array<'name' | 'startDate' | 'endDate'>;
  invalidOrder: boolean;
  message: string;
}

/**
 * Validates every manual QA round row across all provided services.
 * Used to block navigation to Results while any row is incomplete or has reversed dates.
 */
export function validateManualRanges(
  config: RoundConfig,
  services: string[]
): ManualRangeValidationIssue[] {
  const issues: ManualRangeValidationIssue[] = [];
  const map = config.manualRangesByService || {};

  for (const svc of services) {
    const list = map[svc];
    if (!Array.isArray(list)) continue;

    list.forEach((rng, idx) => {
      const missingFields: Array<'name' | 'startDate' | 'endDate'> = [];
      if (!rng.name.trim()) missingFields.push('name');
      if (!rng.startDate) missingFields.push('startDate');
      if (!rng.endDate) missingFields.push('endDate');
      const invalidOrder = Boolean(rng.startDate && rng.endDate && rng.startDate > rng.endDate);

      if (missingFields.length === 0 && !invalidOrder) return;

      const label = rng.name.trim() ? `"${rng.name.trim()}"` : `추가 구간 #${idx + 1}`;
      const parts: string[] = [];
      if (missingFields.length > 0) {
        const names = missingFields.map((f) =>
          f === 'name' ? '차수명' : f === 'startDate' ? '시작일' : '종료일'
        );
        parts.push(`${names.join(', ')} 미입력`);
      }
      if (invalidOrder) {
        parts.push(`시작일(${formatShortDate(rng.startDate)})이 종료일(${formatShortDate(rng.endDate)})보다 늦음`);
      }

      issues.push({
        service: svc,
        rangeId: rng.id,
        rowIndex: idx + 1,
        name: rng.name.trim(),
        missingFields,
        invalidOrder,
        message: `${svc} · ${label}: ${parts.join(' · ')}`,
      });
    });
  }

  return issues;
}

export interface RoundConfig {
  enabled: boolean;
  /** Default business-day gap threshold to start a new QA round */
  defaultGapDays: number;
  excludeHolidays: boolean;
  /** Optional per-service gap threshold override */
  serviceGapDays: Record<string, number>;
  /** Dates (`service::YYYY-MM-DD`) where the user manually FORCED a new round split */
  manualSplits: Record<string, boolean>;
  /** Dates (`service::YYYY-MM-DD`) where the user manually MERGED (suppressed auto split) */
  manualMerges: Record<string, boolean>;
  /** Custom user-edited round labels keyed by roundId (`service::YYYY-MM-DD`) */
  customNames: Record<string, string>;
  /** Optional per-service explicit date-range schedules (overrides auto clustering for that service) */
  manualRangesByService?: Record<string, ManualRoundRange[]>;
}

export function createDefaultRoundConfig(): RoundConfig {
  return {
    enabled: true,
    defaultGapDays: 3,
    excludeHolidays: true,
    serviceGapDays: {},
    manualSplits: {},
    manualMerges: {},
    customNames: {},
    manualRangesByService: {},
  };
}

export interface DetectedDatePoint {
  date: string;
  count: number;
  gapFromPrevBusinessDays: number;
  calendarGapFromPrev: number;
  holidaysSkipped: number;
  splitReason: 'start' | 'auto_gap' | 'manual_split' | 'none';
  isAutoSplitSuppressed: boolean;
  roundId: string;
}

export interface AssignedRound {
  roundId: string; // `${service}::${startDate}` or `${service}::manual::${id}`
  service: string;
  name: string;
  autoName: string;
  month: string; // start YYYY-MM
  sequenceInMonth: number;
  startDate: string;
  endDate: string;
  businessDays: number;
  datePoints: DetectedDatePoint[];
  isUnassigned?: boolean;
}

export function clusterServiceDatesIntoRounds(
  service: string,
  dayCounts: Map<string, number>,
  config: RoundConfig
): {
  rounds: AssignedRound[];
  dateToRound: Map<string, AssignedRound>;
  gapThresholdUsed: number;
  allDatePoints: DetectedDatePoint[];
  isManualMode: boolean;
  manualWarnings: ManualRangeWarning[];
  unassignedDates: Array<{ date: string; count: number }>;
} {
  const sortedDays = [...dayCounts.keys()].sort();
  const gapThreshold = config.serviceGapDays[service] ?? config.defaultGapDays;
  const dateToRound = new Map<string, AssignedRound>();
  const allDatePoints: DetectedDatePoint[] = [];

  // Manual explicit date-range schedule mode for this service
  const manualRanges = config.manualRangesByService?.[service];
  if (Array.isArray(manualRanges)) {
    const manualWarnings: ManualRangeWarning[] = [];
    const validRanges: ManualRoundRange[] = [];

    manualRanges.forEach((rng, idx) => {
      const missing: string[] = [];
      if (!rng.name.trim()) missing.push('차수명');
      if (!rng.startDate) missing.push('시작일');
      if (!rng.endDate) missing.push('종료일');

      const displayLabel = rng.name.trim() ? `"${rng.name.trim()}"` : `추가 구간 #${idx + 1}`;

      if (missing.length > 0) {
        manualWarnings.push({
          rangeId: rng.id,
          type: 'incomplete',
          message: `${displayLabel} 구간에 ${missing.join(', ')}을(를) 입력해 주세요. 모두 입력해야 차수에 반영됩니다.`,
        });
        return;
      }

      if (rng.startDate > rng.endDate) {
        manualWarnings.push({
          rangeId: rng.id,
          type: 'invalid_order',
          message: `${displayLabel} 구간은 시작일(${formatShortDate(rng.startDate)})이 종료일(${formatShortDate(rng.endDate)})보다 늦습니다.`,
        });
        return;
      }

      validRanges.push(rng);
    });

    const sortedRanges = [...validRanges].sort((a, b) => {
      const c = a.startDate.localeCompare(b.startDate);
      return c !== 0 ? c : a.endDate.localeCompare(b.endDate);
    });

    // Detect both adjacent AND nested overlaps across sorted ranges
    // (earlier-start priority prevents double counting)
    let maxEndRange: ManualRoundRange | null = null;
    for (const curr of sortedRanges) {
      if (maxEndRange && maxEndRange.endDate >= curr.startDate) {
        const prevLabel = maxEndRange.name.trim() || '이전 구간';
        const currLabel = curr.name.trim() || '현재 구간';
        manualWarnings.push({
          rangeId: curr.id,
          type: 'overlap',
          message: `"${prevLabel}" (${formatShortDate(maxEndRange.startDate)}~${formatShortDate(maxEndRange.endDate)}) 구간과 "${currLabel}" (${formatShortDate(curr.startDate)}~${formatShortDate(curr.endDate)}) 구간이 겹칩니다. 중복 계산을 막기 위해 앞선 차수에 우선 귀속됩니다.`,
        });
      }
      if (!maxEndRange || curr.endDate > maxEndRange.endDate) {
        maxEndRange = curr;
      }
    }

    const monthSeq = new Map<string, number>();
    const assignedDays = new Set<string>();
    const rounds: AssignedRound[] = [];

    for (const rng of sortedRanges) {
      const startMonth = rng.startDate.slice(0, 7);
      const seq = (monthSeq.get(startMonth) || 0) + 1;
      monthSeq.set(startMonth, seq);

      const autoName = `${Number(startMonth.slice(5))}월 ${seq}차`;
      const roundId = `${service}::manual::${rng.id}`;
      const matchedPts: DetectedDatePoint[] = [];

      for (const day of sortedDays) {
        if (assignedDays.has(day)) continue;
        if (day >= rng.startDate && day <= rng.endDate) {
          const pt: DetectedDatePoint = {
            date: day,
            count: dayCounts.get(day) || 0,
            gapFromPrevBusinessDays: 0,
            calendarGapFromPrev: 0,
            holidaysSkipped: 0,
            splitReason: matchedPts.length === 0 ? 'manual_split' : 'none',
            isAutoSplitSuppressed: false,
            roundId,
          };
          matchedPts.push(pt);
          allDatePoints.push(pt);
          assignedDays.add(day);
        }
      }

      if (matchedPts.length === 0) {
        manualWarnings.push({
          rangeId: rng.id,
          type: 'empty_range',
          message: `"${rng.name || autoName}" (${formatShortDate(rng.startDate)}~${formatShortDate(rng.endDate)}) 구간에 해당하는 이슈가 0건입니다.`,
        });
      }

      const round: AssignedRound = {
        roundId,
        service,
        name: rng.name.trim() || autoName,
        autoName,
        month: startMonth,
        sequenceInMonth: seq,
        startDate: rng.startDate,
        endDate: rng.endDate,
        businessDays: countInclusiveBusinessDays(
          rng.startDate,
          rng.endDate,
          config.excludeHolidays
        ),
        datePoints: matchedPts,
      };
      matchedPts.forEach((pt) => dateToRound.set(pt.date, round));
      rounds.push(round);
    }

    // Collect unassigned dates so 100% of issues are NEVER silently dropped
    const unassignedDates: Array<{ date: string; count: number }> = [];
    for (const day of sortedDays) {
      if (!assignedDays.has(day)) {
        unassignedDates.push({ date: day, count: dayCounts.get(day) || 0 });
      }
    }

    if (unassignedDates.length > 0) {
      const startDate = unassignedDates[0].date;
      const endDate = unassignedDates[unassignedDates.length - 1].date;
      const roundId = `${service}::__unassigned__`;
      const totalUnassigned = unassignedDates.reduce((s, d) => s + d.count, 0);
      const pts: DetectedDatePoint[] = unassignedDates.map((d, idx) => ({
        date: d.date,
        count: d.count,
        gapFromPrevBusinessDays: 0,
        calendarGapFromPrev: 0,
        holidaysSkipped: 0,
        splitReason: idx === 0 ? 'start' : 'none',
        isAutoSplitSuppressed: false,
        roundId,
      }));
      pts.forEach((pt) => allDatePoints.push(pt));

      const unassignedRound: AssignedRound = {
        roundId,
        service,
        name: '미지정',
        autoName: '미지정',
        month: startDate.slice(0, 7),
        sequenceInMonth: 0,
        startDate,
        endDate,
        businessDays: countInclusiveBusinessDays(startDate, endDate, config.excludeHolidays),
        datePoints: pts,
        isUnassigned: true,
      };
      pts.forEach((pt) => dateToRound.set(pt.date, unassignedRound));
      rounds.push(unassignedRound);

      manualWarnings.push({
        type: 'unassigned',
        dates: unassignedDates.map((d) => d.date),
        issueCount: totalUnassigned,
        message: `어떤 구간에도 속하지 않은 날짜가 ${unassignedDates.length}일(${totalUnassigned}건) 있습니다. 누락되지 않도록 "미지정" 항목으로 모아두었습니다.`,
      });
    }

    allDatePoints.sort((a, b) => a.date.localeCompare(b.date));
    return {
      rounds,
      dateToRound,
      gapThresholdUsed: gapThreshold,
      allDatePoints,
      isManualMode: true,
      manualWarnings,
      unassignedDates,
    };
  }

  if (sortedDays.length === 0) {
    return {
      rounds: [],
      dateToRound,
      gapThresholdUsed: gapThreshold,
      allDatePoints,
      isManualMode: false,
      manualWarnings: [],
      unassignedDates: [],
    };
  }

  const rawBuckets: Array<{ days: DetectedDatePoint[] }> = [];

  for (let i = 0; i < sortedDays.length; i++) {
    const day = sortedDays[i];
    const count = dayCounts.get(day) || 0;
    const key = `${service}::${day}`;

    if (i === 0) {
      const pt: DetectedDatePoint = {
        date: day,
        count,
        gapFromPrevBusinessDays: 0,
        calendarGapFromPrev: 0,
        holidaysSkipped: 0,
        splitReason: 'start',
        isAutoSplitSuppressed: false,
        roundId: `${service}::${day}`,
      };
      allDatePoints.push(pt);
      rawBuckets.push({ days: [pt] });
      continue;
    }

    const prev = sortedDays[i - 1];
    const calGap = Math.max(0, Math.round((dayToUTC(day) - dayToUTC(prev)) / (86400 * 1000)) - 1);
    const bizGap = countEmptyBusinessDaysBetween(prev, day, config.excludeHolidays);
    const skippedCount = Math.max(0, calGap - bizGap);

    const wouldAutoSplit = config.enabled && bizGap >= gapThreshold;
    const forceSplit = Boolean(config.manualSplits[key]);
    const forceMerge = Boolean(config.manualMerges[key]);

    let shouldSplit = false;
    let splitReason: DetectedDatePoint['splitReason'] = 'none';
    let isSuppressed = false;

    if (forceSplit) {
      shouldSplit = true;
      splitReason = 'manual_split';
    } else if (forceMerge) {
      shouldSplit = false;
      isSuppressed = wouldAutoSplit;
    } else if (wouldAutoSplit) {
      shouldSplit = true;
      splitReason = 'auto_gap';
    }

    const pt: DetectedDatePoint = {
      date: day,
      count,
      gapFromPrevBusinessDays: bizGap,
      calendarGapFromPrev: calGap,
      holidaysSkipped: skippedCount,
      splitReason,
      isAutoSplitSuppressed: isSuppressed,
      roundId: '',
    };

    if (shouldSplit) {
      rawBuckets.push({ days: [pt] });
    } else {
      rawBuckets[rawBuckets.length - 1].days.push(pt);
    }
    allDatePoints.push(pt);
  }

  // Assign human-friendly names (`1월 1차`, `1월 2차`, ...)
  const monthSeq = new Map<string, number>();
  const rounds: AssignedRound[] = rawBuckets.map((bucket) => {
    const startDate = bucket.days[0].date;
    const endDate = bucket.days[bucket.days.length - 1].date;
    const startMonth = startDate.slice(0, 7);
    const seq = (monthSeq.get(startMonth) || 0) + 1;
    monthSeq.set(startMonth, seq);

    const roundId = `${service}::${startDate}`;
    const autoName = `${Number(startMonth.slice(5))}월 ${seq}차`;
    const customName = config.customNames[roundId]?.trim();
    const round: AssignedRound = {
      roundId,
      service,
      name: customName || autoName,
      autoName,
      month: startMonth,
      sequenceInMonth: seq,
      startDate,
      endDate,
      businessDays: countInclusiveBusinessDays(startDate, endDate, config.excludeHolidays),
      datePoints: bucket.days,
    };

    bucket.days.forEach((pt) => {
      pt.roundId = roundId;
      dateToRound.set(pt.date, round);
    });

    return round;
  });

  return {
    rounds,
    dateToRound,
    gapThresholdUsed: gapThreshold,
    allDatePoints,
    isManualMode: false,
    manualWarnings: [],
    unassignedDates: [],
  };
}
