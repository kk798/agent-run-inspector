import { ISSUE_LABEL, STATUS_LABEL } from '../format';
import type { DisplayStatus, Issue, IssueKind, Severity } from '../types';

export function StatusBadge({ status }: { status: DisplayStatus }) {
  return <span className={`badge status-${status}`}>{STATUS_LABEL[status]}</span>;
}

const ICON: Record<IssueKind, string> = {
  loop: '↻',
  schema: '{}',
  phantom_quote: '❝',
  context_leak: '⚑',
  cost_anomaly: '$',
  low_confidence: '?',
  repeated_failure: '✕',
};

export function IssueIcon({ kind }: { kind: IssueKind }) {
  return (
    <span className="issue-icon" aria-hidden="true">
      {ICON[kind]}
    </span>
  );
}

export function SeverityDot({ severity }: { severity: Severity }) {
  return <span className={`sev-dot sev-${severity}`} role="img" aria-label={`${severity} severity`} />;
}

/** One chip per issue kind, worst severity wins, count when more than one. */
export function IssueChips({ issues }: { issues: Issue[] }) {
  const byKind = new Map<IssueKind, { count: number; severity: Severity }>();
  const rank = { high: 0, medium: 1, low: 2 } as const;
  for (const i of issues) {
    const cur = byKind.get(i.kind);
    if (!cur) byKind.set(i.kind, { count: 1, severity: i.severity });
    else byKind.set(i.kind, { count: cur.count + 1, severity: rank[i.severity] < rank[cur.severity] ? i.severity : cur.severity });
  }
  if (byKind.size === 0) return null;
  return (
    <span className="chips">
      {[...byKind].map(([kind, { count, severity }]) => (
        <span key={kind} className={`chip sev-${severity}`} title={ISSUE_LABEL[kind]}>
          <IssueIcon kind={kind} />
          {ISSUE_LABEL[kind]}
          {count > 1 ? ` ×${count}` : ''}
        </span>
      ))}
    </span>
  );
}
