import { useState, useEffect } from 'react';
import { Select } from '../../components/ui/select';
import { goals } from './analysis';
import { formatStat, statLabels, pobAction, type EngineSnapshot } from './pobEngine';
import type { Translate } from './pobLocale';
type Path = { id: number; gain: number; path: number[] };
const gainStops = ['#425752', '#4f7569', '#5a9984', '#55c5a0', '#6cf7c5'];
function pathColor(gain: number, best: number) {
  if (gain < 0) return '#fa7676';
  if (gain === 0) return '#777783';
  const level = Math.min(gainStops.length - 1, Math.floor((gain / best) * gainStops.length));
  return gainStops[level];
}
function Goal({ value, change }: { value: string; change: (v: string) => void }) {
  return (
    <Select value={value} aria-label="推荐计算目标" onChange={(e) => change(e.target.value)}>
      {goals.map((k) => (
        <option key={k} value={k}>
          {statLabels[k]}
        </option>
      ))}
    </Select>
  );
}
export function Routes({
  game,
  state,
  paint,
  locate,
  t,
  names,
}: {
  game: string;
  state: EngineSnapshot;
  paint: (v: Map<number, string>) => void;
  locate: (r: Path) => void;
  t: Translate;
  names: Map<number, string>;
}) {
  const [goal, setGoal] = useState(goals[0]),
    [depth, setDepth] = useState(3);
  const [paths, setPaths] = useState<Path[]>([]),
    [status, setStatus] = useState('');
  useEffect(() => {
    let live = true;
    setStatus('正在计算路线…');
    setPaths([]);
    void pobAction<{ rows: Path[] }>(game, 'path_advice', {
      stat: goal,
      depth,
      revision: state.revision,
    })
      .then(({ rows }) => {
        if (!live) return;
        const ordered = rows
          .filter((r) => r.path.length && Number.isFinite(r.gain) && names.has(r.id))
          .sort((a, b) => b.gain / b.path.length - a.gain / a.path.length);
        const best = ordered.filter((r) => r.gain > 0);
        const max = best.length ? best[0].gain / best[0].path.length : 0;
        paint(new Map(ordered.map((r) => [r.id, pathColor(r.gain / r.path.length, max)])));
        setPaths(best.slice(0, 8));
        setStatus(best.length ? '按每点收益排序 · 点击定位' : '未找到正收益路径，可尝试其他目标');
      })
      .catch((e) => {
        if (live) setStatus(String(e));
      });
    return () => {
      live = false;
    };
  }, [game, depth, goal, state.revision, paint, names]);
  const left = state.pointBudget[0] - Number(state.tree.passivePointsSpent ?? 0);
  return (
    <aside className="route-panel">
      <div>
        <Goal value={goal} change={setGoal} />
        <Select
          aria-label="规划点数"
          value={depth}
          onChange={(e) => setDepth(Number(e.target.value))}
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n} 点内
            </option>
          ))}
        </Select>
      </div>
      <p>主树可用 {left} 点 · 含过路点，超预算仅供规划</p>
      <div className="route-legend" aria-label="正收益按每点收益从低到高">
        <span>低收益</span>
        <div aria-hidden="true">
          {gainStops.map((color) => (
            <i key={color} style={{ background: color }} />
          ))}
        </div>
        <span>高收益</span>
      </div>
      <p>
        灰色持平 · <b style={{ color: '#fa7676' }}>红色降低</b>
      </p>
      <details className="route-calculation" open>
        <summary>热力图怎么算</summary>
        <p>
          PoB
          以当前构筑的装备、技能和配置为基准，在选定的点数范围内，逐条试算通往主树未分配节点的路线。每条路线包含目标和过路点，试算期间无需实际分配天赋。
        </p>
        <p>
          路线收益 = 试算后的目标数值 − 当前数值。每点收益 = 路线收益 ÷
          路线点数。列表按每点收益排序，最多显示 8 条正收益路线。
        </p>
        <p>
          正收益按每点收益占本轮最高值的比例分成五档，颜色越鲜明，收益越高。灰色表示无变化，红色表示目标数值降低。
        </p>
      </details>
      <p>{status}</p>
      {paths.map((r) => (
        <button
          key={r.id}
          title={r.path.map((id) => t(names.get(id) || String(id))).join(' → ')}
          onClick={() => locate(r)}
        >
          {t(names.get(r.id) || String(r.id))} · {r.path.length} 点{' '}
          <strong>+{formatStat(r.gain)}</strong>
          <small
            style={{
              color: pathColor(r.gain / r.path.length, paths[0].gain / paths[0].path.length),
            }}
          >
            每点 +{formatStat(r.gain / r.path.length)}
            {r.path.length > left ? ' · 超预算' : ''}
          </small>
        </button>
      ))}
    </aside>
  );
}
