import { currentQuotes, fmtTime, HOUR, marketRequest, time, type Quote } from '../currency/data';
import { tradeRequest, type TradeCatalog, type TradeListing } from '../market/nativeTrade';
import { TRADE_COOLDOWN_MS, TRADE_PAGE_SIZE, appendListings } from '../market/tradePagination';
import { byName, compact, priceQuery, type Draft, type Equipment } from './equipment';
import type { Item } from '../characters/model';

export type Capture = { id?: number; text?: string; lines?: string[]; error?: string };
export type Hotkeys = { enabled: boolean; key: number; ocr: boolean; seconds: number };
export type Tip = {
  item: string;
  value: string;
  detail: string;
  hint: string;
  note: string;
  loading?: boolean;
  market?: { draft: Draft; league: string; url: string; listings: { item: Item; price: string }[] };
};
export type PriceResult = {
  league: string;
  id: string;
  at: number;
  count: number;
  total: number;
  offset: number;
  listings: TradeListing[];
  url: string;
  draft: Draft;
};
export type CurrencyResult = {
  quote: Quote;
  stack: number;
  unit: string;
  when: string;
  stale: boolean;
};
export const fmt = (n: number) =>
  Number.isFinite(n) && n > 0 ? n.toLocaleString('zh-CN', { maximumSignificantDigits: 7 }) : '—';
export const formatClock = (n: number) =>
  new Date(n).toLocaleTimeString('zh-CN', { hour12: false });
export const safeError = (e: unknown) => (e instanceof Error ? e.message : String(e));
let catalogTask: Promise<TradeCatalog> | undefined;
let loaded = 0;
export function loadCatalog(force = false) {
  if (force || !catalogTask || Date.now() - loaded > 3600000) {
    loaded = Date.now();
    catalogTask = tradeRequest<TradeCatalog>('poe2', 'catalog', { refresh: force })
      .then((c) => {
        if (!c.leagues?.length || !c.items?.length || !c.stats?.length || !c.filters?.length)
          throw Error('市集目录不完整，请重新加载');
        return c;
      })
      .catch((e) => {
        catalogTask = undefined;
        throw e;
      });
  }
  return catalogTask;
}
let summary: Promise<Quote[]> | undefined;
let summaryAt = 0;
export function quotes() {
  const snapshot = currentQuotes();
  if (snapshot) return Promise.resolve(snapshot);
  if (!summary || Date.now() - summaryAt > 5 * 60000) {
    summaryAt = Date.now();
    summary = marketRequest<{ items: Quote[] }[]>('poe2', 'summary')
      .then((groups) => groups.flatMap((g) => g.items))
      .catch((e) => {
        summary = undefined;
        throw e;
      });
  }
  return summary;
}

export function identify(
  lines: string[],
  rates: Quote[],
  catalog?: TradeCatalog,
  stackSize = 1,
): Equipment | CurrencyResult | undefined {
  const hits = new Map<string, Equipment | CurrencyResult>();
  for (const line of lines) {
    // Never pass raw OCR text to the market, history or an external OCR service.
    const key = compact(line).replace(/\(\d+(?:\.\d+)?[de]\)$/, '');
    const prefix = key.match(/^(\d{1,5})[x×*](.+)$/);
    const suffix = key.match(/^(.+?)[x×*](\d{1,5})$/);
    const name = prefix?.[2] ?? suffix?.[1] ?? key;
    if (!name || name.length > 100) continue;
    const matched = rates.filter(
      (r) => compact(r.item_name) === name || (r.engname && compact(r.engname) === name),
    );
    if (matched.length > 1) throw Error('多个分类存在同名物品，请在通货页核对');
    const q = matched[0];
    if (q) {
      const at = time(q.latest_datetime);
      if (q.error || !(q.latest_buy1 > 0 || q.latest_sell1 > 0))
        throw Error('该物品的报价待核实，暂不估价');
      hits.set(q.item_name, {
        quote: q,
        stack: Number(prefix?.[1] ?? suffix?.[2]) || stackSize,
        unit: q.currency_unit === 'd' ? '神圣石' : '崇高石',
        when: Number.isFinite(at) ? fmtTime(at) : '时间未知',
        stale: !Number.isFinite(at) || Date.now() - at > 6 * HOUR,
      });
    } else if (catalog) {
      const found = byName(name, catalog);
      if (found) hits.set(found.name, found);
    }
  }
  if (hits.size > 1) throw Error('附近有多个物品，请单独对准一个名称或复制查价');
  return hits.values().next().value;
}

export function groupPrices(listings: TradeListing[], catalog: TradeCatalog) {
  const units = new Map(
    catalog.static.flatMap((g) => g.entries.map((e) => [e.id, e.text] as const)),
  );
  const groups = new Map<string, number[]>();
  for (const { price } of appendListings([], listings)) {
    if (!price?.currency || !Number.isFinite(price.amount) || price.amount <= 0) continue;
    const group = groups.get(price.currency) ?? [];
    group.push(price.amount);
    groups.set(price.currency, group);
  }
  return [...groups]
    .map(([id, prices]) => {
      prices.sort((a, b) => a - b);
      const n = prices.length;
      const median = (prices[Math.floor((n - 1) / 2)] + prices[Math.floor(n / 2)]) / 2;
      return {
        unit: units.get(id) || id,
        id,
        count: n,
        low: prices[0],
        median,
        high: prices[n - 1],
      };
    })
    .sort((a, b) => b.count - a.count);
}

// Serialize requests through the existing desktop trade client. A later capture
// supersedes queued work, including the gap between a search and its fetch.
let nextAt = 0;
let tail = Promise.resolve();
function queue<T>(action: string, params: Record<string, unknown>, signal: AbortSignal) {
  const run = tail.then(async () => {
    signal.throwIfAborted();
    if (nextAt > Date.now()) await new Promise((r) => setTimeout(r, nextAt - Date.now()));
    signal.throwIfAborted();
    const value = await tradeRequest<T>('poe2', action, params);
    nextAt = Date.now() + TRADE_COOLDOWN_MS;
    signal.throwIfAborted();
    return value;
  });
  tail = run.then(
    () => {},
    () => {},
  );
  return run;
}
export async function nextPage(r: PriceResult, signal: AbortSignal): Promise<PriceResult> {
  if (r.offset >= r.count) return r;
  const { result } = await queue<{ result: TradeListing[] }>(
    'fetch',
    { id: r.id, offset: r.offset },
    signal,
  );
  return { ...r, offset: r.offset + TRADE_PAGE_SIZE, listings: appendListings(r.listings, result) };
}
export async function search(
  catalog: TradeCatalog,
  draft: Draft,
  league: string,
  signal: AbortSignal,
) {
  if (!catalog.leagues.some((l) => l.id === league)) throw Error('请选择当前有效的赛季');
  const query = priceQuery(catalog, draft);
  const result = await queue<{ id: string; count: number; total: number }>(
    'search',
    { league, query },
    signal,
  );
  const url =
    'https://poe.game.qq.com/trade2/search/poe2/' +
    encodeURIComponent(league) +
    '/' +
    encodeURIComponent(result.id);
  return nextPage(
    { ...result, league, at: Date.now(), offset: 0, listings: [], url, draft },
    signal,
  );
}
