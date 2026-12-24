import { describe, it, expect, vi } from 'vitest';
import {
  adjust,
  parseItem,
  part,
  draftFor,
  precision,
  priceQuery,
  byName,
  previewText,
} from './equipment';
import { identify, groupPrices, search } from './market';
import { marketTip, sampleDraft } from './marketTip';
import { type TradeCatalog, type TradeListing, tradeRequest } from '../market/nativeTrade';
import type { Quote } from '../currency/data';
vi.mock('../market/nativeTrade', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../market/nativeTrade')>()),
  tradeRequest: vi.fn(),
}));

const c: TradeCatalog = {
  leagues: [{ id: '测试' }],
  filters: [
    { id: 'type_filters', filters: [{ id: 'rarity' }, { id: 'ilvl' }] },
    { id: 'equipment_filters', filters: [{ id: 'total_augment_sockets' }] },
    { id: 'misc_filters', filters: [{ id: 'identified' }, { id: 'corrupted' }] },
    { id: 'trade_filters', filters: [{ id: 'collapse' }] },
  ],
  items: [
    {
      id: 'armour',
      label: '护甲',
      entries: [{ type: '鞋履' }, { type: '麻布鞋履' }, { name: '测试传奇', type: '麻布鞋履' }],
    },
  ],
  stats: [
    {
      id: 'explicit',
      label: '词缀',
      entries: [
        { id: 'explicit.stat_3299347043', text: '# 生命上限' },
        { id: 'explicit.stat_3372524247', text: '火焰抗性 #%' },
        { id: 'explicit.stat_2250533757', text: '移动速度提高 #%' },
        { id: 'explicit.stat_1940865751', text: '附加 # - # 物理伤害' },
        { id: 'explicit.test', text: '等级 # 时触发 # 技能' },
      ],
    },
    {
      id: 'implicit',
      label: '基底',
      entries: [{ id: 'implicit.stat_3372524247', text: '火焰抗性 #%' }],
    },
    { id: 'rune', label: '符文', entries: [{ id: 'rune.stat_3372524247', text: '火焰抗性 #%' }] },
  ],
  static: [{ entries: [{ id: 'divine', text: '神圣石' }] }],
};
const raw = [
  '物品类别：鞋子',
  '稀有度：稀有',
  '风暴之履',
  '麻布鞋履',
  '--------',
  '品质: +20%',
  '能量护盾: 30',
  '--------',
  '需求',
  '等级：45',
  '智慧: 60',
  '--------',
  '插槽: S S',
  '--------',
  '物品等级: 79',
  '--------',
  '火焰抗性 +8% (implicit)',
  '--------',
  '{ 前缀词缀 }',
  '+102(100-120) 生命上限',
  '火焰抗性 +31%',
  '移动速度提高 30%',
  '火焰抗性 +10% (rune)',
  '已腐化',
].join('\r\n');
const quote = {
  item_name: '神圣石',
  engname: 'Divine Orb',
  currency_unit: 'e',
  latest_buy1: 100,
  latest_sell1: 110,
  latest_datetime: '2026-01-02 12:00:00',
} as Quote;
const query = (draft: ReturnType<typeof draftFor>) => priceQuery(c, draft).query;
describe('国服物品文本和市集条件', () => {
  it('区分词缀来源，忽略需求和词缀等级，默认精确上下限', () => {
    const d = draftFor(parseItem(raw), c);
    expect(d.unmatched).toEqual([]);
    expect(precision(d)).toBe('精准匹配');
    expect(d.parts.map((p) => [p.kind, p.min, p.max])).toEqual([
      ['implicit', '8', '8'],
      ['explicit', '102', '102'],
      ['explicit', '31', '31'],
      ['explicit', '30', '30'],
      ['rune', '10', '10'],
    ]);
    const q = query(d);
    expect(q).toMatchObject({
      type: '麻布鞋履',
      status: { option: 'securable' },
      filters: {
        type_filters: { filters: { rarity: { option: 'rare' } } },
        misc_filters: { filters: { corrupted: { option: 'true' } } },
        equipment_filters: { filters: { total_augment_sockets: { min: 2 } } },
        trade_filters: { filters: { collapse: { option: 'true' } } },
      },
    });
    expect(q).not.toHaveProperty('name');
    expect(JSON.stringify(q)).not.toContain('风暴之履');
    expect(q.stats[0].filters[1].value).toEqual({ min: 102, max: 102 });
  });
  it('只放宽启用的词缀，用户可以逐项取消、修改区间和还原', () => {
    const d = draftFor(parseItem(raw), c);
    d.parts[0].enabled = false;
    const a = adjust(d, 10);
    expect(a.parts[0].min).toBe('8');
    expect(query(a).stats[0].filters).toHaveLength(4);
    expect(query(a).stats[0].filters[0].value).toEqual({ min: 91.8 });
    expect(precision(a)).toBe('相似装备');
    a.parts[2].min = '25';
    a.parts[2].max = '24';
    expect(() => query(a)).toThrow('最小值');
    a.parts[2].max = '30';
    expect(query(a).stats[0].filters[1].value).toEqual({ min: 25, max: 30 });
    expect(query(draftFor(a.item, c)).stats[0].filters).toHaveLength(5);
  });
  it('保留负值，区间用均值，无法映射的行明确列出', () => {
    const d = draftFor(
      parseItem(
        raw.replace('+31%', '-31%') + '\n附加 10 - 30 物理伤害\n等级 3 时触发 7 技能\n未知词条 5',
      ),
      c,
    );
    expect(d.parts[2].min).toBe('-31');
    expect(d.parts.at(-1)?.max).toBe('20');
    expect(d.unmatched).toEqual(['等级 3 时触发 7 技能', '未知词条 5']);
    expect(precision(d)).toBe('部分匹配');
  });
  it('清理名称价签和词缀范围，试穿始终用原始值', () => {
    const d = adjust(draftFor(parseItem(raw.replace('麻布鞋履', '麻布鞋履(0.8d)')), c), 10);
    const text = previewText(d.item);
    expect(text).toContain('+102 生命上限');
    expect(text).not.toMatch(/0\.8d|前缀词缀|100-120|91\.8/);
    expect(query(d).type).toBe('麻布鞋履');
  });
  it('传奇保留名称，未鉴定只按底材搜索，魔法取最长底材', () => {
    const d = draftFor(
      parseItem(raw.replace('稀有度：稀有', '稀有度：传奇').replace('风暴之履', '测试传奇')),
      c,
    );
    expect(query(d).name).toBe('测试传奇');
    const un = draftFor(parseItem(d.item.text + '\n未鉴定'), c);
    expect(query(un).name).toBeUndefined();
    expect(query(un).stats[0].filters).toHaveLength(0);
    expect(precision(un)).toContain('未鉴定');
    expect(
      query(draftFor(parseItem('稀有度: 魔法\n迅捷的麻布鞋履\n--------\n物品等级: 66'), c)).type,
    ).toBe('麻布鞋履');
  });
  it('排除非法文本、无效数值、重复物品和未知底材', () => {
    expect(() => parseItem('其他剪贴板内容')).toThrow();
    expect(() => parseItem(raw + '\n' + raw)).toThrow();
    expect(() => draftFor(parseItem(raw.replace('麻布鞋履', '匿名物品')), c)).toThrow('底材');
    const d = draftFor(parseItem(raw), c);
    expect(() => query({ ...d, sockets: '-1' })).toThrow();
    d.parts[0].min = '..';
    expect(() => query(d)).toThrow('有效数字');
    expect(() =>
      query({
        ...d,
        parts: [part({ id: 'option', text: '选项', option: { options: [] } }, 'explicit', 0)],
      }),
    ).toThrow('选项');
  });
});
describe('地面识别、报价和防止旧查询覆盖', () => {
  it('浮窗按本次搜索显示首批挂单，保留词缀和查询地址，不发送装备图标', () => {
    const draft = draftFor(parseItem(raw), c);
    const result = {
      draft,
      league: '测试',
      id: 'test',
      count: 12,
      total: 12,
      at: 0,
      offset: 12,
      url: 'https://poe.game.qq.com/trade2/search/poe2/测试/test',
      listings: Array.from({ length: 12 }, (_, i) => ({
        id: String(i),
        price: { amount: i + 1, currency: 'divine' },
        item: {
          name: '手套' + i,
          icon: 'https://poecdn.game.qq.com/i.png',
          explicitMods: ['+45 生命上限'],
        },
      })),
    };
    const tip = marketTip(result, c);
    expect(tip.value).toBe('5.5 神圣石');
    expect(tip.market?.url).toBe(result.url);
    expect(tip.market?.draft).toEqual(draft);
    expect(tip.market?.listings).toHaveLength(10);
    expect(tip.market?.listings[0].item.icon).toBeUndefined();
    expect(tip.market?.listings[0].item.mods[0].lines).toEqual(['+45 生命上限']);
    const empty = marketTip({ ...result, listings: [] }, c);
    expect(empty.market?.draft.parts).toHaveLength(draft.parts.length);
    expect(empty.market?.listings).toHaveLength(0);
    expect(empty.note).not.toContain('示例');
    const sample = sampleDraft(c);
    expect(sample.parts.length).toBeGreaterThan(0);
    expect(sample.parts.every((p) => !p.min && !p.max)).toBe(true);
  });
  it('只接受可确认的名称，不将屏幕原文用于过滤器', () => {
    expect(byName('麻 布 鞋 履', c)?.text).toBe('麻布鞋履');
    expect(query(draftFor(byName('麻布鞋履', c)!, c)).filters).toMatchObject({
      type_filters: { filters: { rarity: { option: 'normal' } } },
      misc_filters: { filters: { corrupted: { option: 'false' } } },
    });
    expect(identify(['随机字样'], [quote], c)).toBeUndefined();
    expect(identify(['3 × 神 圣 石 (0.8d)'], [quote])).toMatchObject({
      stack: 3,
      unit: '崇高石',
      stale: true,
    });
    expect(identify(['神圣石×4'], [quote])).toMatchObject({ stack: 4 });
    expect(() => identify(['神圣石', '麻布鞋履'], [quote], c)).toThrow('多个');
    expect(() => identify(['神圣石'], [{ ...quote, error: true }])).toThrow('待核实');
    expect(parseItem('稀有度: 通货\n神圣石\n--------\n堆叠数量: 8/10').stack).toBe(8);
  });
  it('按币种单独统计，去重并排除失效报价', () => {
    const listings: TradeListing[] = [1, 4, 9, 80, 5, 0, NaN].map((amount, i) => ({
      id: String(i),
      item: {},
      price: { amount, currency: i === 4 ? 'exalted' : 'divine' },
    }));
    expect(groupPrices([...listings, listings[0], { id: 'x', item: {} }], c)).toEqual([
      { id: 'divine', unit: '神圣石', count: 4, low: 1, median: 6.5, high: 80 },
      { id: 'exalted', unit: 'exalted', count: 1, low: 5, median: 5, high: 5 },
    ]);
  });
  it('取消后不下载过期挂单，不跨赛季查询', async () => {
    const abort = new AbortController();
    vi.mocked(tradeRequest).mockImplementationOnce(async () => {
      abort.abort();
      return { id: 'test', total: 100, count: 100 };
    });
    const d = draftFor(parseItem(raw), c);
    await expect(search(c, d, '测试', abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(search(c, d, '过期', new AbortController().signal)).rejects.toThrow('赛季');
    expect(tradeRequest).toHaveBeenCalledTimes(1);
  });
});
