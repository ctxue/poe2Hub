import type { Item } from './model';
import type { SearchEquipment } from '../market/search';

export const itemTone = (item: Item) => ({ Magic: 2, Rare: 3, Unique: 4 })[item.rarity] || 1;
export const itemTitle = (item: Item) =>
  [item.name, item.baseType !== item.name ? item.baseType : ''].filter(Boolean).join(' ');
export function ItemTipContent({
  item,
  onSearch,
}: {
  item: Item;
  onSearch?: (item: SearchEquipment) => void;
}) {
  return (
    <>
      {item.properties.length > 0 && (
        <div className="normal type-1">
          {item.properties.map((line, i) => (
            <p key={i}>
              {line.split(/([+-]?\d+(?:\.\d+)?%?)/g).map((part, index) =>
                index % 2 ? (
                  <span className="num" key={index}>
                    {part}
                  </span>
                ) : (
                  part
                ),
              )}
            </p>
          ))}
        </div>
      )}
      {item.requirements.length > 0 && (
        <div className="normal type-1">
          需求: <span className="num">{item.requirements.join(' · ')}</span>
        </div>
      )}
      {item.mods.map((group) => (
        <div className="normal type-2" key={group.label}>
          {group.lines.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      ))}
      {item.pages.map((page, i) => (
        <div className="normal type-2" key={i}>
          {page.name && <p className="tip-skill-name">{page.name}</p>}
          {page.lines.map((line, j) => (
            <p key={j}>{line}</p>
          ))}
        </div>
      ))}
      {item.corrupted && <div className="normal type-5">已腐化</div>}
      {item.flavourText && <div className="normal type-3 tip-flavour">{item.flavourText}</div>}
      {item.description && <div className="normal type-1">{item.description}</div>}
      {item.socketed.length > 0 && (
        <div className="tip-sockets" aria-label="镶嵌内容">
          {item.socketed.map((child, i) => (
            <details key={i}>
              <summary>{child.name}</summary>
              <ItemTipContent item={child} />
            </details>
          ))}
        </div>
      )}
      {onSearch && item.baseType && (
        <button className="tip-search-action" onClick={() => onSearch(item)}>
          查找同底材 ↗
        </button>
      )}
    </>
  );
}
