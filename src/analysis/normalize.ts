/**
 * Text normalisation for evidence matching.
 *
 * Tool outputs are often JSON-encoded (`\"`, `\n`, `é`) while the agent quotes them as plain text, with
 * different whitespace or typographic quotes. A quote counts as verified only if it appears in a tool output after
 * both sides go through the same normalisation. Normalisation never makes text *more* permissive than that:
 * no lower-casing, no fuzzy matching.
 */
export function normalizeForMatch(input: string): string {
  return input
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\(["\\/])/g, '$1')
    .replace(/\\[nrt]/g, ' ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Stable key for "is this the same tool call": tool name plus arguments with sorted keys. */
export function callSignature(tool: string, args: Record<string, unknown> | undefined): string {
  return `${tool}(${stableStringify(args ?? {})})`;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}
