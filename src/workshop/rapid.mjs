import { blank, canEditObject, Kind, kindNames, makeLayer, maxLayers, namedLayer } from './model.mjs';
import {
  parseRapidText,
  formatRapidText,
  applyRapidUpdate,
  formatRapidUpdate,
  setLayoutText,
} from '../../vendor/pannrum-rapid/src/rapid/index.ts';
import { rapidMember } from './rapid-schema.mjs';
import { FelixEditor } from '../../vendor/pannrum-rapid/src/felix/index.ts';
import { capture, projectGroup } from '../../vendor/pannrum-rapid/src/workshop/projection.ts';

const whole = 'Select the complete group, including every member.';
const key = (path) => JSON.stringify(path);
export function rapidFrame(layers, indices) {
  const first = layers[indices[0]];
  if (!first?.Rapid || !first.Group) return null;
  const members = layers.filter((l) => l.Group === first.Group);
  if (
    members.length !== indices.length ||
    indices.some((i) => layers[i]?.Group !== first.Group || !layers[i]?.Rapid)
  )
    return null;
  const anchor = members.find((l) => l.Rapid?.root);
  if (!anchor) return null;
  const { width, height, angle, dx, dy } = anchor.Rapid.root;
  return {
    X: anchor.X + dx,
    Y: anchor.Y + dy,
    Width: width,
    Height: height,
    Angle: angle,
    Transform: { Shear: 0, FlipX: false, FlipY: false },
    multiple: true,
    rapid: true,
  };
}

function eligible(project, indices) {
  const set = new Set(indices),
    groups = new Set();
  for (const i of set) {
    const l = project.Layers[i];
    if (!l?.Visible || !canEditObject(project, l))
      throw Error('Rapid Group contains locked or hidden artwork.');
    if (l.Group) groups.add(l.Group);
  }
  if (project.Layers.some((l, i) => groups.has(l.Group) && !set.has(i))) throw Error(whole);
  return [...set].sort((a, b) => a - b);
}

// The root travels with one layer. Its offset relative to that layer makes
// moves, reordering and ordinary copy/paste independent of layer indices.
function stamp(project, indices, paths, definition, frame, scales) {
  const id = frame.id ?? crypto.randomUUID();
  const Layers = project.Layers.slice();
  const anchor = Layers[indices[0]];
  const root = {
    definition,
    name: frame.name ?? 'Group',
    width: frame.width,
    height: frame.height,
    angle: frame.angle,
    dx: frame.x - anchor.X,
    dy: frame.y - anchor.Y,
  };
  indices.forEach((index, i) => {
    const Rapid = rapidMember.parse({ version: 1, path: paths[i], scale: scales[i], ...(i === 0 ? { root } : {}) });
    const { PausedRapid, ...layer } = Layers[index];
    Layers[index] = { ...layer, Group: id, Rapid };
  });
  return { ...project, Layers };
}

export const rapidCreationDefaults = Object.freeze({
  boundary: 'preferred',
  marginUnit: 3,
  horizontal: true,
  vertical: true,
  stretch: true,
});

function connectAxis(items, start, span, first, last, size, cross, crossSize, link, settings) {
  const tolerance = 1e-6;
  const before = new Map();
  const after = new Map();
  if (link) {
    for (const a of items) {
      for (const b of items) {
        if (a === b || b[first] <= a[first]) continue;
        const gap = b[first] - (a[first] + a[size]);
        const overlap = Math.min(a[cross] + a[crossSize], b[cross] + b[crossSize]) - Math.max(a[cross], b[cross]);
        if (gap < -tolerance || overlap < Math.min(a[crossSize], b[crossSize]) / 2) continue;
        if (gap < (after.get(a)?.gap ?? Infinity)) after.set(a, { item: b, gap });
        if (gap < (before.get(b)?.gap ?? Infinity)) before.set(b, { item: a, gap });
      }
    }
  }
  const boundary = (gap) => {
    if (gap > tolerance) return { spring: gap + (settings.boundary === 'preferred' ? 2 * settings.marginUnit : 0) };
    return settings.boundary === 'fixed' ? { basis: 0 } : 'preferred';
  };
  return items.map((item) => {
    const previous = before.get(item);
    const next = after.get(item)?.item;
    const tiedBefore = previous && after.get(previous.item)?.item === item;
    const tiedAfter = next && before.get(next)?.item === item;
    const length = item[size];
    return {
      [first]: tiedBefore
        ? { to: previous.item.id, edge: last, basis: previous.gap, tie: true }
        : boundary(item[first] - start),
      ...(tiedAfter ? {} : { [last]: boundary(start + span - (item[first] + length)) }),
      [size]: settings.stretch && (tiedBefore || tiedAfter) ? { basis: length, spring: length } : length,
    };
  });
}

export function createRapid(project, indices, options) {
  const settings = { ...rapidCreationDefaults, ...options };
  indices = eligible(project, indices);
  if (indices.length < 2) throw Error('Select at least two objects.');
  const names = new Set(['constructor', '__proto__', 'toString']);
  function name(label) {
    const base = label.trim().replaceAll('/', '-').slice(0, 145) || 'Object';
    let id = base,
      n = 2;
    while (names.has(id)) id = base + ' ' + n++;
    names.add(id);
    return id;
  }
  const paths = new Map(),
    entries = [];
  for (const index of indices) {
    if (paths.has(index)) continue;
    const l = project.Layers[index];
    if (l.Rapid) {
      const childIds = indices.filter((i) => project.Layers[i].Group === l.Group);
      const child = openRapid(project, childIds);
      if (child.angle % 360) throw Error('Set the child group rotation to zero before nesting.');
      const id = name('Group');
      for (const i of childIds) paths.set(i, [id, ...project.Layers[i].Rapid.path]);
      entries.push({
        id,
        left: child.x,
        top: child.y,
        width: child.width,
        height: child.height,
        group: child.editor.group,
        independentScale: true,
      });
    } else {
      const id = name(l.Name);
      const { layout, origin } = capture(project, [{ id, index }]);
      paths.set(index, [id]);
      entries.push({
        id,
        left: origin.x,
        top: origin.y,
        width: layout.width,
        height: layout.height,
        preferred: { width: layout.width, height: layout.height },
        margin: 4,
      });
    }
  }
  if (entries.length < 2) throw Error('Select another object to nest this group.');
  const left = Math.min(...entries.map((i) => i.left)),
    top = Math.min(...entries.map((i) => i.top));
  const contentWidth = Math.max(...entries.map((i) => i.left + i.width)) - left,
    contentHeight = Math.max(...entries.map((i) => i.top + i.height)) - top;
  const inset = settings.boundary === 'preferred' ? 2 * settings.marginUnit : 0;
  const x = left - inset,
    y = top - inset,
    width = contentWidth + 2 * inset,
    height = contentHeight + 2 * inset;
  const guides = ['X', 'Y'].flatMap((axis) =>
    project.Guides[axis]
      .map((at) => at - (axis === 'X' ? x : y))
      .filter((at) => at >= 0 && at <= (axis === 'X' ? width : height))
      .map((at) => ({ id: name('Guide ' + axis), axis: axis.toLowerCase(), at })),
  );
  const horizontal = connectAxis(entries, left, contentWidth, 'left', 'right', 'width', 'top', 'height', settings.horizontal, settings);
  const vertical = connectAxis(entries, top, contentHeight, 'top', 'bottom', 'height', 'left', 'width', settings.vertical, settings);
  const definition = {
    width,
    height,
    marginUnit: settings.marginUnit,
    items: entries.map(({ left, top, ...item }, index) => ({ ...item, ...horizontal[index], ...vertical[index] })),
    guides,
  };
  const next = stamp(
    project,
    indices,
    indices.map((i) => paths.get(i)),
    definition,
    {
      x,
      y,
      width,
      height,
      angle: 0,
      id: indices.every((i) => project.Layers[i].Group === project.Layers[indices[0]].Group)
        ? project.Layers[indices[0]].Group
        : undefined,
    },
    indices.map((i) => project.Layers[i].Rapid?.scale ?? 1),
  );
  openRapid(next, indices);
  return next;
}

export function openRapid(project, indices) {
  indices = eligible(project, indices);
  const frame = rapidFrame(project.Layers, indices);
  if (!frame) throw Error(whole);
  const roots = indices.map((i) => project.Layers[i].Rapid.root).filter(Boolean);
  if (roots.length !== 1) throw Error('Invalid Rapid Group root.');
  const { width, height, angle, definition } = roots[0];
  const editor = new FelixEditor(definition, { width, height });
  const paths = indices.map((i) => project.Layers[i].Rapid.path);
  const expected = new Set(editor.result.leaves.map((l) => key(l.path)));
  if (expected.size !== indices.length || paths.some((path) => !expected.delete(key(path))))
    throw Error('Invalid Rapid Group membership.');
  const Layers = project.Layers.slice();
  const members = indices.map((index, i) => {
    const native = Layers[index],
      s = native.Rapid.scale;
    // Recover reference metrics from the native layer, retaining any style
    // edits made since the previous solve. No duplicate images or paths.
    Layers[index] = {
      ...native,
      Width: native.Width / s,
      Height: native.Height / s,
      Angle: (native.Angle - angle) % 360,
      ...(native.Kind === Kind.Text ? { FontSize: native.FontSize / s } : {}),
      ...(native.Kind === Kind.Stroke ? { BrushWidth: native.BrushWidth / s } : {}),
      Appearance: { ...native.Appearance, OutlineWidth: native.Appearance.OutlineWidth / s },
    };
    return { id: key(paths[i]), index, path: paths[i] };
  });
  return {
    editor,
    indices,
    paths,
    id: Layers[indices[0]].Group,
    name: roots[0].name ?? 'Group',
    x: frame.X,
    y: frame.Y,
    width,
    height,
    angle,
    snapshot: { project: { ...project, Layers }, members },
  };
}

export function writeRapid(ctx, changes = {}) {
  const { editor, indices, paths, snapshot } = ctx;
  const frame = { ...ctx, ...changes };
  const result =
    frame.width === ctx.width && frame.height === ctx.height
      ? editor.result
      : editor.layoutAt(frame);
  const projected = projectGroup({ ...snapshot, origin: { x: frame.x, y: frame.y } }, result, frame.angle);
  const scales = new Map(result.leaves.map((l) => [key(l.path), l.scale]));
  return stamp(
    projected,
    indices,
    paths,
    editor.group,
    { ...frame, ...result.allocated },
    paths.map((p) => scales.get(key(p))),
  );
}

export function insertRapidShape(ctx, shape, bounds) {
  const { editor, snapshot } = ctx;
  const { group, result, x, y } = editor.local;
  const scale = result.worldScale;
  const left = (bounds.X - x) / scale,
    top = (bounds.Y - y) / scale,
    width = bounds.Width / scale,
    height = bounds.Height / scale;
  const used = new Set([...group.items, ...(group.guides ?? [])].map((item) => item.id));
  let id = shape.Name,
    suffix = 2;
  while (used.has(id)) id = shape.Name + ' ' + suffix++;
  const remaining = (gap) => gap < 0 ? gap : { spring: 1 };
  const member = {
    id, left, top, width, height,
    right: remaining(result.logical.width - left - width),
    bottom: remaining(result.logical.height - top - height),
    preferred: { width, height }, margin: 4,
  };
  function append(node, depth) {
    if (depth === editor.scope.length) return { ...node, items: [...node.items, member] };
    return { ...node, items: node.items.map(item => item.id === editor.scope[depth]
      ? { ...item, group: append(item.group, depth + 1) } : item) };
  }
  const definition = append(editor.group, 0);
  const index = snapshot.project.Layers.length;
  const path = [...editor.scope, id];
  const indices = [...ctx.indices, index];
  const native = {
    ...shape, Angle: 0, Width: width, Height: height,
    Appearance: { ...shape.Appearance, OutlineWidth: shape.Appearance.OutlineWidth / scale },
  };
  const project = writeRapid({
    ...ctx, indices, paths: [...ctx.paths, path], editor: new FelixEditor(definition, ctx),
    snapshot: {
      ...snapshot, project: { ...snapshot.project, Layers: [...snapshot.project.Layers, native] },
      members: [...snapshot.members, { id: key(path), index, path }],
    },
  });
  return { project, index, indices, path };
}

export function toggleRapid(project, indices, enabled, options) {
  indices = eligible(project, indices);
  const group = project.Layers[indices[0]]?.Group;
  if (indices.length < 2 || !group || indices.some((i) => project.Layers[i].Group !== group))
    throw Error(whole);
  const active = !!project.Layers[indices[0]].Rapid;
  if (indices.some((i) => !!project.Layers[i].Rapid !== active)) throw Error(whole);
  if (active === enabled) return project;
  if (enabled && !indices.some((i) => project.Layers[i].PausedRapid)) return createRapid(project, indices, options);
  const Layers = project.Layers.slice();
  for (const i of indices) {
    const { Rapid, PausedRapid, ...layer } = Layers[i];
    Layers[i] = enabled ? { ...layer, Rapid: PausedRapid } : { ...layer, PausedRapid: Rapid };
  }
  const next = { ...project, Layers };
  if (enabled) {
    const test = writeRapid(openRapid(next, indices));
    // A whole-group translation remains compatible. Do not silently snap
    // independently edited members back to a stale graph.
    if (
      indices.some((i) =>
        ['X', 'Y', 'Width', 'Height', 'Angle'].some((k) => Math.abs(test.Layers[i][k] - Layers[i][k]) > 1e-6),
      )
    )
      throw Error(
        'Geometry changed while Rapid was off. Undo the changes or use Create Rapid Group to capture new offsets.',
      );
  }
  return next;
}

export function insertRapidText(project, text, layerId, x = 0, y = 0) {
  const layer = namedLayer(project, layerId);
  if (!layer.Visible || layer.Locked) throw Error('Cannot insert on a hidden or locked layer.');
  const { name, group, art } = parseRapidText(text);
  if (project.Layers.length + art.length > maxLayers) throw Error('Too many objects for this picture.');
  const indices = art.map((_, i) => project.Layers.length + i);
  const added = art.map((a) =>
    makeLayer(
      kindNames.findIndex((k) => k.toLowerCase() === a.kind),
      {
        Name: a.id,
        LayerId: layer.Id,
        X: x,
        Y: y,
        Width: a.width,
        Height: a.height,
        Color: a.color,
        ...(a.kind === 'text' ? { Caption: a.caption, FontSize: a.fontSize } : {}),
      },
    ),
  );
  const next = stamp(
    { ...project, Layers: [...project.Layers, ...added] },
    indices,
    art.map((a) => [a.id]),
    group,
    { name, x, y, width: group.width, height: group.height, angle: 0 },
    art.map(() => 1),
  );
  return writeRapid(openRapid(next, indices));
}

export function exportRapidText(project, indices) {
  const ctx = openRapid(project, indices);
  const group = ctx.editor.group;
  const unsupported =
    'Group source supports flat shapes and text at design size with basic styling. Use .canvaswork to keep all artwork and settings.';
  const resized = group.width !== ctx.width || group.height !== ctx.height;
  if (ctx.angle || resized && !group.layouts?.length) throw Error(unsupported);
  const source = ctx.indices.map((i) => project.Layers[i]);
  const art = source.map((l) => ({
    id: l.Rapid.path[0],
    kind: kindNames[l.Kind].toLowerCase(),
    ...group.items.find((item) => item.id === l.Rapid.path[0])?.preferred,
    color: l.Color,
    caption: l.Caption,
    fontSize: l.FontSize / l.Rapid.scale,
  }));
  // Reconstruct first so an unsupported style, transform or asset is never silently dropped.
  try {
    const text = formatRapidText(group, ctx.name, art, { exact: true });
    const inserted = insertRapidText(blank(), text, 'layer-1', ctx.x, ctx.y);
    const copy = resized ? writeRapid(openRapid(inserted, inserted.Layers.map((_, i) => i)), ctx) : inserted;
    for (const [i, l] of source.entries()) {
      const other = copy.Layers[i];
      for (const k of Object.keys(l)) {
        if (['LayerId', 'Group', 'Rapid'].includes(k)) continue;
        if (typeof l[k] === 'number' && Math.abs(l[k] - other[k]) < 1e-7) continue;
        if (JSON.stringify(l[k]) !== JSON.stringify(other[k])) throw Error(unsupported);
      }
    }
    const rounded = formatRapidText(group, ctx.name, art);
    parseRapidText(rounded);
    return rounded;
  } catch {
    throw Error(unsupported);
  }
}

export function changeRapidText(project, indices, text) {
  const ctx = openRapid(project, indices);
  const Layers = ctx.snapshot.project.Layers;
  const members = new Map(ctx.snapshot.members.map(member => [member.id, member.index]));
  function applySharedAppearance(node, path = []) {
    for (const variant of node.layouts ?? []) {
      for (const item of variant.items) {
        if ((item.text !== undefined || item.fontSize !== undefined) &&
          Layers[members.get(key([...path, item.id]))]?.Kind !== Kind.Text)
          throw Error('Only text accepts captions and font sizes: ' + item.id);
      }
    }
    return { ...node, items: node.items.map(({ text, fontSize, color, ...item }) => {
      const next = [...path, item.id];
      if (item.group) return { ...item, group: applySharedAppearance(item.group, next) };
      if (text !== undefined || fontSize !== undefined || color !== undefined) {
        const index = members.get(key(next));
        const layer = Layers[index];
        if ((text !== undefined || fontSize !== undefined) && layer.Kind !== Kind.Text)
          throw Error('Only text accepts captions and font sizes: ' + item.id);
        Layers[index] = { ...layer, ...(text !== undefined && { Caption: text }),
          ...(fontSize !== undefined && { FontSize: fontSize }), ...(color !== undefined && { Color: color }) };
      }
      return item;
    }) };
  }
  const group = applySharedAppearance(applyRapidUpdate(ctx.editor.group, ctx.name, text));
  return writeRapid({ ...ctx, editor: new FelixEditor(group, ctx) });
}

export function changeRapidTitle(project, indices, path, value, layoutName) {
  const ctx = openRapid(project, indices);
  const member = ctx.snapshot.members.find(member => member.id === key(path));
  const native = ctx.snapshot.project.Layers[member?.index];
  if (native?.Kind !== Kind.Text) throw Error('Select a text member first.');
  if (value !== undefined && (typeof value !== 'string' || value.length > 4000)) throw Error('Invalid title');
  if (layoutName === undefined) {
    const Layers = project.Layers.slice();
    Layers[member.index] = { ...project.Layers[member.index], Caption: value };
    return { ...project, Layers };
  }
  function change(node, depth) {
    const id = path[depth];
    if (depth === path.length - 1) return setLayoutText(node, layoutName, id, value);
    return { ...node, items: node.items.map(item => item.id === id
      ? { ...item, group: change(item.group, depth + 1) } : item) };
  }
  return writeRapid({ ...ctx, editor: new FelixEditor(change(ctx.editor.group, 0), ctx) });
}

export function rapidGroups(project) {
  const groups = [];
  for (const item of project.Layers) {
    const root = item.Rapid?.root;
    if (!root) continue;
    const indices = project.Layers.flatMap((l, i) => (item.Group === l.Group ? [i] : []));
    groups.push({
      indices,
      name: root.name ?? 'Group',
      text: formatRapidUpdate(root.definition, root.name ?? 'Group'),
      members: indices.map((i) => ({ index: i, path: project.Layers[i].Rapid?.path })),
    });
  }
  return groups;
}

export function detachRapid(project, indices) {
  const ctx = openRapid(project, indices);
  let next = { ...project, Layers: project.Layers.slice() };
  for (const i of indices) {
    const { Rapid, ...native } = project.Layers[i];
    next.Layers[i] = { ...native, Group: null };
  }
  for (const item of ctx.editor.group.items) {
    if (!item.group) continue;
    const ids = ctx.indices.filter((i) => project.Layers[i].Rapid.path[0] === item.id);
    const child = ctx.editor.result.children[item.id];
    const box = ctx.editor.result.solution.boxes[item.id],
      s = ctx.editor.result.scale;
    const width = box.width * s,
      height = box.height * s;
    const cx = (box.x + box.width / 2) * s - ctx.width / 2,
      cy = (box.y + box.height / 2) * s - ctx.height / 2;
    const a = (ctx.angle * Math.PI) / 180;
    const x = ctx.x + ctx.width / 2 + cx * Math.cos(a) - cy * Math.sin(a) - width / 2;
    const y = ctx.y + ctx.height / 2 + cx * Math.sin(a) + cy * Math.cos(a) - height / 2;
    const definition = s === 1 ? item.group : { ...item.group, ...child.logical, strategy: 'scale' };
    next = stamp(
      next,
      ids,
      ids.map((i) => project.Layers[i].Rapid.path.slice(1)),
      definition,
      { width, height, x, y, angle: ctx.angle },
      ids.map((i) => project.Layers[i].Rapid.scale),
    );
  }
  return next;
}

// Non-Felix commands may change appearance, order, or translate a whole
// group. Reject partial geometry changes before they desynchronise links.
export function checkRapidEdit(previous, next) {
  const fail = () => {
    throw Error('Edit the whole Rapid Group or ungroup it before changing individual geometry.');
  };
  const groups = new Map();
  for (const l of previous.Layers)
    if (l.Rapid) {
      if (!groups.has(l.Group)) groups.set(l.Group, new Map());
      groups.get(l.Group).set(key(l.Rapid.path), l);
    }
  for (const [id, old] of groups) {
    const members = next.Layers.filter((l) => l.Group === id);
    if (!members.length) continue;
    if (members.length !== old.size) fail();
    let delta;
    for (const l of members) {
      const before = old.get(key(l.Rapid?.path));
      if (
        !before ||
        l.Width !== before.Width ||
        l.Height !== before.Height ||
        l.Angle !== before.Angle ||
        l.Transform.Shear !== before.Transform.Shear
      )
        fail();
      const dx = l.X - before.X,
        dy = l.Y - before.Y;
      delta ??= { dx, dy };
      if (Math.abs(dx - delta.dx) > 1e-7 || Math.abs(dy - delta.dy) > 1e-7) fail();
    }
  }
  const copies = new Set(next.Layers.filter((l) => l.Rapid && !groups.has(l.Group)).map((l) => l.Group));
  for (const id of copies) {
    const subset = next.Layers.flatMap((item, i) => (item.Group === id ? [i] : []));
    try {
      openRapid(next, subset);
    } catch {
      fail();
    }
  }
}
