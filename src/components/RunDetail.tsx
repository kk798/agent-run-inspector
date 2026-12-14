import { useCallback, type KeyboardEvent } from 'react';
import { formatCost, formatDate, formatDuration, formatTokens } from '../format';
import type { Tab } from '../hooks/useHashRoute';
import type { Analysis, Decision, DisplayStatus, Review, Run } from '../types';
import { StatusBadge } from './Badges';
import { ContextPanel, EvalPanel, IssuesPanel } from './Panels';
import { ReviewGate } from './ReviewGate';
import { StepInspector } from './StepInspector';
import { Timeline } from './Timeline';

interface RunDetailProps {
  run: Run;
  analysis: Analysis;
  status: DisplayStatus;
  review: Review | undefined;
  tab: Tab;
  step: number;
  onNavigate: (tab: Tab, step: number) => void;
  onDecide: (decision: Decision, reason: string) => void;
  onClearReview: () => void;
  onBack: () => void;
}

const TABS: Array<[Tab, string]> = [
  ['timeline', 'Timeline'],
  ['issues', 'Issues'],
  ['eval', 'Eval'],
  ['context', 'Context'],
];

export function RunDetail({ run, analysis, status, review, tab, step, onNavigate, onDecide, onClearReview, onBack }: RunDetailProps) {
  const m = analysis.metrics;
  const goTo = useCallback((index: number) => onNavigate('timeline', index), [onNavigate]);

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = TABS.findIndex(([t]) => t === tab);
    const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = TABS[(i + delta + TABS.length) % TABS.length] as [Tab, string];
    onNavigate(next[0], step);
    document.getElementById(`tab-${next[0]}`)?.focus();
  };

  return (
    <article className="detail" aria-labelledby="run-title">
      <header className="detail-head">
        <button type="button" className="link back" onClick={onBack}>
          ← All runs
        </button>
        <div className="detail-title-row">
          <div>
            <h2 id="run-title">{run.task}</h2>
            <p className="muted">
              <span className="mono">{run.id}</span> · {run.agent} · {run.model} · {formatDate(run.startedAt)} ·{' '}
              {run.source === 'claude-code' ? (
                <span className="badge source-badge">Imported session</span>
              ) : (
                <>
                  harness outcome: <span className="mono">{run.outcome}</span>
                </>
              )}
            </p>
          </div>
          <StatusBadge status={status} />
        </div>
        <dl className="metrics">
          <div>
            <dt>Steps</dt>
            <dd>{m.steps.toLocaleString('en-US')}</dd>
          </div>
          <div>
            <dt>Tool calls</dt>
            <dd>{m.toolCalls.toLocaleString('en-US')}</dd>
          </div>
          <div>
            <dt>Tokens in / out</dt>
            <dd>
              {formatTokens(m.tokensIn)} / {formatTokens(m.tokensOut)}
            </dd>
          </div>
          <div>
            <dt>Cost</dt>
            <dd>{formatCost(m.costUsd)}</dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{formatDuration(m.durationMs)}</dd>
          </div>
          <div>
            <dt>Issues</dt>
            <dd className={analysis.issues.length ? 'bad' : 'ok'}>{analysis.issues.length}</dd>
          </div>
        </dl>
        <ReviewGate analysis={analysis} review={review} onDecide={onDecide} onClear={onClearReview} />
      </header>

      <div className="tabs" role="tablist" aria-label="Run views" onKeyDown={onTabKey}>
        {TABS.map(([t, label]) => (
          <button
            key={t}
            id={`tab-${t}`}
            type="button"
            role="tab"
            aria-selected={tab === t}
            aria-controls={`panel-${t}`}
            tabIndex={tab === t ? 0 : -1}
            className={`tab${tab === t ? ' on' : ''}`}
            onClick={() => onNavigate(t, step)}
          >
            {label}
            {t === 'issues' && analysis.issues.length > 0 ? <span className="count-pill">{analysis.issues.length}</span> : null}
          </button>
        ))}
      </div>

      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className={`panel panel-${tab}`}>
        {tab === 'timeline' && (
          <div className="timeline-split">
            <Timeline run={run} issuesByStep={analysis.issuesByStep} selected={step} onSelect={goTo} />
            <StepInspector run={run} index={step} issues={analysis.issuesByStep.get(step)} quoteChecks={analysis.quoteChecks} onSelect={goTo} />
          </div>
        )}
        {tab === 'issues' && <IssuesPanel analysis={analysis} onGoTo={goTo} />}
        {tab === 'eval' && <EvalPanel analysis={analysis} onGoTo={goTo} />}
        {tab === 'context' && <ContextPanel run={run} />}
      </div>
    </article>
  );
}
