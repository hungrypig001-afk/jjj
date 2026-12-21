import { ColumnProfile, ColumnRole, DatasetConfig, DateOrder, ParsedDataset } from '../types/jira';

/**
 * RFC-4180 compliant delimiter-aware parser that handles quoted fields,
 * escaped double quotes, and multiline cell content (common in Jira exports).
 */
export function detectDelimiter(text: string): 'tab' | 'comma' | 'semicolon' {
  const sample = text.slice(0, 6000);
  const lines = sample.split(/\r\n|\r|\n/).slice(0, 8).filter((l) => l.trim().length > 0);
  if (!lines.length) return 'tab';

  const countOutsideQuotes = (line: string, delim: string) => {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (!inQuotes && ch === delim) {
        count++;
      }
    }
    return count;
  };

  const tabScore = lines.reduce((sum, l) => sum + countOutsideQuotes(l, '\t'), 0);
  const commaScore = lines.reduce((sum, l) => sum + countOutsideQuotes(l, ','), 0);
  const semiScore = lines.reduce((sum, l) => sum + countOutsideQuotes(l, ';'), 0);

  if (tabScore >= commaScore && tabScore >= semiScore && tabScore > 0) return 'tab';
  if (commaScore >= semiScore && commaScore > 0) return 'comma';
  if (semiScore > 0) return 'semicolon';
  return 'tab';
}

export function parseDelimited(text: string, delimiter: 'tab' | 'comma' | 'semicolon'): string[][] {
  if (!text || !text.trim()) return [];
  const delimChar = delimiter === 'tab' ? '\t' : delimiter === 'comma' ? ',' : ';';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let i = 0;
  const len = text.length;

  while (i < len) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        } else {
          inQuotes = false;
          i++;
          continue;
        }
      } else {
        cell += ch;
        i++;
        continue;
      }
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
      i++;
      continue;
    }

    if (ch === delimChar) {
      row.push(cell);
      cell = '';
      i++;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      if (ch === '\r' && text[i + 1] === '\n') i += 2;
      else i++;
      continue;
    }

    cell += ch;
    i++;
  }

  row.push(cell);
  if (row.some((c) => c.trim() !== '')) {
    rows.push(row);
  }

  return rows;
}

export interface JiraFieldEntry {
  en: string;
  ko: string;
  role?: ColumnRole;
}

/**
 * Standard Jira English ↔ Korean export field mapping table.
 */
export const JIRA_FIELD_GLOSSARY: JiraFieldEntry[] = [
  { en: 'Issue Type', ko: '이슈 유형', role: 'issueType' },
  { en: 'Issue key', ko: '이슈 키', role: 'key' },
  { en: 'Issue id', ko: '이슈 ID' },
  { en: 'Summary', ko: '요약', role: 'summary' },
  { en: 'Status', ko: '상태', role: 'status' },
  { en: 'Resolution', ko: '해결책', role: 'resolution' },
  { en: 'Priority', ko: '우선순위', role: 'priority' },
  { en: 'Assignee', ko: '담당자', role: 'assignee' },
  { en: 'Reporter', ko: '보고자', role: 'reporter' },
  { en: 'Creator', ko: '생성자', role: 'reporter' },
  { en: 'Created', ko: '생성일', role: 'created' },
  { en: 'Updated', ko: '수정일', role: 'updated' },
  { en: 'Last Viewed', ko: '마지막 조회일' },
  { en: 'Resolved', ko: '해결일', role: 'resolved' },
  { en: 'Due Date', ko: '마감일' },
  { en: 'Description', ko: '설명' },
  { en: 'Environment', ko: '환경' },
  { en: 'Labels', ko: '레이블', role: 'labels' },
  { en: 'Components', ko: '구성 요소', role: 'component' },
  { en: 'Project key', ko: '프로젝트 키' },
  { en: 'Project name', ko: '프로젝트 이름' },
  { en: 'Project type', ko: '프로젝트 유형' },
  { en: 'Project lead', ko: '프로젝트 책임자' },
  { en: 'Project description', ko: '프로젝트 설명' },
  { en: 'Project url', ko: '프로젝트 URL' },
  { en: 'Parent id', ko: '상위 항목 ID' },
  { en: 'Affects Version', ko: '영향받는 버전' },
  { en: 'Fix Version', ko: '수정 버전' },
  { en: 'Component', ko: '구성 요소', role: 'component' },
  { en: 'Votes', ko: '투표' },
  { en: 'Watchers', ko: '감시자' },
  { en: 'Original Estimate', ko: '원래 예상 시간' },
  { en: 'Remaining Estimate', ko: '남은 예상 시간' },
  { en: 'Time Spent', ko: '소요 시간' },
  { en: 'Work Ratio', ko: '작업 비율' },
  { en: 'Σ Original Estimate', ko: '전체 원래 예상 시간' },
  { en: 'Σ Remaining Estimate', ko: '전체 남은 예상 시간' },
  { en: 'Σ Time Spent', ko: '전체 소요 시간' },
];

function normalizeHeaderKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\/s$/i, 's')
    .replace(/\s+/g, ' ');
}

const GLOSSARY_BY_NORM = new Map<string, JiraFieldEntry>();
for (const entry of JIRA_FIELD_GLOSSARY) {
  GLOSSARY_BY_NORM.set(normalizeHeaderKey(entry.en), entry);
  GLOSSARY_BY_NORM.set(normalizeHeaderKey(entry.ko), entry);
  // Also allow compact Korean spacing variant (e.g., 구성요소 -> 구성 요소)
  GLOSSARY_BY_NORM.set(normalizeHeaderKey(entry.ko).replace(/\s+/g, ''), entry);
  // Also allow plural Affects Version/s, Fix Version/s
  if (entry.en === 'Affects Version') {
    GLOSSARY_BY_NORM.set('affects versions', entry);
    GLOSSARY_BY_NORM.set('affects version/s', entry);
  }
  if (entry.en === 'Fix Version') {
    GLOSSARY_BY_NORM.set('fix versions', entry);
    GLOSSARY_BY_NORM.set('fix version/s', entry);
  }
  if (entry.en === 'Created') {
    GLOSSARY_BY_NORM.set('만듦', entry);
    GLOSSARY_BY_NORM.set('만든 날짜', entry);
    GLOSSARY_BY_NORM.set('생성됨', entry);
  }
}

export function lookupJiraFieldStandard(header: string): JiraFieldEntry | null {
  const norm = normalizeHeaderKey(header);
  if (!norm) return null;
  return GLOSSARY_BY_NORM.get(norm) || GLOSSARY_BY_NORM.get(norm.replace(/\s+/g, '')) || null;
}

interface RolePatternDef {
  role: ColumnRole;
  exact: RegExp[];
  loose: RegExp[];
  exclude?: RegExp[];
}

const ROLE_PATTERNS: RolePatternDef[] = [
  {
    role: 'key',
    exact: [
      /^issue\s*key$/i,
      /^key$/i,
      /^이슈\s*키$/i,
      /^키$/i,
      /^티켓\s*키?$/i,
      /^이슈\s*번호$/i,
      /^jira\s*key$/i,
    ],
    loose: [/^ticket\s*id$/i, /^issue\s*id$/i, /^이슈\s*id$/i, /^id$/i],
    exclude: [
      /assignee|reporter|creator|project|parent|sprint|component|version|label|status|account|external|custom/i,
      /담당자|개발자|어싸이니|처리자|보고자|리포터|등록자|제보자|생성자|작성자|프로젝트|상위|스프린트|구성\s*요소|컴포넌트|레이블|라벨|상태/,
    ],
  },
  {
    role: 'created',
    exact: [
      /^created$/i,
      /^date\s*created$/i,
      /^created\s*(date|time|at)$/i,
      /^생성\s*(일|일시|날짜|시간|됨)$/i,
      /^만듦$/,
      /^만든\s*(날짜|시간|일|일시)$/i,
      /^등록\s*(일|일시|날짜)$/i,
      /^접수\s*(일|일시|날짜)$/i,
      /^작성\s*(일|일시|날짜)$/i,
    ],
    loose: [/created/i, /만든\s*(날|시)/],
    exclude: [/creator|reporter|account|생성자|만든\s*사람|작성자|보고자|리포터|등록자|제보자/i],
  },
  {
    role: 'updated',
    exact: [
      /^updated$/i,
      /^date\s*updated$/i,
      /^updated\s*(date|time|at)$/i,
      /^수정\s*(일|일시|날짜|시간|됨)$/i,
      /^업데이트\s*(됨|날짜|일시|일|시간)?$/i,
      /^변경\s*(됨|날짜|일시|일|시간)$/i,
    ],
    loose: [/updated/i, /last\s*modified/i],
    exclude: [/updater|status\s*category|상태\s*범주|수정자|변경자|업데이트한\s*사람|last\s*viewed|마지막\s*조회/i],
  },
  {
    role: 'resolved',
    exact: [
      /^resolved$/i,
      /^date\s*resolved$/i,
      /^resolved\s*(date|time|at)$/i,
      /^해결\s*(일|일시|날짜|시간|됨)$/i,
      /^완료\s*(일|일시|날짜|시간|됨)$/i,
      /^종료\s*(일|일시|날짜|시간|됨)$/i,
    ],
    loose: [/resolved/i],
    exclude: [/unresolved|resolution|해결책|해결\s*(방법|결과|상태|사유)/i],
  },
  {
    role: 'resolution',
    exact: [
      /^resolution$/i,
      /^해결$/i,
      /^해결책$/i,
      /^해결\s*(방법|결과|상태|사유)$/i,
      /^처리\s*(결과|구분|유형)$/i,
      /^종결\s*(사유|결과)$/i,
      /^판정\s*(결과|구분)?$/i,
      /^조치\s*결과$/i,
    ],
    loose: [/resolution/i],
    exclude: [/해결됨|해결\s*(날짜|일|일시|시간)|resolved|\bdate\b|\btime\b|날짜|일시/i],
  },
  {
    role: 'status',
    exact: [
      /^status$/i,
      /^상태$/i,
      /^이슈\s*상태$/i,
      /^진행\s*상태$/i,
      /^최종\s*상태$/i,
      /^현재\s*상태$/i,
    ],
    loose: [/status/i],
    exclude: [/category|changed|범주|변경|resolution|해결/i],
  },
  {
    role: 'summary',
    exact: [/^summary$/i, /^요약$/i, /^title$/i, /^제목$/i, /^이슈\s*제목$/i],
    loose: [/summary|title/i, /^내용$/i],
    exclude: [/parent|상위|epic|에픽|project|프로젝트|description|설명/i],
  },
  {
    role: 'issueType',
    exact: [
      /^issue\s*type$/i,
      /^work\s*type$/i,
      /^issuetype$/i,
      /^이슈\s*유형$/i,
      /^업무\s*유형$/i,
      /^유형$/i,
      /^type$/i,
    ],
    loose: [/issue\s*type|work\s*type|issuetype/i, /^(구분|분류)$/i],
    exclude: [/link|링크|parent|상위|project|프로젝트/i],
  },
  {
    role: 'labels',
    exact: [/^labels?$/i, /^레이블$/i, /^라벨$/i, /^tags?$/i, /^태그$/i],
    loose: [/label/i],
    exclude: [/custom|커스텀/i],
  },
  {
    role: 'priority',
    exact: [/^priority$/i, /^우선\s*순위$/i, /^심각도$/i, /^severity$/i],
    loose: [/priority|severity/i],
    exclude: [/\bid\b/i],
  },
  {
    role: 'component',
    exact: [
      /^components?$/i,
      /^component\/s$/i,
      /^구성\s*요소$/i,
      /^컴포넌트$/i,
      /^영역$/i,
      /^모듈$/i,
      /^기능$/i,
      /^도메인$/i,
    ],
    loose: [/component/i],
    exclude: [/\bid\b|lead|리드|책임자/i],
  },
  {
    role: 'reporter',
    exact: [
      /^reporter$/i,
      /^보고자$/i,
      /^리포터$/i,
      /^등록자$/i,
      /^제보자$/i,
      /^작성자$/i,
      /^creator$/i,
      /^생성자$/i,
    ],
    loose: [/reporter/i, /보고자|리포터/],
    exclude: [
      /\bid\b|account|email|이메일|아이디|계정|assignee|담당자|개발자|어싸이니|처리자|lead|책임자|\bdate\b|\btime\b|날짜|일시|생성일|등록일|작성일/i,
    ],
  },
  {
    role: 'assignee',
    exact: [/^assignee$/i, /^담당자$/i, /^개발자$/i, /^어싸이니$/i, /^처리자$/i],
    loose: [/assignee/i, /담당자|개발자|어싸이니/],
    exclude: [
      /\bid\b|account|email|이메일|아이디|계정|reporter|보고자|리포터|creator|생성자|작성자|등록자|제보자|lead|책임자/i,
    ],
  },
  {
    role: 'linkedIssues',
    exact: [
      /^linked\s*issues?$/i,
      /^연결된?\s*이슈$/i,
      /^이슈\s*링크$/i,
      /^issue\s*links?$/i,
    ],
    loose: [
      /inward\s*issue\s*link/i,
      /outward\s*issue\s*link/i,
      /들어오는\s*이슈\s*링크/,
      /나가는\s*이슈\s*링크/,
      /연결된?\s*이슈/,
      /관련\s*이슈/,
      /중복\s*링크/,
      /issue\s*link/i,
      /linked\s*issue/i,
    ],
  },
];

function isExcluded(def: RolePatternDef, header: string): boolean {
  return Boolean(def.exclude && def.exclude.some((rx) => rx.test(header)));
}

function matchesRole(def: RolePatternDef, header: string, phase: 'exact' | 'loose'): boolean {
  if (isExcluded(def, header)) return false;
  const list = phase === 'exact' ? def.exact : def.loose;
  return list.some((rx) => rx.test(header));
}

export function detectHeaderLanguage(headers: string[]): 'ko' | 'en' | 'mixed' | 'unknown' {
  let koHits = 0;
  let enHits = 0;
  for (const h of headers) {
    const clean = h.replace(/\([^)]*\)/g, '').trim();
    if (!clean) continue;
    const hasKo = /[가-힣]/.test(clean);
    const enWithoutAcronyms = clean.replace(/\b(ID|URL)\b/gi, '');
    const hasEn = /[A-Za-z]{2,}/.test(enWithoutAcronyms);
    if (hasKo && !hasEn) koHits++;
    else if (hasEn && !hasKo) enHits++;
    else if (hasKo && hasEn) {
      koHits++;
      enHits++;
    }
  }
  if (koHits === 0 && enHits === 0) return 'unknown';
  if (koHits > 0 && enHits > 0) return 'mixed';
  return koHits > 0 ? 'ko' : 'en';
}

export function autoDetectHeaderRow(rows: string[][]): number {
  if (rows.length <= 1) return 0;
  const maxCheck = Math.min(8, rows.length);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < maxCheck; i++) {
    const row = rows[i];
    const nonEmpty = row.filter((c) => c.trim().length > 0).length;
    if (nonEmpty === 0) continue;

    let roleHits = 0;
    let glossaryHits = 0;
    const seenRoles = new Set<ColumnRole>();
    for (const cell of row) {
      const clean = cell.trim();
      if (!clean) continue;
      if (lookupJiraFieldStandard(clean)) {
        glossaryHits++;
      }
      for (const def of ROLE_PATTERNS) {
        if (
          !seenRoles.has(def.role) &&
          (matchesRole(def, clean, 'exact') || matchesRole(def, clean, 'loose'))
        ) {
          roleHits++;
          seenRoles.add(def.role);
          break;
        }
      }
    }

    const score = roleHits * 10 + glossaryHits * 4 + nonEmpty;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function autoMapColumns(headers: string[]): Partial<Record<ColumnRole, number>> {
  const mapping: Partial<Record<ColumnRole, number>> = {};
  const usedCols = new Set<number>();

  // Pass 1: exact official Jira KO/EN header names first (prevents Status Category / Issue id / Resolved vs Resolution collisions)
  for (const def of ROLE_PATTERNS) {
    if (mapping[def.role] !== undefined) continue;
    for (const pattern of def.exact) {
      const idx = headers.findIndex((h, colIdx) => {
        if (usedCols.has(colIdx)) return false;
        const clean = h.trim();
        return !isExcluded(def, clean) && pattern.test(clean);
      });
      if (idx !== -1) {
        mapping[def.role] = idx;
        usedCols.add(idx);
        break;
      }
    }
  }

  // Pass 2: looser fallback patterns for remaining unmapped roles
  for (const def of ROLE_PATTERNS) {
    if (mapping[def.role] !== undefined) continue;
    for (const pattern of def.loose) {
      const idx = headers.findIndex((h, colIdx) => {
        if (usedCols.has(colIdx)) return false;
        const clean = h.trim();
        return !isExcluded(def, clean) && pattern.test(clean);
      });
      if (idx !== -1) {
        mapping[def.role] = idx;
        usedCols.add(idx);
        break;
      }
    }
  }

  return mapping;
}

export function parseDatasetConfig(cfg: DatasetConfig): ParsedDataset {
  const detectedDelimiter = cfg.delimiter === 'auto' ? detectDelimiter(cfg.rawText) : cfg.delimiter;
  const rows = parseDelimited(cfg.rawText, detectedDelimiter);
  if (!rows.length) {
    return {
      id: cfg.id,
      serviceName: cfg.serviceName,
      headers: [],
      rows: [],
      headerRow: 0,
      detectedDelimiter,
      mapping: cfg.mapping,
      dataRowCount: 0,
      sourceFileName: cfg.sourceFileName,
      dateOrder: cfg.dateOrder,
    };
  }

  const headerRow = Math.max(0, Math.min(cfg.headerRow, rows.length - 1));
  const rawHeaders = rows[headerRow] || [];
  const maxCols = rows.reduce((m, r) => Math.max(m, r.length), rawHeaders.length);
  const headers: string[] = [];
  for (let i = 0; i < maxCols; i++) {
    const h = (rawHeaders[i] || '').trim();
    headers.push(h || `열 ${i + 1}`);
  }

  const dataRows = rows.slice(headerRow + 1);
  return {
    id: cfg.id,
    serviceName: cfg.serviceName,
    headers,
    rows: dataRows,
    headerRow,
    detectedDelimiter,
    mapping: cfg.mapping,
    dataRowCount: dataRows.length,
    sourceFileName: cfg.sourceFileName,
    dateOrder: cfg.dateOrder,
  };
}

export function profileDatasetColumns(parsed: ParsedDataset): ColumnProfile[] {
  const roleByIndex = new Map<number, ColumnRole>();
  (Object.entries(parsed.mapping) as Array<[ColumnRole, number | undefined]>).forEach(([r, idx]) => {
    if (typeof idx === 'number') roleByIndex.set(idx, r);
  });

  return parsed.headers.map((header, index) => {
    const freq = new Map<string, number>();
    let emptyCount = 0;
    for (const row of parsed.rows) {
      const val = (row[index] || '').trim();
      if (!val) {
        emptyCount++;
        continue;
      }
      freq.set(val, (freq.get(val) || 0) + 1);
    }

    const topValues = [...freq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([value, count]) => ({ value, count }));

    return {
      index,
      header,
      role: roleByIndex.get(index),
      emptyCount,
      uniqueCount: freq.size,
      topValues,
    };
  });
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

export interface ParsedDateParts {
  y: number;
  m: number;
  d: number | null;
  wasAmbiguous?: boolean;
  swappedFromOrder?: boolean;
}

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (y < 1990 || y > 2100) return false;
  if (m < 1 || m > 12) return false;
  if (d < 1 || d > 31) return false;
  const daysInMo = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= daysInMo;
}

export function parseDateParts(raw: string, dateOrder: DateOrder = 'MDY'): ParsedDateParts | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;

  let cleanS = s;
  const isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})[T\s]/);
  if (isoMatch) {
    cleanS = isoMatch[1];
  }

  let m = cleanS.match(/^(\d{4})[-/.년\s]+(\d{1,2})(?:[-/.월\s]+(\d{1,2}))?/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = m[3] !== undefined ? Number(m[3]) : null;
    if (d === null) {
      if (y >= 1990 && y <= 2100 && mo >= 1 && mo <= 12) {
        return { y, m: mo, d: null };
      }
    } else {
      if (isValidCalendarDate(y, mo, d)) {
        return { y, m: mo, d };
      }
    }
  }

  m = s.match(/^(\d{1,2})[/\s-]+([A-Za-z]{3})[a-z]*[/\s-]+(\d{2,4})/);
  if (m) {
    const day = Number(m[1]);
    const monStr = m[2].toLowerCase();
    const monNum = MONTH_MAP[monStr];
    if (monNum) {
      let y = Number(m[3]);
      if (y < 100) y += 2000;
      const mo = Number(monNum);
      if (isValidCalendarDate(y, mo, day)) {
        return { y, m: mo, d: day };
      }
    }
  }

  m = s.match(/^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})(?:\s|$)/);
  if (m) {
    const monNum = MONTH_MAP[m[1].toLowerCase()];
    const day = Number(m[2]);
    const y = Number(m[3]);
    if (monNum && isValidCalendarDate(y, Number(monNum), day)) {
      return { y, m: Number(monNum), d: day };
    }
  }

  m = s.match(/^(\d{1,2})[/\s.-]+(\d{1,2})월[/\s.-]+(\d{2,4})/);
  if (m) {
    const day = Number(m[1]);
    const mo = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (isValidCalendarDate(y, mo, day)) {
      return { y, m: mo, d: day };
    }
  }

  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = parseFloat(s);
    if (serial >= 30000 && serial <= 80000) {
      const utcDays = Math.floor(serial - 25569);
      const dt = new Date(utcDays * 86400 * 1000);
      if (!isNaN(dt.getTime())) {
        const y = dt.getUTCFullYear();
        const mo = dt.getUTCMonth() + 1;
        const d = dt.getUTCDate();
        if (isValidCalendarDate(y, mo, d)) {
          return { y, m: mo, d };
        }
      }
    }
    return null;
  }

  m = s.match(/^(\d{1,4})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    let p1 = Number(m[1]);
    let p2 = Number(m[2]);
    let p3 = Number(m[3]);

    let y: number, mo: number, d: number;
    let wasAmbiguous = false;
    let swappedFromOrder = false;

    if (p1 >= 32 || m[1].length === 4) {
      y = p1 < 100 ? p1 + 2000 : p1;
      mo = p2;
      d = p3;
    } else if (m[3].length === 4) {
      y = p3;
      if (p1 > 12 && p2 <= 12) {
        d = p1;
        mo = p2;
        swappedFromOrder = dateOrder === 'MDY';
      } else if (p2 > 12 && p1 <= 12) {
        mo = p1;
        d = p2;
        swappedFromOrder = dateOrder === 'DMY';
      } else {
        wasAmbiguous = true;
        if (p1 > 12) {
          d = p1;
          mo = p2;
        } else if (p2 > 12) {
          mo = p1;
          d = p2;
        } else {
          if (dateOrder === 'DMY') {
            d = p1;
            mo = p2;
          } else {
            mo = p1;
            d = p2;
          }
        }
      }
    } else if (p1 >= 20 && p3 < 20) {
      y = p1 < 100 ? p1 + 2000 : p1;
      mo = p2;
      d = p3;
    } else {
      y = p3 < 100 ? p3 + 2000 : p3;
      const twoDigitYearAmbiguous =
        m[1].length <= 2 && m[3].length <= 2 && p1 <= 31 && p2 <= 12 && p3 <= 31;
      if (p1 > 12 && p2 <= 12) {
        d = p1;
        mo = p2;
        if (twoDigitYearAmbiguous) wasAmbiguous = true;
      } else if (p2 > 12 && p1 <= 12) {
        mo = p1;
        d = p2;
      } else {
        wasAmbiguous = true;
        if (dateOrder === 'DMY') {
          d = p1;
          mo = p2;
        } else {
          mo = p1;
          d = p2;
        }
      }
    }

    if (isValidCalendarDate(y, mo, d)) {
      return { y, m: mo, d, wasAmbiguous, swappedFromOrder };
    }
  }

  return null;
}

/**
 * Parses wide variety of Jira / Excel date formats into `YYYY-MM`.
 */
export function parseMonth(raw: string, dateOrder: DateOrder = 'MDY'): string | null {
  const parts = parseDateParts(raw, dateOrder);
  if (!parts) return null;
  return `${parts.y}-${String(parts.m).padStart(2, '0')}`;
}

export function normalizeText(v: string): string {
  return String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function normalizeTitleForDup(title: string): string {
  return String(title ?? '')
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' ') // strip bracket tags like [중복], [iOS], (긴급)
    .replace(/[^a-z0-9가-힣]/g, '')
    .trim();
}

/**
 * Extracts service prefix from a Jira Issue Key.
 * Examples:
 *  - "PAY-101" -> "PAY"
 *  - "AUTH_204" -> "AUTH"
 *  - "WEB.12" -> "WEB"
 *  - "SRCH 301" -> "SRCH"
 *  - "ABC123" -> "ABC"
 */
export function extractKeyPrefix(key: string): string {
  const clean = String(key ?? '').trim().toUpperCase();
  if (!clean) return 'UNKNOWN';
  const delimMatch = clean.match(/^([A-Z0-9가-힣]+?)[-_.\s]+\d/);
  if (delimMatch) return delimMatch[1];
  const dashSplit = clean.split(/[-_.]/)[0];
  if (dashSplit && dashSplit !== clean) return dashSplit;
  const alphaLead = clean.match(/^([A-Z가-힣]+)\d+/);
  if (alphaLead) return alphaLead[1];
  return clean;
}

