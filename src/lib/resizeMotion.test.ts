import { afterEach, expect, it, vi } from 'vitest';
import { observeResizeMotion, resizeScale } from './resizeMotion';

afterEach(() => vi.unstubAllGlobals());

it('尺寸过渡忽略初次显示、隐藏与亚像素变化', () => {
  expect(resizeScale(200, 250)).toBe(0.8);
  expect(resizeScale(250, 200)).toBe(1.25);
  expect(resizeScale(0, 200)).toBeNull();
  expect(resizeScale(200, 0)).toBeNull();
  expect(resizeScale(200, 200.4)).toBeNull();
});

it('共享观察器接入动态控件、尊重减少动画设置并清理移除的控件', () => {
  let resize: (entries: unknown[]) => void = () => {};
  let mutate: (records: unknown[]) => void = () => {};
  const cancel = vi.fn();
  class Surface {
    attached = true;
    matches = () => true;
    querySelectorAll = () => [];
    animate = vi.fn(() => ({ cancel }));
  }
  const card = new Surface();
  const root = {
    matches: () => false,
    querySelectorAll: () => [card],
    contains: (element: Surface) => element.attached,
  };
  const observe = vi.fn();
  const unobserve = vi.fn();
  const disconnect = vi.fn();
  const reduced = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('Element', Surface);
  vi.stubGlobal('window', { matchMedia: () => reduced });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: typeof resize) {
        resize = callback;
      }
      observe = observe;
      unobserve = unobserve;
      disconnect = disconnect;
    },
  );
  vi.stubGlobal(
    'MutationObserver',
    class {
      constructor(callback: typeof mutate) {
        mutate = callback;
      }
      observe = vi.fn();
      disconnect = disconnect;
    },
  );
  const cleanup = observeResizeMotion(root as unknown as HTMLElement);
  const tick = (target: Surface, width: number) =>
    resize([{ target, borderBoxSize: [{ inlineSize: width }] }]);
  tick(card, 200);
  expect(card.animate).not.toHaveBeenCalled();
  tick(card, 250);
  expect(card.animate).toHaveBeenCalledWith(
    [{ transform: 'scaleX(0.8)' }, { transform: 'scaleX(1)' }],
    expect.objectContaining({ duration: 300 }),
  );
  const popup = new Surface();
  mutate([{ addedNodes: [popup] }]);
  expect(observe).toHaveBeenCalledWith(popup);
  reduced.matches = true;
  tick(card, 300);
  expect(card.animate).toHaveBeenCalledTimes(1);
  card.attached = false;
  mutate([{ addedNodes: [] }]);
  expect(unobserve).toHaveBeenCalledWith(card);
  expect(cancel).toHaveBeenCalled();
  cleanup();
  expect(disconnect).toHaveBeenCalledTimes(2);
  expect(reduced.removeEventListener).toHaveBeenCalled();
});
