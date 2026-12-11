import { useEffect, useId, useState } from 'react';
import { formatDate } from '../format';
import type { Analysis, Decision, Review } from '../types';

export const MIN_REASON = 10;

interface ReviewGateProps {
  analysis: Analysis;
  review: Review | undefined;
  onDecide: (decision: Decision, reason: string) => void;
  onClear: () => void;
}

/** Human approval gate: nothing is approved or rejected without a written reason. */
export function ReviewGate({ analysis, review, onDecide, onClear }: ReviewGateProps) {
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const reasonId = useId();
  const errorId = useId();

  useEffect(() => {
    setDecision(null);
    setReason('');
    setTouched(false);
  }, [analysis.runId]);

  if (review) {
    return (
      <section className={`gate decided ${review.decision}`} aria-label="Review decision">
        <p>
          <strong>{review.decision === 'approved' ? '✓ Approved' : '✗ Rejected'}</strong>{' '}
          <span className="muted">{formatDate(review.at)}</span>
        </p>
        <p className="gate-reason">“{review.reason}”</p>
        <button type="button" className="link" onClick={onClear}>
          Change decision
        </button>
      </section>
    );
  }

  const blocking = analysis.issues.filter((i) => i.severity !== 'low').length;
  const tooShort = reason.trim().length < MIN_REASON;
  const showError = touched && tooShort;

  return (
    <form
      className="gate"
      aria-label="Review this run"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (decision && !tooShort) onDecide(decision, reason);
      }}
    >
      <fieldset>
        <legend>Your decision</legend>
        {blocking > 0 && (
          <p className="gate-hint">
            {blocking} issue{blocking > 1 ? 's' : ''} flagged. Check {blocking > 1 ? 'them' : 'it'} before approving.
          </p>
        )}
        <div className="segmented" role="radiogroup" aria-label="Decision">
          {(['approved', 'rejected'] as const).map((d) => (
            <label key={d} className={`seg ${d}${decision === d ? ' on' : ''}`}>
              <input type="radio" name="decision" value={d} checked={decision === d} onChange={() => setDecision(d)} />
              {d === 'approved' ? 'Approve' : 'Reject'}
            </label>
          ))}
        </div>
        <label htmlFor={reasonId} className="gate-label">
          Reason <span className="muted">(required, at least {MIN_REASON} characters)</span>
        </label>
        <textarea
          id={reasonId}
          value={reason}
          rows={2}
          onChange={(e) => setReason(e.target.value)}
          onBlur={() => setTouched(true)}
          aria-invalid={showError}
          aria-describedby={showError ? errorId : undefined}
          placeholder={decision === 'rejected' ? 'e.g. Claimed tests passed but the last run shows 1 failure.' : 'e.g. Fix is minimal and the full suite passes.'}
        />
        {showError && (
          <p id={errorId} className="bad small">
            Write a short reason so the decision can be audited later.
          </p>
        )}
        <button type="submit" className="btn primary" disabled={!decision || tooShort}>
          {decision === 'rejected' ? 'Reject run' : 'Approve run'}
        </button>
      </fieldset>
    </form>
  );
}
