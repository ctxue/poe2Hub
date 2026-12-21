import { useEffect, useRef, useState, type PointerEvent, type FocusEvent } from 'react';
import { Settings2, Gem } from 'lucide-react';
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
  const [damage, setDamage] = useState<{
    revision: number;
    groups: { index: number; dps: number | null }[];
  }>();
  useEffect(() => {
    if (!active || damage?.revision === state.revision) return;
    let alive = true;
    const timer = setTimeout(() => {
      void pobAction<{ revision: number; groups: { index: number; dps: number | null }[] }>(
        game,
        'skill_dps',
        { revision: state.revision },
      )
        .then((result) => {
          if (alive) setDamage(result);
        })
        .catch(() => {
          if (alive) setDamage(undefined);
        });
    }, 450);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [game, state.revision, active]);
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
  return (
    <section className="equipment-skills data-reveal" aria-label="技能组合">
      <header className="skills-heading">
        <h3>
          技能组合 <small>{state.skills.socketGroups.length}</small>
        </h3>
        <p>悬停查看主技能或辅助宝石说明</p>
      </header>
      <Accordion type="multiple" className="linked-skills">
        {state.skills.socketGroups.map((group) => {
          const main =
            group.gems.find((g) => g.name === groupSkillName(group)) ||
            group.gems.find((g) => g.support === false) ||
            group.gems[0];
          if (!main) return null;
          const supports = group.gems.filter((g) => g.index !== main.index);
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
                <span
                  className="skill-dps"
                  title="按当前装备、天赋和配置，由 PoB 分别选中该技能组计算；各组数值不可直接相加"
                >
                  <small>DPS</small>
                  <strong>
                    {formatStat(damage?.groups.find((row) => row.index === group.index)?.dps)}
                  </strong>
                </span>
                <AccordionTrigger
                  className="skill-settings"
                  aria-label={`编辑 ${name(main)}的等级与品质`}
                >
                  <Settings2 size={13} />
                </AccordionTrigger>
              </div>
              <AccordionContent>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void act('remove_skill_group', { groupIndex: group.index })}
                >
                  移除此技能组合
                </Button>
                <div className="skill-edit-fields">
                  {group.gems.map((gem) => (
                    <div key={gem.index}>
                      <span>{name(gem)}</span>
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
                    </div>
                  ))}
                </div>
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
