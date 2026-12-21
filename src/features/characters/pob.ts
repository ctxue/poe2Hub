export interface PobNode {
  tag: string;
  attributes: Record<string, string>;
  text: string;
  children: PobNode[];
}
export interface PobBuild {
  simulation?: boolean;
  questPoints?:number;
  ascendancyPoints?:number;
  sourceCharacter?: Character;
  sourceItems?: Item[];
  gemSources?: Record<string, Item>;
  warnings?: string[];
  xml: string;
  root: PobNode;
  game: string;
  counts: Record<string, number>;
}
export const MAX_POB_INPUT = 1_000_000;
const MAX_XML = 2_000_000;

export function importKind(input: string): 'wegame' | 'pob' {
  const text = input.trim();
  if (text.startsWith('<')) return 'pob';
  if (/^https?:\/\//i.test(text)) return 'wegame';
  try {
    const prefix = atob(text.slice(0, 8).replace(/-/g, '+').replace(/_/g, '/'));
    const header = prefix.charCodeAt(0) * 256 + prefix.charCodeAt(1);
    if ((prefix.charCodeAt(0) & 15) === 8 && header % 31 === 0) return 'pob';
  } catch {
    /* Raw share codes need not be Base64. */
  }
  return text.length <= 512 ? 'wegame' : 'pob';
}

export async function decodePobCode(input: string) {
  if (input.length > MAX_POB_INPUT) throw new Error('PoB 码过长，最多支持 1 MB');
  if (input.trim().startsWith('<')) {
    if (/<!DOCTYPE|<!ENTITY/i.test(input)) throw new Error('不支持 DTD 或实体声明');
    return input.trim();
  }
  const code = input.trim().replace(/^"|"$/g, '').replace(/\s/g, '');
  if (!/^[\w+/=-]+$/.test(code)) throw new Error('PoB 码格式不正确');
  let binary: string;
  try {
    binary = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    throw new Error('PoB 码编码不正确，请复制完整导入码');
  }
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'))
    .getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let xml = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_XML) {
        await reader.cancel();
        throw new Error('PoB 解压后数据过大，最多支持 2 MB');
      }
      xml += decoder.decode(value, { stream: true });
    }
    xml += decoder.decode();
  } catch (error) {
    if (size > MAX_XML) throw error;
    throw new Error('PoB 码不完整或已损坏，请重新复制完整导入码（不要包含省略号）');
  } finally {
    reader.releaseLock();
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('PoB XML 不允许包含 DTD 或实体声明');
  return xml;
}

export function parsePobXml(xml: string): PobBuild {
  if (xml.length > MAX_XML || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('PoB XML 超限或包含不支持的声明');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (
    doc.querySelector('parsererror') ||
    !['PathOfBuilding', 'PathOfBuilding2'].includes(doc.documentElement.tagName)
  )
    throw new Error('不是有效的 PoB 构筑 XML');
  const counts: Record<string, number> = {};
  let total = 0;
  function visit(element: Element, depth = 0): PobNode {
    if (depth > 32 || ++total > 20000) throw new Error('PoB 数据结构过大');
    counts[element.tagName] = (counts[element.tagName] || 0) + 1;
    return {
      tag: element.tagName,
      attributes: Object.fromEntries(Array.from(element.attributes, (a) => [a.name, a.value])),
      text: Array.from(element.childNodes)
        .filter((n) => n.nodeType === 3 || n.nodeType === 4)
        .map((n) => n.textContent || '')
        .join('')
        .trim(),
      children: Array.from(element.children, (child) => visit(child, depth + 1)),
    };
  }
  const root = visit(doc.documentElement);
  const version = doc.querySelector('Build')?.getAttribute('targetVersion') || '';
  const game =
    root.tag === 'PathOfBuilding2' ? 'PoE2' : version.startsWith('3_') ? 'PoE1' : '待确认游戏版本';
  const build: PobBuild = { xml, root, game, counts };
  const display = doc.querySelector('PoeHubDisplay[version="1"]');
  if (display) {
    try {
      const data = JSON.parse(display.textContent || '{}');
      if (Array.isArray(data.items)) build.sourceItems = data.items.slice(0, 200).map(displayItem);
      if (data.gems && typeof data.gems === 'object' && !Array.isArray(data.gems))
        build.gemSources = Object.fromEntries(
          Object.entries(data.gems)
            .slice(0, 500)
            .map(([key, value]) => [key, displayItem(value)]),
        );
      if (Array.isArray(data.warnings))
        build.warnings = data.warnings
          .filter((s: unknown): s is string => typeof s === 'string')
          .slice(0, 100);
    } catch {
      /* Invalid optional display metadata never changes the build. */
    }
  }
  return build;
}
import { itemData, type Character, type Item } from './model';
function displayItem(value: unknown): Item {
  function raw(value: unknown, depth = 0): Record<string, unknown> {
    const item = value && typeof value === 'object' ? (value as Partial<Item>) : {};
    const strings = (value: unknown) =>
      Array.isArray(value)
        ? value.filter((s): s is string => typeof s === 'string').slice(0, 200)
        : [];
    return {
      id: item.id,
      name: item.name,
      baseType: item.baseType,
      icon: item.icon,
      inventoryId: item.slot,
      rarity: item.rarity,
      ilvl: item.level,
      corrupted: item.corrupted === true,
      descrText: item.description,
      flavourText: strings([item.flavourText]),
      properties: strings(item.properties).map((name) => ({ name })),
      requirements: strings(item.requirements).map((name) => ({ name })),
      explicitMods: Array.isArray(item.mods)
        ? item.mods.slice(0, 20).flatMap((group) => strings(group?.lines))
        : [],
      socketedItems:
        depth < 2 && Array.isArray(item.socketed)
          ? item.socketed.slice(0, 20).map((child) => raw(child, depth + 1))
          : [],
    };
  }
  return itemData(raw(value));
}
export function withPobDisplay(xml: string, build: PobBuild, unchangedIds: Set<string>) {
  const items = (
    build.sourceItems || [
      ...(build.sourceCharacter?.equipment || []),
      ...(build.sourceCharacter?.jewels.map((j) => j.item) || []),
    ]
  ).filter((item) => unchangedIds.has(item.id));
  if (!items.length && !build.gemSources) return xml;
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  doc.querySelectorAll('PoeHubDisplay').forEach((node) => node.remove());
  const display = doc.createElement('PoeHubDisplay');
  display.setAttribute('version', '1');
  display.textContent = JSON.stringify({ items, gems: build.gemSources, warnings: build.warnings });
  doc.documentElement.appendChild(display);
  const output = new XMLSerializer().serializeToString(doc);
  if (new TextEncoder().encode(output).length > MAX_XML)
    throw new Error('构筑与展示数据超过 2 MB，无法生成导入码');
  return output;
}
export async function encodePobCode(xml: string) {
  const bytes = new Uint8Array(
    await new Response(
      new Blob([xml]).stream().pipeThrough(new CompressionStream('deflate')),
    ).arrayBuffer(),
  );
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_');
}
