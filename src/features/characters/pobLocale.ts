import { useEffect, useState } from 'react';
import { command } from '../../lib/desktop';

export type Translate = (text: string) => string;
const plain = (text: string) =>
  text
    .replace(/\^x[\da-f]{6}|\^\d/gi, '')
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, '$1');
const common: Record<string, string> = {
  Support: '辅助',
  Attack: '攻击',
  Spell: '法术',
  Projectile: '投射物',
  Lightning: '闪电',
  Cold: '冰冷',
  Fire: '火焰',
  Duration: '持续时间',
  'Mana Cost': '魔力消耗',
  'Cast Time': '施法时间',
  'Critical Hit Chance': '暴击率',
  'Cost Multiplier': '消耗倍率',
  'Requires: {0} Dex': '需求：{0} 敏捷',
  Witch: '女巫',
  None: '未升华',
  Elementalist: '元素使',
  Necromancer: '死灵师',
  Occultist: '秘术家',
  'Blood Mage': '血法师',
  Infernalist: '狱炎使',
  Warrior: '战士',
  Ranger: '游侠',
  Sorceress: '女术士',
  Monk: '僧侣',
  Mercenary: '佣兵',
  Huntress: '女猎手',
  Marauder: '野蛮人',
  Duelist: '决斗者',
  Shadow: '暗影刺客',
  Templar: '圣堂武僧',
  Scion: '贵族',
  'Weapon 1': '主手',
  'Weapon 2': '副手',
  'Weapon 1 Swap': '备用主手',
  'Weapon 2 Swap': '备用副手',
  'Weapon 1 Set 3': '第三组主手',
  'Weapon 2 Set 3': '第三组副手',
  Helmet: '头盔',
  'Body Armour': '胸甲',
  Gloves: '手套',
  Boots: '鞋子',
  Belt: '腰带',
  Amulet: '项链',
  'Ring 1': '戒指 1',
  'Ring 2': '戒指 2',
  'Flask 1': '药剂 1',
  'Flask 2': '药剂 2',
  'Flask 3': '药剂 3',
  'Flask 4': '药剂 4',
  'Flask 5': '药剂 5',
  'Charm 1': '咒符 1',
  'Charm 2': '咒符 2',
  'Charm 3': '咒符 3',
  Quality: '品质',
  Armour: '护甲',
  Evasion: '闪避值',
  'Evasion Rating': '闪避值',
  'Energy Shield': '能量护盾',
  'Physical Damage': '物理伤害',
  'Elemental Damage': '元素伤害',
  'Chaos Damage': '混沌伤害',
  'Critical Strike Chance': '暴击率',
  'Attacks per Second': '每秒攻击次数',
  Requirements: '需求',
  Level: '等级',
  Str: '力量',
  Dex: '敏捷',
  Int: '智慧',
  Corrupted: '已腐化',
  Unidentified: '未鉴定',
  Claw: '爪',
  Dagger: '匕首',
  Wand: '法杖',
  Bow: '弓',
  Staff: '长杖',
  Shield: '盾牌',
  Jewel: '珠宝',
  Sockets: '插槽',
  'Weapon Range': '武器范围',
  General: '常规',
  Enemy: '敌人',
  'Weapon Range: {0} metres': '武器范围：{0} 米',
  'Elemental Resistance penalty:': '元素抗性惩罚',
  'Time spent stationary': '保持静止的时间',
  'Enemy Corpse Life:': '敌人尸体生命',
  'Current Mana %:': '当前魔力百分比',
  'Current Energy Shield percentage:': '当前能量护盾百分比',
  'Are you always moving?': '角色持续移动',
  'Are you always on Full Life?': '角色处于满血状态',
  'Are you always on Low Life?': '角色处于低血状态',
  'Are you always on Full Mana?': '角色处于满魔状态',
  'Are you always on Low Mana?': '角色处于低魔状态',
  'Are you always on Full Energy Shield?': '角色能量护盾全满',
  'Are you always on Low Energy Shield?': '角色能量护盾较低',
  'Do you always have Energy Shield?': '角色拥有能量护盾',
  'Do you have no Runic Ward?': '角色没有符文防护',
  'Are you on low Runic Ward?': '角色符文防护较低',
  'Are you missing Runic Ward?': '角色损失符文防护',
  'Are your Minions always on Full Life?': '召唤生物处于满血状态',
  'Minion is always on Full Energy Shield?': '召唤生物能量护盾全满',
  'Endgame (-60%)': '终局（-60%）',
  'Gain a random Shrine Buff for {0} seconds when you Blind a non-Blinded Rare or Unique Enemy':
    '致盲未被致盲的稀有或传奇敌人时，获得一个随机神龛增益，持续 {0} 秒',
};
const numbers = /[-+]?\d+(?:\.\d+)?/g;
const shape = (text: string) => text.replace(numbers, '#').replace(/\s+/g, '').toLowerCase();
export function createTranslator(entries: Record<string, string>): Translate {
  const exact = new Map<string, string>();
  const patterns = new Map<string, { en: string; zh: string }[]>();
  for (const [en, zh] of Object.entries({ ...entries, ...common })) {
    if (en.includes('{')) {
      const key = shape(en.replace(/\{\d+\}/g, '1'));
      const list = patterns.get(key) || [];
      list.push({ en, zh });
      patterns.set(key, list);
    } else exact.set(plain(en).trim().toLowerCase(), plain(zh));
  }
  return (text) => {
    const clean = plain(text).trim();
    const weaponPoints = clean.match(/^You have (\d+) Weapon set (\d+) passives available$/i);
    if (weaponPoints) return `武器组 ${weaponPoints[2]} 还有 ${weaponPoints[1]} 点专用天赋可分配`;
    const groups = clean.match(/^You have too many gem groups allocated\. Max allowed is (\d+)\. You have (\d+) non-item\/non-granted gem groups allocated\.$/);
    if (groups) return `技能组合超出槽位上限：最多 ${groups[1]} 组，当前 ${groups[2]} 组（不含装备授予技能）`;
    if (clean.endsWith(' (not calculated)'))
      return `${exact.get(clean.slice(0, -17).toLowerCase()) || clean.slice(0, -17)}（未计入计算）`;
    if (clean.includes(', ')) {
      const parts = clean.split(', ');
      const translated = parts.map((part) => exact.get(part.trim().toLowerCase()));
      if (translated.every(Boolean)) return translated.join(' · ');
    }
    const value = exact.get(clean.toLowerCase());
    if (value) return value;
    for (const p of patterns.get(shape(clean)) || []) {
      const values = clean.match(numbers) || [];
      const tokens = [...p.en.matchAll(/\{(\d+)\}|[-+]?\d+(?:\.\d+)?/g)];
      if (tokens.length !== values.length) continue;
      const args = new Map<string, string>();
      let valid = true;
      tokens.forEach((token, i) => {
        if (token[1] != null) args.set(token[1], values[i]);
        else if (token[0] !== values[i]) valid = false;
      });
      if (!valid) continue;
      const translated = p.zh
        .replace(/\{(\d+)\}/g, (_, key: string) => args.get(key) ?? `{${key}}`)
        .replace(/\+\+/g, '+');
      if (!translated.includes('{')) return plain(translated);
    }
    const colon = clean.indexOf(':');
    if (colon > 0) {
      const label = exact.get(clean.slice(0, colon).trim().toLowerCase());
      if (label) return `${label}：${clean.slice(colon + 1).trim()}`;
    }
    if (clean.startsWith('Requires '))
      return (
        '需求：' +
        clean
          .slice(9)
          .replace(/\b(Level|Str|Dex|Int)\b/g, (key) => common[key])
          .replace(/,/g, '，')
      );
    return clean.replace(/\b(Weapon [12] Swap|Weapon [12]|Body Armour)\b/g, (key) => common[key]);
  };
}
const pending = new Map<string, Promise<Translate>>();
export function usePobLocale(game: string) {
  const [locale, setLocale] = useState<{ game: string; t: Translate }>();
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    let loading = pending.get(game);
    if (!loading) {
      loading = command<Record<string, string>>('pob_action', {
        game,
        action: 'locale',
        params: {},
      })
        .then(createTranslator)
        .catch((error) => {
          pending.delete(game);
          throw error;
        });
      pending.set(game, loading);
    }
    loading
      .then((t) => {
        if (alive) {
          setLocale({ game, t });
          setError('');
        }
      })
      .catch((e) => {
        if (alive) setError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [game]);
  return { t: locale?.game === game ? locale.t : plain, ready: locale?.game === game, error };
}
