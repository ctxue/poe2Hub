import { afterEach, expect, it, vi } from 'vitest';
import { command } from '../../lib/desktop';
import { createRates } from './data';
vi.mock('../../lib/desktop', () => ({ command: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
});
it('自定义刷新间隔会重新计时并在本机保留，不接受极短或过长间隔', async () => {
  vi.useFakeTimers();
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k),
    setItem: (k: string, v: string) => map.set(k, v),
  });
  const { store, season, requests } = setup(async () => []);
  expect(store.get().minutes).toBe(30);
  for (const n of [1, 14, 15.5, 241, NaN]) expect(store.setMinutes(n)).toBe(false);
  const off = store.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(5 * 60000);
  expect(store.setMinutes(17)).toBe(true);
  expect(createRates('poe2').get().minutes).toBe(17);
  await vi.advanceTimersByTimeAsync(12 * 60000 - 1);
  expect(season).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(season).toHaveBeenCalledTimes(2);
  expect(requests).toHaveBeenCalledTimes(1);
  off();
});
function setup(history: () => Promise<unknown>) {
  let price = 100;
  const requests = vi.fn(history);
  const season = vi.fn(async () => ({ poe2: ['current'] }));
  vi.mocked(command).mockImplementation(async (_, a) => {
    if (a?.kind === 'seasons') return season();
    if (a?.kind === 'history') return requests();
    return [{ category_label: '通货', items: [{ item_name: '神圣石', latest_buy1: price++ }] }];
  });
  return { store: createRates('poe2'), requests, season };
}
it('慢历史不阻塞报价，重叠刷新共用下载，完成后复用进程内的远程结果', async () => {
  let finish!: (v: unknown[]) => void;
  const { store, requests } = setup(
    () =>
      new Promise((r) => {
        finish = r;
      }),
  );
  await store.refresh(true);
  expect(store.get().loading).toBe(false);
  expect(store.get().syncing).toBe(true);
  expect(store.get().data?.items[0].latest_buy1).toBe(100);
  await store.refresh(true);
  finish([]);
  await vi.waitFor(() => expect(store.get().syncing).toBe(false));
  expect(store.get().data?.items[0].latest_buy1).toBe(101);
  await store.refresh(true);
  expect(requests).toHaveBeenCalledTimes(1);
});
it('历史超时仅重试两次，报价仍可用', async () => {
  vi.useFakeTimers();
  const { store, requests } = setup(async () => {
    throw Error('下载超时');
  });
  await store.refresh(true);
  await vi.advanceTimersByTimeAsync(2000);
  expect(requests).toHaveBeenCalledTimes(3);
  expect(store.get().historyError).toContain('下载超时');
  expect(store.get().quoteError).toBe('');
  expect(store.get().data?.items[0].latest_buy1).toBe(100);
});
it('赛季更换重新拉取历史，限流不重试', async () => {
  const { store, requests, season } = setup(async () => []);
  await store.refresh(true);
  await vi.waitFor(() => expect(store.get().data?.historyUpdated).toBeTruthy());
  season.mockResolvedValue({ poe2: ['new'] });
  requests.mockRejectedValueOnce(Error('429'));
  await store.refresh(true);
  await vi.waitFor(() => expect(store.get().historyError).toContain('429'));
  expect(store.get().data?.season).toBe('new');
  expect(store.get().data?.historyUpdated).toBeUndefined();
  expect(requests).toHaveBeenCalledTimes(2);
});
