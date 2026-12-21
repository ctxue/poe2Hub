import { configText } from './configLocale';
import { Select } from '../../components/ui/select';
import { useMessage } from '../../lib/useMessage';
import { useEffect, useRef, useState } from 'react';
import { Button, Input } from '../../components/ui';
import { ArrowUpRight, Search } from 'lucide-react';
import './pobSettings.css';
import { Switch } from '../../components/ui/switch';
import { Textarea } from '../../components/ui/textarea';
import { command } from '../../lib/desktop';
import { pobAction, type EngineSnapshot } from './pobEngine';
import { usePobLocale } from './pobLocale';
interface Option {
  var: string;
  ifOption?: string;
  label?: string;
  section?: string;
  group?: string;
  type: string;
  defaultState?: string | number | boolean;
  list?: { val: string | number | null; label: string }[];
}
const sections: Record<string, string> = {
  General: '常规与角色状态',
  'When In Combat': '战斗状态',
  'For Effective DPS': '伤害计算条件',
  'Enemy Stats': '敌人属性',
  'Enemy Conditions': '敌人状态',
  'Skill Options': '技能设置',
  'Map Modifiers': '地图词缀',
  'Custom Modifiers': '自定义词缀',
  'Player Conditions': '角色状态',
};
const labels: Record<string, string> = {
  enemyIsBoss: '敌人类型',
  enemyLevel: '敌人等级',
  usePowerCharges: '使用暴击球',
  useFrenzyCharges: '使用狂怒球',
  useEnduranceCharges: '使用耐力球',
  conditionEnemyShocked: '敌人被感电',
  conditionEnemyChilled: '敌人被冰缓',
  conditionEnemyIgnited: '敌人被点燃',
  conditionEnemyBleeding: '敌人流血',
  conditionEnemyMoving: '敌人移动中',
};
const optionCache = new Map<string, Option[]>();
const customSection = 'Custom Modifiers';
type ModBlock = { index: number; title?: string; enabled: boolean; text: string };
type ConfigAction = (action: string, params: Record<string, unknown>) => Promise<void>;

function CustomModifiers({ game, revision, locked, change }: {
  game: string; revision: number; locked: boolean; change: ConfigAction;
}) {
  const [result, setResult] = useState<{ blocks?: ModBlock[]; error?: string }>();
  useEffect(() => {
    let active = true;
    void pobAction<{ blocks: ModBlock[] }>(game, 'config_mods', { revision }).then(
      (data) => { if (active) setResult(data); },
      (error) => { if (active) setResult({ error: String(error) }); },
    );
    return () => { active = false; };
  }, [game, revision]);
  if (!result?.blocks) return <p role={result?.error ? 'alert' : 'status'}>{result?.error || '正在读取词缀组…'}</p>;
  return <div className="pob-config-mods">
    <p>每行填写一条 PoB 支持的词缀，保存后由 PoB 原生引擎重新计算。</p>
    {result.blocks.map((block) => (
      <form key={JSON.stringify(block)} onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void change('config_set_mod', { index: block.index, title: form.get('title'), text: form.get('text'), enabled: form.has('enabled') });
      }}>
        <div>
          <Input name="title" defaultValue={block.title} aria-label={`词缀组 ${block.index} 名称`} maxLength={60} disabled={locked} />
          <label>启用 <Switch name="enabled" defaultChecked={block.enabled} disabled={locked} /></label>
        </div>
        <Textarea name="text" defaultValue={block.text} aria-label={`词缀组 ${block.index} 内容`} maxLength={16_000} disabled={locked} />
        <div>
          <Button size="sm" type="submit" disabled={locked}>保存词缀组</Button>
          <Button size="sm" type="button" variant="ghost" disabled={locked}
            onClick={() => void change('config_remove_mod', { index: block.index })}>删除词缀组</Button>
        </div>
      </form>
    ))}
    <Button size="sm" variant="outline" disabled={locked} onClick={() => void change('config_add_mod', {})}>添加词缀组</Button>
  </div>;
}
export function configSection(option: Pick<Option, 'section' | 'var'>) {
  return option.section || (/enemy/i.test(option.var) ? 'Enemy Stats' : 'General');
}
export function PobConfig({
  game,
  state,
  busy,
  act,
}: {
  game: string;
  state: EngineSnapshot;
  busy: boolean;
  act: ConfigAction;
}) {
  const { t } = usePobLocale(game);
  const [options, setOptions] = useState<Option[]>(() => optionCache.get(game) || []);
  const [section, setSection] = useState<string>();
  const [query, setQuery] = useState(''),
    [error, setError] = useState(''),
    [pending, setPending] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const revision = useRef(state.revision);
  revision.current = state.revision;
  useEffect(() => {
    let alive = true;
    const cached = optionCache.get(game);
    if (cached) {
      setOptions(cached);
      return;
    }
    pobAction<{ options: Option[] }>(game, 'config_options', { revision: revision.current })
      .then((result) => {
        optionCache.set(game, result.options);
        if (alive) setOptions(result.options);
      })
      .catch((e) => {
        if (alive) setError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [game]);
  async function change(variable: string, value: unknown) {
    if (busy || pending) return;
    setPending(variable);
    try {
      await act('config', { var: variable, value });
    } finally {
      setPending(undefined);
      setDrafts((previous) => {
        const next = { ...previous };
        delete next[variable];
        return next;
      });
    }
  }
  async function edit(action: string, params: Record<string, unknown>) {
    if (busy || pending) return;
    setPending(action);
    try {
      await act(action, params);
    } finally {
      setPending(undefined);
    }
  }
  useMessage(error, 'config-error');
  const search = query.trim().toLowerCase();
  const groups = new Map<string, Option[]>();
  for (const option of options) {
    if (
      state.configVisibility?.[option.var] === false ||
      !['check', 'list', 'count', 'countAllowZero', 'integer', 'float', 'text'].includes(option.type)
    )
      continue;
    const section = configSection(option);
    const group = groups.get(section) ?? [];
    group.push(option);
    groups.set(section, group);
  }
  const title = (section: string) => sections[section] || configText(section, t);
  const label = (o: Option) => labels[o.var] || configText(o.label || o.var, t);
  const availableSections = [...groups.keys()];
  if (game === 'poe2' && !groups.has(customSection)) availableSections.push(customSection);
  const selected = section && availableSections.includes(section) ? section : availableSections[0];
  const visible = [...groups].flatMap(([key, entries]) => {
    if (!search) return key === selected ? [[key, entries] as const] : [];
    const matches = entries.filter((o) =>
      [title(key), o.var, o.label, label(o), o.group && configText(o.group, t)].some((text) =>
        text?.toLowerCase().includes(search),
      ),
    );
    return matches.length ? [[key, matches] as const] : [];
  });
  const count = visible.reduce((total, [, entries]) => total + entries.length, 0);
  const locked = busy || Boolean(pending);

  function renderOption(o: Option, entries: Option[]) {
    const value = state.config.config[o.var] ?? o.defaultState;
    const placeholder = state.config.placeholder?.[o.var];
    const id = `config-${o.var}`;
    const children = entries.filter((child) => child.ifOption === o.var && child.var !== o.var);
    return (
      <div className="pob-settings-family" key={o.var}>
        <div className="pob-settings-row" aria-busy={pending === o.var}>
          <label htmlFor={id}>
            {label(o)}
            {o.group && <small>{configText(o.group, t)}</small>}
          </label>
          <div className="pob-settings-control">
            {o.type === 'check' ? (
              <Switch
                id={id}
                checked={Boolean(value)}
                disabled={locked}
                onCheckedChange={(next) => void change(o.var, next)}
              />
            ) : o.type === 'list' ? (
              <Select
                id={id}
                disabled={locked}
                value={value == null ? '__default' : String(value)}
                onChange={(e) =>
                  void change(
                    o.var,
                    o.list?.find((v) => String(v.val) === e.target.value)?.val ?? null,
                  )
                }
              >
                <option value="__default">默认</option>
                {o.list?.map((v, i) => (
                  <option key={i} value={String(v.val)}>
                    {configText(v.label, t)}
                  </option>
                ))}
              </Select>
            ) : o.type === 'text' ? (
              <Textarea
                id={id} maxLength={200} disabled={locked}
                value={drafts[o.var] ?? (typeof value === 'string' ? value : '')}
                onChange={(e) => setDrafts((previous) => ({ ...previous, [o.var]: e.target.value }))}
                onBlur={(e) => {
                  if (o.var in drafts && e.currentTarget.value !== value) void change(o.var, e.currentTarget.value);
                }}
              />
            ) : (
              <Input
                id={id}
                type="number"
                step={o.type === 'float' ? 'any' : 1}
                value={drafts[o.var] ?? (typeof value === 'number' ? String(value) : '')}
                placeholder={typeof placeholder === 'number' ? String(placeholder) : '默认'}
                disabled={locked}
                onChange={(e) =>
                  setDrafts((previous) => ({ ...previous, [o.var]: e.target.value }))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  if (!(o.var in drafts) || !e.currentTarget.validity.valid) return;
                  const next = e.currentTarget.value === '' ? null : e.currentTarget.valueAsNumber;
                  if (next !== value && (next === null || Number.isFinite(next)))
                    void change(o.var, next);
                }}
              />
            )}
          </div>
        </div>
        {children.length > 0 && (
          <div className="pob-settings-dependencies">
            {children.map((child) => renderOption(child, entries))}
          </div>
        )}
      </div>
    );
  }

  return (
    <section className="pob-settings">
      <header className="pob-settings-header">
        <div>
          <h3>战斗配置</h3>
          <p>选项和默认值来自内置 Path of Building，按当前构筑显示。{game === 'poe2' && (
            <Button size="sm" variant="ghost" onClick={() => void command('open_destination', { target: 'pob-config-source' })
              .catch((error) => setError(String(error)))}>查看配置来源 <ArrowUpRight size={12} /></Button>
          )}</p>
        </div>
        <div className="pob-settings-search">
          <Search size={15} aria-hidden="true" />
          <Input
            aria-label="搜索计算配置"
            placeholder="搜索全部配置"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </header>
      {!!state.config.sets?.length && <label className="pob-config-set">
        配置组
        <Select aria-label="配置组" value={String(state.config.activeConfigSet)} disabled={locked}
          onChange={(event) => void edit('config_select_set', { id: Number(event.target.value) })}>
          {state.config.sets.map((set) => <option key={set.id} value={set.id}>{set.title || `方案 ${set.id}`}</option>)}
        </Select>
      </label>}

      {!options.length ? (
        <p role={error ? 'alert' : 'status'}>{error || '正在读取配置…'}</p>
      ) : (
        <div className="pob-settings-layout data-reveal">
          <nav aria-label="配置类别" className="pob-settings-nav">
            {availableSections.map((key) => (
              <Button
                key={key}
                size="sm"
                variant={key === selected && !search ? 'secondary' : 'ghost'}
                aria-current={key === selected && !search ? 'true' : undefined}
                onClick={() => {
                  setSection(key);
                  setQuery('');
                }}
              >
                {title(key)}
              </Button>
            ))}
          </nav>
          <div className="pob-settings-content">
            {search && <p role="status">找到 {count} 项匹配设置</p>}
            {visible.map(([key, entries]) => (
              <section key={key} className="pob-settings-section" aria-label={title(key)}>
                <h4>{title(key)}</h4>
                <div className="pob-settings-rows">
                  {entries
                    .filter(
                      (o) => !o.ifOption || !entries.some((parent) => parent.var === o.ifOption),
                    )
                    .map((o) => renderOption(o, entries))}
                </div>
              </section>
            ))}
            {!search && game === 'poe2' && selected === customSection && (
              <CustomModifiers key={state.config.activeConfigSet} game={game} revision={state.revision} locked={locked} change={edit} />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
