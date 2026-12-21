import { useEffect, useState } from 'react';
import { Button, Input } from '../../components/ui';
import { Select } from '../../components/ui/select';
import { pobAction } from './pobEngine';
import type { Translate } from './pobLocale';
import { toast } from '../../lib/message';
export interface ItemRoll {
  section: string;
  index: number;
  text: string;
  selected: number | null;
  reason?: string;
  options: { text: string; range: number; numbers: number[] }[];
}
export function ItemRollEditor({
  game,
  itemId,
  revision,
  t,
  act,
  onDone,
}: {
  game: string;
  itemId: number;
  revision: number;
  t: Translate;
  act: (action: string, params: Record<string, unknown>) => Promise<void>;
  onDone: () => void;
}) {
  const [rows, setRows] = useState<ItemRoll[]>([]),
    [loading, setLoading] = useState(true),
    [pending, setPending] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    setLoading(true);
    pobAction<{ modifiers: ItemRoll[] }>(game, 'item_rolls', { itemId, revision })
      .then((result) => {
        if (alive) {
          setRows(result.modifiers);
          setDrafts({});
        }
      })
      .catch((error) => toast.error(String(error)))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [game, itemId, revision]);
  async function apply(row: ItemRoll, option: number) {
    setPending(true);
    try {
      await act('edit_roll', { itemId, section: row.section, index: row.index, option });
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="item-roll-editor">
      <header>
        <strong>编辑装备数值</strong>
        <Button size="sm" variant="ghost" onClick={onDone}>
          完成
        </Button>
      </header>
      <p>仅修改已确认范围的当前词条，用于本地模拟。未识别阶级、固定值及复合词条暂不开放。</p>
      {loading && rows.length === 0 ? (
        <p>正在读取原生词条范围…</p>
      ) : (
        rows.map((row) => {
          const key = `${row.section}:${row.index}`;
          const selected = row.selected ? row.options[row.selected - 1] : undefined;
          const scalar =
            row.options.length > 0 && row.options.every((option) => option.numbers.length === 1);
          const values = row.options.map((option) => option.numbers[0]);
          return (
            <div className="item-roll-field" key={key}>
              <div>{t(selected?.text || row.text)}</div>
              {row.options.length > 0 ? (
                <label>
                  <small>
                    {scalar
                      ? `范围 ${Math.min(...values)} ～ ${Math.max(...values)}`
                      : '原生联动区间（保持多项数值关系）'}
                  </small>
                  {scalar ? (
                    <Input
                      type="number"
                      step="any"
                      min={Math.min(...values)}
                      max={Math.max(...values)}
                      value={drafts[key] ?? String(selected?.numbers[0] ?? '')}
                      disabled={pending}
                      onChange={(event) =>
                        setDrafts((previous) => ({ ...previous, [key]: event.target.value }))
                      }
                      onBlur={(event) => {
                        const value = Number(event.target.value);
                        const index = row.options.findIndex(
                          (option) => Math.abs(option.numbers[0] - value) < 1e-8,
                        );
                        if (event.target.value.trim() === '' || index < 0) {
                          toast.error('数值超出当前词条的合法范围');
                          setDrafts((previous) => {
                            const next = { ...previous };
                            delete next[key];
                            return next;
                          });
                        } else if (index + 1 !== row.selected) void apply(row, index + 1);
                      }}
                    />
                  ) : (
                    <Select
                      aria-label={`调整 ${t(row.text)}`}
                      value={row.selected ?? ''}
                      disabled={pending}
                      onChange={(event) => void apply(row, Number(event.target.value))}
                    >
                      {row.options.map((option, index) => (
                        <option key={index} value={index + 1}>
                          {t(option.text)}
                        </option>
                      ))}
                    </Select>
                  )}
                </label>
              ) : (
                <small className="roll-locked">{row.reason}</small>
              )}
            </div>
          );
        })
      )}
      {!loading && !rows.length && <p>此装备没有可编辑的数值词条。</p>}
    </div>
  );
}
