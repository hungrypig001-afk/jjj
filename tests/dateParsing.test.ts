import { parseMonth } from '../src/utils/parser';
import { parseDay } from '../src/utils/qaRounds';

function testDateParsingTable() {
  console.log('Testing C.8 Date Parsing Table...');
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
    const day = parseDay(tc.input, tc.order || 'MDY');
    const month = parseMonth(tc.input, tc.order || 'MDY');
    if (day !== tc.expectedDay || month !== tc.expectedMonth) {
      throw new Error(
        `Input "${tc.input}" (order: ${tc.order || 'MDY'}): expected day=${tc.expectedDay}, month=${tc.expectedMonth}; got day=${day}, month=${month}`
      );
    }
  }

  const sampleInputs = ['2026-03-15', '15/03/2026', '2026.3.15.', '46096'];
  for (const inp of sampleInputs) {
    const d = parseDay(inp);
    const m = parseMonth(inp);
    if (d && m) {
      const derivedMonth = d.slice(0, 7);
      if (derivedMonth !== m) {
        throw new Error(`Month mismatch for "${inp}": parseDay month is ${derivedMonth}, parseMonth is ${m}`);
      }
    }
  }

  console.log('C.8 Date Parsing Table tests passed!');
}

testDateParsingTable();
