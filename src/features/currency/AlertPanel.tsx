import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button, Input } from '../../components/ui';
import { Select } from '../../components/ui/select';
import { Sheet } from '../../components/ui/sheet';
import { baseName, divine, fmtTime, type Game, type Row } from './data';
import { conditions, describe, persist, useAlerts, type Rule } from './alerts';
export function AlertPanel({
  open,
  minutes,
  game,
  season,
  row,
  unit,
  close,
}: {
  open: boolean;
  minutes: number;
  game: Game;
  season: string;
  row?: Row;
  unit: string;
  close: () => void;
}) {
  const settings = useAlerts(game);
  const { rules, log } = settings;
  const [kind, setKind] = useState<Rule['kind']>('above'),
    [value, setValue] = useState('');
  const threshold = Number(value);
  const percent = kind === 'rise' || kind === 'fall';
  const valid =
    !!season && !!row && row.item_name !== unit && Number.isFinite(threshold) && threshold > 0;
  return (
    <Sheet
      open={open}
      onOpenChange={(v) => {
        if (!v) close();
      }}
      title="通货价格提醒"
    >
      <div className="market-data-sheet alert-sheet">
        {row && (
          <section aria-label="新增提醒">
            <strong>
              {row.item_name} · 当前买一 {row.buy ?? '—'} {unit}
            </strong>
            {row.item_name === unit ? (
              <p>请先将计价通货切换为{unit === divine ? baseName(game) : divine}。</p>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!valid) return;
                  const rule = {
                    key: row.key,
                    name: row.item_name,
                    season,
                    unit,
                    kind,
                    target: threshold,
                    id: crypto.randomUUID(),
                    hit: false,
                  };
                  if (
                    persist(game, {
                      ...settings,
                      rules: [
                        rule,
                        ...rules.filter(
                          (r) =>
                            r.key !== row.key ||
                            r.kind !== kind ||
                            r.unit !== unit ||
                            r.season !== season,
                        ),
                      ],
                    })
                  )
                    setValue('');
                }}
              >
                <Select
                  aria-label="提醒条件"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as Rule['kind'])}
                >
                  {Object.entries(conditions).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </Select>
                <Input
                  aria-label="触发数值"
                  type="number"
                  step="any"
                  min="0"
                  placeholder="输入数值"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
                <span>{percent ? '%' : unit}</span>
                <Button size="sm" disabled={!valid}>
                  保存提醒
                </Button>
              </form>
            )}
          </section>
        )}
        <div className="alert-sheet-guide">
          <p>每 {minutes} 分钟检查一次，最小化后仍生效。待核实或超过 6 小时的报价会跳过，涨跌幅按近 24 小时的首末有效买一计算。</p>
          <p>再次保存相同通货、计价单位和条件会更新阈值。达到条件时提醒一次，离开区间后再次达到才会提醒。</p>
        </div>
        <section>
          <h3>已设置 · {rules.length}</h3>
          {!rules.length && <p>暂无提醒。可在通货行点击铃铛添加。</p>}
          {rules.map((r) => (
            <div className="alert-rule" key={r.id}>
              <div>
                {describe(r)}
                <small>{season !== r.season ? '赛季不匹配' : r.hit ? '已触发' : '监测中'}</small>
              </div>
              <Button
                size="sm"
                variant="ghost"
                aria-label={'删除提醒' + r.name}
                onClick={() =>
                  persist(game, { ...settings, rules: rules.filter((x) => x.id !== r.id) })
                }
              >
                <Trash2 size={14} />
              </Button>
            </div>
          ))}
        </section>
        <section>
          <h3>最近触发</h3>
          {!log.length && <p>暂无记录</p>}
          {log.map((l, i) => (
            <p key={i}>
              {fmtTime(l.at)}　{l.text}
            </p>
          ))}
        </section>
      </div>
    </Sheet>
  );
}
