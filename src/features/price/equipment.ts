import { plainText } from '../characters/model';
import {
  buildTradeQuery,
  type FilterValue,
  type StatRow,
  type TradeCatalog,
  type TradeStat,
} from '../market/nativeTrade';

export const rarities = {
  normal: '普通',
  magic: '魔法',
  rare: '稀有',
  unique: '传奇',
  currency: '通货',
  base: '仅底材',
} as const;
type Rarity = keyof typeof rarities;
const rarityMap: Record<string, Rarity> = {
  普通: 'normal',
  一般: 'normal',
  normal: 'normal',
  魔法: 'magic',
  magic: 'magic',
  稀有: 'rare',
  rare: 'rare',
  暗金: 'unique',
  传奇: 'unique',
  unique: 'unique',
  通货: 'currency',
  货币: 'currency',
  currency: 'currency',
  可堆叠通货: 'currency',
};
export type Equipment = {
  text: string;
  name: string;
  base: string;
  rarity: Rarity;
  corrupted: boolean;
  unidentified: boolean;
  level?: number;
  sockets?: number;
  stack: number;
  mods: { text: string; kind: string }[];
};
export type Part = StatRow & {
  source: string;
  kind: string;
  numeric: boolean;
  options?: TradeStat['option'];
};
export type Draft = {
  item: Equipment;
  parts: Part[];
  unmatched: string[];
  level: string;
  sockets: string;
  sameCorruption: boolean;
  sameRarity: boolean;
  customized?: boolean;
};
const clean = (s: string) => plainText(s).normalize('NFKC').replace(/−|–/g, '-').trim();
export const compact = (s: string) => clean(s).replace(/\s+/g, '').toLowerCase();
const types = [
  ['implicit', '固有|隐式|固定|基底|基底词缀|隐性|implicit'],
  ['rune', '符文|增幅|rune|augment'],
  ['enchant', '附魔|enchant'],
  ['fractured', '分裂|破裂|fractured'],
  ['crafted', '工艺|大师|crafted'],
  ['desecrated', '亵渎|desecrated'],
].map(([id, pattern]) => ({
  id,
  tag: new RegExp('(?:^|[({ ])(?:' + pattern + ')(?:[ )}]|$)', 'i'),
}));
const textMod = (s: string) =>
  clean(s)
    .replace(
      /\s*\((?:[+\-]?\d+(?:\.\d+)?\s*(?:-|至|到)\s*[+\-]?\d+(?:\.\d+)?%?|augmented|增强|已增幅|未满足|unmet)\)/gi,
      '',
    )
    .replace(
      /\s*\((?:implicit|rune|augment|crafted|fractured|enchant|desecrated|固有|隐式|隐性|基底|固定|符文|增幅|分裂|破裂|工艺|附魔|亵渎)\)$/i,
      '',
    )
    .trim();
const noMod =
  /^(?:物品等级|物品类别|物品种类|物品类型|品质|插槽|需求|需要|需求等级|等级|力量|敏捷|智慧|智力|护甲|闪避值?|能量护盾|格挡几率|物理伤害|混沌伤害|元素伤害|暴击几率|攻击速度|每秒攻击次数|精神|堆叠数量|堆叠上限|备注|Item Level|Level|Quality|Sockets|Requirements|Item Class|Stack Size|Armour|Evasion Rating|Energy Shield|Note)\s*[:：]|^(?:已腐化|腐化|未鉴定|未辨识|已复制|已鉴定|Corrupted|Unidentified|Mirrored|不可交易|已绑定|需求|已分裂|分裂物品|Fractured Item)$|^(?:按住|右键点击|将此物品|放入|按下|Shift click)/i;

export function parseItem(raw: string): Equipment {
  if (raw.length > 32768) throw Error('物品文本过长，请一次复制一件物品');
  const blocks = raw
    .trim()
    .split(/^\s*-{6,}\s*$/m)
    .map((b) => b.split(/\r?\n/).map(clean).filter(Boolean));
  const header = blocks[0];
  const at = header.findIndex((l) => /^(?:物品)?(?:稀有度|Rarity)\s*:/i.test(l));
  if (
    at < 0 ||
    at > 3 ||
    blocks.length < 2 ||
    blocks
      .slice(1)
      .flat()
      .some((l) => /^(?:物品)?(?:稀有度|Rarity)\s*:/i.test(l))
  )
    throw Error('请复制一件完整物品，包括稀有度、名称和分隔线');
  const rarity = rarityMap[compact(header[at].split(':')[1] ?? '')];
  // A local price label can be part of the copied display name, never the trade base.
  const names = header.slice(at + 1).map((n) => n.replace(/\s*\(\d+(?:\.\d+)?[de]\)$/i, ''));
  if (
    !rarity ||
    !Object.hasOwn(rarities, rarity) ||
    !names.length ||
    names.length > 2 ||
    names.some((n) => n.length > 100)
  )
    throw Error('无法识别物品头部，请使用国服中文物品文本');
  const lines = blocks.slice(1).flat();
  const levelIndex = lines.findIndex((l) => /^(物品等级|Item Level)\s*:/i.test(l));
  const level = Number(lines[levelIndex]?.match(/\d+/)?.[0]) || undefined;
  const socketText = lines
    .find((l) => /^(插槽|Sockets)\s*:/i.test(l))
    ?.split(':')[1]
    ?.trim();
  const stack =
    Number(
      lines
        .find((l) => /^(堆叠数量|堆叠上限|堆叠大小|Stack Size)\s*:/i.test(l))
        ?.replaceAll(',', '')
        .match(/\d+/)?.[0],
    ) || 1;
  const item: Equipment = {
    text: raw.trim(),
    name: names[0],
    base: names[names.length - 1],
    rarity,
    corrupted: lines.some((l) => /^(已腐化|腐化|Corrupted)$/i.test(l)),
    unidentified: lines.some((l) => /^(未鉴定|未辨识|Unidentified)$/i.test(l)),
    level,
    sockets:
      socketText && socketText !== '0'
        ? Number(socketText) || socketText.split(/[-\s]+/).length
        : undefined,
    stack,
    mods: [],
  };
  if (rarity === 'currency' || item.unidentified) return item;
  let kind = 'explicit';
  for (const l of lines.slice(levelIndex + 1)) {
    if (/^\{/.test(l)) {
      kind = types.find((t) => t.tag.test(l))?.id ?? 'explicit';
      continue;
    }
    if (noMod.test(l) || /^\(.*\)$/.test(l)) continue;
    const text = textMod(l);
    if (!text || text.length > 250) continue;
    item.mods.push({ text, kind: types.find((t) => t.tag.test(l))?.id ?? kind });
  }
  if (item.mods.length > 60) throw Error('词缀过多，请检查物品文本');
  return item;
}

// Keep the actual rolls for PoB, independently of the user-edited search bounds.
export function previewText(item: Equipment) {
  const lines = item.text.split(/\r?\n/).map(clean);
  const header = lines.findIndex((l) => /^(?:物品)?(?:稀有度|Rarity)\s*:/i.test(l));
  const divider = lines.findIndex((l) => /^-{6,}$/.test(l));
  const names =
    item.rarity === 'unique' || item.rarity === 'rare' ? [item.name, item.base] : [item.base];
  if (header < 0 || divider < 0 || item.unidentified) throw Error('试穿需要完整、已鉴定的物品文本');
  const body = lines
    .slice(divider)
    .filter((l) => !l.startsWith('{'))
    .map(textMod);
  return ['稀有度: ' + rarities[item.rarity], ...names, ...body].join('\n');
}

export function byName(name: string, catalog: TradeCatalog) {
  const key = compact(name);
  const all = catalog.items.flatMap((g) => g.entries);
  const unique = all.filter((e) => e.name && compact(e.name) === key);
  if (unique.length > 1) throw Error('该传奇有多种底材，请复制完整物品信息');
  const entry = unique[0] ?? all.find((e) => !e.name && compact(e.type) === key);
  if (!entry) return;
  return {
    text: entry.name || entry.type,
    name: entry.name || entry.type,
    base: entry.type,
    rarity: entry.name ? 'unique' : 'base',
    stack: 1,
    mods: [],
    corrupted: false,
    unidentified: false,
  } satisfies Equipment;
}

function resolveBase(item: Equipment, catalog: TradeCatalog) {
  const entries = catalog.items.flatMap((g) => g.entries);
  const base = compact(item.base);
  if (item.rarity === 'magic') {
    const found = entries
      .filter((e) => !e.name && e.type && base.includes(compact(e.type)))
      .sort((a, b) => b.type.length - a.type.length)[0];
    if (found) return { ...item, base: found.type };
  }
  const unique = item.rarity === 'unique' && !item.unidentified;
  const found = entries.find(
    (e) =>
      compact(e.type) === base && (!unique || (e.name && compact(e.name) === compact(item.name))),
  );
  if (!found)
    throw Error(
      '市集目录没有匹配的' + (unique ? '传奇名称和底材' : '底材') + '，请检查物品名称或更新目录',
    );
  return { ...item, base: found.type, name: unique ? found.name! : item.name };
}

const digits = /[+-]?\d+(?:\.\d+)?/g;
function shape(value: string) {
  return compact(value.replace(/(\d|#)\s*[-~至到]\s*(?=[+\-]?\d|#)/g, '$1～').replace(digits, '#'))
    .replace(/\+/g, '')
    .replace(/最大生命值?|生命最大值/g, '生命上限')
    .replace(/最大魔力值?/g, '魔力上限')
    .replace(/^([^#%]+)(#%?)$/, '$2$1');
}
type Match = { stat: TradeStat; kind: string; label: string; option?: string };
const indexes = new WeakMap<TradeCatalog, Map<string, Match[]>>();
function index(catalog: TradeCatalog) {
  let map = indexes.get(catalog);
  if (map) return map;
  map = new Map();
  for (const group of catalog.stats) {
    if (group.id === 'pseudo') continue;
    for (const stat of group.entries) {
      const options = stat.option?.options.filter((o) => o.id != null) ?? [];
      for (const option of options.length ? options : [undefined]) {
        const label = option ? stat.text.replace('#', option.text) : stat.text;
        const key = group.id + '|' + shape(label);
        const arr = map.get(key) ?? [];
        arr.push({ stat, kind: group.id, label, option: option ? String(option.id) : undefined });
        map.set(key, arr);
      }
    }
  }
  indexes.set(catalog, map);
  return map;
}
export function part(
  stat: TradeStat,
  kind: string,
  key: number,
  source = stat.text,
  value = '',
  option?: string,
): Part {
  return {
    id: stat.id,
    key,
    label: stat.text,
    enabled: true,
    source,
    kind,
    numeric: stat.text.includes('#') && !stat.option,
    min: value,
    max: value,
    option,
    options: stat.option,
    weight: '',
  };
}
export function draftFor(input: Equipment, catalog: TradeCatalog): Draft {
  const item = resolveBase(input, catalog);
  const parts: Part[] = [];
  const unmatched: string[] = [];
  const map = index(catalog);
  for (const { text, kind } of item.mods) {
    const possible = map.get(kind + '|' + shape(text)) ?? [];
    const match =
      possible.length === 1
        ? possible[0]
        : possible.find((m) => compact(m.label) === compact(text.replace(digits, '#')));
    if (!match || parts.some((r) => r.id === match.stat.id)) {
      unmatched.push(text);
      continue;
    }
    const numbers =
      text
        .replace(/(\d)\s*[-~至到]\s*(?=[+\-]?\d)/g, '$1 ')
        .match(digits)
        ?.map(Number) ?? [];
    const count = match.label.split('#').length - 1;
    // A trade stat has one numeric interval. Never invent a scalar for a multi-roll stat.
    const range = count === 2 && /#\s*[-~至到]\s*#/.test(match.label);
    const value =
      numbers.length === count && count === 1
        ? String(numbers[0])
        : range && numbers.length === 2
          ? String((numbers[0] + numbers[1]) / 2)
          : '';
    if (!value && count && !match.option) {
      unmatched.push(text);
      continue;
    }
    parts.push(part(match.stat, kind, parts.length, text, value, match.option));
  }
  return {
    item,
    parts,
    unmatched,
    level: item.rarity === 'normal' && item.level ? String(item.level) : '',
    sockets: item.sockets ? String(item.sockets) : '',
    sameCorruption: item.rarity === 'base' || item.text.includes('--------'),
    sameRarity: !item.unidentified,
  };
}

export function adjust(draft: Draft, percent: number): Draft {
  return {
    ...draft,
    customized: true,
    parts: draft.parts.map((r) => {
      if (!r.enabled || !r.numeric || (!r.min && !r.max)) return r;
      const n = Number(r.min || r.max);
      if (!Number.isFinite(n)) return r;
      const min = Math.floor((n - (Math.abs(n) * percent) / 100) * 100 + 1e-7) / 100;
      return { ...r, min: String(min), max: '' };
    }),
  };
}
export function priceQuery(catalog: TradeCatalog, draft: Draft) {
  const { item, parts, level, sockets, sameRarity, sameCorruption } = draft;
  const values: Record<string, FilterValue> = { 'trade_filters.collapse': { option: 'true' } };
  if (sameRarity)
    values['type_filters.rarity'] = { option: item.rarity === 'base' ? 'normal' : item.rarity };
  if (sameCorruption) values['misc_filters.corrupted'] = { option: String(item.corrupted) };
  if (item.unidentified) values['misc_filters.identified'] = { option: 'false' };
  if (level) values['type_filters.ilvl'] = { min: level };
  if (sockets) values['equipment_filters.total_augment_sockets'] = { min: sockets };
  for (const v of [level, sockets])
    if (v && (!/^\d{1,3}$/.test(v) || Number(v) < 1)) throw Error('等级和插槽请填写正整数或留空');
  const rows = parts.filter((r) => r.enabled);
  if (rows.some((r) => r.options && r.option === undefined)) throw Error('请先选择词缀对应的选项');
  const status = String(
    catalog.filters.find((f) => f.id === 'status_filters')?.filters[0]?.option?.options[0]?.id ||
      'securable',
  );
  return buildTradeQuery(
    catalog,
    values,
    [{ key: 0, type: 'and', min: '', max: '', rows }],
    item.rarity === 'unique' && !item.unidentified ? item.name : '',
    item.base,
    status,
    'asc',
  );
}

export function precision(d: Draft) {
  if (d.item.unidentified) return '未鉴定 · 底材参考';
  if (d.item.rarity === 'base') return d.sameRarity ? '普通底材' : '同底材';
  if (d.unmatched.length) return '部分匹配';
  if (d.customized || d.parts.some((p) => !p.enabled || (p.numeric && (!p.min || p.min !== p.max))))
    return '相似装备';
  if (!d.parts.length) return d.item.rarity === 'unique' ? '同名传奇' : '同类底材';
  return '精准匹配';
}
