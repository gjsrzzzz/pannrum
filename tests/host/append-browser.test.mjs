import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { setTimeout as wait } from 'node:timers/promises';
import { preparePictureAppend, applyPictureAppend } from '../../src/workshop/prompt-tools.mjs';
import { blank, Kind, makeLayer } from '../../src/workshop/model.mjs';
const deliveryModule = new URL('../../../pannrum-cloudflare/src/canvas-delivery.mjs', import.meta.url);

const tree = { ...blank(720, 440), Layers: [
  makeLayer(Kind.Triangle, { Name: 'Christmas tree', X: 40, Y: 40, Width: 240, Height: 290 })
] };
const contact = {
  title: 'Contact card',
  rapidText: [
    'group Contact',
    'size 304 x 108',
    'ellipse avatar 64 x 64 #246758',
    'text name "Alex Morgan" 200 x 42 #172D29 22',
    'avatar.left = 16',
    'avatar.top = 16',
    'name.left -> avatar.right + 14 draglock',
    'name.top -> avatar.top + 8'
  ].join('\n'),
  layers: [{ kind: 'Star', Name: 'Decoration', X: 270, Y: 30, Width: 20, Height: 20, Color: '#C88132' }]
};

test('append retains the tree, adds both kinds of artwork and honours destination limits', () => {
  const { packet } = preparePictureAppend(contact);
  const result = applyPictureAppend(tree, 'layer-1', packet);
  const [preserved, star, avatar, name] = result.project.Layers;
  assert.equal(preserved, tree.Layers[0]);
  assert.equal(star.Name, 'Decoration');
  assert.equal(star.Group, null);
  assert.equal(name.Group, avatar.Group);
  assert.equal(name.X - avatar.X - avatar.Width, 14);
  assert.ok(avatar.X > 280);
  assert.throws(() => applyPictureAppend({
    ...tree, NamedLayers: [{ ...tree.NamedLayers[0], Locked: true }]
  }, 'layer-1', packet), /unlocked/);
  const plain = preparePictureAppend({ title: 'Star', layers: contact.layers, position: { x: 10, y: 20 } }).packet;
  assert.equal(applyPictureAppend(tree, 'layer-1', plain).project.Layers[1].X, 280);
});

test('chat adds to the original picture with no second card, and leaves one Undo step', {
  timeout: 30000, skip: !existsSync(deliveryModule) && 'Requires the sibling Cloudflare checkout'
}, async t => {
  const { CanvasDelivery, deliverCanvasAddition, receiveCanvasPost } = await import(deliveryModule.href);
  const browser = await chromium.launch({
    executablePath: process.env.PANNRUM_TEST_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const inboxes = new Map();
  let delivered = () => {};
  const binding = { getByName: address => {
    if (!inboxes.has(address)) inboxes.set(address, new CanvasDelivery());
    return { fetch: (url, init) => inboxes.get(address).fetch(new Request(url, init)) };
  } };
  t.after(() => {
    for (const inbox of inboxes.values()) inbox.listener?.finish(null);
  });
  await page.route('https://pannrum.jalindi.com/canvas-inbox', async route => {
    const browserRequest = route.request();
    const response = await receiveCanvasPost(new Request(browserRequest.url(), {
      method: browserRequest.method(),
      body: browserRequest.postData() ?? undefined
    }), binding);
    const body = await response.text();
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body }).catch(() => {});
    if (browserRequest.method() === 'POST' && response.ok) {
      const delivery = JSON.parse(body);
      if (delivery?.packet) delivered(delivery.packet.id);
    }
  });
  const [html, bridgeBundle] = await Promise.all([
    fs.readFile('dist/card.html', 'utf8'),
    build({
      stdin: {
        contents: "export { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';",
        resolveDir: process.cwd()
      },
      bundle: true, write: false, format: 'esm', platform: 'browser'
    })
  ]);
  await page.route('http://localhost/**', route => {
    const path = new URL(route.request().url()).pathname;
    const body = path === '/bridge.js' ? bridgeBundle.outputFiles[0].text : path === '/card' ? html
      : '<iframe id="original" style="width:1050px;height:650px"></iframe>';
    return route.fulfill({ body, contentType: path === '/bridge.js' ? 'text/javascript' : 'text/html' });
  });
  await page.goto('http://localhost/');
  await page.evaluate(async () => {
    const { AppBridge, PostMessageTransport } = await import('/bridge.js');
    window.bridges = {};
    window.destinations = {};
    for (const id of ['original']) {
      const frame = document.getElementById(id);
      const bridge = new AppBridge(null, { name: 'Test public host', version: '1.0.0' }, {
        updateModelContext: {}, experimental: { 'openai/modelContext': {} }
      }, { hostContext: { displayMode: 'fullscreen' } });
      bridge.onupdatemodelcontext = async ({ content }) => {
        window.destinations[id] = JSON.parse(content[0].text).destination;
        return {};
      };
      window.bridges[id] = bridge;
      await bridge.connect(new PostMessageTransport(frame.contentWindow, frame.contentWindow));
      frame.src = '/card';
    }
  });
  const original = page.frameLocator('#original');
  const button = (frame, name) => frame.getByRole('button', { name, exact: true });
  const inspect = async () => JSON.parse(await page.evaluate(async () => (
    await window.bridges.original.callTool({ name: 'inspect_picture', arguments: {} })
  ).content[0].text));
  await original.getByLabel('Open artwork', { exact: true }).setInputFiles({
    name: 'christmas-tree.canvaswork', buffer: Buffer.from(JSON.stringify(tree)), mimeType: 'application/json'
  });
  await original.locator('.document-name').filter({ hasText: 'christmas-tree' }).waitFor();
  const initial = await inspect();
  assert.equal(initial.layers[0].Name, 'Christmas tree');
  const destination = async revision => {
    await page.waitForFunction(value => window.destinations.original?.endsWith('.' + value), revision);
    return page.evaluate(() => window.destinations.original);
  };
  const address = await destination(initial.revision);
  const { packet } = preparePictureAppend(contact);
  assert.deepEqual(await deliverCanvasAddition(binding, address, packet), {
    state: 'applied', message: 'Added Contact card to christmas-tree.'
  });
  assert.equal(await page.locator('iframe').count(), 1);
  await original.getByText('Added Contact card to christmas-tree.', { exact: true }).waitFor();
  const joined = await inspect();
  assert.deepEqual(joined.layers[0], initial.layers[0]);
  assert.deepEqual(joined.rapidGroups[0].indices, [2, 3]);
  await button(original, 'Undo').click();
  assert.deepEqual((await inspect()).layers, initial.layers);

  const star = preparePictureAppend({ title: 'Star', layers: contact.layers }).packet;
  assert.equal((await deliverCanvasAddition(binding, address, star)).cause, 'picture_changed');
  assert.deepEqual((await inspect()).layers, initial.layers);
  const rejection = original.getByRole('dialog', { name: 'Canvas Workshop request details' });
  await rejection.getByText('The destination picture changed. Ask again with that picture open.', { exact: true }).waitFor();
  assert.equal(JSON.parse(await rejection.getByLabel('Diagnostic report').inputValue()).reference, star.id);
  await rejection.getByRole('button', { name: 'Close', exact: true }).click();

  const current = await inspect();
  assert.equal((await deliverCanvasAddition(binding, await destination(current.revision), star)).state, 'applied');
  await original.getByText('Added Star to christmas-tree.', { exact: true }).waitFor();
  assert.equal((await inspect()).layers.length, 2);
  assert.ok(await original.getByLabel('Artwork canvas').isVisible());
  await button(original, 'Undo').click();
  assert.deepEqual((await inspect()).layers, initial.layers);

  const bush = { title: 'Snowy bush', rapidText: [
    'group WinterBush', 'size 144 x 88', 'ellipse foliage 130 x 61 #246758', 'ellipse snow 85 x 35 #DFEDF5',
    'foliage.left = 7', 'foliage.top = 22', 'snow.left -> foliage.left + 24', 'snow.top -> foliage.top - 14',
  ].join('\n') };
  const sendBush = async packet => deliverCanvasAddition(binding, await destination((await inspect()).revision), packet);

  await original.getByRole('tab', { name: 'Help', exact: true }).click();
  await button(original, 'About Canvas Workshop').click();
  const about = original.getByRole('dialog', { name: 'About Canvas Workshop', exact: true });
  await about.waitFor();
  assert.equal((await sendBush(preparePictureAppend(bush).packet)).state, 'applied');
  assert.equal(await about.isVisible(), true);
  assert.equal((await inspect()).rapidGroups[0].name, 'WinterBush');
  await about.getByRole('button', { name: 'Close', exact: true }).click();
  await button(original, 'Undo').click();

  await button(original, 'Canvas size and crop').click();
  const sizeDialog = original.getByRole('dialog', { name: 'Canvas size and crop', exact: true });
  const nextBush = preparePictureAppend(bush).packet;
  const receipt = Promise.withResolvers();
  delivered = id => { if (id === nextBush.id) receipt.resolve(); };
  const queued = sendBush(nextBush);
  await receipt.promise;
  assert.equal(await Promise.race([queued.then(() => 'settled'), wait(160, 'pending')]), 'pending');
  await sizeDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal((await queued).state, 'applied');
  assert.deepEqual((await inspect()).rapidGroups[0].indices, [1, 2]);
  await button(original, 'Undo').click();

  await button(original, 'Canvas size and crop').click();
  const blocked = preparePictureAppend(bush).packet;
  assert.equal((await sendBush(blocked)).cause, 'dialog_open');
  await sizeDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await rejection.getByText('Finish or close the open editor dialog before adding artwork.', { exact: true }).waitFor();
  assert.equal(JSON.parse(await rejection.getByLabel('Diagnostic report').inputValue()).code, 'dialog_open');
  await rejection.getByRole('button', { name: 'Close', exact: true }).click();
  assert.deepEqual((await inspect()).layers, initial.layers);

  const fallback = preparePictureAppend(contact).packet;
  await original.getByRole('tab', { name: 'Home', exact: true }).click();
  await button(original, 'Paste artwork').click();
  await original.getByRole('textbox', { name: 'Artwork data' }).fill(JSON.stringify(fallback));
  await button(original, 'Add artwork').click();
  const pasted = await inspect();
  assert.deepEqual(pasted.layers[0], initial.layers[0]);
  assert.equal(pasted.layers.length, 4);
  assert.equal(pasted.rapidGroups[0].name, 'Contact');
  assert.deepEqual(errors, []);
});
