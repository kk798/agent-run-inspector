/**
 * Turns a Claude Code session log (`~/.claude/projects/<project>/<session>.jsonl`) into an inspector Run.
 *
 * The file is one JSON object per line. Only `user` and `assistant` lines matter here; everything else (settings,
 * file-history snapshots, titles, request metadata) is skipped. The format is internal to Claude Code and can change
 * between versions, so the parser is deliberately tolerant: unknown line types and block types are ignored, bad lines
 * are counted, and every surprise becomes a warning instead of an exception.
 *
 * Mapping:
 *   user text            -> `user` step (the first one is also the run's task unless the session has a title)
 *   assistant thinking   -> `thought`   (skipped when empty: thinking can be stored without its text)
 *   assistant text       -> `thought`   (the last one, after the last tool call, becomes `final`)
 *   assistant tool_use   -> `tool_call` (callId = tool_use id)
 *   user tool_result     -> `tool_result`, or `error` when is_error is set (paired by callId)
 *
 * Usage: one API response can be written as several lines (one per content block), each repeating the same
 * message id and usage. Usage is therefore aggregated per message id and attached once, to the first step that
 * message produced, so tokens and cost are never double counted.
 */
import type { Run, Step, StepKind } from '../types';
import { estimateCallCostUsd, rateFor, type CallUsage } from './claudePricing';

export const MAX_STEP_TEXT = 20_000;
/**
 * Sessions are often resumed hours or days later. Gaps longer than this count as idle time and are compressed to
 * this length, so step offsets and duration reflect time spent working, not wall-clock time.
 */
export const IDLE_GAP_MS = 5 * 60_000;

export class SessionImportError extends Error {}

export interface ImportResult {
  run: Run;
  warnings: string[];
}

interface Block {
  type?: unknown;
  text?: unknown;
  thinking?: unknown;
  id?: unknown;
  name?: unknown;
  input?: unknown;
  tool_use_id?: unknown;
  content?: unknown;
  is_error?: unknown;
}

interface Entry {
  type?: unknown;
  timestamp?: unknown;
  sessionId?: unknown;
  isSidechain?: unknown;
  isMeta?: unknown;
  aiTitle?: unknown;
  message?: {
    id?: unknown;
    model?: unknown;
    content?: unknown;
    usage?: Record<string, unknown>;
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

const blocksOf = (content: unknown): Block[] => {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content.filter(isRecord) : [];
};

/** Tool output can be a string or a list of text/image blocks. */
function contentToText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => (isRecord(b) ? (b.type === 'text' ? (str(b.text) ?? '') : b.type === 'image' ? '[image]' : '') : ''))
      .filter(Boolean)
      .join('\n');
  }
  return content === undefined ? '' : JSON.stringify(content);
}

/**
 * Claude Code wraps some user-side text in machine tags (reminders, slash-command echoes, caveats). Those are not
 * things the person typed, so they are stripped; a message that is only wrapper text is dropped.
 */
function cleanUserText(text: string): string {
  const withoutReminders = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  if (/^<(command-|local-command-)/.test(withoutReminders) || withoutReminders.startsWith('Caveat:')) return '';
  return withoutReminders;
}

function describeCall(name: string, input: Record<string, unknown>): string {
  const hint = str(input.description) ?? str(input.command) ?? str(input.file_path) ?? str(input.pattern) ?? str(input.url);
  return hint ? `${name}: ${hint}` : `Calling ${name}`;
}

function firstLine(text: string, max = 140): string {
  const line = text.split('\n').find((l) => l.trim()) ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line.trim();
}

export function parseClaudeCodeSession(text: string, fileName = 'session.jsonl'): ImportResult {
  const warnings: string[] = [];
  const entries: Entry[] = [];
  let badLines = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed)) entries.push(parsed as Entry);
      else badLines++;
    } catch {
      badLines++;
    }
  }

  const conversation = entries.filter((e) => e.type === 'user' || e.type === 'assistant');
  if (conversation.length === 0) {
    throw new SessionImportError(`${fileName} has no Claude Code messages. Is it a session .jsonl file?`);
  }
  if (badLines > 0) warnings.push(`${badLines} line(s) were not valid JSON and were skipped.`);

  const sessionId = entries.map((e) => str(e.sessionId)).find(Boolean) ?? fileName.replace(/\.jsonl?$/, '');
  const title = entries
    .map((e) => str(e.aiTitle))
    .filter(Boolean)
    .pop();

  // Pass 1: usage per API message id (max over the lines that repeat it).
  const usageById = new Map<string, CallUsage>();
  for (const e of conversation) {
    const id = str(e.message?.id);
    const u = e.message?.usage;
    if (e.type !== 'assistant' || !id || !isRecord(u) || e.isSidechain === true) continue;
    const prev = usageById.get(id) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    usageById.set(id, {
      input: Math.max(prev.input, num(u.input_tokens)),
      output: Math.max(prev.output, num(u.output_tokens)),
      cacheRead: Math.max(prev.cacheRead, num(u.cache_read_input_tokens)),
      cacheWrite: Math.max(prev.cacheWrite, num(u.cache_creation_input_tokens)),
    });
  }

  // Pass 2: steps.
  const steps: Step[] = [];
  const toolNames = new Map<string, string>();
  const usageAttached = new Set<string>();
  const assistantTextSteps = new Set<number>();
  let model: string | undefined;
  let start: number | undefined;
  let prevTs: number | undefined;
  let lastT = 0;
  let idleGaps = 0;
  let sidechainSkipped = 0;
  let truncated = 0;
  let firstUserText: string | undefined;

  const clip = (s: string) => {
    if (s.length <= MAX_STEP_TEXT) return s;
    truncated++;
    return `${s.slice(0, MAX_STEP_TEXT)}\n… [truncated ${(s.length - MAX_STEP_TEXT).toLocaleString('en-US')} characters]`;
  };

  for (const e of conversation) {
    if (e.isSidechain === true) {
      sidechainSkipped++;
      continue;
    }
    const ts = Date.parse(str(e.timestamp) ?? '');
    if (!Number.isNaN(ts)) {
      start ??= ts;
      const gap = prevTs === undefined ? 0 : Math.max(0, ts - prevTs);
      if (gap > IDLE_GAP_MS) idleGaps++;
      lastT += Math.min(gap, IDLE_GAP_MS);
      prevTs = Math.max(prevTs ?? ts, ts);
    }

    const push = (kind: StepKind, body: string, extra: Partial<Step> = {}, messageId?: string) => {
      const step: Step = { index: steps.length, kind, t: lastT, text: clip(body), tokensIn: 0, tokensOut: 0, ...extra };
      if (messageId && !usageAttached.has(messageId)) {
        const u = usageById.get(messageId);
        if (u) {
          usageAttached.add(messageId);
          step.tokensIn = u.input + u.cacheRead + u.cacheWrite;
          step.tokensOut = u.output;
          const cost = model ? estimateCallCostUsd(model, u) : undefined;
          if (cost !== undefined) step.costUsd = cost;
        }
      }
      steps.push(step);
      return step;
    };

    if (e.type === 'assistant') {
      const m = str(e.message?.model);
      if (m && !m.startsWith('<')) model ??= m;
      const messageId = str(e.message?.id);
      for (const b of blocksOf(e.message?.content)) {
        if (b.type === 'thinking') {
          const t = str(b.thinking)?.trim();
          if (t) push('thought', t, {}, messageId);
        } else if (b.type === 'text') {
          const t = str(b.text)?.trim();
          if (t) assistantTextSteps.add(push('thought', t, {}, messageId).index);
        } else if (b.type === 'tool_use') {
          const name = str(b.name) ?? 'unknown_tool';
          const callId = str(b.id);
          const args = isRecord(b.input) ? b.input : { value: b.input };
          if (callId) toolNames.set(callId, name);
          push('tool_call', describeCall(name, args), { tool: name, args, ...(callId ? { callId } : {}) }, messageId);
        }
      }
    } else {
      if (e.isMeta === true) continue;
      const texts: string[] = [];
      for (const b of blocksOf(e.message?.content)) {
        if (b.type === 'tool_result') {
          const callId = str(b.tool_use_id);
          const tool = (callId && toolNames.get(callId)) || 'unknown_tool';
          push(b.is_error === true ? 'error' : 'tool_result', contentToText(b.content), {
            tool,
            ...(callId ? { callId } : {}),
          });
        } else if (b.type === 'text') {
          const t = cleanUserText(str(b.text) ?? '');
          if (t) texts.push(t);
        } else if (b.type === 'image') {
          texts.push('[image attached]');
        }
      }
      const said = texts.join('\n\n');
      if (said && said !== '[image attached]') {
        firstUserText ??= said;
        push('user', said);
      } else if (said) {
        push('user', said);
      }
    }
  }

  if (steps.length === 0) throw new SessionImportError(`${fileName} contains no steps to inspect.`);

  // The last assistant text after the last tool call is the agent's final answer.
  const lastCall = steps.reduce((acc, s) => (s.kind === 'tool_call' ? s.index : acc), -1);
  const lastText = [...assistantTextSteps].filter((i) => i > lastCall).pop();
  if (lastText !== undefined) (steps[lastText] as Step).kind = 'final';

  if (sidechainSkipped > 0) warnings.push(`${sidechainSkipped} subagent message(s) were skipped; only the main conversation is shown.`);
  if (idleGaps > 0) warnings.push(`${idleGaps} idle gap(s) longer than 5 minutes were compressed; duration shows active time.`);
  if (truncated > 0) warnings.push(`${truncated} very long step(s) were truncated to ${MAX_STEP_TEXT.toLocaleString('en-US')} characters.`);
  if (usageById.size === 0) warnings.push('No token usage was recorded, so tokens and cost show as zero.');
  else if (model && !rateFor(model)) warnings.push(`No price on file for ${model}; cost is not estimated.`);

  const last = steps[steps.length - 1] as Step;
  const run: Run = {
    id: `cc-${sessionId.slice(0, 8)}`,
    agent: 'claude-code',
    model: model ?? 'unknown-model',
    task: title ?? (firstUserText ? firstLine(firstUserText) : 'Claude Code session'),
    startedAt: start !== undefined ? new Date(start).toISOString() : new Date(0).toISOString(),
    outcome: last.kind === 'error' ? 'failure' : 'success',
    context: [],
    steps,
    source: 'claude-code',
  };
  return { run, warnings };
}
