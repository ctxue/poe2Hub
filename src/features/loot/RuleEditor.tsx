import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Copy,
  Eye,
  EyeOff,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Button, Input } from '../../components/ui';
import { Badge } from '../../components/ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover';
import { Select } from '../../components/ui/select';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { Textarea } from '../../components/ui/textarea';
import { beams } from './model';
import {
  arrange,
  editedDraft,
  getField,
  marketBlock,
  newRule,
  rgb,
  setField,
  recolor,
  standalone,
  type RuleAction,
  type Draft,
  type Block,
} from './filterSource';

const effects = { ...beams, Pink: '粉色', Brown: '棕色', Grey: '灰色' };
const colors = [
  ['SetTextColor', '文字', '#eeeeee'],
  ['SetBorderColor', '边框', '#ffffff'],
  ['SetBackgroundColor', '背景', '#141418'],
] as const;
const commands: Record<string, string> = {
  Show: '显示',
  Hide: '隐藏',
  Minimal: '简略',
  Import: '引用',
};
const actions = [
  { value: 'Show', label: '显示' },
  { value: 'Hide', label: '隐藏' },
];
const rarityOptions: Record<string, string> = {
  Normal: '普通',
  Magic: '魔法',
  Rare: '稀有',
  Unique: '传奇',
};
type Catalog = Map<string, string>;
const rowHeight = 64;

function Kind({ kind }: { kind: string }) {
  return (
    <Badge variant="outline" className="loot-kind" data-kind={kind}>
      {kind === 'Show' ? <Eye /> : kind === 'Hide' ? <EyeOff /> : null}
      {commands[kind] ?? '编辑中'}
    </Badge>
  );
}

function NewRule({
  names,
  insert,
  disabled,
}: {
  names: Catalog;
  insert: (text: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [kind, setKind] = useState('Show');
  const [rarity, setRarity] = useState('');
  const [level, setLevel] = useState('');
  const [error, setError] = useState('');
  const options = useMemo(() => {
    if (!term.trim()) return [];
    const q = term.trim().toLowerCase();
    return [...names]
      .filter(([en, cn]) => en.toLowerCase().includes(q) || cn.includes(q))
      .slice(0, 5);
  }, [names, term]);
  function save() {
    const text = term.trim();
    const matches = [...names].filter(
      ([en, cn]) => cn === text || en.toLowerCase() === text.toLowerCase(),
    );
    if (text && (matches.length > 1 || (!matches.length && /[^\x00-\x7F]/.test(text)))) {
      setError('请从列表选择准确的物品，或填写英文底材名。');
      return;
    }
    try {
      insert(newRule(kind === 'Hide' ? 'Hide' : 'Show', matches[0]?.[0] ?? text, rarity, level));
      setOpen(false);
    } catch (e) {
      setError(String((e as Error).message));
    }
  }
  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (v) {
          setTerm('');
          setRarity('');
          setLevel('');
          setKind('Show');
          setError('');
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button size="sm" variant="secondary" disabled={disabled}>
          <Plus />
          新建规则
        </Button>
      </PopoverTrigger>
      <PopoverContent className="loot-pop loot-confirm" align="end" collisionPadding={12}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          onChange={() => setError('')}
        >
          <div className="loot-bar">
            <strong>新建规则</strong>
            <SegmentedControl
              label="新规则动作"
              value={kind}
              options={actions}
              onValueChange={setKind}
            />
          </div>
          <div>物品名称</div>
          <Input
            aria-label="匹配物品名称"
            value={term}
            placeholder="搜索中文名，或填写英文底材名"
            onChange={(e) => setTerm(e.target.value)}
          />
          {!!options.length && options[0][0] !== term && (
            <div className="loot-matches">
              {options.map(([en, cn]) => (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  key={en}
                  onClick={() => {
                    setTerm(en);
                    setError('');
                  }}
                >
                  <span>{cn}</span>
                  <small>{en}</small>
                </Button>
              ))}
            </div>
          )}
          <label>
            稀有度
            <Select
              aria-label="新规则稀有度"
              value={rarity}
              onChange={(e) => {
                setRarity(e.target.value);
                setError('');
              }}
            >
              <option value="">不限</option>
              {Object.entries(rarityOptions).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </Select>
          </label>
          <label>
            最低物品等级
            <Input
              type="number"
              min={1}
              max={99}
              placeholder="不限"
              value={level}
              onChange={(e) => setLevel(e.target.value)}
            />
          </label>
          {error && (
            <p role="alert" className="loot-warning">
              {error}
            </p>
          )}
          <p>至少填写一个条件。多项条件需同时满足，新规则排在选中规则之前。</p>
          <Button size="sm">插入规则</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function summary(b: Block, names: Catalog) {
  const base = b.raw.match(/^\s*BaseType\s+(?:==?\s*)?"([^"]+)"\s*$/im)?.[1];
  const auto = marketBlock(b);
  const parts = b.title.split(/\s+-\s+/);
  const label =
    base && (auto || b.title.startsWith('BaseType')) ? names.get(base) || base : parts.at(-1);
  const path = parts.slice(0, -1).join(' / ');
  return { label: label || '编辑中', path, base, auto };
}

function rgba(raw: string, fallback: string) {
  const hex = rgb(raw);
  if (!hex) return fallback;
  const alpha = Number(raw.split(/\s+/)[3] ?? 255);
  return hex + Math.max(0, Math.min(255, alpha)).toString(16).padStart(2, '0');
}

function StyleFields({
  item,
  label,
  edit,
}: {
  item: Block;
  label: string;
  edit: (text: string) => void;
}) {
  const { raw, kind } = item;
  const size = getField(raw, 'SetFontSize');
  const effect = getField(raw, 'PlayEffect').split(/\s+/);
  const sound = getField(raw, 'PlayAlertSound').split(/\s+/);
  const hasCustom = /^\s*(?:CustomAlertSound(?:Optional)?|PlayAlertSoundPositional)\b/im.test(raw);
  const soundId = sound[0] || '';
  const extraSound = !!soundId && !/^(?:[1-9]|1[0-6])$/.test(soundId);
  return (
    <>
      <div className="loot-rule-preview" data-hidden={kind === 'Hide'}>
        <small>{kind === 'Hide' ? '隐藏掉落 · 仅预览样式' : '掉落预览'}</small>
        <span
          style={{
            color: rgba(getField(raw, 'SetTextColor'), '#eeeeee'),
            background: rgba(getField(raw, 'SetBackgroundColor'), '#141418'),
            borderColor: rgba(getField(raw, 'SetBorderColor'), 'transparent'),
            fontSize: Math.min(45, Math.max(18, Number(size) || 32)) * 0.53,
          }}
        >
          {label}
        </span>
      </div>
      <div className="loot-rule-fields">
        <label>
          动作
          <SegmentedControl
            label="掉落动作"
            value={kind}
            options={
              kind === 'Minimal' ? [...actions, { value: 'Minimal', label: '简略' }] : actions
            }
            onValueChange={(v) => edit(raw.replace(/^([ \t]*)(Show|Hide|Minimal)\b/i, '$1' + v))}
          />
        </label>
        <label>
          光柱
          <Select
            aria-label="规则光柱"
            value={effect[0] || 'None'}
            onChange={(e) =>
              edit(
                setField(
                  raw,
                  'PlayEffect',
                  e.target.value === 'None' ? '' : [e.target.value, ...effect.slice(1)].join(' '),
                ),
              )
            }
          >
            {Object.entries(effects).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <label title={hasCustom ? '可在规则原文修改自定义音效及路径' : undefined}>
          提示音
          <Select
            aria-label="规则音效"
            disabled={hasCustom}
            value={hasCustom ? 'custom' : soundId}
            onChange={(e) =>
              edit(
                setField(
                  raw,
                  'PlayAlertSound',
                  e.target.value ? e.target.value + ' ' + (sound[1] || '150') : '',
                ),
              )
            }
          >
            {hasCustom && <option value="custom">自定义音效</option>}
            {extraSound && <option value={soundId}>{soundId}</option>}
            <option value="">未设置</option>
            {Array.from({ length: 16 }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                音效 {i + 1}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <label className="loot-font">
        字号
        <input
          type="range"
          aria-label="规则字号"
          min={18}
          max={45}
          value={Number(size) || 32}
          onChange={(e) => edit(setField(raw, 'SetFontSize', e.target.value))}
        />
        <span>{size || '默认'}</span>
      </label>
      <div className="loot-rule-fields">
        {colors.map(([field, title, fallback]) => {
          const value = rgb(getField(raw, field));
          return (
            <label key={field}>
              {title}
              <span className="loot-swatch">
                <i style={{ background: value || fallback }} />
                {value.toUpperCase() || '默认'}
                <Input
                  aria-label={'规则' + title + '颜色'}
                  type="color"
                  value={value || fallback}
                  onChange={(e) => edit(recolor(raw, field, e.target.value))}
                />
              </span>
            </label>
          );
        })}
      </div>
    </>
  );
}

export function RuleEditor({
  draft,
  update,
  invalid,
  names,
  busy,
  marketCount,
  openMarket,
}: {
  draft: Draft;
  update: (next: Draft) => void;
  invalid: number;
  names: Catalog;
  busy: boolean;
  marketCount: number;
  openMarket: () => void;
}) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState('');
  const [selected, setSelected] = useState(-1);
  const [offset, setOffset] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const pendingScroll = useRef<number | null>(null);
  const blocks = useMemo(
    () =>
      draft.blocks.map((block, i) => {
        const item = draft.edits.get(i) ?? block;
        return {
          index: i,
          item,
          changed: !!block.added || draft.edits.has(i),
          ...summary(item, names),
        };
      }),
    [draft, names],
  );
  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return blocks.filter(
      ({ item, index, label, auto, changed }) =>
        index === selected ||
        ((!mode || (mode === 'edited' ? changed : mode === 'market' ? auto : item.kind === mode)) &&
          (!term ||
            label.toLowerCase().includes(term) ||
            item.raw.toLowerCase().includes(term) ||
            draft.blocks[index].raw.toLowerCase().includes(term))),
    );
  }, [blocks, draft, mode, query, selected]);
  const index = rows.some((row) => row.index === selected) ? selected : rows[0]?.index;
  const current = blocks[index];
  const item = current?.item;
  const original = draft.blocks[index];
  const first = Math.max(0, Math.min(offset - 6, rows.length - 56));
  const visible = rows.slice(first, first + 56);
  function edit(value: string) {
    setSelected(mode === 'edited' && !original.added && value === original.raw ? -1 : index);
    update(editedDraft(draft, index, value));
  }
  function search(q: string, filter: string) {
    setQuery(q);
    setMode(filter);
    setOffset(0);
    setSelected(-1);
    if (scroll.current) scroll.current.scrollTop = 0;
  }
  function focus(at: number) {
    pendingScroll.current = at;
    setMode('');
    setQuery('');
    setSelected(at);
  }
  useLayoutEffect(() => {
    const at = pendingScroll.current;
    pendingScroll.current = null;
    const list = scroll.current;
    if (!list || at === null) return;
    const y = at * rowHeight;
    if (y < list.scrollTop || y + rowHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = Math.max(0, y - list.clientHeight / 2);
      setOffset(Math.floor(list.scrollTop / rowHeight));
    }
  });
  function change(action: RuleAction, raw?: string) {
    const next = arrange(draft, action, index ?? 0, raw);
    update(next.draft);
    focus(next.selected);
  }
  return (
    <div className="loot-editor" inert={busy}>
      {invalid >= 0 && (
        <div role="alert" className="loot-warning">
          <Button variant="link" size="sm" onClick={() => focus(invalid)}>
            定位第 {invalid + 1} 条
          </Button>
          请检查规则开头、引号和字号。每条仅支持一个规则块。
        </div>
      )}
      <div className="loot-rule-grid">
        <section className="loot-library">
          <div className="loot-bar">
            <div className="loot-actions">
              <strong>过滤规则</strong>
              <small>
                {rows.length === blocks.length
                  ? blocks.length
                  : rows.length + ' / ' + blocks.length}{' '}
                条
              </small>
            </div>
            <div className="loot-actions loot-add-actions">
              {!draft.source.name && marketCount > 0 && (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button size="sm" variant="ghost">
                      从空白开始
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="loot-pop loot-confirm" align="end">
                    <strong>创建空白草稿？</strong>
                    <p>当前草稿将只保留一条「其余物品显示」规则。已保存的文件不受影响。</p>
                    <Button
                      size="sm"
                      onClick={() => {
                        update({ ...standalone(''), structural: true });
                        focus(0);
                      }}
                    >
                      从空白开始
                    </Button>
                  </PopoverContent>
                </Popover>
              )}
              <NewRule
                names={names}
                insert={(text) => change('insert', text)}
                disabled={invalid >= 0}
              />
            </div>
          </div>
          <div className="loot-search">
            <label>
              <Search size={14} />
              <Input
                aria-label="搜索底稿规则"
                placeholder="搜索物品、条件或音效"
                value={query}
                onChange={(e) => search(e.target.value, mode)}
              />
              {query && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="清空搜索"
                  onClick={() => search('', mode)}
                >
                  <X />
                </Button>
              )}
            </label>
            <Select
              aria-label="规则类型筛选"
              value={mode}
              onChange={(e) => search(query, e.target.value)}
            >
              <option value="">全部规则</option>
              {Object.entries(commands)
                .filter(([k]) => blocks.some(({ item }) => item.kind === k))
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v} · {blocks.filter(({ item }) => item.kind === k).length}
                  </option>
                ))}
              {!!marketCount && <option value="market">行情 · {marketCount}</option>}
              <option value="edited">已修改 · {blocks.filter((b) => b.changed).length}</option>
            </Select>
          </div>
          <div
            ref={scroll}
            className="loot-rule-list"
            aria-label="底稿规则列表"
            onScroll={(e) => setOffset(Math.floor(e.currentTarget.scrollTop / rowHeight))}
          >
            <div style={{ height: first * rowHeight }} />
            {visible.map(({ index: i, item: b, changed, label, path }) => (
              <div key={i} style={{ height: rowHeight }}>
                <Button
                  variant="ghost"
                  className="loot-rule"
                  aria-pressed={i === index}
                  onClick={() => setSelected(i)}
                  title={b.title + '\n' + b.detail}
                >
                  <small>{String(i + 1).padStart(2, '0')}</small>
                  <span>
                    <strong>{label}</strong>
                    <small>{path || b.detail}</small>
                  </span>
                  {changed && <i aria-label={draft.blocks[i].added ? '新增' : '已修改'} />}
                  <Kind kind={b.kind} />
                </Button>
              </div>
            ))}
            <div style={{ height: (rows.length - first - visible.length) * rowHeight }} />
            {!rows.length && (
              <div className="loot-empty">
                <Button size="sm" variant="outline" onClick={() => search('', '')}>
                  清除筛选
                </Button>
              </div>
            )}
          </div>
          <small className="loot-library-foot">
            按从上到下的顺序匹配{marketCount ? ' · 含 ' + marketCount + ' 条行情规则' : ''}
          </small>
        </section>
        {item ? (
          <section className="loot-edit" aria-label="编辑规则">
            <div className="loot-bar loot-edit-head">
              <div className="loot-edit-title">
                <small>#{index + 1}</small>
                <strong title={item.title}>{current.label}</strong>
                <Kind kind={item.kind} />
              </div>
              <div className="loot-actions">
                <Button
                  size="icon"
                  variant="ghost"
                  title="上移"
                  aria-label="上移"
                  disabled={index === 0}
                  onClick={() => change('up')}
                >
                  <ArrowUp />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  title="下移"
                  aria-label="下移"
                  disabled={index === blocks.length - 1}
                  onClick={() => change('down')}
                >
                  <ArrowDown />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  title="复制到本条之前"
                  aria-label="复制规则"
                  disabled={invalid >= 0}
                  onClick={() => change('copy')}
                >
                  <Copy />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  title="删除规则"
                  aria-label="删除规则"
                  disabled={blocks.length === 1}
                  onClick={() => change('remove')}
                >
                  <Trash2 />
                </Button>
              </div>
            </div>
            {item.kind !== 'Import' && (
              <StyleFields item={item} label={current.label} edit={edit} />
            )}
            <div className="loot-bar loot-code-head">
              <label htmlFor="loot-rule-source">
                <Code2 size={15} />
                规则原文
              </label>
              <Button
                variant="ghost"
                size="sm"
                disabled={!draft.edits.has(index)}
                onClick={() => edit(original.raw)}
              >
                <RotateCcw />
                还原本条
              </Button>
            </div>
            <Textarea
              id="loot-rule-source"
              key={index}
              wrap="off"
              spellCheck={false}
              value={item.raw.replace(/\r\n/g, '\n')}
              onChange={(e) => edit(e.target.value)}
            />
            <small>可直接修改条件、音效和注释。编辑暂存在本次会话，退出前请保存。</small>
          </section>
        ) : (
          <div className="loot-empty">没有符合条件的规则</div>
        )}
      </div>
      {!draft.source.name && !marketCount && (
        <div className="loot-bar">
          <small>可直接新建规则，也可按通货行情自动分档。未匹配的物品默认显示。</small>
          <Button size="sm" variant="outline" onClick={openMarket}>
            设置行情分档
          </Button>
        </div>
      )}
    </div>
  );
}
