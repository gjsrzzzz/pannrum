import { layoutGroup, prepareGroup, type Group, type GroupResult } from '../rapid/index.ts';
import type { Size, Slot } from '../helix/index.ts';
import { editLocal, inspect, slots, springEdit, visible, type Edit, type Local } from './commands.ts';
import { layoutSlots, patchRapidLayout, type LayoutOverride } from '../rapid/layouts.ts';
export type { Edit, Local };
interface Frame {
  group: Group;
  result: GroupResult;
  scope: readonly string[];
  selected?: string;
  sizes: boolean;
  editing: boolean;
}
type Change = { before: Frame; after: Frame };

function locate({ result, scope }: Frame): Local {
  let x = 0,
    y = 0;
  for (const id of scope) {
    const item = result.effective.items.find((i) => i.id === id);
    if (!item?.group || !visible(item) || !result.solution) throw new Error('No visible group ' + id);
    const box = result.solution.boxes[id]!;
    x += box.x * result.worldScale;
    y += box.y * result.worldScale;
    result = result.children[id]!;
  }
  if (!result.solution) throw new Error('No drawable area in this scope');
  return { group: result.effective, result, x, y };
}

function replace(root: Group, scope: readonly string[], group: Group): Group {
  if (!scope.length) return group;
  const [id, ...tail] = scope;
  return {
    ...root,
    items: root.items.map((i) => (i.id === id ? { ...i, group: replace(i.group!, tail, group) } : i)),
  };
}

function saveLocal(frame: Frame, local: Local, next: Group): Group {
  const name = local.result.layoutName;
  if (!name) return replace(frame.group, frame.scope, next);
  const authored = frame.scope.reduce((node, id) => node.items.find(item => item.id === id)!.group!, frame.group);
  const base = { ...authored, guides: next.guides, items: authored.items.map((item, index) => {
    const edited = next.items[index]!;
    return edited.equalWidth === item.equalWidth && edited.equalHeight === item.equalHeight ? item
      : { ...item, equalWidth: edited.equalWidth, equalHeight: edited.equalHeight };
  }) };
  const updated = patchRapidLayout(base, name, variant => {
    const items = new Map(variant.items.map(item => [item.id, item]));
    next.items.forEach((item, index) => {
      const before = local.group.items[index]!;
      if (item === before) return;
      const override: LayoutOverride = { ...items.get(item.id), id: item.id };
      for (const slot of layoutSlots) if (item[slot] !== before[slot]) override[slot] = item[slot] ?? null;
      if (Object.keys(override).length > 1) items.set(item.id, override);
    });
    return { ...variant, items: [...items.values()],
      ...(next.marginUnit !== local.group.marginUnit && { marginUnit: next.marginUnit }) };
  });
  return replace(frame.group, frame.scope, updated);
}

/** One in-place editor per root. Treat definitions and returned snapshots
 * as immutable. The host owns pointer capture, layer permissions and paint. */
export class FelixEditor {
  private state: Frame;
  private origin?: Frame;
  private past: Change[] = [];
  private future: Change[] = [];
  private allocation: Size;
  private resizePlan: { group: Group; layout: ReturnType<typeof prepareGroup> };

  constructor(group: Group, allocation: Size = group) {
    this.allocation = { width: allocation.width, height: allocation.height };
    this.resizePlan = { group, layout: prepareGroup(group) };
    const result = this.resizePlan.layout(this.allocation);
    this.state = { group, result, scope: [], sizes: false, editing: !!result.solution };
  }
  /** Project another size without changing the editor selection or history. */
  layoutAt(allocation: Size) {
    const group = this.group;
    if (this.resizePlan.group !== group) this.resizePlan = { group, layout: prepareGroup(group) };
    return this.resizePlan.layout(allocation);
  }
  get group() {
    return this.state.group;
  }
  get result() {
    return this.state.result;
  }
  get scope() {
    return this.state.scope;
  }
  get editing() {
    return this.state.editing;
  }
  get dragging() {
    return !!this.origin;
  }
  get canUndo() {
    return !!this.past.length && !this.dragging;
  }
  get canRedo() {
    return !!this.future.length && !this.dragging;
  }
  get local() {
    return locate(this.state);
  }
  get overlay() {
    const { selected: id, sizes, editing } = this.state;
    if (!editing || !id) return;
    const { group } = this.local;
    const item = group.items.find((i) => i.id === id);
    const guide = group.guides?.find((g) => g.id === id);
    const aligned = group.items
      .filter(
        (i) =>
          visible(i) &&
          ((item?.equalWidth && item.equalWidth.group === i.equalWidth?.group) ||
            (item?.equalHeight && item.equalHeight.group === i.equalHeight?.group)),
      )
      .map((i) => i.id);
    return { id, target: !!item, slots: slots(guide, sizes), aligned };
  }
  private idle() {
    if (this.dragging) throw new Error('Finish the gesture first');
  }
  private selected() {
    if (!this.state.editing || !this.state.selected) throw new Error('Select an element or guide first');
    return this.state.selected;
  }
  inspect(slot: Slot) {
    return inspect(this.local, this.selected(), slot);
  }
  toggleSpring(slot: Slot) {
    return this.apply(springEdit(this.local, this.selected(), slot));
  }
  toggleSizes() {
    this.idle();
    if (!this.overlay?.target) throw new Error('Select an element first');
    this.state = { ...this.state, sizes: !this.state.sizes };
  }
  /** Paths are absolute, even when the user is already inside a group. */
  select(path: readonly string[], mode: 'local' | 'one' | 'deep' = 'local') {
    this.idle();
    if (!this.editing) throw new Error('Enter the root group first');
    const { scope } = this.state;
    if (scope.some((id, i) => id !== path[i])) throw new Error('Outside current scope');
    if (scope.length === path.length) {
      this.state = { ...this.state, selected: undefined, sizes: false };
      return;
    }
    const deepest = path.slice(0, -1);
    const { group } = locate({ ...this.state, scope: deepest });
    const leaf = path.at(-1)!;
    if (!group.items.some((i) => i.id === leaf && visible(i)) && !group.guides?.some((g) => g.id === leaf))
      throw new Error('No visible target ' + leaf);
    const depth =
      mode === 'deep' ? deepest.length : Math.min(scope.length + Number(mode === 'one'), deepest.length);
    this.state = { ...this.state, scope: path.slice(0, depth), selected: path[depth], sizes: false };
  }
  enter() {
    this.idle();
    const scope = this.editing ? [...this.scope, this.selected()] : [];
    const next = { ...this.state, scope, editing: true, selected: undefined, sizes: false };
    locate(next);
    this.state = next;
  }
  breadcrumb(depth: number) {
    this.idle();
    if (!Number.isInteger(depth) || depth < 0 || depth > this.scope.length)
      throw new Error('Invalid breadcrumb');
    if (depth === this.scope.length) return;
    this.state = {
      ...this.state,
      scope: this.scope.slice(0, depth),
      selected: this.scope[depth],
      sizes: false,
    };
  }
  escape() {
    if (this.dragging) this.cancel();
    else if (this.scope.length) this.breadcrumb(this.scope.length - 1);
    else this.state = { ...this.state, editing: false, selected: undefined, sizes: false };
  }
  begin() {
    this.idle();
    this.selected();
    this.origin = this.state;
  }
  preview(edit: Edit) {
    if (!this.origin) throw new Error('Begin a gesture first');
    // An invalid last drop cannot accidentally commit a previous preview.
    this.state = this.origin;
    const local = this.local;
    const { group, blocked } = editLocal(local, this.selected(), edit);
    if (group !== local.group) {
      const root = saveLocal(this.state, local, group);
      const result = layoutGroup(root, this.allocation);
      const candidate = { ...this.origin, group: root, result };
      locate(candidate);
      this.state = candidate;
    }
    return blocked;
  }
  commit() {
    if (!this.origin) throw new Error('Begin a gesture first');
    if (this.origin !== this.state) {
      this.past.push({ before: this.origin, after: this.state });
      this.future = [];
    }
    this.origin = undefined;
  }
  cancel() {
    if (this.origin) this.state = this.origin;
    this.origin = undefined;
  }
  apply(edit: Edit) {
    this.begin();
    try {
      const blocked = this.preview(edit);
      this.commit();
      return blocked;
    } catch (error) {
      this.cancel();
      throw error;
    }
  }
  setMarginUnit(marginUnit: number) {
    this.idle();
    const local = this.local;
    if (local.group.marginUnit === marginUnit) return;
    const group = saveLocal(this.state, local, { ...local.group, marginUnit });
    const after = { ...this.state, group, result: layoutGroup(group, this.allocation) };
    locate(after);
    this.past.push({ before: this.state, after });
    this.future = [];
    this.state = after;
  }
  undo() {
    this.idle();
    const change = this.past.pop();
    if (change) {
      this.future.push(change);
      this.state = change.before;
    }
  }
  redo() {
    this.idle();
    const change = this.future.pop();
    if (change) {
      this.past.push(change);
      this.state = change.after;
    }
  }
}
