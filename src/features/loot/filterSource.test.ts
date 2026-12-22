import { describe, expect, it } from 'vitest';
import {
  arrange,
  compileSource,
  dirty,
  editedDraft,
  fallback,
  invalidBlock,
  nameError,
  newRule,
  nextName,
  replaceMarket,
  standalone,
  outputName,
  parseSource,
  getField,
  recolor,
  setField,
} from './filterSource';

const body = [
  '# 底稿',
  'Import "extra.filter" Optional',
  '',
  'Show # 通货 - 神圣石',
  '    BaseType == "Divine Orb"',
  '    SetTextColor 255 230 122 155 # 原透明度',
  '    SetFontSize 38',
  '    CustomAlertSound "音效\\神圣石.mp3" 300',
  '    Continue',
  '',
  '# Hide # 禁用的规则',
  'Hide # 普通',
  '    Rarity Normal',
  '',
  'Minimal # 低级',
  '    ItemLevel < 10',
].join('\r\n');
const source = { name: '[2] 异界.filter', revision: '1', text: body };

describe('独立生成和通用编辑', () => {
  const quote =
    'Show # [poe2Hub] Divine Orb\r\n    BaseType == "Divine Orb"\r\n    SetFontSize 41\r\n';
  const custom = newRule('Hide', 'Ruby', 'Normal', '75');

  it('空白草稿可以脱离行情新增、编辑和移除自定义规则', () => {
    const initial = standalone('');
    expect(dirty(initial)).toBe(false);
    expect(custom).toBe(
      'Hide\r\n    BaseType == "Ruby"\r\n    Rarity Normal\r\n    ItemLevel >= 75\r\n\r\n',
    );
    const inserted = arrange(initial, 'insert', 0, custom).draft;
    expect(dirty(inserted)).toBe(true);
    expect(compileSource(inserted)).toBe(custom + fallback);
    const edited = editedDraft(inserted, 0, setField(custom, 'PlayAlertSound', '4 150'));
    expect(compileSource(edited)).toContain('PlayAlertSound 4 150');
    expect(compileSource(arrange(edited, 'remove', 0).draft)).toBe(fallback);
    expect(() => arrange(initial, 'remove', 0)).toThrow();
  });

  it('调整顺序和复制不会错配原文、还原项或注释', () => {
    const initial = parseSource(source);
    const raw = initial.blocks[1].raw;
    const edited = editedDraft(initial, 1, setField(raw, 'SetFontSize', '43'));
    const moved = arrange(edited, 'down', 1);
    expect(moved.selected).toBe(2);
    expect(moved.draft.edits.get(2)?.raw).toContain('SetFontSize 43');
    const copied = arrange(moved.draft, 'copy', 2).draft;
    expect(copied.edits.has(2)).toBe(false);
    expect(copied.edits.has(3)).toBe(true);
    const restored = editedDraft(copied, 3, raw);
    const withoutCopy = arrange(restored, 'remove', 2).draft;
    expect(compileSource(arrange(withoutCopy, 'up', 2).draft)).toBe(body);
  });

  it('重新套用行情不会重复插入或盖过先匹配的自定义规则', () => {
    const inserted = arrange(standalone(quote), 'insert', 0, custom).draft;
    const newer = quote.replace('41', '43');
    const updated = replaceMarket(inserted, newer);
    expect(compileSource(updated)).toBe(custom + newer + fallback);
    expect(compileSource(replaceMarket(updated, ''))).toBe(custom + fallback);
    expect(compileSource(replaceMarket(replaceMarket(updated, ''), quote))).toBe(
      custom + quote + fallback,
    );
    const copy = arrange(standalone(quote), 'copy', 0).draft;
    expect(compileSource(replaceMarket(copy, ''))).toBe(quote.replace('[poe2Hub] ', '') + fallback);
  });

  it('给外部文件套用行情再移除，保留手动编辑的条件与音效', () => {
    const d = parseSource(source);
    const edited = editedDraft(d, 1, d.blocks[1].raw.replace('300', '220'));
    const result = replaceMarket(edited, quote);
    expect(result.edits.get(2)?.raw).toContain('220');
    expect(compileSource(replaceMarket(result, ''))).toBe(body.replace('300', '220'));
  });

  it('拒绝空条件、额外指令和非法物品等级', () => {
    expect(() => newRule('Hide', '', '', '')).toThrow();
    expect(() => newRule('Show', 'Orb"\nHide', '', '')).toThrow();
    expect(() => newRule('Show', '', 'Rare\nShow', '')).toThrow();
    expect(() => newRule('Hide', '', '', '100')).toThrow();
  });
  it('生成已有副本时自动编号，避免重复拼接项目名', () => {
    expect(nextName('', ['POE2HUB.filter', 'poe2hub (2).filter'])).toBe('poe2Hub (3).filter');
    const files = ['测试.filter', '测试-poe2Hub.filter', '测试-poe2Hub (2).filter'];
    for (const base of files) expect(nextName(base, files)).toBe('测试-poe2Hub (3).filter');
  });
});

describe('外部底稿与导出', () => {
  it('解析生效的规则，保留注释、音效、引用、原顺序和换行', () => {
    const d = parseSource(source);
    expect(d.blocks.map((i) => i.kind)).toEqual(['Import', 'Show', 'Hide', 'Minimal']);
    expect(compileSource(d)).toBe(body);
    const raw = d.blocks[1].raw;
    const changed = editedDraft(d, 1, setField(raw, 'SetFontSize', '43'));
    expect(compileSource(changed)).toBe(body.replace('Size 38', 'Size 43'));
    expect(changed.edits.size).toBe(1);
    expect(editedDraft(changed, 1, raw).edits.size).toBe(0);
    expect(() => parseSource({ ...source, text: '# Show\r\n' })).toThrow();
  });
  it('调色保留透明度和注释，光柱放在 Continue 之前', () => {
    const raw = parseSource(source).blocks[1].raw;
    const styled = recolor(raw, 'SetTextColor', '#0102ff');
    expect(styled).toContain('SetTextColor 1 2 255 155 # 原透明度');
    expect(getField(styled, 'SetTextColor')).toBe('1 2 255 155');
    const beam = setField(raw, 'PlayEffect', 'Pink');
    expect(beam).toContain('PlayEffect Pink\r\n    Continue');
    expect(setField(beam, 'PlayEffect', '')).toBe(raw);
  });
  it('编辑不改变其他规则，拒绝引号不配对、非法字号与意外多块', () => {
    const d = parseSource(source);
    expect(compileSource(editedDraft(d, 2, 'Show\n    Rarity Rare'))).toContain(
      'Rarity Rare\r\nMinimal',
    );
    for (const text of [
      '',
      'Show\n    BaseType "No end',
      'Show\nHide',
      'Show\n    SetFontSize 99',
    ]) {
      const next = editedDraft(d, 1, text);
      expect(invalidBlock(next)).toBe(1);
      expect(() => compileSource(next)).toThrow();
    }
  });
  it('独立生成和每份底稿分别命名，防止覆盖底稿或越界写入', () => {
    expect(outputName('')).toBe('poe2Hub.filter');
    expect(outputName(source.name)).toBe('[2] 异界-poe2Hub.filter');
    expect(outputName(source.name, ' 自定义 ')).toBe('自定义.filter');
    expect(outputName(source.name, '自定义.filter')).toBe('自定义.filter');
    for (const file of [
      '.filter',
      'a/b.filter',
      'bad\\x.filter',
      'AUX.filter',
      'a:.filter',
      source.name,
    ])
      expect(nameError(file, [source.name])).toBeTruthy();
    expect(nameError('输出副本.filter', [source.name])).toBe('');
  });
});
