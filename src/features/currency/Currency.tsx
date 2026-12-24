import { memo, useDeferredValue, useEffect, useLayoutEffect, useRef, type ReactNode, useId, useMemo, useState } from 'react';
import { AlertPanel } from './AlertPanel';
import { RefreshInterval } from './RefreshInterval';
import { useAlerts } from './alerts';
import { Bell, Coins, Plus, RefreshCw, Search, Star, X } from 'lucide-react';
import { CartesianGrid, Area, AreaChart, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartContainer } from '../../components/ui/chart';
import { Button, Input } from '../../components/ui';
import { Select } from '../../components/ui/select';
import { baseName, divine, fmtTime, marketRequest, prices, useRates, useRemoteTrend, type Game, type Row } from './data';
import { ItemDetails, MarketAuthorization, MarketDirectory, QuoteHover } from './MarketDetails';
import './currency.css';

const colors = ['#83afff', '#50d2bf', '#bd9bff', '#ffab73'];
const formatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 });
const number = (n: number | null) =>
  n === null ? '—' : formatter.format(Number(n.toPrecision(5)));
const delta = (v: number | null) => (v === null ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%');
const tone = (v: number | null) => (!v ? '' : v > 0 ? 'positive' : 'negative');
const showMarketAuthorization = false;
let sessionToken: string | undefined;
function Icon({ item }: { item: Row }) {
  return /^https:\/\/cdn\.poe2?db\.tw\//.test(item.item_icon) ? (
    <img
      width={24}
      height={24}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      src={item.item_icon}
    />
  ) : (
    <Coins size={18} />
  );
}
const Spark = memo(function Spark({ row }: { row: Row }) {
  const points = row.trend.filter((p) => p.buy !== null);
  if (points.length < 2) return <>—</>;
  const values = points.map((p) => p.buy!),
    min = Math.min(...values),
    range = Math.max(...values) - min;
  const start = points[0].t,
    span = points[points.length - 1].t - start;
  return (
    <svg width="104" height="26" viewBox="0 0 104 26" aria-hidden="true">
      <polyline
        stroke="currentColor"
        fill="none"
        strokeWidth="1.6"
        strokeLinejoin="round"
        points={points
          .map((p) =>
            [
              ((p.t - start) * 102) / span + 1,
              range ? 23 - ((p.buy! - min) * 20) / range : 13,
            ].join(','),
          )
          .join(' ')}
      />
    </svg>
  );
});
export const Graph = memo(function Graph({
  selected,
  days,
  unit,
}: {
  selected: Pick<Row, 'trend' | 'item_name'>[];
  days: number;
  unit: string;
}) {
  const id = useId().replace(/:/g, '');
  const compare = selected.length > 1;
  const palette = compare ? colors : ['#438cff', '#9dceff'];
  const series = compare ? selected.map((r) => r.item_name) : ['买一', '卖一'];
  const grouped = new Map<number, Record<string, number | null>>();
  const available = selected.map((row) => new Set(row.trend.filter((p) => p.buy).map((p) => p.t)));
  const start = compare
    ? ([...available[0]].find((t) => available.every((times) => times.has(t))) ?? Infinity)
    : 0;
  selected.forEach((row, i) => {
    const first = row.trend.find((p) => p.t >= start && p.buy)?.buy;
    for (const p of row.trend) {
      if (compare && p.t < start) continue;
      const entry = grouped.get(p.t) ?? { t: p.t };
      entry['v' + i] = compare ? (p.buy && first ? (p.buy / first - 1) * 100 : null) : p.buy;
      if (!compare) entry.v1 = p.sell;
      grouped.set(p.t, entry);
    }
  });
  const chart = [...grouped.values()].sort((a, b) => a.t! - b.t!);
  const value = (n: number) => (compare ? delta(n) : number(n));
  if (!chart.some((p) => series.some((_, i) => p['v' + i] != null)))
    return (
      <div className="rate-empty">
        {compare
          ? '该时段没有共同的买一报价'
          : '远程行情源在此时段暂无报价'}
      </div>
    );
  return (
    <>
      <div className="rate-caption">
        <small>
          {compare ? '买一涨跌幅' : '单位 · ' + unit}　{fmtTime(chart[0].t!)} —{' '}
          {fmtTime(chart[chart.length - 1].t!)}
        </small>
      </div>
      <ChartContainer
        className="rate-chart"
        config={Object.fromEntries(
          series.map((label, i) => ['v' + i, { label, color: palette[i] }]),
        )}
      >
        <AreaChart data={chart} margin={{ top: 8, left: 2, right: 18, bottom: 0 }}>
          <defs>
            {series.map((_, i) => (
              <linearGradient key={i} id={id + 'fill' + i} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={palette[i]} stopOpacity={compare ? 0.32 : 0.52} />
                <stop offset="100%" stopColor={palette[i]} stopOpacity={0.025} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke="#303036" />
          <XAxis
            ticks={chart.filter((_, i) => i % Math.ceil(chart.length / 9) === 0).map((p) => p.t!)}
            dataKey="t"
            type="number"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(n) => fmtTime(n).slice(days === 1 ? 6 : 0)}
            minTickGap={32}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            domain={['auto', 'auto']}
            width={72}
            tickFormatter={value}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            labelFormatter={(t) => fmtTime(Number(t))}
            formatter={(n) => value(Number(n))}
            contentStyle={{
              background: '#202024',
              border: '1px solid #414148',
              borderRadius: 8,
              fontSize: 12,
            }}
            cursor={{ stroke: '#62626b' }}
          />
          {series.map((name, i) => (
            <Area
              key={i}
              type="monotone"
              dataKey={'v' + i}
              name={name}
              stroke={palette[i]}
              fill={'url(#' + id + 'fill' + i + ')'}
              fillOpacity={1}
              strokeWidth={1.5}
              dot={chart.length === 1 ? { r: 3 } : false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
              connectNulls={false}
            />
          ))}
        </AreaChart>
      </ChartContainer>
      <div className="rate-legend">
        {series.map((name, i) => (
          <span key={i}>
            <i style={{ background: palette[i] }} />
            {name}
          </span>
        ))}
      </div>
    </>
  );
});

// Keep the native table header and scrollbar while mounting only nearby rows.
const rowHeight = 42;
function RateTable({
  list,
  header,
  render,
  onScroll,
}: {
  list: Row[];
  header: ReactNode;
  render: (row: Row) => ReactNode;
  onScroll: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(600);
  const [block, setBlock] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(() => setHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const visible = Math.ceil(height / rowHeight);
  const first = Math.max(0, Math.min(block * 5 - 8, list.length - visible - 8));
  const end = Math.min(list.length, first + visible + 21);
  const space = (count: number) =>
    count > 0 ? (
      <tr className="rate-spacer" aria-hidden="true">
        <td colSpan={6} style={{ height: count * rowHeight }} />
      </tr>
    ) : null;
  return (
    <div
      ref={ref}
      className="rate-scroll"
      onScroll={(e) => {
        onScroll();
        setBlock(Math.floor(e.currentTarget.scrollTop / (rowHeight * 5)));
      }}
    >
      <table aria-rowcount={list.length + 1}>
        {header}
        <tbody>
          {space(first)}
          {list.slice(first, end).map(render)}
          {space(list.length - end)}
        </tbody>
      </table>
      {!list.length && <div className="rate-empty">没有匹配的通货</div>}
    </div>
  );
}
export default function Currency({ game }: { game: Game }) {
  const [season, setSeason] = useState('');
  const [seasons, setSeasons] = useState<string[]>([]);
  const [token, setToken] = useState(sessionToken);
  const options = useMemo(() => season || token ? { season: season || undefined, token } : undefined, [season, token]);
  const { data, error, loading, syncing, refresh, minutes, setMinutes } = useRates(game, options);
  const [directory, setDirectory] = useState(false);
  const [authorization, setAuthorization] = useState(false);
  const [itemDetails, setItemDetails] = useState<{ row: Row; open: boolean }>();
  const [alert, setAlert] = useState<{ key: string; open: boolean; id: number }>();
  const [hover, setHover] = useState<{ row: Row; pinned: boolean }>();
  const cursor = useRef({ x: 0, y: 0 });
  useEffect(() => {
    if (!hover) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Alt' && event.key !== 'Escape') return;
      if (event.key === 'Alt' && (event.ctrlKey || event.shiftKey || event.metaKey)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) setHover(event.key === 'Alt' && !hover.pinned ? { ...hover, pinned: true } : undefined);
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, [hover]);
  useEffect(() => {
    let active = true;
    void marketRequest<Record<Game, string[]>>(game, 'seasons').then((result) => {
      if (active) setSeasons(result[game] || []);
    }).catch(() => {});
    return () => { active = false; };
  }, [game]);
  const base = baseName(game);
  const { rules } = useAlerts(game);
  const [unit, setUnit] = useState(base),
    [days, setDays] = useState(1);
  const [keys, setKeys] = useState<string[]>([]),
    [query, setQuery] = useState(''),
    [category, setCategory] = useState('');
  const storage = 'currency-stars-' + game;
  const [stars, setStars] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(storage) || '[]');
    } catch {
      return [];
    }
  });
  const [sort, setSort] = useState<{ field: 'buy' | 'sell' | 'change'; dir: number }>();
  const rows = useMemo(
    () => (data ? prices(data, game, unit, 1) : []),
    [data, game, unit],
  );
  const selected = useMemo(() => {
    const chosen = keys.map((k) => rows.find((r) => r.key === k)).filter((r): r is Row => !!r);
    const primary =
      chosen[0] ?? rows.find((r) => r.item_name === (unit === base ? divine : base)) ?? rows[0];
    return chosen.length ? chosen : primary ? [primary] : [];
  }, [keys, rows, unit, base]);
  const primary = selected[0];
  const names = primary
    ? JSON.stringify([...new Set([divine, ...selected.map((row) => row.item_name)])].sort())
    : '';
  const remote = useRemoteTrend(game, names, days, data?.updated, options, data?.asOf);
  const chartRows = useMemo(() => {
    if (!remote || remote.failed || !data) return undefined;
    const wanted = new Set(selected.map((row) => row.key));
    const series = prices({ ...data, items: data.items.filter((row) => wanted.has(row.key) || row.item_name === divine), history: remote.history }, game, unit, days);
    return selected.flatMap((row) => series.filter((entry) => entry.key === row.key));
  }, [remote, data, selected, game, unit, days]);
  type ChartFrame = { id: string; rows: Row[]; days: number; unit: string };
  const [charts, setCharts] = useState<{ current?: ChartFrame; previous?: ChartFrame }>({});
  useLayoutEffect(() => {
    if (!remote || !chartRows?.length) return;
    const id = JSON.stringify([remote.key, unit, chartRows.map((row) => row.key)]);
    setCharts((shown) => shown.current?.id === id ? shown : {
      current: { id, rows: chartRows, days, unit },
      previous: shown.current,
    });
  }, [remote, chartRows, days, unit]);
  useEffect(() => {
    if (!charts.previous) return;
    const timer = setTimeout(() => setCharts((shown) => ({ current: shown.current })), 260);
    return () => clearTimeout(timer);
  }, [charts.previous]);
  const chartPrimary = charts.current?.rows[0] ?? primary;
  const points = charts.current?.rows[0]?.trend;
  const hoursCovered = points?.length
    ? Math.round((points[points.length - 1].t - points[0].t) / 3_600_000)
    : 0;
  const deferredQuery = useDeferredValue(query);
  const categories = useMemo(() => [...new Set(rows.map((row) => row.category))], [rows]);
  const shortcuts = ['通货', '精华', '符文', '地图'].flatMap((label) => {
    const match = categories.find((entry) => entry === label) ??
      categories.find((entry) => entry.startsWith(label));
    return match ? [match] : [];
  });
  const list = useMemo(
    () =>
      rows
        .filter(
          (r) =>
            (!category ||
              (category === 'star' ? stars.includes(r.key) : r.category === category)) &&
            [r.item_name, r.engname].join(' ').toLowerCase().includes(deferredQuery.trim().toLowerCase()),
        )
        .sort((a, b) => {
          const pin = Number(stars.includes(b.key)) - Number(stars.includes(a.key));
          if (pin || !sort) return pin;
          const x = a[sort.field],
            y = b[sort.field];
          return x === null ? Number(y !== null) : y === null ? -1 : (x - y) * sort.dir;
        }),
    [rows, stars, deferredQuery, category, sort],
  );
  function toggleStar(key: string) {
    const next = stars.includes(key) ? stars.filter((k) => k !== key) : [...stars, key];
    setStars(next);
    localStorage.setItem(storage, JSON.stringify(next));
  }
  function toggleCompare(key: string) {
    setKeys((current) => {
      const ids = current.length ? current : [primary.key];
      if (!ids.includes(key) && ids.length < 4) return [...ids, key];
      if (ids.includes(key) && ids.length > 1) return ids.filter((k) => k !== key);
      return current;
    });
  }
  function openAlert(key = '') {
    setAlert((previous) => ({ key, open: true, id: (previous?.id ?? 0) + 1 }));
    setHover(undefined);
  }
  return (
    <section className="rates">
      <header>
        <h1>通货行情</h1>
        <Select aria-label="行情赛季" value={season} onChange={(event) => {
          setSeason(event.target.value);
          setHover(undefined);
          setCharts({});
        }}>
          <option value="">国服 · 当前赛季</option>
          {seasons.slice(1).map((entry) => <option key={entry} value={entry}>{entry.replaceAll('_', ' ')}</option>)}
        </Select>
        <Button size="sm" variant="outline" onClick={() => setDirectory(true)}>行情数据</Button>
        {showMarketAuthorization && (
          <Button size="sm" variant="ghost" onClick={() => setAuthorization(true)}>
            {token ? '已授权校验' : 'API 授权'}
          </Button>
        )}
        <small>
          {data && '同步于 ' + fmtTime(data.updated)}
          {syncing && ' · 正在同步走势…'}
        </small>
        <RefreshInterval minutes={minutes} save={setMinutes} />
        <Select
          aria-label="计价通货"
          value={unit}
          onChange={(e) => {
            setUnit(e.target.value);
            if (selected.length === 1 && primary.item_name === e.target.value) setKeys([]);
          }}
        >
          {[base, divine].map((n) => (
            <option key={n} value={n}>
              {n}计价
            </option>
          ))}
        </Select>
        <Button size="sm" variant="outline" onClick={() => openAlert()}>
          <Bell size={14} />
          提醒{rules.length || ''}
        </Button>
        <Button size="sm" variant="outline" disabled={loading} onClick={refresh}>
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          刷新
        </Button>
      </header>
      {showMarketAuthorization && (
        <MarketAuthorization open={authorization} game={game} token={token} save={(value) => {
          sessionToken = value;
          setToken(value);
        }} close={() => setAuthorization(false)} />
      )}
      <MarketDirectory open={directory} game={game} options={options} close={() => setDirectory(false)} select={(name, type) => {
        setQuery(name);
        setCategory(type);
        setDirectory(false);
        const match = rows.find((row) => row.item_name === name && (!type || type === row.category));
        if (match) setItemDetails({ row: match, open: true });
      }} />
      {itemDetails && <ItemDetails key={itemDetails.row.key} open={itemDetails.open} row={itemDetails.row} game={game} options={options} close={() => setItemDetails({ ...itemDetails, open: false })} />}
      <QuoteHover row={hover?.row} cursor={cursor} pinned={!!hover?.pinned} game={game} options={options} revision={data?.updated}
        picked={selected.some((row) => row.key === hover?.row.key)} full={selected.length >= 4} />
      {alert && (
        <AlertPanel
          key={alert.id}
          open={alert.open}
          minutes={minutes}
          game={game}
          row={rows.find((r) => r.key === alert.key)}
          season={data?.season ?? ''}
          unit={unit}
          close={() => setAlert({ ...alert, open: false })}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {!primary ? (
        loading || !data && !error ? (
          <div className="rate-empty" role="status">正在读取行情…</div>
        ) : <div className="rate-empty">暂无可用行情，请刷新</div>
      ) : (
        <div className="rate-data data-reveal">
          <div className="rate-panel">
            <div className="rate-head">
              <Icon item={chartPrimary} />
              <strong>{chartPrimary.item_name}</strong>
              <b>
                {number(chartPrimary.buy)} {charts.current?.unit ?? unit}
              </b>
              <span className={tone(chartPrimary.change)}>{delta(chartPrimary.change)}</span>
              <small>
                {chartPrimary.error ? '报价待核实 · ' : ''}
                {chartPrimary.latest_datetime?.slice(5, 16)}
              </small>
              <div className="rate-period" title={days > 1 && hoursCovered < (days - 1) * 24
                ? `实际走势覆盖约 ${hoursCovered} 小时` : undefined}>
                {[1, 3, 7, 30].map((n) => (
                  <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>
                    {n === 1 ? '24 小时' : n + ' 天'}
                  </button>
                ))}
              </div>
            </div>
            <div className="rate-trend" aria-busy={!remote}>
              {[charts.previous, charts.current].map((frame, index) => frame && (
                <div
                  className={`rate-trend-layer ${index === 0 ? 'is-outgoing' : 'is-current'}`}
                  key={frame.id}
                  aria-hidden={index === 0 || undefined}
                  inert={index === 0}
                >
                  <Graph selected={frame.rows} days={frame.days} unit={frame.unit} />
                </div>
              ))}
              {!remote && (
                <span className="rate-trend-status" role="status">
                  <RefreshCw size={13} className="motion-safe:animate-spin" />
                  {charts.current ? '正在更新走势…' : '正在读取走势…'}
                </span>
              )}
              {remote?.error && (
                <span className="rate-trend-status" role="status">
                  {remote.error}{remote.failed && charts.current ? ' · 保留上次走势' : ''}
                </span>
              )}
            </div>
          </div>
          <div className="rate-tools">
            <div className="rate-find">
              <Search size={14} />
              <Input
                aria-label="搜索通货"
                placeholder="搜索通货名称"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <Select
              aria-label="行情分类"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">全部分类</option>
              <option value="star">我的收藏</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
            <div className="rate-shortcuts" role="group" aria-label="快捷分类">
              {['star', ...shortcuts].map((shortcut) => (
                <button
                  key={shortcut}
                  aria-pressed={category === shortcut}
                  onClick={() => setCategory(category === shortcut ? '' : shortcut)}
                >
                  {shortcut === 'star' ? '收藏' : shortcut}
                </button>
              ))}
            </div>
            <small>{list.length} 种</small>
            {selected.length > 1 ? (
              <Button size="sm" variant="ghost" onClick={() => setKeys([primary.key])}>
                退出对比
              </Button>
            ) : (
              <small>点击整行加入对比，最多 4 种</small>
            )}
          </div>
          <RateTable
            list={list}
            onScroll={() => setHover((current) => current?.pinned ? current : undefined)}
            key={category + ':' + query}
            header={
              <thead>
                <tr>
                  <th>通货名称</th>
                  {(['buy', 'sell', 'change'] as const).map((f, i) => (
                    <th key={f}>
                      <button
                        onClick={() =>
                          setSort({ field: f, dir: sort?.field === f ? -sort.dir : -1 })
                        }
                      >
                        {['买一', '卖一', '区间涨跌'][i]}{' '}
                        {sort?.field === f ? (sort.dir === 1 ? '↑' : '↓') : '↕'}
                      </button>
                    </th>
                  ))}
                  <th>买一走势</th>
                  <th>对比</th>
                </tr>
              </thead>
            }
            render={(r) => {
              const picked = selected.includes(r),
                fav = stars.includes(r.key);
              return (
                <tr key={r.key} data-picked={picked}
                  onPointerMove={(event) => {
                    if (event.pointerType === 'touch' || !(event.target instanceof Element)) return;
                    if (event.target.closest('.rate-favorite, .rate-bell, .rate-row-actions')) {
                      if (hover) setHover(undefined);
                      return;
                    }
                    if (hover?.pinned) return;
                    cursor.current = { x: event.clientX, y: event.clientY };
                    if (hover?.row.key !== r.key) setHover({ row: r, pinned: false });
                  }}
                  onPointerLeave={() => setHover((current) => current?.pinned ? current : undefined)}
                  onClick={(event) => {
                    if (!(event.target instanceof Element) || event.target.closest('button')) return;
                    toggleCompare(r.key);
                  }}
                >
                  <td>
                    <div>
                      <button
                        className="rate-favorite"
                        aria-label={'收藏' + r.item_name}
                        aria-pressed={fav}
                        onClick={() => toggleStar(r.key)}
                      >
                        <Star size={14} fill={fav ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        className="rate-bell"
                        aria-label={'设置提醒' + r.item_name}
                        aria-pressed={rules.some(
                          (a) => a.key === r.key && a.season === data?.season,
                        )}
                        onClick={() => openAlert(r.key)}
                      >
                        <Bell size={13} />
                      </button>
                      <button onClick={() => toggleCompare(r.key)}>
                        <Icon item={r} />
                        <span className="rate-name" title={r.item_name}>
                          {r.item_name}
                        </span>
                      </button>
                      {r.error && r.item_name !== base && (
                        <small title={r.error_info}>待核实</small>
                      )}
                    </div>
                  </td>
                  <td>{number(r.buy)}</td>
                  <td>{number(r.sell)}</td>
                  <td className={tone(r.change)}>{delta(r.change)}</td>
                  <td className={tone(r.change)}>
                    <Spark row={r} />
                  </td>
                  <td className="rate-row-actions">
                    <button className="rate-details-trigger" aria-label={r.item_name + '行情详情'}
                      onClick={() => { setHover(undefined); setItemDetails({ row: r, open: true }); }}>详情</button>
                    <button
                      aria-pressed={picked}
                      aria-label={'对比' + r.item_name}
                      disabled={picked ? selected.length === 1 : selected.length === 4}
                      onClick={() => toggleCompare(r.key)}
                    >
                      {picked ? <X size={14} /> : <Plus size={14} />}
                    </button>
                  </td>
                </tr>
              );
            }}
          />
        </div>
      )}
      <footer>
        数据来源 · poecurrency.top　国服 OCR 报价仅供个人非商业参考，时间为北京时间。列表涨跌按近 24 小时计算。
      </footer>
    </section>
  );
}
