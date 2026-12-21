import { useEffect, useRef, useState, type RefObject } from 'react';
import { ArrowUpRight, Loader2, Pin } from 'lucide-react';
import { command, desktop } from '../../lib/desktop';
import { Button, Input } from '../../components/ui';
import { Card, CardContent } from '../../components/ui/card';
import { Popover, PopoverAnchor, PopoverContent } from '../../components/ui/popover';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { Select } from '../../components/ui/select';
import { Sheet } from '../../components/ui/sheet';
import { marketRequest, baseName, type Game, type MarketOptions, type Row } from './data';

type RecordRow = Record<string, unknown>;
type ItemPage = { items?: RecordRow[]; total_pages?: number; hot_tags?: RecordRow[] | null };
const prices = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 });
const text = (value: unknown) => typeof value === 'string' ? value : '';
const nameOf = (item: RecordRow) => text(item.item_name || item.name);
const show = (value: unknown, suffix = '') =>
  typeof value === 'number' && Number.isFinite(value) ? prices.format(value) + suffix : '—';
const currency = (game: Game, unit: unknown) => unit === 'd' ? '神圣石'
  : unit === 'c' ? '混沌石' : unit === 'e' ? '崇高石' : baseName(game);

export function MarketAuthorization({ game, open, token, close, save }: {
  game: Game; open: boolean; token?: string; close: () => void; save: (value?: string) => void;
}) {
  const [value, setValue] = useState('');
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState('');
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  return <Sheet open={open} onOpenChange={(open) => {
    if (open) return;
    request.current++;
    setChecking(false);
    setValue('');
    setStatus('');
    close();
  }} title="行情 API 授权">
    <form className="market-data-sheet" onSubmit={async (event) => {
      event.preventDefault();
      const next = value.trim();
      if (!next || checking) return;
      const id = ++request.current;
      setChecking(true);
      setStatus('');
      try {
        const result = await marketRequest<{ valid: boolean; expires_at?: string; message?: string }>(game, 'token', { token: next });
        if (request.current !== id) return;
        setStatus(result.valid ? `已启用异常校验${result.expires_at ? ' · 到期 ' + result.expires_at : ''}` : result.message || 'API Token 无效');
        if (result.valid) { save(next); setValue(''); }
      } catch (error) {
        if (request.current === id) setStatus(String(error));
      } finally {
        if (request.current === id) setChecking(false);
      }
    }}>
      <div className="alert-sheet-guide">
        <p>基础行情可直接使用。行情平台的付费 API Token 可解锁超过 24 小时的历史走势和异常校验报价。</p>
        <Button asChild variant="link" size="sm" className="market-token-link">
          <a href="https://poecurrency.top/donate.html" target="_blank" rel="noreferrer" onClick={(event) => {
            if (!desktop) return;
            event.preventDefault();
            void command('open_destination', { target: 'poecurrency-token' }).catch((error) => setStatus(String(error)));
          }}>前往行情平台获取 API Token <ArrowUpRight aria-hidden="true" /></a>
        </Button>
      </div>
      <label className="market-token-field">
        API Token
        <Input type="password" value={value} onChange={(event) => setValue(event.target.value)} maxLength={512}
          aria-label="行情 API Token" placeholder="粘贴行情平台发放的 Token" autoComplete="off" />
        <small className="market-data-muted">Token 仅在本次运行期间使用。</small>
      </label>
      <div className="market-data-pager">
        <Button type="submit" disabled={!value.trim() || checking}>{checking ? '验证中…' : '验证并启用'}</Button>
        {token && <Button type="button" variant="outline" disabled={checking} onClick={() => { save(); setStatus('已移除授权'); }}>移除授权</Button>}
      </div>
      {status && <p role="status">{status}</p>}
    </form>
  </Sheet>;
}

function Waiting({ children }: { children: string }) {
  return <p className="market-data-status" role="status"><Loader2 size={14} className="motion-safe:animate-spin" />{children}</p>;
}

function QuoteSummary({ row, game }: { row: Row; game: Game }) {
  const stats = [
    ['最新买一', row.latest_buy1], ['最新卖一', row.latest_sell1],
    ['今日买一均价', row.buy_avg], ['今日卖均价', row.sell_avg],
    ['昨日买一均价', row.buy_avg_yesterday], ['昨日卖均价', row.sell_avg_yesterday],
    ['今日买涨跌', row.buy_avg_ratio, '%'], ['今日卖涨跌', row.sell_avg_ratio, '%'],
    ['近 12 小时买均价', row.buy_avg_12h], ['近 12 小时卖均价', row.sell_avg_12h],
    ['近 24 小时买均价', row.buy_avg_24h], ['近 24 小时卖均价', row.sell_avg_24h],
    ['上一笔买一', row.prev_buy1], ['异常点数量', row.anomaly_count],
  ] as const;
  return <>
    <p className="market-data-muted">{row.category} · {row.engname} · 原始计价 {currency(game, row.currency_unit)}</p>
    <dl className="market-data-metrics">
      {stats.slice(0, 8).concat(stats.slice(8).filter((entry) => entry[1] != null)).map(([label, value, suffix]) =>
        <div key={label}><dt>{label}</dt><dd>{show(value, suffix)}</dd></div>
      )}
    </dl>
    {!!row.prev_buy1_datetime && <p className="market-data-muted">上一笔买一 · {row.prev_buy1_datetime}</p>}
    {row.error && <p className="market-data-muted">{row.error_info || '报价待核实'}</p>}
  </>;
}

function Depth({ row, game, limit = 5 }: { row: RecordRow; game: Game; limit?: number }) {
  return <div className="market-depth table-overflow">
    <p>盘口 · {text(row.datetime || row.latest_datetime)} · {currency(game, row.currency_unit)}</p>
    <table>
      <thead><tr><th>档位</th><th>买价</th><th>买量</th><th>卖价</th><th>卖量</th></tr></thead>
      <tbody>{Array.from({ length: limit }, (_, i) => i + 1).map((level) => (
        <tr key={level}><td>{level}</td>{['buy', 'sell'].flatMap((side) => (
          ['', '_vol'].map((part) => {
            const key = side + level + part;
            const value = row[key] ?? row['latest_' + key];
            return <td key={key}>{!part && value === 0 ? '—' : show(value)}</td>;
          })
        ))}</tr>
      ))}</tbody>
    </table>
  </div>;
}

export function QuoteHover({ row, cursor, pinned, game, options, revision, picked, full }: {
  row?: Row;
  cursor: RefObject<{ x: number; y: number }>;
  pinned: boolean;
  game: Game;
  options?: MarketOptions;
  revision?: number;
  picked: boolean;
  full: boolean;
}) {
  const cache = useRef(new Map<string, Promise<RecordRow>>());
  const virtualAnchor = useRef({ getBoundingClientRect: () => new DOMRect(cursor.current.x, cursor.current.y, 1, 1) });
  const [result, setResult] = useState<{ key: string; depth?: RecordRow; error?: boolean }>();
  const key = JSON.stringify([options?.season, Boolean(options?.token), revision, row?.key]);
  useEffect(() => {
    if (!row) return;
    let active = true;
    const timer = setTimeout(() => {
      let request = cache.current.get(key);
      if (!request) {
        if (cache.current.size >= 40) cache.current.clear();
        request = marketRequest<RecordRow>(game, 'latest', { ...options, category: row.category }, row.item_name);
        cache.current.set(key, request);
      }
      void request.then(
        (depth) => { if (active) setResult({ key, depth }); },
        () => {
          cache.current.delete(key);
          if (active) setResult({ key, error: true });
        },
      );
    }, 260);
    return () => { active = false; clearTimeout(timer); };
  }, [game, key, options, row]);
  if (!row) return null;
  const detail = result?.key === key ? result : undefined;
  return <Popover open>
    <PopoverAnchor virtualRef={virtualAnchor} />
    <PopoverContent
      role="tooltip" className="market-hover data-reveal" data-pinned={pinned} side="right" align="start" sideOffset={14}
      collisionPadding={12} updatePositionStrategy={pinned ? 'optimized' : 'always'}
      onOpenAutoFocus={(event) => event.preventDefault()}
    >
      <strong>{row.item_name}</strong>
      {pinned && <Pin className="market-hover-pin" size={14} aria-label="已钉住" />}
      <p className="market-data-muted">{pinned ? '已钉住 · Alt 或 Esc 解除' : 'Alt 钉住 · ' + (picked ? '点击行切换对比' : full ? '对比已满 4 项' : '点击整行加入趋势图对比')}</p>
      <QuoteSummary row={row} game={game} />
      {detail?.depth ? <Depth row={detail.depth} game={game} /> : detail?.error
        ? <p className="market-data-muted">盘口暂不可用</p> : <Waiting>正在读取最新盘口…</Waiting>}
    </PopoverContent>
  </Popover>;
}

export function ItemDetails({ open, row, game, options, close }: {
  open: boolean; row: Row; game: Game; options?: MarketOptions; close: () => void;
}) {
  const [data, setData] = useState<RecordRow>();
  const [failed, setFailed] = useState(false);
  const [hour, setHour] = useState(-1);
  useEffect(() => {
    if (!open) return;
    let active = true;
    void marketRequest<ItemPage>(game, 'items', { ...options, category: row.category }, row.item_name).then(
      (result) => {
        if (!active) return;
        setData(result.items?.find((item) => nameOf(item) === row.item_name));
        setFailed(!result.items?.some((item) => nameOf(item) === row.item_name));
      },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [game, open, options, row.category, row.item_name]);
  const history = (Array.isArray(data?.history_rows) ? data.history_rows : []) as RecordRow[];
  return <Sheet open={open} onOpenChange={(open) => { if (!open) close(); }} title={row.item_name + ' · 行情详情'}>
    <section className="market-data-sheet">
      <QuoteSummary row={row} game={game} />
      {data ? <>
        <p className="market-data-muted">基准价 {show(data.base_price)} · 偏离 {show(data.deviation_pct, '%')}</p>
        <label>盘口记录
          <Select aria-label="盘口记录" value={String(hour)} onChange={(event) => setHour(Number(event.target.value))}>
            <option value={-1}>最新盘口</option>
            {history.map((record, i) => <option key={i} value={i}>{text(record.datetime)}</option>)}
          </Select>
        </label>
        <Depth row={history[hour] || data} game={game} />
      </> : failed ? <p role="status">暂未返回物品卡片数据</p> : <Waiting>正在读取盘口和历史记录…</Waiting>}
    </section>
  </Sheet>;
}

export function MarketDirectory({ open, game, options, close, select }: {
  open: boolean;
  game: Game; options?: MarketOptions; close: () => void;
  select: (name: string, category: string) => void;
}) {
  const [mode, setMode] = useState('hot');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ key: string; items: RecordRow[]; tags: RecordRow[]; total: number; error?: boolean }>();
  const isList = mode === 'hot' || mode === 'abnormal';
  const key = JSON.stringify([mode, query, page]);
  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(() => {
      const request = isList
        ? marketRequest<ItemPage>(game, 'items', { ...options, page, filter: mode, search: query.trim() })
        : marketRequest<RecordRow[]>(game, mode, options);
      void request.then((data) => {
        if (!active) return;
        const items = Array.isArray(data) ? data.filter((item) =>
          [nameOf(item), text(item.engname), text(item.category_label)].some((label) => label.toLowerCase().includes(query.trim().toLowerCase())),
        ) : data.items || [];
        setResult({
          key,
          items: Array.isArray(data) ? items.slice((page - 1) * 16, page * 16) : items,
          tags: Array.isArray(data) ? [] : data.hot_tags || [],
          total: Array.isArray(data) ? Math.ceil(items.length / 16) : data.total_pages || 0,
        });
      }, () => { if (active) setResult({ key, items: [], tags: [], total: 0, error: true }); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [game, isList, key, mode, open, options, page, query]);
  const current = result?.key === key ? result : undefined;
  return <Sheet open={open} onOpenChange={(open) => { if (!open) close(); }} title="行情数据">
    <section className="market-data-sheet">
      <SegmentedControl label="行情数据类别" value={mode} onValueChange={(value) => { setMode(value); setPage(1); }} options={[
        { value: 'hot', label: '热门' }, { value: 'abnormal', label: '异常' },
        { value: 'currencies', label: '通货目录' }, { value: 'overlay', label: '计价覆盖' },
      ]} />
      <Input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} aria-label="搜索行情资料" placeholder="搜索物品或分类" />
      {!!current?.tags.length && <div className="rate-shortcuts" aria-label="来源热门标签">
        {current.tags.map((tag, i) => <Button key={i} size="sm" variant="outline" onClick={() => select(nameOf(tag), text(tag.category_label))}>{nameOf(tag)}</Button>)}
      </div>}
      {!current ? <Waiting>正在读取行情数据…</Waiting> : !current.items.length ? (
        <p role="status">{current.error ? '行情资料暂不可用' : '暂无匹配记录'}</p>
      ) : current.items.map((item, i) => (
        <Card key={text(item.item_id) || nameOf(item) + i}>
          <CardContent className="market-directory-item">
            <Button variant="ghost" size="sm" onClick={() => select(nameOf(item), text(item.category_label))}>{nameOf(item)}</Button>
            <small>{text(item.category_label)} · {text(item.engname || item.eng_name)}</small>
            <small>{mode === 'overlay' ? currency(game, item.base_currency_type) : isList ?
              `买一 ${show(item.latest_buy1)} · 卖一 ${show(item.latest_sell1)} · 偏离 ${show(item.deviation_pct, '%')}` :
              `${text(item.item_id)} · ${item.watch_enabled ? '已监测' : '未监测'}`}</small>
          </CardContent>
        </Card>
      ))}
      {!!current?.total && <div className="market-data-pager">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</Button>
        <span>{page} / {current.total}</span>
        <Button size="sm" variant="outline" disabled={page >= current.total} onClick={() => setPage(page + 1)}>下一页</Button>
      </div>}
    </section>
  </Sheet>;
}
