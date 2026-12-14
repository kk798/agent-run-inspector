/** Core data model for recorded agent runs. Everything the UI shows is derived from these shapes. */

/** `user` = a later message from the person driving the agent (imported sessions only). */
export type StepKind = 'plan' | 'thought' | 'tool_call' | 'tool_result' | 'error' | 'handoff' | 'final' | 'user';

export interface Step {
  /** Position in the run, 0-based. */
  index: number;
  kind: StepKind;
  /** Milliseconds since the run started. */
  t: number;
  text: string;
  /** For tool_call / tool_result: the tool involved. */
  tool?: string;
  /** For tool_call: the arguments the agent sent. */
  args?: Record<string, unknown>;
  /** Pairs a tool_result with its tool_call. */
  callId?: string;
  tokensIn: number;
  tokensOut: number;
  /** For final steps: verbatim quotes the agent cites as evidence for its claims. */
  quotes?: string[];
  /** For handoff steps: the agent's self-reported confidence (0..1). */
  confidence?: number;
  /** Estimated USD cost of the model call this step came from, when the source records real usage. */
  costUsd?: number;
}

export interface ContextDoc {
  name: string;
  content: string;
}

export type AgentName = 'code-fixer' | 'support-triage' | 'claude-code';
/** Synthetic runs use the fictional models; imported runs carry the real model id. */
export type ModelName = 'orion-large' | 'orion-mini' | (string & {});

/** Where a run came from: the seeded generator, or a Claude Code session file the user imported. */
export type RunSource = 'synthetic' | 'claude-code';

/** What the harness recorded when the run ended. Detectors may still disagree with it. */
export type Outcome = 'success' | 'failure' | 'handoff';

export interface Run {
  id: string;
  agent: AgentName;
  model: ModelName;
  task: string;
  startedAt: string;
  outcome: Outcome;
  context: ContextDoc[];
  steps: Step[];
  /** Absent means synthetic. */
  source?: RunSource;
}

export type IssueKind =
  | 'loop'
  | 'schema'
  | 'phantom_quote'
  | 'context_leak'
  | 'cost_anomaly'
  | 'low_confidence'
  | 'repeated_failure';

export type Severity = 'high' | 'medium' | 'low';

export interface Issue {
  id: string;
  kind: IssueKind;
  severity: Severity;
  title: string;
  detail: string;
  /** The step a reviewer should look at first. */
  stepIndex: number;
}

export interface QuoteCheck {
  quote: string;
  verified: boolean;
  /** Step whose output contains the quote, when verified. */
  sourceStep?: number;
}

export interface RunMetrics {
  steps: number;
  toolCalls: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  durationMs: number;
}

export type AutoStatus = 'passed' | 'failed' | 'needs_review';
export type Decision = 'approved' | 'rejected';
export type DisplayStatus = AutoStatus | Decision;

export interface RubricCheck {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
  stepIndex?: number;
}

export interface Analysis {
  runId: string;
  issues: Issue[];
  quoteChecks: QuoteCheck[];
  metrics: RunMetrics;
  status: AutoStatus;
  rubric: RubricCheck[];
  issuesByStep: Map<number, Issue[]>;
}

export interface Review {
  decision: Decision;
  reason: string;
  at: string;
}
