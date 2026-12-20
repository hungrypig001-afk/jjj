import { describe, expect, test } from 'bun:test';
import { parseDateParts, parseMonth } from '../src/utils/parser';
import { parseDay } from '../src/utils/qaRounds';

describe('Date Parsing (C.8 + Item 5)', () => {
  test('matches C.8 parsing matrix and preserves parseDay/parseMonth consistency', () => {
    const testCases: Array<{
      input: string;
      order?: 'MDY' | 'DMY';
      expectedDay: string | null;
      expectedMonth: string | null;
    }> = [
      { input: '2026-03-15 14:30', expectedDay: '2026-03-15', expectedMonth: '2026-03' },
      { input: '15/Mar/26 2:30 PM', expectedDay: '2026-03-15', expectedMonth: '2026-03' },
      { input: '15/03/2026', expectedDay: '2026-03-15', expectedMonth: '2026-03' },
      { input: '03/15/2026', expectedDay: '2026-03-15', expectedMonth: '2026-03' },
      { input: '15/3월/26 오후 2:30', expectedDay: '2026-03-15', expectedMonth: '2026-03' },
      { input: '26/03/15', expectedDay: '2026-03-15', expectedMonth: '2026-03' },
      { input: '2026.3.15.', expectedDay: '2026-03-15', expectedMonth: '2026-03' },
      { input: '2026-03', expectedDay: null, expectedMonth: '2026-03' },
      { input: '2026-03-15T00:30:00+09:00', expectedDay: '2026-03-15', expectedMonth: '2026-03' },
      { input: '46096', expectedDay: '2026-03-15', expectedMonth: '2026-03' },
      { input: '12345', expectedDay: null, expectedMonth: null },
      { input: '2026-02-31', expectedDay: null, expectedMonth: null },
      { input: '05/03/2026', order: 'MDY', expectedDay: '2026-05-03', expectedMonth: '2026-05' },
      { input: '05/03/2026', order: 'DMY', expectedDay: '2026-03-05', expectedMonth: '2026-03' },
    ];

    for (const tc of testCases) {
      const order = tc.order || 'MDY';
      expect(parseDay(tc.input, order)).toBe(tc.expectedDay);
      expect(parseMonth(tc.input, order)).toBe(tc.expectedMonth);
    }

    for (const inp of ['2026-03-15', '15/03/2026', '2026.3.15.', '46096']) {
      const d = parseDay(inp);
      const m = parseMonth(inp);
      if (d && m) {
        expect(d.slice(0, 7)).toBe(m);
      }
    }
  });

  test('Item 5(a): supports month-first English formats without TZ shift', () => {
    for (const inp of ['Mar 15, 2026 2:30 PM', 'March 15 2026', 'Mar 15, 2026']) {
      expect(parseDay(inp)).toBe('2026-03-15');
      expect(parseMonth(inp)).toBe('2026-03');
    }
  });

  test('Item 5(b): flags ambiguous 2-digit-year dates like 26/03/25 while preserving 26/03/15', () => {
    const p15 = parseDateParts('26/03/15', 'MDY');
    expect(p15).toMatchObject({ y: 2026, m: 3, d: 15 });

    const p25 = parseDateParts('26/03/25', 'MDY');
    expect(p25).toMatchObject({ y: 2025, m: 3, d: 26, wasAmbiguous: true });
  });
});
