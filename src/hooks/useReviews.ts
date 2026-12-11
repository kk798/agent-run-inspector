import { useCallback, useState } from 'react';
import type { Decision, Review } from '../types';

export const REVIEWS_KEY = 'agent-run-inspector:reviews:v1';

export type Reviews = Record<string, Review>;

/** Storage can be unavailable (private mode, blocked site data); the app must keep working without it. */
export function loadReviews(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): Reviews {
  try {
    const raw = storage?.getItem(REVIEWS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Reviews = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const v = value as Partial<Review> | null;
      if (v && (v.decision === 'approved' || v.decision === 'rejected') && typeof v.reason === 'string' && typeof v.at === 'string') {
        out[id] = { decision: v.decision, reason: v.reason, at: v.at };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveReviews(reviews: Reviews) {
  try {
    safeStorage()?.setItem(REVIEWS_KEY, JSON.stringify(reviews));
  } catch {
    /* storage full or blocked: keep the in-memory state */
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

export function useReviews() {
  const [reviews, setReviews] = useState<Reviews>(() => loadReviews());

  const decide = useCallback((runId: string, decision: Decision, reason: string) => {
    setReviews((prev) => {
      const next = { ...prev, [runId]: { decision, reason: reason.trim(), at: new Date().toISOString() } };
      saveReviews(next);
      return next;
    });
  }, []);

  const clear = useCallback((runId: string) => {
    setReviews((prev) => {
      const next = { ...prev };
      delete next[runId];
      saveReviews(next);
      return next;
    });
  }, []);

  return { reviews, decide, clear };
}
