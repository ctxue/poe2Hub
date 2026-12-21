type Data = Record<string, unknown>;
const object = (value: unknown): Data =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Data) : {};
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';
export const plainText = (value: unknown) =>
  text(value)
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, '$1');

export function propertyText(value: unknown): string {
  const property = object(value);
  const name = plainText(property.name);
  const values = array(property.values).map((entry) => plainText(array(entry)[0]));
  if (property.displayMode === 3)
    return name.replace(/\{(\d+)\}/g, (_, index: string) => values[Number(index)] ?? '—');
  return [name, values.join(' / ')].filter(Boolean).join('：');
}
export interface Item {
  id: string;
  name: string;
  baseType: string;
  icon?: string;
  slot: string;
  rarity: string;
  league: string;
  level: string;
  corrupted: boolean;
  description: string;
  flavourText: string;
  properties: string[];
  requirements: string[];
  mods: { label: string; lines: string[] }[];
  pages: { name: string; lines: string[] }[];
  socketed: Item[];
}
export function itemData(value: unknown, depth = 0): Item {
  const item = object(value);
  let icon: string | undefined;
  try {
    const url = new URL(text(item.gemSkill || item.icon));
    if (url.protocol === 'https:' && url.hostname === 'poecdn.game.qq.com') icon = url.href;
  } catch {
    /* Missing artwork leaves a placeholder. */
  }
  const lines = (value: unknown) =>
    array(value)
      .map((line) => plainText(typeof line === 'string' ? line : object(line).description))
      .filter(Boolean);
  return {
    id: text(item.id),
    name: plainText(item.name || item.display_name || item.baseType || item.typeLine),
    baseType: plainText(item.baseType || item.typeLine),
    icon,
    slot: item.inventoryId === 'Flask' ? `Flask${text(item.x)}` : text(item.inventoryId),
    rarity:
      typeof item.rarity === 'number'
        ? ['', 'Magic', 'Rare', 'Unique'][item.rarity] || ''
        : text(item.rarity),
    league: text(item.league),
    level: text(item.ilvl),
    corrupted: item.corrupted === true,
    description: plainText(item.secDescrText || item.descrText),
    flavourText: array(item.flavourText).map(plainText).join('\n'),
    properties: array(item.properties).map(propertyText).filter(Boolean),
    requirements: array(item.requirements).map(propertyText).filter(Boolean),
    mods: [
      ['附魔', item.enchantMods],
      ['基底词缀', item.implicitMods],
      ['装备词缀', item.explicitMods],
      ['符文', item.runeMods],
      ['工艺', item.craftedMods],
      ['裂界词缀', item.fracturedMods],
    ]
      .map(([label, value]) => ({ label: String(label), lines: lines(value) }))
      .filter((group) => group.lines.length > 0),
    pages: array(item.gemTabs).flatMap((tab) =>
      array(object(tab).pages).map((page) => ({
        name: plainText(object(page).skillName || object(tab).name),
        lines: [...array(object(page).properties).map(propertyText), ...lines(object(page).stats)],
      })),
    ),
    socketed: depth < 2 ? array(item.socketedItems).map((item) => itemData(item, depth + 1)) : [],
  };
}
export function parseCharacter(value: unknown) {
  const snapshot = object(value);
  const role = object(snapshot.role);
  if (!text(role.name) || !text(role.role_id))
    throw new Error('角色数据不完整，请重新生成分享链接');
  const equipment = object(snapshot.equipments).equipments;
  const skills = object(snapshot.skills).skills;
  const tree = object(object(snapshot.talentTree).talent_tree);
  if (!Array.isArray(equipment) || !Array.isArray(skills) || !Array.isArray(tree.hashes))
    throw new Error('角色数据格式发生变化，暂时无法展示');
  const overrides = object(tree.skill_overrides);
  const panel = object(snapshot.panelAttr);
  const warnings = array(snapshot.warnings).map(plainText);
  let jewels: unknown[] = [];
  const jewelData = object(snapshot.jewels).jewel_data;
  try {
    const parsed: unknown = typeof jewelData === 'string' ? JSON.parse(jewelData) : jewelData;
    if (!Array.isArray(parsed)) throw new Error('invalid jewels');
    jewels = parsed;
  } catch {
    warnings.push('珠宝数据暂时无法解析');
  }
  return {
    name: plainText(role.name),
    level: text(role.level),
    className: plainText(role.class_name),
    phase: plainText(role.phrase),
    league: text(object(equipment[0]).league),
    warnings,
    stats: [
      ['生命', 'life'],
      ['魔力', 'mana'],
      ['精魂', 'spirit'],
      ['能量护盾', 'energy_shield'],
      ['护甲', 'armour'],
      ['物理伤害减免（估算）', 'estimated_physical_damage_reduction', '%'],
      ['闪避值', 'evasion_rating'],
      ['闪避率（估算）', 'estimated_evasion_chance', '%'],
      ['格挡率', 'block_chance', '%'],
      ['火焰抗性', 'fire_resistance', '%'],
      ['冰霜抗性', 'cold_resistance', '%'],
      ['闪电抗性', 'lightning_resistance', '%'],
      ['混沌抗性', 'chaos_resistance', '%'],
      ['力量', 'strength'],
      ['敏捷', 'dexterity'],
      ['智慧', 'intelligence'],
      ['移动速度', 'movement_velocity', '%'],
      ['暴击球上限', 'maximum_power_charges'],
      ['狂怒球上限', 'maximum_frenzy_charges'],
      ['耐力球上限', 'maximum_endurance_charges'],
    ].map(([label, key, unit]) => ({
      label,
      value: text(panel[key]) ? `${text(panel[key])}${unit || ''}` : '—',
    })),
    equipment: equipment.map((item) => itemData(item)),
    skills: skills.map((item) => itemData(item)),
    talents: tree.hashes.map((id) => {
      const node = object(overrides[text(id)]);
      return {
        id: text(id),
        name: plainText(node.name) || `节点 #${text(id)}`,
        lines: array(node.stats).map(plainText),
      };
    }),
    questStats: array(tree.quest_stats).map(plainText),
    jewels: jewels.map((value) => {
      const entry = object(value);
      const jewel = object(entry.jewel);
      return {
        slotId: text(entry.socket_id),
        slot: plainText(entry.socket_name),
        item: itemData({
          ...jewel,
          name: jewel.display_name,
          baseType: jewel.name,
          ilvl: jewel.level,
          explicitMods: array(jewel.mod_descriptions).flatMap((mod) => array(object(mod).values)),
        }),
      };
    }),
  };
}
export type Character = ReturnType<typeof parseCharacter>;
