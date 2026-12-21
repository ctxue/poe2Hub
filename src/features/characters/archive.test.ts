import { expect, it } from 'vitest';
import { expired, makePlan } from './archive';
it('保留手动存档及另一模式的存档，单独轮换模拟历史', () => {
  const s: Parameters<typeof makePlan>[1] = {
    simulation: true,
    pointBudget: [113, 8, 0],
    build: { level: 90, className: 'Ranger', name: '', treeVersion: '' },
    stats: { stats: { Life: 1500 } },
  };
  const p = makePlan('poe2', s, '', true);
  expect([p.questPoints, p.ascendancyPoints]).toEqual([24, 8]);
  const old = Array.from({ length: 5 }, (_, i) => ({ ...p, time: i }));
  expect(
    expired([...old, { ...p, automatic: false, time: 0 }, { ...p, simulation: false, time: 0 }], p),
  ).toEqual([old[0]]);
});
