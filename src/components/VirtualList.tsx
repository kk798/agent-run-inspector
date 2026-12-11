import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

interface VirtualListProps<T> {
  items: readonly T[];
  /** Every row has the same height; that keeps scroll maths O(1) and avoids measuring thousands of nodes. */
  rowHeight: number;
  renderRow: (item: T, index: number, style: CSSProperties) => ReactNode;
  /** Rows rendered above and below the viewport so fast scrolling does not show blanks. */
  overscan?: number;
  /** Scrolls this row into view whenever it changes. */
  scrollToIndex?: number | null;
  /** When false, renders every row (used only to measure the difference). */
  virtualize?: boolean;
  activeDescendant?: string;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  ariaLabel: string;
  className?: string;
}

const FALLBACK_HEIGHT = 600;

/** Windowed list: renders only the rows in (or near) the viewport, so a 5,000-step run costs about as much as a 50-step one. */
export function VirtualList<T>({
  items,
  rowHeight,
  renderRow,
  overscan = 8,
  scrollToIndex = null,
  virtualize = true,
  activeDescendant,
  onKeyDown,
  ariaLabel,
  className,
}: VirtualListProps<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(FALLBACK_HEIGHT);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setViewport(el.clientHeight || FALLBACK_HEIGHT);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const onScroll = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setScrollTop(ref.current?.scrollTop ?? 0));
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || scrollToIndex === null || scrollToIndex < 0) return;
    const top = scrollToIndex * rowHeight;
    const current = el.scrollTop;
    const height = el.clientHeight || viewport;
    if (top >= current && top + rowHeight <= current + height) return;
    const target = Math.max(0, top - height / 2 + rowHeight / 2);
    el.scrollTop = target;
    setScrollTop(target);
    // `viewport` is read but deliberately not a dependency: re-centring on resize would fight the user's scrolling.
  }, [scrollToIndex, rowHeight]);

  // Stable style objects per row index let memoised rows skip re-rendering while they stay in the window.
  const styles = useRef<{ rowHeight: number; cache: Map<number, CSSProperties> }>({ rowHeight, cache: new Map() });
  if (styles.current.rowHeight !== rowHeight) styles.current = { rowHeight, cache: new Map() };
  const styleFor = (i: number): CSSProperties => {
    let style = styles.current.cache.get(i);
    if (!style) {
      style = { position: 'absolute', top: 0, left: 0, right: 0, height: rowHeight, transform: `translateY(${i * rowHeight}px)` };
      styles.current.cache.set(i, style);
    }
    return style;
  };

  const total = items.length;
  const start = virtualize ? Math.max(0, Math.floor(scrollTop / rowHeight) - overscan) : 0;
  const end = virtualize ? Math.min(total, Math.ceil((scrollTop + viewport) / rowHeight) + overscan) : total;

  const rows: ReactNode[] = [];
  for (let i = start; i < end; i++) {
    rows.push(renderRow(items[i] as T, i, styleFor(i)));
  }

  return (
    <div
      ref={ref}
      className={className}
      role="listbox"
      aria-label={ariaLabel}
      aria-activedescendant={activeDescendant}
      tabIndex={0}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      style={{ overflowY: 'auto', position: 'relative' }}
    >
      <div style={{ height: total * rowHeight, position: 'relative' }}>{rows}</div>
    </div>
  );
}
