import { afterEach, expect, it, vi } from 'vitest';
import { createFeedbackDisplay } from './feedbackDisplay';

afterEach(() => vi.useRealTimers());
it('快速跨节点只换文字，离开后延迟隐藏，并保留文字用于淡出', () => {
  vi.useFakeTimers();
  const show = vi.fn();
  const feedback = createFeedbackDisplay(show);
  feedback.update('节点 A');
  feedback.update('');
  vi.advanceTimersByTime(100);
  feedback.update('节点 B');
  vi.advanceTimersByTime(300);
  expect(show.mock.calls).toEqual([
    [{ text: '节点 A', visible: true }],
    [{ text: '节点 B', visible: true }],
  ]);
  feedback.update('');
  vi.advanceTimersByTime(200);
  expect(show).toHaveBeenLastCalledWith({ text: '节点 B', visible: false });
  feedback.update('');
  feedback.dispose();
  vi.advanceTimersByTime(300);
  expect(show).toHaveBeenCalledTimes(3);
});
