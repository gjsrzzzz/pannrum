import { axes, type Item, type Layout } from '../helix/model.ts';

export interface OrderedItem extends Item {
  row?: string;
  column?: string;
}
export interface OrderedLayout extends Layout {
  items: readonly OrderedItem[];
}

/** Use author order within a group, independently of the host's paint order.
 * Resolve anew for each set of participation states. Only named slots are
 * passed to Helix, leaving the authored relative references unchanged. */
export function resolveNeighbours(layout: OrderedLayout): Layout {
  const items = layout.items.map((item) => ({ ...item }));
  for (const dir of axes) {
    const scope = dir.axis === 'x' ? 'row' : 'column';
    for (const token of ['#previous', '#next']) {
      const visible = new Map<string | undefined, string>();
      const ordered = token === '#previous' ? items : items.toReversed();
      for (const item of ordered) {
        const key = item[scope];
        for (const slot of [dir.first, dir.last]) {
          const link = item[slot];
          if (typeof link !== 'object' || link.to !== token) continue;
          const to = visible.get(key);
          if (to === undefined)
            throw new Error(item.id + '.' + slot + ' has no visible ' + token + ' in scope');
          item[slot] = { ...link, to };
        }
        if (!item.visibility || item.visibility === 'visible') {
          visible.set(key, item.id);
          visible.set(undefined, item.id);
        }
      }
    }
  }
  return { ...layout, items };
}
