import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect } from 'vitest';
import { Listing } from './Loot';
import { RuleEditor } from './RuleEditor';
import { FilterActions } from './FilterControls';
import { arrange, newRule, parseSource, standalone } from './filterSource';
import { defaults, type Entry } from './model';

const sample: Entry = {
  en: 'Orb of Annulment',
  cn: '剥离石',
  category: '通货仓库',
  enabled: true,
  price: '0.8d',
  ex: 320,
  reason: '',
  tier: 0,
  hide: false,
};

function render(list: Entry[], filter = false) {
  return renderToStaticMarkup(
    <Listing
      list={list}
      filter={filter}
      s={defaults}
      change={() => {}}
      loading={false}
      applied={filter ? undefined : { [sample.en]: '0.67d' }}
    />,
  );
}

it('价签表区分游戏内价格、本次改价、移除和新增底价', () => {
  const gear = { ...sample, cn: '红玉', en: 'Ruby', category: '装备底子' };
  const html = render([sample, gear]);
  expect(html).toContain('游戏内 0.67d → 本次 0.8d');
  expect(html).toContain('游戏内 无价签 → 本次 0.8d');
  expect(html).toContain('红玉<b>(0.8d)</b>');
  const removed = render([{ ...sample, reason: '报价过期', price: '' }]);
  expect(removed).toContain('游戏内 0.67d → 本次 移除价签');
  expect(removed).toContain('报价过期');
  expect(removed).toContain('disabled');
});
it('过滤表显示按档位绘制的样式，关闭的物品沿用原有底稿', () => {
  const html = render([sample], true);
  expect(html).toContain('320e');
  expect(html).toContain('珍稀');
  expect(html).not.toContain('游戏内');
  expect(render([{ ...sample, enabled: false }], true)).toContain('沿用底稿');
});

it('独立生成与已有文件使用同一套规则标签、预览和编辑控件', () => {
  const raw = newRule('Hide', 'Ruby', 'Normal', '70');
  const initial = standalone('Show # [poe2Hub] Ruby\r\n    BaseType == "Ruby"\r\n');
  const custom = arrange(initial, 'insert', 0, raw).draft;
  const file = parseSource({ name: '刷图.filter', revision: 'v1', text: raw + 'Show\n' });
  for (const draft of [custom, file]) {
    const html = renderToStaticMarkup(
      <RuleEditor
        draft={draft}
        names={new Map([['Ruby', '红玉']])}
        update={() => {}}
        invalid={-1}
        busy={false}
        marketCount={draft === custom ? 1 : 0}
        openMarket={() => {}}
      />,
    );
    expect(html).toContain('新建规则');
    expect(html).toContain('data-kind="Show"');
    expect(html).toContain('data-kind="Hide"');
    expect(html).toContain('红玉');
    expect(html).toContain('隐藏掉落');
    expect(html).toContain('规则原文');
    expect(html.includes('从空白开始')).toBe(draft === custom);
  }
});

it('右上角只对已打开的文件提供原位保存，未修改时禁止覆盖', () => {
  const file = parseSource({ name: 'test.filter', revision: 'v1', text: 'Show\n' });
  function actions(draft: typeof file) {
    return renderToStaticMarkup(
      <FilterActions
        base={draft.source.name}
        folder={{ path: 'filters', bases: ['test.filter'], backups: [] }}
        draft={draft}
        run={() => {}}
        onName={() => {}}
        custom=""
        busy=""
        invalid={-1}
      />,
    );
  }
  const independent = actions(standalone(''));
  expect(independent).toContain('生成新文件');
  expect(independent).not.toContain('保存当前文件');
  const changed = actions(arrange(file, 'insert', 0, newRule('Show', 'Ruby', '', '')).draft);
  expect(changed).toContain('有未保存的修改');
  expect(changed).toContain('保存当前文件');
  expect(changed).toContain('生成新文件');
  expect(actions(file).match(/disabled=""/g)?.length).toBe(
    (changed.match(/disabled=""/g)?.length ?? 0) + 1,
  );
});
