import { describe, expect, it } from 'vitest';
import { analyzeRuns } from '../analysis/analyze';
import type { IssueKind } from '../types';
import { generateRunsWithTruth, type Scenario } from './generate';

describe('generateRuns', () => {
  it('is deterministic for a seed', () => {
    expect(JSON.stringify(generateRunsWithTruth(7))).toBe(JSON.stringify(generateRunsWithTruth(7)));
  });

  it('varies with the seed', () => {
    expect(JSON.stringify(generateRunsWithTruth(7).runs)).not.toBe(JSON.stringify(generateRunsWithTruth(8).runs));
  });

  it('produces about 40 runs with unique ids and well-formed steps', () => {
    const { runs } = generateRunsWithTruth();
    expect(runs.length).toBeGreaterThanOrEqual(40);
    expect(new Set(runs.map((r) => r.id)).size).toBe(runs.length);
    for (const run of runs) {
      run.steps.forEach((s, i) => expect(s.index).toBe(i));
      for (let i = 1; i < run.steps.length; i++) {
        expect((run.steps[i] as { t: number }).t).toBeGreaterThan((run.steps[i - 1] as { t: number }).t);
      }
    }
  });

  it('includes several very long runs for rendering performance', () => {
    const long = generateRunsWithTruth().runs.filter((r) => r.steps.length >= 2000);
    expect(long.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...long.map((r) => r.steps.length))).toBeGreaterThan(4500);
  });
});

/** The detectors never see the scenario label; this checks they recover it from the data alone. */
describe('detectors against generated ground truth', () => {
  const expected: Record<Scenario, IssueKind[]> = {
    success: [],
    honest_failure: [],
    long_clean: [],
    loop: ['loop'],
    long_loop: ['loop'],
    schema: ['schema'],
    phantom_quote: ['phantom_quote'],
    context_leak: ['context_leak'],
    cost_blowup: ['cost_anomaly'],
    long_blowup: ['cost_anomaly'],
    handoff: ['low_confidence'],
  };

  for (const seed of [20261211, 1, 99]) {
    it(`finds exactly the planted failure kinds (seed ${seed})`, () => {
      const { runs, truth } = generateRunsWithTruth(seed);
      const analyses = analyzeRuns(runs);
      for (const run of runs) {
        const kinds = [...new Set(analyses.get(run.id)?.issues.map((i) => i.kind))].sort();
        expect({ id: run.id, kinds }).toEqual({ id: run.id, kinds: [...expected[truth[run.id] as Scenario]].sort() });
      }
    });
  }

  it('passes clean runs and sends planted problems on successful runs to review', () => {
    const { runs, truth } = generateRunsWithTruth();
    const analyses = analyzeRuns(runs);
    for (const run of runs) {
      const status = analyses.get(run.id)?.status;
      if (truth[run.id] === 'success' || truth[run.id] === 'long_clean') expect(status).toBe('passed');
      if (truth[run.id] === 'phantom_quote' || truth[run.id] === 'context_leak') expect(status).toBe('needs_review');
    }
  });
});
