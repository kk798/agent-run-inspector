import { useCallback, useEffect, useState } from 'react';

export type Tab = 'timeline' | 'issues' | 'eval' | 'context';
const TABS: readonly Tab[] = ['timeline', 'issues', 'eval', 'context'];

export interface Route {
  runId: string | null;
  tab: Tab;
  step: number | null;
}

/** `#/run-1040/timeline/12`: deep links survive reloads and can be pasted into a bug report. */
export function parseHash(hash: string): Route {
  const [runId, tab, step] = hash.replace(/^#\/?/, '').split('/');
  const n = step !== undefined && /^\d+$/.test(step) ? Number(step) : null;
  return {
    runId: runId ? decodeURIComponent(runId) : null,
    tab: TABS.includes(tab as Tab) ? (tab as Tab) : 'timeline',
    step: n,
  };
}

export function formatHash(route: Route): string {
  if (!route.runId) return '#/';
  return `#/${encodeURIComponent(route.runId)}/${route.tab}${route.step !== null ? `/${route.step}` : ''}`;
}

export function useHashRoute(): [Route, (next: Route, opts?: { replace?: boolean }) => void] {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));

  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = useCallback((next: Route, opts?: { replace?: boolean }) => {
    const hash = formatHash(next);
    if (hash !== window.location.hash) {
      if (opts?.replace) window.history.replaceState(null, '', hash);
      else window.history.pushState(null, '', hash);
    }
    setRoute(next);
  }, []);

  return [route, navigate];
}
