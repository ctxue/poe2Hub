import { expect, it } from 'vitest';
import { tipPosition } from './tipPosition';

it('普通点击在鼠标右下方显示', () => {
  expect(tipPosition({ x: 300, y: 200 }, 310, 400, 1480, 940)).toEqual({ left: 312, top: 212 });
});
it('右下角点击向左上避让，不超出窗口', () => {
  expect(tipPosition({ x: 790, y: 610 }, 310, 400, 800, 620)).toEqual({ left: 468, top: 198 });
});
it('很矮的窗口将位置限制在可用区域内', () => {
  expect(tipPosition({ x: 100, y: 120 }, 310, 250, 340, 280)).toEqual({ left: 10, top: 10 });
});
