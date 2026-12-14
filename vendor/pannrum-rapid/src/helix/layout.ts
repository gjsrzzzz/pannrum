import { allocate, finite, nonNegative, type Segment } from './chain.ts';
import { across, clampLink } from './clamp.ts';
import {
  asLink,
  axes,
  type Direction,
  type FixedGuide,
  type Insets,
  type Item,
  type Layout,
  type Link,
  type Rect,
  type Side,
  type Solution,
  type Source,
  type Track,
} from './model.ts';

interface Part extends Segment {
  natural: number;
  source?: Source;
}
interface Joint {
  next: Item;
  source: Source;
}
interface Span {
  start: number;
  length: number;
}
const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const;
const inset = (v: Insets | undefined, side: Side) =>
  nonNegative(typeof v === 'number' ? v : (v?.[side] ?? 0), side + ' inset');
const margin = (v: Item | undefined, side: Side) =>
  v?.visibility === 'collapsed' ? 0 : inset(v?.margin, side);

function resolve(link: Link, min: number, preferred: number, source?: Source, sharedGap?: number): Part {
  const basis = link.basis ?? 0;
  const captured = basis === 'preferred' && link.to === undefined && sharedGap === undefined ? link.preferredLength : undefined;
  const natural = (basis === 'preferred' ? sharedGap : undefined) ??
    (captured === undefined ? preferred : finite(captured, 'preferred gap'));
  // A captured spring aims for its design gap and can give back space on shrink.
  const floor = basis === 'minimum' ? min : basis === 'preferred'
    ? captured !== undefined && link.spring ? Math.min(0, natural) : natural
    : finite(basis, 'length');
  if (link.spring !== undefined && !(Number.isFinite(link.spring) && link.spring > 0))
    throw new RangeError('Spring weight must be positive and finite');
  const weight = link.spring;
  return { floor, weight, natural: weight ? Math.max(floor, natural) : floor, source };
}

// Preferred span is the smallest pool in which every spring can reach its
// natural size under weighted allocation. Some peers may already be frozen.
function preferredSpan(parts: Part[]): number {
  let rate = 0;
  for (const p of parts) if (p.weight && p.natural > p.floor) rate = Math.max(rate, p.natural / p.weight);
  return parts.reduce((s, p) => s + (p.weight ? Math.max(p.floor, p.weight * rate) : p.floor), 0);
}

function expandClamps(item: Item): Item {
  let result = item;
  for (const direction of axes) {
    for (const slot of [direction.first, direction.last]) {
      const link = item[slot];
      if (typeof link !== 'object' || !link.clamp) continue;
      const { first, last } = across(slot);
      if (!link.to) throw new Error(item.id + '.' + slot + ' clamp needs a peer');
      const occupied = [first, last].filter(side => result[side] !== undefined);
      if (occupied.length) throw new Error('Clamp needs free perpendicular edges. Already connected: ' +
        occupied.map(side => item.id + '.' + side).join(', '));
      if (result === item) result = { ...item };
      result[first] = clampLink(item, slot, link.to, first);
      result[last] = clampLink(item, slot, link.to, last);
    }
  }
  return result;
}

function solveAxis(
  layout: Layout,
  dir: Direction,
  items: Map<string, Item>,
  guides: Map<string, FixedGuide>,
  boxes: Map<string, Rect>,
  tracks: Track[],
) {
  const { axis, first, last, size, alignment } = dir;
  const { marginUnit } = layout;
  const sharedGap = marginUnit === undefined ? undefined : marginUnit * 2;
  const low = inset(layout.padding, first);
  const high = nonNegative(layout[size], size) - inset(layout.padding, last);
  const after = new Map<Item, Joint>();
  const before = new Map<Item, Joint>();
  const extent = new Map<Item, Part>();
  const equal = new Map<string, number>();
  const starts: Item[] = [];

  // Resolve all references before walking dependencies. A tie is represented
  // once, so neither the solver nor an edit can double-count its length.
  for (const item of items.values()) {
    const spec = asLink(item[size] ?? 'preferred');
    const min = nonNegative(item.minimum?.[size] ?? 0, 'minimum ' + size);
    const pref = Math.max(min, nonNegative(item.preferred?.[size] ?? 0, 'preferred ' + size));
    const internal = resolve(spec, min, pref, { id: item.id, slot: size });
    nonNegative(internal.floor, item.id + '.' + size);
    if (item.visibility === 'collapsed') extent.set(item, { floor: 0, natural: 0 });
    else {
      extent.set(item, internal);
      const group = item[alignment]?.group;
      if (group !== undefined) {
        if (!group || spec.spring) throw new Error(item.id + ' needs a named, non-spring alignment span');
        equal.set(group, Math.max(equal.get(group) ?? 0, internal.floor));
      }
    }
    for (const slot of [first, last]) {
      const link = asLink(item[slot] ?? 0);
      const at = item.id + '.' + slot;
      const edge = link.edge ?? opposite[slot];
      if (edge !== first && edge !== last) throw new Error(at + ' has a cross-axis target');
      if (link.to === undefined) {
        if (link.tie || link.edge) throw new Error(at + ' needs a target');
        continue;
      }
      const guide = guides.get(link.to);
      if (guide) {
        if (guide.axis !== axis || link.tie || link.clamp) throw new Error(at + ' invalid guide attachment');
        continue;
      }
      const peer = items.get(link.to);
      if (!peer) throw new Error(at + ' missing target ' + link.to);
      if (peer === item) throw new Error(at + ' cannot target itself');
      if (!link.tie) continue;
      if (edge !== opposite[slot]) throw new Error(at + ' tie requires opposite edges');
      const incoming = slot === first ? after : before;
      const outgoing = slot === first ? before : after;
      if (peer[edge] !== undefined || incoming.has(peer) || outgoing.has(item))
        throw new Error(peer.id + '.' + edge + ' occupied by another connection');
      const source = { id: item.id, slot };
      outgoing.set(item, { next: peer, source });
      incoming.set(peer, { next: item, source });
    }
  }
  const head = new Map<Item, Item>();
  for (const item of items.values()) {
    if (before.has(item)) continue;
    starts.push(item);
    let current: Item | undefined = item;
    while (current) {
      head.set(current, item);
      current = after.get(current)?.next;
    }
  }
  if (head.size !== items.size)
    throw new Error(
      'Tie cycle on ' +
        axis +
        ' involving ' +
        [...items.values()]
          .filter((item) => !head.has(item))
          .map((item) => item.id)
          .join(', '),
    );

  const spans = new Map<Item, Span>();
  const active = new Set<Item>();
  function boundary(item: Item, slot: Side, implicitSpring: boolean) {
    const raw = item[slot];
    const link = asLink(raw ?? (implicitSpring ? { spring: 1 } : 0));
    const peer = link.to === undefined ? undefined : items.get(link.to);
    const edge = link.edge ?? opposite[slot];
    let position = slot === first ? low : high;
    if (peer) {
      visit(head.get(peer)!);
      const span = spans.get(peer)!;
      position = span.start + (edge === last ? span.length : 0);
    } else if (link.to !== undefined) position = guides.get(link.to)!.at;
    const gap = resolve(
      link,
      0,
      margin(item, slot) + margin(peer, edge),
      raw === undefined ? undefined : { id: item.id, slot },
      link.to !== undefined && guides.has(link.to) ? marginUnit : sharedGap,
    );
    return { position, gap };
  }
  function visit(root: Item) {
    if (spans.has(root)) return;
    if (active.has(root))
      throw new Error(
        'Dependency cycle on ' + axis + ' involving ' + [...active, root].map((item) => item.id).join(' -> '),
      );
    active.add(root);
    const members: Item[] = [];
    const parts: Part[] = [];
    let current = root;
    for (;;) {
      members.push(current);
      const internal = extent.get(current)!;
      const group = current[alignment]?.group;
      if (group && current.visibility !== 'collapsed') {
        const floor = equal.get(group)!;
        parts.push({ floor, natural: floor });
      } else parts.push(internal);
      const joint = after.get(current);
      if (!joint) break;
      const { id, slot } = joint.source;
      const link = asLink(items.get(id)![slot]!);
      parts.push(resolve(link, 0, margin(current, last) + margin(joint.next, first), joint.source, sharedGap));
      current = joint.next;
    }
    // An unspecified edge absorbs free space only if no other segment does.
    const flexible =
      parts.some((p) => p.weight) || asLink(root[first] ?? 0).spring || asLink(current[last] ?? 0).spring;
    const start = boundary(root, first, !flexible && current[last] !== undefined);
    const end = boundary(current, last, !flexible);
    parts.unshift(start.gap);
    parts.push(end.gap);
    const available = end.position - start.position;
    const result = allocate(Math.max(0, available), parts);
    const lengths = result.lengths;
    let cursor = start.position;
    members.forEach((item, i) => {
      cursor += lengths[2 * i]!;
      const length = lengths[2 * i + 1]!;
      spans.set(item, { start: cursor, length });
      const align = item[alignment]?.align ?? 'stretch';
      const actual = align === 'stretch' ? length : extent.get(item)!.floor;
      const offset = align === 'center' ? (length - actual) / 2 : align === 'end' ? length - actual : 0;
      const box = boxes.get(item.id)!;
      box[axis] = finite(cursor + offset, 'position');
      box[size] = actual;
      cursor += length;
    });
    tracks.push({
      axis,
      ids: members.map((m) => m.id),
      start: start.position,
      end: end.position,
      minimum: result.minimum,
      preferred: preferredSpan(parts),
      shortage: result.shortage + Math.max(0, -available),
      unused: result.unused,
      parts: parts.map((p, i) => ({ length: lengths[i]!, source: p.source })),
    });
    active.delete(root);
  }
  starts.forEach(visit);
}

function solveDirections(layout: Layout, directions: readonly Direction[]): Solution {
  if (layout.marginUnit !== undefined) nonNegative(layout.marginUnit, 'Margin unit');
  const items = new Map<string, Item>();
  const guides = new Map<string, FixedGuide>();
  const boxes = new Map<string, Rect>();
  const tracks: Track[] = [];
  for (const item of layout.items) {
    if (!item.id || items.has(item.id)) throw new Error('Empty or duplicate item ID ' + item.id);
    items.set(item.id, expandClamps(item));
    boxes.set(item.id, { x: 0, y: 0, width: 0, height: 0 });
  }
  const names = new Set(items.keys());
  for (const guide of layout.guides ?? []) {
    if (!guide.id || names.has(guide.id)) throw new Error('Empty or duplicate guide ID ' + guide.id);
    names.add(guide.id);
    if (guide.axis !== 'x' && guide.axis !== 'y') throw new Error('Invalid guide axis ' + guide.id);
    if ('at' in guide) {
      finite(guide.at, 'guide position');
      if ('before' in guide || 'after' in guide) throw new Error('Ambiguous guide ' + guide.id);
      guides.set(guide.id, guide);
    }
  }
  // Like HelixEngine.makeBarChains, resolve guides before any content.
  // Reuse the axis algorithm, keeping their spans out of the painted boxes.
  for (const dir of directions) {
    const nodes = new Map<string, Item>();
    const positions = new Map<string, Rect>();
    for (const guide of layout.guides ?? []) {
      if ('at' in guide || guide.axis !== dir.axis) continue;
      nodes.set(guide.id, {
        id: guide.id,
        [dir.first]: guide.before,
        [dir.last]: guide.after,
        [dir.size]: 0,
      });
      positions.set(guide.id, { x: 0, y: 0, width: 0, height: 0 });
    }
    if (nodes.size) solveAxis(layout, dir, nodes, guides, positions, tracks);
    for (const [id, pos] of positions) guides.set(id, { id, axis: dir.axis, at: pos[dir.axis] });
  }
  for (const dir of directions) solveAxis(layout, dir, items, guides, boxes, tracks);
  return {
    boxes: Object.fromEntries(boxes),
    tracks,
    guidePositions: Object.fromEntries([...guides].map(([id, g]) => [id, g.at])),
  };
}

/** Intrinsic size probes only change one axis. The other axis has already been validated. */
export function solveAxisTracks(layout: Layout, dir: Direction): Track[] {
  return solveDirections(layout, [dir]).tracks;
}

/** All coordinates are group-local logical units. No host or editor state is mutated. */
export function solve(layout: Layout): Solution {
  return solveDirections(layout, axes);
}
