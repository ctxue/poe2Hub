import { command } from '../../lib/desktop';

export interface TradeOption {
  id: string | number | null;
  text: string;
}
export interface TradeFilter {
  id: string;
  text?: string;
  minMax?: boolean;
  option?: { options: TradeOption[] };
  input?: { placeholder?: string };
}
export interface TradeFilterGroup {
  id: string;
  title?: string;
  filters: TradeFilter[];
}
export interface TradeStat {
  id: string;
  text: string;
  option?: { options: TradeOption[] };
}
export interface TradeCatalog {
  leagues: { id: string; text?: string }[];
  filters: TradeFilterGroup[];
  stats: { id: string; label: string; entries: TradeStat[] }[];
  items: {
    id: string;
    label: string;
    entries: { name?: string; type: string; discriminator?: string }[];
  }[];
  static: { entries: { id: string; text: string; image?: string }[] }[];
}
export interface FilterValue {
  min?: string;
  max?: string;
  option?: string;
  input?: string;
}
export interface StatRow {
  key: number;
  id: string;
  label: string;
  enabled: boolean;
  min: string;
  max: string;
  weight: string;
  option?: string;
}
export interface StatGroup {
  key: number;
  type: string;
  min: string;
  max: string;
  rows: StatRow[];
}
export interface TradeListing {
  id: string;
  item: Record<string, unknown>;
  price?: { amount: number; currency: string };
  indexed?: string;
  recordedAt?: number;
}
export function tradeRequest<T>(
  game: string,
  action: string,
  params: Record<string, unknown> = {},
) {
  return command<T>('native_trade', { game, action, params });
}
function number(value: string | undefined) {
  if (!value?.trim()) return undefined;
  const result = Number(value);
  if (!Number.isFinite(result)) throw new Error('筛选数值必须是有效数字');
  return result;
}
function range(value: FilterValue) {
  const min = number(value.min),
    max = number(value.max);
  if (min !== undefined && max !== undefined && min > max) throw new Error('最小值不能大于最大值');
  return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
}
export function buildTradeQuery(
  catalog: TradeCatalog,
  values: Record<string, FilterValue>,
  groups: StatGroup[],
  name: string,
  type: string,
  status: string,
  sort: string,
) {
  const filters: Record<string, unknown> = {};
  for (const group of catalog.filters) {
    if (group.id === 'status_filters') continue;
    const entries: Record<string, unknown> = {};
    for (const filter of group.filters) {
      const value = values[`${group.id}.${filter.id}`];
      if (!value) continue;
      const entry: Record<string, unknown> = range(value);
      if (value.option !== undefined && value.option !== '__any')
        entry.option = value.option === '__null' ? null : value.option;
      if (value.input?.trim()) entry.input = value.input.trim();
      if (Object.keys(entry).length) entries[filter.id] = entry;
    }
    if (Object.keys(entries).length) filters[group.id] = { filters: entries };
  }
  const stats = groups
    .filter((g) => g.rows.length)
    .map((g) => ({
      type: g.type,
      ...(g.type === 'count' || g.type === 'weight' ? { value: range(g) } : {}),
      filters: g.rows.map((row) => ({
        id: row.id,
        disabled: !row.enabled,
        value: {
          ...range(row),
          ...(row.option !== undefined && row.option !== '__any'
            ? { option: row.option === '__null' ? null : row.option }
            : {}),
          ...(g.type === 'weight' ? { weight: number(row.weight) ?? 1 } : {}),
        },
      })),
    }));
  return {
    query: {
      status: { option: status },
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(type.trim() ? { type: type.trim() } : {}),
      stats: stats.length ? stats : [{ type: 'and', filters: [] }],
      filters,
    },
    sort: { price: sort },
  };
}
