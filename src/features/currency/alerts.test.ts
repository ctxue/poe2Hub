import { expect, it } from 'vitest';
import { evaluate, type Rule } from './alerts';
import { divine, HOUR, type Snapshot } from './data';
const now = Date.now();
const key = '通货/' + divine;
const rule: Rule = {
  id: 'a',
  name: divine,
  key,
  season: 's',
  unit: '崇高石',
  target: 120,
  hit: false,
  kind: 'above',
};
const settings = { rules: [rule], log: [] };
function snapshot(price: number): Snapshot {
  return {
    updated: now,
    season: 's',
    items: [
      {
        key,
        item_name: divine,
        category: '通货',
        currency_unit: 'e',
        latest_datetime: new Date(now + 8 * HOUR).toISOString().slice(0, 19),
        latest_buy1: price,
        latest_sell1: price,
        item_icon: '',
        engname: '',
        error: false,
        error_info: '',
      },
    ],
    history: {
      [key]: [
        [now - HOUR, 100, 100, false],
        [now, price, price, false],
      ],
    },
  };
}
it('同一区间只提醒一次，价格回落后重新触发', () => {
  const first = evaluate(settings, snapshot(120), 'poe2', now);
  expect(first.logs).toHaveLength(1);
  expect(evaluate(first.next, snapshot(121), 'poe2', now).logs).toHaveLength(0);
  const reset = evaluate(first.next, snapshot(119), 'poe2', now);
  expect(evaluate(reset.next, snapshot(121), 'poe2', now).next.log).toHaveLength(2);
});
it('跳过过时、待核实或跨赛季报价', () => {
  const s = snapshot(130);
  expect(evaluate(settings, s, 'poe2', now + 7 * HOUR).logs).toHaveLength(0);
  expect(evaluate(settings, { ...s, season: 'other' }, 'poe2', now).logs).toHaveLength(0);
  s.items[0].error = true;
  expect(evaluate(settings, s, 'poe2', now).logs).toHaveLength(0);
});
it('按报价显示精度处理涨跌阈值', () => {
  expect(
    evaluate(
      { rules: [{ ...rule, kind: 'rise', target: 20 }], log: [] },
      snapshot(120),
      'poe2',
      now,
    ).logs,
  ).toHaveLength(1);
  expect(
    evaluate({ rules: [{ ...rule, kind: 'fall', target: 20 }], log: [] }, snapshot(80), 'poe2', now)
      .logs,
  ).toHaveLength(1);
});
