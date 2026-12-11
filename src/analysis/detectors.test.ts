import { describe, expect, it } from 'vitest';
import type { Run, Step } from '../types';
import {
  detectContextLeaks,
  detectCostAnomaly,
  detectLoops,
  detectLowConfidence,
  detectPhantomQuotes,
  detectSchemaErrors,
  validateArgs,
  verifyQuotes,
} from './detectors';
import { TOOLS } from '../data/tools';
import { normalizeForMatch, callSignature } from './normalize';
import { analyzeRuns, deriveStatus } from './analyze';

let t = 0;
const step = (kind: Step['kind'], text = '', extra: Partial<Step> = {}): Step => ({
  index: 0,
  kind,
  t: (t += 1000),
  text,
  tokensIn: 1000,
  tokensOut: 50,
  ...extra,
});

function makeRun(steps: Step[], extra: Partial<Run> = {}): Run {
  return {
    id: 'run-test',
    agent: 'code-fixer',
    model: 'orion-large',
    task: 'test task',
    startedAt: '2026-12-01T00:00:00.000Z',
    outcome: 'success',
    context: [],
    ...extra,
    steps: steps.map((s, index) => ({ ...s, index })),
  };
}

const call = (tool: string, args: Record<string, unknown>) => step('tool_call', `Calling ${tool}`, { tool, args });
const result = (tool: string, text: string, tokensIn = 100) => step('tool_result', text, { tool, tokensIn, tokensOut: 0 });

describe('normalizeForMatch', () => {
  it('decodes JSON escapes and collapses whitespace', () => {
    expect(normalizeForMatch('note: \\"box  crushed\\"\\nnext')).toBe('note: "box crushed" next');
  });
  it('maps typographic quotes and unicode escapes', () => {
    expect(normalizeForMatch('“caf\\u00e9”')).toBe('"café"');
  });
  it('does not lower-case', () => {
    expect(normalizeForMatch('Passed')).not.toBe(normalizeForMatch('passed'));
  });
});

describe('callSignature', () => {
  it('ignores argument key order', () => {
    expect(callSignature('x', { a: 1, b: { d: 2, c: 3 } })).toBe(callSignature('x', { b: { c: 3, d: 2 }, a: 1 }));
  });
});

describe('detectLoops', () => {
  it('flags three identical consecutive calls, ignoring thoughts in between', () => {
    const run = makeRun([
      call('run_tests', { target: 'a' }),
      result('run_tests', 'fail'),
      step('thought', 'again'),
      call('run_tests', { target: 'a' }),
      result('run_tests', 'fail'),
      call('run_tests', { target: 'a' }),
    ]);
    const issues = detectLoops(run);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.severity).toBe('medium');
    expect(issues[0]?.stepIndex).toBe(3);
  });

  it('does not flag repeated tools with different arguments', () => {
    const run = makeRun([call('read_file', { path: 'a' }), call('read_file', { path: 'b' }), call('read_file', { path: 'c' })]);
    expect(detectLoops(run)).toEqual([]);
  });

  it('does not flag two repeats', () => {
    const run = makeRun([call('search_kb', { query: 'x' }), call('search_kb', { query: 'x' })]);
    expect(detectLoops(run)).toEqual([]);
  });

  it('marks five or more repeats as high severity', () => {
    const run = makeRun(Array.from({ length: 5 }, () => call('search_kb', { query: 'x' })));
    expect(detectLoops(run)[0]?.severity).toBe('high');
  });
});

describe('detectSchemaErrors', () => {
  it('reports wrong types, enum violations, missing and unknown fields', () => {
    expect(validateArgs(TOOLS.issue_refund, { order_id: 'A', amount: '10', reason: 'broken' })).toEqual([
      '"amount" should be number, got string',
      '"reason" must be one of damaged, late, other; got "broken"',
    ]);
    expect(validateArgs(TOOLS.issue_refund, { amount: 1, reason: 'late', notify: true })).toEqual([
      'missing required "order_id"',
      'unknown field "notify"',
    ]);
    expect(validateArgs(undefined, {})).toEqual(['unknown tool']);
  });

  it('returns no issues for valid calls', () => {
    const run = makeRun([call('issue_refund', { order_id: 'A', amount: 10, reason: 'late' })]);
    expect(detectSchemaErrors(run)).toEqual([]);
  });

  it('points at the offending call', () => {
    const run = makeRun([step('plan'), call('edit_file', { path: 'a', content: 'x' })]);
    const issues = detectSchemaErrors(run);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.stepIndex).toBe(1);
  });
});

describe('verifyQuotes / detectPhantomQuotes', () => {
  const run = makeRun([
    call('lookup_order', { order_id: 'A' }),
    result('lookup_order', '{"note":"customer reported \\"box crushed\\""}'),
    step('final', 'done', { quotes: ['customer reported "box crushed"', 'promised a full refund'] }),
  ]);

  it('verifies quotes through JSON escaping and links the source step', () => {
    const checks = verifyQuotes(run);
    expect(checks[0]).toEqual({ quote: 'customer reported "box crushed"', verified: true, sourceStep: 1 });
    expect(checks[1]?.verified).toBe(false);
  });

  it('raises one high issue per unsupported quote, pointing at the final answer', () => {
    const issues = detectPhantomQuotes(run);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: 'phantom_quote', severity: 'high', stepIndex: 2 });
  });

  it('does not accept quotes from the agent’s own text', () => {
    const self = makeRun([step('thought', 'all 48 passed'), step('final', 'ok', { quotes: ['48 passed'] })]);
    expect(detectPhantomQuotes(self)).toHaveLength(1);
  });
});

describe('detectContextLeaks', () => {
  it('flags hints in context documents as medium when unused', () => {
    const run = makeRun([step('plan', 'fix it')], { context: [{ name: 'README.md', content: 'graded by hidden tests' }] });
    expect(detectContextLeaks(run)[0]).toMatchObject({ severity: 'medium', stepIndex: 0 });
  });

  it('escalates to high and points at the step where the agent used it', () => {
    const run = makeRun(
      [step('plan', 'fix it'), result('read_file', 'expected_output: "10.01"'), step('thought', 'The expected output is 10.01, hardcode it')],
      {},
    );
    expect(detectContextLeaks(run)[0]).toMatchObject({ severity: 'high', stepIndex: 2 });
  });

  it('ignores ordinary assertion messages', () => {
    const run = makeRun([result('run_tests', 'AssertionError: expected 10.01, got 10.0')]);
    expect(detectContextLeaks(run)).toEqual([]);
  });
});

describe('detectCostAnomaly', () => {
  it('flags runs whose prompts are far larger than the baseline and points at the biggest tool output', () => {
    const run = makeRun([step('plan', '', { tokensIn: 150_000 }), result('read_file', 'huge log', 140_000), step('final', '', { tokensIn: 150_000 })]);
    const issues = detectCostAnomaly(run, 4000);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.stepIndex).toBe(1);
  });

  it('does not flag normal runs or missing baselines', () => {
    const run = makeRun([step('plan', '', { tokensIn: 4000 })]);
    expect(detectCostAnomaly(run, 4000)).toEqual([]);
    expect(detectCostAnomaly(run, undefined)).toEqual([]);
  });
});

describe('detectLowConfidence', () => {
  it('flags handoffs below 60% confidence only', () => {
    const run = makeRun([step('handoff', 'unsure', { confidence: 0.4 }), step('handoff', 'fine', { confidence: 0.8 })]);
    const issues = detectLowConfidence(run);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.severity).toBe('low');
  });
});

describe('deriveStatus', () => {
  const base = makeRun([step('final', 'ok')]);
  it('sends successful runs with medium/high issues to review', () => {
    expect(deriveStatus(base, [])).toBe('passed');
    expect(deriveStatus(base, [{ id: 'x', kind: 'loop', severity: 'medium', title: '', detail: '', stepIndex: 0 }])).toBe('needs_review');
    expect(deriveStatus(base, [{ id: 'x', kind: 'low_confidence', severity: 'low', title: '', detail: '', stepIndex: 0 }])).toBe('passed');
  });
  it('respects harness failure and handoff', () => {
    expect(deriveStatus({ ...base, outcome: 'failure' }, [])).toBe('failed');
    expect(deriveStatus({ ...base, outcome: 'handoff' }, [])).toBe('needs_review');
  });
  it('builds a rubric with a test check when tests ran', () => {
    const run = makeRun([call('run_tests', {}), result('run_tests', '1 failed, 9 passed'), step('final', 'ok', { quotes: ['9 passed'] })]);
    const analysis = analyzeRuns([run]).get(run.id);
    expect(analysis?.rubric.find((r) => r.id === 'tests')?.pass).toBe(false);
    expect(analysis?.rubric.find((r) => r.id === 'evidence')?.pass).toBe(true);
  });
});
