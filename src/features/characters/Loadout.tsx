import { SegmentedControl } from '../../components/ui/segmented-control';
import type { ReactNode } from 'react';
import type { Item, Character } from './model';
import { Button } from '../../components/ui';
import { Gem, Shield, Swords } from 'lucide-react';
import { useState, type FocusEvent, type MouseEvent, type PointerEvent } from 'react';

export const slotNames: Record<string, string> = {
  Helm: '头盔',
  BodyArmour: '胸甲',
  Gloves: '手套',
  Boots: '鞋子',
  Belt: '腰带',
  Amulet: '项链',
  Ring: '戒指 1',
  Ring2: '戒指 2',
  Weapon: '主手',
  Offhand: '副手',
  Weapon2: '备用主手',
  Offhand2: '备用副手',
  Weapon3: '第三组主手',
  Offhand3: '第三组副手',
  Flask: '药剂',
  Flask0: '生命药剂',
  Flask1: '魔力药剂',
  Flask2: '咒符 1',
  Flask3: '咒符 2',
  Flask4: '咒符 3',
  AscendancySkills: '升华技能',
  SkillSlots: '技能',
  Charm: '咒符',
};
const equipmentOrder = [
  'Weapon',
  'Offhand',
  'Weapon2',
  'Offhand2',
  'Helm',
  'BodyArmour',
  'Gloves',
  'Boots',
  'Amulet',
  'Ring',
  'Ring2',
  'Belt',
  'Flask0',
  'Flask1',
  'Flask2',
  'Flask3',
  'Flask4',
];
export function orderedEquipment(items: Item[]) {
  const rank = (item: Item) => {
    const index = equipmentOrder.indexOf(item.slot);
    return index < 0 ? equipmentOrder.length : index;
  };
  return [...items].sort((a, b) => rank(a) - rank(b));
}
export type InspectKind = '装备' | '技能' | '珠宝' | '镶嵌内容';
export type Inspect = (
  item: Item,
  event: MouseEvent<HTMLButtonElement> | FocusEvent<HTMLButtonElement>,
  kind: InspectKind,
) => void;

export function inspectOnHover(onInspect: Inspect, item: Item, kind: InspectKind) {
  return {
    onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType !== 'touch') onInspect(item, event, kind);
    },
    onFocus: (event: FocusEvent<HTMLButtonElement>) => {
      if (event.currentTarget.matches(':focus-visible')) onInspect(item, event, kind);
    },
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if ('pointerType' in event.nativeEvent && event.nativeEvent.pointerType === 'touch')
        onInspect(item, event, kind);
    },
  };
}
const positions = [
  ['Weapon', 'weapon'],
  ['Offhand', 'offhand'],
  ['Helm', 'helm'],
  ['BodyArmour', 'body'],
  ['Gloves', 'gloves'],
  ['Boots', 'boots'],
  ['Belt', 'belt'],
  ['Amulet', 'amulet'],
  ['Ring', 'ring'],
  ['Ring2', 'ring2'],
  ['Flask0', 'life'],
  ['Flask1', 'mana'],
] as const;

function Artwork({ item }: { item: Item }) {
  const [failed, setFailed] = useState('');
  return item.icon && item.icon !== failed ? (
    <img
      src={item.icon}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(item.icon || '')}
    />
  ) : (
    <Gem size={24} />
  );
}
export function EquipmentBoard({
  items,
  selected,
  onInspect,
  onDismiss,
  onEmpty,
  weaponSet: controlledWeaponSet,
  weaponSetCount = 2,
  onWeaponSet,
  game,
  tradeDragging = false,
  pendingSlots = [],
  actions,
}: {
  items: Item[];
  selected?: Item;
  onInspect: Inspect;
  onDismiss: () => void;
  onEmpty?: (slot: string) => void;
  weaponSet?: number;
  weaponSetCount?: number;
  onWeaponSet?: (set: number) => void;
  game?: string;
  tradeDragging?: boolean;
  pendingSlots?: readonly string[];
  actions?: ReactNode;
}) {
  const [localWeaponSet, setWeaponSet] = useState(1);
  const weaponSet = controlledWeaponSet ?? localWeaponSet;
  const placed = new Set<Item>();
  const find = (slot: string) => {
    const item = items.find((item) => item.slot === slot);
    if (item) placed.add(item);
    return item;
  };
  function slotButton(slot: string, area: string) {
    const item = find(slot);
    const pending = pendingSlots.includes(slot);
    const inspecting = item && item.id === selected?.id && item.slot === selected.slot;
    const name =
      game === 'poe1' && /^Flask\d$/.test(slot)
        ? `药剂 ${Number(slot.slice(-1)) + 1}`
        : slotNames[slot] || slot;
    return (
      <div
        key={slot}
        data-equipment-slot={slot}
        data-equipment-game={game}
        aria-busy={pending || undefined}
        className={`gear-slot gear-${area} ${inspecting ? 'is-selected' : ''} ${tradeDragging ? 'is-drop-target' : ''}`}
        style={{ gridArea: area }}
      >
        <button
          className="gear-item"
          disabled={pending || (!item && !onEmpty)}
          aria-label={`${name}：${pending ? '正在试穿' : (item?.name ?? '未装备')}`}
          aria-haspopup={item ? 'dialog' : undefined}
          aria-expanded={item ? !!inspecting : undefined}
          aria-controls={item ? 'item-tip' : undefined}
          {...(item
            ? inspectOnHover(onInspect, item, '装备')
            : { onClick: () => onEmpty?.(slot) })}
        >
          <span className="gear-label">{name}</span>
          <span className="gear-art">
            {item ? (
              <Artwork item={item} />
            ) : area === 'weapon' ? (
              <Swords size={24} />
            ) : (
              <Shield size={22} />
            )}
          </span>
          <span className={`gear-name rarity-${item?.rarity || ''}`}>
            {item ? item.name : onEmpty ? '添加装备' : '未装备'}
          </span>
        </button>
        {item && item.socketed.length > 0 && (
          <div className="gear-sockets" aria-label={`${name}镶嵌内容`}>
            {item.socketed.map((gem, index) => (
              <button
                key={`${gem.id}-${index}`}
                disabled={pending}
                aria-label={`查看${gem.name}`}
                aria-haspopup="dialog"
                aria-controls="item-tip"
                {...inspectOnHover(onInspect, gem, '镶嵌内容')}
              >
                <Artwork item={gem} />
              </button>
            ))}
          </div>
        )}
        <span className="gear-loading" aria-hidden="true" />
      </div>
    );
  }
  const board = positions.map(([slot, area]) =>
    slotButton(
      weaponSet > 1 && (slot === 'Weapon' || slot === 'Offhand') ? `${slot}${weaponSet}` : slot,
      area,
    ),
  );
  const charms = ['Flask2', 'Flask3', 'Flask4'].map((slot) => slotButton(slot, slot.toLowerCase()));
  const other = orderedEquipment(
    items.filter(
      (item) =>
        !placed.has(item) &&
        !['Weapon', 'Offhand', 'Weapon2', 'Offhand2', 'Weapon3', 'Offhand3'].includes(item.slot),
    ),
  );
  return (
    <section className="loadout-board" aria-label="装备部位面板">
      <header className="loadout-heading">
        <div>
          <h2>当前装备</h2>
          <p>悬停查看装备属性与镶嵌内容</p>
        </div>
        <div className="loadout-actions">
          {!onWeaponSet && (
            <SegmentedControl
              value={String(weaponSet)}
              onValueChange={(value) => {
                onDismiss();
                setWeaponSet(Number(value));
              }}
              label="武器组"
              options={Array.from({ length: weaponSetCount }, (_, index) => ({
                value: String(index + 1),
                label: `武器 ${['I', 'II', 'III'][index]}`,
              }))}
            />
          )}
          {actions}
        </div>
      </header>
      <div className="equipment-board">
        {board}
        <div className="charm-slots">{charms}</div>
      </div>
      {other.length > 0 && (
        <div className="extra-equipment">
          <h3>其他装备</h3>
          {other.map((item, index) => (
            <button
              key={`${item.id}-${index}`}
              aria-haspopup="dialog"
              aria-controls="item-tip"
              {...inspectOnHover(onInspect, item, '装备')}
            >
              <Artwork item={item} />
              <span>{item.name}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
export function JewelsBoard({
  jewels,
  onInspect,
}: {
  jewels: Character['jewels'];
  onInspect: Inspect;
}) {
  return (
    <section className="jewels-board" aria-label="角色珠宝">
      <header className="loadout-heading">
        <div>
          <h2>
            珠宝 <span>{jewels.length}</span>
          </h2>
          <p>点击查看珠宝属性</p>
        </div>
      </header>
      {jewels.length ? (
        <div className="jewel-loadouts">
          {jewels.map((jewel, index) => (
            <Button
              variant="outline"
              className="jewel-card"
              key={`${jewel.slotId}-${index}`}
              aria-label={`珠宝：${jewel.item.name}`}
              aria-haspopup="dialog"
              aria-controls="item-tip"
              onClick={(event) => onInspect(jewel.item, event, '珠宝')}
            >
              <span className="jewel-art">
                <Artwork item={jewel.item} />
              </span>
              <strong>{jewel.item.name}</strong>
              <small>{jewel.slot || jewel.slotId}</small>
            </Button>
          ))}
        </div>
      ) : (
        <p>该分享未提供珠宝。</p>
      )}
    </section>
  );
}

export function SkillsBoard({
  items,
  selected,
  onInspect,
  compact = false,
}: {
  items: Item[];
  selected?: Item;
  onInspect: Inspect;
  compact?: boolean;
}) {
  return (
    <section className={`skills-board ${compact ? 'compact-skills' : ''}`} aria-label="技能组合">
      <header className="loadout-heading">
        <div>
          <h2>
            技能组合 <span>{items.length}</span>
          </h2>
          <p>{compact ? '点击图标查看技能与辅助宝石' : '点击技能或辅助宝石查看详情'}</p>
        </div>
      </header>
      {items.length ? (
        <div className="skill-loadouts">
          {items.map((item, index) => (
            <article className="skill-loadout" key={`${item.id}-${index}`}>
              <button
                className={`skill-main ${selected === item ? 'is-selected' : ''}`}
                aria-label={`技能：${item.name}`}
                title={item.name}
                aria-haspopup="dialog"
                aria-expanded={selected === item}
                aria-controls="item-tip"
                onClick={(event) => onInspect(item, event, '技能')}
              >
                <span className="skill-art">
                  <Artwork item={item} />
                </span>
                <span>
                  <strong>{item.name}</strong>
                  <small>
                    {item.properties.find((line) => line.startsWith('等级')) ||
                      slotNames[item.slot] ||
                      '技能'}
                  </small>
                </span>
              </button>
              <div className="skill-supports" aria-label={`${item.name}镶嵌内容`}>
                {item.socketed.length ? (
                  item.socketed.map((gem, index) => (
                    <button
                      key={`${gem.id}-${index}`}
                      title={gem.name}
                      aria-label={`查看${gem.name}`}
                      aria-haspopup="dialog"
                      aria-controls="item-tip"
                      onClick={(event) => onInspect(gem, event, '镶嵌内容')}
                    >
                      <Artwork item={gem} />
                      <span>{gem.name}</span>
                    </button>
                  ))
                ) : (
                  <span className="no-supports">未镶嵌辅助宝石</span>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <p>该分享未提供技能。</p>
      )}
    </section>
  );
}
