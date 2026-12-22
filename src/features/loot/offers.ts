import {
  buildTradeQuery,
  tradeRequest,
  type TradeCatalog,
  type TradeListing,
} from '../market/nativeTrade';
import { TRADE_COOLDOWN_MS } from '../market/tradePagination';
import { plainText } from '../characters/model';
import { manualPrice } from './model';

function matchesBase(item: TradeListing['item'], name: string) {
  return (
    plainText(item.baseType || item.typeLine).trim() === name &&
    !item.corrupted &&
    !item.mirrored &&
    !item.duplicated &&
    (item.frameType === 0 || item.rarity === 'Normal' || item.rarity === '普通')
  );
}

export function baseOffers(rows: TradeListing[], name: string) {
  const groups = { divine: [] as number[], exalted: [] as number[] };
  const seen = new Set<string>();
  for (const { id, item, price } of rows) {
    if (!id || seen.has(id) || !price || !matchesBase(item, name)) continue;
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

export function offerSummary(rows: TradeListing[], name: string, catalog: TradeCatalog) {
  const units = new Map(
    catalog.static.flatMap((g) => g.entries).map((i) => [i.id, plainText(i.text)]),
  );
  const candidates = rows.filter((row) => matchesBase(row.item, name));
  const grouped = baseOffers(
    candidates.map((row) => {
      const price = row.price;
      if (!price) return row;
      const unit = units.get(price.currency);
      const currency =
        unit === '神圣石' ? 'divine' : unit === '崇高石' ? 'exalted' : price.currency;
      return { ...row, price: { ...price, currency } };
    }),
    name,
  );
  const currencies = [
    ...new Set(
      candidates.flatMap((row) =>
        row.price ? [units.get(row.price.currency) || row.price.currency] : [],
      ),
    ),
  ];
  let message = '同底材普通装备挂价，点击填入参考值。';
  if (!rows.length) message = '挂单已失效，请重新查询。';
  else if (!candidates.length)
    message = '前 ' + rows.length + ' 件均不符合同底材、普通、未腐化且非复制品的条件。';
  else if (!grouped.length)
    message = currencies.length
      ? '当前挂单使用' + currencies.join('、') + '，没有可用的神圣石或崇高石报价。'
      : '匹配的挂单未标价，可手动填写。';
  return { grouped, message };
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
  if (!result.count || signal.aborted)
    return { grouped: [], message: '所选赛季暂无匹配挂单，可切换赛季或手动填写。' };
  await new Promise((resolve) => setTimeout(resolve, TRADE_COOLDOWN_MS));
  if (signal.aborted) return;
  const page = await tradeRequest<{ result: TradeListing[] }>('poe2', 'fetch', {
    id: result.id,
    offset: 0,
  });
  return offerSummary(page.result, name, catalog);
}
