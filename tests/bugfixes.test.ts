import { suggestStrictVerdict } from '../src/utils/engine';
import { getPriorityRank } from '../src/utils/hqStats';

function testPriorityRanking() {
  console.log('Testing Priority Ranking (B.5)...');
  const testCases = [
    { label: 'Highest', expected: 0 },
    { label: '최상', expected: 0 },
    { label: '매우 높음', expected: 0 },
    { label: 'High', expected: 2 },
    { label: '상', expected: 2 },
    { label: 'Medium', expected: 3 },
    { label: '중', expected: 3 },
    { label: 'Low', expected: 4 },
    { label: '하', expected: 4 },
    { label: 'Lowest', expected: 5 },
    { label: '최하', expected: 5 },
    { label: '매우 낮음', expected: 5 },
    { label: 'Trivial', expected: 5 },
  ];

  for (const tc of testCases) {
    const rank = getPriorityRank(tc.label);
    if (rank !== tc.expected) {
      throw new Error(`Priority "${tc.label}" expected rank ${tc.expected}, got ${rank}`);
    }
  }
  console.log('Priority Ranking test passed!');
}

function testResolutionUnresolved() {
  console.log('Testing Resolution Unresolved (A.1)...');
  const r1 = suggestStrictVerdict(['role:status', 'role:resolution'], ['Open', 'Unresolved'], 'Open', 'Unresolved');
  if (r1.verdict !== 'pending') {
    throw new Error(`Open + Unresolved expected 'pending', got '${r1.verdict}'`);
  }

  const r2 = suggestStrictVerdict(['role:status', 'role:resolution'], ['In Progress', 'Unresolved'], 'In Progress', 'Unresolved');
  if (r2.verdict !== 'pending') {
    throw new Error(`In Progress + Unresolved expected 'pending', got '${r2.verdict}'`);
  }

  const r3 = suggestStrictVerdict(['role:status', 'role:resolution'], ['QA Testing', 'Unresolved'], 'QA Testing', 'Unresolved');
  if (r3.verdict !== 'review') {
    throw new Error(`QA Testing + Unresolved expected 'review', got '${r3.verdict}'`);
  }
  console.log('Resolution Unresolved test passed!');
}

function runTests() {
  testPriorityRanking();
  testResolutionUnresolved();
  console.log('All bugfix tests passed successfully!');
}

runTests();
