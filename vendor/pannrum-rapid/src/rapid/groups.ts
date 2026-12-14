import {
  measureLayout,
  solve,
  type Layout,
  type Size,
  type Rect,
  type Solution,
  type Requirements,
} from '../helix/index.ts';
import { finite, nonNegative } from '../helix/chain.ts';
import { axes, asLink } from '../helix/model.ts';
import { resolveNeighbours, type OrderedItem, type OrderedLayout } from './neighbours.ts';
import { resolveRapidLayout, selectRapidLayout, type LayoutAppearance, type RapidLayoutVariant } from './layouts.ts';

export interface GroupItem extends OrderedItem, LayoutAppearance {
  group?: Group;
  independentScale?: boolean;
}
/** Width and height are the saved reference, never a previous preview. */
export interface Group extends OrderedLayout {
  items: readonly GroupItem[];
  strategy?: 'layout' | 'balanced' | 'scale';
  responsiveness?: number;
  belowMinimum?: 'fit' | 'clamp';
  layouts?: readonly RapidLayoutVariant[];
}
export interface Leaf {
  path: string[];
  box: Rect;
  scale: number;
  visibility: 'visible' | 'hidden' | 'collapsed';
}
export interface GroupResult extends Requirements {
  allocated: Size;
  logical: Size;
  scale: number;
  worldScale: number;
  /** Measured local inputs, with symbolic neighbour references resolved. */
  resolved: Layout;
  solution?: Solution;
  children: Record<string, GroupResult>;
  effective: Group;
  layoutName?: string;
  /** Absolute ID paths and displayed bounds relative to the root origin, before rotation. */
  leaves: Leaf[];
}
interface Prepared {
  group: Group;
  layout: Layout;
  requirements: Requirements;
  children: Map<string, Prepared>;
}

function prepare(group: Group, ancestors = new Set<Group>(), preparedGroups = new Map<Group, Prepared>()): Prepared {
  if (ancestors.has(group)) throw new Error('Recursive group definition');
  const cached = preparedGroups.get(group);
  if (cached) return cached;
  ancestors.add(group);
  for (const { size } of axes)
    if (finite(group[size], 'design ' + size) <= 0) throw new RangeError('Invalid design ' + size);
  if (nonNegative(group.responsiveness ?? 0.5, 'responsiveness') > 1)
    throw new RangeError('Invalid responsiveness');
  const children = new Map<string, Prepared>();
  const items = group.items.map((item) => {
    if (!item.group) return item;
    const child = prepare(item.group, ancestors, preparedGroups);
    children.set(item.id, child);
    const minimum = { ...child.requirements.minimum },
      preferred = { ...child.requirements.preferred };
    const measured = { ...item, minimum, preferred };
    for (const { size } of axes) {
      const label = item.id + '.' + size;
      minimum[size] = Math.max(minimum[size], nonNegative(item.minimum?.[size] ?? 0, label));
      preferred[size] = Math.max(
        minimum[size],
        preferred[size],
        nonNegative(item.preferred?.[size] ?? 0, label),
      );
      const spec = asLink(item[size] ?? 'preferred');
      const basis = spec.basis ?? 'minimum';
      // A fixed slot may contain an already scaled drawing. Only a child
      // that owns its scale can fit below its intrinsic minimum.
      const canFit = item.independentScale && item.group.belowMinimum !== 'clamp';
      if (typeof basis === 'number' && basis < minimum[size] && item.visibility !== 'collapsed' && !canFit)
        throw new RangeError(label + ' is smaller than the child minimum');
      measured[size] = { ...spec, basis };
    }
    return measured;
  });
  ancestors.delete(group);
  const { width, height, padding, guides, marginUnit } = group;
  const layout = resolveNeighbours({
    width,
    height,
    padding,
    guides,
    marginUnit,
    items: items.map(({ group, independentScale, text, color, fontSize, ...item }) => item),
  });
  const prepared = { group, layout, children, requirements: measureLayout(layout) };
  preparedGroups.set(group, prepared);
  return prepared;
}

export function measureGroup(group: Group): Requirements {
  return prepare(group).requirements;
}

function resize({ group, requirements: { minimum } }: Prepared, request: Size, inherited: boolean) {
  const allocated = {
    width: nonNegative(request.width, 'width'),
    height: nonNegative(request.height, 'height'),
  };
  if (!allocated.width || !allocated.height) return { allocated, scale: 0, logical: { width: 0, height: 0 } };
  if (inherited) return { allocated, scale: 1, logical: { ...allocated } };
  const clamp =
    group.belowMinimum === 'clamp' && (allocated.width < minimum.width || allocated.height < minimum.height);
  if (clamp) {
    allocated.width = Math.max(allocated.width, minimum.width);
    allocated.height = Math.max(allocated.height, minimum.height);
  }
  const k = group.strategy === 'layout' ? 0 : group.strategy === 'scale' ? 1 : (group.responsiveness ?? 0.5);
  const ratio = Math.min(allocated.width / group.width, allocated.height / group.height);
  const candidate = clamp || k === 0 ? 1 : 1 - k + k * ratio;
  const scale = finite(
    Math.min(
      candidate,
      minimum.width ? allocated.width / minimum.width : Infinity,
      minimum.height ? allocated.height / minimum.height : Infinity,
    ),
    'content scale',
  );
  if (!scale) throw new RangeError('Content scale underflow');
  const logical = {
    width: finite(allocated.width / scale, 'logical width'),
    height: finite(allocated.height / scale, 'logical height'),
  };
  return { allocated, scale, logical };
}

interface Context {
  x: number;
  y: number;
  scale: number;
  path: string[];
  visibility: Leaf['visibility'];
  inherit: boolean;
}

function place(node: Prepared, request: Size, parent: Context, layoutName?: string): GroupResult {
  const sizing = resize(node, request, parent.inherit);
  const worldScale = finite(parent.scale * sizing.scale, 'world scale');
  const resolved = { ...node.layout, ...sizing.logical };
  const solution = worldScale ? solve(resolved) : undefined;
  const children: Record<string, GroupResult> = Object.create(null);
  const leaves: Leaf[] = [];
  for (const item of node.group.items) {
    const path = [...parent.path, item.id];
    const local = solution?.boxes[item.id] ?? { x: 0, y: 0, width: 0, height: 0 };
    const x = finite(parent.x + local.x * worldScale, 'display x');
    const y = finite(parent.y + local.y * worldScale, 'display y');
    const visibility =
      !solution || item.visibility === 'collapsed'
        ? 'collapsed'
        : parent.visibility === 'hidden'
          ? 'hidden'
          : (item.visibility ?? 'visible');
    const child = node.children.get(item.id);
    if (child) {
      const variant = selectRapidLayout(child.group.layouts, local.width);
      const result = place(variant ? prepare(resolveRapidLayout(child.group, variant.name)) : child, local, {
        x,
        y,
        scale: worldScale,
        path,
        visibility,
        inherit: !item.independentScale,
      }, variant?.name);
      children[item.id] = result;
      leaves.push(...result.leaves);
    } else {
      const box = {
        x,
        y,
        width: finite(local.width * worldScale, 'display width'),
        height: finite(local.height * worldScale, 'display height'),
      };
      leaves.push({ path, box, scale: worldScale, visibility });
    }
  }
  return { ...node.requirements, ...sizing, worldScale, resolved, solution, children, leaves,
    effective: node.group, ...(layoutName && { layoutName }) };
}

function placeRoot(node: Prepared, allocation: Size, layoutName?: string): GroupResult {
  return place(node, allocation, {
    x: 0,
    y: 0,
    scale: 1,
    path: [],
    visibility: 'visible',
    inherit: false,
  }, layoutName);
}

/** Reuse intrinsic measurements across allocations of an immutable group definition. */
export function prepareGroup(group: Group): (allocation?: Size) => GroupResult {
  const prepared = prepare(group);
  if (!group.layouts?.length) return (allocation = group) => placeRoot(prepared, allocation);
  const variants = new Map<string, Prepared>();
  return (allocation = group) => {
    const layout = selectRapidLayout(group.layouts, allocation.width);
    if (!layout) return placeRoot(prepared, allocation);
    let node = variants.get(layout.name);
    if (!node) {
      node = prepare(resolveRapidLayout(group, layout.name));
      variants.set(layout.name, node);
    }
    return placeRoot(node, allocation, layout.name);
  };
}

/** Omit the allocation to reset to the saved design size. */
export function layoutGroup(group: Group, allocation: Size = group): GroupResult {
  const variant = selectRapidLayout(group.layouts, allocation.width);
  return placeRoot(prepare(variant ? resolveRapidLayout(group, variant.name) : group), allocation, variant?.name);
}
