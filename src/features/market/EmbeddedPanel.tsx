import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { command } from '../../lib/desktop';
import { createLatestTask } from '../../lib/latestTask';

// A single native WebView is reused across route changes. Complete its previous
// hide request before applying the next page's show request.
let panelRequest = Promise.resolve();
function updatePanel(params: Record<string, unknown>, stale = () => false) {
  const request = panelRequest.then(async () => {
    if (!stale()) await command('set_panel', params);
  });
  panelRequest = request.catch(() => {});
  return request;
}

export function EmbeddedPanel({
  target,
  onError,
  destination,
  active = true,
}: {
  target: 'market';
  destination?: string;
  active?: boolean;
  onError: (message: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  useEffect(() => {
    if (!active) {
      void updatePanel({ target: null, closingTarget: target }).catch(() => {});
      return;
    }
    let disposed = false;
    setLoading(true);
    let lastRequested = '';
    const updater = createLatestTask(
      async (bounds: { x: number; y: number; width: number; height: number }) => {
        if (disposed) return;
        try {
          await updatePanel({ target, destination, ...bounds }, () => disposed);
        } catch (e) {
          lastRequested = '';
          if (!disposed) errorRef.current(String(e));
        } finally {
          if (!disposed) setLoading(false);
        }
      },
    );
    const update = (immediate = false) => {
      const rect = root.current?.getBoundingClientRect();
      if (!rect || rect.width < 1 || rect.height < 1) return;
      const x = Math.ceil(rect.left);
      const y = Math.ceil(rect.top);
      const bounds = {
        x,
        y,
        width: Math.floor(rect.right) - x,
        height: Math.floor(rect.bottom) - y,
      };
      if (bounds.width < 1 || bounds.height < 1) return;
      const key = JSON.stringify(bounds);
      if (key === lastRequested) return;
      lastRequested = key;
      updater.schedule(bounds, immediate);
    };
    const observer = new ResizeObserver(() => update());
    if (root.current) observer.observe(root.current);
    const onResize = () => update();
    window.addEventListener('resize', onResize);
    update(true);
    return () => {
      disposed = true;
      observer.disconnect();
      window.removeEventListener('resize', onResize);
      void updater.dispose();
      void updatePanel({ target: null, closingTarget: target }).catch(() => {});
    };
  }, [target, destination, active]);
  return (
    <div ref={root} className="embedded-panel" aria-label="官方市集" aria-busy={loading}>
      {loading && (
        <div className="embedded-panel-status data-reveal" role="status">
          <Loader2 size={16} className="motion-safe:animate-spin" /> 正在打开市集…
        </div>
      )}
    </div>
  );
}
