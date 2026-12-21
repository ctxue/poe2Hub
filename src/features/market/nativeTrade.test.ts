import { describe, expect, it } from 'vitest';
import { buildTradeQuery, type TradeCatalog, type StatGroup } from './nativeTrade';
const catalog = {
  filters: [
    { id: 'status_filters', filters: [{ id: 'status' }] },
    { id: 'type_filters', filters: [{ id: 'category' }, { id: 'ilvl' }] },
    { id: 'trade_filters', filters: [{ id: 'price' }, { id: 'account' }] },
  ],
} as TradeCatalog;
describe('官方市集查询', () => {
  it('状态放在根查询，保留 0 范围、币种和卖家条件', () => {
    const result = buildTradeQuery(catalog, {
      'type_filters.category': { option: 'weapon.bow' },
      'type_filters.ilvl': { min: '0', max: '80' },
      'trade_filters.price': { option: 'divine', max: '5' },
      'trade_filters.account': { input: ' test ' },
    }, [], '', '粗制弓', 'securable', 'asc');
    expect(result.query.status).toEqual({ option: 'securable' });
    expect(result.query.filters).toEqual({
      type_filters: { filters: { category: { option: 'weapon.bow' }, ilvl: { min: 0, max: 80 } } },
      trade_filters: { filters: { price: { option: 'divine', max: 5 }, account: { input: 'test' } } },
    });
    expect(result.query.filters).not.toHaveProperty('status_filters');
  });
  it('保留官网的加权与停用词缀语义，不把空值当作零', () => {
    const groups: StatGroup[] = [{ key:1, type:'weight', min:'10', max:'', rows:[{ key:2,id:'explicit.stat_1',label:'生命',enabled:false,min:'',max:'',weight:'0.5' }] }];
    const result = buildTradeQuery(catalog, {}, groups, '', '', 'any', 'desc');
    expect(result.query.stats).toEqual([{ type:'weight', value:{ min:10 }, filters:[{id:'explicit.stat_1',disabled:true,value:{weight:0.5}}] }]);
  });
  it('拒绝非法和反向数值，不提交含糊筛选', () => {
    expect(() => buildTradeQuery(catalog, {'type_filters.ilvl':{min:'abc'}}, [], '', '', 'any', 'asc')).toThrow('有效数字');
    expect(() => buildTradeQuery(catalog, {'type_filters.ilvl':{min:'80',max:'10'}}, [], '', '', 'any', 'asc')).toThrow('最小值');
  });
});
