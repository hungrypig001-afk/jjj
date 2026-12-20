import { AppStep, ResultsTab } from '../types/jira';

const NAV_STATE_KEY = '__wetaNav';

export interface NavState {
  step?: AppStep;
  inputDatasetId?: string;
  criteriaTab?: string;
  roundsService?: string;
  resultsTab?: ResultsTab;
  summaryView?: string;
  resultsService?: string;
  breakdownTab?: string;
  breakdownScope?: 'all' | 'byService';
  breakdownSort?: string;
  roundGroupBy?: 'service' | 'month' | 'flat';
  heatmapMode?: string;
  barDetailMode?: 'simple' | 'detail';
  rateMetric?: 'validRate' | 'decidedValidRate';
  listCat?: string;
  listService?: string;
  listMonth?: string;
  listRoundId?: string;
}

function readRawState(): Record<string, unknown> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.history.state;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Record<string, unknown>;
    }
  } catch {
    // Ignore restricted history access
  }
  return {};
}

export function getCurrentNavState(): NavState {
  const raw = readRawState();
  const nav = raw[NAV_STATE_KEY];
  if (nav && typeof nav === 'object' && !Array.isArray(nav)) {
    return nav as NavState;
  }
  return {};
}

function isSameNav(a: NavState, b: NavState): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof NavState>;
  for (const k of keys) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

export function replaceNavPatch(patch: Partial<NavState>): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = readRawState();
    const prev = getCurrentNavState();
    const next: NavState = { ...prev, ...patch };
    if (isSameNav(prev, next)) return;
    window.history.replaceState({ ...raw, [NAV_STATE_KEY]: next }, '');
  } catch {
    // Ignore restricted history access
  }
}

export function pushNavPatch(patch: Partial<NavState>): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = readRawState();
    const prev = getCurrentNavState();
    const next: NavState = { ...prev, ...patch };
    if (isSameNav(prev, next)) return;
    window.history.pushState({ ...raw, [NAV_STATE_KEY]: next }, '');
  } catch {
    // Ignore restricted history access
  }
}

export function subscribeNavPop(listener: (nav: NavState) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: PopStateEvent) => {
    const raw = event.state;
    const nav =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? ((raw as Record<string, unknown>)[NAV_STATE_KEY] as NavState | undefined)
        : undefined;
    listener(nav && typeof nav === 'object' ? nav : {});
  };
  window.addEventListener('popstate', handler);
  return () => window.removeEventListener('popstate', handler);
}
