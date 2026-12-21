import { describe, expect, it } from 'vitest';
import { formatStat, engineItem, groupSkillName } from './pobEngine';
import { artKey, nodeArtKeys } from './pobTreeArt';
describe('PoB 页面数值与部位', () => {
  it('技能组标题采用主动技能，不把第一个辅助宝石当作技能名', () => {
    expect(
      groupSkillName({
        index: 1,
        isMainSkill: true,
        gems: [
          { index: 1, name: 'Enlighten', level: 4, quality: 0, enabled: true, support: true },
          { index: 2, name: 'Raise Spectre', level: 20, quality: 0, enabled: true, support: false },
        ],
      }),
    ).toBe('Raise Spectre');
  });
  it('区分专精和普通节点的激活图集，同时兼容二代图集', () => {
    expect(nodeArtKeys('Mastery', true, 'Art/Mastery.png')).toEqual([
      'masteryactiveselected:art/mastery.png',
      'art/mastery.png',
    ]);
    expect(nodeArtKeys('Mastery', false, 'Art/Mastery.png')[0]).toBe(
      'masteryinactive:art/mastery.png',
    );
    expect(nodeArtKeys('Notable', false, 'Art/Node.dds')[0]).toBe('notableinactive:art/node.png');
    expect(nodeArtKeys('Mastery', false, 'Art/Mastery.png', true)[0]).toBe(
      'masteryconnected:art/mastery.png',
    );
  });
  it('区分缺失值、零值、抗性和移动倍率', () => {
    expect(formatStat(null)).toBe('—');
    expect(formatStat(0)).toBe('0');
    expect(formatStat(75, 'FireResist')).toBe('75%');
    expect(formatStat(1.83, 'EffectiveMovementSpeedMod')).toBe('183%');
    expect(formatStat(-0.1, 'EffectiveMovementSpeedMod')).toBe('-10%');
  });
  it('正确区分二代咒符和两代物品图标键', () => {
    const item = engineItem(
      {
        id: 4,
        name: 'A Charm',
        baseName: 'Silver Charm',
        rarity: 'UNIQUE',
        raw: 'Rarity: Unique',
        corrupted: false,
      },
      { slot: 'Charm 2', itemId: 4, shown: true, inactive: false },
      { 'A Charm': 'https://web.poecdn.com/image/Art/a.png' },
    );
    expect(item.slot).toBe('Flask3');
    expect(item.icon).toContain('web.poecdn.com');
    expect(artKey('normalActive:Art/Skill.dds')).toBe('art/skill.png');
    expect(artKey('classWitch:Class2')).not.toBe(artKey('classMonk:Class2'));
  });
});
