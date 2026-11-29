import { useEffect, useRef } from 'react';

export interface AutoScrollActiveTrackOptions {
  /** Margine interno (in px) per evitare tagli sui bordi/ombre delle righe visibili. Default: 12. */
  visibilityMarginPx?: number;
  /** Fattore sull'altezza del container oltre il quale il salto diventa istantaneo ('auto'). Default: 1.5. */
  smoothDistanceFactor?: number;
}

/**
 * Gestisce lo scroll automatico della tracklist quando cambia l'ID della traccia attiva,
 * portando al centro la riga fuori vista ed evitando salti quando è già interamente visibile.
 */
export function useAutoScrollActiveTrack(
  activeTrackId: string | null,
  options: AutoScrollActiveTrackOptions = {}
) {
  const { visibilityMarginPx = 12, smoothDistanceFactor = 1.5 } = options;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeItemRef = useRef<HTMLDivElement | null>(null);
  const isFirstRunRef = useRef(true);

  useEffect(() => {
    const isFirstRun = isFirstRunRef.current;
    isFirstRunRef.current = false;

    if (!activeTrackId) return;

    const container = containerRef.current;
    const item = activeItemRef.current;
    if (!container || !item) return;

    const containerRect = container.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();

    const isVisible =
      itemRect.top >= containerRect.top + visibilityMarginPx &&
      itemRect.bottom <= containerRect.bottom - visibilityMarginPx;

    if (isVisible) return;

    const itemOffsetTop = container.scrollTop + (itemRect.top - containerRect.top);
    const centeredTop = itemOffsetTop - (container.clientHeight - itemRect.height) / 2;
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const targetTop = Math.max(0, Math.min(centeredTop, maxScrollTop));

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const distance = Math.abs(targetTop - container.scrollTop);
    const isLongJump =
      container.clientHeight > 0 && distance > container.clientHeight * smoothDistanceFactor;

    const behavior: ScrollBehavior =
      isFirstRun || prefersReducedMotion || isLongJump ? 'auto' : 'smooth';

    if (typeof container.scrollTo === 'function') {
      container.scrollTo({ top: targetTop, behavior });
    } else {
      container.scrollTop = targetTop;
    }
  }, [activeTrackId, visibilityMarginPx, smoothDistanceFactor]);

  return { containerRef, activeItemRef };
}
