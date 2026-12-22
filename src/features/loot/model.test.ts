import { describe, expect, it } from 'vitest';
import { time, HOUR, type Product } from '../currency/data';
import {
  buildEntries,
  compareLabels,
  core,
  defaults,
  labelPlan,
  manualPrice,
  rulePlan,
  type Scan,
  validTiers,
} from './model';
import { baseOffers, offerSummary } from './offers';

const timestamp = '2026-12-21 12:00:00';
const now = time(timestamp);
function quote(
  engname: string,
  item_name: string,
  latest_buy1: number,
  currency_unit = 'e',
): Product {
  return {
    engname,
    item_name,
    latest_buy1,
    currency_unit,
    category: core,
    key: engname,
    item_icon: '',
    error: false,
    error_info: '',
    latest_sell1: 0,
    latest_datetime: timestamp,
  };
}
const d = quote('Divine Orb', '神圣石', 400);
const ann = quote('Orb of Annulment', '剥离石', 0.8, 'd');
const chaos = quote('Chaos Orb', '混沌石', 20);
const e = { ...quote('Exalted Orb', '崇高石', 0), latest_datetime: '' };
const scan: Scan = {
  installed: false,
  revision: 'test',
  path: 'test',
  items: [
    { en: ann.engname, cn: ann.item_name, gear: false },
    { en: chaos.engname, cn: chaos.item_name, gear: false },
    { en: 'Ruby', cn: '红玉', gear: true },
  ],
};
describe('国服价签', () => {
  it('安装记录与本次计划按物品名对照，停用、过期和接口漏报均提示移除', () => {
    const applied = { Ruby: '0.8d', [ann.engname]: '0.7d', [chaos.engname]: '25e' };
    const client = { ...scan, installed: true, applied };
    const { quotes, gear } = buildEntries(
      [ann],
      client,
      { ...defaults, gear: { Ruby: '0.8d' } },
      now,
    );
    expect(quotes.find((i) => i.en === chaos.engname)?.reason).toBe('本次无报价');
    const pending = compareLabels(applied, labelPlan([...quotes, ...gear]));
    expect(pending).toMatchObject({ added: 0, changed: 1, removed: 1 });
    expect(pending.names).toEqual(new Set([ann.engname, chaos.engname]));
    const excluded = buildEntries(
      [ann, { ...chaos, error: true }],
      client,
      { ...defaults, excluded: [ann.engname] },
      now,
    );
    expect(compareLabels(applied, labelPlan([...excluded.gear, ...excluded.quotes])).removed).toBe(
      3,
    );
    expect(compareLabels({}, labelPlan([...gear, ...quotes])).added).toBe(2);
    expect(compareLabels({ Ruby: '0.8d' }, labelPlan(gear)).names.size).toBe(0);
  });
  it('使用真实买一汇率，按门槛切换单位，可指定单一单位', () => {
    const items = [d, ann, chaos, e];
    const labels = (unit: 'auto' | 'd' | 'e') =>
      labelPlan(buildEntries(items, undefined, { ...defaults, unit }, now).quotes).map(
        (l) => l.price,
      );
    expect(labels('auto')).toEqual(['1d', '0.8d', '20e', '1e']);
    expect(labels('e')).toEqual(['400e', '320e', '20e', '1e']);
    expect(labels('d')).toEqual(['1d', '0.8d', '0.05d', '0.0025d']);
  });
  it('过期、异常、缺价时不猜汇率，不生成孤立的计价单位', () => {
    const stale = { ...d, latest_datetime: '2026-12-21 05:59:59' };
    const items = [stale, ann, { ...chaos, error: true }];
    expect(labelPlan(buildEntries(items, undefined, defaults, now).quotes)).toEqual([
      { en: ann.engname, cn: ann.item_name, price: '0.8d' },
    ]);
    expect(labelPlan(buildEntries(items, undefined, { ...defaults, min: 1 }, now).quotes)).toEqual(
      [],
    );
    expect(
      labelPlan(buildEntries([...items, e], undefined, defaults, now + 7 * HOUR).quotes),
    ).toEqual([]);
    expect(
      labelPlan(buildEntries([d, d, ann], undefined, { ...defaults, unit: 'e' }, now).quotes),
    ).toEqual([]);
  });
  it('名称不符、重复项与停用项均不能进入补丁', () => {
    const { quotes } = buildEntries(
      [ann, ann, { ...chaos, item_name: '未知' }, d],
      scan,
      defaults,
      now,
    );
    expect(labelPlan(quotes)).toEqual([]);
    expect(
      labelPlan(buildEntries([ann], scan, { ...defaults, excluded: [ann.engname] }, now).quotes),
    ).toEqual([]);
  });
  it('装备同底材确认的底价独立于行情，以干净数字和 d/e 生成', () => {
    expect(manualPrice(' 0.80 D ')).toBe('0.8d');
    expect(manualPrice('25e')).toBe('25e');
    for (const invalid of ['0', '0.00001d', 'NaN', '1d)\nHide', '-2', '1e3', '9999999999'])
      expect(manualPrice(invalid)).toBe('');
    const { gear } = buildEntries(
      [],
      scan,
      { ...defaults, gear: { Ruby: '0.8d', Unknown: '1d' } },
      now,
    );
    expect(labelPlan(gear)).toEqual([{ en: 'Ruby', cn: '红玉', price: '0.8d' }]);
  });
});

describe('掉落过滤', () => {
  it('全部分类默认启用，核对中英文名称且不会隐藏非基础通货', () => {
    const rune = { ...quote('Iron Rune', '铁符文', 0.1), category: '符文' };
    const s = { ...defaults, hide: true };
    const local = {
      ...scan,
      items: [...scan.items, { en: rune.engname, cn: rune.item_name, gear: false }],
    };
    const { quotes } = buildEntries([chaos, rune], local, s, now, true);
    expect(rulePlan(quotes, defaults)).toHaveLength(2);
    expect(rulePlan(quotes, s)).toMatchObject([
      { en: chaos.engname },
      { en: rune.engname, hide: false },
    ]);
    expect(rulePlan(buildEntries([rune], undefined, s, now, true).quotes, s)).toEqual([]);
    expect(rulePlan(buildEntries([rune], scan, s, now, true).quotes, s)).toEqual([]);
  });
  it('按 e 分档，独立设置开关和门槛，异常行情跳过，保护贵重通货', () => {
    const s = {
      ...defaults,
      excluded: [chaos.engname],
      filterExcluded: [ann.engname],
      min: 500,
      hide: true,
      tiers: [100, 50, 30],
    };
    const { quotes } = buildEntries(
      [d, ann, chaos, e, { ...quote('Vaal Orb', '瓦尔宝珠', 2), error: true }],
      undefined,
      s,
      now,
      true,
    );
    const rules = rulePlan(quotes, s);
    expect(rules.map((r) => [r.en, r.size, r.hide])).toEqual([
      ['Divine Orb', 45, false],
      ['Chaos Orb', 29, true],
      ['Exalted Orb', 29, false],
    ]);
    expect(rules[0].color).toEqual([255, 181, 120]);
    expect(validTiers([100, 1, 1])).toBe(false);
    expect(rulePlan(quotes, { ...s, tiers: [2, 5, 0] })).toEqual([]);
  });
  it('无本地目录时仍核验名字。贵重物品缺价时仅保留样式，不填假价格', () => {
    const { quotes } = buildEntries(
      [{ ...d, error: true }, quote('Chaos Orb', '神圣石', 1), quote('Fake Orb', '未知', 0.1)],
      undefined,
      { ...defaults, hide: true },
      now,
      true,
    );
    expect(rulePlan(quotes, defaults)).toMatchObject([{ en: 'Divine Orb', hide: false, size: 45 }]);
    expect(labelPlan(quotes)).toEqual([]);
  });
});
it('底价查价只列同底材未腐化白装，去重并分币种取样', () => {
  function offer(
    id: string,
    amount: number,
    currency = 'divine',
    frameType = 0,
    baseType = '红玉',
    corrupted = false,
  ) {
    return { id, price: { amount, currency }, item: { baseType, frameType, corrupted } };
  }
  expect(
    baseOffers(
      [
        offer('a', 0.8),
        offer('a', 0.8),
        offer('b', 1),
        offer('c', 0.5),
        offer('d', 5, 'exalted'),
        offer('e', 1, 'chaos'),
        offer('f', 80, 'divine', 2),
        offer('g', 2, 'divine', 0, '蓝玉'),
        offer('h', 90, 'divine', 0, '红玉', true),
      ],
      '红玉',
    ),
  ).toEqual([
    { count: 3, low: '0.5d', high: '1d', sample: '0.8d' },
    { count: 1, low: '5e', high: '5e', sample: '5e' },
  ]);
});

it('市集能识别带标记的物品名和官方货币名称，空结果给出具体原因', () => {
  const catalog = {
    leagues: [],
    filters: [],
    items: [],
    stats: [],
    static: [
      {
        entries: [
          { id: 'local-d', text: '神圣石' },
          { id: 'chaos', text: '混沌石' },
        ],
      },
    ],
  };
  const row = {
    id: '1',
    item: { baseType: '[Breach Ring|裂隙戒指]', frameType: 0 },
    price: { currency: 'local-d', amount: 0.8 },
  };
  const show = (rows: (typeof row)[]) => offerSummary(rows, '裂隙戒指', catalog);
  expect(show([row]).grouped[0].sample).toBe('0.8d');
  expect(show([]).message).toContain('挂单已失效');
  expect(show([{ ...row, item: { ...row.item, frameType: 2 } }]).message).toContain('不符合');
  expect(show([{ ...row, price: { currency: 'chaos', amount: 80 } }]).message).toContain('混沌石');
});
