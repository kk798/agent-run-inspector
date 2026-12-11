import { useCallback, useEffect, useMemo, useRef } from 'react';
import { analyzeRuns } from './analysis/analyze';
import { RunDetail } from './components/RunDetail';
import { RunList, type RunListHandle } from './components/RunList';
import { generateRuns } from './data/generate';
import { useHashRoute, type Tab } from './hooks/useHashRoute';
import { useReviews } from './hooks/useReviews';
import { PERF_MODE, perfStart } from './perf';
import { displayStatus } from './runFilters';
import type { Run } from './types';

interface AppProps {
  /** Injected in tests; the demo generates its synthetic data set. */
  runs?: Run[];
}

const isTyping = (el: Element | null) => !!el && (el.matches('input, textarea, select') || (el as HTMLElement).isContentEditable);

export default function App({ runs: injected }: AppProps) {
  const runs = useMemo(() => injected ?? generateRuns(), [injected]);
  const analyses = useMemo(() => analyzeRuns(runs), [runs]);
  const { reviews, decide, clear } = useReviews();
  const [route, navigate] = useHashRoute();
  const listRef = useRef<RunListHandle>(null);

  const run = route.runId ? runs.find((r) => r.id === route.runId) : undefined;
  const analysis = run ? analyses.get(run.id) : undefined;

  const runId = run?.id ?? null;
  const onNavigate = useCallback(
    (tab: Tab, step: number) => navigate({ runId, tab, step }, { replace: true }),
    [navigate, runId],
  );

  const needsReview = useMemo(
    () => [...analyses.values()].filter((a) => displayStatus(a, reviews) === 'needs_review').length,
    [analyses, reviews],
  );

  useEffect(() => {
    if (!PERF_MODE) return;
    const longest = [...runs].sort((a, b) => b.steps.length - a.steps.length)[0];
    if (!longest) return;
    perfStart('openLongestRun');
    navigate({ runId: longest.id, tab: 'timeline', step: 0 }, { replace: true });
  }, [runs, navigate]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = document.activeElement;
      if (e.key === '/' && !isTyping(target)) {
        e.preventDefault();
        listRef.current?.focusSearch();
        return;
      }
      if (e.key === 'Escape' && route.runId) {
        navigate({ runId: null, tab: 'timeline', step: null });
        listRef.current?.focusList();
        return;
      }
      // j/k/Enter drive the run list unless focus is in a field or a list that handles its own keys.
      if (isTyping(target) || (target && target.closest('[role="listbox"], [role="tablist"], form'))) return;
      if (e.key === 'j') listRef.current?.move(1);
      else if (e.key === 'k') listRef.current?.move(-1);
      else if (e.key === 'Enter') listRef.current?.openActive();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [route.runId, navigate]);

  return (
    <div className={`app${run ? ' has-selection' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden="true" />
          <h1>Agent Run Inspector</h1>
        </div>
        <p className="topbar-stats muted">
          {runs.length} runs · <strong>{needsReview}</strong> need review
        </p>
        <p className="topbar-keys muted" aria-label="Keyboard shortcuts">
          <kbd>/</kbd> search <kbd>j</kbd>
          <kbd>k</kbd> move <kbd>Enter</kbd> open <kbd>Esc</kbd> back
        </p>
      </header>
      <main className="layout">
        <aside className="runs-pane" aria-label="Run list">
          <RunList
            ref={listRef}
            runs={runs}
            analyses={analyses}
            reviews={reviews}
            selectedId={run?.id ?? null}
            onOpen={(id) => navigate({ runId: id, tab: 'timeline', step: 0 })}
          />
        </aside>
        <section className="detail-pane">
          {run && analysis ? (
            <RunDetail
              run={run}
              analysis={analysis}
              status={displayStatus(analysis, reviews)}
              review={reviews[run.id]}
              tab={route.tab}
              step={Math.min(route.step ?? 0, run.steps.length - 1)}
              onNavigate={onNavigate}
              onDecide={(decision, reason) => decide(run.id, decision, reason)}
              onClearReview={() => clear(run.id)}
              onBack={() => navigate({ runId: null, tab: 'timeline', step: null })}
            />
          ) : (
            <div className="empty welcome">
              <h2>Inspect an agent run</h2>
              <p className="muted">
                Pick a run to see every step the agent took, the issues the detectors found, and the eval checks. Runs that
                passed but tripped a detector are marked <strong>Needs review</strong> and wait for a human decision.
              </p>
              <p className="muted small">All data is synthetic, generated from a fixed seed.</p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
