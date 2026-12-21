import { useState } from 'react';
import { Button, Input } from '../../components/ui';
import { Sheet } from '../../components/ui/sheet';
import type { Item } from './model';
import { inspectOnHover, type Inspect } from './Loadout';
export function OwnedEquipment({
  open,
  onOpenChange,
  items,
  equipped,
  onInspect,
  onEquip,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: Item[];
  equipped: Set<string>;
  onInspect: Inspect;
  onEquip: (id: number) => void;
}) {
  const [query, setQuery] = useState('');
  const filtered = items.filter((item) =>
    `${item.name} ${item.baseType}`.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <Sheet title="本地装备仓库" open={open} onOpenChange={onOpenChange}>
      <section className="owned-equipment">
        <p>卸下或被替换的装备会保留在这里。只影响当前本地构筑。</p>
        <Input
          placeholder="搜索自己的装备…"
          aria-label="搜索本地装备"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="owned-equipment-list">
          {filtered.map((item) => (
            <article key={item.id}>
              <button
                aria-haspopup="dialog"
                aria-controls="item-tip"
                {...inspectOnHover(onInspect, item, '装备')}
              >
                {item.icon && <img src={item.icon} alt="" />}
                <span>
                  <strong>{item.name}</strong>
                  <small>{item.baseType}</small>
                </span>
              </button>
              <Button
                size="sm"
                variant="outline"
                disabled={equipped.has(item.id)}
                onClick={() => onEquip(Number(item.id))}
              >
                {equipped.has(item.id) ? '已穿戴' : '穿戴'}
              </Button>
            </article>
          ))}
          {!filtered.length && <p>没有匹配的装备。</p>}
        </div>
      </section>
    </Sheet>
  );
}
