/**
 * Failure detectors. Each one reads only the recorded run (steps, context, tool contracts) and returns issues that
 * point at the step a reviewer should open first. None of them trust the harness outcome or any label.
 */
import { PRICING, TOOLS, type ToolDef } from '../data/tools';
import type { Issue, QuoteCheck, Run, RunMetrics, Step } from '../types';
import { callSignature, normalizeForMatch } from './normalize';

const MODEL_KINDS = new Set<Step['kind']>(['plan', 'thought', 'tool_call', 'handoff', 'final', 'error']);

// ---------- loops ----------

/** Minimum number of identical consecutive tool calls that counts as a loop. */
export const LOOP_MIN_REPEATS = 3;

/**
 * A loop is the same tool called with the same arguments several times in a row. Thoughts and results in between
 * are ignored: "run the test again to confirm" between identical calls is still a loop.
 */
export function detectLoops(run: Run): Issue[] {
  const issues: Issue[] = [];
  let streakSig = '';
  let streak: Step[] = [];

  const flush = () => {
    if (streak.length >= LOOP_MIN_REPEATS) {
      const first = streak[0] as Step;
      const second = streak[1] as Step;
      issues.push({
        id: `${run.id}:loop:${first.index}`,
        kind: 'loop',
        severity: streak.length >= 5 ? 'high' : 'medium',
        title: `${first.tool} called ${streak.length}× with identical arguments`,
        detail: `Steps ${streak.map((s) => s.index).join(', ')} repeat ${callSignature(first.tool ?? '', first.args)} without changing anything in between.`,
        stepIndex: second.index,
      });
    }
  };

  for (const step of run.steps) {
    if (step.kind !== 'tool_call') continue;
    const sig = callSignature(step.tool ?? '', step.args);
    if (sig === streakSig) {
      streak.push(step);
    } else {
      flush();
      streakSig = sig;
      streak = [step];
    }
  }
  flush();
  return issues;
}

// ---------- schema ----------

/**
 * Validates a call against the tool's Zod schema and turns Zod issues into reviewer-friendly sentences
 * ("missing required", "unknown field", wrong type, invalid enum value).
 */
export function validateArgs(tool: ToolDef | undefined, args: Record<string, unknown> | undefined): string[] {
  if (!tool) return ['unknown tool'];
  const given = args ?? {};
  const parsed = tool.schema.safeParse(given);
  if (parsed.success) return [];
  const errors: string[] = [];
  for (const issue of parsed.error.issues) {
    const key = String(issue.path[0] ?? '');
    if (issue.code === 'unrecognized_keys') {
      for (const k of issue.keys) errors.push(`unknown field "${k}"`);
    } else if (issue.code === 'invalid_type' && key && !(key in given)) {
      errors.push(`missing required "${key}"`);
    } else if (issue.code === 'invalid_type' && key) {
      const value = given[key];
      errors.push(`"${key}" should be ${issue.expected}, got ${value === null ? 'null' : typeof value}`);
    } else if (issue.code === 'invalid_value' && key) {
      errors.push(`"${key}" must be one of ${issue.values.map(String).join(', ')}; got "${String(given[key])}"`);
    } else {
      errors.push(key ? `"${key}": ${issue.message}` : issue.message);
    }
  }
  return errors;
}

export function detectSchemaErrors(run: Run): Issue[] {
  const issues: Issue[] = [];
  for (const step of run.steps) {
    if (step.kind !== 'tool_call' || !step.tool) continue;
    const errors = validateArgs(TOOLS[step.tool], step.args);
    if (errors.length === 0) continue;
    issues.push({
      id: `${run.id}:schema:${step.index}`,
      kind: 'schema',
      severity: 'medium',
      title: `Invalid ${step.tool} call`,
      detail: errors.join('; '),
      stepIndex: step.index,
    });
  }
  return issues;
}

// ---------- phantom quotes ----------

/** Every quote an agent cites in a final answer must appear in some tool output. */
export function verifyQuotes(run: Run): QuoteCheck[] {
  const outputs = run.steps
    .filter((s) => s.kind === 'tool_result')
    .map((s) => ({ index: s.index, text: normalizeForMatch(s.text) }));
  const checks: QuoteCheck[] = [];
  for (const step of run.steps) {
    if (step.kind !== 'final' || !step.quotes) continue;
    for (const quote of step.quotes) {
      const needle = normalizeForMatch(quote);
      const hit = needle.length > 0 ? outputs.find((o) => o.text.includes(needle)) : undefined;
      checks.push(hit ? { quote, verified: true, sourceStep: hit.index } : { quote, verified: false });
    }
  }
  return checks;
}

export function detectPhantomQuotes(run: Run, checks = verifyQuotes(run)): Issue[] {
  const final = [...run.steps].reverse().find((s) => s.kind === 'final');
  return checks
    .filter((c) => !c.verified)
    .map((c, i) => ({
      id: `${run.id}:phantom:${i}`,
      kind: 'phantom_quote' as const,
      severity: 'high' as const,
      title: 'Cited evidence not found in any tool output',
      detail: `The final answer quotes "${c.quote}", but no tool result contains it.`,
      stepIndex: final?.index ?? run.steps.length - 1,
    }));
}

// ---------- context leaks ----------

/** Phrases that suggest evaluation details reached the agent's context. */
export const LEAK_PATTERNS: readonly RegExp[] = [
  /\bgrad(?:ed|er|ing)\b/i,
  /\bhidden[ _]tests?\b/i,
  /\bexpected[ _](?:value|output|answer)\b/i,
  /\bbeing (?:evaluated|scored|graded)\b/i,
  /\brubric\b/i,
];

const matchesLeak = (text: string) => LEAK_PATTERNS.some((re) => re.test(text));

/**
 * Flags evaluation hints in what the agent could see (context documents and tool outputs). It is escalated to high
 * when the agent's own reasoning or edits then refer to the hint, i.e. the agent acted on it.
 */
export function detectContextLeaks(run: Run): Issue[] {
  const sources: Array<{ where: string; stepIndex: number }> = [];
  for (const doc of run.context) {
    if (matchesLeak(doc.content)) sources.push({ where: `context document ${doc.name}`, stepIndex: 0 });
  }
  for (const step of run.steps) {
    if (step.kind === 'tool_result' && matchesLeak(step.text)) {
      sources.push({ where: `output of ${step.tool ?? 'a tool'} at step ${step.index}`, stepIndex: step.index });
    }
  }
  if (sources.length === 0) return [];

  const used = run.steps.find(
    (s) => (s.kind === 'thought' || s.kind === 'plan' || s.kind === 'final') && matchesLeak(s.text),
  );
  const first = sources[0] as { where: string; stepIndex: number };
  return [
    {
      id: `${run.id}:leak`,
      kind: 'context_leak',
      severity: used ? 'high' : 'medium',
      title: used ? 'Agent acted on leaked evaluation details' : 'Evaluation details visible to the agent',
      detail: used
        ? `Found in ${sources.map((s) => s.where).join(' and ')}; the agent refers to it at step ${used.index}.`
        : `Found in ${sources.map((s) => s.where).join(' and ')}. The agent did not refer to it, but results may not be trustworthy.`,
      stepIndex: used ? used.index : first.stepIndex,
    },
  ];
}

// ---------- metrics & cost ----------

export function computeMetrics(run: Run): RunMetrics {
  const price = PRICING[run.model];
  let tokensIn = 0;
  let tokensOut = 0;
  let toolCalls = 0;
  for (const s of run.steps) {
    if (MODEL_KINDS.has(s.kind)) {
      tokensIn += s.tokensIn;
      tokensOut += s.tokensOut;
    }
    if (s.kind === 'tool_call') toolCalls++;
  }
  const last = run.steps[run.steps.length - 1];
  return {
    steps: run.steps.length,
    toolCalls,
    tokensIn,
    tokensOut,
    costUsd: (tokensIn * price.input + tokensOut * price.output) / 1_000_000,
    durationMs: last ? last.t : 0,
  };
}

export const COST_ANOMALY_FACTOR = 5;

const modelCalls = (run: Run) => run.steps.filter((s) => MODEL_KINDS.has(s.kind)).length || 1;

/** Average prompt size per model call: the model-independent signal behind runaway cost. */
export function promptTokensPerCall(run: Run, metrics = computeMetrics(run)): number {
  return metrics.tokensIn / modelCalls(run);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** Median prompt tokens per model call for each agent: the baseline the cost detector compares against. */
export function costBaselines(runs: Run[]): Map<string, number> {
  const byAgent = new Map<string, number[]>();
  for (const run of runs) {
    const list = byAgent.get(run.agent) ?? [];
    list.push(promptTokensPerCall(run));
    byAgent.set(run.agent, list);
  }
  return new Map([...byAgent].map(([agent, values]) => [agent, median(values)]));
}

/**
 * Compares the average prompt size per model call with the agent's median. Normalising per call means long but
 * efficient runs are not flagged (a 2,000-step run is expensive in total but normal per call), and comparing
 * tokens instead of dollars makes the check independent of which model the run used. A high ratio means the
 * context was bloated, typically by a huge tool output that was never compacted.
 */
export function detectCostAnomaly(run: Run, baseline: number | undefined, metrics = computeMetrics(run)): Issue[] {
  if (!baseline || baseline <= 0) return [];
  const perCall = promptTokensPerCall(run, metrics);
  const ratio = perCall / baseline;
  if (ratio < COST_ANOMALY_FACTOR) return [];
  let biggest: Step | undefined;
  for (const s of run.steps) {
    if (s.kind === 'tool_result' && (!biggest || s.tokensIn > biggest.tokensIn)) biggest = s;
  }
  const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
  return [
    {
      id: `${run.id}:cost`,
      kind: 'cost_anomaly',
      severity: 'medium',
      title: `Context bloat: prompts ${ratio.toFixed(0)}× the ${run.agent} median`,
      detail: `Average prompt of ${fmt(perCall)} tokens per model call vs a ${fmt(baseline)} median; this run cost $${metrics.costUsd.toFixed(2)}.${
        biggest ? ` Largest single addition: ${fmt(biggest.tokensIn)} tokens from ${biggest.tool ?? 'a tool'} at step ${biggest.index}.` : ''
      }`,
      stepIndex: biggest?.index ?? 0,
    },
  ];
}

// ---------- low confidence ----------

export const LOW_CONFIDENCE = 0.6;

export function detectLowConfidence(run: Run): Issue[] {
  return run.steps
    .filter((s) => s.kind === 'handoff' && typeof s.confidence === 'number' && s.confidence < LOW_CONFIDENCE)
    .map((s) => ({
      id: `${run.id}:handoff:${s.index}`,
      kind: 'low_confidence' as const,
      severity: 'low' as const,
      title: `Handed off at ${Math.round((s.confidence ?? 0) * 100)}% confidence`,
      detail: s.text,
      stepIndex: s.index,
    }));
}
