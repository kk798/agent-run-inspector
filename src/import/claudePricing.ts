/**
 * Approximate Claude API list prices in USD per million tokens, used only to *estimate* what an imported session
 * cost. Cache writes are priced at 1.25x fresh input (5-minute cache); cache reads at the published rate where
 * known, else 0.1x input. Prices change: treat the result as an estimate, not a bill.
 */
interface Rate {
  input: number;
  output: number;
  cacheRead: number;
}

const rate = (input: number, output: number, cacheRead = input * 0.1): Rate => ({ input, output, cacheRead });

/** Longest matching prefix wins, so "claude-opus-5-5" is checked before "claude-opus-5". */
const RATES: Array<[prefix: string, rate: Rate]> = [
  ['claude-fable-5-2', rate(8, 40, 0.2)],
  ['claude-mythos-5-2', rate(8, 40, 0.2)],
  ['claude-fable-5-1', rate(10, 50)],
  ['claude-mythos-5-1', rate(10, 50)],
  ['claude-fable-5', rate(10, 50)],
  ['claude-opus-5-5', rate(4, 20, 0.2)],
  ['claude-opus-5', rate(5, 25)],
  ['claude-opus-4', rate(5, 25)],
  ['claude-sonnet-5-5', rate(2, 10, 0.1)],
  ['claude-sonnet-5', rate(2, 10)],
  ['claude-sonnet-4', rate(3, 15)],
  ['claude-haiku-5-5', rate(0.1, 0.5)],
  ['claude-haiku-4', rate(1, 5)],
].sort((a, b) => (b[0] as string).length - (a[0] as string).length) as Array<[string, Rate]>;

export function rateFor(model: string): Rate | undefined {
  return RATES.find(([prefix]) => model.startsWith(prefix))?.[1];
}

export interface CallUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Estimated USD cost of one model call, or undefined when the model is not in the table. */
export function estimateCallCostUsd(model: string, u: CallUsage): number | undefined {
  const r = rateFor(model);
  if (!r) return undefined;
  return (u.input * r.input + u.cacheWrite * r.input * 1.25 + u.cacheRead * r.cacheRead + u.output * r.output) / 1_000_000;
}
