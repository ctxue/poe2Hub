import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SkillsPanel } from './SkillsPanel';
import type { EngineGroup, EngineSnapshot } from './pobEngine';
import type { PobBuild } from './pob';

const act = async () => {};
const build = {
  xml: '',
  root: { tag: 'PathOfBuilding2', attributes: {}, text: '', children: [] },
  game: 'poe2',
  counts: {},
} as PobBuild;
const gem = (
  index: number,
  name: string,
  support: boolean,
): EngineGroup['gems'][number] => ({
  index,
  name,
  level: 20,
  quality: 0,
  enabled: true,
  support,
});
const group = (overrides: Partial<EngineGroup> = {}): EngineGroup => ({
  index: 1,
  isMainSkill: true,
  mainActiveSkill: 1,
  gems: [gem(1, 'Fireball', false), gem(2, 'Controlled Destruction', true)],
  ...overrides,
});
function snapshot(groups: EngineGroup[]): EngineSnapshot {
  return {
    revision: 1,
    pointBudget: [0, 0, 0],
    build: { name: '测试', level: 90, className: 'Witch', treeVersion: '1_0' },
    stats: { stats: {} },
    sidebar: { warnings: [], rows: [], notCounted: { count: 0, items: [], nodes: [] } },
    items: { items: [] },
    slots: { slots: [], useSecondWeaponSet: false },
    skills: { socketGroups: groups, mainSocketGroup: 1 },
    tree: {},
    config: { config: {} },
  };
}
function render(groups: EngineGroup[]) {
  return renderToStaticMarkup(
    <SkillsPanel
      game="poe2"
      state={snapshot(groups)}
      build={build}
      art={{}}
      busy={false}
      act={act}
      active={false}
      onInspect={() => {}}
      dismissToken={0}
    />,
  );
}

describe('技能组合面板', () => {
  it('保留每个组合的 DPS 列，并提示可展开齿轮替换或移除宝石', () => {
    const html = render([group()]);
    expect(html).toContain('class="skill-dps"');
    expect(html).toContain('<small>DPS</small>');
    expect(html).toContain('替换或移除宝石');
    expect(html).toContain('aria-label="编辑 Fireball的等级、替换或移除宝石"');
    expect(html).toContain('aria-label="查看 Controlled Destruction"');
  });

  it('装备或天赋授予的技能组标明来源，避免误当作可移除的宝石组合', () => {
    const html = render([
      group({
        index: 2,
        source: 'Item:1:Staff',
        gems: [gem(1, 'Fireball', false)],
      }),
    ]);
    expect(html).toContain('装备/天赋提供');
  });

  it('普通组合不显示来源标记', () => {
    expect(render([group()])).not.toContain('装备/天赋提供');
  });
});