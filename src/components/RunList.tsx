import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { formatCost, formatDate, formatDuration, ISSUE_LABEL, STATUS_LABEL } from '../format';
import type { Reviews } from '../hooks/useReviews';
import { applyFilters, DEFAULT_FILTERS, displayStatus, type RunFilters, type SortKey } from '../runFilters';
import type { Analysis, DisplayStatus, IssueKind, Run } from '../types';
import { IssueChips, StatusBadge } from './Badges';

interface RunListProps {
  runs: Run[];
  analyses: Map<string, Analysis>;
  reviews: Reviews;
  selectedId: string | null;
  onOpen: (runId: string) => void;
}

export interface RunListHandle {
  focusSearch: () => void;
  focusList: () => void;
  move: (delta: number) => void;
  openActive: () => void;
}

const STATUSES: DisplayStatus[] = ['needs_review', 'failed', 'passed', 'approved', 'rejected'];
const ISSUES = Object.keys(ISSUE_LABEL) as IssueKind[];
const SORTS: Array<[SortKey, string]> = [
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['issues', 'Most severe issues'],
  ['cost', 'Highest cost'],
  ['duration', 'Longest duration'],
  ['steps', 'Most steps'],
];

export const RunList = forwardRef<RunListHandle, RunListProps>(function RunList({ runs, analyses, reviews, selectedId, onOpen }, ref) {
  const [filters, setFilters] = useState<RunFilters>(DEFAULT_FILTERS);
  const visible = useMemo(() => applyFilters(runs, analyses, reviews, filters), [runs, analyses, reviews, filters]);
  const [active, setActive] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const i = selectedId ? visible.findIndex((r) => r.id === selectedId) : -1;
    setActive((prev) => (i >= 0 ? i : Math.min(prev, Math.max(0, visible.length - 1))));
  }, [selectedId, visible]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const move = (delta: number) => setActive((i) => Math.min(Math.max(0, i + delta), visible.length - 1));
  const openActive = () => {
    const run = visible[active];
    if (run) onOpen(run.id);
  };

  useImperativeHandle(ref, () => ({
    focusSearch: () => searchRef.current?.focus(),
    focusList: () => listRef.current?.focus(),
    move,
    openActive,
  }));

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'j') move(1);
    else if (e.key === 'ArrowUp' || e.key === 'k') move(-1);
    else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(visible.length - 1);
    else if (e.key === 'Enter') openActive();
    else return;
    e.preventDefault();
  };

  const set = <K extends keyof RunFilters>(key: K, value: RunFilters[K]) => setFilters((f) => ({ ...f, [key]: value }));
  const counts = useMemo(() => {
    const c: Partial<Record<DisplayStatus, number>> = {};
    for (const a of analyses.values()) {
      const s = displayStatus(a, reviews);
      c[s] = (c[s] ?? 0) + 1;
    }
    return c;
  }, [analyses, reviews]);

  const activeRun = visible[active];

  return (
    <div className="runlist">
      <div className="filters">
        <label className="search">
          <span className="sr-only">Search runs</span>
          <input
            ref={searchRef}
            type="search"
            placeholder="Search task, run id, agent…  ( / )"
            value={filters.query}
            onChange={(e) => set('query', e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'Enter') {
                e.preventDefault();
                listRef.current?.focus();
              }
            }}
          />
        </label>
        <div className="filter-row">
          <label>
            <span className="sr-only">Status</span>
            <select value={filters.status} onChange={(e) => set('status', e.target.value as RunFilters['status'])} aria-label="Filter by status">
              <option value="all">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]} ({counts[s] ?? 0})
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Issue type</span>
            <select value={filters.issue} onChange={(e) => set('issue', e.target.value as RunFilters['issue'])} aria-label="Filter by issue type">
              <option value="all">All issue types</option>
              <option value="any">Any issue</option>
              <option value="none">No issues</option>
              {ISSUES.map((k) => (
                <option key={k} value={k}>
                  {ISSUE_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Sort</span>
            <select value={filters.sort} onChange={(e) => set('sort', e.target.value as SortKey)} aria-label="Sort runs">
              {SORTS.map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="count" aria-live="polite">
          Showing {visible.length} of {runs.length} runs
        </p>
      </div>

      {visible.length === 0 ? (
        <div className="empty small">
          <p>No runs match these filters.</p>
          <button type="button" className="link" onClick={() => setFilters(DEFAULT_FILTERS)}>
            Clear filters
          </button>
        </div>
      ) : (
        <ul
          ref={listRef}
          className="runs"
          role="listbox"
          aria-label="Runs"
          tabIndex={0}
          aria-activedescendant={activeRun ? `run-opt-${activeRun.id}` : undefined}
          onKeyDown={onKeyDown}
        >
          {visible.map((run, i) => {
            const a = analyses.get(run.id) as Analysis;
            const status = displayStatus(a, reviews);
            return (
              <li
                key={run.id}
                id={`run-opt-${run.id}`}
                data-index={i}
                role="option"
                aria-selected={run.id === selectedId}
                className={`run-row${i === active ? ' active' : ''}${run.id === selectedId ? ' selected' : ''}`}
                onClick={() => {
                  setActive(i);
                  onOpen(run.id);
                }}
              >
                <div className="run-row-top">
                  <span className="mono run-id">{run.id}</span>
                  <span className="muted">{run.agent}</span>
                  <StatusBadge status={status} />
                </div>
                <div className="run-task">{run.task}</div>
                <div className="run-row-bottom">
                  <IssueChips issues={a.issues} />
                  <span className="run-stats muted">
                    {a.metrics.steps.toLocaleString('en-US')} steps · {formatDuration(a.metrics.durationMs)} · {formatCost(a.metrics.costUsd)}
                  </span>
                </div>
                <div className="run-date muted">{formatDate(run.startedAt)}</div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
});
