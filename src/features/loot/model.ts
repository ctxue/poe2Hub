import { HOUR, time, convert, type Product } from '../currency/data';

export type Base = { en: string; cn: string; gear: boolean };
export type Scan = {
  path: string;
  revision: string;
  installed: boolean;
  applied?: Record<string, string> | null;
  warning?: string | null;
  items: Base[];
};
export type Directory = { path: string; bases: string[]; backups: string[] };
export type Unit = 'auto' | 'd' | 'e';
export const beams = {
  None: '关闭',
  White: '白色',
  Yellow: '黄色',
  Cyan: '青色',
  Purple: '紫色',
  Blue: '蓝色',
  Red: '红色',
  Orange: '橙色',
  Green: '绿色',
};
export type Style = {
  color: string;
  size: number;
  effect: keyof typeof beams;
  sound: number;
  icon: boolean;
};
export type Settings = {
  unit: Unit;
  min: number;
  tiers: number[];
  styles: Style[];
  hide: boolean;
  base: string;
  excluded: string[];
  filterExcluded: string[];
  outputNames?: Record<string, string>;
  gear: Record<string, string>;
};
export const tierNames = ['珍稀', '高价值', '常用', '低价值'];
export const defaults: Settings = {
  unit: 'auto',
  min: 0,
  tiers: [100, 10, 1],
  hide: false,
  base: '',
  excluded: [],
  filterExcluded: [],
  gear: {},
  styles: [
    { color: '#ffb578', size: 45, effect: 'Orange', sound: 6, icon: true },
    { color: '#d1acff', size: 41, effect: 'Purple', sound: 2, icon: true },
    { color: '#94ccff', size: 36, effect: 'Cyan', sound: 0, icon: false },
    { color: '#acb0bc', size: 29, effect: 'None', sound: 0, icon: false },
  ],
};
export const key = 'poe2hub-loot-v1';
export function validTiers(t: number[]) {
  return (
    t.length === 3 &&
    t.every((n, i) => Number.isFinite(n) && n > 0 && n <= 1e8 && (!i || n < t[i - 1]))
  );
}
export function manualPrice(raw: string) {
  const m = raw
    .trim()
    .toLowerCase()
    .match(/^(\d{1,9}(?:\.\d{1,4})?)\s*([de]?)$/);
  return m && +m[1] > 0 ? String(+m[1]) + (m[2] || 'd') : '';
}
export function readSettings(): Settings {
  try {
    const s: Settings = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (
      s &&
      ['auto', 'd', 'e'].includes(s.unit) &&
      Number.isFinite(s.min) &&
      s.min >= 0 &&
      validTiers(s.tiers) &&
      typeof s.hide === 'boolean' &&
      typeof s.base === 'string' &&
      Array.isArray(s.excluded) &&
      s.excluded.every((n) => typeof n === 'string') &&
      Array.isArray(s.filterExcluded) &&
      s.filterExcluded.every((n) => typeof n === 'string') &&
      (s.outputNames === undefined ||
        (s.outputNames &&
          typeof s.outputNames === 'object' &&
          Object.values(s.outputNames).every((n) => typeof n === 'string'))) &&
      s.gear &&
      Object.values(s.gear).every((p) => manualPrice(p) === p) &&
      s.styles.length === 4 &&
      s.styles.every(
        (t) =>
          /^#[0-9a-f]{6}$/i.test(t.color) &&
          Number.isInteger(t.size) &&
          t.size >= 18 &&
          t.size <= 45 &&
          Object.hasOwn(beams, t.effect) &&
          typeof t.icon === 'boolean' &&
          Number.isInteger(t.sound) &&
          t.sound >= 0 &&
          t.sound <= 16,
      )
    )
      return s;
  } catch {
    /* Invalid or unavailable storage uses defaults. */
  }
  return defaults;
}

const exalted = 'Exalted Orb';
const divine = 'Divine Orb';
const precious = new Set(['Mirror of Kalandra', divine, "Hinekora's Lock"]);
export const core = '通货仓库';
// A .filter can also be generated on machines without a readable game catalog.
// In that case only accept known pairs, never interpolate remote names blindly.
const known: Record<string, string> = {
  "Lesser Jeweller's Orb": '低等工匠石',
  'Orb of Annulment': '剥离石',
  'Mirror of Kalandra': '卡兰德的魔镜',
  'Orb of Augmentation': '增幅石',
  "Arcanist's Etcher": '奥术师的铭刻',
  'Perfect Orb of Augmentation': '完美增幅石',
  'Perfect Regal Orb': '完美富豪石',
  'Perfect Exalted Orb': '完美崇高石',
  "Perfect Jeweller's Orb": '完美工匠石',
  'Perfect Chaos Orb': '完美混沌石',
  'Perfect Orb of Transmutation': '完美蜕变石',
  "Gemcutter's Prism": '宝石匠的棱镜',
  'Regal Orb': '富豪石',
  'Exalted Orb': '崇高石',
  "Artificer's Orb": '巧匠石',
  "Armourer's Scrap": '护甲片',
  'Orb of Chance': '机会石',
  'Chaos Orb': '混沌石',
  'Orb of Alchemy': '点金石',
  "Glassblower's Bauble": '玻璃弹珠',
  'Vaal Orb': '瓦尔宝珠',
  'Fracturing Orb': '破溃宝珠',
  "Blacksmith's Whetstone": '磨刀石',
  'Divine Orb': '神圣石',
  'Cryptic Key': '神秘钥匙',
  'Orb of Transmutation': '蜕变石',
  "Hinekora's Lock": '辛格拉的发辫',
  "Greater Jeweller's Orb": '高等工匠石',
  'Greater Orb of Augmentation': '高级增幅石',
  'Greater Regal Orb': '高级富豪石',
  'Greater Exalted Orb': '高级崇高石',
  'Greater Chaos Orb': '高级混沌石',
  'Greater Orb of Transmutation': '高级蜕变石',
};
function badQuote(i: Product, now: number) {
  if (i.error) return '行情待核实';
  if (i.engname === exalted && i.item_name === '崇高石' && i.currency_unit === 'e') return '';
  if (
    !['e', 'd'].includes(i.currency_unit) ||
    !Number.isFinite(i.latest_buy1) ||
    i.latest_buy1 <= 0
  )
    return '暂无买一';
  const age = now - time(i.latest_datetime);
  return !Number.isFinite(age) || age < -5 * 60000 || age > 6 * HOUR ? '报价过期' : '';
}

function format(value: number | null, unit: 'd' | 'e') {
  if (value === null || !(value > 0) || value >= 1e9) return '';
  const n = Number(value.toFixed(value < 0.1 ? 4 : 2));
  return n > 0 ? n + unit : '';
}

export type Entry = {
  en: string;
  cn: string;
  category: string;
  icon?: string;
  at?: string;
  price: string;
  ex: number | null;
  reason: string;
  tier: number;
  enabled: boolean;
  hide: boolean;
};
export function buildEntries(
  items: Product[],
  scan: Scan | undefined,
  s: Settings,
  now: number,
  filter = false,
) {
  const names = new Map(scan?.items.filter((i) => !i.gear).map((i) => [i.en, i.cn]));
  const excluded = new Set(filter ? s.filterExcluded : s.excluded);
  const counts = new Map<string, number>();
  for (const i of items) counts.set(i.engname, (counts.get(i.engname) ?? 0) + 1);
  const d = items.find(
    (i) => i.engname === divine && i.item_name === '神圣石' && i.currency_unit === 'e',
  );
  const rate = d && counts.get(divine) === 1 && !badQuote(d, now) ? d.latest_buy1 : undefined;
  const fresh = items.some((i) => i.engname !== exalted && !badQuote(i, now));
  const unit = filter ? 'auto' : s.unit;
  const quotes: Entry[] = items.map((i) => {
    const en = i.engname,
      cn = i.item_name;
    const issue = en === exalted && !fresh ? '暂无有效行情' : badQuote(i, now);
    const value = issue ? null : en === exalted ? 1 : i.latest_buy1;
    const nativeD = i.currency_unit === 'd';
    const ex = value == null ? null : convert(value, nativeD, false, rate);
    const div = value == null ? null : convert(value, nativeD, true, rate);
    // Prefer the quoted unit when no trustworthy conversion is available.
    const price =
      unit === 'd'
        ? format(div, 'd')
        : unit === 'e'
          ? format(ex, 'e')
          : div !== null && (div >= 0.1 || ex === null)
            ? format(div, 'd')
            : format(ex, 'e');
    const protect = filter && precious.has(en) && i.category === core;
    let reason = '';
    if (!en || counts.get(en) !== 1 || !/^[a-zA-Z0-9 '(),.:\-]{1,150}$/.test(en))
      reason = '名称不唯一或无效';
    else if (!cn || (scan ? names.get(en) !== cn : filter && known[en] !== cn))
      reason = '未匹配客户端';
    else if (!protect) {
      if (issue) reason = issue;
      else if (!price || (filter && ex === null)) reason = '缺少可靠汇率';
      else if (!filter && s.min > 0 && ex === null) reason = '无法换算门槛';
      else if (!filter && ex !== null && ex < s.min) reason = '低于门槛';
    }
    const rank = ex === null ? -1 : s.tiers.findIndex((n) => ex >= n);
    const tier = protect ? 0 : ex === null ? -1 : rank < 0 ? 3 : rank;
    const hide = s.hide && tier === 3 && !precious.has(en) && en !== exalted && i.category === core;
    return {
      en,
      cn,
      icon: i.item_icon,
      category: i.category,
      at: i.latest_datetime,
      price,
      ex,
      reason,
      tier,
      enabled: !excluded.has(en),
      hide,
    };
  });
  quotes.sort(
    (a, b) =>
      Number(b.category === core) - Number(a.category === core) || (b.ex ?? -1) - (a.ex ?? -1),
  );
  const gear =
    scan?.items
      .filter((i) => i.gear)
      .map(({ en, cn }): Entry => {
        const price = Object.hasOwn(s.gear, en) ? s.gear[en] : '';
        return {
          en,
          cn,
          price,
          category: '装备底子',
          ex: null,
          reason: '',
          tier: -1,
          enabled: !!price,
          hide: false,
        };
      }) ?? [];
  // If the remote catalog lost an entry, a full rewrite will remove its old
  // tag as well. Keep the item visible in the diff even on a new season.
  if (!filter && scan?.applied) {
    for (const [en] of Object.entries(scan.applied)) {
      if (counts.has(en) || !names.has(en)) continue;
      quotes.push({
        en,
        cn: names.get(en)!,
        category: '未返回行情',
        price: '',
        ex: null,
        reason: '本次无报价',
        tier: -1,
        enabled: false,
        hide: false,
      });
    }
  }
  return { quotes, gear, rate };
}

export function labelPlan(entries: Entry[]) {
  return entries
    .filter((i) => i.enabled && !i.reason && i.price)
    .map(({ en, cn, price }) => ({ en, cn, price }));
}

export function compareLabels(
  applied: Record<string, string>,
  labels: ReturnType<typeof labelPlan>,
) {
  const next = new Map(labels.map((i) => [i.en, i.price]));
  const removed = Object.keys(applied).filter((en) => !next.has(en));
  const changed = labels.filter((i) => Object.hasOwn(applied, i.en) && applied[i.en] !== i.price);
  const added = labels.filter((i) => !Object.hasOwn(applied, i.en));
  return {
    added: added.length,
    changed: changed.length,
    removed: removed.length,
    names: new Set([...removed, ...changed.map((i) => i.en), ...added.map((i) => i.en)]),
  };
}
export function rulePlan(quotes: Entry[], s: Settings) {
  if (!validTiers(s.tiers)) return [];
  return quotes
    .filter((i) => !i.reason && i.enabled && i.tier >= 0)
    .map((i) => {
      const style = s.styles[i.tier];
      const color = [1, 3, 5].map((offset) => parseInt(style.color.slice(offset, offset + 2), 16));
      return { en: i.en, ...style, color, hide: i.hide };
    });
}
