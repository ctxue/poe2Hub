import { itemData } from '../characters/model';
import type { TradeCatalog } from '../market/nativeTrade';
import { TRADE_PAGE_SIZE } from '../market/tradePagination';
import { draftFor, parseItem, precision, type Draft } from './equipment';
import { fmt, groupPrices, loadCatalog, search, type PriceResult, type Tip } from './market';

export const example = [
  '物品类别: 鞋子',
  '稀有度: 稀有',
  '风暴之履',
  '麻布鞋履',
  '--------',
  '物品等级: 80',
  '--------',
  '移动速度提高 30%',
  '+105 生命上限',
  '火焰抗性 +32%',
  '冰霜抗性 +28%',
].join('\n');

export function marketTip(result: PriceResult, catalog: TradeCatalog): Tip {
  const listings = result.listings.slice(0, TRADE_PAGE_SIZE);
  const groups = groupPrices(listings, catalog);
  const group = groups[0];
  const range =
    group && group.high > group.low
      ? ' · ' + fmt(group.low) + '–' + fmt(group.high) + ' ' + group.unit
      : '';
  return {
    item: result.draft.item.name,
    value: group ? fmt(group.median) + ' ' + group.unit : '暂无匹配挂价',
    detail: group
      ? group.count + ' 件低价挂单中位数' + range
      : result.league + ' · 试试放宽词缀范围',
    hint: '微调词缀',
    note: precision(result.draft) + (group && group.count < 3 ? ' · 样本较少' : ''),
    market: {
      url: result.url,
      draft: result.draft,
      league: result.league,
      listings: listings.map(({ item, price }) => {
        const unit = groups.find((g) => g.id === price?.currency)?.unit;
        return {
          item: { ...itemData(item), icon: undefined },
          price: price && price.amount > 0 && unit ? fmt(price.amount) + ' ' + unit : '未标价',
        };
      }),
    },
  };
}

// Allow the preview to show actual offers even when there is no copied item.
// Only this sample relaxes the rolls. Hotkey captures keep their exact bounds.
export function sampleDraft(catalog: TradeCatalog): Draft {
  const draft = draftFor(parseItem(example), catalog);
  return {
    ...draft,
    customized: true,
    parts: draft.parts.map((row) => ({ ...row, min: '', max: '' })),
  };
}

export async function reprice(
  market: NonNullable<Tip['market']>,
  draft: Draft,
  signal: AbortSignal,
) {
  const catalog = await loadCatalog();
  signal.throwIfAborted();
  const original = draftFor(draft.item, catalog);
  const result = await search(catalog, draft, market.league, signal);
  return { tip: marketTip(result, catalog), original };
}
