import { afterEach, describe, expect, it, vi } from 'vitest';
import { appendListings, observeTradeEnd, TRADE_COOLDOWN_MS } from './tradePagination';

function watchEnd() {
  vi.useFakeTimers();
  const root = {} as HTMLElement;
  const end = {} as HTMLElement;
  const load = vi.fn();
  let report!: (visible: boolean) => void;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        callback: (entries: IntersectionObserverEntry[]) => void,
        options: IntersectionObserverInit,
      ) {
        expect(options.root).toBe(root);
        report = (visible) => callback([{ isIntersecting: visible } as IntersectionObserverEntry]);
      }
      observe(target: HTMLElement) {
        expect(target).toBe(end);
      }
      disconnect() {}
    },
  );
  const stop = observeTradeEnd(root, end, Date.now() + TRADE_COOLDOWN_MS, load);
  return { report, load, stop };
}

describe('装备市集滚动分页', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('连续触底只请求一次，等待市集冷却结束再加载', () => {
    const { report, load } = watchEnd();
    report(true);
    report(true);
    vi.advanceTimersByTime(TRADE_COOLDOWN_MS - 1);
    expect(load).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    report(true);
    vi.runAllTimers();
    expect(load).toHaveBeenCalledOnce();
  });

  it('往上滚动会取消等待，回到底部后自动恢复', () => {
    const { report, load } = watchEnd();
    report(true);
    report(false);
    vi.advanceTimersByTime(TRADE_COOLDOWN_MS);
    expect(load).not.toHaveBeenCalled();
    report(true);
    vi.advanceTimersByTime(0);
    expect(load).toHaveBeenCalledOnce();
  });

  it('关闭抽屉或切换查询后不再加载旧页', () => {
    const { report, load, stop } = watchEnd();
    report(true);
    stop();
    report(true);
    vi.runAllTimers();
    expect(load).not.toHaveBeenCalled();
  });

  it('保留已有装备顺序并过滤跨页和页内重复项', () => {
    const listing = (id: string) => ({ id, item: {} });
    const first = [listing('a'), listing('b')];
    const next = ['b', 'c', 'c', 'd'].map(listing);
    expect(appendListings(first, next).map((row) => row.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(first).toHaveLength(2);
  });
});
