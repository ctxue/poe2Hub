import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { EquipmentBoard, JewelsBoard, SkillsBoard, orderedEquipment } from './Loadout';
import { itemData } from './model';

describe('角色配装工作区', () => {
  it('市集换装只遮罩等待计算的部位，并区分武器组', () => {
    const render = (pendingSlots: string[]) =>
      renderToStaticMarkup(
        <EquipmentBoard
          items={[itemData({ inventoryId: 'Belt', name: '原腰带' })]}
          weaponSet={2}
          pendingSlots={pendingSlots}
          onInspect={() => {}}
          onDismiss={() => {}}
        />,
      );
    const pending = render(['Belt', 'Weapon2', 'Weapon2']);
    expect(pending.match(/aria-busy="true"/g)).toHaveLength(2);
    expect(pending).toContain('腰带：正在试穿');
    expect(pending).toContain('备用主手：正在试穿');
    expect(pending).toContain('备用副手：未装备');
    const settled = render([]);
    expect(settled).not.toContain('aria-busy="true"');
    expect(settled).toContain('腰带：原腰带');
  });
  it('珠宝横向列表保留查看详情入口与空态', () => {
    const html = renderToStaticMarkup(
      <JewelsBoard
        jewels={[
          {
            slotId: 'PassiveJewel_1',
            slot: '珠宝插槽',
            item: itemData({ name: '测试珠宝' }),
          },
        ]}
        onInspect={() => {}}
      />,
    );
    expect(html).toContain('jewel-loadouts');
    expect(html).toContain('aria-label="珠宝：测试珠宝"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(renderToStaticMarkup(<JewelsBoard jewels={[]} onInspect={() => {}} />)).toContain(
      '该分享未提供珠宝',
    );
  });
  it('紧凑技能栏仍展示等级并保留辅助宝石的可访问点击入口', () => {
    const skill = itemData({
      name: '寒冰弹',
      properties: [{ name: '等级', values: [['19', 0]] }],
      socketedItems: [{ name: '快速施法' }],
    });
    const html = renderToStaticMarkup(<SkillsBoard items={[skill]} compact onInspect={() => {}} />);
    expect(html).toContain('compact-skills');
    expect(html).toContain('等级：19');
    expect(html).toContain('aria-label="查看快速施法"');
    expect(html).toContain('aria-haspopup="dialog"');
  });
  it('装备按部位排序，保留未知部位且不修改原始快照', () => {
    const items = [
      itemData({ inventoryId: 'Flask', x: 2, name: '咒符' }),
      itemData({ inventoryId: 'FutureSlot', name: '未知装备' }),
      itemData({ inventoryId: 'Boots', name: '鞋子' }),
      itemData({ inventoryId: 'Weapon', name: '主手武器' }),
    ];
    expect(orderedEquipment(items).map((item) => item.name)).toEqual([
      '主手武器',
      '鞋子',
      '咒符',
      '未知装备',
    ]);
    expect(items[0].name).toBe('咒符');
  });
  it('缺少部位保持为空，并保留未知装备与可点击镶嵌内容', () => {
    const items = [
      itemData({ inventoryId: 'Helm', name: '头盔', socketedItems: [{ name: '测试符文' }] }),
      itemData({ inventoryId: 'FutureSlot', name: '未知装备' }),
    ];
    const html = renderToStaticMarkup(
      <EquipmentBoard items={items} onInspect={() => {}} onDismiss={() => {}} />,
    );
    expect(html).toContain('主手：未装备');
    expect(html).toContain('查看测试符文');
    expect(html).toContain('未知装备');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('武器组');
  });
});
