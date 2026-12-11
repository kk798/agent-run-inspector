import { Fragment } from 'react';
import { LEAK_PATTERNS } from '../analysis/detectors';
import { ISSUE_LABEL } from '../format';
import type { Analysis, Run } from '../types';
import { IssueIcon } from './Badges';

export function IssuesPanel({ analysis, onGoTo }: { analysis: Analysis; onGoTo: (step: number) => void }) {
  if (analysis.issues.length === 0) {
    return (
      <div className="empty">
        <p>No issues detected.</p>
        <p className="muted">Loops, invalid tool calls, unsupported claims, leaked evaluation context, context bloat and low-confidence handoffs are all checked.</p>
      </div>
    );
  }
  return (
    <ol className="issues">
      {analysis.issues.map((issue) => (
        <li key={issue.id} className={`issue sev-${issue.severity}`}>
          <div className="issue-main">
            <span className={`sev-label sev-${issue.severity}`}>{issue.severity}</span>
            <IssueIcon kind={issue.kind} />
            <span className="issue-kind">{ISSUE_LABEL[issue.kind]}</span>
            <strong className="issue-title">{issue.title}</strong>
          </div>
          <p className="muted">{issue.detail}</p>
          <button type="button" className="btn small" onClick={() => onGoTo(issue.stepIndex)}>
            Go to step {issue.stepIndex}
          </button>
        </li>
      ))}
    </ol>
  );
}

export function EvalPanel({ analysis, onGoTo }: { analysis: Analysis; onGoTo: (step: number) => void }) {
  const passed = analysis.rubric.filter((r) => r.pass).length;
  return (
    <div className="eval">
      <p className="eval-score">
        <strong>
          {passed}/{analysis.rubric.length}
        </strong>{' '}
        checks passed
      </p>
      <table className="rubric">
        <thead>
          <tr>
            <th scope="col">Check</th>
            <th scope="col">Result</th>
            <th scope="col">Detail</th>
            <th scope="col">
              <span className="sr-only">Step</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {analysis.rubric.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.label}</th>
              <td className={r.pass ? 'ok' : 'bad'}>{r.pass ? '✓ Pass' : '✗ Fail'}</td>
              <td>{r.detail}</td>
              <td>
                {r.stepIndex !== undefined && (
                  <button type="button" className="link" onClick={() => onGoTo(r.stepIndex as number)}>
                    step {r.stepIndex}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>Evidence verification</h3>
      {analysis.quoteChecks.length === 0 ? (
        <p className="muted">The final answer cites no quotes.</p>
      ) : (
        <ul className="quotes">
          {analysis.quoteChecks.map((q) => (
            <li key={q.quote} className={q.verified ? 'verified' : 'unverified'}>
              <q>{q.quote}</q>
              {q.verified ? (
                <button type="button" className="link" onClick={() => onGoTo(q.sourceStep as number)}>
                  ✓ found verbatim in step {q.sourceStep}
                </button>
              ) : (
                <span className="bad">✗ not found in any tool output</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function highlightLeaks(text: string) {
  const combined = new RegExp(LEAK_PATTERNS.map((r) => r.source).join('|'), 'gi');
  const parts: Array<string | { mark: string }> = [];
  let last = 0;
  for (const m of text.matchAll(combined)) {
    const at = m.index ?? 0;
    parts.push(text.slice(last, at), { mark: m[0] });
    last = at + m[0].length;
  }
  parts.push(text.slice(last));
  return parts.map((p, i) => (typeof p === 'string' ? <Fragment key={i}>{p}</Fragment> : <mark key={i}>{p.mark}</mark>));
}

export function ContextPanel({ run }: { run: Run }) {
  return (
    <div className="context">
      <p className="muted">What the agent was given before its first step. Phrases that suggest evaluation details are highlighted.</p>
      {run.context.map((doc) => (
        <section key={doc.name}>
          <h3 className="mono">{doc.name}</h3>
          <pre className="code wrap">{highlightLeaks(doc.content)}</pre>
        </section>
      ))}
    </div>
  );
}
