import { useState, useEffect } from 'react';
import { FolderOpen, Trash2 } from 'lucide-react';
import { Button, Input } from '../../components/ui';
import { Sheet } from '../../components/ui/sheet';
import { toast } from '../../lib/message';
import { listPlans, restorePlan, removePlan, type Plan } from './archive';
import type { PobBuild } from './pob';
import { statLabels, formatStat, type EngineSnapshot } from './pobEngine';
import './plans.css';
export type Restore = (build: PobBuild) => void;
export function Plans({
  game,
  state,
  save,
  restore,
  busy,
  active = true,
}: {
  game: string;
  state?: EngineSnapshot;
  save?: (name: string) => void;
  restore: Restore;
  busy?: boolean;
  active?: boolean;
}) {
  const [open, setOpen] = useState(false),
    [name, setName] = useState(''),
    [plans, setPlans] = useState<Plan[]>([]),
    [ids, setIds] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<{ id: string; action: '删除' | '恢复' }>();
  useEffect(() => {
    if (!open) return;
    let live = true;
    function load() {
      listPlans(game)
        .then((rows) => {
          if (live) {
            setPlans(rows);
            setIds((prev) => prev.filter((id) => rows.some((r) => r.id === id)));
          }
        })
        .catch(() => toast.error('读取本地存档失败'));
    }
    load();
    window.addEventListener('plans-changed', load);
    return () => {
      live = false;
      window.removeEventListener('plans-changed', load);
    };
  }, [open, game]);
  const selected = ids.map((id) => plans.find((p) => p.id === id)).filter((p): p is Plan => !!p);
  const columns = [...(state ? [{ name: '当前构筑', stats: state.stats.stats }] : []), ...selected];
  async function execute(p: Plan, action: '恢复' | '删除') {
    if (confirm?.id !== p.id || confirm.action !== action) {
      setConfirm({ id: p.id, action });
      return;
    }
    setConfirm(undefined);
    try {
      if (action === '删除') await removePlan(p.id);
      else {
        restore(await restorePlan(p));
        setOpen(false);
        setIds([]);
      }
    } catch (e) {
      toast.error(String(e));
    }
  }
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setOpen(true);
          setConfirm(undefined);
        }}
      >
        <FolderOpen size={14} />
        构筑存档
      </Button>
      <Sheet open={active && open} onOpenChange={setOpen} title="构筑存档与对比">
        <div className="plan-body">
          {state && save && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim() && !busy) {
                  save(name.trim());
                  setName('');
                }
              }}
            >
              <Input
                aria-label="存档名称"
                placeholder="给当前方案命名"
                value={name}
                maxLength={48}
                onChange={(e) => setName(e.target.value)}
              />
              <Button size="sm" disabled={busy || !name.trim()}>
                另存方案
              </Button>
            </form>
          )}
          <p>仅保存在本机，普通和模拟模式各保留最近 5 个自动版本。勾选最多两个存档对比。</p>
          {!plans.length && <p>暂无存档，导入角色或新建模拟后即可保存。</p>}
          <div className="plan-list">
            {plans.map((p) => (
              <div key={p.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={ids.includes(p.id)}
                    disabled={!ids.includes(p.id) && ids.length >= 2}
                    onChange={(e) =>
                      setIds(e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id))
                    }
                  />
                  <span>
                    <strong>{p.name}</strong>
                    <small>
                      {p.simulation ? '模拟' : '普通'} · {p.character} ·{' '}
                      {new Date(p.time).toLocaleString('zh-CN')}
                    </small>
                  </span>
                </label>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void execute(p, '恢复')}
                >
                  恢复
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={'删除' + p.name}
                  onClick={() => void execute(p, '删除')}
                >
                  <Trash2 size={14} />
                </Button>
                {confirm?.id === p.id && (
                  <section>
                    {confirm.action === '恢复'
                      ? '将替换对应模式下的构筑，未保存的修改会丢失。'
                      : '删除后无法找回。'}
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void execute(p, confirm.action)}
                    >
                      确认{confirm.action}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirm(undefined)}>
                      取消
                    </Button>
                  </section>
                )}
              </div>
            ))}
          </div>
          {columns.length > 1 && (
            <>
              <p>按保存时的 PoB 结果对比，颜色表示相对首列的增减。请核对技能与配置是否一致。</p>
              <table>
                <thead>
                  <tr>
                    <th>属性</th>
                    {columns.map((c, i) => (
                      <th key={i}>{c.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(statLabels).map(([key, label]) => {
                    const first = columns[0].stats[key];
                    if (!columns.some((c) => typeof c.stats[key] === 'number')) return null;
                    return (
                      <tr key={key}>
                        <td>{label}</td>
                        {columns.map(({ stats }, i) => {
                          const v = stats[key];
                          const diff =
                            typeof v === 'number' && typeof first === 'number' ? v - first : 0;
                          return (
                            <td
                              key={i}
                              style={{
                                color: diff > 0 ? '#73d6b0' : diff < 0 ? '#ff9999' : undefined,
                              }}
                            >
                              {typeof v === 'number' ? formatStat(v, key) : '—'}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </div>
      </Sheet>
    </>
  );
}
