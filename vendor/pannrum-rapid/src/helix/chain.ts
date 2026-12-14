/** A rigid length, or a weighted spring with a lower bound. */
export interface Segment {
  floor: number;
  weight?: number;
}

export function finite(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new RangeError(label + ' must be finite');
  return value;
}

export function nonNegative(value: number, label: string): number {
  if (finite(value, label) < 0) throw new RangeError(label + ' must be nonnegative');
  return value;
}

export function allocate(available: number, parts: readonly Segment[]) {
  nonNegative(available, 'available');
  const lengths = parts.map(({ floor }) => finite(floor, 'floor'));
  const minimum = finite(
    lengths.reduce((sum, n) => sum + n, 0),
    'chain minimum',
  );
  let pool = available;
  let total = 0;
  const springs: number[] = [];
  parts.forEach(({ floor, weight }, i) => {
    if (weight === undefined) {
      pool -= floor;
    } else {
      if (finite(weight, 'weight') <= 0) throw new RangeError('weight must be positive');
      nonNegative(floor, 'spring floor');
      total = finite(total + weight, 'combined weight');
      springs.push(i);
    }
  });
  const shortage = Math.max(0, minimum - available);
  const unused = total ? 0 : Math.max(0, available - minimum);
  if (minimum < available && springs.length) {
    // Dart Accumulator.tryExcessSpace freezes springs below their floor.
    // Visit the most restrictive floor per unit weight first. Once it
    // fits, every remaining spring can share the same unit length.
    const threshold = (i: number) => parts[i]!.floor / parts[i]!.weight!;
    springs.sort((a, b) => threshold(b) - threshold(a));
    const remaining = new Array<number>(springs.length);
    for (let j = springs.length - 1; j >= 0; --j) {
      remaining[j] = (remaining[j + 1] ?? 0) + parts[springs[j]!]!.weight!;
    }
    for (const [j, i] of springs.entries()) {
      const share = finite(pool, 'spring pool') / remaining[j]!;
      if (share < threshold(i)) {
        pool -= parts[i]!.floor;
        continue;
      }
      for (const k of springs.slice(j)) {
        lengths[k] = finite(share * parts[k]!.weight!, 'spring length');
      }
      break;
    }
  }
  return { lengths, minimum, shortage, unused };
}
