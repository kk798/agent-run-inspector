/**
 * Opt-in render timing for the README's performance numbers. Inactive unless the page is opened with `?perf=1`
 * (add `&novirt=1` to render every timeline row for comparison). Results are written to
 * `<html data-perf="…">` so a headless browser can read them from the DOM.
 */
const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
export const PERF_MODE = params.get('perf') === '1';
export const NO_VIRTUALIZATION = params.get('novirt') === '1';

const starts: Record<string, number> = {};
const results: Record<string, number | string> = {};

export function perfStart(name: string) {
  if (PERF_MODE) starts[name] = performance.now();
}

/** Ends a measurement after the next paint. */
export function perfEnd(name: string, after?: () => void) {
  const start = starts[name];
  if (!PERF_MODE || start === undefined) return;
  delete starts[name];
  requestAnimationFrame(() =>
    setTimeout(() => {
      results[name] = Math.round((performance.now() - start) * 10) / 10;
      results.domRows = document.querySelectorAll('[data-step]').length;
      results.virtualized = NO_VIRTUALIZATION ? 'no' : 'yes';
      document.documentElement.dataset.perf = JSON.stringify(results);
      after?.();
    }, 0),
  );
}
