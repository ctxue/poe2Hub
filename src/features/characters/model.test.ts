import { describe, expect, it } from 'vitest';
import { itemData, parseCharacter, plainText, propertyText } from './model';

const snapshot = () => ({
  role: { role_id: '123', name: '测试角色', level: 98, class_name: 'Blood Mage' },
  equipments: {
    equipments: [
      {
        id: 'boots',
        baseType: '长靴',
        explicitMods: [{ description: '+100 生命上限' }],
        runeMods: ['移动速度提高 5%'],
      },
    ],
  },
  skills: {
    skills: [
      {
        baseType: '寒冰弹',
        gemTabs: [{ pages: [{ skillName: '投射物', stats: ['造成 127 - 190 [Cold|冰霜]伤害'] }] }],
        socketedItems: [{ baseType: '辅助宝石' }],
      },
    ],
  },
  talentTree: {
    talent_tree: {
      hashes: [1, 2],
      skill_overrides: { '1': { name: '智慧', stats: ['+5 [Intelligence|智慧]'] } },
      quest_stats: ['+20 生命上限'],
    },
  },
  jewels: {
    jewel_data: JSON.stringify([
      {
        socket_name: '珠宝插槽4',
        jewel: {
          display_name: '嵌合赠礼',
          name: '蓝玉',
          mod_descriptions: [{ values: ['[Spell|法术]伤害提高 15%'] }],
        },
      },
    ]),
  },
  panelAttr: { life: '2878', mana: '3960', energy_shield: '0', lightning_resistance: '61' },
});
describe('WeGame 分享数据', () => {
  it('读取面板、对象词缀、技能伤害说明、镶嵌、天赋和 JSON 字符串珠宝', () => {
    const role = parseCharacter(snapshot());
    expect(role.stats).toContainEqual({ label: '生命', value: '2878' });
    expect(role.stats).toContainEqual({ label: '能量护盾', value: '0' });
    expect(role.stats).toContainEqual({ label: '闪电抗性', value: '61%' });
    expect(role.equipment[0].mods[0].lines).toEqual(['+100 生命上限']);
    expect(role.skills[0].pages[0].lines).toEqual(['造成 127 - 190 冰霜伤害']);
    expect(role.skills[0].socketed[0].name).toBe('辅助宝石');
    expect(role.talents[1].name).toBe('节点 #2');
    expect(role.jewels[0].item.mods[0].lines).toEqual(['法术伤害提高 15%']);
  });
  it('面板缺失不伪造零值，珠宝损坏不阻断其他数据', () => {
    const value = snapshot();
    const role = parseCharacter({ ...value, panelAttr: null, jewels: { jewel_data: '{broken' } });
    expect(role.stats[0].value).toBe('—');
    expect(role.jewels).toEqual([]);
    expect(role.warnings).toContain('珠宝数据暂时无法解析');
    expect(role.equipment).toHaveLength(1);
  });
  it('拒绝缺失角色或变化的核心数据结构', () => {
    expect(() => parseCharacter(null)).toThrow('角色数据不完整');
    expect(() => parseCharacter({ ...snapshot(), skills: {} })).toThrow('格式发生变化');
  });
  it('按占位符顺序展示药剂属性并移除游戏标记', () => {
    expect(
      propertyText({
        name: '{1} 秒内回复 {0} 生命',
        displayMode: 3,
        values: [
          ['1076', 1],
          ['3', 0],
        ],
      }),
    ).toBe('3 秒内回复 1076 生命');
    expect(plainText('[Spell|法术]伤害')).toBe('法术伤害');
  });
  it('只允许官方 CDN 图片，并保留远程文字作为纯文本', () => {
    expect(itemData({ icon: 'https://evil.example/image.png' }).icon).toBeUndefined();
    expect(itemData({ icon: 'https://poecdn.game.qq.com/item.png' }).icon).toBeDefined();
    expect(itemData({ name: '<script>alert(1)</script>' }).name).toBe('<script>alert(1)</script>');
  });
});
