import { useEffect, useRef, useState, type PointerEvent, type FocusEvent } from 'react';
import { Settings2, Gem, RefreshCw, Trash2 } from 'lucide-react';
import { Input, Button } from '../../components/ui';
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from '../../components/ui/accordion';
import { GameTip } from './GameTip';
import { ItemTipContent } from './ItemTipContent';
import { PobTipContent, type TipLine } from './PobTipContent';
import { SkillPicker } from './Simulation';
import {
  formatStat,
  groupSkillName,
  pobAction,
  type EngineSnapshot,
  type EngineGem,
  type EngineGroup,
} from './pobEngine';
import type { PobBuild } from './pob';
import type { Item } from './model';
import { usePobLocale } from './pobLocale';

interface DamageRow {
  index: number;
  dps: number | null;
  averageHit?: number | null;
  error?: string | null;
}
interface DamageResult {
  revision: number;
  groups: DamageRow[];
}
interface GemChoice {
  gemId?: string;
  name: string;
}
interface GemRef {
  groupIndex: number;
  gemIndex: number;
}

export function SkillsPanel({
  game,
  state,
  build,
  art,
  busy,
  act,
  active,
  onInspect,
  dismissToken,
}: {
  game: string;
  state: EngineSnapshot;
  build: PobBuild;
  art: Record<string, string>;
  busy: boolean;
  act: (action: string, params: Record<string, unknown>) => Promise<void>;
  active: boolean;
  onInspect: () => void;
  dismissToken: number;
}) {
  const { t } = usePobLocale(game);
  const [tip, setTip] = useState<{
    title: string;
    source?: Item;
    lines?: TipLine[];
    point: { x: number; y: number };
    trigger: HTMLElement;
  }>();
  const [adding, setAdding] = useState(false);
  const [damage, setDamage] = useState<DamageResult>();
  const [dpsError, setDpsError] = useState('');
  const [dpsLoading, setDpsLoading] = useState(false);
  const [dpsRetry, setDpsRetry] = useState(0);
  const [editing, setEditing] = useState<GemRef>();
  const [replaceQuery, setReplaceQuery] = useState('');
  const [replaceOptions, setReplaceOptions] = useState<GemChoice[]>([]);
  const [replaceLoading, setReplaceLoading] = useState(false);
  const [replaceBusy, setReplaceBusy] = useState(false);
  const currentDamage = damage?.revision === state.revision ? damage : undefined;
  useEffect(() => {
    if (!active || damage?.revision === state.revision) return;
    let alive = true;
    setDpsError('');
    setDpsLoading(true);
    const timer = setTimeout(() => {
      void pobAction<DamageResult>(game, 'skill_dps', { revision: state.revision })
        .then((result) => {
          if (alive) {
            setDamage(result);
            setDpsError('');
          }
        })
        .catch((error) => {
          // Surface the reason instead of silently leaving "—": a failed worker
          // start or a revision race used to hide the DPS for good.
          if (alive) setDpsError(String(error));
        })
        .finally(() => {
          if (alive) setDpsLoading(false);
        });
    }, 450);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [game, state.revision, active, dpsRetry]);
  useEffect(() => {
    if (!editing) {
      setReplaceOptions([]);
      setReplaceLoading(false);
      return;
    }
    const group = state.skills.socketGroups.find((g) => g.index === editing.groupIndex);
    const gem = group?.gems.find((g) => g.index === editing.gemIndex);
    if (!gem) {
      setReplaceOptions([]);
      return;
    }
    let alive = true;
    setReplaceOptions([]);
    setReplaceLoading(true);
    const support = gem.support === true;
    const request: Promise<GemChoice[]> = support
      ? pobAction<{ supports: { gemId: string; name: string; socketed?: boolean }[] }>(
          game,
          'valid_supports',
          { revision: state.revision, groupIndex: editing.groupIndex },
        ).then((result) =>
          result.supports
            .filter((row) => !row.socketed && row.name !== gem.name)
            .map((row) => ({ gemId: row.gemId, name: row.name })),
        )
      : pobAction<{
          gems: {
            gemId: string;
            name: string;
            support: boolean;
            req_level?: number | null;
            granted?: string | null;
          }[];
        }>(game, 'gems', { revision: state.revision }).then((result) =>
          result.gems
            .filter(
              (row) =>
                !row.support &&
                row.granted == null &&
                row.name !== gem.name &&
                (row.req_level == null || row.req_level <= state.build.level),
            )
            .map((row) => ({ gemId: row.gemId, name: row.name })),
        );
    request
      .then((options) => {
        if (alive) setReplaceOptions(options);
      })
      .catch(() => {
        if (alive) setReplaceOptions([]);
      })
      .finally(() => {
        if (alive) setReplaceLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [editing, game, state.revision, state.build.level, state.skills.socketGroups]);
  useEffect(() => {
    setReplaceQuery('');
  }, [editing?.groupIndex, editing?.gemIndex]);
  const request = useRef(0);
  const originalGems = useRef(
    new Map(
      state.skills.socketGroups.flatMap((group) =>
        group.gems.map(
          (gem) =>
            [
              `${group.index}:${gem.index}`,
              { name: gem.name, level: gem.level, quality: gem.quality },
            ] as const,
        ),
      ),
    ),
  );
  useEffect(() => {
    request.current++;
    setTip(undefined);
  }, [state.revision, active, dismissToken]);
  useEffect(() => setEditing(undefined), [state.revision, active]);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const sourceFor = (gem: EngineGem) =>
    build.gemSources?.[gem.name.replace(/ Support$/, '').toLowerCase()];
  const name = (gem: EngineGem) => sourceFor(gem)?.name || t(gem.name);
  const icon = (gem: EngineGem) =>
    sourceFor(gem)?.icon || art[gem.name] || art[gem.name + ' Support'];
  async function inspect(group: EngineGroup, gem: EngineGem, event: PointerEvent<HTMLButtonElement> | FocusEvent<HTMLButtonElement>) {
    if (!active || ('pointerType' in event && event.pointerType === 'touch')) return;
    const box = event.currentTarget.getBoundingClientRect();
    onInspect();
    const current = ++request.current;
    const target = {
      title: name(gem),
      point: 'clientX' in event ? { x: event.clientX, y: event.clientY } : { x: box.right, y: box.top },
      trigger: event.currentTarget,
    };
    const source = sourceFor(gem);
    const original = originalGems.current.get(`${group.index}:${gem.index}`);
    const sourceLevel = source?.properties.find((p) => /^等级[：:]/.test(p))?.match(/\d+/)?.[0];
    const sourceQuality = source?.properties.find((p) => /^品质[：:]/.test(p))?.match(/\d+/)?.[0];
    // The Chinese snapshot is authoritative only while gem parameters still match it.
    if (
      source &&
      original?.name === gem.name &&
      original.level === gem.level &&
      original.quality === gem.quality &&
      (!sourceLevel || Number(sourceLevel) === gem.level) &&
      (!sourceQuality || Number(sourceQuality) === gem.quality)
    ) {
      setTip({ ...target, source: { ...source, socketed: [] } });
      return;
    }
    setTip(target);
    try {
      const result = await pobAction<{ lines: TipLine[] }>(game, 'gem_tooltip', {
        groupIndex: group.index,
        gemIndex: gem.index,
        revision: state.revision,
      });
      if (request.current === current) setTip({ ...target, lines: result.lines });
    } catch {
      // Keep the skill name visible if the engine is busy.
    }
  }
  async function replaceGem(groupIndex: number, gemIndex: number, choice: GemChoice) {
    if (replaceBusy) return;
    setReplaceBusy(true);
    try {
      await act('replace_gem', {
        groupIndex,
        gemIndex,
        ...(choice.gemId ? { gemId: choice.gemId } : {}),
        name: choice.name,
      });
    } finally {
      setReplaceBusy(false);
    }
  }
  return (
    <section className="equipment-skills data-reveal" aria-label="技能组合">
      <header className="skills-heading">
        <h3>
          技能组合 <small>{state.skills.socketGroups.length}</small>
        </h3>
        <p>悬停查看说明 · 展开右侧齿轮可调整等级、替换或移除宝石</p>
      </header>
      <Accordion type="multiple" className="linked-skills">
        {state.skills.socketGroups.map((group) => {
          const main =
            group.gems.find((g) => g.name === groupSkillName(group)) ||
            group.gems.find((g) => g.support === false) ||
            group.gems[0];
          if (!main) return null;
          const supports = group.gems.filter((g) => g.index !== main.index);
          const rowDamage = currentDamage?.groups.find((row) => row.index === group.index);
          const replacing = editing?.groupIndex === group.index
            ? group.gems.find((g) => g.index === editing.gemIndex)
            : undefined;
          const replacement = replacing
            ? replaceOptions.find((option) => option.name === replaceQuery || t(option.name) === replaceQuery)
            : undefined;
          const dpsTitle = rowDamage?.averageHit != null
            ? 'PoB 未提供触发频率，仅展示平均击中伤害，无法换算为每秒伤害'
            : dpsError
            ? `DPS 计算失败：${dpsError}`
            : rowDamage?.error
              ? `DPS 计算失败：${rowDamage.error}`
              : '按当前装备、天赋和配置，由 PoB 分别选中该技能组计算；各组数值不可直接相加';
          return (
            <AccordionItem key={group.index} value={String(group.index)}>
              <div className="linked-skill-row">
                <button
                  className="linked-skill-main"
                  onPointerEnter={(e) => void inspect(group, main, e)}
                  onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) void inspect(group, main, e); }}
                  aria-label={`查看 ${name(main)}`}
                >
                  <span className="skill-icon">
                    {icon(main) ? <img src={icon(main)} alt="" /> : <Gem size={20} />}
                  </span>
                  <span>
                    <strong>{name(main)}</strong>
                    <small>
                      等级 {main.level}
                      {main.quality ? ` · 品质 ${main.quality}%` : ''}
                      {group.source ? ' · 装备/天赋提供' : ''}
                    </small>
                  </span>
                </button>
                <div className="linked-supports" aria-label={`${name(main)}的辅助宝石`}>
                  {supports.map((gem) => (
                    <button
                      key={gem.index}
                      className="skill-icon"
                      aria-label={`查看 ${name(gem)}`}
                      onPointerEnter={(e) => void inspect(group, gem, e)}
                      onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) void inspect(group, gem, e); }}
                    >
                      {icon(gem) ? <img src={icon(gem)} alt="" /> : <Gem size={16} />}
                    </button>
                  ))}
                  {!supports.length && <small>未连接辅助</small>}
                </div>
                <span className="skill-dps" title={dpsTitle}>
                  <small>{rowDamage?.averageHit != null ? '平均击中' : 'DPS'}</small>
                  <strong>
                    {dpsLoading && !currentDamage
                      ? '计算中…'
                      : formatStat(rowDamage?.averageHit ?? rowDamage?.dps)}
                  </strong>
                  {dpsError && !dpsLoading && (
                    <button
                      type="button"
                      className="skill-dps-retry"
                      onClick={() => setDpsRetry((value) => value + 1)}
                    >
                      重试
                    </button>
                  )}
                </span>
                <AccordionTrigger
                  className="skill-settings"
                  aria-label={`编辑 ${name(main)}的等级、替换或移除宝石`}
                >
                  <Settings2 size={13} />
                </AccordionTrigger>
              </div>
              <AccordionContent>
                {group.source ? (
                  <p className="skill-granted-note">这个技能由装备或天赋提供，请在装备或天赋中调整。</p>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void act('remove_skill_group', { groupIndex: group.index })}
                  >
                    移除此技能组合
                  </Button>
                )}
                <div className="skill-edit-fields">
                  {group.gems.map((gem) => (
                    <div key={gem.index}>
                      <span className="skill-gem-name">
                        {name(gem)}
                        <small>{gem.support === true ? '辅助宝石' : '主技能'}</small>
                      </span>
                      {(['level', 'quality'] as const).map((field) => (
                        <label key={field}>
                          {field === 'level' ? '等级' : '品质'}
                          <Input
                            type="number"
                            min={field === 'level' ? 1 : 0}
                            max={100}
                            disabled={busy}
                            key={`${gem.name}-${field}-${gem[field]}`}
                            defaultValue={gem[field]}
                            onBlur={(e) => {
                              if (Number(e.target.value) !== gem[field])
                                void act('gem', {
                                  groupIndex: group.index,
                                  gemIndex: gem.index,
                                  level: gem.level,
                                  quality: gem.quality,
                                  enabled: gem.enabled,
                                  [field]: Number(e.target.value),
                                });
                            }}
                          />
                        </label>
                      ))}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="skill-gem-action"
                        disabled={busy || Boolean(group.source)}
                        aria-label={`替换 ${name(gem)}`}
                        onClick={() => setEditing({ groupIndex: group.index, gemIndex: gem.index })}
                      >
                        <RefreshCw size={12} />
                        替换
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="skill-gem-action"
                        disabled={busy || Boolean(group.source)}
                        aria-label={`移除 ${name(gem)}`}
                        onClick={() => void act('remove_gem', { groupIndex: group.index, gemIndex: gem.index })}
                      >
                        <Trash2 size={12} />
                        移除
                      </Button>
                    </div>
                  ))}
                </div>
                {replacing && (
                  <div className="skill-replace-row">
                    <span>将「{name(replacing)}」替换为</span>
                    <Input
                      list={`skill-replace-${group.index}-${replacing.index}`}
                      aria-label={`替换 ${name(replacing)} 的目标宝石`}
                      placeholder={
                        replaceLoading
                          ? '正在读取可选宝石…'
                          : replaceOptions.length
                            ? '输入或选择宝石…'
                            : '没有可替换的宝石'
                      }
                      value={replaceQuery}
                      onChange={(e) => setReplaceQuery(e.target.value)}
                      disabled={replaceLoading || replaceBusy || !replaceOptions.length}
                    />
                    <datalist id={`skill-replace-${group.index}-${replacing.index}`}>
                      {replaceOptions.map((option) => (
                        <option key={option.gemId || option.name} value={t(option.name)}>
                          {option.name}
                        </option>
                      ))}
                    </datalist>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!replacement || replaceBusy}
                      onClick={() => {
                        if (replacement) void replaceGem(group.index, replacing.index, replacement);
                      }}
                    >
                      替换并计算
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(undefined)}>
                      取消
                    </Button>
                  </div>
                )}
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
      <details className="skill-add" onToggle={(event) => setAdding(event.currentTarget.open)}>
        <summary>添加技能 / 辅助宝石</summary>
        {adding && <SkillPicker game={game} state={state} busy={busy} act={act} />}
      </details>
      {active && tip && (
        <GameTip
          title={tip.title}
          tone={1}
          point={tip.point}
          trigger={tip.trigger}
          item
          hover
          onClose={() => {
            request.current++;
            setTip(undefined);
          }}
        >
          {tip.source ? (
            <ItemTipContent item={tip.source} />
          ) : (
            <PobTipContent title={tip.title} lines={tip.lines || []} t={t} />
          )}
        </GameTip>
      )}
    </section>
  );
}