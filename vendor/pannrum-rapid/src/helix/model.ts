export type Axis = 'x' | 'y';
export type Dimension = 'width' | 'height';
export type Side = 'left' | 'right' | 'top' | 'bottom';
export type Slot = Side | Dimension;
export type Basis = number | 'minimum' | 'preferred';
export type Insets = number | Partial<Record<Side, number>>;

export interface Size {
  width: number;
  height: number;
}
export interface Rect extends Size {
  x: number;
  y: number;
}
export interface Measure {
  basis?: Basis;
  spring?: number;
  locked?: boolean;
}
export interface Link extends Measure {
  preferredLength?: number;
  to?: string;
  edge?: Side;
  tie?: boolean;
  clamp?: boolean;
}
export interface Alignment {
  group: string;
  align?: 'start' | 'center' | 'end' | 'stretch';
}
export interface Item {
  id: string;
  width?: Basis | Measure;
  height?: Basis | Measure;
  left?: Basis | Link;
  right?: Basis | Link;
  top?: Basis | Link;
  bottom?: Basis | Link;
  preferred?: Partial<Size>;
  minimum?: Partial<Size>;
  margin?: Insets;
  visibility?: 'visible' | 'hidden' | 'collapsed';
  equalWidth?: Alignment;
  equalHeight?: Alignment;
}

/** A guide is fixed in group coordinates or solved as a zero-thickness track member. */
export interface FixedGuide {
  id: string;
  axis: Axis;
  at: number;
}
export interface ConnectedGuide {
  id: string;
  axis: Axis;
  before?: Basis | Link;
  after?: Basis | Link;
}
export type Guide = FixedGuide | ConnectedGuide;
export interface Layout extends Size {
  items: readonly Item[];
  guides?: readonly Guide[];
  padding?: Insets;
  /** Preferred external spacing uses one unit per side, counting the group boundary as a side. */
  marginUnit?: number;
}
export interface Source {
  id: string;
  slot: Slot;
}
export interface Track {
  axis: Axis;
  ids: string[];
  start: number;
  end: number;
  minimum: number;
  preferred: number;
  shortage: number;
  unused: number;
  /** Alternating gaps and extents. One authored source for a shared gap. */
  parts: { length: number; source: Source | undefined }[];
}
export interface Solution {
  boxes: Record<string, Rect>;
  tracks: Track[];
  guidePositions: Record<string, number>;
}

export const axes = [
  { axis: 'x', size: 'width', first: 'left', last: 'right', alignment: 'equalWidth' },
  { axis: 'y', size: 'height', first: 'top', last: 'bottom', alignment: 'equalHeight' },
] as const;
export type Direction = (typeof axes)[number];

export function asLink(value: Basis | Link): Link {
  return typeof value === 'object' ? value : { basis: value };
}
