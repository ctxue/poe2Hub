import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  FolderOpen,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Tag,
} from 'lucide-react';
import { Button, Input } from '../../components/ui';
import { Card } from '../../components/ui/card';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover';
import { Select } from '../../components/ui/select';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { Switch } from '../../components/ui/switch';
import { command } from '../../lib/desktop';
import { toast } from '../../lib/message';
import { fmtTime, useRates } from '../currency/data';
import { tradeRequest, type TradeCatalog } from '../market/nativeTrade';
import { lookupBase } from './offers';
import {
  compileSource,
  invalidBlock,
  marketBlock,
  replaceMarket,
  standalone,
  useSource,
  type Source,
} from './filterSource';
import { FilterActions, FilterBar } from './FilterControls';
import { RuleEditor } from './RuleEditor';
import {
  beams,
  buildEntries,
  compareLabels,
  defaults,
  key,
  labelPlan,
  manualPrice,
  readSettings,
  rulePlan,
  tierNames,
  validTiers,
  type Directory,
  type Entry,
  type Scan,
  type Settings,
  type Style,
  type Unit,
} from './model';
import './loot.css';

type Change = (patch: Partial<Settings>) => void;
const tabs = [
  { value: 'prices', label: '物价补丁' },
  { value: 'filter', label: '掉落过滤' },
];
const units = [
  { value: 'auto', label: '自动' },
  { value: 'd', label: '神圣石' },
  { value: 'e', label: '崇高石' },
];
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
let lastScan: Scan | undefined;
let detecting: Promise<Scan> | undefined;
function detect() {
  return (detecting ??= command<Scan>('loot_prices', { action: 'scan' }).finally(() => {
    detecting = undefined;
  }));
}

function Styles({ s, change }: { s: Settings; change: Change }) {
  return (
    <Card className="loot-card">
      <div className="loot-bar">
        <strong>价值分档 · 崇高石</strong>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => change({ tiers: defaults.tiers, styles: defaults.styles, hide: false })}
        >
          <RotateCcw />
          重置
        </Button>
      </div>
      {s.styles.map((style, index) => {
        const title = tierNames[index];
        const edit = (patch: Partial<Style>) =>
          change({ styles: s.styles.map((t, i) => (i === index ? { ...t, ...patch } : t)) });
        return (
          <div className="loot-tier" key={title}>
            <span style={{ color: style.color }}>
              <i />
              {title}
            </span>
            {index === 3 ? (
              <small>低于 {s.tiers[2]} e</small>
            ) : (
              <label>
                ≥{' '}
                <Input
                  type="number"
                  aria-label={title + '最低价'}
                  value={s.tiers[index] || ''}
                  min={0.0001}
                  step="any"
                  onChange={(e) =>
                    change({
                      tiers: s.tiers.map((v, i) => (i === index ? Number(e.target.value) : v)),
                    })
                  }
                />
              </label>
            )}
            <Popover>
              <PopoverTrigger asChild>
                <Button size="icon" variant="ghost" aria-label={'编辑' + title + '样式'}>
                  <SlidersHorizontal />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="loot-pop" side="right" collisionPadding={12}>
                <strong>{title}掉落样式</strong>
                <label>
                  文字与边框
                  <Input
                    type="color"
                    value={style.color}
                    onChange={(e) => edit({ color: e.target.value })}
                  />
                </label>
                <label>
                  字号 {style.size}
                  <input
                    type="range"
                    min={18}
                    max={45}
                    value={style.size}
                    onChange={(e) => edit({ size: +e.target.value })}
                  />
                </label>
                <label>
                  光柱
                  <Select
                    value={style.effect}
                    onChange={(e) => edit({ effect: e.target.value as Style['effect'] })}
                  >
                    {Object.entries(beams).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  内置音效
                  <Select value={style.sound} onChange={(e) => edit({ sound: +e.target.value })}>
                    {Array.from({ length: 17 }, (_, i) => (
                      <option key={i} value={i}>
                        {i ? '音效 ' + i : '关闭'}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  小地图图标
                  <Switch checked={style.icon} onCheckedChange={(icon) => edit({ icon })} />
                </label>
              </PopoverContent>
            </Popover>
          </div>
        );
      })}
      {!validTiers(s.tiers) && <p className="loot-warning">三个门槛应从高到低排列，且都大于 0。</p>}
      <label className="loot-bar">
        隐藏低价单件
        <Switch checked={s.hide} onCheckedChange={(hide) => change({ hide })} />
      </label>
      <small>
        仅隐藏 65
        级及以上区域的低价单件。保留堆叠和崇高石。神圣石、镜子与辛格拉的发辫启用时按珍稀显示，即使缺少报价。
      </small>
    </Card>
  );
}

function BaseLookup({ name, choose }: { name: string; choose: (price: string) => void }) {
  const [catalog, setCatalog] = useState<TradeCatalog>();
  const [league, setLeague] = useState('');
  const [offers, setOffers] = useState<Awaited<ReturnType<typeof lookupBase>>>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function search(target = league) {
    request.current?.abort();
    const job = (request.current = new AbortController());
    setLoading(true);
    setError('');
    setOffers(undefined);
    try {
      const c = catalog ?? (await tradeRequest<TradeCatalog>('poe2', 'catalog'));
      if (job.signal.aborted) return;
      const id = target || c.leagues[0]?.id;
      if (!id) throw Error('市集没有返回可查询的赛季');
      setCatalog(c);
      setLeague(id);
      const results = await lookupBase(c, id, name, job.signal);
      if (!job.signal.aborted) setOffers(results);
    } catch (e) {
      if (!job.signal.aborted) setError(errorText(e));
    } finally {
      if (!job.signal.aborted) setLoading(false);
    }
  }
  return (
    <div className="loot-offers">
      <div className="loot-bar">
        {catalog && (
          <Select
            aria-label="底价查询赛季"
            value={league}
            disabled={loading}
            onChange={(e) => void search(e.target.value)}
          >
            {catalog.leagues.map((l) => (
              <option key={l.id} value={l.id}>
                {l.text || l.id}
              </option>
            ))}
          </Select>
        )}
        <Button size="sm" variant="outline" disabled={loading} onClick={() => void search()}>
          {loading ? <LoaderCircle className="motion-safe:animate-spin" /> : <Search />}市集查价
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {offers && <p role="status">{offers.message}</p>}
      {offers?.grouped.map((o) => (
        <div className="loot-bar" key={o.sample}>
          <p>
            {o.count} 件 · {o.low === o.high ? o.low : o.low + ' – ' + o.high}
          </p>
          <Button variant="secondary" size="sm" onClick={() => choose(o.sample)}>
            用 {o.sample}
          </Button>
        </div>
      ))}
    </div>
  );
}

function GearPrice({ item, set }: { item: Entry; set: (price: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(item.price);
  const price = manualPrice(text);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setText(item.price);
      }}
    >
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline">
          {item.price || '标价'}
          <ChevronRight />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="loot-pop" align="end">
        <strong>{item.cn}</strong>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (price) {
              set(price);
              setOpen(false);
            }
          }}
        >
          <Input
            aria-label="底子参考价"
            placeholder="例如 0.8d 或 25e"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <p>{price ? item.cn + '(' + price + ')' : '输入正数，可带 d 或 e，默认按神圣石计。'}</p>
          <div className="loot-bar">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!item.price}
              onClick={() => {
                set('');
                setOpen(false);
              }}
            >
              清除
            </Button>
            <Button size="sm" disabled={!price}>
              <Check />
              确认
            </Button>
          </div>
        </form>
        <BaseLookup name={item.cn} choose={setText} />
      </PopoverContent>
    </Popover>
  );
}

export function Listing({
  list,
  filter,
  s,
  change,
  loading,
  applied,
}: {
  list: Entry[];
  filter: boolean;
  s: Settings;
  change: Change;
  loading: boolean;
  applied?: Record<string, string> | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(720);
  const [block, setBlock] = useState(0);
  useEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(() => setHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const rowHeight = 46;
  const visible = Math.ceil(height / rowHeight) + 18;
  const first = Math.max(0, Math.min(block * 5 - 7, list.length - visible));
  const shown = list.slice(first, first + visible);
  return (
    <div
      ref={ref}
      className="loot-scroll"
      onScroll={(e) => setBlock(Math.floor(e.currentTarget.scrollTop / (5 * rowHeight)))}
    >
      <div className="loot-line loot-columns">
        <span>物品</span>
        <span>{filter ? '折合崇高' : applied ? '游戏内 → 本次' : '单价'}</span>
        <span>{filter ? '掉落样式' : '名称预览'}</span>
        <span>操作</span>
      </div>
      <div style={{ height: first * rowHeight }} />
      {shown.map((item) => {
        const gear = item.category === '装备底子';
        const reason = filter && item.tier < 0 && !item.reason ? '缺少可靠汇率' : item.reason;
        const style = filter && item.tier >= 0 ? s.styles[item.tier] : null;
        const previous = applied && Object.hasOwn(applied, item.en) ? applied[item.en] : '';
        const next = item.enabled && !reason ? item.price : '';
        return (
          <div className="loot-line" key={item.category + '/' + item.en + '/' + item.cn}>
            <div className="loot-item">
              {item.icon && /^https:\/\/cdn\.poe2?db\.tw\//.test(item.icon) ? (
                <img width={26} height={26} referrerPolicy="no-referrer" src={item.icon} alt="" />
              ) : (
                <Tag size={17} />
              )}
              <div>
                <strong title={item.en}>{item.cn}</strong>
                <small>
                  {gear ? item.en : item.category + (item.at ? ' · ' + item.at.slice(5, 16) : '')}
                </small>
              </div>
            </div>
            <span
              className="loot-price"
              title={
                applied && previous !== next
                  ? '游戏内 ' + (previous || '无价签') + ' → 本次 ' + (next || '移除价签')
                  : undefined
              }
            >
              {applied && previous !== next ? (
                <>
                  <small>{previous || '无'} → </small>
                  <b className={next ? 'loot-ok' : 'loot-warning'}>{next || '移除'}</b>
                </>
              ) : filter && item.ex !== null ? (
                Number(item.ex.toFixed(3)) + 'e'
              ) : (
                (applied ? next : item.price) || '—'
              )}
            </span>
            <div className="loot-sample">
              {reason ? (
                <small>{reason}</small>
              ) : !item.enabled ? (
                <small>{gear ? '未标价' : filter ? '沿用底稿' : '不标价'}</small>
              ) : style ? (
                <span
                  style={{ color: style.color, fontSize: style.size * 0.42 }}
                  title={tierNames[item.tier]}
                >
                  {item.cn}
                  {item.hide ? ' · 单件隐藏' : ''}
                </span>
              ) : (
                <strong>
                  {item.cn}
                  <b>({item.price})</b>
                </strong>
              )}
            </div>
            {gear ? (
              <GearPrice
                item={item}
                set={(price) => {
                  const gear = { ...s.gear };
                  if (price) gear[item.en] = price;
                  else delete gear[item.en];
                  change({ gear });
                }}
              />
            ) : (
              <Switch
                checked={!reason && item.enabled}
                disabled={!!reason}
                aria-label={item.cn + (filter ? '过滤' : '标价')}
                onCheckedChange={(on) => {
                  const field = filter ? 'filterExcluded' : 'excluded';
                  change({
                    [field]: on ? s[field].filter((n) => n !== item.en) : [...s[field], item.en],
                  });
                }}
              />
            )}
          </div>
        );
      })}
      <div style={{ height: (list.length - first - shown.length) * rowHeight }} />
      {!list.length && (
        <div className="loot-empty" role="status">
          {loading ? (
            <>
              <LoaderCircle className="motion-safe:animate-spin" size={16} />
              正在读取行情…
            </>
          ) : (
            '没有符合条件的物品'
          )}
        </div>
      )}
    </div>
  );
}

export default function Loot() {
  const { data, loading, quoteError, refresh, minutes } = useRates('poe2');
  const [s, setSettings] = useState(readSettings);
  const [mode, setMode] = useState('prices');
  const filter = mode === 'filter';
  const [scan, setScan] = useState(lastScan);
  const [folder, setFolder] = useState<Directory>();
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState('scan');
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [activeOnly, setActiveOnly] = useState(false);
  const [changesOnly, setChangesOnly] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [version, reload] = useState(0);
  const [panel, setPanel] = useState('source');
  const showEditor = filter && panel === 'source';
  const needsRules = filter && (!s.base || panel === 'market');
  const change: Change = (patch) => setSettings((old) => ({ ...old, ...patch }));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let alive = true;
    // Recheck on entry, keeping the previous catalog usable during the read.
    // The launcher may have updated the index since the last visit.
    void detect()
      .then((result) => {
        if (alive) {
          lastScan = result;
          setScan(result);
        }
      })
      .catch((e) => {
        if (alive) {
          lastScan = undefined;
          setScan(undefined);
          setFailure(errorText(e));
        }
      })
      .finally(() => {
        if (alive) setBusy('');
      });
    void command<Directory>('loot_filter', { action: 'list' })
      .then((d) => {
        if (alive) setFolder(d);
      })
      .catch((e) => {
        if (alive) toast.error(errorText(e));
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!validTiers(s.tiers)) return;
    try {
      localStorage.setItem(key, JSON.stringify(s));
    } catch {
      toast.warning('当前设置仅在本次页面停留期间有效');
    }
  }, [s]);
  const { quotes, gear, rate } = useMemo(
    () => buildEntries(data?.items ?? [], scan, s, Math.max(now, data?.updated ?? 0), filter),
    [data?.items, data?.updated, scan, s, now, filter],
  );
  const categories = [...new Set(quotes.map((i) => i.category))];
  const labels = useMemo(
    () => (filter ? [] : labelPlan([...quotes, ...gear])),
    [quotes, gear, filter],
  );
  const rules = useMemo(() => (needsRules ? rulePlan(quotes, s) : []), [needsRules, quotes, s]);
  // Debounce tier edits and ignore out-of-order replies.
  const request = useMemo(() => JSON.stringify(rules), [rules]);
  const [rendered, setRendered] = useState<{ key: string; text: string; error?: string }>();
  const waiting = loading || busy === 'scan';
  useEffect(() => {
    if (!needsRules || waiting || request === '[]' || quoteError) return;
    let active = true;
    const timer = setTimeout(() => {
      void command<string>('loot_filter_preview', { rules: JSON.parse(request) })
        .then((text) => {
          if (active) setRendered({ key: request, text });
        })
        .catch((e) => {
          if (active) setRendered({ key: request, text: '', error: errorText(e) });
        });
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [needsRules, request, waiting, quoteError]);
  const market =
    !needsRules || waiting
      ? undefined
      : !rules.length || quoteError
        ? ''
        : rendered?.key === request
          ? rendered.text
          : undefined;
  const marketError = rendered?.key === request ? rendered.error : undefined;
  const editor = useSource(filter ? s.base : null, version, market);
  const { draft } = editor;
  const invalid = draft ? invalidBlock(draft) : -1;
  const marketCount = useMemo(
    () => draft?.blocks.filter((b, i) => marketBlock(draft.edits.get(i) ?? b)).length ?? 0,
    [draft],
  );
  const names = useMemo(() => {
    const result = new Map<string, string>();
    if (filter) {
      for (const i of quotes) if (i.en && i.cn) result.set(i.en, i.cn);
      for (const i of scan?.items ?? []) result.set(i.en, i.cn);
    }
    return result;
  }, [scan, filter, quotes]);
  const applied = !filter && data && !quoteError ? scan?.applied : undefined;
  const diff = useMemo(() => (applied ? compareLabels(applied, labels) : null), [applied, labels]);
  const unchanged = diff?.names.size === 0;
  const comparing = changesOnly && !!diff;
  const term = query.trim().toLowerCase();
  const gearView = category === 'gear';
  const all = comparing
    ? [...quotes, ...gear].filter((i) => diff.names.has(i.en))
    : gearView
      ? gear
      : quotes.filter((i) => !category || i.category === category);
  const list = all.filter(
    (i) =>
      (!activeOnly || (i.enabled && !i.reason && (!filter || i.tier >= 0))) &&
      (!term || i.cn.includes(term) || i.en?.toLowerCase().includes(term)),
  );
  const count = labels.length;
  const samples = list.filter((i) => i.enabled && !i.reason && (filter ? i.tier >= 0 : i.price));
  const pick = ['Orb of Annulment', 'Chaos Orb', 'Perfect Exalted Orb'].map((n) =>
    samples.find((i) => i.en === n),
  );
  const preview = [...new Set([...pick, ...samples].filter((i): i is Entry => !!i))].slice(0, 3);
  const missing = filter && !!s.base && !folder?.bases.includes(s.base);
  const ready = !!scan && !scan.warning;
  function resetList() {
    setCategory('');
    setActiveOnly(false);
    setQuery('');
    setChangesOnly(false);
  }
  function selectBase(base: string) {
    change({ base });
    setPanel('source');
    resetList();
  }
  function applyMarket(text: string) {
    if (!draft || invalid >= 0) return;
    try {
      editor.update(replaceMarket(draft, text));
      setPanel('source');
      resetList();
      toast.success(text ? '已套用行情分档，可继续编辑规则' : '已移除行情规则');
    } catch (e) {
      toast.error(errorText(e));
    }
  }
  async function operate(action: string, filename?: string) {
    if (busy) return;
    setBusy(action);
    try {
      if (filter) {
        let imported: Source | null = null;
        if (action === 'import') {
          imported = await command<Source | null>('loot_filter_source', {});
          if (!imported) return;
        }
        const writing = action === 'save' || action === 'update';
        const d = await command<Directory>('loot_filter', {
          action: imported ? 'list' : action,
          base: s.base,
          filename,
          revision: draft?.source.revision,
          edit:
            writing && draft
              ? { text: compileSource(draft), revision: draft.source.revision }
              : undefined,
        });
        setFolder(d);
        if (imported) selectBase(imported.name);
        if (action === 'list' || imported) reload((v) => v + 1);
        if ((writing || action === 'restore') && filename) {
          if (action !== 'save' || !s.base) editor.discard();
          if (action === 'save') selectBase(filename);
          reload((v) => v + 1);
          toast.success(
            (action === 'save'
              ? '已生成并打开 '
              : action === 'update'
                ? '已备份并保存 '
                : '已还原 ') + filename,
            {
              description: '请在游戏设置中选择并重新加载 ' + filename.slice(0, -7) + '。',
            },
          );
        }
      } else {
        const result = await command<Scan | null>('loot_prices', {
          action,
          revision: scan?.revision,
          labels: action === 'apply' ? labels : undefined,
        });
        if (!result) return;
        lastScan = result;
        setScan(result);
        setFailure('');

        if (action === 'apply' || action === 'restore') {
          resetList();
          toast.success(
            action === 'apply'
              ? '已添加 ' + labels.length + ' 个物品价签，下次启动游戏生效'
              : '已还原游戏原始索引',
          );
        }
      }
    } catch (e) {
      if (!filter) {
        setFailure(errorText(e));
        if (action === 'scan') {
          lastScan = undefined;
          setScan(undefined);
        }
      }
      toast.error(errorText(e));
    } finally {
      setBusy('');
    }
  }
  return (
    <section className="loot" aria-label="掉落过滤与物价">
      <header className="loot-bar">
        <SegmentedControl
          label="过滤功能"
          value={mode}
          options={tabs}
          onValueChange={(v) => {
            setMode(v);
            resetList();
          }}
        />
        {showEditor ? (
          <FilterActions
            key={s.base}
            base={s.base}
            folder={folder}
            busy={busy}
            run={operate}
            draft={draft}
            invalid={invalid}
            custom={s.outputNames?.[s.base] ?? ''}
            onName={(value) => change({ outputNames: { ...s.outputNames, [s.base]: value } })}
            undo={editor.previous ? editor.undo : undefined}
          />
        ) : (
          <div className="loot-actions">
            <small>国服 · 当前赛季{data ? '　同步于 ' + fmtTime(data.updated) : ''}</small>
            <Button size="sm" variant="outline" disabled={loading} onClick={refresh}>
              <RefreshCw className={loading ? 'motion-safe:animate-spin' : ''} />
              刷新行情
            </Button>
            {filter ? (
              <Button
                size="sm"
                disabled={!!busy || !market || !draft || invalid >= 0}
                onClick={() => market && applyMarket(market)}
              >
                <Check />
                套用到规则 · {rules.length}
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={!!busy || !ready || !count || loading || !!quoteError || unchanged}
                onClick={() => void operate('apply')}
              >
                {busy ? (
                  <LoaderCircle className="motion-safe:animate-spin" />
                ) : unchanged ? (
                  <Check />
                ) : null}
                {busy === 'scan'
                  ? '检测游戏中'
                  : busy
                    ? '处理中…'
                    : unchanged
                      ? '价签已同步'
                      : (scan?.installed ? '更新价签' : '应用价签') + ' · ' + count}
              </Button>
            )}
          </div>
        )}
      </header>
      {filter && (
        <FilterBar
          base={s.base}
          folder={folder}
          busy={busy}
          run={operate}
          panel={panel}
          setPanel={(v) => {
            setPanel(v);
            resetList();
          }}
          choose={selectBase}
        />
      )}
      {!showEditor && (quoteError || (filter ? marketError : failure || scan?.warning)) && (
        <div className="loot-warning" role="alert">
          {[quoteError, filter ? marketError : failure || scan?.warning]
            .filter(Boolean)
            .join(' · ')}
        </div>
      )}
      {showEditor ? (
        draft ? (
          <RuleEditor
            key={draft.source.name}
            draft={draft}
            update={editor.update}
            invalid={invalid}
            names={names}
            busy={!!busy}
            marketCount={marketCount}
            openMarket={() => {
              setPanel('market');
              resetList();
            }}
          />
        ) : (
          <div className="loot-empty" role="status">
            {editor.error ||
              (missing && folder ? (
                '底稿已移走，请重新选择。'
              ) : (
                <>
                  <LoaderCircle size={16} className="motion-safe:animate-spin" />
                  {s.base ? '读取底稿规则…' : '准备独立规则…'}
                  {!s.base && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => editor.update({ ...standalone(''), structural: true })}
                    >
                      从空白开始
                    </Button>
                  )}
                </>
              ))}
            {editor.error && editor.hasDraft && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  editor.discard();
                  reload((v) => v + 1);
                }}
              >
                放弃旧编辑并重读
              </Button>
            )}
          </div>
        )
      ) : (
        <div className="loot-body">
          <div className="loot-config">
            {filter ? (
              <>
                <Styles s={s} change={change} />
                <Card className="loot-card">
                  <strong>套用行情分档</strong>
                  <small>
                    初次套用时，行情规则排在原底稿前。可调整顺序和样式，保存后在游戏中重载。
                  </small>
                  {marketCount > 0 && (
                    <>
                      <small className="loot-warning">
                        重新套用会替换现有 {marketCount}{' '}
                        条行情规则及其修改。排在行情前的自定义规则仍优先匹配。
                      </small>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={
                          !!busy || !draft || invalid >= 0 || draft.blocks.length === marketCount
                        }
                        onClick={() => applyMarket('')}
                      >
                        移除行情规则
                      </Button>
                    </>
                  )}
                  {invalid >= 0 && (
                    <small className="loot-warning">请先修正第 {invalid + 1} 条规则。</small>
                  )}
                </Card>
                <p>
                  使用第三方过滤器时请关闭 WeGame
                  助手的「物品掉落过滤」。数字价签需单独应用物价补丁。
                </p>
              </>
            ) : (
              <>
                <Card className="loot-card">
                  <div className="loot-bar">
                    <strong>国服客户端</strong>
                    <small className={scan?.warning ? 'loot-warning' : scan ? 'loot-ok' : ''}>
                      {busy === 'scan'
                        ? '正在检测…'
                        : !scan
                          ? '未连接'
                          : scan.warning
                            ? '需要还原'
                            : scan.installed
                              ? '已应用 ' + Object.keys(scan.applied ?? {}).length + ' 项'
                              : '已识别'}
                    </small>
                  </div>
                  <small className="loot-path" title={scan?.path}>
                    {scan?.path || '选择含 PathOfExile_x64.exe 的 WeGame 游戏目录。'}
                  </small>
                  <div className="loot-actions">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!!busy}
                      onClick={() => void operate('pick')}
                    >
                      <FolderOpen />
                      选择目录
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!!busy}
                      onClick={() => void operate('scan')}
                    >
                      <RefreshCw />
                      重新检测
                    </Button>
                  </div>
                  {scan?.installed && (
                    <>
                      {diff && (
                        <div className="loot-diff">
                          <div className="loot-bar">
                            <strong>本次变更</strong>
                            <Button
                              variant={comparing ? 'secondary' : 'ghost'}
                              size="sm"
                              aria-pressed={comparing}
                              disabled={!comparing && !diff.names.size}
                              onClick={() => {
                                resetList();
                                setChangesOnly(!comparing);
                              }}
                            >
                              {comparing ? '返回全部' : '查看变更'} <ChevronRight />
                            </Button>
                          </div>
                          <div className="loot-bar">
                            <span>新增 {diff.added}</span>
                            <span>改价 {diff.changed}</span>
                            <span className={diff.removed ? 'loot-warning' : ''}>
                              移除 {diff.removed}
                            </span>
                          </div>
                          {diff.removed > 0 && (
                            <small>
                              重新应用后，停用、低于门槛或缺少有效报价的物品会恢复原名。
                            </small>
                          )}
                        </div>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!!busy}
                        onClick={() => void operate('restore')}
                      >
                        <RotateCcw />
                        还原物价补丁
                      </Button>
                    </>
                  )}
                </Card>
                <Card className="loot-card">
                  <strong>价签显示</strong>
                  <SegmentedControl
                    label="价签计价单位"
                    options={units}
                    value={s.unit}
                    onValueChange={(unit) => change({ unit: unit as Unit })}
                  />
                  <small>
                    自动模式下，达到 0.1 神圣石显示 d，其余显示 e。
                    {rate ? '1d ≈ ' + rate + 'e。' : '汇率暂不可用，保留原始单位。'}
                  </small>
                  <label className="loot-bar">
                    最低单价（e）
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      value={s.min || ''}
                      placeholder="不限"
                      onChange={(e) => change({ min: Math.max(0, +e.target.value) })}
                    />
                  </label>
                  <small>
                    通货按国服买一价计算，跳过异常和超过 6
                    小时的报价。装备可查市集或手填底价，所有同底材物品共用，不含词缀估值。
                  </small>
                </Card>
                <div className="loot-note">
                  <ShieldAlert size={16} />
                  <div>
                    <strong>应用前请退出游戏和 WeGame</strong>
                    <p>
                      补丁会备份并替换游戏资源索引，可能导致游戏异常或账号处罚。游戏更新前请先还原。
                    </p>
                    <p>价签使用应用时的单价，行情刷新后需重新应用。请使用游戏的简体中文物品名。</p>
                  </div>
                </div>
              </>
            )}
          </div>
          <div className="loot-work">
            <div className="loot-preview" aria-label="掉落预览">
              <small>{filter ? '样式预览' : '价签预览'}</small>
              {preview.map((i) => {
                const style = filter ? s.styles[i.tier] : null;
                return (
                  <span
                    key={i.en}
                    style={style ? { color: style.color, fontSize: style.size * 0.48 } : undefined}
                  >
                    {i.cn}
                    {!style && <b>({i.price})</b>}
                  </span>
                );
              })}
              {!preview.length && (
                <small>
                  {gearView
                    ? '填写底价后预览名称'
                    : loading
                      ? '正在读取国服报价…'
                      : '没有可展示的价签'}
                </small>
              )}
            </div>
            <div className="loot-search">
              <label>
                <Search size={14} />
                <Input
                  aria-label="查找物品"
                  placeholder="搜索中文或英文名"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              {!comparing && (
                <Select
                  aria-label="物品类别"
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value);
                    setActiveOnly(false);
                    setQuery('');
                  }}
                >
                  <option value="">全部行情</option>
                  {!filter && (
                    <option value="gear" disabled={!scan}>
                      装备底价
                    </option>
                  )}
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              )}
              {comparing ? (
                <Button size="sm" variant="secondary" onClick={resetList}>
                  仅变更 <span aria-hidden>×</span>
                </Button>
              ) : (
                !filter && (
                  <Button
                    size="sm"
                    variant={gearView ? 'secondary' : 'ghost'}
                    aria-pressed={gearView}
                    disabled={!scan}
                    onClick={() => {
                      setCategory(gearView ? '' : 'gear');
                      setActiveOnly(false);
                      setQuery('');
                    }}
                  >
                    {gearView ? '返回行情' : '装备底价'}
                  </Button>
                )
              )}
              <small>{list.length} 项</small>
              <label>
                只看启用
                <Switch checked={activeOnly} onCheckedChange={setActiveOnly} />
              </label>
            </div>
            <Listing
              key={[mode, query, category, activeOnly, comparing].join('|')}
              list={list}
              filter={filter}
              s={s}
              change={change}
              loading={loading}
              applied={applied}
            />
            <footer>
              poecurrency.top · OCR 买一价仅供参考，每 {minutes}{' '}
              分钟刷新。搜索与分类仅影响列表，套用时包含全部启用项。
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}
