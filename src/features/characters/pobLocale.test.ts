import { describe, expect, it } from 'vitest';
import { createTranslator } from './pobLocale';
import { activeTreeNodes } from './pobTreeLayout';
import { localizedTipLines } from './PobTipContent';
describe('中文展示与升华布局', () => {
  it('只翻译展示文字，保留数值、占位顺序与未知原文', () => {
    const t = createTranslator({
      'The Covetous Dark': '贪欲之暗',
      'Adds {0} to {1} Physical Damage': '附加 {0} 到 {1} 点物理伤害',
      '+{0} to maximum Life': '+{0} 最大生命',
    });
    expect(t('^xAF6025The Covetous Dark')).toBe('贪欲之暗');
    expect(t('Adds 37 to 61 Physical Damage')).toBe('附加 37 到 61 点物理伤害');
    expect(t('+50 to maximum Life')).toBe('+50 最大生命');
    expect(t('Quality: +20%')).toBe('品质：+20%');
    expect(t('Unknown modifier')).toBe('Unknown modifier');
    expect(t('You have 4 Weapon set 2 passives available')).toBe('武器组 2 还有 4 点专用天赋可分配');
    expect(t('Requires Level 64, 113 Dex')).toBe('需求：等级 64， 113 敏捷');
    expect(t('^xE05030Are you always on Full Life?')).toBe('角色处于满血状态');
    expect(
      localizedTipLines(
        [
          { text: 'Gain a random Shrine Buff for 15 seconds when you Blind a' },
          { text: 'non-Blinded Rare or Unique Enemy' },
          { text: 'Tip: Press Ctrl+D' },
        ],
        t,
      ),
    ).toHaveLength(1);
  });
  it('自动显示已选升华，并保留 PoE2 升华的原始位置', () => {
    const nodes = [
      { id: 1, x: 100, y: 200, type: 'ClassStart', allocated: true },
      {
        id: 2,
        x: 20000,
        y: 10000,
        groupX: 20000,
        groupY: 10000,
        type: 'AscendClassStart',
        allocated: true,
        ascendancy: 'Elementalist',
      },
      {
        id: 3,
        x: 20100,
        y: 10100,
        groupX: 20000,
        groupY: 10000,
        type: 'Notable',
        allocated: true,
        ascendancy: 'Elementalist',
      },
    ];
    expect(activeTreeNodes(nodes, ['None', null])).toEqual([nodes[0]]);
    expect(activeTreeNodes(nodes, ['Elementalist'])).toEqual(nodes);
    expect(activeTreeNodes(nodes, ['Occultist'])).toEqual([nodes[0]]);
    const centered = activeTreeNodes(nodes, ['Elementalist'], undefined, () => 1, {
      name: 'Elementalist', x: 0, y: 0,
    });
    expect(centered.slice(1).map(({ x, y }) => [x, y])).toEqual([[-50, -50], [50, 50]]);
    expect(centered[2].groupX).toBe(-50);
    const expanded = activeTreeNodes(nodes, ['Elementalist'], 1);
    expect(expanded.map((n) => n.id)).toEqual([1, 2, 3]);
    expect(expanded[2].x - expanded[1].x).toBe(100);
    expect(Math.abs(expanded[1].x - nodes[0].x)).toBe(1800);
    expect(nodes[1].x).toBe(20000);
  });
});
