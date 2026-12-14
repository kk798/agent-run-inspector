import { memo, useEffect, useMemo, type CSSProperties, type KeyboardEvent } from 'react';
import { formatOffset, formatTokens, STEP_LABEL, summarize } from '../format';
import { NO_VIRTUALIZATION, PERF_MODE, perfEnd, perfStart } from '../perf';
import type { Issue, Run, Step } from '../types';
import { SeverityDot } from './Badges';
import { VirtualList } from './VirtualList';

export const ROW_HEIGHT = 40;

interface TimelineProps {
  run: Run;
  issuesByStep: Map<number, Issue[]>;
  selected: number;
  onSelect: (index: number) => void;
}

const worst = (issues: Issue[] | undefined) =>
  issues?.some((i) => i.severity === 'high') ? 'high' : issues?.some((i) => i.severity === 'medium') ? 'medium' : issues?.length ? 'low' : null;

const Row = memo(function Row({
  step,
  issues,
  selected,
  style,
  onSelect,
  total,
}: {
  step: Step;
  issues: Issue[] | undefined;
  selected: boolean;
  style: CSSProperties;
  onSelect: (i: number) => void;
  total: number;
}) {
  const sev = worst(issues);
  const label = step.kind === 'tool_call' || step.kind === 'tool_result' || (step.kind === 'error' && step.tool) ? `${STEP_LABEL[step.kind]} · ${step.tool ?? ''}` : STEP_LABEL[step.kind];
  return (
    <div
      id={`step-${step.index}`}
      data-step={step.index}
      role="option"
      aria-selected={selected}
      aria-posinset={step.index + 1}
      aria-setsize={total}
      className={`tl-row kind-${step.kind}${selected ? ' selected' : ''}${sev ? ` flagged sev-${sev}` : ''}`}
      style={style}
      onClick={() => onSelect(step.index)}
    >
      <span className="tl-index mono">{step.index}</span>
      <span className={`tl-kind kind-${step.kind}`}>{label}</span>
      <span className="tl-text">{step.kind === 'tool_call' ? argsPreview(step) : summarize(step.text, { preferLast: step.tool === 'run_tests' })}</span>
      <span className="tl-meta mono muted">{formatOffset(step.t)}</span>
      <span className="tl-meta mono muted">{step.tokensIn + step.tokensOut > 0 ? formatTokens(step.tokensIn + step.tokensOut) : ''}</span>
      <span className="tl-flag">{sev ? <SeverityDot severity={sev} /> : null}</span>
    </div>
  );
});

function argsPreview(step: Step): string {
  const entries = Object.entries(step.args ?? {});
  if (entries.length === 0) return '(no arguments)';
  return entries
    .map(([k, v]) => `${k}=${typeof v === 'string' ? JSON.stringify(v.length > 60 ? `${v.slice(0, 57)}…` : v) : JSON.stringify(v)}`)
    .join('  ');
}

export function Timeline({ run, issuesByStep, selected, onSelect }: TimelineProps) {
  const flagged = useMemo(() => [...issuesByStep.keys()].sort((a, b) => a - b), [issuesByStep]);

  useEffect(() => {
    perfEnd('openLongestRun', () => {
      if (!PERF_MODE) return;
      perfStart('jumpToLastStep');
      onSelect(run.steps.length - 1);
    });
    // Measures only the first paint of each run, so onSelect/run.steps are intentionally not dependencies.
  }, [run.id]);

  useEffect(() => {
    perfEnd('jumpToLastStep');
  }, [selected]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = run.steps.length - 1;
    const page = 15;
    let next: number | null = null;
    if (e.key === 'ArrowDown' || e.key === 'j') next = selected + 1;
    else if (e.key === 'ArrowUp' || e.key === 'k') next = selected - 1;
    else if (e.key === 'PageDown') next = selected + page;
    else if (e.key === 'PageUp') next = selected - page;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    else if (e.key === 'n') next = flagged.find((i) => i > selected) ?? flagged[0] ?? null;
    else if (e.key === 'p') next = [...flagged].reverse().find((i) => i < selected) ?? flagged[flagged.length - 1] ?? null;
    if (next === null) return;
    e.preventDefault();
    onSelect(Math.min(Math.max(0, next), last));
  };

  return (
    <div className="timeline">
      <div className="tl-head" aria-hidden="true">
        <span>#</span>
        <span>Kind</span>
        <span>Content</span>
        <span>Time</span>
        <span>Tokens</span>
        <span />
      </div>
      <VirtualList
        className="tl-body"
        items={run.steps}
        rowHeight={ROW_HEIGHT}
        ariaLabel={`Steps of ${run.id}`}
        activeDescendant={`step-${selected}`}
        scrollToIndex={selected}
        virtualize={!NO_VIRTUALIZATION}
        onKeyDown={onKeyDown}
        renderRow={(step, _i, style) => (
          <Row
            key={step.index}
            step={step}
            issues={issuesByStep.get(step.index)}
            selected={step.index === selected}
            style={style}
            onSelect={onSelect}
            total={run.steps.length}
          />
        )}
      />
      <p className="tl-foot muted">
        {run.steps.length.toLocaleString('en-US')} steps · {flagged.length} flagged · <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>n</kbd>/
        <kbd>p</kbd> next/previous issue
      </p>
    </div>
  );
}
