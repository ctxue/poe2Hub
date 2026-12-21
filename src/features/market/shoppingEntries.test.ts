import { expect, it } from 'vitest';
import {
  addShoppingEntry,
  planShoppingEntry,
  shoppingTotals,
  toggleShoppingPurchase,
  type ShoppingOffer,
} from './shoppingEntries';
import type { ItemPreview } from '../characters/pobEngine';

const trade = (id: string, currency = 'divine', amount = 2, league = '赛季'): ShoppingOffer => ({
  id,
  league,
  recordedAt: 1,
  marketUrl: 'https://poe.game.qq.com/trade2/',
  price: { currency, label: currency, amount },
});
const preview = (slot = 'Weapon 1'): ItemPreview => ({
  slot,
  item: '武器',
  replaces: '旧武器',
  delta: { CombinedDPS: { from: 100, to: 125 } },
  requirementsShort: [],
  notCounted: [],
});

it('保存同部位的备选，只将选中的候选计入相应币种的预算', () => {
  let list = addShoppingEntry([], trade('a'), preview(), '主技能');
  list = addShoppingEntry(list, trade('b', 'exalted', 120), preview(), '主技能');
  list = addShoppingEntry(list, trade('c', 'divine', 4), preview('Helmet'), '主技能');
  expect(shoppingTotals(list).totals).toEqual([{ label: 'divine', amount: 6 }]);
  list = planShoppingEntry(
    list,
    list.find((row) => row.id === 'b')!,
  );
  expect(shoppingTotals(list).totals).toEqual([
    { label: 'divine', amount: 4 },
    { label: 'exalted', amount: 120 },
  ]);
  list = toggleShoppingPurchase(
    list,
    list.find((row) => row.id === 'a')!,
  );
  expect(shoppingTotals(list).totals).toEqual([{ label: 'divine', amount: 4 }]);
  expect(list.find((row) => row.id === 'a')).toMatchObject({ bought: true, planned: false });
});
it('重新保存更新试算和报价，保留购买状态，赛季互不影响', () => {
  let list = addShoppingEntry([], trade('a'), preview(), '主技能');
  list = toggleShoppingPurchase(list, list[0]);
  list = addShoppingEntry(list, trade('a', 'divine', 4), preview(), '新技能');
  list = addShoppingEntry(
    list,
    { ...trade('a', 'divine', 1, '永久'), price: undefined },
    preview(),
    '主技能',
  );
  expect(list).toHaveLength(2);
  expect(shoppingTotals(list)).toEqual({ totals: [], unpriced: 1 });
  expect(list[1]).toMatchObject({ bought: true, skill: '新技能', price: { amount: 4 } });
});
