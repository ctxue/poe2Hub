import {
  buildTradeQuery,
  tradeRequest,
  type TradeCatalog,
  type TradeListing,
} from '../market/nativeTrade';
import { TRADE_COOLDOWN_MS } from '../market/tradePagination';
import { manualPrice } from './model';

export function baseOffers(rows: TradeListing[], name: string) {
  const groups = { divine: [] as number[], exalted: [] as number[] };
  const seen = new Set<string>();
  for (const { id, item, price } of rows) {
    if (
      !id ||
      seen.has(id) ||
      !price ||
      (item.baseType ?? item.typeLine) !== name ||
      item.corrupted ||
      item.mirrored ||
      item.duplicated
    )
      continue;
    if (item.frameType !== 0 && item.rarity !== 'Normal' && item.rarity !== '普通') continue;
    const currency = price.currency;
    if (
      (currency !== 'divine' && currency !== 'exalted') ||
      !Number.isFinite(price.amount) ||
      price.amount <= 0
    )
      continue;
    if (!manualPrice(String(price.amount))) continue;
    seen.add(id);
    groups[currency].push(price.amount);
  }
  return Object.entries(groups)
    .filter(([, prices]) => prices.length)
    .map(([unit, prices]) => {
      prices.sort((a, b) => a - b);
      const suffix = unit === 'divine' ? 'd' : 'e';
      return {
        count: prices.length,
        low: prices[0] + suffix,
        high: prices[prices.length - 1] + suffix,
        // Always suggest an actual listing, never an interpolated or converted price.
        sample: prices[Math.floor(prices.length / 2)] + suffix,
      };
    });
}

export async function lookupBase(
  catalog: TradeCatalog,
  league: string,
  name: string,
  signal: AbortSignal,
) {
  const status = String(
    catalog.filters.find((f) => f.id === 'status_filters')?.filters[0]?.option?.options[0]?.id ||
      'online',
  );
  const query = buildTradeQuery(
    catalog,
    { 'type_filters.rarity': { option: 'normal' } },
    [],
    '',
    name,
    status,
    'asc',
  );
  const result = await tradeRequest<{ id: string; count: number }>('poe2', 'search', {
    league,
    query,
  });
  if (!result.count || signal.aborted) return [];
  await new Promise((resolve) => setTimeout(resolve, TRADE_COOLDOWN_MS));
  if (signal.aborted) return [];
  const page = await tradeRequest<{ result: TradeListing[] }>('poe2', 'fetch', {
    id: result.id,
    offset: 0,
  });
  return baseOffers(page.result, name);
}
