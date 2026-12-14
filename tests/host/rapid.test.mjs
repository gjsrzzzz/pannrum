import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, makeLayer, Kind, parseProject } from '../../src/workshop/model.mjs';
import {
  createRapid,
  insertRapidShape,
  openRapid,
  writeRapid,
  rapidFrame,
  detachRapid,
  checkRapidEdit,
} from '../../src/workshop/rapid.mjs';
import { projectBlob } from '../../src/workshop/files.mjs';

const drawing = () =>
  parseProject({
    ...blank(600, 400),
    Layers: [
      makeLayer(Kind.Rectangle, { Name: 'Photo', X: 50, Y: 40, Width: 80, Height: 90 }),
      makeLayer(Kind.Text, {
        Name: 'Name',
        X: 146,
        Y: 48,
        Width: 110,
        Height: 50,
        FontSize: 20,
        Caption: 'Pat',
      }),
      makeLayer(Kind.Ellipse, { Name: 'Photo', X: 330, Y: 40, Width: 80, Height: 60 }),
    ],
  });
const ids = [0, 1];
const manual = { horizontal: false, vertical: false, marginUnit: 0 };
const make = () => createRapid(drawing(), ids, manual);
const visible = (p) =>
  p.Layers.map(({ X, Y, Width, Height, Angle, FontSize }) => [X, Y, Width, Height, Angle, FontSize]);
function link(project) {
  const ctx = openRapid(project, ids);
  ctx.editor.select(['Name']);
  ctx.editor.apply({ kind: 'connect', slot: 'left', value: { to: 'Photo', basis: 16, locked: true } });
  return writeRapid(ctx);
}
test('native Workshop conversion preserves artwork, links survive .canvaswork and reordered members', async () => {
  const original = drawing(),
    created = createRapid(original, ids, manual);
  assert.deepEqual(visible(created), visible(original));
  assert.deepEqual(original, drawing());
  const saved = link(created);
  const loaded = parseProject(JSON.parse(await projectBlob(saved).text()));
  loaded.Layers.reverse();
  const ctx = openRapid(loaded, [1, 2]);
  ctx.editor.select(['Photo']);
  ctx.editor.apply({ kind: 'move', rect: { x: -10 } });
  const result = writeRapid(ctx);
  assert.equal(result.Layers[1].X, 136);
  assert.equal(result.Layers[2].X, 40);
  assert.deepEqual(result.Layers[0], original.Layers[2]);
  assert.deepEqual(visible(detachRapid(saved, ids)), visible(original));
  assert.deepEqual(detachRapid(saved, ids), original);
});
test('translate, resize, rotate and re-enter without applying scale twice', () => {
  const g = link(make());
  const ctx = openRapid(g, ids);
  const small = writeRapid(ctx, { width: 103, height: 45, angle: 90, x: 40, y: 20 });
  const frame = rapidFrame(small.Layers, ids);
  assert.deepEqual([frame.X, frame.Y, frame.Width, frame.Height, frame.Angle], [40, 20, 103, 45, 90]);
  assert.equal(small.Layers[1].FontSize, 10);
  const moved = { ...small, Layers: small.Layers.map((l, i) => (i < 2 ? { ...l, X: l.X + 24 } : l)) };
  const again = openRapid(parseProject(moved), ids);
  assert.deepEqual(visible(writeRapid(again)), visible(moved));
  const reset = writeRapid(again, { width: 206, height: 90, angle: 0 });
  assert.equal(reset.Layers[0].X, 64);
  assert.equal(reset.Layers[1].FontSize, 20);
  assert.equal(reset.Layers[1].X, 160);
});
test('a horizontal chain stretches unequal members proportionally and leaves their vertical sizes attached', () => {
  const source = drawing();
  source.Layers[1] = makeLayer(Kind.Arrow, { Name: 'Arrow', X: 146, Y: 48, Width: 110, Height: 50 });
  const group = createRapid(source, ids);
  const ctx = openRapid(group, ids);
  assert.deepEqual(visible(group), visible(source));
  const [box, arrow] = ctx.editor.group.items;
  assert.equal(ctx.editor.group.marginUnit, 3);
  assert.equal(box.left, 'preferred');
  assert.equal(arrow.right, 'preferred');
  assert.deepEqual(arrow.left, { to: 'Photo', edge: 'right', basis: 16, tie: true });
  assert.deepEqual(arrow.width, { basis: 110, spring: 110 });
  assert.deepEqual(arrow.top, { spring: 14 });
  assert.deepEqual(arrow.bottom, { spring: 38 });
  assert.equal(arrow.height, 50);
  assert.deepEqual(visible(writeRapid(ctx)), visible(source));
  const wide = writeRapid(ctx, { width: ctx.width + 190 });
  const [photo, out] = wide.Layers;
  assert.equal(photo.X, source.Layers[0].X);
  assert.equal(photo.Width, 160);
  assert.equal(out.Width, 220);
  assert.equal(out.Height, 50);
  assert.equal(out.X - photo.X - photo.Width, 16);
  assert.equal(out.X + out.Width, ctx.x + ctx.width + 190 - 6);
  assert.equal(openRapid(wide, ids).editor.result.worldScale, 1);
  ctx.editor.select(['Arrow']);
  ctx.editor.apply({ kind: 'connect', slot: 'left', value: { ...arrow.left, tie: false } });
  assert.deepEqual(visible(writeRapid(ctx)), visible(source));
  ctx.editor.apply({ kind: 'connect', slot: 'left', value: arrow.left });
  assert.equal(ctx.editor.group.items[0].right, undefined);
  assert.deepEqual(visible(writeRapid(ctx)), visible(source));
  ctx.editor.setMarginUnit(4);
  const { solution, logical } = ctx.editor.result;
  assert.equal(solution.boxes.Photo.x, 8);
  assert.ok(Math.abs(logical.width - solution.boxes.Arrow.x - solution.boxes.Arrow.width - 8) < 1e-9);
  ctx.editor.undo();
  assert.deepEqual(visible(writeRapid(ctx)), visible(source));
});
test('independent rows and columns use separate chains and the creation settings apply per axis', () => {
  const entries = [[10, 15], [85, 15], [10, 75], [85, 75], [170, 150]];
  const source = { ...blank(400, 300), Layers: entries.map(([X, Y], i) =>
    makeLayer(Kind.Rectangle, { Name: 'Box ' + i, X, Y, Width: 40, Height: 25 })) };
  const selection = [0, 1, 2, 3, 4];
  const context = (options) => openRapid(createRapid(source, selection, options), selection);
  const result = context();
  assert.deepEqual(visible(writeRapid(result)), visible(source));
  const [a, b, c, d, single] = result.editor.group.items;
  assert.equal(b.left.to, a.id);
  assert.equal(c.top.to, a.id);
  assert.equal(d.left.to, c.id);
  assert.equal(d.top.to, b.id);
  assert.deepEqual(d.right, { spring: 91 });
  assert.equal(single.right, 'preferred');
  assert.equal(single.width, 40);
  assert.equal(single.height, 25);
  const configured = context({ boundary: 'fixed', horizontal: false, stretch: false });
  const [first, second, third] = configured.editor.group.items;
  assert.deepEqual(first.left, { basis: 0 });
  assert.deepEqual(second.left, { spring: 75 });
  assert.equal(third.top.to, first.id);
  assert.equal(third.height, 25);
  assert.deepEqual(visible(writeRapid(configured)), visible(source));
});
test('nested creation and ungroup keep the child definition and duplicate display names independent', () => {
  const child = link(make());
  const outer = createRapid(child, [0, 1, 2]);
  const ctx = openRapid(outer, [0, 1, 2]);
  assert.deepEqual(visible(writeRapid(ctx)), visible(child));
  const [first, second] = ctx.editor.group.items;
  assert.ok(first.group);
  assert.notEqual(first.id, second.id);
  ctx.editor.select([first.id, 'Name'], 'deep');
  assert.equal(ctx.editor.inspect('left').to, 'Photo');
  const ungroup = detachRapid(outer, [0, 1, 2]);
  assert.equal(ungroup.Layers[2].Group, null);
  assert.equal(openRapid(ungroup, ids).editor.group.items[1].left.locked, true);
});
test('reject partial groups, locked or hidden members, malformed bindings and unsafe edits', () => {
  const p = make();
  assert.throws(() => openRapid(p, [0]), /whole|complete/i);
  assert.throws(() => createRapid(p, [1, 2]), /whole|complete/i);
  const broken = structuredClone(p);
  broken.Layers[1].Rapid.path = broken.Layers[0].Rapid.path;
  assert.throws(() => openRapid(broken, ids), /member|duplicate/i);
  const changed = structuredClone(p);
  changed.Layers[0].X++;
  assert.throws(() => checkRapidEdit(p, changed), /Rapid/);
  for (const mutation of [(d) => (d.NamedLayers[0].Locked = true), (d) => (d.Layers[0].Visible = false)]) {
    const doc = drawing();
    mutation(doc);
    assert.throws(() => createRapid(doc, ids), /locked|hidden/i);
    const group = make();
    mutation(group);
    assert.throws(() => openRapid(group, ids), /locked|hidden/i);
  }
});
test('ordinary flat groups stay ordinary until explicitly converted', () => {
  const doc = drawing();
  doc.Layers[0].Group = doc.Layers[1].Group = 'classic';
  assert.equal(rapidFrame(doc.Layers, ids), null);
  const r = createRapid(doc, ids);
  assert.ok(openRapid(r, ids).editor);
  assert.equal(doc.Layers[0].Group, 'classic');
  assert.throws(() => createRapid(doc, [0, 2]), /whole|complete/i);
});
test('a group shrunk below its design minimum can be nested without a jump', () => {
  const small = writeRapid(openRapid(link(make()), ids), { width: 103, height: 45 });
  const outer = createRapid(small, [0, 1, 2]);
  const result = writeRapid(openRapid(outer, [0, 1, 2]));
  assert.deepEqual(visible(result), visible(small));
});
test('inserting into a rotated nested group retains its members and adds a new bound shape', () => {
  const outer = createRapid(make(), [0, 1, 2]);
  const rotated = writeRapid(openRapid(outer, [0, 1, 2]), { angle: 90 });
  const ctx = openRapid(rotated, [0, 1, 2]);
  const child = ctx.editor.group.items[0].id;
  ctx.editor.select([child]);
  ctx.editor.enter();
  const { x, y } = ctx.editor.local;
  const shape = makeLayer(Kind.Star, { Name: 'Star', Angle: 90 });
  const next = insertRapidShape(ctx, shape, { X: x + 12, Y: y + 10, Width: 25, Height: 30 });
  assert.deepEqual(next.path, [child, 'Star']);
  assert.deepEqual(visible(next.project).slice(0, 3), visible(rotated));
  const saved = parseProject(JSON.parse(JSON.stringify(next.project)));
  assert.equal(saved.Layers[3].Angle, 90);
  assert.deepEqual(openRapid(saved, next.indices).editor.result.leaves.find(leaf => leaf.path[1] === 'Star').box,
    { x: x + 12, y: y + 10, width: 25, height: 30 });
});
test('a complete copied group remains independent and a partial copy fails closed', () => {
  const g = link(make());
  const paste = g.Layers.slice(0, 2).map((item) => ({
    ...item,
    Group: 'new',
    X: item.X + 18,
    Y: item.Y + 18,
  }));
  const next = { ...g, Layers: [...g.Layers, ...paste] };
  assert.doesNotThrow(() => checkRapidEdit(g, next));
  assert.throws(() => checkRapidEdit(g, { ...next, Layers: next.Layers.slice(0, -1) }), /Rapid/);
  const copy = openRapid(next, [3, 4]);
  copy.editor.select(['Name']);
  copy.editor.apply({ kind: 'connect', slot: 'left', value: { to: 'Photo', basis: 8 } });
  const result = writeRapid(copy);
  assert.deepEqual(result.Layers.slice(0, 3), g.Layers);
  assert.equal(result.Layers[4].X, 156);
});
