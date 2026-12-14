import { asLink, axes, type Item, type Link, type Side, type Slot } from './model.ts';

export function across(slot: Side) {
  return slot === 'left' || slot === 'right' ? axes[1] : axes[0];
}

export function clampLink(item: Item, main: Side, to: string, edge: Side): Link {
  const spring = asLink(item[across(main).size] ?? 0).spring ? undefined : 1;
  return spring ? { to, edge, spring } : { to, edge };
}

export function clampOwner(item: Item, slot: Slot): Side | undefined {
  const direction = slot === 'left' || slot === 'right' ? axes[1] :
    slot === 'top' || slot === 'bottom' ? axes[0] : undefined;
  return direction && ([direction.first, direction.last] as const).find(side => {
    const link = item[side];
    return typeof link === 'object' && link.clamp && link.to;
  });
}

export function separateClamp<T extends Item>(item: T, slot: Side): T {
  const main = item[slot];
  if (typeof main !== 'object' || !main.clamp || !main.to) return item;
  const { clamp, ...link } = main;
  const { first, last } = across(slot);
  return { ...item, [slot]: link,
    [first]: clampLink(item, slot, main.to, first), [last]: clampLink(item, slot, main.to, last) };
}

/** Absorb ordinary positioning links when the author explicitly applies a clamp. */
export function makeRoomForClamp<T extends Item>(item: T, main: Side, target: string, resolved: Item = item): T {
  const { first, last } = across(main);
  const occupied = [first, last].filter(side => {
    const raw = item[side];
    if (raw === undefined) return false;
    const link = asLink(raw);
    const actual = asLink(resolved[side] ?? raw);
    return link.locked || link.tie || link.clamp ||
      actual.to !== undefined && (actual.to !== target || actual.edge !== side);
  });
  if (occupied.length) throw Error('Clamp cannot replace ' + occupied.map(side => item.id + '.' + side).join(', ') + '.');
  if (item[first] === undefined && item[last] === undefined) return item;
  const next = { ...item };
  delete next[first];
  delete next[last];
  return next;
}
