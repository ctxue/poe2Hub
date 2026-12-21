import type { ShoppingOffer } from './shoppingEntries';
import { toast } from '../../lib/message';
import { baseName, fmtTime, useMarketRate } from '../currency/data';
import { Select } from '../../components/ui/select';
import { useMessage } from '../../lib/useMessage';
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { equipmentSlot } from '../characters/pobEngine';
import {
  ChevronRight,
  GripVertical,
  Loader2,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { MarketLogin } from '../account/MarketLogin';
import { Button, Input } from '../../components/ui';
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from '../../components/ui/accordion';
import { Switch } from '../../components/ui/switch';
import { GameTip } from '../characters/GameTip';
import { ItemTipContent } from '../characters/ItemTipContent';
import { itemData, plainText, type Item } from '../characters/model';
import {
  buildTradeQuery,
  tradeRequest,
  type TradeCatalog,
  type TradeListing,
  type FilterValue,
  type StatGroup,
} from './nativeTrade';
import {
  appendListings,
  observeTradeEnd,
  TRADE_COOLDOWN_MS,
  TRADE_PAGE_SIZE,
} from './tradePagination';
import './nativeTrade.css';

const catalogs = new Map<string, Promise<TradeCatalog>>();
function catalogFor(game: string, refresh = false) {
  if (refresh) catalogs.delete(game);
  let result = catalogs.get(game);
  if (!result) {
    result = tradeRequest<TradeCatalog>(game, 'catalog', { refresh }).catch((e) => {
      catalogs.delete(game);
      throw e;
    });
    catalogs.set(game, result);
  }
  return result;
}
const groupTypes = {
  and: '全部满足',
  not: '全部不满足',
  count: '满足条数',
  weight: '加权总和',
  if: '条件匹配',
};
let nextKey = 1;
const newGroup = (): StatGroup => ({ key: nextKey++, type: 'and', min: '', max: '', rows: [] });
function safeImage(value: unknown) {
  try {
    const u = new URL(String(value));
    return u.protocol === 'https:' &&
      ['poecdn.game.qq.com', 'web.poecdn.com', 'cdn.poe2db.tw'].includes(u.hostname)
      ? u.href
      : undefined;
  } catch {
    return undefined;
  }
}
function RangeInputs({
  value,
  onChange,
  label,
}: {
  value: FilterValue;
  onChange: (value: FilterValue) => void;
  label: string;
}) {
  return (
    <div className="trade-range">
      <Input
        type="number"
        step="any"
        placeholder={label === '价格' ? '最低价' : '最小'}
        aria-label={`${label}最小值`}
        value={value.min || ''}
        onChange={(e) => onChange({ ...value, min: e.target.value })}
      />
      <span>—</span>
      <Input
        type="number"
        step="any"
        placeholder={label === '价格' ? '最高价' : '最大'}
        aria-label={`${label}最大值`}
        value={value.max || ''}
        onChange={(e) => onChange({ ...value, max: e.target.value })}
      />
    </div>
  );
}
export function NativeTradePanel({
  game,
  open,
  onOpenChange,
  slots,
  slot,
  onSlotChange,
  onPreview,
  onEquip,
  onDragging,
  busy,
  selectedId,
  preferredLeague,
  manual,
  similarSearch,
  onOpenOfficial,
}: {
  game: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  slots: { id: string; label: string }[];
  slot: string;
  onSlotChange: (slot: string) => void;
  onPreview: (
    id: string,
    slot: string,
    autoSlot?: boolean,
    offer?: ShoppingOffer,
    save?: boolean,
  ) => void;
  onEquip: (id: string, slot: string) => void;
  onDragging: (dragging: boolean) => void;
  busy: boolean;
  selectedId?: string;
  preferredLeague?: string;
  manual?: ReactNode;
  similarSearch?: { key: number; item: Item };
  onOpenOfficial?: (url: string) => void;
}) {
  const rate = useMarketRate(game === 'poe1' ? 'poe1' : 'poe2', open);
  const login = useContext(MarketLogin);
  const loginVersion = login?.completed ?? 0;
  const previousLogin = useRef(loginVersion);
  const [catalog, setCatalog] = useState<TradeCatalog>();
  const [catalogError, setCatalogError] = useState('');
  const [league, setLeague] = useState(''),
    [name, setName] = useState(''),
    [type, setType] = useState('');
  const [itemSearch, setItemSearch] = useState('');
  const [status, setStatus] = useState(''),
    [sort, setSort] = useState('asc');
  const [values, setValues] = useState<Record<string, FilterValue>>({});
  const [groups, setGroups] = useState<StatGroup[]>(() => [newGroup()]);
  const [filterSearch, setFilterSearch] = useState(''),
    [statSearch, setStatSearch] = useState(''),
    [statCategory, setStatCategory] = useState('explicit'),
    [targetGroup, setTargetGroup] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [similarPending, setSimilarPending] = useState(false);
  const [loading, setLoading] = useState(false),
    [error, setError] = useState('');
  const [search, setSearch] = useState<{
    id: string;
    total: number;
    count: number;
    league: string;
    repeatUrl?: string;
  }>();
  const [listings, setListings] = useState<TradeListing[]>([]),
    [offset, setOffset] = useState(0);
  const resultsRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [nextPageAt, setNextPageAt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const hasMore = !!search && offset < search.count;
  const officialResults =
    game === 'poe2' && search
      ? `https://poe.game.qq.com/trade2/search/poe2/${encodeURIComponent(search.league)}/${encodeURIComponent(search.id)}`
      : undefined;
  const searching = (loading && !search) || (hasMore && !offset && !error && !retrying);
  const [tip, setTip] = useState<{
    item: Item;
    point: { x: number; y: number };
    trigger: HTMLElement;
  }>();
  const [dragGhost, setDragGhost] = useState<{
    x: number;
    y: number;
    label: string;
    icon?: string;
  }>();
  const pointerDrag = useRef<
    { id: string; x: number; y: number; active: boolean; label: string; icon?: string } | undefined
  >(undefined);
  const dragTarget = useRef<HTMLElement | undefined>(undefined);
  function finishDrag(x?: number, y?: number) {
    const drag = pointerDrag.current;
    const target =
      x !== undefined && y !== undefined
        ? document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-equipment-slot]')
        : undefined;
    pointerDrag.current = undefined;
    dragTarget.current?.removeAttribute('data-drag-over');
    dragTarget.current = undefined;
    setDragGhost(undefined);
    onDragging(false);
    if (drag?.active && target?.dataset.equipmentGame === game) {
      const slot = slots.find((slot) => equipmentSlot(slot.id) === target.dataset.equipmentSlot);
      if (slot) onEquip(drag.id, slot.id);
      else toast.warning('当前装备位不可用，请切换武器组或选择已解锁的部位');
    }
  }
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  useEffect(() => {
    if (!open) {
      setTip(undefined);
      return;
    }
    let alive = true;
    catalogFor(game)
      .then((data) => {
        if (!alive) return;
        setCatalog(data);
        setCatalogError('');
        setLeague(
          (prev) =>
            prev ||
            data.leagues.find((l) => l.id === preferredLeague)?.id ||
            data.leagues[0]?.id ||
            '',
        );
        setStatus(
          (prev) =>
            prev ||
            String(
              data.filters.find((g) => g.id === 'status_filters')?.filters[0]?.option?.options[0]
                ?.id || 'online',
            ),
        );
      })
      .catch((e) => {
        if (alive) setCatalogError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [game, open, preferredLeague, loginVersion]);
  useEffect(() => {
    if (!catalog || !similarSearch) return;
    const shape = (text: string) =>
      plainText(text)
        .replace(/[+−–-]?\d+(?:\.\d+)?/g, '#')
        .replace(/\s|[+：:()（）]/g, '')
        .toLowerCase();
    const entries = catalog.stats.flatMap((group) =>
      group.entries.map((entry) => ({ ...entry, category: group.id })),
    );
    const lines = similarSearch.item.mods
      .filter((g) => g.label !== 'PoB 物品原文')
      .flatMap((g) => g.lines);
    const rows: StatGroup['rows'] = [];
    const seen = new Set<string>();
    for (const line of lines) {
      const candidates = entries.filter((entry) => shape(entry.text) === shape(line));
      const match = candidates.find((e) => e.category === 'explicit') || candidates[0];
      if (!match || seen.has(match.id)) continue;
      seen.add(match.id);
      rows.push({
        key: nextKey++,
        id: match.id,
        label: match.text,
        enabled: true,
        min: '',
        max: '',
        weight: '',
      });
    }
    setItemSearch(similarSearch.item.baseType);
    setName('');
    setType(similarSearch.item.baseType);
    setValues({});
    setGroups([{ ...newGroup(), rows }]);
    setFiltersOpen(false);
    setSimilarPending(true);
    toast.info(
      rows.length
        ? `已按 ${rows.length} 条词条查找同款，可继续调整筛选`
        : '已填入同底材，部分词条暂无市集映射，可手动添加筛选',
      { id: 'similar-equipment' },
    );
  }, [catalog, similarSearch]);
  const stats = useMemo(
    () =>
      catalog?.stats.flatMap((group) =>
        group.entries.map((entry) => ({
          ...entry,
          category: group.id,
          label: `${entry.text} · ${group.label}`,
        })),
      ) || [],
    [catalog],
  );
  const statOptions = stats
    .filter(
      (s) =>
        (!statCategory || s.category === statCategory) &&
        `${s.text} ${s.id}`.toLowerCase().includes(statSearch.toLowerCase()),
    )
    .slice(0, 60);
  const chosenStat = stats.find((s) => s.label === statSearch || s.id === statSearch);
  const currencies = useMemo(
    () => Object.fromEntries(catalog?.static.flatMap((g) => g.entries.map((e) => [e.id, e])) || []),
    [catalog],
  );
  function previewListing(id: string, target: string, save = false) {
    const listing = listings.find((item) => item.id === id);
    let offer: ShoppingOffer | undefined;
    if (officialResults && search && listing) {
      const price = listing.price;
      offer = {
        id,
        league: search.league,
        marketUrl: officialResults,
        repeatUrl: search.repeatUrl,
        recordedAt: listing.recordedAt ?? Date.now(),
        price:
          price && Number.isFinite(price.amount) && price.amount > 0
            ? { ...price, label: currencies[price.currency]?.text || price.currency }
            : undefined,
      };
    }
    onPreview(id, target, true, offer, save);
  }
  const bases = useMemo(
    () => [...new Set(catalog?.items.flatMap((g) => g.entries.map((e) => e.type)) || [])],
    [catalog],
  );
  const names = useMemo(
    () => [
      ...new Set(
        catalog?.items.flatMap((g) => g.entries.flatMap((e) => (e.name ? [e.name] : []))) || [],
      ),
    ],
    [catalog],
  );
  const quickCategory = catalog?.filters
    .find((g) => g.id === 'type_filters')
    ?.filters.find((f) => f.id === 'category');
  const quickPrice = catalog?.filters
    .find((g) => g.id === 'trade_filters')
    ?.filters.find((f) => f.id === 'price');
  function updateFilter(key: string, patch: FilterValue) {
    setValues((old) => ({ ...old, [key]: { ...old[key], ...patch } }));
  }
  useEffect(() => {
    const root = resultsRef.current;
    const end = endRef.current;
    if (!open || !root || !end || !search || !hasMore || loading || error || similarPending) return;
    const token = generation.current;
    return observeTradeEnd(root, end, nextPageAt, async () => {
      if (token !== generation.current) return;
      setLoading(true);
      try {
        const page = await tradeRequest<{ result: TradeListing[] }>(game, 'fetch', {
          id: search.id,
          offset,
        });
        if (token !== generation.current) return;
        const recordedAt = Date.now();
        setListings((old) =>
          appendListings(
            old,
            page.result.map((item) => ({ ...item, recordedAt })),
          ),
        );
        setOffset(offset + TRADE_PAGE_SIZE);
        setRetrying(false);
        setNextPageAt(Date.now() + TRADE_COOLDOWN_MS);
      } catch (e) {
        if (token !== generation.current) return;
        const message = String(e);
        const seconds = message.match(/请在 (\d+) 秒后重试/);
        if (seconds || (!retrying && /连接官方市集失败|正在处理请求/.test(message))) {
          setNextPageAt(Date.now() + (seconds ? Number(seconds[1]) * 1000 + 100 : 2000));
          setRetrying(true);
        } else {
          setError(message);
        }
      } finally {
        if (token === generation.current) setLoading(false);
      }
    });
  }, [game, open, search, hasMore, offset, loading, error, similarPending, nextPageAt, retrying]);
  useEffect(() => {
    if (similarPending && catalog && league && !loading) {
      setSimilarPending(false);
      void submit();
    }
  }, [similarPending, catalog, league, loading]);
  async function submit(priceSort = sort) {
    if (!catalog || loading) return;
    const token = ++generation.current;
    try {
      const query = buildTradeQuery(catalog, values, groups, name, type, status, priceSort);
      setLoading(true);
      setError('');
      setListings([]);
      setSearch(undefined);
      setOffset(0);
      setRetrying(false);
      if (resultsRef.current) resultsRef.current.scrollTop = 0;
      const result = await tradeRequest<{ id: string; total: number; count: number }>(
        game,
        'search',
        { league, query },
      );
      if (token !== generation.current) return;
      setNextPageAt(Date.now() + TRADE_COOLDOWN_MS);
      const repeatUrl = `https://poe.game.qq.com/trade2/search/poe2/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(query))}`;
      setSearch({
        ...result,
        league,
        repeatUrl: repeatUrl.length <= 32_768 ? repeatUrl : undefined,
      });
      setFiltersOpen(false);
    } catch (e) {
      if (token === generation.current) setError(String(e));
    } finally {
      if (token === generation.current) setLoading(false);
    }
  }
  function updateGroup(key: number, patch: Partial<StatGroup>) {
    setGroups((old) => old.map((g) => (g.key === key ? { ...g, ...patch } : g)));
  }
  const needsLogin = /登录|授权/.test(error);
  useEffect(() => {
    if (previousLogin.current === loginVersion) return;
    previousLogin.current = loginVersion;
    if (!needsLogin) return;
    setError('');
    if (open && catalog && !loading) void submit();
  }, [loginVersion, needsLogin, open, catalog, loading]);
  useMessage(error, `trade-${game}-error`, open);
  useMessage(catalogError, `catalog-${game}-error`, open);
  const activeAffixes = groups.flatMap((group) => group.rows.filter((row) => row.enabled));
  const count =
    Object.values(values).filter((v) => Object.values(v).some((v) => v && v !== '__any')).length +
    groups.reduce((sum, g) => sum + g.rows.filter((r) => r.enabled).length, 0);
  return (
    <aside className={`native-trade ${open ? 'is-open' : ''}`} aria-label="装备市集">
      <header className="trade-panel-heading">
        <Button variant="ghost" size="sm" onClick={() => onOpenChange(!open)} aria-expanded={open}>
          <Search size={15} />
          {open ? '装备市集' : '展开市集'}
          <ChevronRight size={15} style={{ transform: open ? 'rotate(90deg)' : undefined }} />
        </Button>
        {open && <span>官方数据 · 本地预览</span>}
      </header>
      {open && (
        <>
          {catalogError && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setCatalogError('');
                catalogFor(game, true)
                  .then(setCatalog)
                  .catch((e) => setCatalogError(String(e)));
              }}
            >
              重试读取筛选
            </Button>
          )}
          {!catalog && !catalogError && <p role="status">正在读取官方筛选数据…</p>}
          {catalog && (
            <>
              <form
                className="trade-search-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                <div className="trade-official-top">
                  <Input
                    aria-label="查找物品"
                    placeholder="查找物品或底材…"
                    list={`trade-find-${game}`}
                    value={itemSearch}
                    onChange={(e) => {
                      const value = e.target.value;
                      setItemSearch(value);
                      if (names.includes(value)) {
                        setName(value);
                        setType('');
                      } else {
                        setName('');
                        setType(value);
                      }
                    }}
                  />
                  <Select
                    aria-label="市集赛季"
                    value={league}
                    onChange={(e) => setLeague(e.target.value)}
                  >
                    {catalog.leagues.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.text || l.id}
                      </option>
                    ))}
                  </Select>
                  <Select
                    aria-label="交易状态"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    {(
                      catalog.filters.find((g) => g.id === 'status_filters')?.filters[0]?.option
                        ?.options || [
                        { id: 'online', text: '在线' },
                        { id: 'any', text: '全部' },
                      ]
                    ).map((o) => (
                      <option key={String(o.id)} value={String(o.id)}>
                        {o.text}
                      </option>
                    ))}
                  </Select>
                </div>
                <datalist id={`trade-find-${game}`}>
                  {[...new Set([...names, ...bases])]
                    .filter((value) => value.includes(itemSearch))
                    .slice(0, 60)
                    .map((value) => (
                      <option key={value} value={value} />
                    ))}
                </datalist>
                <div className="trade-quick-filters">
                  <Select
                    aria-label="装备类型"
                    value={values['type_filters.category']?.option ?? '__any'}
                    onChange={(e) =>
                      updateFilter('type_filters.category', { option: e.target.value })
                    }
                  >
                    <option value="__any">所有装备类型</option>
                    {quickCategory?.option?.options
                      .filter((o) => o.id != null)
                      .map((o) => (
                        <option key={String(o.id)} value={String(o.id)}>
                          {o.text}
                        </option>
                      ))}
                  </Select>
                  <RangeInputs
                    label="价格"
                    value={values['trade_filters.price'] || {}}
                    onChange={(value) => updateFilter('trade_filters.price', value)}
                  />
                  <Select
                    aria-label="价格币种"
                    value={values['trade_filters.price']?.option ?? '__any'}
                    onChange={(e) =>
                      updateFilter('trade_filters.price', { option: e.target.value })
                    }
                  >
                    <option value="__any">不限币种</option>
                    {quickPrice?.option?.options.map((o, index) => (
                      <option key={index} value={o.id == null ? '__null' : String(o.id)}>
                        {o.text}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="trade-search-actions trade-official-actions">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setName('');
                      setType('');
                      setItemSearch('');
                      setValues({});
                      setGroups([newGroup()]);
                      setTargetGroup(0);
                    }}
                  >
                    清除
                  </Button>
                  <Button type="submit" size="sm" disabled={loading || searching}>
                    {searching ? '查询中…' : '搜索'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-expanded={filtersOpen}
                    onClick={() => setFiltersOpen(!filtersOpen)}
                  >
                    <SlidersHorizontal size={13} /> {filtersOpen ? '收起筛选' : '高级筛选'}
                    {count ? ` · ${count}` : ''}
                  </Button>
                </div>
              </form>
              {!filtersOpen && activeAffixes.length > 0 && (
                <button className="trade-filter-summary" onClick={() => setFiltersOpen(true)}>
                  {activeAffixes.slice(0, 2).map((row) => row.label).join(' · ')}
                  {activeAffixes.length > 2 ? ` +${activeAffixes.length - 2}` : ''}
                </button>
              )}
              {filtersOpen && (
                <div className="trade-filters">
                  <div className="trade-stats-heading">
                    <strong>词缀条件</strong>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setGroups((old) => [...old, newGroup()]);
                        setTargetGroup(groups.length);
                      }}
                    >
                      <Plus size={13} />
                      条件组
                    </Button>
                  </div>
                  <div className="trade-stat-picker">
                    <Select
                      aria-label="词缀类型"
                      value={statCategory}
                      onChange={(e) => setStatCategory(e.target.value)}
                    >
                      <option value="">所有类型</option>
                      {catalog.stats.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.label}
                        </option>
                      ))}
                    </Select>
                    <Input
                      aria-label="搜索市集词缀"
                      placeholder="输入词缀，选择匹配项"
                      list={`trade-stats-${game}`}
                      value={statSearch}
                      onChange={(e) => setStatSearch(e.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!chosenStat}
                      onClick={() => {
                        if (!chosenStat) return;
                        setGroups((old) =>
                          old.map((g, index) =>
                            index === targetGroup
                              ? {
                                  ...g,
                                  rows: [
                                    ...g.rows,
                                    {
                                      key: nextKey++,
                                      id: chosenStat.id,
                                      label: chosenStat.text,
                                      enabled: true,
                                      min: '',
                                      max: '',
                                      weight: '1',
                                    },
                                  ],
                                }
                              : g,
                          ),
                        );
                        setStatSearch('');
                      }}
                    >
                      添加
                    </Button>
                  </div>
                  <datalist id={`trade-stats-${game}`}>
                    {statOptions.map((s) => (
                      <option key={s.id} value={s.label} />
                    ))}
                  </datalist>
                  <p className="trade-hint">匹配项最多显示 60 条，可按类型和文字缩小范围。</p>
                  {groups.map((group, index) => (
                    <section className="trade-stat-group" key={group.key}>
                      <div className="trade-stat-group-heading">
                        <label>
                          <input
                            type="radio"
                            name={`trade-target-${game}`}
                            checked={targetGroup === index}
                            onChange={() => setTargetGroup(index)}
                          />
                          添加到组 {index + 1}
                        </label>
                        <Select
                          aria-label={`条件组 ${index + 1} 匹配方式`}
                          value={group.type}
                          onChange={(e) => updateGroup(group.key, { type: e.target.value })}
                        >
                          {Object.entries(groupTypes).map(([id, label]) => (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          ))}
                        </Select>
                        {groups.length > 1 && (
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`删除条件组 ${index + 1}`}
                            onClick={() => {
                              setGroups((old) => old.filter((g) => g.key !== group.key));
                              setTargetGroup(0);
                            }}
                          >
                            <X size={14} />
                          </Button>
                        )}
                      </div>
                      {(group.type === 'count' || group.type === 'weight') && (
                        <RangeInputs
                          label={`条件组 ${index + 1}`}
                          value={group}
                          onChange={(value) => updateGroup(group.key, value)}
                        />
                      )}
                      {group.rows.map((row) => {
                        const update = (patch: Partial<typeof row>) =>
                          updateGroup(group.key, {
                            rows: group.rows.map((r) =>
                              r.key === row.key ? { ...r, ...patch } : r,
                            ),
                          });
                        const options = stats.find((s) => s.id === row.id)?.option?.options;
                        return (
                          <div className="trade-stat-row" key={row.key}>
                            <div>
                              <Switch
                                aria-label={`启用${row.label}`}
                                checked={row.enabled}
                                onCheckedChange={(enabled) => update({ enabled })}
                              />
                              <span>{plainText(row.label)}</span>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`删除${row.label}`}
                                onClick={() =>
                                  updateGroup(group.key, {
                                    rows: group.rows.filter((r) => r.key !== row.key),
                                  })
                                }
                              >
                                <X size={13} />
                              </Button>
                            </div>
                            <div>
                              <RangeInputs label={row.label} value={row} onChange={update} />
                              {options && (
                                <Select
                                  aria-label={`${row.label}选项`}
                                  value={row.option ?? '__any'}
                                  onChange={(e) => update({ option: e.target.value })}
                                >
                                  <option value="__any">任何</option>
                                  {options.map((o, i) => (
                                    <option key={i} value={o.id == null ? '__null' : String(o.id)}>
                                      {o.text}
                                    </option>
                                  ))}
                                </Select>
                              )}
                              {group.type === 'weight' && (
                                <Input
                                  type="number"
                                  step="any"
                                  aria-label={`${row.label}权重`}
                                  value={row.weight}
                                  onChange={(e) => update({ weight: e.target.value })}
                                  placeholder="权重"
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {!group.rows.length && <p className="trade-hint">从上方搜索并添加词缀。</p>}
                    </section>
                  ))}
                  <details className="trade-more-conditions">
                    <summary>更多物品条件</summary>
                    <Input
                      aria-label="搜索筛选条件"
                      placeholder="搜索条件名称"
                      value={filterSearch}
                      onChange={(e) => setFilterSearch(e.target.value)}
                    />
                    <Accordion type="multiple" defaultValue={[]}>
                    {catalog.filters
                      .filter((g) => g.id !== 'status_filters')
                      .map((group) => {
                        const filters = group.filters.filter(
                          (f) =>
                            !(
                              (group.id === 'type_filters' && f.id === 'category') ||
                              (group.id === 'trade_filters' && f.id === 'price')
                            ) &&
                            `${f.text} ${group.title} ${f.id}`
                              .toLowerCase()
                              .includes(filterSearch.toLowerCase()),
                        );
                        if (!filters.length) return null;
                        const content = (
                          <div className="trade-filter-fields">
                            {filters.map((filter) => {
                              const key = `${group.id}.${filter.id}`,
                                value = values[key] || {};
                              const update = (next: FilterValue) =>
                                setValues((old) => ({ ...old, [key]: next }));
                              return (
                                <div className="trade-filter-field" key={key}>
                                  <label htmlFor={`trade-${game}-${key}`}>
                                    {filter.text || filter.id}
                                  </label>
                                  <div>
                                    {filter.option && (
                                      <Select
                                        id={`trade-${game}-${key}`}
                                        aria-label={filter.text || filter.id}
                                        value={value.option ?? '__any'}
                                        onChange={(e) =>
                                          update({ ...value, option: e.target.value })
                                        }
                                      >
                                        <option value="__any">不限制</option>
                                        {filter.option.options.map((o, i) => (
                                          <option
                                            key={i}
                                            value={o.id == null ? '__null' : String(o.id)}
                                          >
                                            {o.text}
                                          </option>
                                        ))}
                                      </Select>
                                    )}
                                    {filter.input && (
                                      <Input
                                        id={`trade-${game}-${key}`}
                                        aria-label={filter.text || filter.id}
                                        placeholder={filter.input.placeholder}
                                        value={value.input || ''}
                                        onChange={(e) =>
                                          update({ ...value, input: e.target.value })
                                        }
                                      />
                                    )}
                                    {filter.minMax && (
                                      <RangeInputs
                                        label={filter.text || filter.id}
                                        value={value}
                                        onChange={update}
                                      />
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        );
                        return filterSearch ? (
                          <section key={group.id}>
                            <h4>{group.title || group.id}</h4>
                            {content}
                          </section>
                        ) : (
                          <AccordionItem key={group.id} value={group.id}>
                            <AccordionTrigger>
                              {group.title || group.id}
                              <span className="trade-count">{group.filters.length}</span>
                            </AccordionTrigger>
                            <AccordionContent>{content}</AccordionContent>
                          </AccordionItem>
                        );
                      })}
                    </Accordion>
                  </details>
                  <div className="trade-filter-actions">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setValues({});
                        setGroups([newGroup()]);
                        setTargetGroup(0);
                      }}
                    >
                      清空筛选
                    </Button>
                    <Button size="sm" disabled={loading || searching} onClick={() => void submit()}>
                      应用并搜索
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
          {login && (needsLogin || /登录|授权/.test(catalogError)) && (
            <Button size="sm" variant="outline" onClick={login.open}>
              {login.pending ? '查看授权窗口' : '官方账号授权'}
            </Button>
          )}
          {search && (
            <div className="trade-results-heading">
              <span>
                {search.total} 件结果 · 已加载 {listings.length}
              </span>
              <Select
                className="trade-result-sort"
                aria-label="市集价格排序"
                value={sort}
                disabled={loading || searching}
                onChange={(e) => {
                  const value = e.target.value;
                  setSort(value);
                  void submit(value);
                }}
              >
                <option value="asc">价格升序</option>
                <option value="desc">价格降序</option>
              </Select>
              <label>
                试穿部位
                <Select
                  aria-label="市集试穿部位"
                  value={slot}
                  onChange={(e) => onSlotChange(e.target.value)}
                >
                  {slots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </Select>
              </label>
              {officialResults && onOpenOfficial && search.count > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onOpenOfficial(officialResults)}
                >
                  官网结果
                </Button>
              )}
            </div>
          )}
          <div
            ref={resultsRef}
            className="trade-results"
            role="region"
            aria-label="装备搜索结果"
            aria-busy={loading || searching}
            tabIndex={0}
          >
            {listings.map((listing) => {
              const item = itemData({ ...listing.item, rarity: listing.item.frameType }),
                icon = safeImage(listing.item.icon),
                price = listing.price;
              return (
                <article
                  key={listing.id}
                  draggable={false}
                  onPointerDown={(event) => {
                    if (
                      event.button !== 0 ||
                      (event.target as HTMLElement).closest('button,input,select,a')
                    )
                      return;
                    event.preventDefault();
                    pointerDrag.current = {
                      id: listing.id,
                      x: event.clientX,
                      y: event.clientY,
                      active: false,
                      label: item.name,
                      icon,
                    };
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onPointerMove={(event) => {
                    const drag = pointerDrag.current;
                    if (!drag) return;
                    if (
                      !drag.active &&
                      Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6
                    )
                      return;
                    if (!drag.active) {
                      drag.active = true;
                      onDragging(true);
                    }
                    setDragGhost({
                      x: event.clientX,
                      y: event.clientY,
                      label: drag.label,
                      icon: drag.icon,
                    });
                    const target = document
                      .elementFromPoint(event.clientX, event.clientY)
                      ?.closest<HTMLElement>('[data-equipment-slot]');
                    if (dragTarget.current !== target) {
                      dragTarget.current?.removeAttribute('data-drag-over');
                      dragTarget.current = target || undefined;
                      if (target) target.dataset.dragOver = 'true';
                    }
                  }}
                  onPointerUp={(event) => finishDrag(event.clientX, event.clientY)}
                  onPointerCancel={() => finishDrag()}
                  onLostPointerCapture={() => {
                    if (pointerDrag.current) finishDrag();
                  }}
                  className={`trade-listing data-reveal rarity-${item.rarity.toLowerCase()} ${selectedId === listing.id ? 'is-previewed' : ''}`}
                  aria-label={`可拖拽装备：${item.name}`}
                >
                  <div className="trade-listing-art">
                    {icon && <img src={icon} alt="" draggable={false} />}
                    <GripVertical size={14} aria-hidden="true" />
                    <span>按住拖拽</span>
                  </div>
                  <div className="trade-listing-content">
                    <header>
                      <button
                        type="button"
                        className="trade-item-title"
                        onClick={(e) =>
                          setTip({
                            item,
                            point: { x: e.clientX, y: e.clientY },
                            trigger: e.currentTarget,
                          })
                        }
                      >
                        <strong>
                          {plainText(listing.item.name) || plainText(listing.item.typeLine)}
                        </strong>
                        <span>{plainText(listing.item.baseType || listing.item.typeLine)}</span>
                      </button>
                    </header>
                    {item.properties.length > 0 && (
                      <div className="trade-item-properties">
                        {item.properties.map((property, index) => (
                          <span key={index}>{property}</span>
                        ))}
                      </div>
                    )}
                    {item.requirements.length > 0 && (
                      <p className="trade-item-requirements">
                        需求：{item.requirements.join(' · ')}
                      </p>
                    )}
                    <div className="trade-item-mods">
                      {item.mods.map((group) => (
                        <div
                          key={group.label}
                          className={`trade-mod-group ${group.label === '工艺' ? 'is-crafted' : group.label === '基底词缀' ? 'is-implicit' : ''}`}
                        >
                          {group.lines.map((line, index) => (
                            <p key={index}>{line}</p>
                          ))}
                        </div>
                      ))}
                    </div>
                    <footer>
                      <span>
                        {item.corrupted ? '已腐化 · ' : ''}物品等级 {item.level || '—'} ·
                        拖到左侧直接穿戴
                      </span>
                    </footer>
                  </div>
                  <aside className="trade-listing-offer">
                    <span>售价</span>{' '}
                    <strong className="trade-price">
                      {price
                        ? `${price.amount} ${currencies[price.currency]?.text || price.currency}`
                        : '未标价'}
                    </strong>
                    {rate &&
                      league &&
                      league === catalog?.leagues[0]?.id &&
                      price &&
                      (price.currency === 'divine' ||
                        currencies[price.currency]?.text === '神圣石') && (
                        <small title={'国服当前赛季买一参考 · ' + fmtTime(rate.at)}>
                          ≈{' '}
                          {(price.amount * rate.price).toLocaleString('zh-CN', {
                            maximumFractionDigits: 2,
                          })}{' '}
                          {baseName(game === 'poe1' ? 'poe1' : 'poe2')}
                        </small>
                      )}
                    {listing.indexed && (
                      <small>
                        上架{' '}
                        {new Date(listing.indexed).toLocaleDateString('zh-CN', {
                          month: 'numeric',
                          day: 'numeric',
                        })}
                      </small>
                    )}{' '}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || !slot}
                      onClick={() => previewListing(listing.id, slot)}
                    >
                      预览替换
                    </Button>
                    {game === 'poe2' && search && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || !slot}
                        onClick={() => previewListing(listing.id, slot, true)}
                      >
                        <Plus size={13} />
                        加入清单
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy || !slot}
                      title={`试穿到${slots.find((entry) => entry.id === slot)?.label || '所选部位'}`}
                      onClick={() => onEquip(listing.id, slot)}
                    >
                      试穿
                    </Button>
                  </aside>
                </article>
              );
            })}
            {search?.count === 0 && (
              <p className="trade-empty">没有匹配装备，试试放宽价格或词缀条件。</p>
            )}
            {!search && !loading && (
              <p className="trade-empty">
                搜索后可预览替换，或直接在所选部位试穿。
              </p>
            )}
            {hasMore && (
              <div ref={endRef} className="trade-page-status" role="status">
                {error ? (
                  needsLogin ? (
                    '请先完成官方账号授权'
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => setError('')}>
                      加载失败，重试
                    </Button>
                  )
                ) : (
                  <>
                    <Loader2 size={14} aria-hidden="true" className="motion-safe:animate-spin" />
                    {retrying ? '稍后自动重试…' : offset ? '正在加载更多装备…' : '正在加载装备…'}
                  </>
                )}
              </div>
            )}
            {search && search.count > 0 && !hasMore && (
              <div className="trade-page-status" role="status">
                {listings.length ? '已显示本次搜索的全部可用装备' : '这些装备已下架，请重新搜索'}
              </div>
            )}
          </div>
          {manual && (
            <details className="trade-manual">
              <summary>手动粘贴装备</summary>
              {manual}
            </details>
          )}
          {dragGhost &&
            createPortal(
              <div className="trade-drag-preview" style={{ left: dragGhost.x, top: dragGhost.y }}>
                {dragGhost.icon && <img src={dragGhost.icon} alt="" />}
                <span>
                  {dragGhost.label}
                  <small>松开以穿戴并重算 DPS</small>
                </span>
              </div>,
              document.body,
            )}
          {tip && (
            <GameTip
              item
              title={tip.item.name}
              tone={Number(tip.item.rarity === 'Unique' ? 3 : 2)}
              point={tip.point}
              trigger={tip.trigger}
              onClose={() => setTip(undefined)}
            >
              <ItemTipContent item={tip.item} />
            </GameTip>
          )}
        </>
      )}
    </aside>
  );
}
