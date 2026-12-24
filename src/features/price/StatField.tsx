import { X } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { Switch } from '../../components/ui/switch';
import type { Part } from './equipment';

export function StatField({
  row,
  category,
  onChange,
  remove,
}: {
  row: Part;
  category?: string;
  onChange: (patch: Partial<Part>) => void;
  remove?: () => void;
}) {
  const range = /#\s*[-~至到]\s*#/.test(row.label);
  return (
    <div className="pc-stat" data-disabled={!row.enabled}>
      <Switch
        checked={row.enabled}
        aria-label={'筛选 ' + row.source}
        onCheckedChange={(enabled) => onChange({ enabled })}
      />
      <span title={row.label}>
        {row.kind !== 'explicit' && <small>{category ?? '附加'} · </small>}
        {row.source}
        {range && <small> · 均值</small>}
      </span>
      {row.options ? (
        <Select
          aria-label={row.label}
          value={row.option ?? ''}
          disabled={!row.enabled}
          onChange={(e) => onChange({ option: e.target.value || undefined })}
        >
          <option value="">选择条件</option>
          {row.options.options
            .filter((o) => o.id != null)
            .map((o) => (
              <option key={o.id} value={String(o.id)}>
                {o.text}
              </option>
            ))}
        </Select>
      ) : row.numeric ? (
        <div className="pc-range">
          {(['min', 'max'] as const).map((k, i) => (
            <Input
              key={k}
              disabled={!row.enabled}
              value={row[k]}
              inputMode="decimal"
              placeholder={i ? '最大' : '最小'}
              aria-label={row.source + (i ? '最大值' : '最小值')}
              onChange={(e) => onChange({ [k]: e.target.value })}
            />
          ))}
        </div>
      ) : (
        <small>存在即可</small>
      )}
      {remove && (
        <Button size="icon" variant="ghost" aria-label={'移除 ' + row.source} onClick={remove}>
          <X />
        </Button>
      )}
    </div>
  );
}
