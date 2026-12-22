import { command } from '../../lib/desktop';
import { useEffect, useState } from 'react';

export type Source = { name: string; revision: string; text: string };
const starts = /^[ \t]*(Show|Hide|Import|Minimal)(?=[ \t#\r\n]|$)/gim;
export type Block = { raw: string; kind: string; title: string; detail: string; added?: boolean };
export type Draft = {
  source: Source;
  prefix: string;
  blocks: Block[];
  edits: Map<number, Block>;
  structural?: boolean;
};

export function outputName(base: string, custom?: string) {
  const name = custom?.trim() || (base ? base.replace(/\.filter$/i, '') + '-poe2Hub' : 'poe2Hub');
  return /\.filter$/i.test(name) ? name : name + '.filter';
}

export function nextName(base: string, files: string[]) {
  const name = /(?:^|-)poe2Hub(?: \(\d+\))?\.filter$/i.test(base)
    ? base.replace(/ \(\d+\)\.filter$/i, '.filter')
    : outputName(base);
  const taken = new Set(files.map((v) => v.toLowerCase()));
  let next = name;
  for (let i = 2; taken.has(next.toLowerCase()); i++)
    next = name.slice(0, -7) + ' (' + i + ').filter';
  return next;
}

export function nameError(name: string, bases: string[]) {
  const stem = name.slice(0, -7);
  if (
    !stem.trim() ||
    /[<>:"/\\|?*]|[. ]$/.test(stem) ||
    /^\s|^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(\.|$)/i.test(stem) ||
    name.length > 250
  )
    return '请使用有效文件名，不要包含路径或系统保留名。';
  if (bases.some((b) => b.toLowerCase() === name.toLowerCase()))
    return '文件已存在，请换一个名称。';
  return '';
}

export function describeBlock(raw: string): Block {
  const first = raw.split(/\r?\n/, 1)[0].trim();
  const kind = first.split(/[\s#]/)[0];
  const comment = first
    .slice(first.indexOf('#') + 1)
    .replace(/^#+/, '')
    .trim();
  const conditions = raw
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.trim())
    .filter((l) => l && !/^(#|Set|Play|CustomAlert|Disable|Enable|MinimapIcon|Continue)/i.test(l));
  const summary = conditions.find((l) => /^BaseType\s/i.test(l)) || conditions[0];
  const title =
    first.includes('#') && comment
      ? comment
      : kind === 'Import'
        ? first.slice(6).trim()
        : summary || '其余物品';
  return {
    raw,
    kind,
    title,
    detail: conditions.join(' · ') || (kind === 'Import' ? '引用其他过滤文件' : '无匹配条件'),
  };
}

export function parseSource(source: Source): Draft {
  const markers = [...source.text.matchAll(starts)];
  if (!markers.length) throw Error('没有找到 Show、Hide、Minimal 或 Import 规则。请检查底稿。');
  const blocks = markers.map((m, i) =>
    describeBlock(source.text.slice(m.index, markers[i + 1]?.index)),
  );
  return { source, blocks, prefix: source.text.slice(0, markers[0].index), edits: new Map() };
}

export function editedDraft(d: Draft, index: number, text: string) {
  const edits = new Map(d.edits);
  const raw = d.blocks[index].raw;
  const normalized = text.replace(/\r?\n/g, raw.includes('\r\n') ? '\r\n' : '\n');
  if (raw === normalized) edits.delete(index);
  else edits.set(index, describeBlock(normalized));
  return { ...d, edits };
}

export const fallback = 'Show # 其余物品\r\n';
export function standalone(market: string) {
  return parseSource({ name: '', revision: '', text: market + fallback });
}

export function dirty(d: Draft) {
  return !!d.structural || d.edits.size > 0;
}

export function marketBlock(b: Block) {
  return /^(Show|Hide)[ \t]+# \[poe2Hub\] /i.test(b.raw);
}

// Remap the edits along with their original blocks. Undoing a single edit
// after a move still needs the original text, including comments and spaces.
function rearrange(d: Draft, order: (number | Block)[]): Draft {
  if (!order.length) throw Error('至少需要保留一条规则');
  const edits = new Map<number, Block>();
  const blocks = order.map((entry, i) => {
    if (typeof entry !== 'number') return entry;
    const edit = d.edits.get(entry);
    if (edit) edits.set(i, edit);
    return d.blocks[entry];
  });
  return { ...d, blocks, edits, structural: true };
}

export function replaceMarket(d: Draft, market: string) {
  // Replace the old price group in place. Rules inserted ahead of it by
  // the user must keep their priority when the price list changes.
  const manual: number[] = [];
  let at = -1;
  d.blocks.forEach((b, i) => {
    if (marketBlock(d.edits.get(i) ?? b)) {
      if (at < 0) at = manual.length;
    } else manual.push(i);
  });
  if (at < 0) {
    const catchAll = manual.findIndex(
      (i) => (d.edits.get(i) ?? d.blocks[i]).raw.trim() === fallback.trim(),
    );
    at = catchAll < 0 ? 0 : catchAll;
  }
  const generated = market ? parseSource({ name: '', revision: '', text: market }).blocks : [];
  return rearrange(d, [...manual.slice(0, at), ...generated, ...manual.slice(at)]);
}

export function newRule(kind: 'Show' | 'Hide', name: string, rarity: string, level: string) {
  const lines = [];
  if (name) {
    if (/["\r\n\0]/.test(name) || name.length > 150) throw Error('物品名不能包含引号或换行');
    lines.push('BaseType == "' + name + '"');
  }
  if (rarity) {
    if (!['Normal', 'Magic', 'Rare', 'Unique'].includes(rarity)) throw Error('请选择有效的稀有度');
    lines.push('Rarity ' + rarity);
  }
  if (level) {
    if (!/^\d{1,2}$/.test(level) || Number(level) < 1) throw Error('请输入 1 到 99 的物品等级');
    lines.push('ItemLevel >= ' + level);
  }
  if (!lines.length) throw Error('至少填写一个匹配条件');
  return kind + '\r\n    ' + lines.join('\r\n    ') + '\r\n\r\n';
}

export type RuleAction = 'up' | 'down' | 'remove' | 'copy' | 'insert';
export function arrange(d: Draft, action: RuleAction, index: number, raw = '') {
  const order: (number | Block)[] = d.blocks.map((_, i) => i);
  if (!d.blocks[index]) throw Error('请选择规则');
  let selected = index;
  if (action === 'remove') {
    order.splice(index, 1);
    selected = Math.min(index, order.length - 1);
  } else if (action === 'insert' || action === 'copy') {
    const current = (d.edits.get(index) ?? d.blocks[index]).raw;
    // A manual copy should not disappear the next time price tiers are refreshed.
    const text =
      action === 'insert' ? raw : current.replace(/^(Show|Hide)[ \t]+# \[poe2Hub\] /i, '$1 # ');
    order.splice(index, 0, { ...describeBlock(text), added: true });
  } else {
    selected = index + (action === 'up' ? -1 : 1);
    if (!d.blocks[selected]) return { draft: d, selected: index };
    [order[index], order[selected]] = [order[selected], order[index]];
  }
  return { draft: rearrange(d, order), selected };
}

export function invalidBlock(d: Draft) {
  for (const [i, b] of d.edits) {
    const heads = [...b.raw.matchAll(starts)];
    if (heads.length !== 1 || heads[0].index !== 0 || b.raw.includes('\0')) return i;
    for (const line of b.raw.split(/\r?\n/)) {
      const body = line.replace(/"[^"]*"/g, '').split('#')[0];
      if (body.includes('"')) return i;
      const size = body.match(/^\s*SetFontSize\s+(.*?)\s*$/i);
      if (size && (!/^\d+$/.test(size[1]) || Number(size[1]) < 18 || Number(size[1]) > 45))
        return i;
    }
  }
  return -1;
}

export function compileSource(d: Draft) {
  if (invalidBlock(d) !== -1) throw Error('请修正标记的规则后再生成。');
  return (
    d.prefix +
    d.blocks
      .map((b, i) => {
        const text = (d.edits.get(i) ?? b).raw;
        return i < d.blocks.length - 1 && !text.endsWith('\n')
          ? text + (b.raw.endsWith('\r\n') ? '\r\n' : '\n')
          : text;
      })
      .join('')
  );
}

export type Field =
  | 'SetFontSize'
  | 'SetTextColor'
  | 'SetBorderColor'
  | 'SetBackgroundColor'
  | 'PlayEffect'
  | 'PlayAlertSound';
const fieldPattern = (field: Field) =>
  new RegExp('^([ \\t]*' + field + '[ \\t]+)([^#\\r\\n]*?)([ \\t]*(?:#.*)?)$', 'im');
export function getField(raw: string, field: Field) {
  return raw.match(fieldPattern(field))?.[2] ?? '';
}
export function setField(raw: string, field: Field, value: string) {
  const pattern = fieldPattern(field);
  if (pattern.test(raw)) {
    if (!value)
      return raw.replace(new RegExp('^[ \\t]*' + field + '\\b[^\\r\\n]*(?:\\r?\\n|$)', 'im'), '');
    return raw.replace(pattern, (_, before, _old, after) => before + value + after);
  }
  if (!value) return raw;
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const boundary = raw.search(/^[ \t]*Continue\b/im);
  const before = boundary < 0 ? raw : raw.slice(0, boundary);
  const content = before.trimEnd();
  const indent = raw.match(/\n([ \t]+)\w/)?.[1] || '    ';
  return content + eol + indent + field + ' ' + value + raw.slice(content.length);
}

export function rgb(raw: string) {
  const channels = raw.split(/\s+/).slice(0, 3).map(Number);
  if (channels.length !== 3 || channels.some((c) => !Number.isInteger(c) || c < 0 || c > 255))
    return '';
  return '#' + channels.map((n) => n.toString(16).padStart(2, '0')).join('');
}
export function recolor(raw: string, field: Field, hex: string) {
  const alpha = getField(raw, field).split(/\s+/)[3];
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return setField(raw, field, channels.join(' ') + (alpha ? ' ' + alpha : ''));
}

// Unsaved edits stay in this session when switching between menus or sources.
const drafts = new Map<string, { draft: Draft; previous?: Draft }>();
export function useSource(name: string | null, version: number, seed: string | undefined) {
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState('');
  const [previous, setPrevious] = useState<Draft>();
  useEffect(() => {
    let active = true;
    setError('');
    setDraft(undefined);
    setPrevious(name !== null ? drafts.get(name)?.previous : undefined);
    if (name)
      void command<Source>('loot_filter_source', { base: name })
        .then((source) => {
          if (!active) return;
          const pending = drafts.get(name)?.draft;
          if (pending && pending.source.revision !== source.revision) {
            setError('底稿已在外部修改。可放弃旧编辑，重新读取文件。');
            return;
          }
          setDraft(pending ?? parseSource(source));
        })
        .catch((e) => {
          if (active) setError(e instanceof Error ? e.message : String(e));
        });
    return () => {
      active = false;
    };
  }, [name, version]);

  // Never merge refreshed quotes into an open draft without an explicit action.
  useEffect(() => {
    if (name !== '') return;
    const pending = drafts.get('')?.draft;
    if (pending || seed !== undefined)
      setDraft((current) =>
        current?.source.name === '' ? current : (pending ?? standalone(seed ?? '')),
      );
  }, [name, seed, version]);

  const current = draft?.source.name === name ? draft : undefined;
  function commit(next: Draft, before?: Draft) {
    if (next.source.name !== name) return;
    setPrevious(before);
    if (dirty(next)) drafts.set(name, { draft: next, previous: before });
    else drafts.delete(name);
    setDraft(next);
  }
  return {
    draft: current,
    error,
    update: (next: Draft) => commit(next, current),
    previous: current && previous,
    undo: () => {
      if (current && previous) commit(previous);
    },
    hasDraft: name !== null && drafts.has(name),
    discard: () => {
      if (name !== null) drafts.delete(name);
    },
  };
}
