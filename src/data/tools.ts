import type { ModelName, ToolSpec } from '../types';

/** Tool contracts the (fictional) agents are allowed to call. The schema detector validates every call against these. */
export const TOOLS: Record<string, ToolSpec> = {
  read_file: {
    name: 'read_file',
    description: 'Read a file from the workspace.',
    params: { path: { type: 'string' } },
    required: ['path'],
  },
  search_code: {
    name: 'search_code',
    description: 'Search the repository for a string.',
    params: { query: { type: 'string' }, path: { type: 'string' } },
    required: ['query'],
  },
  edit_file: {
    name: 'edit_file',
    description: 'Replace one exact string in a file.',
    params: { path: { type: 'string' }, old: { type: 'string' }, new: { type: 'string' } },
    required: ['path', 'old', 'new'],
  },
  run_tests: {
    name: 'run_tests',
    description: 'Run the test suite, optionally for one target.',
    params: { target: { type: 'string' } },
    required: [],
  },
  search_kb: {
    name: 'search_kb',
    description: 'Search the help-center knowledge base.',
    params: { query: { type: 'string' }, limit: { type: 'number' } },
    required: ['query'],
  },
  lookup_order: {
    name: 'lookup_order',
    description: 'Fetch an order by id.',
    params: { order_id: { type: 'string' } },
    required: ['order_id'],
  },
  issue_refund: {
    name: 'issue_refund',
    description: 'Refund all or part of an order.',
    params: {
      order_id: { type: 'string' },
      amount: { type: 'number' },
      reason: { type: 'string', enum: ['damaged', 'late', 'other'] },
    },
    required: ['order_id', 'amount', 'reason'],
  },
  escalate: {
    name: 'escalate',
    description: 'Hand the ticket to a human team.',
    params: { team: { type: 'string', enum: ['billing', 'tech', 'trust'] }, summary: { type: 'string' } },
    required: ['team', 'summary'],
  },
};

/** USD per million tokens (fictional models, realistic shape). */
export const PRICING: Record<ModelName, { input: number; output: number }> = {
  'orion-large': { input: 3, output: 15 },
  'orion-mini': { input: 0.25, output: 1.25 },
};
