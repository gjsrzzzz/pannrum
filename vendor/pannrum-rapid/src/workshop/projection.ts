import { solve, type Layout, type Rect, type Size } from '../helix/index.ts';
import type { GroupResult, Leaf } from '../rapid/groups.ts';
import { finite } from '../helix/chain.ts';

// Structural subset of a parsed Workshop v2 snapshot. All remaining fields
// (brushes, masks, images, typography, etc.) stay with their native owner.
interface Artwork {
  Kind: number;
  FontSize: number;
  BrushWidth: number;
  Appearance: { OutlineWidth: number };
  X: number;
  Y: number;
  Width: number;
  Height: number;
  Angle: number;
  Transform: { Shear: number };
  LayerId: string | null;
  Visible: boolean;
}
interface Snapshot {
  Layers: readonly Artwork[];
  NamedLayers: readonly { Id: string; Visible: boolean; Locked: boolean }[];
}
interface Member {
  id: string;
  index: number;
  path?: readonly string[];
  bounds?: 'geometry' | 'stroke';
}
export interface Capture<P extends Snapshot> {
  readonly project: P;
  readonly members: readonly Member[];
  origin: { x: number; y: number };
  layout: Layout;
}

const textKind = 2,
  strokeKind = 7; // Workshop v2 Kind values
function outset(layer: Artwork, member: Member) {
  if (member.bounds !== 'stroke') return 0;
  return layer.Kind === strokeKind
    ? layer.BrushWidth / 2 + layer.Appearance.OutlineWidth
    : layer.Appearance.OutlineWidth / 2;
}

function bounds(layer: Artwork, member: Member): Rect {
  // Transform about the local centre. Keep sub-pixel precision for layout
  // even though Workshop's selection rectangle rounds outwards.
  const angle = (layer.Angle * Math.PI) / 180;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const shear = Math.tan((layer.Transform.Shear * Math.PI) / 180);
  const extra = 2 * outset(layer, member);
  const width = Math.abs(c) * (layer.Width + extra) + Math.abs(c * shear - s) * (layer.Height + extra);
  const height = Math.abs(s) * (layer.Width + extra) + Math.abs(s * shear + c) * (layer.Height + extra);
  return { x: layer.X + (layer.Width - width) / 2, y: layer.Y + (layer.Height - height) / 2, width, height };
}

function validate<P extends Snapshot>(project: P, members: readonly Member[]) {
  if (!members.length) throw new Error('Empty selection');
  const ids = new Set<string>(),
    indices = new Set<number>();
  return members.map((member) => {
    const { id, index } = member;
    const item = project.Layers[index];
    if (!item || !id || !Number.isInteger(index)) throw new Error('Invalid selection member ' + id);
    if (ids.has(id) || indices.has(index)) throw new Error('Duplicate selection member ' + id);
    ids.add(id);
    indices.add(index);
    const layer =
      item.LayerId === null ? project.NamedLayers[0] : project.NamedLayers.find((l) => l.Id === item.LayerId);
    if (!item.Visible || !layer?.Visible || layer.Locked) throw new Error(id + ' is locked or hidden');
    return bounds(item, member);
  });
}

/** Capture from one immutable project revision. The caller supplies stable
 * IDs since Workshop v2 stores display names and array indices only. */
export function capture<P extends Snapshot>(project: P, members: readonly Member[]): Capture<P> {
  const boxes = validate(project, members);
  const x = Math.min(...boxes.map((b) => b.x)),
    y = Math.min(...boxes.map((b) => b.y));
  return {
    project,
    members: members.map((m) => ({ ...m, path: m.path?.slice() })),
    origin: { x, y },
    layout: {
      width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
      height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
      items: boxes.map((b, i) => ({
        id: members[i]!.id,
        left: b.x - x,
        top: b.y - y,
        width: b.width,
        height: b.height,
      })),
    },
  };
}

/** Project a preview onto the original snapshot. The template and links stay
 * outside the v2 schema. Discarding this return value cancels the preview. */
export function projectLayout<P extends Snapshot>(snapshot: Capture<P>): P {
  const { members, layout } = snapshot;
  const items = new Map(layout.items.map((item) => [item.id, item]));
  if (layout.items.length !== members.length || members.some((m) => !items.has(m.id)))
    throw new Error('Unexpected layout membership');
  const { boxes } = solve(layout);
  return project(
    snapshot,
    layout,
    members.map(({ id }) => ({
      box: boxes[id]!,
      scale: 1,
      visibility: items.get(id)!.visibility ?? 'visible',
    })),
    0,
  );
}

/** Match paths bijectively before changing any layer. Rotate the solved
 * scene about the allocated centre, leaving Helix in local coordinates. */
export function projectGroup<P extends Snapshot>(snapshot: Capture<P>, result: GroupResult, angle = 0): P {
  const byPath = new Map(result.leaves.map((leaf) => [JSON.stringify(leaf.path), leaf]));
  if (result.leaves.length !== snapshot.members.length) throw new Error('Unexpected group membership');
  const ordered = snapshot.members.map(({ id, path }) => {
    const key = JSON.stringify(path ?? [id]);
    const leaf = byPath.get(key);
    if (!leaf) throw new Error('Unexpected group membership: ' + id);
    byPath.delete(key);
    return leaf;
  });
  return project(snapshot, result.allocated, ordered, finite(angle, 'angle') % 360);
}

function appearance(layer: Artwork, scale: number) {
  if (scale === 1) return {};
  function metric(value: number, min: number, max: number, label: string) {
    const scaled = finite(value * scale, label);
    if (scaled < min || scaled > max) throw new RangeError('Outside Workshop limits: ' + label);
    return scaled;
  }
  return {
    ...(layer.Kind === textKind ? { FontSize: metric(layer.FontSize, 1, 600, 'FontSize') } : {}),
    ...(layer.Kind === strokeKind ? { BrushWidth: metric(layer.BrushWidth, 1, 200, 'BrushWidth') } : {}),
    Appearance: {
      ...layer.Appearance,
      OutlineWidth: metric(layer.Appearance.OutlineWidth, 0, 200, 'OutlineWidth'),
    },
  };
}

function project<P extends Snapshot>(
  { project, members, origin }: Capture<P>,
  size: Size,
  ordered: Omit<Leaf, 'path'>[],
  angle: number,
): P {
  const initial = validate(project, members);
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians),
    sin = Math.sin(radians);
  const Layers = [...project.Layers];
  members.forEach((member, i) => {
    const { id, index } = member;
    const native = Layers[index]!,
      frame = initial[i]!;
    const { box, scale, visibility } = ordered[i]!;
    const transformed = native.Angle !== 0 || native.Transform.Shear !== 0;
    if (visibility === 'collapsed') {
      Layers[index] = { ...native, Visible: false };
      return;
    }
    if (
      transformed &&
      (Math.abs(frame.width * scale - box.width) > 1e-8 || Math.abs(frame.height * scale - box.height) > 1e-8)
    )
      throw new Error('Cannot resize transformed artwork from an axis-aligned box: ' + id);
    const extra = 2 * outset(native, member) * scale;
    const Width = transformed ? native.Width * scale : box.width - extra,
      Height = transformed ? native.Height * scale : box.height - extra;
    const dx = box.x + (box.width - size.width) / 2,
      dy = box.y + (box.height - size.height) / 2;
    const X = finite(
      origin.x + (angle ? (size.width - Width) / 2 + dx * cos - dy * sin : box.x + (box.width - Width) / 2),
      'Workshop X',
    );
    const Y = finite(
      origin.y +
        (angle ? (size.height - Height) / 2 + dx * sin + dy * cos : box.y + (box.height - Height) / 2),
      'Workshop Y',
    );
    if (
      Width < 1 ||
      Height < 1 ||
      Width > 8192 ||
      Height > 8192 ||
      Math.abs(X) > 32768 ||
      Math.abs(Y) > 32768
    )
      throw new Error('Outside Workshop geometry limits: ' + id);
    const Angle = angle ? (native.Angle + angle) % 360 : native.Angle;
    Layers[index] = {
      ...native,
      ...appearance(native, scale),
      X,
      Y,
      Width,
      Height,
      Angle,
      Visible: visibility === 'visible',
    };
  });
  return { ...project, Layers };
}
