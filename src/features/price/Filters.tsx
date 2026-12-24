import { useMemo, useState } from 'react';
import { Plus, RotateCcw, Search, SlidersHorizontal } from 'lucide-react';
import { Button, Input } from '../../components/ui';
import { StatField } from './StatField';
import { Switch } from '../../components/ui/switch';
import { Badge } from '../../components/ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover';
import type { TradeCatalog } from '../market/nativeTrade';
import { adjust, compact, draftFor, part, rarities, type Draft } from './equipment';
import type { PriceModel } from './usePriceCheck';

function AddStat({
  catalog,
  draft,
  change,
}: {
  catalog: TradeCatalog;
  draft: Draft;
  change: (d: Draft) => void;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const choices = useMemo(() => {
    if (!open) return [];
    const words = q.split(/\s+/).map(compact);
    const found = [];
    for (const g of catalog.stats) {
      for (const stat of g.entries) {
        if (draft.parts.some((p) => p.id === stat.id)) continue;
        if (words.every((w) => compact(stat.text + g.label).includes(w))) found.push({ stat, g });
        if (found.length === 45) return found;
      }
    }
    return found;
  }, [catalog, draft, q, open]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline">
          <Plus />
          添加词缀
        </Button>
      </PopoverTrigger>
      <PopoverContent className="pc-chooser" align="start">
        <Input
          value={q}
          placeholder="搜索市集词缀，如 生命上限"
          aria-label="搜索市集词缀"
          onChange={(e) => setQ(e.target.value)}
        />
        <div>
          {choices.map(({ stat, g }) => (
            <Button
              key={stat.id}
              variant="ghost"
              onClick={() => {
                change({
                  ...draft,
                  customized: true,
                  parts: [
                    ...draft.parts,
                    part(stat, g.id, Math.max(0, ...draft.parts.map((p) => p.key)) + 1),
                  ],
                });
                setOpen(false);
                setQ('');
              }}
            >
              <small>{g.label}</small>
              {stat.text}
            </Button>
          ))}
          {!choices.length && <p>没有其他匹配项</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function Filters({ model: m }: { model: PriceModel }) {
  const d = m.draft!,
    c = m.catalog!;
  const patch = (fields: Partial<Draft>) => m.updateDraft({ ...d, ...fields, customized: true });
  const i = d.item;
  return (
    <div className="pc-stack">
      <div className="pc-row">
        <SlidersHorizontal size={15} />
        <strong>词缀微调</strong>
        <Badge variant="secondary">
          {d.parts.filter((p) => p.enabled).length} / {d.parts.length}
        </Badge>
        <Button
          variant="ghost"
          size="sm"
          className="pc-push"
          onClick={() => m.updateDraft(draftFor(i, c))}
        >
          <RotateCcw />
          恢复精准
        </Button>
      </div>
      <div className="pc-row pc-wrap">
        <Badge variant="outline">{i.base}</Badge>
        {i.level && <small>物等 {i.level}</small>}
        {!i.unidentified && (
          <label>
            <Switch
              checked={d.sameRarity}
              onCheckedChange={(sameRarity) => patch({ sameRarity })}
            />
            {i.rarity === 'base' ? '普通' : rarities[i.rarity]}
          </label>
        )}
        {(i.rarity === 'base' || i.text.includes('--------')) && (
          <label>
            <Switch
              checked={d.sameCorruption}
              onCheckedChange={(sameCorruption) => patch({ sameCorruption })}
            />
            {i.corrupted ? '已腐化' : '未腐化'}
          </label>
        )}
      </div>
      <div className="pc-row pc-meta">
        <label>
          最低物等
          <Input
            value={d.level}
            placeholder="不限"
            inputMode="numeric"
            onChange={(e) => patch({ level: e.target.value })}
          />
        </label>
        <label>
          最少符文孔
          <Input
            value={d.sockets}
            placeholder="不限"
            inputMode="numeric"
            onChange={(e) => patch({ sockets: e.target.value })}
          />
        </label>
      </div>
      <div className="pc-row pc-wrap">
        <AddStat catalog={c} draft={d} change={m.updateDraft} />
        <Button
          size="sm"
          variant="secondary"
          disabled={!d.parts.some((r) => r.enabled && r.numeric)}
          title="保留当前下限并下调 10%，取消上限"
          onClick={() => m.updateDraft(adjust(d, 10))}
        >
          放宽 10%
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!d.parts.length}
          onClick={() => patch({ parts: d.parts.map((r) => ({ ...r, min: '', max: '' })) })}
        >
          不限数值
        </Button>
      </div>
      <div>
        {d.parts.some((p) => p.numeric) && (
          <div className="pc-stat pc-stat-caption">
            <small>匹配条件</small>
            <small>最低</small>
            <small>最高</small>
          </div>
        )}
        {d.parts.map((row) => (
          <StatField
            key={row.key}
            row={row}
            category={c.stats.find((g) => g.id === row.kind)?.label || row.kind}
            onChange={(v) => patch({ parts: d.parts.map((r) => (r === row ? { ...r, ...v } : r)) })}
            remove={() => patch({ parts: d.parts.filter((r) => r !== row) })}
          />
        ))}
      </div>
      {!!d.unmatched.length && (
        <details className="pc-warn">
          <summary>有 {d.unmatched.length} 行未参与匹配，可手动补充</summary>
          {d.unmatched.map((s, i) => (
            <div key={i}>{s}</div>
          ))}
        </details>
      )}
      <div className="pc-apply">
        <Button size="sm" disabled={!!m.loading} onClick={() => void m.lookup({ text: i.text }, d)}>
          <Search />
          按当前条件查价
        </Button>
      </div>
    </div>
  );
}
