import { solve, solveAxisTracks } from './layout.ts';
import { axes, type Layout, type Size, type Direction, type Track } from './model.ts';

export interface Requirements {
  minimum: Size;
  preferred: Size;
}

// A loose follower starts at a solved edge, so its own track minimum
// is only part of the required space. Probe actual endpoints, including
// moving guides. The other axis is independent during a Helix pass.
function measureAxis(
  layout: Layout,
  dir: Direction,
  kind: keyof Requirements,
  start: number,
  initial: Track[],
) {
  const { size } = dir;
  let limiting: string[] = [];
  function deficit(tracks: Track[]) {
    let missing = 0;
    for (const track of tracks) {
      // Helix reports a shortage for crossed endpoints even when the
      // authored gaps sum to a negative value. Subtraction of fractional
      // endpoints can lose a few bits in an otherwise exact fit.
      const d = Math.max(0, track[kind]) - (track.end - track.start);
      const tolerance =
        2 * Number.EPSILON * Math.max(Math.abs(track.start), Math.abs(track.end), Math.abs(track[kind]));
      if (d > tolerance && d > missing) {
        missing = d;
        limiting = track.ids;
      }
    }
    return missing;
  }
  const probe = (length: number) => solveAxisTracks({ ...layout, [size]: length }, dir);
  let lower = start;
  let required = deficit(initial);
  if (required <= 0) return { length: start, solution: initial };
  // A boundary-bound row normally settles after the first exact step.
  // A weighted guide can move by only part of the extra space. Bracket
  // the first fitting size, then refine to floating-point precision.
  let step = required;
  for (let i = 0; i < 48; i++) {
    let upper = lower + step;
    if (!Number.isFinite(upper)) break;
    let solution = probe(upper);
    const next = deficit(solution);
    if (next <= 0) {
      if (step > required) {
        lower += required;
        for (let j = 0; j < 56; j++) {
          const middle = lower + (upper - lower) / 2;
          if (middle === upper || middle === lower) break;
          const trial = probe(middle);
          if (deficit(trial) > 0) lower = middle;
          else {
            upper = middle;
            solution = trial;
          }
        }
      }
      return { length: upper, solution };
    }
    lower = upper;
    required = next;
    step = i === 0 ? required : Math.max(required, step * 2);
  }
  // A natural size inside two fixed anchors can be unattainable even
  // though its minimum fits. A preference must not reject valid content.
  if (kind === 'preferred') return { length: start, solution: initial };
  throw new RangeError('No fitting ' + size + ' for ' + limiting.join(', '));
}

/** Measure with fixed host metrics. Each axis must have a monotone fit
 * threshold. Padding is the lower bound even for an empty layout. */
export function measureLayout(layout: Layout): Requirements {
  const result: Requirements = { minimum: { width: 0, height: 0 }, preferred: { width: 0, height: 0 } };
  for (const { size, first, last } of axes)
    result.minimum[size] =
      typeof layout.padding === 'number'
        ? 2 * layout.padding
        : (layout.padding?.[first] ?? 0) + (layout.padding?.[last] ?? 0);
  const initial = solve({ ...layout, ...result.minimum }).tracks;
  for (const dir of axes) {
    const min = measureAxis(layout, dir, 'minimum', result.minimum[dir.size], initial.filter((track) => track.axis === dir.axis));
    result.minimum[dir.size] = min.length;
    result.preferred[dir.size] = measureAxis(layout, dir, 'preferred', min.length, min.solution).length;
  }
  return result;
}
