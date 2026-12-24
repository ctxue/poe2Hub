import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Switch } from '../../components/ui/switch';
import { adjust, rarities, type Draft } from './equipment';
import { StatField } from './StatField';

export function OverlayFilters({
  draft,
  update,
  reset,
  pending,
}: {
  draft: Draft;
  update: (draft: Draft) => void;
  reset: () => void;
  pending: boolean;
}) {
  const patch = (fields: Partial<Draft>) => update({ ...draft, ...fields, customized: true });
  const { item, parts } = draft;
  const hasNumbers = parts.some((p) => p.enabled && p.numeric);
  return (
    <fieldset disabled={pending} className="filters">
      <div className="tools">
        <b>
          词缀 {parts.filter((p) => p.enabled).length}/{parts.length}
        </b>
        <Button
          variant="ghost"
          size="sm"
          disabled={!hasNumbers}
          onClick={() => update(adjust(draft, 10))}
        >
          放宽 10%
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!hasNumbers}
          onClick={() => patch({ parts: parts.map((p) => ({ ...p, min: '', max: '' })) })}
        >
          不限数值
        </Button>
        <Button variant="ghost" size="sm" onClick={reset}>
          恢复精准
        </Button>
      </div>
      <div className="fields">
        {!!parts.length && (
          <div className="caption">
            <span>匹配条件</span>
            <span>最低</span>
            <span>最高</span>
          </div>
        )}
        {parts.map((row) => (
          <StatField
            key={row.key}
            row={row}
            onChange={(values) =>
              patch({ parts: parts.map((p) => (p === row ? { ...p, ...values } : p)) })
            }
          />
        ))}
        {draft.unmatched.length > 0 && (
          <details>
            <summary>有 {draft.unmatched.length} 行未参与匹配</summary>
            {draft.unmatched.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </details>
        )}
        <div className="meta">
          {!item.unidentified && (
            <label>
              <Switch
                checked={draft.sameRarity}
                onCheckedChange={(sameRarity) => patch({ sameRarity })}
              />
              {item.rarity === 'base' ? '普通' : rarities[item.rarity]}
            </label>
          )}
          <label>
            <Switch
              checked={draft.sameCorruption}
              onCheckedChange={(sameCorruption) => patch({ sameCorruption })}
            />
            {item.corrupted ? '已腐化' : '未腐化'}
          </label>
          <label>
            物等 ≥
            <Input
              inputMode="numeric"
              value={draft.level}
              placeholder="不限"
              onChange={(e) => patch({ level: e.target.value })}
            />
          </label>
          <label>
            孔 ≥
            <Input
              inputMode="numeric"
              value={draft.sockets}
              placeholder="不限"
              onChange={(e) => patch({ sockets: e.target.value })}
            />
          </label>
        </div>
      </div>
    </fieldset>
  );
}
