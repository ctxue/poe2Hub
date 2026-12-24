import { command } from '../../lib/desktop';
import type { Item } from './model';

export interface EngineItem {
  id: number;
  name: string;
  title?: string;
  baseName: string;
  rarity: string;
  raw: string;
  primarySlot?: string;
  corrupted: boolean;
  itemLevel?: number;
}
export interface EngineSlot {
  slot: string;
  label?: string;
  itemId: number;
  shown: boolean;
  inactive: boolean;
  nodeId?: number;
}
export interface EngineGem {
  index: number;
  name: string;
  level: number;
  quality: number;
  enabled: boolean;
  support?: boolean;
  errMsg?: string;
}
export interface EngineGroup {
  skills?: { index: number; name: string }[];
  mainActiveSkill?: number;
  index: number;
  displayLabel?: string;
  label?: string;
  slot?: string;
  isMainSkill: boolean;
  /** Set when an item, passive node or mechanic grants this group instead of socketed gems. */
  source?: string | null;
  grantedBy?: unknown;
  grantedCopy?: number | null;
  duplicateOf?: number | null;
  gems: EngineGem[];
}
export interface EngineSnapshot {
  engineVersion?: string;
  configVisibility?: Record<string,boolean>;
  simulation?: boolean;
  pointBudget: [number, number, number];
  interaction?: Record<string, unknown>;
  revision: number;
  build: {
    name: string;
    level: number;
    className: string;
    ascendClassName?: string;
    ascendClassId?: number;
    treeVersion: string;
  };
  stats: { stats: Record<string, number | string | boolean | null> };
  sidebar: {
    warnings: string[];
    rows: { lhs?: string; rhs?: string }[];
    notCounted: {
      count: number;
      items: { slot: string; name: string; lines: string[] }[];
      nodes: { id: number; name: string; lines: string[] }[];
    };
  };
  items: { items: EngineItem[] };
  slots: {
    slots: EngineSlot[];
    useSecondWeaponSet: boolean;
    weaponSet?: number;
    weaponSetCount?: number;
  };
  skills: { socketGroups: EngineGroup[]; mainSocketGroup: number };
  tree: Record<string, unknown>;
  config: {
    config: Record<string, unknown>;
    placeholder?: Record<string, unknown>;
    activeConfigSet?: number;
    sets?: { id: number; title?: string; active: boolean }[];
  };
}
export function groupSkillName(group: EngineGroup) {
  return (
    group.skills?.find((skill) => skill.index === group.mainActiveSkill)?.name ||
    group.gems.find((gem) => gem.support === false)?.name ||
    group.gems[0]?.name ||
    group.displayLabel ||
    group.label ||
    `技能组 ${group.index}`
  );
}
export interface ItemPreview {
  before?: Record<string, number | string | boolean | null>;
  after?: Record<string, number | string | boolean | null>;
  warnings?: string[];
  slot: string;
  item: string;
  replaces: string | null;
  delta: Record<string, { from: number; to: number }>;
  requirementsShort: string[];
  notCounted: string[];
}
export const statLabels: Record<string, string> = {
  CombinedDPS: '综合 DPS（当前技能）',
  TotalDPS: '击中 DPS',
  AverageHit: '每次击中平均伤害',
  AverageDamage: '计入未命中的平均伤害',
  IgniteDPS: '点燃 DPS',
  Speed: '每秒攻击 / 施法',
  CritChance: '暴击率',
  CritMultiplier: '暴击伤害倍率',
  Life: '生命',
  Mana: '魔力',
  Spirit: '精魂',
  EnergyShield: '能量护盾',
  TotalEHP: '有效生命池',
  Armour: '护甲',
  Evasion: '闪避值',
  FireResist: '火焰抗性',
  ColdResist: '冰霜抗性',
  LightningResist: '闪电抗性',
  ChaosResist: '混沌抗性',
  Str: '力量',
  Dex: '敏捷',
  Int: '智慧',
  EffectiveMovementSpeedMod: '移动速度',
};
export const damageRanges = [
  ['Physical', '物理伤害'],
  ['Fire', '火焰伤害'],
  ['Cold', '冰霜伤害'],
  ['Lightning', '闪电伤害'],
  ['Chaos', '混沌伤害'],
] as const;

export function displayedStats(state: EngineSnapshot, preview?: ItemPreview) {
  if (!preview) return state.stats.stats;
  return (
    preview.after ?? {
      ...state.stats.stats,
      ...Object.fromEntries(Object.entries(preview.delta).map(([key, value]) => [key, value.to])),
    }
  );
}

export function formatStat(value: unknown, key?: string): string {
  if (typeof value === 'number' && Number.isFinite(value) && key === 'EffectiveMovementSpeedMod')
    return `${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(value * 100)}%`;
  if (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    (key?.endsWith('Resist') || key === 'CritChance')
  )
    return `${formatStat(value)}%`;
  return typeof value === 'number' && Number.isFinite(value)
    ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value)
    : value == null
      ? '—'
      : String(value);
}
export function pobAction<T>(game: string, action: string, params: Record<string, unknown>) {
  return command<T>('pob_action', { game, action, params });
}
export const equipmentSlot = (slot: string) => slots[slot] || slot;
const slots: Record<string, string> = {
  'Weapon 1': 'Weapon',
  'Weapon 2': 'Offhand',
  'Weapon 1 Swap': 'Weapon2',
  'Weapon 2 Swap': 'Offhand2',
  'Weapon 1 Set 3': 'Weapon3',
  'Weapon 2 Set 3': 'Offhand3',
  Helmet: 'Helm',
  'Body Armour': 'BodyArmour',
  Gloves: 'Gloves',
  Boots: 'Boots',
  Belt: 'Belt',
  Amulet: 'Amulet',
  'Ring 1': 'Ring',
  'Ring 2': 'Ring2',
  'Flask 1': 'Flask0',
  'Flask 2': 'Flask1',
  'Flask 3': 'Flask2',
  'Flask 4': 'Flask3',
  'Flask 5': 'Flask4',
  'Charm 1': 'Flask2',
  'Charm 2': 'Flask3',
  'Charm 3': 'Flask4',
};
export function engineItem(item: EngineItem, slot: EngineSlot, art: Record<string, string>): Item {
  const key = item.rarity === 'UNIQUE' ? item.title || item.name.split(',')[0] : item.baseName;
  return {
    id: String(item.id),
    name:
      item.title && !['Item', 'Imported Item'].includes(item.title)
        ? item.title
        : item.baseName || item.name,
    baseType: item.baseName,
    slot: slots[slot.slot] || slot.slot,
    rarity: item.rarity[0] + item.rarity.slice(1).toLowerCase(),
    icon: art[key] || art[item.baseName],
    league: '',
    level: String(item.itemLevel || ''),
    corrupted: item.corrupted,
    description: '',
    flavourText: '',
    properties: [],
    requirements: [],
    mods: [{ label: 'PoB 物品原文', lines: item.raw.split('\n') }],
    pages: [],
    socketed: [],
  };
}
