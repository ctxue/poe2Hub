import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useRef, useState } from 'react';
import { command, desktop } from '../../lib/desktop';
import { type TradeCatalog } from '../market/nativeTrade';
import { draftFor, parseItem, precision, type Draft } from './equipment';
import {
  fmt,
  identify,
  loadCatalog,
  nextPage,
  quotes,
  safeError,
  search,
  type Capture,
  type CurrencyResult,
  type Hotkeys,
  type PriceResult,
  type Tip,
} from './market';
import { marketTip, sampleDraft } from './marketTip';

const prefsKey = 'poe2hub-price-hotkeys';
const savedKey = 'poe2hub-price-favorites';
const leagueKey = 'poe2hub-price-league';
export type HistoryEntry = { name: string; source: string; at: number; label: string };
const initial: Hotkeys = { enabled: false, key: 8, ocr: false, seconds: 5 };
function readSettings() {
  try {
    const v = JSON.parse(localStorage.getItem(prefsKey) ?? 'null');
    if (
      v &&
      typeof v.enabled === 'boolean' &&
      typeof v.ocr === 'boolean' &&
      Number.isInteger(v.key) &&
      v.key >= 1 &&
      v.key <= 11 &&
      [3, 5, 8, 12].includes(v.seconds)
    )
      return v as Hotkeys;
  } catch {
    /* Recover invalid preferences locally. */
  }
  return initial;
}
export function shortcutsEnabled() {
  return desktop && readSettings().enabled;
}
function favorites(): HistoryEntry[] {
  try {
    const items: HistoryEntry[] = JSON.parse(localStorage.getItem(savedKey) ?? '[]');
    return items
      .filter(
        (x) =>
          typeof x?.name === 'string' &&
          typeof x.source === 'string' &&
          x.source.length <= 32768 &&
          Number.isFinite(x.at),
      )
      .slice(0, 100);
  } catch {
    return [];
  }
}
const tip = (data: Tip, id?: number, seconds?: number) =>
  command('price_tip', { id, seconds, tip: { loading: false, ...data } });
// Apply disable/enable in order, even if the native window is still being created.
let registration: Promise<boolean> = Promise.resolve(false);
function configure(settings: Hotkeys) {
  return (registration = registration
    .catch(() => false)
    .then(() => command<boolean>('price_configure', { settings })));
}
export function usePriceCheck() {
  const [config, setConfig] = useState(readSettings);
  const [status, setStatus] = useState('');
  const [view, setView] = useState('check');
  const [source, setSource] = useState('');
  const [draft, setDraft] = useState<Draft>();
  const [catalog, setCatalog] = useState<TradeCatalog>();
  const [league, setLeague] = useState(() => localStorage.getItem(leagueKey) || '');
  const [result, setResult] = useState<PriceResult>();
  const [currency, setCurrency] = useState<CurrencyResult>();
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [records, setRecords] = useState<HistoryEntry[]>([]);
  const [saved, setSaved] = useState(favorites);
  const [current, setCurrent] = useState<HistoryEntry>();
  const preview = useRef<AbortController | undefined>(undefined);
  const [previewing, setPreviewing] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const key = 'F' + config.key;

  function settings(next: Hotkeys) {
    try {
      localStorage.setItem(prefsKey, JSON.stringify(next));
      setConfig(next);
      setStatus('');
    } catch {
      setStatus('保存快捷键设置失败');
    }
  }

  function remember(name: string, source: string, label: string) {
    const entry = { name, source, at: Date.now(), label };
    setCurrent(entry);
    setRecords((rows) => [entry, ...rows.filter((r) => r.source !== source)].slice(0, 50));
  }
  function toggleFavorite(entry: HistoryEntry) {
    const list = saved.some((e) => e.source === entry.source)
      ? saved.filter((e) => e.source !== entry.source)
      : [entry, ...saved];
    if (list.length > 100) {
      setStatus('最多收藏 100 件物品，请先整理收藏');
      return;
    }
    try {
      localStorage.setItem(savedKey, JSON.stringify(list));
      setSaved(list);
    } catch {
      setStatus('收藏保存失败，请检查本地可用空间');
    }
  }
  function cancel() {
    preview.current?.abort();
    request.current?.abort();
    setLoading('');
  }
  function begin() {
    cancel();
    request.current = new AbortController();
    setError('');
    return request.current.signal;
  }
  function leagueChange(next: string) {
    cancel();
    setLeague(next);
    setError('');
    try {
      localStorage.setItem(leagueKey, next);
    } catch {
      setStatus('赛季仅本次有效');
    }
  }
  async function lookup(capture: Capture, edited?: Draft, refresh = false) {
    const signal = begin();
    const notify = (data: Tip) => {
      if (capture.id != null && !signal.aborted)
        void tip(data, capture.id).catch((e) => setStatus(safeError(e)));
    };
    setView('check');
    setLoading('正在识别物品');
    if (!edited) {
      if (capture.id != null) setSource('');
      setDraft(undefined);
      setCurrency(undefined);
      setResult(undefined);
      setCurrent(undefined);
    }
    try {
      if (capture.error) throw Error(capture.error);
      if (capture.id != null && !capture.text && !capture.lines?.length)
        throw Error('未获取到本次物品，已取消查价');
      const raw = capture.lines
        ? ''
        : (capture.text ?? (await command<string>('price_clipboard'))).trim();
      if (signal.aborted) return;
      if (!edited) setSource(raw);
      let next = edited;
      const parsed = !edited && raw.includes('\n') ? parseItem(raw) : undefined;
      if (!edited && !parsed && !capture.lines && (!raw || raw.length > 100))
        throw Error('请输入通货、底材名称或粘贴完整装备文本');
      notify({
        item: parsed?.name || edited?.item.name || '',
        value: '正在查价',
        detail: parsed && parsed.rarity !== 'currency' ? '正在按装备词缀查询市集' : '正在匹配物品',
        hint: '国服市集',
        note: '',
        loading: true,
      });
      let item = parsed;
      if (!edited && (!parsed || parsed.rarity === 'currency')) {
        const lines = capture.lines ?? [parsed?.name || raw];
        if (!lines.length) throw Error('没有识别到名称，请对准掉落标签');
        setLoading('正在匹配行情');
        const rates = await quotes().catch((e) => {
          if (parsed?.rarity === 'currency') throw e;
          return [];
        });
        if (signal.aborted) return;
        // Multiple nearby labels are ambiguous even when just one is a currency.
        const nearby = capture.lines && capture.lines.length > 1 ? await loadCatalog() : undefined;
        if (signal.aborted) return;
        const candidate = identify(lines, rates, nearby, parsed?.stack);
        if (candidate && 'quote' in candidate) {
          const { quote: q, stack, unit, stale, when } = candidate;
          const source = parsed?.text || (stack > 1 ? stack + '×' : '') + q.item_name;
          setSource(source);
          setCurrency(candidate);
          remember(q.item_name, source, '通货行情');
          const buy = q.latest_buy1 > 0;
          notify({
            item: q.item_name + (stack > 1 ? ' × ' + stack : ''),
            value: fmt((buy ? q.latest_buy1 : q.latest_sell1) * stack) + ' ' + unit,
            detail:
              (buy ? '买一' : '卖一') +
              (stack > 1 ? '总价' : '价') +
              ' · 单件买 ' +
              fmt(q.latest_buy1) +
              ' / 卖 ' +
              fmt(q.latest_sell1) +
              ' ' +
              unit,
            hint: '当前赛季 · poecurrency.top',
            note: (stale ? '报价较旧 · ' : '') + when,
          });
          return;
        }
        if (parsed?.rarity === 'currency') throw Error('当前赛季没有该通货的可核实报价');
      }
      setLoading('正在读取国服市集目录');
      const data = await loadCatalog(refresh);
      if (signal.aborted) return;
      setCatalog(data);
      if (!next) {
        if (!item) {
          const match = identify(capture.lines ?? [raw], [], data);
          if (!match || 'quote' in match)
            throw Error('未找到唯一匹配，请复制完整装备或输入准确的国服名称');
          item = match;
          setSource(item.text);
        }
        next = draftFor(item, data);
        setDraft(next);
        remember(next.item.name, next.item.text, precision(next));
      }
      const selected = league || data.leagues[0].id;
      if (!league) setLeague(selected);
      setLoading('正在查询市集挂价');
      const r = await search(data, next, selected, signal);
      if (signal.aborted) return;
      setResult(r);
      if (capture.id != null) notify(marketTip(r, data));
    } catch (e) {
      if (signal.aborted) return;
      const msg = safeError(e);
      setError(msg);
      notify({
        item: '',
        value: '暂时无法报价',
        detail: msg,
        hint: '国服市集',
        note: '',
      });
    } finally {
      if (!signal.aborted) setLoading('');
    }
  }

  async function more() {
    if (!result || loading) return;
    const signal = begin();
    setLoading('正在加载更多挂单');
    try {
      const page = await nextPage(result, signal);
      if (!signal.aborted) setResult(page);
    } catch (e) {
      if (!signal.aborted) setError(safeError(e));
    } finally {
      if (!signal.aborted) setLoading('');
    }
  }
  const last = useRef({ lookup });
  last.current = { lookup };
  useEffect(
    () => () => {
      request.current?.abort();
      preview.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!desktop || !config.enabled) return;
    let alive = true;
    const fail = (e: unknown) => {
      if (!alive) return;
      settings({ ...config, enabled: false });
      setStatus(safeError(e));
    };
    const off = [
      listen<Capture>('price-capture', (e) => {
        if (alive) void last.current.lookup(e.payload);
      }),
      listen<string>('price-conflict', (e) => fail(e.payload)),
    ];
    void Promise.all(off)
      .then(async () => {
        if (!alive) return;
        const supported = await configure(config);
        if (alive && config.ocr && !supported) {
          settings({ ...config, ocr: false });
          setStatus(
            'Windows 简体中文 OCR 不可用，请安装中文语言包的文字识别功能。仍可使用单键查价。',
          );
        }
      })
      .catch(fail);
    return () => {
      alive = false;
      for (const listener of off) void listener.then((fn) => fn()).catch(() => {});
      void configure(initial).catch(() => {});
    };
  }, [config]);
  const testTip = useCallback(async () => {
    if (preview.current || (request.current && loading)) return;
    const controller = new AbortController();
    preview.current = controller;
    setPreviewing(true);
    setStatus('');
    try {
      const { signal } = controller;
      // Use the same live search as a shortcut. Don't replace the main page's draft or history.
      await tip(
        {
          item: draft?.item.name ?? '示例装备',
          value: '正在查价',
          detail: '正在查询国服市集',
          hint: '',
          note: '',
          loading: true,
        },
        undefined,
        12,
      );
      const data = await loadCatalog();
      signal.throwIfAborted();
      const row = draft ?? sampleDraft(data);
      const actual = await search(data, row, league || data.leagues[0].id, signal);
      signal.throwIfAborted();
      const card = marketTip(actual, data);
      if (!draft) card.note = '示例装备 · 实时挂单';
      await tip(card, undefined, config.seconds);
    } catch (e) {
      if (!controller.signal.aborted) {
        const msg = safeError(e);
        setStatus(msg);
        await tip(
          { item: '', value: '暂时无法报价', detail: msg, hint: '国服市集', note: '' },
          undefined,
          config.seconds,
        ).catch(() => {});
      }
    } finally {
      preview.current = undefined;
      setPreviewing(false);
    }
  }, [config.seconds, draft, league, loading]);
  function editSource(value: string) {
    cancel();
    setError('');
    setResult(undefined);
    setDraft(undefined);
    setCurrent(undefined);
    setCurrency(undefined);
    setSource(value);
  }
  function updateDraft(next: Draft) {
    cancel();
    setError('');
    setDraft(next);
  }
  return {
    view,
    setView,
    config,
    settings,
    status,
    testTip,
    previewing,
    source,
    editSource,
    catalog,
    league,
    leagueChange,
    draft,
    updateDraft,
    currency,
    result,
    loading,
    error,
    lookup,
    more,
    records,
    saved,
    toggleFavorite,
    current,
    clearHistory: () => setRecords([]),
    cancel,
    key,
  };
}
export type PriceModel = ReturnType<typeof usePriceCheck>;
