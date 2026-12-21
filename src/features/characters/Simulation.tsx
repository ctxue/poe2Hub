import { BoundedNumberInput } from '../../components/ui/bounded-number-input';
import { Select } from '../../components/ui/select';
import { useEffect, useState } from 'react';
import { toast } from '../../lib/message';
import { Button, Input } from '../../components/ui';

import { pobAction, type EngineSnapshot } from './pobEngine';
import { usePobLocale } from './pobLocale';
import { parsePobXml, type PobBuild } from './pob';
interface ClassOption {
  id: number;
  name: string;
  ascendancies: { id: number; name: string }[];
}
interface GemOption {
  name: string;
  support: boolean;
}
export function SimulationCreator({
  game,
  open,
  replacing,
  onCreate,
}: {
  game: 'poe1' | 'poe2';
  open: boolean;
  replacing: boolean;
  onCreate: (build: PobBuild) => void;
}) {
  const { t } = usePobLocale(game);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setError('');
    pobAction<{ classes: ClassOption[] }>(game, 'classes', {})
      .then(({ classes }) => {
        if (!classes.length) throw new Error('未找到可选职业');
        if (alive) setClasses(classes);
      })
      .catch((e) => {
        if (alive) setError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [game, open, retry]);
  async function create(classId: number) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await pobAction<{ xml: string }>(game, 'create', {
        classId,
        level: 90,
        ascendClassId: 0,
      });
      const build = parsePobXml(result.xml);
      build.simulation = true;
      onCreate(build);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!open) return null;
  return (
    <section className="simulation-start" aria-busy={busy}>
      <div>
        <h2>选择模拟职业</h2>
        {replacing && (
          <p role="alert">选择职业将替换当前模拟角色。需要保留时，请先取消并导出构筑。</p>
        )}
        <p>从空白装备和天赋开始。初始等级为 90，进入后可调整等级、升华和天赋点。</p>
        {error ? (
          <p role="alert">
            {error}{' '}
            <Button variant="outline" onClick={() => setRetry((r) => r + 1)}>
              重试
            </Button>
          </p>
        ) : !classes.length ? (
          <p role="status">正在读取职业…</p>
        ) : (
          <div className="simulation-classes">
            {classes.map((c) => (
              <button key={c.id} disabled={busy} onClick={() => void create(c.id)}>
                <strong>{t(c.name)}</strong>
                <span>
                  {c.ascendancies
                    .filter((a) => a.id)
                    .map((a) => t(a.name))
                    .join(' · ')}
                </span>
              </button>
            ))}
          </div>
        )}
        {busy && <p role="status">正在创建模拟角色…</p>}
      </div>
    </section>
  );
}
export function SimulationSettings({
  game,
  state,
  busy,
  act,
}: {
  game: string;
  state: EngineSnapshot;
  busy: boolean;
  act: (action: string, params: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = usePobLocale(game);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [level, setLevel] = useState(state.build.level),
    [quest, setQuest] = useState(Math.max(0, state.pointBudget[0] - state.build.level + 1)),
    [asc, setAsc] = useState(state.pointBudget[1]);
  const [ascend, setAscend] = useState(state.build.ascendClassId ?? 0);
  const [limits, setLimits] = useState<{ passivePointsMax: number; maxAscendancyPoints: number }>();
  useEffect(() => {
    let alive = true;
    void pobAction<{ passivePointsMax: number; maxAscendancyPoints: number }>(
      game,
      'simulation_limits',
      { revision: state.revision, level },
    )
      .then((result) => {
        if (alive) {
          setLimits(result);
          setQuest((value) => Math.min(value, Math.max(0, result.passivePointsMax - level + 1)));
          setAsc((value) => Math.min(value, result.maxAscendancyPoints));
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [game, level, state.revision]);
  const questMax = Math.max(
    0,
    (limits?.passivePointsMax ?? (Number(state.tree.pointsAvailableMax) || level - 1)) - level + 1,
  );

  useEffect(() => {
    setLevel(state.build.level);
    setQuest(Math.max(0, state.pointBudget[0] - state.build.level + 1));
    setAsc(state.pointBudget[1]);
    setAscend(state.build.ascendClassId ?? 0);
  }, [state.build.level, state.build.ascendClassId, state.pointBudget]);
  useEffect(() => {
    let alive = true;
    pobAction<{ classes: ClassOption[] }>(game, 'classes', {})
      .then((r) => {
        if (alive) setClasses(r.classes);
      })
      .catch((e) => toast.error(String(e)));
    return () => {
      alive = false;
    };
  }, [game]);
  return (
    <section className="simulation-controls" aria-label="模拟角色参数">
      <label>
        模拟等级
        <BoundedNumberInput
          min={1}
          max={100}
          value={level}
          onValueChange={setLevel}
          label="模拟等级"
        />
      </label>
      <label>
        任务天赋点
        <BoundedNumberInput
          min={0}
          max={questMax}
          value={quest}
          onValueChange={setQuest}
          label="任务天赋点"
        />
      </label>
      <label>
        升华点
        <Select value={asc} onChange={(e) => setAsc(Number(e.target.value))}>
          {[0, 2, 4, 6, 8]
            .filter((n) => n <= (limits?.maxAscendancyPoints ?? 8))
            .map((n) => (
              <option key={n} value={n}>
                  {String(n)}
              </option>
            ))}
        </Select>
      </label>
      <label>
        升华职业
        <Select value={ascend} onChange={(e) => setAscend(Number(e.target.value))}>
          <option value={0}>暂不选择</option>
          {classes
            .find((c) => c.name === state.build.className)
            ?.ascendancies.map((a) => (
              <option key={a.id} value={a.id}>
                {t(a.name)}
              </option>
            ))}
        </Select>
      </label>
      <Button
        size="sm"
        variant="secondary"
        disabled={
          busy ||
          level < 1 ||
          level > 100 ||
          quest < 0 ||
          quest > questMax ||
          asc > (limits?.maxAscendancyPoints ?? 8) ||
          !Number.isInteger(level) ||
          !Number.isInteger(quest)
        }
        onClick={() =>
          void act('simulation_settings', {
            level,
            questPoints: quest,
            ascendancyPoints: asc,
            ascendClassId: ascend,
          })
        }
      >
        应用参数
      </Button>
    </section>
  );
}
export function SkillPicker({
  game,
  state,
  busy,
  act,
}: {
  game: string;
  state: EngineSnapshot;
  busy: boolean;
  act: (action: string, params: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = usePobLocale(game);
  const [gems, setGems] = useState<GemOption[]>([]),
    [query, setQuery] = useState(''),
    [group, setGroup] = useState(0);
  useEffect(() => {
    let alive = true;
    pobAction<{ gems: GemOption[] }>(game, 'gems', { revision: state.revision })
      .then((r) => {
        if (alive) setGems(r.gems);
      })
      .catch((e) => toast.error(String(e)));
    return () => {
      alive = false;
    };
  }, [game]);
  const [rules, setRules] = useState<{
    used: number;
    maximum: number;
    supports: number;
    maxSupports: number;
  }>();
  const [valid, setValid] = useState<GemOption[]>([]);
  useEffect(() => {
    let alive = true;
    setQuery('');
    void pobAction<{ used: number; maximum: number; supports: number; maxSupports: number }>(
      game,
      'skill_rules',
      { revision: state.revision, groupIndex: group },
    )
      .then((result) => {
        if (alive) setRules(result);
      })
      .catch(() => {});
    if (group > 0)
      void pobAction<{ supports: GemOption[] }>(game, 'valid_supports', {
        revision: state.revision,
        groupIndex: group,
      })
        .then((result) => {
          if (alive) setValid(result.supports);
        })
        .catch(() => {
          if (alive) setValid([]);
        });
    return () => {
      alive = false;
    };
  }, [game, group, state.revision]);
  const available = group === 0 ? gems.filter((g) => !g.support) : valid;
  const gem = available.find((g) => g.name === query || t(g.name) === query);
  const full =
    group === 0
      ? Boolean(rules && rules.used >= rules.maximum)
      : Boolean(rules && rules.supports >= rules.maxSupports);
  return (
    <div className="simulation-add-skill">
      <Select
        aria-label="技能添加方式"
        value={group}
        onChange={(event) => setGroup(Number(event.target.value))}
      >
        <option value={0}>新建主技能组合</option>
        {state.skills.socketGroups.map((g) => (
          <option key={g.index} value={g.index}>
            为 {t(g.label || g.gems[0]?.name || `技能组 ${g.index}`)} 添加辅助
          </option>
        ))}
      </Select>
      <Input
        list={`simulation-gems-${game}`}
        aria-label="选择宝石"
        placeholder={group === 0 ? '选择主技能…' : '仅显示适用的辅助宝石…'}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        disabled={full}
      />
      <datalist id={`simulation-gems-${game}`}>
        {available.map((g) => (
          <option key={g.name} value={t(g.name)}>
            {g.name}
          </option>
        ))}
      </datalist>
      <Button
        size="sm"
        variant="outline"
        disabled={busy || !gem || full}
        onClick={async () => {
          if (gem) await act('add_skill', { name: gem.name, groupIndex: group });
        }}
      >
        {full ? '槽位已满' : group === 0 ? '新建组合' : '添加辅助'}
      </Button>
      {rules && (
        <small className="skill-slot-count">
          {group === 0
            ? `主技能槽位 ${rules.used} / ${rules.maximum}`
            : `辅助槽位 ${rules.supports} / ${rules.maxSupports}`}
        </small>
      )}
    </div>
  );
}
