import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { MemoryKV } from '../../src/core/memory.ts';
import { HostChat } from '../../scripts/host/chat.mjs';
import { blank, Kind, makeLayer, parseProject } from '../../src/workshop/model.mjs';
import { rapidAppearances } from '../../src/workshop/rapid-appearance.mjs';
import { applyPictureEdits, describePicture, runPictureTool } from '../../src/workshop/prompt-tools.mjs';
import {
  openRapid,
  toggleRapid,
  insertRapidText,
  changeRapidText,
  exportRapidText,
  writeRapid,
  changeRapidTitle,
} from '../../src/workshop/rapid.mjs';

const card = `group Badge
size 400 x 120
ellipse avatar 80 x 80 #336677
text name "Alex" 230 x 48 #142E32 28
avatar.left = 20
avatar.top = 20
name.left -> avatar.right + 16 draglock
name.top -> avatar.top + 12`;
const plain = () =>
  parseProject({
    ...blank(600, 400),
    Layers: [0, 1, 2].map((i) =>
      makeLayer(Kind.Rectangle, {
        Name: 'Box ' + i,
        X: 20 + i * 100,
        Y: 20,
        Width: 50,
        Height: 50,
        Group: i < 2 ? 'g' : null,
      }),
    ),
  });
const ids = [0, 1];
test('responsive titles and connections survive Workshop resize, edit, export and reload', () => {
  const full = card + `
layout Wide
layout Compact extends Wide
    when width < 360
    name.text = "A."
    name.width = 140
    name.left -> avatar.right + 8`;
  const wide = insertRapidText(blank(), full, 'layer-1');
  const name = project => rapidAppearances(project.Layers)(project.Layers[1]).Caption;
  const resize = (project, width) => writeRapid(openRapid(project, ids), { width });
  assert.equal(name(wide), 'Alex');
  const compact = parseProject(JSON.parse(JSON.stringify(resize(wide, 320))));
  assert.equal(compact.Layers[1].Caption, 'Alex');
  assert.equal(name(compact), 'A.');
  assert.ok(compact.Layers[1].Width < wide.Layers[1].Width);
  const renamed = changeRapidTitle(compact, ids, ['name'], 'Morgan');
  assert.equal(name(renamed), 'A.');
  assert.equal(name(resize(renamed, 400)), 'Morgan');
  const cleared = changeRapidTitle(renamed, ids, ['name'], undefined, 'Compact');
  assert.equal(name(cleared), 'Morgan');
  assert.equal(cleared.Layers[1].Width, compact.Layers[1].Width);
  const copy = insertRapidText(blank(), exportRapidText(renamed, ids), 'layer-1');
  assert.equal(name(copy), 'Morgan');
  assert.equal(name(resize(copy, 320)), 'A.');
  const patched = changeRapidText(compact, ids, 'update Badge\nname.text = "Avery"\nlayout Compact\n    reset name.text');
  assert.equal(name(patched), 'Avery');
  assert.equal(patched.Layers[1].Width, compact.Layers[1].Width);
});
test('CW-091 · copy a flat group into a fresh drawing and keep its responsive connections', () => {
  const source = card + '\nname.width = spring\nname.right = 18';
  const p = insertRapidText(blank(), source, 'layer-1', 53, 17);
  const text = exportRapidText(parseProject(p), ids);
  assert.match(text, /group Badge\nsize 400 x 120/);
  const copy = insertRapidText(blank(), text, 'layer-1');
  assert.notEqual(p.Layers[0].Group, copy.Layers[0].Group);
  assert.equal(copy.Layers[1].X, p.Layers[1].X - 53);
  assert.equal(copy.Layers[1].Width, 266);
  assert.equal(copy.Layers[1].Caption, 'Alex');
  assert.equal(copy.Layers[1].Color, '#142E32');
  const moved = changeRapidText(copy, ids, 'update Badge\navatar.left = 30');
  assert.equal(moved.Layers[1].X, 126);
  assert.equal(moved.Layers[1].Width, 256);
  p.Layers[1].Typography.Italic = true;
  assert.throws(() => exportRapidText(p, ids), /canvaswork/);
});
test('the group margin unit survives Rapid Text export, import and update', () => {
  const active = toggleRapid(plain(), ids, true);
  const text = exportRapidText(active, ids);
  assert.match(text, /margin-unit 3/);
  assert.match(text, /"Box 1"\.right = preferred$/m);
  const copy = insertRapidText(blank(), text, 'layer-1');
  const original = openRapid(active, ids).editor.group.items;
  const imported = openRapid(copy, ids).editor.group.items;
  assert.deepEqual(imported.map(({ left, right, top, bottom }) => ({ left, right, top, bottom })),
    original.map(({ left, right, top, bottom }) => ({ left, right, top, bottom })));
  const updated = openRapid(changeRapidText(active, ids, 'update Group\nmargin-unit 7'), ids);
  assert.equal(updated.editor.group.marginUnit, 7);
  const maybeLegacy = insertRapidText(blank(), text.replace('margin-unit 3\n', '').replace('right = preferred', 'right = preferred,preferredLength=6'), 'layer-1');
  assert.match(exportRapidText(maybeLegacy, ids), /preferredLength=6/);
});
test('copying fractional artwork rounds the Rapid Text and retains full precision in the drawing', () => {
  const p = insertRapidText(blank(), card.replace('400 x 120', '400.1234 x 120').replace('+ 16 draglock', '+ 16.378 draglock'), 'layer-1');
  const text = exportRapidText(p, ids);
  assert.match(text, /size 400\.12 x 120/);
  assert.match(text, /avatar\.right 16\.38,draglock=true/);
  assert.equal(openRapid(p, ids).editor.group.items[1].left.basis, 16.378);
});
test('a saved Workshop clamp tie reopens with compact Rapid Text and both constraints', () => {
  const source = card.replace('name.left -> avatar.right + 16 draglock\nname.top -> avatar.top + 12',
    'name.left -> avatar.right 16,clamp,tie');
  const legacy = insertRapidText(blank(), source, 'layer-1');
  const original = openRapid(legacy, ids);
  const before = original.editor.result.solution.boxes;
  const saved = JSON.parse(JSON.stringify(writeRapid(original)));
  const loaded = parseProject(saved);
  const after = openRapid(loaded, ids).editor;
  assert.deepEqual(after.result.solution.boxes, before);
  const text = exportRapidText(loaded, ids);
  assert.match(text, /^name\.left -> avatar\.right 16,clamp,tie$/m);
  assert.doesNotMatch(text, /^name\.(?:top|bottom) -> /m);
});
test('turning Rapid off preserves group identity, links, geometry and reversible movement after reload', () => {
  const p = plain();
  const active = toggleRapid(p, ids, true, { horizontal: false });
  assert.equal(active.Layers[0].Group, 'g');
  const linked = changeRapidText(active, ids, 'update Group\n"Box 1".left -> "Box 0".right + 18 draglock');
  const paused = toggleRapid(linked, ids, false);
  assert.equal(paused.Layers[1].X, 88);
  assert.equal(paused.Layers[1].Group, 'g');
  assert.equal(paused.Layers[0].Rapid, undefined);
  assert.equal(paused.Layers[2], p.Layers[2]);
  const next = parseProject(JSON.parse(JSON.stringify(paused)));
  for (const i of ids) next.Layers[i].X += 30;
  const restored = toggleRapid(next, ids, true);
  assert.equal(restored.Layers[1].X, 118);
  assert.equal(openRapid(restored, ids).editor.group.items[1].left.locked, true);
  next.Layers[1].X++;
  assert.throws(() => toggleRapid(next, ids, true), /Geometry changed/);
  assert.throws(() => toggleRapid(restored, [0], false), /complete/);
  assert.throws(
    () =>
      toggleRapid({ ...restored, NamedLayers: [{ ...restored.NamedLayers[0], Locked: true }] }, ids, false),
    /locked/,
  );
});
test('chat creates a fully editable group, reports the actual links and rejects stale edits', () => {
  let p;
  runPictureTool(
    'create_picture',
    { title: 'Card', width: 500, height: 300, background: '#ffffff', rapidText: card },
    {
      create: (next) => {
        p = next;
      },
    },
  );
  assert.equal(p.Layers[1].X, 116);
  assert.equal(p.Layers[1].Caption, 'Alex');
  assert.equal(p.Layers[1].Kind, Kind.Text);
  const picture = describePicture(parseProject(p), 'r1', []);
  assert.deepEqual(picture.rapidGroups[0].indices, ids);
  assert.match(picture.rapidGroups[0].text, /update Badge/);
  const args = {
    revision: 'r1',
    operations: [
      { op: 'rapid_text', index: 1, text: 'update Badge\nname.left -> avatar.right + 22 draglock' },
    ],
  };
  let next;
  const edit = (operations) => {
    next = applyPictureEdits(p, operations, 'layer-1');
  };
  runPictureTool('edit_picture', args, { picture, edit });
  assert.equal(next.Layers[1].X, 122);
  assert.equal(next.Layers[1].Caption, 'Alex');
  assert.equal(p.Layers[1].X, 116);
  assert.throws(
    () => runPictureTool('edit_picture', { ...args, revision: 'r0' }, { picture, edit }),
    /changed/,
  );
  assert.throws(
    () =>
      applyPictureEdits(p, [{ op: 'update', index: 0, changes: { X: 120 } }, ...args.operations], 'layer-1'),
    /Rapid/,
  );
  assert.throws(
    () =>
      applyPictureEdits(
        p,
        [
          { op: 'background', color: '#222222' },
          { op: 'rapid_text', index: 1, text: 'update Badge\nname.left = 1\nname.top -> bad.bottom + 2' },
        ],
        'layer-1',
      ),
    /line 3.*bad/,
  );
  assert.equal(p.Background, '#ffffff');
});
test('append to existing drawings, convert plain groups and preserve layer permissions', () => {
  const p = plain();
  const next = applyPictureEdits(
    p,
    [
      { op: 'rapid_mode', indices: ids, enabled: true },
      { op: 'rapid_text', index: 0, text: 'update Group\n"Box 0".width = 50\n"Box 1".left -> "Box 0".right + 5' },
      { op: 'rapid_text', text: card, x: 100, y: 50 },
    ],
    'layer-1',
  );
  assert.equal(next.Layers[1].X, 75);
  assert.equal(next.Layers[4].X, 216);
  assert.equal(next.Layers[4].Y, 82);
  assert.deepEqual(p, plain());
  const blocked = { ...p, NamedLayers: [{ ...p.NamedLayers[0], Locked: true }] };
  assert.throws(() => insertRapidText(blocked, card, 'layer-1'), /locked/);
});
test('skill examples run through the same Workshop tools as chat', async () => {
  const read = async (name) =>
    await fs.readFile('plugins/canvas-workshop/skills/' + name + '/SKILL.md', 'utf8');
  const [create, edit] = await Promise.all(['rapid-create', 'rapid-edit'].map(read));
  const example = (doc) => JSON.parse(doc.match(/\x60\x60\x60json\s*([\s\S]*?)\x60\x60\x60/)[1]);
  let project;
  runPictureTool('create_picture', example(create), {
    create: (p) => {
      project = p;
    },
  });
  assert.equal(openRapid(project, ids).editor.group.items.find(item => item.id === 'name').left.locked, undefined);
  const picture = describePicture(project, 'current', []);
  const args = { ...example(edit), revision: picture.revision };
  let next;
  runPictureTool('edit_picture', args, {
    picture,
    edit: (ops) => {
      next = applyPictureEdits(project, ops, project.NamedLayers[0].Id);
    },
  });
  assert.equal(openRapid(next, ids).editor.group.items.find(item => item.id === 'name').left.locked, undefined);
  assert.notEqual(next.Layers[1].X, project.Layers[1].X);
  assert.equal(next.Layers[1].Caption, project.Layers[1].Caption);
});

test('@canvas-workshop supplies both skills and the Rapid tool schemas to a model', async () => {
  const id = 'canvas-workshop';
  const skills = await Promise.all(
    ['rapid-create', 'rapid-edit'].map(async (name) => ({
      name,
      description: name,
      content: await fs.readFile('plugins/' + id + '/skills/' + name + '/SKILL.md', 'utf8'),
    })),
  );
  const plugins = {
    list: () => [{ id, name: 'Canvas Workshop', enabled: true }],
    plugins: new Map([[id, { skills }]]),
    tools: async () => ({ tools: [], mapping: {} }),
  };
  let project;
  const requests = [];
  const chat = new HostChat({
    store: new MemoryKV(),
    plugins,
    profiles: async () => ({
      endpoint: 'https://example.invalid/responses',
      credential: 'test',
      model: 'test',
    }),
    fetcher: async (_, init) => {
      const { input, tools } = JSON.parse(init.body);
      requests.push({ input, tools });
      const last = input.at(-1);
      if (last.type === 'function_call_output') {
        return Response.json({ status: 'completed', output_text: 'Badge created.' });
      }
      return Response.json({
        status: 'completed',
        output: [
          {
            type: 'function_call',
            call_id: 'badge',
            name: 'canvas_workshop__create_picture',
            arguments: JSON.stringify({
              title: 'Badge',
              width: 400,
              height: 120,
              background: '#FFFFFF',
              rapidText: card,
            }),
          },
        ],
      });
    },
  });
  await chat.send({
    message: '@canvas-workshop Create a Rapid badge.',
    pluginIds: [],
    mode: 'live',
    callApp: async (plugin, name, args) => {
      assert.equal(plugin, id);
      const text = runPictureTool(name, args, {
        create: (p) => {
          project = p;
        },
      });
      return { content: [{ type: 'text', text }] };
    },
  });
  const { input, tools } = requests[0];
  for (const skill of skills) assert.ok(input[0].content.includes(skill.content), skill.name);
  const params = (name) => tools.find((t) => t.name === 'canvas_workshop__' + name).parameters;
  assert.ok(params('create_picture').properties.rapidText);
  assert.ok(!params('create_picture').required.includes('layers'));
  assert.match(JSON.stringify(params('edit_picture')), /rapid_mode/);
  assert.match(requests[1].input.at(-1).output, /2 editable objects/);
  assert.equal(describePicture(project, 'done', []).rapidGroups[0].name, 'Badge');
});
