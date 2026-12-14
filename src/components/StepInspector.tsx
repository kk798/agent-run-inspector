import { useMemo } from 'react';
import { z } from 'zod';
import { validateArgs } from '../analysis/detectors';
import { TOOLS } from '../data/tools';
import { formatOffset, formatTokens, ISSUE_LABEL, STEP_LABEL } from '../format';
import type { Issue, QuoteCheck, Run } from '../types';
import { IssueIcon } from './Badges';

interface StepInspectorProps {
  run: Run;
  index: number;
  issues: Issue[] | undefined;
  quoteChecks: QuoteCheck[];
  onSelect: (index: number) => void;
}

export function StepInspector({ run, index, issues, quoteChecks, onSelect }: StepInspectorProps) {
  const step = run.steps[index];
  const partner = useMemo(() => {
    if (!step?.callId) return undefined;
    return run.steps.find((s) => s.callId === step.callId && s.index !== step.index);
  }, [run, step]);

  if (!step) return <aside className="inspector empty">Select a step.</aside>;

  // Imported sessions use tools this demo has no contract for; only validate calls we have a schema for.
  const schemaErrors =
    step.kind === 'tool_call' && step.tool && (TOOLS[step.tool] || run.source !== 'claude-code')
      ? validateArgs(TOOLS[step.tool], step.args)
      : [];

  return (
    <aside className="inspector" aria-label={`Step ${step.index} details`}>
      <header className="inspector-head">
        <h3>
          Step {step.index} <span className={`tl-kind kind-${step.kind}`}>{STEP_LABEL[step.kind]}</span>
        </h3>
        <p className="muted mono">
          {formatOffset(step.t)}
          {step.tokensIn + step.tokensOut > 0 ? ` · ${formatTokens(step.tokensIn)} in / ${formatTokens(step.tokensOut)} out` : ''}
        </p>
      </header>

      {issues?.map((issue) => (
        <div key={issue.id} className={`callout sev-${issue.severity}`} role="note">
          <strong>
            <IssueIcon kind={issue.kind} /> {ISSUE_LABEL[issue.kind]}: {issue.title}
          </strong>
          <p>{issue.detail}</p>
        </div>
      ))}

      {step.kind === 'tool_call' && (
        <section>
          <h4>
            Call <code>{step.tool}</code>
          </h4>
          <pre className="code">{JSON.stringify(step.args ?? {}, null, 2)}</pre>
          {step.tool && !TOOLS[step.tool] && run.source === 'claude-code' ? (
            <p className="muted">No contract defined for {step.tool}; arguments not validated.</p>
          ) : schemaErrors.length === 0 ? (
            <p className="ok">✓ Arguments match the {step.tool} contract</p>
          ) : (
            <ul className="errors">
              {schemaErrors.map((e) => (
                <li key={e}>✗ {e}</li>
              ))}
            </ul>
          )}
          {step.tool && TOOLS[step.tool] && (
            <details className="contract">
              <summary>Contract for {step.tool} (Zod → JSON Schema)</summary>
              <pre className="code">{JSON.stringify(z.toJSONSchema((TOOLS[step.tool] as (typeof TOOLS)[string]).schema), null, 2)}</pre>
            </details>
          )}
          {partner && (
            <button type="button" className="link" onClick={() => onSelect(partner.index)}>
              View result (step {partner.index}) →
            </button>
          )}
        </section>
      )}

      {step.kind === 'tool_result' && (
        <section>
          <h4>
            Output of <code>{step.tool}</code>
          </h4>
          <pre className="code wrap">{step.text}</pre>
          {partner && (
            <button type="button" className="link" onClick={() => onSelect(partner.index)}>
              ← View call (step {partner.index})
            </button>
          )}
        </section>
      )}

      {step.kind !== 'tool_call' && step.kind !== 'tool_result' && (
        <section>
          {step.kind === 'error' && step.tool && (
            <h4>
              <code>{step.tool}</code> failed
            </h4>
          )}
          <p className="step-text">{step.text}</p>
          {step.kind === 'error' && partner && (
            <button type="button" className="link" onClick={() => onSelect(partner.index)}>
              ← View call (step {partner.index})
            </button>
          )}
        </section>
      )}

      {step.kind === 'handoff' && typeof step.confidence === 'number' && (
        <section>
          <h4>Self-reported confidence</h4>
          <meter min={0} max={1} low={0.6} optimum={1} value={step.confidence} aria-label="Confidence">
            {Math.round(step.confidence * 100)}%
          </meter>{' '}
          <span className="mono">{Math.round(step.confidence * 100)}%</span>
        </section>
      )}

      {step.kind === 'final' && step.quotes && (
        <section>
          <h4>Cited evidence</h4>
          {step.quotes.length === 0 ? (
            <p className="muted">No evidence cited.</p>
          ) : (
            <ul className="quotes">
              {quoteChecks.map((q) => (
                <li key={q.quote} className={q.verified ? 'verified' : 'unverified'}>
                  <q>{q.quote}</q>
                  {q.verified ? (
                    <button type="button" className="link" onClick={() => onSelect(q.sourceStep as number)}>
                      ✓ found in step {q.sourceStep}
                    </button>
                  ) : (
                    <span className="bad">✗ not in any tool output</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </aside>
  );
}
