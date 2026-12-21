import { useLayoutEffect, useState, type RefObject } from 'react';
/** Shared viewport/local coordinates anchored below an actual toolbar, including wrapped rows. */
export function useOverlayAnchor(
  anchor: RefObject<HTMLElement | null>,
  container: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  const [position, setPosition] = useState({ viewport: 100, local: 40 });
  useLayoutEffect(() => {
    if (!enabled || !anchor.current || !container.current) return;
    const measure = () => {
      const a = anchor.current?.getBoundingClientRect(),
        c = container.current?.getBoundingClientRect();
      if (!a || !c) return;
      const viewport = Math.round(a.bottom + 6),
        local = Math.round(a.bottom - c.top + 6);
      setPosition((p) => (p.viewport === viewport && p.local === local ? p : { viewport, local }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(anchor.current);
    observer.observe(container.current);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [anchor, container, enabled]);
  return position;
}
