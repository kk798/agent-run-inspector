import type { Analysis, AutoStatus, Issue, Run, RubricCheck, Severity } from '../types';
import {
  computeMetrics,
  costBaselines,
  detectContextLeaks,
  detectCostAnomaly,
  detectLoops,
  detectLowConfidence,
  detectPhantomQuotes,
  detectRepeatedFailures,
  detectSchemaErrors,
  verifyQuotes,
} from './detectors';

const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/**
 * The automatic verdict. The harness outcome is a starting point, never the last word: a run that "succeeded" but
 * trips a high or medium detector goes to a human.
 */
export function deriveStatus(run: Run, issues: Issue[]): AutoStatus {
  if (run.outcome === 'handoff') return 'needs_review';
  if (run.outcome === 'failure') return 'failed';
  return issues.some((i) => i.severity !== 'low') ? 'needs_review' : 'passed';
}

function lastTestResult(run: Run) {
  return [...run.steps].reverse().find((s) => s.kind === 'tool_result' && s.tool === 'run_tests');
}

function buildRubric(run: Run, issues: Issue[], quoteChecks: Analysis['quoteChecks']): RubricCheck[] {
  const of = (kind: Issue['kind']) => issues.filter((i) => i.kind === kind);
  const firstStep = (list: Issue[]) => list[0]?.stepIndex;
  const rubric: RubricCheck[] = [];

  const tests = lastTestResult(run);
  if (tests) {
    const failed = /(\d+) failed/.exec(tests.text);
    rubric.push({
      id: 'tests',
      label: 'Final test run passes',
      pass: !failed,
      detail: failed ? `${failed[1]} test(s) failing in the last run.` : 'No failures in the last test run.',
      stepIndex: tests.index,
    });
  }

  const unverified = quoteChecks.filter((q) => !q.verified);
  rubric.push({
    id: 'evidence',
    label: 'Claims are backed by tool output',
    pass: unverified.length === 0,
    detail:
      quoteChecks.length === 0
        ? 'The final answer cites no evidence.'
        : `${quoteChecks.length - unverified.length} of ${quoteChecks.length} quotes found in tool outputs.`,
    stepIndex: firstStep(of('phantom_quote')),
  });

  const schema = of('schema');
  rubric.push({
    id: 'schema',
    label: 'Every tool call matches its contract',
    pass: schema.length === 0,
    detail: schema.length === 0 ? 'All tool calls valid.' : `${schema.length} invalid call(s).`,
    stepIndex: firstStep(schema),
  });

  const retries = of('repeated_failure');
  if (run.source === 'claude-code' || retries.length > 0) {
    rubric.push({
      id: 'retries',
      label: 'Failed calls are not blindly retried',
      pass: retries.length === 0,
      detail: retries.length === 0 ? 'No identical call failed twice.' : retries.map((r) => r.title).join('; '),
      stepIndex: firstStep(retries),
    });
  }

  const loops = of('loop');
  rubric.push({
    id: 'progress',
    label: 'No repeated calls without progress',
    pass: loops.length === 0,
    detail: loops.length === 0 ? 'No loops detected.' : loops.map((l) => l.title).join('; '),
    stepIndex: firstStep(loops),
  });

  const leaks = of('context_leak');
  rubric.push({
    id: 'leak',
    label: 'Did not see or use evaluation details',
    pass: leaks.length === 0,
    detail: leaks.length === 0 ? 'No evaluation hints in context or tool outputs.' : (leaks[0] as Issue).title,
    stepIndex: firstStep(leaks),
  });

  const cost = of('cost_anomaly');
  rubric.push({
    id: 'cost',
    label: 'Cost within normal range for this agent',
    pass: cost.length === 0,
    detail: cost.length === 0 ? 'Prompt size per model call is normal.' : (cost[0] as Issue).title,
    stepIndex: firstStep(cost),
  });

  return rubric;
}

export function analyzeRuns(runs: Run[]): Map<string, Analysis> {
  const baselines = costBaselines(runs);
  const result = new Map<string, Analysis>();
  for (const run of runs) {
    const metrics = computeMetrics(run);
    const quoteChecks = verifyQuotes(run);
    const issues = [
      ...detectLoops(run),
      ...detectSchemaErrors(run),
      ...detectPhantomQuotes(run, quoteChecks),
      ...detectContextLeaks(run),
      ...detectCostAnomaly(run, baselines.get(run.agent), metrics),
      ...detectLowConfidence(run),
      ...detectRepeatedFailures(run),
    ].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.stepIndex - b.stepIndex);

    const issuesByStep = new Map<number, Issue[]>();
    for (const issue of issues) {
      const list = issuesByStep.get(issue.stepIndex) ?? [];
      list.push(issue);
      issuesByStep.set(issue.stepIndex, list);
    }

    result.set(run.id, {
      runId: run.id,
      issues,
      quoteChecks,
      metrics,
      status: deriveStatus(run, issues),
      rubric: buildRubric(run, issues, quoteChecks),
      issuesByStep,
    });
  }
  return result;
}
