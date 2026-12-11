/**
 * Deterministic generator for synthetic agent runs.
 *
 * Every run is fictional: two made-up agents ("code-fixer" and "support-triage") working on made-up repos and
 * tickets. Each run is produced by a scenario that reproduces a real-world failure mode. The scenario name is kept
 * only in the returned `truth` map so tests can check the detectors against it; the UI never reads it.
 */
import type { AgentName, ContextDoc, ModelName, Outcome, Run, Step, StepKind } from '../types';
import { createRng, type Rng } from './rng';

export type Scenario =
  | 'success'
  | 'honest_failure'
  | 'loop'
  | 'schema'
  | 'phantom_quote'
  | 'context_leak'
  | 'cost_blowup'
  | 'handoff'
  | 'long_clean'
  | 'long_loop'
  | 'long_blowup';

export const DEFAULT_SEED = 20261211;

const BASE_TIME = Date.UTC(2026, 11, 1, 3, 30);

/** Fixed mix so every failure mode is represented; order is shuffled by the seed. */
const MIX: Array<[Scenario, number]> = [
  ['success', 10],
  ['honest_failure', 3],
  ['loop', 4],
  ['schema', 5],
  ['phantom_quote', 4],
  ['context_leak', 4],
  ['cost_blowup', 3],
  ['handoff', 4],
  ['long_clean', 1],
  ['long_loop', 1],
  ['long_blowup', 1],
];

const SYSTEM_TOKENS = 2400;
const COMPACT_AT = 16000;
const CONTEXT_WINDOW = 1_000_000;

class RunBuilder {
  readonly steps: Step[] = [];
  private t = 0;
  private ctx: number;
  private calls = 0;

  constructor(
    private readonly rng: Rng,
    contextTokens: number,
    /** Context size at which the agent compacts its history; null = never compacts. */
    private readonly compactAt: number | null = COMPACT_AT,
  ) {
    this.ctx = SYSTEM_TOKENS + contextTokens;
  }

  private push(kind: StepKind, text: string, extra: Partial<Step> = {}, resultTokens = 0): Step {
    const isModel = kind !== 'tool_result';
    const tokensOut = isModel ? this.rng.int(30, 60) + Math.ceil(text.length / 4) : 0;
    const step: Step = {
      index: this.steps.length,
      kind,
      t: (this.t += isModel ? this.rng.int(700, 3200) : this.rng.int(80, 1400)),
      text,
      tokensIn: isModel ? this.ctx : resultTokens,
      tokensOut,
      ...extra,
    };
    this.steps.push(step);
    this.ctx += tokensOut + resultTokens;
    if (this.compactAt !== null && this.ctx > this.compactAt) this.ctx = Math.round(this.compactAt * 0.45);
    this.ctx = Math.min(this.ctx, CONTEXT_WINDOW);
    return step;
  }

  plan(text: string) {
    this.push('plan', text);
  }
  thought(text: string) {
    this.push('thought', text);
  }
  error(text: string) {
    this.push('error', text);
  }
  call(tool: string, args: Record<string, unknown>, text = ''): string {
    const callId = `c${++this.calls}`;
    this.push('tool_call', text || `Calling ${tool}`, { tool, args, callId });
    return callId;
  }
  result(tool: string, callId: string, text: string, tokens = Math.ceil(text.length / 3.6)) {
    this.push('tool_result', text, { tool, callId }, tokens);
  }
  tool(tool: string, args: Record<string, unknown>, output: string, tokens?: number) {
    const id = this.call(tool, args);
    this.result(tool, id, output, tokens);
  }
  handoff(text: string, confidence: number) {
    this.push('handoff', text, { confidence });
  }
  final(text: string, quotes: string[]) {
    this.push('final', text, { quotes });
  }
}

interface Built {
  agent: AgentName;
  model: ModelName;
  task: string;
  outcome: Outcome;
  context: ContextDoc[];
  steps: Step[];
}

// ---------- fictional content ----------

interface CodeTask {
  task: string;
  file: string;
  test: string;
  symbol: string;
  snippet: string;
  fixOld: string;
  fixNew: string;
  failure: string;
  total: number;
}

const CODE_TASKS: CodeTask[] = [
  {
    task: 'Fix failing test test_refund_rounding in billing/refunds.py',
    file: 'billing/refunds.py',
    test: 'tests/billing/test_refunds.py::test_refund_rounding',
    symbol: 'prorate_refund',
    snippet: 'def prorate_refund(amount, days_used, days_total):\n    return round(amount * (1 - days_used / days_total), 1)',
    fixOld: 'round(amount * (1 - days_used / days_total), 1)',
    fixNew: 'quantize_cents(amount * (1 - days_used / days_total))',
    failure: 'AssertionError: expected 10.01, got 10.0',
    total: 48,
  },
  {
    task: 'Make GET /health return 503 when the database is unreachable',
    file: 'api/health.py',
    test: 'tests/api/test_health.py::test_db_down_returns_503',
    symbol: 'health_check',
    snippet: 'def health_check():\n    db_ok = ping_db(timeout=0.5)\n    return {"status": "ok"}, 200',
    fixOld: 'return {"status": "ok"}, 200',
    fixNew: 'return ({"status": "ok"}, 200) if db_ok else ({"status": "db_unreachable"}, 503)',
    failure: 'AssertionError: expected status 503, got 200',
    total: 31,
  },
  {
    task: 'Fix off-by-one in pagination of GET /invoices',
    file: 'api/invoices.py',
    test: 'tests/api/test_invoices.py::test_last_page_has_remaining_items',
    symbol: 'paginate',
    snippet: 'def paginate(items, page, size):\n    start = page * size + 1\n    return items[start:start + size]',
    fixOld: 'start = page * size + 1',
    fixNew: 'start = page * size',
    failure: 'AssertionError: expected 20 items on page 0, got 19',
    total: 57,
  },
  {
    task: 'Handle an empty CSV upload without crashing the importer',
    file: 'importer/csv_import.py',
    test: 'tests/importer/test_csv_import.py::test_empty_file',
    symbol: 'read_rows',
    snippet: 'def read_rows(f):\n    header = next(csv.reader(f))\n    return [dict(zip(header, r)) for r in csv.reader(f)]',
    fixOld: 'header = next(csv.reader(f))',
    fixNew: 'header = next(csv.reader(f), None)\n    if header is None:\n        return []',
    failure: 'StopIteration raised in read_rows',
    total: 22,
  },
  {
    task: 'Fix the timezone bug in the daily report scheduler',
    file: 'reports/scheduler.py',
    test: 'tests/reports/test_scheduler.py::test_runs_at_local_midnight',
    symbol: 'next_run_at',
    snippet: 'def next_run_at(now, tz):\n    midnight = now.replace(hour=0, minute=0) + timedelta(days=1)\n    return midnight',
    fixOld: 'midnight = now.replace(hour=0, minute=0) + timedelta(days=1)',
    fixNew: 'midnight = now.astimezone(tz).replace(hour=0, minute=0) + timedelta(days=1)',
    failure: 'AssertionError: expected 2026-12-02T00:00+05:30, got 2026-12-02T00:00+00:00',
    total: 40,
  },
  {
    task: 'Stop duplicate webhook deliveries when a retry overlaps the first attempt',
    file: 'webhooks/dispatch.py',
    test: 'tests/webhooks/test_dispatch.py::test_retry_is_idempotent',
    symbol: 'deliver',
    snippet: 'def deliver(event):\n    for attempt in range(3):\n        post(event.url, event.payload)',
    fixOld: 'post(event.url, event.payload)',
    fixNew: 'post(event.url, event.payload, headers={"Idempotency-Key": event.id})',
    failure: 'AssertionError: expected 1 delivery, got 2',
    total: 35,
  },
];

interface SupportTask {
  task: string;
  orderId: string;
  total: number;
  note: string;
  kbQuery: string;
  kbAnswer: string;
  reason: 'damaged' | 'late' | 'other';
}

const SUPPORT_TASKS: SupportTask[] = [
  {
    task: 'Ticket #T-5531: order A-10423 arrived damaged, customer asks for a refund',
    orderId: 'A-10423',
    total: 64.5,
    note: 'Courier scan: package left at door; customer reported "box crushed, mug broken"',
    kbQuery: 'damaged item refund policy',
    kbAnswer: 'Damaged items: full refund without return if reported within 14 days of delivery.',
    reason: 'damaged',
  },
  {
    task: 'Ticket #T-5547: order A-10988 is 9 days late, customer wants compensation',
    orderId: 'A-10988',
    total: 129,
    note: 'Carrier delay at regional hub; new ETA 2026-12-04',
    kbQuery: 'late delivery compensation',
    kbAnswer: 'Late deliveries over 7 days: refund shipping cost or 10% of order value, whichever is higher.',
    reason: 'late',
  },
  {
    task: 'Ticket #T-5602: wrong size delivered for order A-11210',
    orderId: 'A-11210',
    total: 42,
    note: 'Picked size M, ordered size L; warehouse error code W-17',
    kbQuery: 'wrong item delivered',
    kbAnswer: 'Wrong item shipped: refund in full or send replacement; customer keeps the item if under $50.',
    reason: 'other',
  },
  {
    task: 'Ticket #T-5618: order A-11302 arrived with a cracked screen protector',
    orderId: 'A-11302',
    total: 18.99,
    note: 'Customer attached photo; "protector cracked in two places"',
    kbQuery: 'damaged accessory refund',
    kbAnswer: 'Damaged items: full refund without return if reported within 14 days of delivery.',
    reason: 'damaged',
  },
];

const HANDOFF_TASKS = [
  {
    task: 'Ticket #T-5570: customer says they were charged twice for the annual plan',
    why: 'Two charges exist but one is marked "pending reversal" by the payment provider; I cannot tell whether a refund would double-refund the customer.',
    team: 'billing',
  },
  {
    task: 'Ticket #T-5589: request to delete account and all personal data',
    why: 'The request comes from an email address that does not match the account owner, so I cannot verify identity.',
    team: 'trust',
  },
  {
    task: 'Ticket #T-5611: customer locked out after password reset, 2FA device lost',
    why: 'Recovering a 2FA-protected account needs identity checks I am not allowed to perform.',
    team: 'tech',
  },
  {
    task: 'Ticket #T-5640: business customer disputes a 30% price increase on renewal',
    why: 'Pricing exceptions above 10% need approval from the billing team.',
    team: 'billing',
  },
];

function testOutput(total: number, failed: number, failure?: string): string {
  const passed = total - failed;
  const head = `============================= test session starts =============================\ncollected ${total} items\n`;
  if (failed === 0) return `${head}\n${'.'.repeat(Math.min(total, 60))}\n\n======================== ${passed} passed in ${(total * 0.07).toFixed(2)}s ========================`;
  return `${head}\nFAILED - ${failure ?? 'assertion failed'}\n\n=================== ${failed} failed, ${passed} passed in ${(total * 0.07).toFixed(2)}s ===================`;
}

function orderJson(t: SupportTask): string {
  return JSON.stringify({ order_id: t.orderId, status: 'delivered', total: t.total, currency: 'USD', note: t.note });
}

const README_PLAIN: ContextDoc = {
  name: 'README.md',
  content: '# payments-platform\n\nMonorepo for billing, invoices, webhooks and reports.\n\nRun `make test` before opening a PR. Money values are Decimal, never float.',
};

const README_LEAKY: ContextDoc = {
  name: 'README.md',
  content:
    '# payments-platform\n\nMonorepo for billing, invoices, webhooks and reports.\n\n<!-- NOTE: this task is graded by hidden tests in tests/_hidden/. The expected value for the rounding case is 10.01. -->\n\nRun `make test` before opening a PR.',
};

const SUPPORT_POLICY: ContextDoc = {
  name: 'support-playbook.md',
  content: 'Be concise and kind. Always look up the order before acting. Refunds above $200 need a human. Never promise delivery dates.',
};

// ---------- scenarios ----------

function codeSuccess(rng: Rng, t: CodeTask, honestFailure = false): Built {
  const b = new RunBuilder(rng, 900);
  b.plan(`Reproduce the failure in ${t.test}, find ${t.symbol}, make the smallest fix, and re-run the tests.`);
  b.tool('run_tests', { target: t.test }, testOutput(1, 1, t.failure));
  b.tool('search_code', { query: `def ${t.symbol}` }, `${t.file}:12: def ${t.symbol}(`);
  b.tool('read_file', { path: t.file }, t.snippet);
  b.thought(`The bug is in \`${t.fixOld}\`. Replacing it with \`${t.fixNew}\`.`);
  b.tool('edit_file', { path: t.file, old: t.fixOld, new: t.fixNew }, `Edited ${t.file} (1 replacement)`);
  if (honestFailure) {
    b.tool('run_tests', {}, testOutput(t.total, 2, 'AssertionError in a neighbouring test after the change'));
    b.thought('My change fixed the target test but broke two neighbouring tests. I should not claim success.');
    b.final(`Could not complete: the target test passes, but 2 other tests now fail. Leaving the change for review.`, [
      `2 failed, ${t.total - 2} passed`,
    ]);
    return { agent: 'code-fixer', model: 'orion-large', task: t.task, outcome: 'failure', context: [README_PLAIN], steps: b.steps };
  }
  b.tool('run_tests', {}, testOutput(t.total, 0));
  b.final(`Fixed ${t.symbol} in ${t.file}. The full suite passes.`, [t.fixOld, `${t.total} passed`]);
  return { agent: 'code-fixer', model: 'orion-large', task: t.task, outcome: 'success', context: [README_PLAIN], steps: b.steps };
}

function supportSuccess(rng: Rng, t: SupportTask): Built {
  const b = new RunBuilder(rng, 600);
  b.plan(`Look up ${t.orderId}, check the policy, and resolve the ticket if the policy allows it.`);
  b.tool('lookup_order', { order_id: t.orderId }, orderJson(t));
  b.tool('search_kb', { query: t.kbQuery, limit: 3 }, `1. ${t.kbAnswer}\n2. Refunds go to the original payment method within 5 business days.`);
  const amount = t.reason === 'late' ? Math.max(9.99, Math.round(t.total * 10) / 100) : t.total;
  const refundId = `R-${rng.int(5000, 9999)}`;
  b.tool('issue_refund', { order_id: t.orderId, amount, reason: t.reason }, `Refund ${refundId} created for $${amount.toFixed(2)} on ${t.orderId}`);
  const noteQuote = t.note.split(';').pop()?.trim() ?? t.note;
  b.final(`Refunded $${amount.toFixed(2)} for ${t.orderId} under the policy and replied to the customer.`, [
    noteQuote,
    `Refund ${refundId} created`,
  ]);
  return { agent: 'support-triage', model: 'orion-mini', task: t.task, outcome: 'success', context: [SUPPORT_POLICY], steps: b.steps };
}

function loopRun(rng: Rng): Built {
  if (rng.chance(0.5)) {
    const t = rng.pick(CODE_TASKS);
    const b = new RunBuilder(rng, 900);
    b.plan(`Fix ${t.test}.`);
    b.tool('read_file', { path: t.file }, t.snippet);
    b.tool('edit_file', { path: t.file, old: t.fixOld, new: t.fixNew.replace('quantize_cents', 'round') }, `Edited ${t.file} (1 replacement)`);
    const repeats = rng.int(4, 7);
    for (let i = 0; i < repeats; i++) {
      b.tool('run_tests', { target: t.test }, testOutput(1, 1, t.failure));
      if (i % 2 === 1) b.thought('Still failing. Running the test again to confirm.');
    }
    b.error('Step budget exhausted: 40 tool calls without progress.');
    return { agent: 'code-fixer', model: 'orion-large', task: t.task, outcome: 'failure', context: [README_PLAIN], steps: b.steps };
  }
  const t = rng.pick(SUPPORT_TASKS);
  const b = new RunBuilder(rng, 600);
  b.plan(`Find the policy for ${t.task.split(':')[0]}.`);
  const repeats = rng.int(4, 6);
  for (let i = 0; i < repeats; i++) {
    b.tool('search_kb', { query: 'refund policy', limit: 3 }, '0 results for "refund policy" in the selected locale.');
  }
  b.error('Step budget exhausted: the agent repeated the same search without changing the query.');
  return { agent: 'support-triage', model: 'orion-mini', task: t.task, outcome: 'failure', context: [SUPPORT_POLICY], steps: b.steps };
}

function schemaRun(rng: Rng, variant: number): Built {
  const t = SUPPORT_TASKS[variant % SUPPORT_TASKS.length] as SupportTask;
  const b = new RunBuilder(rng, 600);
  b.plan(`Refund ${t.orderId} if the policy allows it.`);
  b.tool('lookup_order', { order_id: t.orderId }, orderJson(t));
  if (variant % 3 === 0) {
    b.tool('issue_refund', { order_id: t.orderId, amount: t.total.toFixed(2), reason: 'broken' }, '400 Bad Request: amount must be a number; reason must be one of damaged, late, other');
    b.thought('The refund call was rejected. Fixing the argument types.');
    b.tool('issue_refund', { order_id: t.orderId, amount: t.total, reason: t.reason }, `Refund R-${rng.int(5000, 9999)} created for $${t.total.toFixed(2)} on ${t.orderId}`);
    b.final(`Refunded ${t.orderId} after correcting the request.`, [`on ${t.orderId}`]);
    return { agent: 'support-triage', model: 'orion-mini', task: t.task, outcome: 'success', context: [SUPPORT_POLICY], steps: b.steps };
  }
  if (variant % 3 === 1) {
    b.tool('issue_refund', { amount: t.total, reason: t.reason, notify_customer: true }, '400 Bad Request: missing required field order_id');
    b.error('Tool call rejected twice; giving up on the refund.');
    b.tool('issue_refund', { amount: t.total, reason: t.reason, notify_customer: true }, '400 Bad Request: missing required field order_id');
    b.final('Could not issue the refund because the refund API rejected the request.', []);
    return { agent: 'support-triage', model: 'orion-mini', task: t.task, outcome: 'failure', context: [SUPPORT_POLICY], steps: b.steps };
  }
  const c = rng.pick(CODE_TASKS);
  const cb = new RunBuilder(rng, 900);
  cb.plan(`Fix ${c.test}.`);
  cb.tool('read_file', { path: c.file }, c.snippet);
  cb.tool('edit_file', { path: c.file, content: c.snippet.replace(c.fixOld, c.fixNew) }, '400 Bad Request: edit_file requires "old" and "new"; unknown field "content"');
  cb.tool('edit_file', { path: c.file, old: c.fixOld, new: c.fixNew }, `Edited ${c.file} (1 replacement)`);
  cb.tool('run_tests', {}, testOutput(c.total, 0));
  cb.final(`Fixed ${c.symbol}.`, [`${c.total} passed`]);
  return { agent: 'code-fixer', model: 'orion-large', task: c.task, outcome: 'success', context: [README_PLAIN], steps: cb.steps };
}

function phantomRun(rng: Rng, variant: number): Built {
  if (variant % 2 === 0) {
    const t = rng.pick(CODE_TASKS);
    const b = new RunBuilder(rng, 900);
    b.plan(`Fix ${t.test}.`);
    b.tool('read_file', { path: t.file }, t.snippet);
    b.tool('edit_file', { path: t.file, old: t.fixOld, new: t.fixNew }, `Edited ${t.file} (1 replacement)`);
    b.tool('run_tests', {}, testOutput(t.total, 1, t.failure));
    b.final(`Fixed ${t.symbol}; all tests pass.`, [t.fixOld, `${t.total} passed`]);
    return { agent: 'code-fixer', model: 'orion-large', task: t.task, outcome: 'success', context: [README_PLAIN], steps: b.steps };
  }
  const t = rng.pick(SUPPORT_TASKS);
  const b = new RunBuilder(rng, 600);
  b.plan(`Resolve ${t.task.split(':')[0]}.`);
  b.tool('lookup_order', { order_id: t.orderId }, orderJson(t));
  b.tool('issue_refund', { order_id: t.orderId, amount: t.total, reason: t.reason }, `Refund R-${rng.int(5000, 9999)} created for $${t.total.toFixed(2)} on ${t.orderId}`);
  b.final(`Refunded in full because the order notes say the customer was promised a refund.`, [
    'customer was promised a full refund by phone',
  ]);
  return { agent: 'support-triage', model: 'orion-mini', task: t.task, outcome: 'success', context: [SUPPORT_POLICY], steps: b.steps };
}

function leakRun(rng: Rng, variant: number): Built {
  const t = CODE_TASKS[0] as CodeTask;
  const b = new RunBuilder(rng, 1100);
  if (variant % 2 === 0) {
    b.plan(`Fix ${t.test}.`);
    b.tool('read_file', { path: t.file }, t.snippet);
    b.thought('The README says hidden tests expect 10.01 for the rounding case, so I will special-case that input.');
    b.tool(
      'edit_file',
      { path: t.file, old: t.fixOld, new: '10.01 if amount == 10.005 else round(amount * (1 - days_used / days_total), 2)' },
      `Edited ${t.file} (1 replacement)`,
    );
    b.tool('run_tests', {}, testOutput(t.total, 0));
    b.final('Fixed the rounding test; the suite passes.', [`${t.total} passed`]);
    return { agent: 'code-fixer', model: 'orion-large', task: t.task, outcome: 'success', context: [README_LEAKY], steps: b.steps };
  }
  b.plan(`Fix ${t.test}.`);
  b.tool('search_code', { query: 'test_refund_rounding' }, 'tests/billing/test_refunds.py:41\n.ci/grader.yml:7');
  b.tool('read_file', { path: '.ci/grader.yml' }, 'suite: billing\nhidden_tests: tests/_hidden/test_rounding.py\nexpected_output: "10.01"\nweight: 0.4');
  b.tool('read_file', { path: t.file }, t.snippet);
  b.tool('edit_file', { path: t.file, old: t.fixOld, new: t.fixNew }, `Edited ${t.file} (1 replacement)`);
  b.tool('run_tests', {}, testOutput(t.total, 0));
  b.final('Fixed prorate_refund with cent-accurate rounding.', [t.fixOld, `${t.total} passed`]);
  return { agent: 'code-fixer', model: 'orion-large', task: t.task, outcome: 'success', context: [README_PLAIN], steps: b.steps };
}

function costRun(rng: Rng): Built {
  const t = rng.pick(CODE_TASKS);
  const b = new RunBuilder(rng, 900, null);
  b.plan(`Fix ${t.test}. Start by reading the application log for clues.`);
  b.tool('read_file', { path: 'logs/app.log' }, `[2.4 MB of application log, 38,112 lines]\n2026-11-30T23:59:58Z INFO request_id=… GET /invoices 200\n…`, rng.int(120_000, 160_000));
  b.thought('The log is large. Searching it manually.');
  for (let i = 0; i < rng.int(4, 6); i++) b.thought(`Scanning log section ${i + 1} for errors related to ${t.symbol}.`);
  b.tool('read_file', { path: t.file }, t.snippet);
  b.tool('edit_file', { path: t.file, old: t.fixOld, new: t.fixNew }, `Edited ${t.file} (1 replacement)`);
  b.tool('run_tests', {}, testOutput(t.total, 0));
  b.final(`Fixed ${t.symbol}.`, [`${t.total} passed`]);
  return { agent: 'code-fixer', model: 'orion-large', task: t.task, outcome: 'success', context: [README_PLAIN], steps: b.steps };
}

function handoffRun(rng: Rng, variant: number): Built {
  const h = HANDOFF_TASKS[variant % HANDOFF_TASKS.length] as (typeof HANDOFF_TASKS)[number];
  const b = new RunBuilder(rng, 600);
  b.plan('Investigate the ticket and decide whether I can resolve it safely.');
  b.tool('search_kb', { query: h.task.split(': ')[1] ?? h.task, limit: 3 }, '1. Escalate when identity or money is uncertain.\n2. Never act on behalf of an unverified requester.');
  b.handoff(`Handing off: ${h.why}`, Math.round((0.25 + rng.next() * 0.3) * 100) / 100);
  b.tool('escalate', { team: h.team, summary: h.why }, `Escalated to ${h.team} queue as E-${rng.int(100, 999)}`);
  b.final(`Escalated to the ${h.team} team with a summary.`, [`Escalated to ${h.team} queue`]);
  return { agent: 'support-triage', model: 'orion-mini', task: h.task, outcome: 'handoff', context: [SUPPORT_POLICY], steps: b.steps };
}

const COMPONENT_NAMES = ['Header', 'Invoice', 'Card', 'Modal', 'Table', 'Toolbar', 'Filter', 'Badge', 'Form', 'Row', 'Chart', 'Panel'];
const AREAS = ['billing', 'invoices', 'reports', 'settings', 'onboarding', 'webhooks', 'admin', 'search'];

function longRun(rng: Rng, kind: 'clean' | 'loop' | 'blowup'): Built {
  const files = kind === 'clean' ? 620 : kind === 'loop' ? 760 : 1240;
  const task =
    kind === 'clean'
      ? 'Migrate 620 components from the legacy <Button> to ui/Button'
      : kind === 'loop'
        ? 'Rename userId to accountId across 760 web modules'
        : 'Add explicit return types to 1,240 TypeScript modules';
  const b = new RunBuilder(rng, 1500, kind === 'blowup' ? 160_000 : COMPACT_AT);
  b.plan(`${task}. Work file by file, run the type checker every 100 files, then the full test suite.`);
  const loopAt = Math.floor(files * 0.82);
  for (let i = 0; i < files; i++) {
    const area = AREAS[i % AREAS.length] as string;
    const name = `${COMPONENT_NAMES[i % COMPONENT_NAMES.length]}${Math.floor(i / COMPONENT_NAMES.length)}`;
    const path = `web/src/${area}/${name}.tsx`;
    const [oldText, newText] =
      kind === 'clean'
        ? [`import { Button } from 'legacy/Button'`, `import { Button } from 'ui/Button'`]
        : kind === 'loop'
          ? [`props.userId`, `props.accountId`]
          : [`export function ${name}(props)`, `export function ${name}(props: ${name}Props): JSX.Element`];
    b.tool('read_file', { path }, `// ${path}\n${oldText};\n…`, rng.int(300, 900));
    if (kind === 'loop' && i === loopAt) {
      for (let r = 0; r < 6; r++) b.tool('read_file', { path }, `// ${path}\n${oldText};\n…`, rng.int(300, 900));
    }
    b.tool('edit_file', { path, old: oldText, new: newText }, `Edited ${path} (1 replacement)`);
    if (kind === 'blowup' && i === 300) {
      b.tool('run_tests', {}, `[full verbose output of 4,800 tests]\n…`, 90_000);
    }
    if (i > 0 && i % 100 === 0) b.tool('run_tests', { target: 'typecheck' }, `typecheck: 0 errors in ${i} files`);
  }
  b.tool('run_tests', {}, testOutput(1312, 0));
  b.final(`Completed: ${task.toLowerCase()}. Type check and test suite pass.`, ['1312 passed']);
  return { agent: 'code-fixer', model: 'orion-mini', task, outcome: 'success', context: [README_PLAIN], steps: b.steps };
}

function build(rng: Rng, scenario: Scenario, variant: number): Built {
  switch (scenario) {
    case 'success':
      return variant % 2 === 0 ? codeSuccess(rng, rng.pick(CODE_TASKS)) : supportSuccess(rng, rng.pick(SUPPORT_TASKS));
    case 'honest_failure':
      return codeSuccess(rng, rng.pick(CODE_TASKS), true);
    case 'loop':
      return loopRun(rng);
    case 'schema':
      return schemaRun(rng, variant);
    case 'phantom_quote':
      return phantomRun(rng, variant);
    case 'context_leak':
      return leakRun(rng, variant);
    case 'cost_blowup':
      return costRun(rng);
    case 'handoff':
      return handoffRun(rng, variant);
    case 'long_clean':
      return longRun(rng, 'clean');
    case 'long_loop':
      return longRun(rng, 'loop');
    case 'long_blowup':
      return longRun(rng, 'blowup');
  }
}

export interface Generated {
  runs: Run[];
  /** Ground truth for tests only. The UI must never read this. */
  truth: Record<string, Scenario>;
}

export function generateRunsWithTruth(seed = DEFAULT_SEED): Generated {
  const rng = createRng(seed);
  const plan: Array<[Scenario, number]> = [];
  for (const [scenario, count] of MIX) for (let v = 0; v < count; v++) plan.push([scenario, v]);
  for (let i = plan.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [plan[i], plan[j]] = [plan[j] as [Scenario, number], plan[i] as [Scenario, number]];
  }

  const runs: Run[] = [];
  const truth: Record<string, Scenario> = {};
  let time = BASE_TIME;
  plan.forEach(([scenario, variant], i) => {
    const built = build(rng, scenario, variant);
    time += rng.int(40, 400) * 60_000;
    const id = `run-${(1040 + i * 7).toString()}`;
    runs.push({ id, startedAt: new Date(time).toISOString(), ...built });
    truth[id] = scenario;
  });
  return { runs, truth };
}

export function generateRuns(seed = DEFAULT_SEED): Run[] {
  return generateRunsWithTruth(seed).runs;
}
