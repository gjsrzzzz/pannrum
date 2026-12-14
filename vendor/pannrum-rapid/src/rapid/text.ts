import { parseConnection, formatConnection, formatLength } from './connection.ts';
import { layoutGroup, type Group, type GroupItem } from './groups.ts';
import { asLink, type Basis, type Link, type Slot, type Side } from '../helix/model.ts';
import { across, clampOwner, makeRoomForClamp, separateClamp } from '../helix/clamp.ts';
import { layoutSlots, resolveRapidLayout, type LayoutAppearance, type LayoutOverride, type RapidLayoutVariant } from './layouts.ts';

export interface RapidArt {
  id: string;
  kind: string;
  width: number;
  height: number;
  color: string;
  caption?: string;
  fontSize?: number;
}
interface Line {
  n: number;
  text: string;
}
const slots: Slot[] = ['left', 'right', 'top', 'bottom', 'width', 'height'];
const ident = String.raw`(?:"(?:[^"\\]|\\.)*"|[\p{L}_#][\p{L}\p{N}_./#-]*)`;
const source = new RegExp('^(' + ident + ')\\.(left|right|top|bottom|width|height)\\s*(->|=)\\s*(.+)$', 'u');
const appearance = new RegExp('^(' + ident + ')\\.(text|font-size|color)\\s*=\\s*(.+)$', 'u');
const reset = new RegExp('^reset\\s+(' + ident + ')\\.(left|right|top|bottom|width|height|text|font-size|color)$', 'u');
const layoutHeader = new RegExp('^layout\\s+(' + ident + ')(?:\\s+extends\\s+(' + ident + '))?$', 'u');
const target = new RegExp('^(' + ident + ')\\.(left|right|top|bottom)(?:\\s+(.+))?$', 'u');
const header = new RegExp('^(group|update)\\s+(' + ident + ')$', 'u');
const scalar = String.raw`(\d+(?:\.\d+)?)`;
const dimensions = scalar + '\\s*[x×]\\s*' + scalar;
const extent = new RegExp('^size\\s+' + dimensions + '$');
const spacing = new RegExp('^margin-unit\\s+(\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?)(?:\\s+in\\s+(' + ident + '))?$', 'iu');
function rounded(value: number, positive = false) {
  const text = formatLength(value);
  return text === '0' && positive ? '0.01' : text;
}
const declaration = new RegExp(
  '^([a-zA-Z]+)\\s+(' +
    ident +
    ')\\s+(?:("(?:[^"\\\\]|\\\\.)*")\\s+)?' +
    dimensions +
    '\\s+(#[a-fA-F0-9]{6})(?:\\s+' +
    scalar +
    ')?$',
  'u',
);
const shapes = [
  'rectangle',
  'ellipse',
  'triangle',
  'star',
  'arrow',
  'diamond',
  'callout',
  'banner',
  'hexagon',
  'chevron',
  'trapezoid',
  'pentagon',
  'text',
];
function fail(n: number, message: string): never {
  throw Error('Rapid Text line ' + n + ': ' + message);
}
function decode(raw: string, n: number) {
  let value = raw;
  if (raw.startsWith('"')) {
    try {
      value = JSON.parse(raw);
    } catch {
      fail(n, 'Invalid quoted string');
    }
  }
  if (!value.trim() || value.length > 160 || /[\r\n]/.test(value)) fail(n, 'Invalid name');
  return value;
}
function encode(name: string) {
  return /^[\p{L}_#][\p{L}\p{N}_/#-]*$/u.test(name) ? name : JSON.stringify(name);
}

interface TextLayout {
  name: string;
  extends?: string;
  minWidth?: number;
  maxWidth?: number;
  n: number;
  lines: Line[];
}

export function splitRapidTextLayouts(input: string) {
  const shared: string[] = [];
  const layouts: TextLayout[] = [];
  let block: TextLayout | undefined;
  let seenWhen = false;
  for (const [index, raw] of input.split(/\r?\n/).entries()) {
    const text = raw.trim(), n = index + 1;
    if (text.startsWith('layout ')) {
      const match = text.match(layoutHeader);
      if (!match) fail(n, 'Expected layout name with optional extends name');
      const name = decode(match[1]!, n);
      if (layouts.some(layout => layout.name === name)) fail(n, 'Duplicate layout ' + name);
      block = { name, ...(match[2] && { extends: decode(match[2], n) }), n, lines: [] };
      layouts.push(block);
      seenWhen = false;
    } else if (!block) shared.push(raw);
    else if (text) {
      if (text.startsWith('when ')) {
        if (seenWhen || block.lines.some(line => !line.text.startsWith('//')))
          fail(n, 'Put one width condition before the layout overrides');
        seenWhen = true;
        for (const part of text.slice(5).split(/\s+and\s+/)) {
          const condition = part.match(/^width\s*(>=|<)\s*(\d+(?:\.\d+)?)$/);
          if (!condition) fail(n, 'Use width >= number or width < number');
          const key = condition[1] === '>=' ? 'minWidth' : 'maxWidth';
          const value = Number(condition[2]);
          if (block[key] !== undefined || value > 8192) fail(n, 'Invalid width range');
          block[key] = value;
        }
      } else block.lines.push({ n, text });
    }
  }
  return { shared: shared.join('\n').trimEnd(), layouts };
}

function appearanceKey(key: string): keyof LayoutAppearance {
  if (key === 'font-size') return 'fontSize';
  return key === 'text' ? 'text' : 'color';
}

function setAppearance(item: LayoutAppearance, key: string, text: string, n: number) {
  if (key === 'text') {
    let value: unknown;
    try { value = JSON.parse(text); } catch { fail(n, 'Expected quoted text'); }
    if (typeof value !== 'string' || value.length > 4000) fail(n, 'Expected quoted text up to 4000 characters');
    item.text = value;
  } else if (key === 'font-size') {
    const value = Number(text);
    if (!/^\d+(?:\.\d+)?$/.test(text) || value < 1 || value > 600) fail(n, 'Invalid font size');
    item.fontSize = value;
  } else {
    if (!/^#[0-9a-f]{6}$/i.test(text)) fail(n, 'Expected a six-digit colour');
    item.color = text;
  }
}
function documentLines(input: string, kind: string) {
  if (input.length > 100000) fail(1, 'Document exceeds 100000 characters');
  const { shared, layouts } = splitRapidTextLayouts(input);
  const lines = shared
    .split(/\r?\n/)
    .map((s, i) => ({ n: i + 1, text: s.trim() }))
    .filter((l) => l.text && !l.text.startsWith('//'));
  const first = lines.shift();
  const match = first?.text.match(header);
  if (!first || !match || match[1] !== kind) fail(first?.n ?? 1, 'Expected ' + kind + ' followed by a name');
  if (lines.length + layouts.reduce((sum, layout) => sum + layout.lines.length + 1, 0) > 2000 ||
    !lines.length && !layouts.length || layouts.length > 32) fail(first.n, 'Expected 1 to 2000 statements and up to 32 layouts');
  return { name: decode(match[2]!, first.n), lines, layouts };
}

function parseValue(slot: Slot, op: string, rhs: string, n: number): Link | undefined {
  if (op === '=') return rhs === 'auto' ? undefined : parseConnection(rhs);
  const match = rhs.match(target);
  if (!match) fail(n, 'Expected target.side followed by a gap');
  const name = decode(match[1]!, n),
    edge = match[2] as Side;
  const raw = (match[3] ?? '0')
    .replace(/^\+\s*/, '')
    .replace(/^-\s*/, '-')
    .replace(/\s*,\s*|\s+/g, ',');
  const link = parseConnection(raw);
  if (link.to || link.edge) fail(n, 'Duplicate target');
  if (match[1] === 'parent') {
    if (edge !== slot) fail(n, 'Use the matching parent edge');
    return link;
  }
  return { ...link, to: name, edge };
}

// Resolve and solve the complete transaction. Intermediate edits can be
// inconsistent (e.g. moving a tie), so never commit an instruction at a time.
function apply(original: Group, lines: Line[], editing = false) {
  const group: Group = { ...original, items: original.items.map((i) => ({ ...i })) };
  const seen = new Set<string>();
  const authored = new Set(lines.flatMap(({ text, n }) => {
    const match = text.match(source);
    return match ? [JSON.stringify([decode(match[1]!, n).split('/'), match[2]])] : [];
  }));
  function scope(path: string[], n: number) {
    let parent = group;
    for (const id of path) {
      const item: GroupItem | undefined = parent.items.find((i) => i.id === id);
      if (!item?.group) fail(n, 'Unknown nested group ' + id);
      item.group = { ...item.group, items: item.group.items.map((i) => ({ ...i })) };
      parent = item.group;
    }
    return parent;
  }
  let last = 1;
  for (const { text, n } of lines) {
    last = n;
    const margin = text.match(spacing);
    if (margin) {
      const value = Number(margin[1]);
      if (!Number.isFinite(value) || value > 8192) fail(n, 'Margin unit must be between 0 and 8192');
      const path = margin[2] ? decode(margin[2], n).split('/') : [];
      const key = JSON.stringify([path, 'margin-unit']);
      if (seen.has(key)) fail(n, 'Duplicate margin unit');
      seen.add(key);
      scope(path, n).marginUnit = value;
      continue;
    }
    const custom = text.match(appearance);
    if (custom) {
      const path = decode(custom[1]!, n).split('/');
      const key = JSON.stringify([path, custom[2]]);
      if (seen.has(key)) fail(n, 'Duplicate assignment ' + custom[1] + '.' + custom[2]);
      seen.add(key);
      const item = scope(path.slice(0, -1), n).items.find(i => i.id === path.at(-1));
      if (!item || item.group) fail(n, 'Unknown artwork ' + custom[1]);
      setAppearance(item, custom[2]!, custom[3]!, n);
      continue;
    }
    const m = text.match(source);
    if (!m) fail(n, 'Expected margin-unit, item.slot = expression or item.side -> target.side + gap');
    const path = decode(m[1]!, n).split('/'),
      slot = m[2] as Slot;
    const key = JSON.stringify([path, slot]);
    if (seen.has(key)) fail(n, 'Duplicate assignment ' + m[1] + '.' + slot);
    seen.add(key);
    const parent = scope(path.slice(0, -1), n);
    const item = parent.items.find((i) => i.id === path.at(-1));
    if (!item) fail(n, 'Unknown member ' + m[1]);
    let value: Link | undefined;
    try {
      value = parseValue(slot, m[3]!, m[4]!, n);
    } catch (error) {
      if (String(error).includes('Rapid Text line')) throw error;
      fail(n, (error as Error).message);
    }
    const main = clampOwner(item, slot);
    if (main && !authored.has(JSON.stringify([path, main]))) {
      Object.assign(item, separateClamp(item, main));
    }
    if (editing && value?.clamp && value.to && slot !== 'width' && slot !== 'height' &&
      !asLink(item[slot] ?? 0).clamp) {
      const { first, last } = across(slot);
      if (![first, last].some(side => authored.has(JSON.stringify([path, side])))) {
        try {
          const updated = makeRoomForClamp(item, slot, value.to);
          if (updated !== item) {
            delete item[first];
            delete item[last];
          }
        } catch (error) { fail(n, (error as Error).message); }
      }
    }
    if (!value) {
      delete item[slot];
      continue;
    }
    if ((slot === 'width' || slot === 'height') && (value.to || value.edge || value.tie || value.clamp))
      fail(n, 'Size cannot target an edge');
    if (value.preferredLength !== undefined && (slot === 'width' || slot === 'height' || value.to !== undefined))
      fail(n, 'Preferred length needs a preferred boundary connection');
    if (
      value.to &&
      !['#previous', '#next'].includes(value.to) &&
      !parent.items.some((i) => i.id === value!.to) &&
      !parent.guides?.some((g) => g.id === value!.to)
    )
      fail(n, 'Unknown target ' + value.to + ' for ' + item.id + '.' + slot);
    if (value.edge && ['left', 'right'].includes(slot) !== ['left', 'right'].includes(value.edge))
      fail(n, 'Cross-axis connection');
    item[slot] = Object.keys(value).length === 1 && value.basis !== undefined ? value.basis : value;
  }
  try {
    layoutGroup({ ...group, layouts: undefined });
  } catch (error) {
    fail(last, (error as Error).message);
  }
  return group;
}

function applyLayouts(group: Group, blocks: TextLayout[], editing = false, art?: RapidArt[]) {
  if (!blocks.length && !group.layouts) return group;
  const variants = new Map(group.layouts?.map(layout => [layout.name, layout]));
  const members = new Set(group.items.map(item => item.id));
  for (const block of blocks) {
    const previous = variants.get(block.name);
    const items = new Map(previous?.items.map(item => [item.id, item]));
    const seen = new Set<string>();
    let marginUnit = previous?.marginUnit;
    for (const { n, text } of block.lines) {
      if (text.startsWith('//')) continue;
      const margin = text.match(spacing);
      if (margin && !margin[2]) {
        if (seen.has('margin-unit') || Number(margin[1]) > 8192) fail(n, 'Invalid or duplicate margin unit');
        marginUnit = Number(margin[1]);
        seen.add('margin-unit');
        continue;
      }
      const custom = text.match(appearance), connection = text.match(source), remove = editing ? text.match(reset) : null;
      const match = custom ?? connection ?? remove;
      if (!match) fail(n, 'Expected a layout property or connection override');
      const id = decode(match[1]!, n), field = match[2]!;
      if (!members.has(id)) fail(n, 'Unknown layout member ' + id);
      const key = JSON.stringify([id, field]);
      if (seen.has(key)) fail(n, 'Duplicate layout override ' + id + '.' + field);
      seen.add(key);
      const item: LayoutOverride = { ...items.get(id), id };
      const slot = layoutSlots.find(slot => slot === field);
      if (remove) delete item[slot ?? appearanceKey(field)];
      else if (custom) {
        if (art && field !== 'color' && art.find(a => a.id === id)?.kind !== 'text')
          fail(n, 'Only text accepts captions and font sizes');
        setAppearance(item, field, custom[3]!, n);
      } else if (slot && connection) {
        let value: Link | undefined;
        try { value = parseValue(slot, connection[3]!, connection[4]!, n); }
        catch (error) { fail(n, (error as Error).message.replace(/^Rapid Text line \d+: /, '')); }
        if ((slot === 'width' || slot === 'height') && (value?.to || value?.edge || value?.tie || value?.clamp))
          fail(n, 'Size cannot target an edge');
        item[slot] = !value ? null : Object.keys(value).length === 1 && value.basis !== undefined ? value.basis : value;
      }
      if (Object.keys(item).length === 1) items.delete(id);
      else items.set(id, item);
    }
    variants.set(block.name, { ...previous, name: block.name,
      ...(block.extends !== undefined && { extends: block.extends }),
      ...(block.minWidth !== undefined && { minWidth: block.minWidth }),
      ...(block.maxWidth !== undefined && { maxWidth: block.maxWidth }),
      ...(marginUnit !== undefined && { marginUnit }), items: [...items.values()] });
  }
  const layouts = [...variants.values()];
  if (layouts.length > 32) fail(1, 'Use up to 32 layouts');
  for (const [index, variant] of layouts.entries()) {
    const n = blocks.find(block => block.name === variant.name)?.n ?? 1;
    const lower = variant.minWidth ?? 0, upper = variant.maxWidth ?? Infinity;
    const hasRange = variant.minWidth !== undefined || variant.maxWidth !== undefined;
    if (upper <= lower) fail(n, 'Empty width range for ' + variant.name);
    for (const other of layouts.slice(0, index)) {
      const otherHasRange = other.minWidth !== undefined || other.maxWidth !== undefined;
      if (!hasRange && !otherHasRange || hasRange && otherHasRange &&
        Math.max(lower, other.minWidth ?? 0) < Math.min(upper, other.maxWidth ?? Infinity))
        fail(n, 'Overlapping layouts ' + other.name + ' and ' + variant.name);
    }
    try { layoutGroup(resolveRapidLayout({ ...group, layouts }, variant.name)); }
    catch (error) { fail(n, variant.name + ' layout: ' + (error as Error).message); }
  }
  return { ...group, layouts };
}

export function applyRapidUpdate(group: Group, expectedName: string, input: string): Group {
  const { name, lines, layouts } = documentLines(input, 'update');
  if (name !== expectedName) fail(1, 'Expected update ' + encode(expectedName));
  return applyLayouts(lines.length ? apply(group, lines, true) : group, layouts, true);
}

export function parseRapidText(input: string) {
  const { name, lines, layouts } = documentLines(input, 'group');
  const art: RapidArt[] = [],
    rules: Line[] = [];
  let width = 0,
    height = 0;
  for (const { text, n } of lines) {
    const size = text.match(extent);
    if (size) {
      if (width) fail(n, 'Duplicate group size');
      width = Number(size[1]);
      height = Number(size[2]);
      if (![width, height].every((v) => v >= 1 && v <= 8192)) fail(n, 'Invalid group size');
      continue;
    }
    if (source.test(text) || spacing.test(text) || appearance.test(text)) {
      rules.push({ n, text });
      continue;
    }
    const m = text.match(declaration);
    if (!m) fail(n, 'Expected a shape, text, size, margin-unit or connection');
    const kind = m[1]!.toLowerCase(),
      id = decode(m[2]!, n);
    if (!shapes.includes(kind)) fail(n, 'Unsupported shape ' + kind);
    if (id.includes('/') || id.startsWith('#') || id === 'parent' || id.length > 150)
      fail(n, 'Reserved member name ' + id);
    if (art.some((a) => a.id === id)) fail(n, 'Duplicate member ' + id);
    const item: RapidArt = { kind, id, width: Number(m[4]), height: Number(m[5]), color: m[6]! };
    if (![item.width, item.height].every((v) => v >= 1 && v <= 8192)) fail(n, 'Invalid shape dimensions');
    if (kind === 'text') {
      if (!m[3]) fail(n, 'Expected quoted caption');
      try {
        item.caption = JSON.parse(m[3]);
      } catch {
        fail(n, 'Invalid caption escape');
      }
      item.fontSize = Number(m[7] ?? 20);
      if (item.caption!.length > 4000 || item.fontSize < 1 || item.fontSize > 600)
        fail(n, 'Invalid caption length or font size');
    } else if (m[3] || m[7]) fail(n, 'Only text accepts a caption and font size');
    art.push(item);
  }
  if (!width || art.length < 2 || art.length > 250) fail(1, 'Supply a size and 2 to 250 objects');
  const items = art.map(({ id, width, height }) => ({
    id,
    width,
    height,
    preferred: { width, height },
    margin: 4,
  }));
  const base = apply({ width, height, items }, rules);
  const shared = { ...base, items: base.items.map(({ text, color, fontSize, ...item }, i) => {
    const a = art[i]!;
    if ((text !== undefined || fontSize !== undefined) && a.kind !== 'text') fail(1, 'Only text accepts captions and font sizes');
    if (text !== undefined) a.caption = text;
    if (color !== undefined) a.color = color;
    if (fontSize !== undefined) a.fontSize = fontSize;
    return item;
  }) };
  return { name, art, group: applyLayouts(shared, layouts, false, art) };
}

/** Flat document at its design size. Never flatten a nested layout or drop constraints. */
export function formatRapidText(group: Group, name: string, art: RapidArt[], { exact = false } = {}) {
  if (
    group.items.length !== art.length ||
    group.guides?.length ||
    group.strategy ||
    group.responsiveness !== undefined ||
    group.belowMinimum
  )
    throw Error('Unsupported group settings');
  const numberText = exact ? String : rounded;
  const lines = ['group ' + encode(name), 'size ' + numberText(group.width) + ' x ' + numberText(group.height)];
  for (const [i, item] of group.items.entries()) {
    const a = art[i]!;
    if (item.group || item.equalWidth || item.equalHeight || item.id !== a.id || item.margin !== 4)
      throw Error('Unsupported layout for ' + item.id);
    const fields = [a.kind, encode(a.id)];
    if (a.kind === 'text') fields.push(JSON.stringify(a.caption));
    fields.push(numberText(a.width), 'x', numberText(a.height), a.color);
    if (a.fontSize !== undefined && a.kind === 'text') fields.push(numberText(a.fontSize));
    lines.push(fields.join(' '));
    // A declaration supplies both dimensions. Keep explicitly cleared sizes cleared.
    for (const size of ['width', 'height'] as const)
      if (item[size] === undefined) lines.push(encode(a.id) + '.' + size + ' = auto');
  }
  lines.push(...formatRapidUpdate(group, name, { exact }).split('\n').slice(1));
  return lines.join('\n');
}

export function formatRapidUpdate(group: Group, name: string, { exact = false } = {}) {
  const numberText = exact ? String : rounded;
  const lines = ['update ' + encode(name)];
  function appendSlot(path: string, slot: Slot, value: Link | Basis | null, indent = '') {
    const label = indent + encode(path) + '.' + slot;
    if (value === null) {
      lines.push(label + ' = auto');
      return;
    }
    const { to, edge, ...rest } = asLink(value);
    if (to !== undefined) {
      const side = edge ?? ({ left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const)[slot as Side];
      const id = to === 'parent' ? JSON.stringify(to) : encode(to);
      lines.push(label + ' -> ' + id + '.' + side + ' ' + formatConnection(rest, numberText));
    } else lines.push(label + ' = ' + formatConnection(rest, numberText));
  }
  function appendAppearance(path: string, item: LayoutAppearance, indent = '') {
    const label = indent + encode(path);
    if (item.text !== undefined) lines.push(label + '.text = ' + JSON.stringify(item.text));
    if (item.fontSize !== undefined) lines.push(label + '.font-size = ' + numberText(item.fontSize));
    if (item.color !== undefined) lines.push(label + '.color = ' + item.color);
  }
  function walk(node: Group, prefix: string) {
    if (node.marginUnit !== undefined)
      lines.push('margin-unit ' + numberText(node.marginUnit) + (prefix ? ' in ' + encode(prefix.slice(0, -1)) : ''));
    for (const item of node.items) {
      const path = prefix + item.id;
      appendAppearance(path, item);
      for (const slot of slots) {
        const raw = item[slot];
        if (raw === undefined) continue;
        appendSlot(path, slot, raw);
      }
      if (item.group) walk(item.group, path + '/');
    }
  }
  walk(group, '');
  for (const layout of group.layouts ?? []) {
    lines.push('', 'layout ' + encode(layout.name) + (layout.extends ? ' extends ' + encode(layout.extends) : ''));
    const conditions = [];
    if (layout.minWidth !== undefined) conditions.push('width >= ' + numberText(layout.minWidth));
    if (layout.maxWidth !== undefined) conditions.push('width < ' + numberText(layout.maxWidth));
    if (conditions.length) lines.push('    when ' + conditions.join(' and '));
    if (layout.marginUnit !== undefined) lines.push('    margin-unit ' + numberText(layout.marginUnit));
    for (const item of layout.items) {
      appendAppearance(item.id, item, '    ');
      for (const slot of slots) if (item[slot] !== undefined) appendSlot(item.id, slot, item[slot], '    ');
    }
  }
  return lines.join('\n');
}
