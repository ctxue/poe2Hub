import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const theme = readFileSync(new URL('./theme.css', import.meta.url), 'utf8');
const base = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
const equipment = readFileSync(
  new URL('./features/characters/equipmentPage.css', import.meta.url),
  'utf8',
);

describe('交互状态尺寸稳定', () => {
  it('仅装备和节点 Tip 保留官网装饰贴图', () => {
    const tip = readFileSync(new URL('./features/characters/gameTip.css', import.meta.url), 'utf8');
    for (const css of [base, theme, equipment]) {
      expect(css).not.toMatch(/url\([^)]*(?:\/theme\/|\/tips\/|data:image)/);
    }
    expect(tip).toContain('url(/tips/p-bg-BTr7eRYQ.png)');
    expect(tip).toContain('url(/tips/header1-middle-bg-B1u3RldC.png)');
    expect(tip).toContain('url(/tips/tit-bg-middle4-DoG5Y9nD.png)');
  });
  it('悬停和按下只改变外观，不覆盖控件尺寸及内边距', () => {
    for (const css of [base, theme, equipment]) {
      for (const [, selector, declarations] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/:(hover|active)\b/.test(selector)) continue;
        expect(declarations, selector.trim()).not.toMatch(
          /(?:^|;)\s*(?:(?:min-|max-)?(?:width|height)|padding(?:-[a-z]+)?|margin(?:-[a-z]+)?|border(?:-width)?|font-size|line-height)\s*:/,
        );
      }
    }
  });
});
