import { afterEach, expect, it, vi } from 'vitest';
import { createLatestTask } from './latestTask';

afterEach(() => vi.useRealTimers());

it('coalesces a resize burst into the final size', async () => {
  vi.useFakeTimers();
  const send = vi.fn(async (width: number) => {
    void width;
  });
  const updater = createLatestTask(send);
  for (let width = 800; width <= 1400; width++) updater.schedule(width);
  expect(send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(140);
  expect(send.mock.calls).toEqual([[1400]]);
  await updater.dispose();
});

it('does not build a backlog while the native call is pending', async () => {
  vi.useFakeTimers();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const send = vi.fn(async (width: number) => {
    if (width === 800) await gate;
  });
  const updater = createLatestTask(send);
  updater.schedule(800, true);
  await Promise.resolve();
  updater.schedule(900);
  updater.schedule(1200);
  await vi.advanceTimersByTimeAsync(140);
  expect(send.mock.calls).toEqual([[800]]);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(send.mock.calls).toEqual([[800], [1200]]);
  updater.schedule(1500);
  await updater.dispose();
  await vi.advanceTimersByTimeAsync(500);
  expect(send).toHaveBeenCalledTimes(2);
});
