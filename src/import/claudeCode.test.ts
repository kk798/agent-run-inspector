import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeRuns } from '../analysis/analyze';
import { computeMetrics, detectRepeatedFailures, detectSchemaErrors } from '../analysis/detectors';
import { generateRuns } from '../data/generate';
import { detectContextLeaks } from '../analysis/detectors';
import { IDLE_GAP_MS, MAX_STEP_TEXT, parseClaudeCodeSession, SessionImportError } from './claudeCode';

const fixture = readFileSync(resolve(process.cwd(), 'src/import/__fixtures__/sample-session.jsonl'), 'utf8');
const { run, warnings } = parseClaudeCodeSession(fixture, 'sample-session.jsonl');

describe('parseClaudeCodeSession', () => {
  it('reads session metadata', () => {
    expect(run.id).toBe('cc-0f1e2d3c');
    expect(run.source).toBe('claude-code');
    expect(run.agent).toBe('claude-code');
    expect(run.model).toBe('claude-opus-5-5');
    expect(run.task).toBe('Fix zero-padding in date formatter');
    expect(run.startedAt).toBe('2026-12-01T10:00:00.000Z');
  });

  it('maps the conversation to steps in order, skipping meta lines, empty thinking and subagents', () => {
    expect(run.steps.map((s) => s.kind)).toEqual([
      'user',
      'thought',
      'tool_call',
      'error',
      'tool_call',
      'error',
      'thought',
      'tool_call',
      'tool_result',
      'tool_call',
      'tool_result',
      'final',
    ]);
    expect(run.steps.map((s) => s.index)).toEqual(run.steps.map((_, i) => i));
    expect(run.steps.some((s) => s.text.includes('subagent chatter'))).toBe(false);
  });

  it('strips machine wrappers from user text', () => {
    expect(run.steps[0]?.text).toBe('Fix the failing date formatter test in utils/date.ts');
  });

  it('pairs tool calls with their results and marks failed results as errors', () => {
    const call = run.steps[2];
    const result = run.steps[3];
    expect(call).toMatchObject({ kind: 'tool_call', tool: 'Bash', callId: 'toolu_1', args: { command: 'npm test -- date' } });
    expect(result).toMatchObject({ kind: 'error', tool: 'Bash', callId: 'toolu_1' });
    expect(run.steps[8]).toMatchObject({ kind: 'tool_result', tool: 'Edit', text: 'The file utils/date.ts has been updated.' });
  });

  it('counts usage once per API message even when the message spans several lines', () => {
    // msg_01 is written on three lines; its prompt is 10 + 1000 cache write, output is the max (55).
    expect(run.steps[1]).toMatchObject({ tokensIn: 1010, tokensOut: 55 });
    expect(run.steps[2]).toMatchObject({ tokensIn: 0, tokensOut: 0 });
    const m = computeMetrics(run);
    expect(m.tokensIn).toBe(6270);
    expect(m.tokensOut).toBe(190);
    expect(m.toolCalls).toBe(4);
    expect(m.durationMs).toBe(24_000);
  });

  it('estimates cost with cache reads and writes priced separately', () => {
    expect(computeMetrics(run).costUsd).toBeCloseTo(0.01184, 6);
  });

  it('keeps timestamps monotonic', () => {
    const ts = run.steps.map((s) => s.t);
    expect(ts).toEqual([...ts].sort((a, b) => a - b));
  });

  it('reports what it skipped', () => {
    expect(warnings).toEqual(expect.arrayContaining([expect.stringMatching(/1 line\(s\) were not valid JSON/), expect.stringMatching(/1 subagent/)]));
  });

  it('rejects files that are not sessions', () => {
    expect(() => parseClaudeCodeSession('{"type":"mode"}\nnot json', 'x.jsonl')).toThrow(SessionImportError);
    expect(() => parseClaudeCodeSession('', 'empty.jsonl')).toThrow(SessionImportError);
  });

  it('truncates huge tool outputs', () => {
    const big = [
      JSON.stringify({ type: 'user', sessionId: 's', timestamp: '2026-12-01T00:00:00Z', message: { content: 'go' } }),
      JSON.stringify({ type: 'assistant', sessionId: 's', message: { id: 'm', content: [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: 'a' } }] } }),
      JSON.stringify({ type: 'user', sessionId: 's', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'x'.repeat(MAX_STEP_TEXT + 500) }] } }),
    ].join('\n');
    const parsed = parseClaudeCodeSession(big);
    expect(parsed.run.steps[2]?.text.length).toBeLessThan(MAX_STEP_TEXT + 100);
    expect(parsed.warnings.join(' ')).toMatch(/truncated/);
    expect(parsed.warnings.join(' ')).toMatch(/No token usage/);
  });
});

describe('resumed sessions', () => {
  it('compresses idle gaps so duration reflects active time', () => {
    const line = (type: string, ts: string, content: unknown) => JSON.stringify({ type, sessionId: 's', timestamp: ts, message: { id: ts, content } });
    const text = [
      line('user', '2026-12-01T09:00:00Z', 'start'),
      line('assistant', '2026-12-01T09:00:10Z', [{ type: 'text', text: 'ok' }]),
      line('user', '2026-12-03T09:00:00Z', 'back two days later'),
      line('assistant', '2026-12-03T09:00:20Z', [{ type: 'text', text: 'done' }]),
    ].join('\n');
    const parsed = parseClaudeCodeSession(text);
    expect(computeMetrics(parsed.run).durationMs).toBe(10_000 + IDLE_GAP_MS + 20_000);
    expect(parsed.warnings.join(' ')).toMatch(/1 idle gap/);
  });
});

describe('detectors on imported sessions', () => {
  it('does not run the keyword leak detector on real conversations', () => {
    const talk = { ...run, steps: run.steps.map((st, i) => (i === 0 ? { ...st, text: 'Explain rubric-based grading of hidden tests' } : st)) };
    expect(detectContextLeaks(talk)).toEqual([]);
  });

  it('flags the same failing command retried', () => {
    const issues = detectRepeatedFailures(run);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: 'repeated_failure', severity: 'medium', stepIndex: 4 });
    expect(issues[0]?.title).toBe('Bash failed 2× with the same arguments');
  });

  it('does not flag real tools that have no contract in this demo', () => {
    expect(detectSchemaErrors(run)).toEqual([]);
  });

  it('sends a session that retried a failing command to review', () => {
    const analysis = analyzeRuns([run, ...generateRuns()]).get(run.id);
    expect(analysis?.status).toBe('needs_review');
    expect(analysis?.issues.map((i) => i.kind)).toEqual(['repeated_failure']);
    expect(analysis?.rubric.find((r) => r.id === 'retries')?.pass).toBe(false);
  });

  it('leaves synthetic runs unaffected by the new detector', () => {
    for (const r of generateRuns()) expect(detectRepeatedFailures(r)).toEqual([]);
  });
});
