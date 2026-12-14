import type { DisplayStatus, IssueKind, StepKind } from './types';

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(Math.floor(s % 60)).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export function formatOffset(ms: number): string {
  return `+${formatDuration(ms)}`;
}

export function formatCost(usd: number): string {
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 100) return `$${usd.toFixed(2)}`;
  return `$${Math.round(usd).toLocaleString('en-US')}`;
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

const DATE_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

export function formatDate(iso: string): string {
  return `${DATE_FMT.format(new Date(iso))} UTC`;
}

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  passed: 'Passed',
  failed: 'Failed',
  needs_review: 'Needs review',
  approved: 'Approved',
  rejected: 'Rejected',
};

export const ISSUE_LABEL: Record<IssueKind, string> = {
  loop: 'Loop',
  schema: 'Invalid tool call',
  phantom_quote: 'Unsupported claim',
  context_leak: 'Context leak',
  cost_anomaly: 'Context bloat',
  low_confidence: 'Low confidence',
  repeated_failure: 'Repeated failure',
};

export const STEP_LABEL: Record<StepKind, string> = {
  plan: 'Plan',
  thought: 'Thought',
  tool_call: 'Tool call',
  tool_result: 'Result',
  error: 'Error',
  handoff: 'Handoff',
  final: 'Final',
  user: 'User',
};

const clean = (line: string) => line.replace(/^[=\-\s]+|[=\-\s]+$/g, '');

/**
 * One-line summary for timeline rows. Test output is summarised by its last line ("3 failed, 45 passed"), which is
 * what a reviewer scans for; everything else by its first meaningful line.
 */
export function summarize(text: string, opts: { preferLast?: boolean; max?: number } = {}): string {
  const lines = text.split('\n').map(clean).filter((l) => /[\p{L}\p{N}]/u.test(l));
  const line = (opts.preferLast ? lines[lines.length - 1] : lines[0]) ?? '';
  const max = opts.max ?? 160;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
