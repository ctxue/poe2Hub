import { command } from '../../lib/desktop';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
export type Game = 'poe1' | 'poe2';
export type MarketOptions = { season?: string; token?: string; category?: string; page?: number; filter?: string; search?: string; start?: string; end?: string };
export function marketRequest<T>(game: Game, kind: string, options?: MarketOptions, itemName?: string) {
  return command<T>('currency_data', { game, kind, options, itemName });
}

export const HOUR = 3600000;
export const MIN_INTERVAL = 15;
export const MAX_INTERVAL = 240;
export const DEFAULT_INTERVAL = 30;
// Remove snapshots left by versions that stored market history on disk.
if (typeof indexedDB !== 'undefined') {
  try { indexedDB.deleteDatabase('poehub-rates'); } catch { /* Storage may be blocked. */ }
}
export function validInterval(minutes: number) {
  return Number.isInteger(minutes) && minutes >= MIN_INTERVAL && minutes <= MAX_INTERVAL;
}
function readInterval(key: string) {
  try {
    const minutes = Number(localStorage.getItem(key));
    if (validInterval(minutes)) return minutes;
  } catch {
    /* Storage may be unavailable in a restricted webview. */
  }
  return DEFAULT_INTERVAL;
}
export const divine = '神圣石';
export const baseName = (game: Game) => (game === 'poe1' ? '混沌石' : '崇高石');
export type Quote = {
  item_name: string;
  engname: string;
  item_icon: string;
  currency_unit: string;
  latest_buy1: number;
  latest_sell1: number;
  latest_datetime: string;
  error: boolean;
  error_info: string;
  buy_avg?: number;
  sell_avg?: number;
  buy_avg_yesterday?: number;
  sell_avg_yesterday?: number;
  buy_avg_ratio?: number | null;
  sell_avg_ratio?: number | null;
  prev_buy1?: number;
  prev_buy1_datetime?: string;
  anomaly_count?: number;
  buy_avg_12h?: number;
  sell_avg_12h?: number;
  buy_avg_24h?: number;
  sell_avg_24h?: number;
};
export type Product = Quote & { category: string; key: string };
type Point = [hour: number, buy: number, sell: number, divineUnit: boolean];
type History = Record<string, Point[]>;
export type Snapshot = {
  historyUpdated?: number;
  asOf?: number;
  season: string;
  updated: number;
  items: Product[];
  history: History;
};
type Raw = Pick<Quote, 'item_name' | 'currency_unit'> & {
  datetime: string;
  category_label: string;
  buy1: number;
  sell1: number;
};
const keyOf = (category: string, name: string) => category + '/' + name;
export const time = (s: string) => (s ? Date.parse(s.replace(' ', 'T') + '+08:00') : NaN);
export const fmtTime = (t: number) =>
  new Date(t + 8 * HOUR).toISOString().slice(5, 16).replace('T', ' ');
const apiTime = (t: number) =>
  new Date(t + 8 * HOUR).toISOString().slice(0, 19).replace('T', ' ');
export function mergeHistory(old: History, rows: Raw[], now: number) {
  const series = new Map<string, Map<number, Point>>();
  function add(key: string, p: Point) {
    if (!(p[0] >= now - 30 * 24 * HOUR && p[0] <= now + HOUR)) return;
    if (!series.has(key)) series.set(key, new Map());
    series.get(key)!.set(p[0], p);
  }
  for (const [key, points] of Object.entries(old)) for (const p of points) add(key, p);
  for (const r of rows)
    add(keyOf(r.category_label, r.item_name), [
      time(r.datetime),
      r.buy1,
      r.sell1,
      r.currency_unit === 'd',
    ]);
  return Object.fromEntries(
    [...series].map(([key, points]) => [key, [...points.values()].sort((a, b) => a[0] - b[0])]),
  ) as History;
}
export function convert(value: number, inDivine: boolean, toDivine: boolean, rate?: number) {
  if (!Number.isFinite(value) || value <= 0) return null;
  if (inDivine === toDivine) return value;
  if (!rate || !Number.isFinite(rate) || rate <= 0) return null;
  return toDivine ? value / rate : value * rate;
}
export function prices(data: Snapshot, game: Game, unit: string, days: number) {
  const base = baseName(game),
    toD = unit === divine;
  const d = data.items.find((i) => i.item_name === divine);
  const rates = new Map((data.history[d?.key || ''] || []).map((p) => [p[0], p]));
  const since = (data.asOf ?? Date.now()) - days * 24 * HOUR;
  return data.items.map((item) => {
    const isBase = item.item_name === base;
    function latest(side: 'latest_buy1' | 'latest_sell1') {
      if (item.item_name === unit) return 1;
      return convert(isBase ? 1 : item[side], item.currency_unit === 'd', toD, d?.[side]);
    }
    const points =
      isBase || item.item_name === unit ? [...rates.values()] : data.history[item.key] || [];
    const trend = points
      .filter((p) => p[0] >= since)
      .map((p) => {
        const price = (side: 1 | 2) =>
          item.item_name === unit
            ? 1
            : convert(isBase ? 1 : p[side], !isBase && p[3], toD, rates.get(p[0])?.[side]);
        return { t: p[0], buy: price(1), sell: price(2) };
      });
    const valid = trend.filter((p) => p.buy != null);
    const change =
      valid.length > 1 ? (valid[valid.length - 1].buy! / valid[0].buy! - 1) * 100 : null;
    return { ...item, buy: latest('latest_buy1'), sell: latest('latest_sell1'), trend, change };
  });
}
export type Row = ReturnType<typeof prices>[number];
export function useRemoteTrend(game: Game, names: string, days: number, updated?: number, options?: MarketOptions, asOf?: number) {
  const scope = JSON.stringify([game, updated, options?.season, Boolean(options?.token)]);
  const key = JSON.stringify([scope, names, days]);
  const cache = useRef<{ scope: string; requests: Map<string, Promise<Raw[] | null>> } | undefined>(undefined);
  const [result, setResult] = useState<{ key: string; history: History; error: string; failed: boolean }>();
  useEffect(() => {
    if (!names || !updated) return;
    let alive = true;
    if (cache.current?.scope !== scope) cache.current = { scope, requests: new Map() };
    const requests = cache.current.requests;
    const items = JSON.parse(names) as string[];
    const itemKey = (name: string) => days + ':' + name;
    const timer = setTimeout(async () => {
      const missing = items.filter((name) => !requests.has(itemKey(name)));
      if (missing.length) {
        const batch = download<Record<string, Raw[] | null>>(game, 'history', {
          hours: days * 24,
          itemNames: missing,
          options: {
            ...options,
            start: asOf ? apiTime(asOf - days * 24 * HOUR) : undefined,
            end: asOf ? apiTime(asOf) : undefined,
          },
        }).catch(() => null);
        for (const name of missing) {
          requests.set(itemKey(name), batch.then((result) => {
            const rows = result?.[name];
            if (Array.isArray(rows)) return rows.filter((row) => row.item_name === name);
            requests.delete(itemKey(name));
            return null;
          }));
        }
      }
      const rows = await Promise.all(items.map((name) => requests.get(itemKey(name))));
      if (!alive) return;
      const unavailable = rows.every((entry) => !entry);
      const failed = !rows.some((entry) => entry?.length);
      const error = unavailable
        ? '走势更新失败'
        : failed ? '该时段暂无远程走势' : rows.some((entry) => !entry) ? '部分走势下载失败' : '';
      setResult({ key, history: mergeHistory({}, rows.flatMap((entry) => entry ?? []), asOf ?? Date.now()), error, failed });
    }, 220);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [scope, key, game, names, days, updated, options, asOf]);
  return result?.key === key ? result : undefined;
}

type Kind = 'summary' | 'seasons' | 'history';
type View = {
  minutes: number;
  data?: Snapshot;
  loading: boolean;
  syncing: boolean;
  quoteError: string;
  historyError: string;
  seasonError: string;
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function download<T>(game: Game, kind: Kind, params = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await command<T>('currency_data', { game, kind, ...params });
    } catch (e) {
      // Don't retry invalid requests, rate limits or malformed responses.
      if (attempt >= 2 || !/超时|中断|无法连接|5\d\d/.test(message(e))) throw e;
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
}

function withLatest(items: Product[], history: History, now: number) {
  return mergeHistory(
    history,
    items.map((i) => ({
      item_name: i.item_name,
      currency_unit: i.currency_unit,
      category_label: i.category,
      datetime: i.latest_datetime,
      buy1: i.latest_buy1,
      sell1: i.latest_sell1,
    })),
    now,
  );
}

export function createRates(game: Game, options?: MarketOptions) {
  const intervalKey = 'currency-refresh-minutes-' + game;
  let view: View = {
    minutes: readInterval(intervalKey),
    loading: false,
    syncing: false,
    quoteError: '',
    historyError: '',
    seasonError: '',
  };
  const listeners = new Set<() => void>();
  function update(change: Partial<View>) {
    view = { ...view, ...change };
    listeners.forEach((fn) => fn());
  }
  function save(data: Snapshot) {
    update({ data });
  }
  let historyTask: Promise<void> | undefined;
  function syncHistory() {
    const current = view.data;
    if (!current || Date.now() < (current.historyUpdated ?? 0) + HOUR) return;
    if (historyTask) return historyTask;
    update({ syncing: true, historyError: '' });
    historyTask = (async () => {
      try {
        const raw = await download<Raw[]>(game, 'history', {
          options: current.asOf ? {
            ...options,
            start: apiTime(current.asOf - 24 * HOUR),
            end: apiTime(current.asOf),
          } : options,
        });
        if (!Array.isArray(raw)) throw Error('返回数据无效');
        // A manual price refresh may have completed while history was downloading.
        const latest = view.data!;
        if (latest.season !== current.season && current.season) return;
        const now = Date.now();
        const reference = latest.asOf ?? now;
        save({ ...latest, historyUpdated: now, history: withLatest(latest.items, mergeHistory({}, raw, reference), reference) });
      } catch (e) {
        update({ historyError: '历史走势' + message(e) + '，保留已有走势' });
      } finally {
        historyTask = undefined;
        update({ syncing: false });
        if (current.season && view.data?.season !== current.season) void syncHistory();
      }
    })();
    return historyTask;
  }
  let refreshing = false;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const intervalMs = () => view.minutes * 60000;
  let failedAt = 0;
  function schedule() {
    clearTimeout(timer);
    if (!listeners.size || refreshing) return;
    const last = failedAt || view.data?.updated || Date.now();
    timer = setTimeout(() => void refresh(true), Math.max(0, last + intervalMs() - Date.now()));
  }
  async function refresh(force = false) {
    if (refreshing) return;
    refreshing = true;
    clearTimeout(timer);
    update({ loading: true, quoteError: '' });
    try {
      const old = view.data;
      if (
        !force &&
        old &&
        old.updated + intervalMs() > Date.now() &&
        old.season &&
        !view.seasonError
      ) {
        void syncHistory();
        return;
      }
      const request = ++revision;
      let confirmed: string | undefined;
      const seasonTask = options?.season ? Promise.resolve(confirmed = options.season) : download<Record<Game, string[]>>(game, 'seasons')
        .then((s) => (confirmed = s[game]?.[0]))
        .catch(() => undefined);
      let received = false;
      try {
        const groups = await download<{ category_label: string; items: Quote[] }[]>(
          game,
          'summary',
          { options },
        );
        const items = groups.flatMap((g) =>
          g.items.map((i) => ({
            ...i,
            category: g.category_label,
            key: keyOf(g.category_label, i.item_name),
          })),
        );
        if (!items.length) throw Error('未返回有效报价');
        const now = Date.now();
        const previous = view.data;
        const compatible = confirmed && confirmed !== previous?.season ? undefined : previous;
        const asOf = options?.season
          ? Math.max(0, ...items.map((i) => time(i.latest_datetime)).filter(Number.isFinite)) || undefined
          : undefined;
        save({
          season: confirmed ?? previous?.season ?? '',
          updated: now,
          items,
          asOf,
          historyUpdated: compatible?.historyUpdated,
          history: withLatest(items, compatible?.history ?? {}, asOf ?? now),
        });
        received = true;
        void syncHistory();
      } catch (e) {
        update({ quoteError: '最新报价' + message(e) + (old ? '，显示上次报价' : '') });
      } finally {
        update({ loading: false });
      }
      void seasonTask.then((season) => {
        if (request !== revision) return;
        update({ seasonError: season ? '' : '赛季信息暂不可用' });
        const latest = view.data;
        if (!latest) return;
        if (season && season !== latest.season) {
          if (!received) return;
          save({
            ...latest,
            season,
            ...(latest.season
              ? { historyUpdated: undefined, history: withLatest(latest.items, {}, Date.now()) }
              : {}),
          });
        }
        if (!options?.season && (!received || (latest.season && season && season !== latest.season))) void syncHistory();
      });
    } finally {
      refreshing = false;
      failedAt = view.quoteError ? Date.now() : 0;
      if (view.loading) update({ loading: false });
      schedule();
    }
  }
  return {
    get: () => view,
    setMinutes(minutes: number) {
      if (!validInterval(minutes)) return false;
      try {
        localStorage.setItem(intervalKey, String(minutes));
      } catch {
        return false;
      }
      update({ minutes });
      schedule();
      return true;
    },
    refresh,
    subscribe(fn: () => void) {
      listeners.add(fn);
      if (listeners.size === 1) void refresh();
      return () => {
        listeners.delete(fn);
        if (!listeners.size) clearTimeout(timer);
      };
    },
  };
}
const stores = { poe1: createRates('poe1'), poe2: createRates('poe2') };
// A hotkey lookup can share the current in-memory snapshot without starting a refresh timer.
export function currentQuotes() {
  const view = stores.poe2.get();
  return view.data && Date.now() - view.data.updated < view.minutes * 60000
    ? view.data.items : undefined;
}
export function useRates(game: Game, options?: MarketOptions) {
  const store = useMemo(() => options ? createRates(game, options) : stores[game], [game, options]);
  const view = useSyncExternalStore(store.subscribe, store.get);
  return {
    ...view,
    setMinutes: store.setMinutes,
    error: [view.quoteError, view.historyError, view.seasonError]
      .filter(Boolean)
      .join(' · '),
    refresh: () => void store.refresh(true),
  };
}

const unsubscribed = () => () => {};
const emptySnapshot = () => undefined;
export function useMarketRate(game: Game, enabled: boolean) {
  const store = stores[game];
  const view = useSyncExternalStore(enabled ? store.subscribe : unsubscribed, enabled ? store.get : emptySnapshot);
  const item = view?.data?.items.find((entry) => entry.item_name === divine);
  if (!item || item.error || !(item.latest_buy1 > 0)) return undefined;
  const at = time(item.latest_datetime);
  return Date.now() - at < 24 * HOUR ? { price: item.latest_buy1, at } : undefined;
}
