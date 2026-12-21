import { createElement, useEffect, useSyncExternalStore } from 'react';
import { command } from '../../lib/desktop';
import { toast } from '../../lib/message';
import { divine, time, HOUR, prices, useRates, type Snapshot, type Game } from './data';
export const conditions = {
  above: '买一 ≥',
  below: '买一 ≤',
  rise: '近 24h 涨幅 ≥',
  fall: '近 24h 跌幅 ≥',
};
export type Rule = {
  id: string;
  key: string;
  name: string;
  unit: string;
  season: string;
  kind: keyof typeof conditions;
  target: number;
  hit: boolean;
};
type Settings = { rules: Rule[]; log: { at: number; text: string }[] };
export function describe(r: Rule) {
  return (
    r.name +
    ' ' +
    conditions[r.kind] +
    ' ' +
    r.target +
    (['rise', 'fall'].includes(r.kind) ? '%' : ' ' + r.unit)
  );
}
export function evaluate(settings: Settings, data: Snapshot, game: Game, now: number) {
  const logs: Settings['log'] = [];
  let changed = false;
  const maps = new Map<string, Map<string, ReturnType<typeof prices>[number]>>();
  const watched = new Set(settings.rules.map((r) => r.key));
  const subset = {
    ...data,
    items: data.items.filter((item) => watched.has(item.key) || item.item_name === divine),
  };
  const rules = settings.rules.map((rule) => {
    if (!data.season || rule.season !== data.season) return rule;
    if (!maps.has(rule.unit))
      maps.set(rule.unit, new Map(prices(subset, game, rule.unit, 1).map((row) => [row.key, row])));
    const row = maps.get(rule.unit)!.get(rule.key);
    const fresh = (date: string) => Math.abs(now - time(date)) <= 6 * HOUR;
    if (!row || row.error || row.buy === null || !fresh(row.latest_datetime)) return rule;
    if ((row.currency_unit === 'd') !== (rule.unit === divine)) {
      const d = data.items.find((i) => i.item_name === divine);
      if (!d || d.error || !fresh(d.latest_datetime)) return rule;
    }
    const change = rule.kind === 'rise' || rule.kind === 'fall';
    if (change && row.change === null) return rule;
    const metric = change ? (rule.kind === 'rise' ? row.change! : -row.change!) : row.buy;
    const value = change ? Number(metric.toFixed(2)) : metric;
    const hit = rule.kind === 'below' ? value <= rule.target : value >= rule.target;
    if (hit === rule.hit) return rule;
    changed = true;
    if (hit)
      logs.push({
        at: now,
        text:
          describe(rule) +
          ' · 买一 ' +
          Number(row.buy.toPrecision(5)) +
          ' ' +
          rule.unit +
          (change ? '（' + row.change!.toFixed(2) + '%）' : ''),
      });
    return { ...rule, hit };
  });
  return {
    next: changed ? { rules, log: [...logs, ...settings.log].slice(0, 50) } : settings,
    logs,
  };
}
const empty: Settings = { rules: [], log: [] };
const key = (g: Game) => 'poehub-price-alerts-' + g;
function subscribe(fn: () => void) {
  window.addEventListener('price-rules', fn);
  return () => window.removeEventListener('price-rules', fn);
}
const cache = new Map<Game, Settings>();
function read(g: Game) {
  if (!cache.has(g)) {
    try {
      const s = JSON.parse(localStorage.getItem(key(g)) || 'null');
      cache.set(g, Array.isArray(s?.rules) && Array.isArray(s?.log) ? s : empty);
    } catch {
      return empty;
    }
  }
  return cache.get(g)!;
}
export function useAlerts(g: Game) {
  return useSyncExternalStore(
    subscribe,
    () => read(g),
    () => empty,
  );
}
export function persist(g: Game, s: Settings) {
  try {
    localStorage.setItem(key(g), JSON.stringify(s));
    cache.set(g, s);
    window.dispatchEvent(new Event('price-rules'));
    return true;
  } catch {
    toast.error('无法保存本机提醒设置');
    return false;
  }
}
export function PriceMonitor({ game }: { game: Game }) {
  const { data } = useRates(game);
  const settings = useAlerts(game);
  useEffect(() => {
    if (!data || !settings.rules.length || read(game) !== settings) return;
    const { next, logs } = evaluate(settings, data, game, Date.now());
    if (next === settings || !persist(game, next) || !logs.length) return;
    const body =
      logs
        .slice(0, 3)
        .map((l) => l.text)
        .join('\n') + (logs.length > 3 ? ' 等 ' + logs.length + ' 条' : '');
    toast.info(body);
    void command('price_alert', { body }).catch(() =>
      toast.warning('系统通知未能发送，可在通货提醒中查看记录'),
    );
  }, [data, game, settings]);
  return null;
}
export function AlertService({ game }: { game: Game }) {
  const settings = useAlerts(game);
  return settings.rules.length ? createElement(PriceMonitor, { game }) : null;
}
