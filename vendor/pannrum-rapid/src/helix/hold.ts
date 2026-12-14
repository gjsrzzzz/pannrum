import { finite, nonNegative } from './chain.ts';
import { clampOwner } from './clamp.ts';
import { solve } from './layout.ts';
import {
  axes,
  asLink,
  type Axis,
  type Direction,
  type Item,
  type Layout,
  type Rect,
  type Source,
  type Solution,
  type Track,
} from './model.ts';

// A spring can attenuate the movement of a changed gap. Solve more
// precisely than display coordinates so repeated edits don't drift.
const epsilon = 1e-10;
type State = { layout: Layout; solution: Solution };
interface Editable extends Source {
  value: number;
  field: 'basis' | 'preferredLength';
}

function editable(items: Map<string, Item>, source?: Source, sharedGap?: number): Editable | undefined {
  if (!source) return;
  const raw = items.get(source.id)![source.slot];
  if (raw === undefined) return;
  const spec = asLink(raw);
  if (spec.locked || spec.spring) return;
  if (typeof spec.basis === 'number') return { ...source, value: spec.basis, field: 'basis' };
  if (spec.basis === 'preferred' && sharedGap !== undefined)
    return { ...source, value: sharedGap, field: 'basis' };
  if (spec.basis === 'preferred' && spec.to === undefined && spec.preferredLength !== undefined)
    return { ...source, value: spec.preferredLength, field: 'preferredLength' };
}

function findGap(items: Map<string, Item>, track: Track, index: number, step: number, shared: boolean) {
  for (let i = index; i >= 0 && i < track.parts.length; i += step) {
    const part = track.parts[i]!;
    const found = editable(items, part.source, shared ? part.length : undefined);
    if (found) return found;
  }
}

function change(layout: Layout, source: Editable, value: number): Layout {
  const items = layout.items.map((item) => {
    if (item.id !== source.id) return item;
    const raw = item[source.slot];
    if (typeof raw !== 'object') return { ...item, [source.slot]: value };
    const link = { ...asLink(raw), [source.field]: value };
    if (source.field === 'basis') delete link.preferredLength;
    return { ...item, [source.slot]: link };
  });
  return { ...layout, items };
}

function tryAxis(state: State, id: string, request: Partial<Rect>, dir: Direction): State | undefined {
  const { axis, size } = dir;
  const box = state.solution.boxes[id]!;
  const target = finite(request[axis] ?? box[axis], axis);
  const length = nonNegative(request[size] ?? box[size], size);
  const delta = target - box[axis];
  const growth = length - box[size];
  if (Math.abs(delta) < epsilon && Math.abs(growth) < epsilon) return state;
  const items = new Map(state.layout.items.map((item) => [item.id, item]));
  let source = items.get(id)!;
  if (source.visibility === 'collapsed') return;
  if (!growth) {
    // Generated clamp links hold their offsets. Move their reference instead,
    // while measuring each trial at the member the user is dragging.
    let clamp = clampOwner(source, dir.first);
    while (clamp) {
      source = items.get(asLink(source[clamp]!).to!)!;
      if (source.visibility === 'collapsed') return;
      clamp = clampOwner(source, dir.first);
    }
  }
  const ownTrack = (s: Solution) => s.tracks.find((t) => t.axis === axis && t.ids.includes(source.id))!;
  const track = ownTrack(state.solution);
  const middle = 2 * track.ids.indexOf(source.id) + 1;
  const leading = findGap(items, track, middle - 1, -2, state.layout.marginUnit !== undefined);
  const trailing = findGap(items, track, middle + 1, 2, state.layout.marginUnit !== undefined);
  let base = state.layout;
  if (growth) {
    const dimension = editable(items, track.parts[middle]!.source);
    if (!dimension) return;
    base = change(base, dimension, length);
  }
  function trial(layout: Layout) {
    const solution = solve(layout);
    const t = ownTrack(solution);
    const result = solution.boxes[id]!;
    const error = result[axis] - target;
    const ok =
      Math.abs(error) < epsilon &&
      (!growth || Math.abs(result[size] - length) < epsilon) &&
      t.shortage <= track.shortage + epsilon &&
      t.unused <= track.unused + epsilon;
    return { layout, solution, ok, error };
  }

  // A two-sided edit preserves the total span, even when the size changes.
  let candidate = base;
  if (leading && delta) candidate = change(candidate, leading, leading.value + delta);
  if (trailing && delta + growth) candidate = change(candidate, trailing, trailing.value - delta - growth);
  const direct = trial(candidate);
  if (direct.ok) return direct;
  if (leading && trailing) return;
  const gap = leading ?? trailing;
  if (!gap) return;

  // With springs either side of the held item, a unit of offset may produce
  // only a fraction of a unit of movement. Bracket, then bisect on position.
  const direction = leading ? 1 : -1;
  let radius = Math.max(1, Math.abs(delta), Math.abs(growth), state.layout[size]);
  const probe = (d: number) => trial(change(base, gap, gap.value + direction * d));
  // A spring shares a gap change linearly until a segment hits its floor.
  // Estimate the slope from the attempted edit and verify the result with
  // the full solver. At a floor transition, fall back to the bracket search.
  const attempted = leading ? delta : delta + growth;
  const startError = growth ? trial(base).error : -delta;
  const estimate = (-startError * attempted) / (direct.error - startError);
  if (Math.abs(estimate) <= radius && estimate !== attempted && estimate !== 0) {
    const projected = probe(estimate);
    if (projected.ok) return projected;
  }
  for (let expansion = 0; expansion < 12; expansion++, radius *= 2) {
    let lo = -radius,
      hi = radius;
    const left = probe(lo),
      right = probe(hi);
    if (left.ok) return left;
    if (right.ok) return right;
    if (left.error > 0 || right.error < 0) continue;
    for (let i = 0; i < 64; i++) {
      const mid = (lo + hi) / 2;
      if (mid === lo || mid === hi) break;
      const next = probe(mid);
      if (next.ok) return next;
      if (next.error < 0) lo = mid;
      else hi = mid;
    }
    break;
  }
}

/** Preview from a gesture's original definition. A failed axis never commits a trial. */
export function hold(layout: Layout, id: string, request: Partial<Rect>) {
  let state: State = { layout, solution: solve(layout) };
  if (!Object.hasOwn(state.solution.boxes, id)) throw new Error('Missing item ' + id);
  const blocked: Axis[] = [];
  for (const dir of axes) {
    const next = tryAxis(state, id, request, dir);
    if (next) state = next;
    else blocked.push(dir.axis);
  }
  return { layout: state.layout, solution: state.solution, blocked };
}
