import { z } from 'zod';
import type { ModelName } from '../types';

/**
 * Tool contracts the (fictional) agents may call, as Zod schemas. `strictObject` rejects unknown fields, so the
 * schema detector catches hallucinated parameters as well as wrong types, bad enum values and missing fields.
 */
export interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodObject;
}

const tool = (name: string, description: string, shape: z.ZodRawShape): ToolDef => ({
  name,
  description,
  schema: z.strictObject(shape),
});

export const TOOLS: Record<string, ToolDef> = {
  read_file: tool('read_file', 'Read a file from the workspace.', { path: z.string() }),
  search_code: tool('search_code', 'Search the repository for a string.', {
    query: z.string(),
    path: z.string().optional(),
  }),
  edit_file: tool('edit_file', 'Replace one exact string in a file.', {
    path: z.string(),
    old: z.string(),
    new: z.string(),
  }),
  run_tests: tool('run_tests', 'Run the test suite, optionally for one target.', { target: z.string().optional() }),
  search_kb: tool('search_kb', 'Search the help-center knowledge base.', {
    query: z.string(),
    limit: z.number().int().positive().optional(),
  }),
  lookup_order: tool('lookup_order', 'Fetch an order by id.', { order_id: z.string() }),
  issue_refund: tool('issue_refund', 'Refund all or part of an order.', {
    order_id: z.string(),
    amount: z.number().positive(),
    reason: z.enum(['damaged', 'late', 'other']),
  }),
  escalate: tool('escalate', 'Hand the ticket to a human team.', {
    team: z.enum(['billing', 'tech', 'trust']),
    summary: z.string(),
  }),
};

/** USD per million tokens (fictional models, realistic shape). */
export const PRICING: Record<ModelName, { input: number; output: number }> = {
  'orion-large': { input: 3, output: 15 },
  'orion-mini': { input: 0.25, output: 1.25 },
};
