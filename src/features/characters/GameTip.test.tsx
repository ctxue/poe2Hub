import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { GameTipFrame } from './GameTip';
import { ItemTipContent, itemTitle, itemTone } from './ItemTipContent';
import { itemData } from './model';

describe('共用暗黑主题 Tip', () => {
  it('装备按品质展示标题、属性、词缀、腐化与背景故事', () => {
    const item = itemData({
      name: '测试药剂',
      baseType: '魔力药剂',
      rarity: 'Unique',
      corrupted: true,
      properties: [{ name: '品质', values: [['+21%', 1]] }],
      explicitMods: ['回复量降低 71%'],
      flavourText: ['第一行故事', '第二行故事'],
      descrText: '右键喝下药剂',
    });
    const html = renderToStaticMarkup(
      <GameTipFrame title={itemTitle(item)} tone={itemTone(item)}>
        <ItemTipContent item={item} />
      </GameTipFrame>,
    );
    expect(html).toContain('popup-type-4');
    for (const text of [
      '测试药剂 魔力药剂',
      '+21%',
      '回复量降低 71%',
      '已腐化',
      '第一行故事',
      '第二行故事',
      '右键喝下药剂',
    ])
      expect(html).toContain(text);
    expect(html).not.toContain('物品等级');
    expect(html).not.toContain('装备词缀');
  });
  it('节点复用标题框并转义远程文字', () => {
    const html = renderToStaticMarkup(
      <GameTipFrame title="群山的精华">
        <div className="normal type-2">{'<script>文本</script>'}</div>
      </GameTipFrame>,
    );
    expect(html).toContain('passive-tree-popbox');
    expect(html).toContain('&lt;script&gt;');
  });
});
