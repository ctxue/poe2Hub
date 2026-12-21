import { it, expect } from 'vitest';
import { time, mergeHistory, convert, HOUR } from './data';
it('按北京时间合并报价，保留最近30天，同一时间使用修订值', () => {
  const row = {
    item_name: '神圣石',
    category_label: '通货',
    currency_unit: 'e',
    datetime: '2026-12-17 16:00:00',
    buy1: 300,
    sell1: 280,
  };
  const t = time(row.datetime);
  expect(t).toBe(Date.UTC(2026, 11, 17, 8));
  expect(
    mergeHistory(
      { '通货/神圣石': [[t - 721 * HOUR, 1, 2, false]] },
      [row, { ...row, buy1: 310 }],
      t,
    ),
  ).toEqual({ '通货/神圣石': [[t, 310, 280, false]] });
});
it('神圣石双向换算，缺价时不猜测', () => {
  expect(convert(2, true, false, 300)).toBe(600);
  expect(convert(150, false, true, 300)).toBe(0.5);
  expect(convert(1, false, true)).toBeNull();
  expect(convert(0, true, true)).toBeNull();
});
