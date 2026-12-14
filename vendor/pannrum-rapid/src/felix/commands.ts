import {
  hold,
  type Alignment,
  type Link,
  type Slot,
  type Rect,
  type Dimension,
  type Axis,
  type Basis,
  type Guide,
  type Side,
} from '../helix/index.ts';
import { asLink, axes } from '../helix/model.ts';
import { clampLink, clampOwner, makeRoomForClamp, separateClamp } from '../helix/clamp.ts';
import type { Group, GroupItem, GroupResult } from '../rapid/index.ts';

export type Edit =
  | { kind: 'move'; rect: Partial<Rect> }
  | { kind: 'connect'; slot: Slot; value: Basis | Link | undefined }
  | { kind: 'align'; slot: Dimension; peer: string }
  | { kind: 'justify'; slot: Dimension; align: Alignment['align'] };

export interface Local {
  group: Group;
  result: GroupResult;
  /** Unrotated display origin relative to the root. */
  x: number;
  y: number;
}
const external: Side[] = ['left', 'right', 'top', 'bottom'];
const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const;
const internal = (s: Slot): s is Dimension => s === 'width' || s === 'height';
export const visible = (item: GroupItem) => !item.visibility || item.visibility === 'visible';
export function slots(guide?: Guide, sizes = false): Slot[] {
  if (guide) return guide.axis === 'x' ? ['left', 'right'] : ['top', 'bottom'];
  return sizes ? [...external, 'width', 'height'] : [...external];
}

function sides(guide: Guide) {
  return guide.axis === 'x' ? axes[0] : axes[1];
}
function fixedGap({ group, result }: Local, guide: Guide, slot: Slot) {
  const { first, size } = sides(guide);
  const pad = typeof group.padding === 'number' ? group.padding : (group.padding?.[slot as Side] ?? 0);
  const at = result.solution!.guidePositions[guide.id]!;
  return (slot === first ? at : result.logical[size] - at) - pad;
}
function link(raw: Link | Basis | undefined) {
  return raw === undefined ? undefined : { ...asLink(raw) };
}
function same(a?: Link, b?: Link) {
  if (!a || !b) return a === b;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof Link)[]);
  return [...keys].every((k) => a[k] === b[k]);
}

// A shared gap has one actual owner. Mirror it for the opposite handle,
// then write length-only edits back to the owner's original symbolic link.
function reciprocal(local: Local, id: string, slot: Side) {
  const edge = opposite[slot];
  const peer = local.result.resolved.items.find((item) => {
    const value = item[edge];
    return typeof value === 'object' && value.tie && value.to === id;
  });
  if (peer) {
    const owner = local.group.items.find((i) => i.id === peer.id)!;
    return { owner, edge, raw: link(owner[edge])! };
  }
}

export function inspect(local: Local, id: string, slot: Slot): Link | undefined {
  const guide = local.group.guides?.find((g) => g.id === id);
  if (!slots(guide, true).includes(slot)) throw new Error('Invalid slot for this axis');
  if (guide) {
    if ('at' in guide) return { basis: fixedGap(local, guide, slot) };
    return link(guide[slot === sides(guide).first ? 'before' : 'after']);
  }
  const item = local.group.items.find((i) => i.id === id)!;
  if (!internal(slot)) {
    const other = reciprocal(local, id, slot);
    if (other) return { ...other.raw, to: other.owner.id, edge: other.edge };
    const main = clampOwner(item, slot);
    if (main && item[slot] === undefined) {
      const resolved = local.result.resolved.items.find(entry => entry.id === id)!;
      const target = asLink(resolved[main] ?? item[main]!).to!;
      return clampLink(resolved, main, target, slot);
    }
  }
  return link(item[slot]);
}

export function springEdit(local: Local, id: string, slot: Slot): Edit {
  const current = inspect(local, id, slot) ?? {};
  const { spring, ...link } = current;
  if (!spring) return { kind: 'connect', slot, value: { ...link, spring: 1 } };
  // Turning off a numerical spring freezes its solved gap or size.
  // Preferred and minimum links still follow their measurement policy.
  if (typeof link.basis !== 'string') {
    const other = internal(slot) ? undefined : reciprocal(local, id, slot);
    const owner = other?.owner.id ?? id;
    const sourceSlot = other?.edge ?? slot;
    const part = local.result
      .solution!.tracks.flatMap((track) => track.parts)
      .find((part) => part.source?.id === owner && part.source.slot === sourceSlot);
    link.basis = part?.length ?? link.basis ?? 0;
  }
  return { kind: 'connect', slot, value: link };
}

function assign(item: GroupItem, slot: Slot, value?: Link | Basis) {
  const result = { ...item };
  if (value === undefined) delete result[slot];
  else result[slot] = value;
  return result;
}

function connect(local: Local, id: string, slot: Slot, value?: Link | Basis): Group {
  const { group } = local;
  const old = inspect(local, id, slot);
  const next = link(value);
  if (same(old, next)) return group;
  if (internal(slot) && (next?.to !== undefined || next?.edge || next?.tie || next?.clamp))
    throw new Error('An internal size cannot target an edge');
  if (next?.preferredLength !== undefined && (internal(slot) || next.to !== undefined || next.basis !== 'preferred'))
    throw new Error('Preferred length needs a preferred boundary connection');
  const guide = group.guides?.find((g) => g.id === id);
  if (guide) {
    const field = slot === sides(guide).first ? 'before' : 'after';
    const replacement = { id, axis: guide.axis, ...('at' in guide ? {} : guide), [field]: value };
    return { ...group, guides: group.guides!.map((g) => (g === guide ? replacement : g)) };
  }
  const other = internal(slot) ? undefined : reciprocal(local, id, slot);
  if (other && next && !next.tie && next.to === other.owner.id && (!next.edge || next.edge === other.edge) &&
    (next.clamp || same(old, { ...next, tie: true }))) {
    // Attachment changes made at either end keep the original authored source.
    return connect(local, other.owner.id, other.edge, { ...next, to: other.raw.to, edge: other.raw.edge });
  }
  const keep = other && next?.tie && next.to === other.owner.id && (!next.edge || next.edge === other.edge);
  const defaultEdge = internal(slot) ? undefined : opposite[slot];
  const releasedEdge = old?.edge ?? defaultEdge;
  const released = old?.tie && (!next?.tie || next.to !== old.to || (next.edge ?? defaultEdge) !== releasedEdge)
    ? group.items.find((item) => item.id === old.to)
    : undefined;
  const tiedEdge = next?.edge ?? defaultEdge;
  const tiedPeer = next?.tie && tiedEdge === defaultEdge
    ? group.items.find((item) => item.id === next.to)
    : undefined;
  const selected = group.items.find(item => item.id === id)!;
  const main = clampOwner(selected, slot);
  const breakMain = !internal(slot) && old?.clamp && next && !next.clamp && !next.tie && next.to === old.to &&
    (next.edge ?? defaultEdge) === releasedEdge;
  const addClamp = !internal(slot) && next?.clamp && next.to && !old?.clamp;
  function releasedBoundary(item: GroupItem, edge: Side): Link | undefined {
    const { first, size, axis } = edge === 'left' || edge === 'right' ? axes[0] : axes[1];
    const { spring } = asLink(item[size] ?? 0);
    if (!spring) return;
    const { solution, logical } = local.result;
    const box = solution!.boxes[item.id]!;
    const padding = typeof group.padding === 'number' ? group.padding : group.padding?.[edge] ?? 0;
    const gap = (edge === first ? box[axis] : logical[size] - box[axis] - box[size]) - padding;
    // The released member still has a size spring. Keep its original share
    // of the track so it cannot grow through the member it was just tied to.
    return gap > 0 ? { spring: gap / (box[size] || 1) * spring } : { basis: 0 };
  }
  return {
    ...group,
    items: group.items.map((original) => {
      let item = original;
      if (item === selected && main) item = separateClamp(item, main);
      else if (breakMain && item === (other?.owner ?? selected)) item = separateClamp(item, other?.edge ?? slot as Side);
      if (addClamp && item.id === (keep ? other.owner.id : id)) {
        const source = keep ? other.edge : slot as Side;
        const resolved = local.result.resolved.items.find(entry => entry.id === item.id)!;
        const target = keep || next.to === old?.to ? asLink(resolved[source] ?? (keep ? other.raw : next)).to : next.to;
        item = makeRoomForClamp(item, source, target ?? next.to!, resolved);
      }
      if (other && original === other.owner) {
        const edited = keep ? { ...next, to: other.raw.to, edge: other.raw.edge } : releasedBoundary(item, other.edge);
        return assign(item, other.edge, edited);
      }
      if (item === released && releasedEdge) {
        const boundary = releasedBoundary(item, releasedEdge);
        if (boundary) return assign(item, releasedEdge, boundary);
      }
      if (item === tiedPeer && tiedEdge && item[tiedEdge] !== undefined && asLink(item[tiedEdge]!).to === undefined)
        return assign(item, tiedEdge, undefined);
      return item.id === id && !keep ? assign(item, slot, value) : item;
    }),
  };
}

function align(group: Group, id: string, slot: Dimension, peer: string) {
  const key = slot === 'width' ? 'equalWidth' : 'equalHeight';
  const a = group.items.find((item) => item.id === id);
  const b = group.items.find((item) => item.id === peer);
  if (!a || !b || a === b || !visible(b)) throw new Error('Select a different visible peer');
  const first = a[key]?.group,
    second = b[key]?.group;
  if (first && first === second) return group;
  const used = new Set(group.items.map((item) => item[key]?.group));
  let name = first ?? second;
  if (!name) {
    let n = 1;
    while (used.has(slot + n)) n++;
    name = slot + n;
  }
  const members = new Set([first, second].filter(Boolean));
  return {
    ...group,
    items: group.items.map((item) => {
      const current = item[key];
      if (item !== a && item !== b && (!current || !members.has(current.group))) return item;
      return { ...item, [key]: { ...current, group: name } };
    }),
  };
}

function justify(group: Group, id: string, { slot, align }: Extract<Edit, { kind: 'justify' }>) {
  const key = slot === 'width' ? 'equalWidth' : 'equalHeight';
  const current = group.items.find((i) => i.id === id)?.[key];
  if (!current) throw new Error('Join an alignment group first');
  if (align === (current.align ?? 'stretch')) return group;
  const count = group.items.filter((i) => i[key]?.group === current.group).length;
  return {
    ...group,
    items: group.items.map((item) => {
      if (item[key]?.group !== current.group) return item;
      if (align) return item.id === id ? { ...item, [key]: { ...current, align } } : item;
      if (item.id !== id && count > 2) return item;
      const copy = { ...item };
      delete copy[key];
      return copy;
    }),
  };
}

function move(local: Local, id: string, rect: Partial<Rect>) {
  const { group, result } = local;
  const edit = hold(result.resolved, id, rect);
  if (edit.layout === result.resolved) return { group, blocked: edit.blocked };
  // Transfer only edited numbers. Copying solver inputs would bake in
  // #previous, nested measurements and the current logical viewport.
  const items = group.items.map((item, i) => {
    const before = result.resolved.items[i]!,
      after = edit.layout.items[i]!;
    let updated = item;
    for (const slot of slots(undefined, true)) {
      if (before[slot] === after[slot]) continue;
      const raw = item[slot];
      const { basis, preferredLength } = asLink(after[slot]!);
      if (typeof raw === 'object') {
        const { preferredLength: _previous, ...link } = asLink(raw);
        updated = assign(updated, slot, { ...link, basis, ...(preferredLength !== undefined && { preferredLength }) });
      } else updated = assign(updated, slot, basis);
    }
    return updated;
  });
  return { group: { ...group, items }, blocked: edit.blocked };
}

export function editLocal(local: Local, id: string, edit: Edit): { group: Group; blocked: Axis[] } {
  if (edit.kind === 'move') return move(local, id, edit.rect);
  if (edit.kind === 'justify') return { group: justify(local.group, id, edit), blocked: [] };
  const group =
    edit.kind === 'connect'
      ? connect(local, id, edit.slot, edit.value)
      : align(local.group, id, edit.slot, edit.peer);
  return { group, blocked: [] };
}
