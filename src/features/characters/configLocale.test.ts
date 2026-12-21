import { describe, it, expect } from 'vitest';
import { configText } from './configLocale';
import { createTranslator } from './pobLocale';
describe('configuration labels', () => {
  const t = createTranslator({});
  it('localizes current calculation modes and strips color markup', () => {
    expect(configText('^7Ailment calculation mode:', t)).toBe('异常状态计算方式');
    expect(configText('Are you always on Full ^xE05030Life?', t)).toContain('满血');
    expect(configText('Act 4 (-30%)', t)).toBe('第 4 幕（-30%）');
  });
  it('keeps skill names and numeric configuration values intact', () => {
    expect(configText('Frostbolt:', createTranslator({ Frostbolt: '寒冰弹' }))).toBe('寒冰弹：');
    expect(configText('123', t)).toBe('123');
  });
});

