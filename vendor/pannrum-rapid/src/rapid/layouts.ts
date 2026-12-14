import type { Basis, Link, Slot } from '../helix/index.ts';
import type { Group, GroupItem } from './groups.ts';

export const layoutSlots = ['left', 'right', 'top', 'bottom', 'width', 'height'] as const;
export interface LayoutAppearance {
  text?: string;
  color?: string;
  fontSize?: number;
}
export type LayoutOverride = { id: string } & LayoutAppearance & Partial<Record<Slot, Basis | Link | null>>;
export interface RapidLayoutVariant {
  name: string;
  extends?: string;
  minWidth?: number;
  maxWidth?: number;
  marginUnit?: number;
  items: readonly LayoutOverride[];
}

export const defaultRapidLayouts: readonly RapidLayoutVariant[] = [
  { name: 'Wide', items: [] },
  { name: 'Medium', extends: 'Wide', minWidth: 360, maxWidth: 520, items: [] },
  { name: 'Compact', extends: 'Wide', maxWidth: 360, items: [] },
];

export function layoutLineage(layouts: readonly RapidLayoutVariant[], name: string): RapidLayoutVariant[] {
  const chain: RapidLayoutVariant[] = [];
  const seen = new Set<string>();
  let next: string | undefined = name;
  while (next !== undefined) {
    if (seen.has(next)) throw Error('Layout inheritance cycle at ' + next);
    const layout: RapidLayoutVariant | undefined = layouts.find(layout => layout.name === next);
    if (!layout) throw Error('Unknown layout ' + next);
    seen.add(next);
    chain.unshift(layout);
    next = layout.extends;
  }
  return chain;
}

export function selectRapidLayout(layouts: readonly RapidLayoutVariant[] | undefined, width: number) {
  return layouts?.find(({ minWidth, maxWidth }) => (minWidth !== undefined || maxWidth !== undefined) &&
    (minWidth === undefined || width >= minWidth) && (maxWidth === undefined || width < maxWidth))
    ?? layouts?.find(layout => layout.minWidth === undefined && layout.maxWidth === undefined);
}

export function resolveRapidLayout(group: Group, name: string): Group {
  const { layouts, ...base } = group;
  if (!layouts) throw Error('Unknown layout ' + name);
  const items = new Map(base.items.map(item => [item.id, item]));
  for (const variant of layoutLineage(layouts, name)) {
    if (variant.marginUnit !== undefined) base.marginUnit = variant.marginUnit;
    for (const { id, ...override } of variant.items) {
      const original = items.get(id);
      if (!original) throw Error('Unknown layout member ' + id);
      const { text, color, fontSize } = override;
      const item: GroupItem = { ...original, ...(text !== undefined && { text }),
        ...(color !== undefined && { color }), ...(fontSize !== undefined && { fontSize }) };
      for (const slot of layoutSlots) {
        const value = override[slot];
        if (value === null) delete item[slot];
        else if (value !== undefined) item[slot] = value;
      }
      items.set(id, item);
    }
  }
  return { ...base, items: [...items.values()] };
}

export function patchRapidLayout(group: Group, name: string, change: (variant: RapidLayoutVariant) => RapidLayoutVariant) {
  const layouts = group.layouts ?? defaultRapidLayouts;
  if (!layouts.some(layout => layout.name === name)) throw Error('Unknown layout ' + name);
  return { ...group, layouts: layouts.map(layout => layout.name === name ? change(layout) : layout) };
}

export function setLayoutText(group: Group, layout: string, id: string, text: string | undefined) {
  if (!group.items.some(item => item.id === id)) throw Error('Unknown layout member ' + id);
  if (text !== undefined && text.length > 4000) throw Error('Text is longer than 4000 characters');
  return patchRapidLayout(group, layout, variant => {
    const item = { ...variant.items.find(item => item.id === id), id, text };
    if (text === undefined) delete item.text;
    return { ...variant, items: [...variant.items.filter(item => item.id !== id),
      ...(Object.keys(item).length > 1 ? [item] : [])] };
  });
}
