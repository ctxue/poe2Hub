import type { TradeListing } from './nativeTrade';

// The desktop fetch command consumes ten search IDs even if some offers have expired.
export const TRADE_PAGE_SIZE = 10;
export const TRADE_COOLDOWN_MS = 1100;

export function appendListings(current: TradeListing[], page: TradeListing[]) {
  const seen = new Set(current.map((listing) => listing.id));
  const next = [...current];
  for (const listing of page) {
    if (seen.has(listing.id)) continue;
    seen.add(listing.id);
    next.push(listing);
  }
  return next;
}

// Observe once per page. Re-arm after rendering it, including short or empty pages.
export function observeTradeEnd(
  root: HTMLElement,
  end: HTMLElement,
  notBefore: number,
  load: () => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const observer = new IntersectionObserver(
    (entries) => {
      if (stopped) return;
      clearTimeout(timer);
      if (!entries[entries.length - 1]?.isIntersecting) return;
      timer = setTimeout(
        () => {
          stop();
          load();
        },
        Math.max(0, notBefore - Date.now()),
      );
    },
    { root, rootMargin: '0px 0px 180px 0px' },
  );
  function stop() {
    stopped = true;
    clearTimeout(timer);
    observer.disconnect();
  }
  observer.observe(end);
  return stop;
}
