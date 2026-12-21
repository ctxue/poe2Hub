import { describe, expect, it } from 'vitest';
import { equipmentSearchUrl } from './search';

describe('装备市集查询', () => {
  it('暗金查询保留名称、底材和所属区服', () => {
    const url = new URL(
      equipmentSearchUrl({ name: '谜容', baseType: '部族之面', rarity: 'Unique', league: '永久' }),
    );
    expect(decodeURIComponent(url.pathname)).toBe('/trade2/search/poe2/永久');
    expect(JSON.parse(url.searchParams.get('q')!).query).toMatchObject({
      name: '谜容',
      type: '部族之面',
      status: { option: 'any' },
    });
  });
  it('稀有装备不使用随机名称作为搜索条件', () => {
    const url = new URL(
      equipmentSearchUrl({ name: '灵漩 漫步', baseType: '龙皮长靴', rarity: 'Rare' }),
    );
    const query = JSON.parse(url.searchParams.get('q')!).query;
    expect(query.type).toBe('龙皮长靴');
    expect(query).not.toHaveProperty('name');
  });
});
