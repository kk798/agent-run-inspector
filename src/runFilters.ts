import type { Reviews } from './hooks/useReviews';
import type { Analysis, DisplayStatus, IssueKind, Run } from './types';

export type SortKey = 'newest' | 'oldest' | 'cost' | 'duration' | 'steps' | 'issues';

export interface RunFilters {
  query: string;
  status: DisplayStatus | 'all';
  issue: IssueKind | 'any' | 'none' | 'all';
  sort: SortKey;
}

export const DEFAULT_FILTERS: RunFilters = { query: '', status: 'all', issue: 'all', sort: 'newest' };

export function displayStatus(analysis: Analysis, reviews: Reviews): DisplayStatus {
  return reviews[analysis.runId]?.decision ?? analysis.status;
}

const SEV = { high: 3, medium: 2, low: 1 } as const;
const issueScore = (a: Analysis) => a.issues.reduce((sum, i) => sum + SEV[i.severity], 0);

export function applyFilters(runs: Run[], analyses: Map<string, Analysis>, reviews: Reviews, f: RunFilters): Run[] {
  const q = f.query.trim().toLowerCase();
  const out = runs.filter((run) => {
    const a = analyses.get(run.id);
    if (!a) return false;
    if (q && !`${run.id} ${run.task} ${run.agent} ${run.model}`.toLowerCase().includes(q)) return false;
    if (f.status !== 'all' && displayStatus(a, reviews) !== f.status) return false;
    if (f.issue === 'any' && a.issues.length === 0) return false;
    if (f.issue === 'none' && a.issues.length > 0) return false;
    if (f.issue !== 'all' && f.issue !== 'any' && f.issue !== 'none' && !a.issues.some((i) => i.kind === f.issue)) return false;
    return true;
  });
  const metric = (run: Run) => analyses.get(run.id) as Analysis;
  const by: Record<SortKey, (a: Run, b: Run) => number> = {
    newest: (a, b) => b.startedAt.localeCompare(a.startedAt),
    oldest: (a, b) => a.startedAt.localeCompare(b.startedAt),
    cost: (a, b) => metric(b).metrics.costUsd - metric(a).metrics.costUsd,
    duration: (a, b) => metric(b).metrics.durationMs - metric(a).metrics.durationMs,
    steps: (a, b) => metric(b).metrics.steps - metric(a).metrics.steps,
    issues: (a, b) => issueScore(metric(b)) - issueScore(metric(a)),
  };
  return out.sort(by[f.sort]);
}
