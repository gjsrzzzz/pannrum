import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { harness } from './harness.mjs';
import { blank, Kind, makeLayer, parseProject } from '../../src/workshop/model.mjs';
import { createRapid, insertRapidText } from '../../src/workshop/rapid.mjs';

test(
  'Canvas Workshop · create, connect, drag, cancel, undo, save and reopen a Rapid Group',
  { timeout: 60000 },
  async (t) => {
    const host = await harness(t);
    const browser = await chromium.launch({
      executablePath:
        process.env.PANNRUM_TEST_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      headless: true,
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.setDefaultTimeout(5000);
    await page.goto(host.launch.url);
    await page.getByRole('button', { name: 'Canvas Workshop' }).click();
    const c = page.frameLocator('#app-container iframe');
    const button = (name) => c.getByRole('button', { name, exact: true });
    const tab = (name) => c.getByRole('tab', { name, exact: true });
    await button('Full screen').click();
    await page.getByRole('button', { name: 'Full view', exact: true }).click();
    await page.getByRole('button', { name: 'Minimize composer', exact: true }).click();
    const open = async (name, data) => {
      await c.getByLabel('Open artwork', { exact: true }).setInputFiles({
        name: name + '.canvaswork',
        mimeType: 'application/json',
        buffer: Buffer.from(data),
      });
      await c.locator('.document-name').filter({ hasText: name }).waitFor();
    };
    const doc = {
      ...blank(640, 420),
      Layers: [
        makeLayer(Kind.Rectangle, { Name: 'Photo', X: 100, Y: 110, Width: 130, Height: 130 }),
        makeLayer(Kind.Text, {
          Name: 'Name',
          X: 250,
          Y: 140,
          Width: 220,
          Height: 60,
          Caption: 'Glenmore',
          FontSize: 32,
          Color: '#134033',
        }),
      ],
    };
    await open('two-objects', JSON.stringify(doc));
    const canvas = c.locator('canvas[aria-label="Artwork canvas"]');
    await canvas.focus();
    await page.keyboard.press('Control+a');
    await tab('Arrange').click();
    await button('Group selection').click();
    const mode = c.getByRole('checkbox', { name: 'Rapid Group', exact: true });
    assert.equal(await mode.isChecked(), false);
    await mode.click();
    const setup = c.getByRole('dialog', { name: 'Create Rapid Group' });
    const nearest = setup.getByLabel('Nearest boundary connections');
    const create = setup.getByRole('button', { name: 'Create', exact: true });
    assert.equal(await nearest.inputValue(), 'preferred');
    const margin = setup.getByRole('spinbutton', { name: 'Margin unit' });
    assert.equal(await margin.inputValue(), '3');
    await margin.fill('4.126');
    await create.click();
    const panel = c.locator('.rapid-panel');
    const sharedMargin = panel.getByRole('spinbutton', { name: 'Margin unit' });
    assert.equal(await sharedMargin.inputValue(), '4.13');
    await panel.getByText('Preferred gap is 8.25 for borders and between objects, and 4.13 to a guide.').waitFor();
    await panel.getByRole('combobox', { name: 'Selected member' }).selectOption('Name');
    const type = panel.getByRole('combobox', { name: 'Connection type' });
    const options = panel.getByRole('group', { name: 'Peer connection options' });
    const attachment = name => options.getByRole('button', { name, exact: true });
    await attachment('Tie').waitFor();
    assert.equal(await attachment('Tie').getAttribute('aria-pressed'), 'true');
    await attachment('Clamp Tie').click();
    assert.equal(await attachment('Clamp Tie').getAttribute('aria-pressed'), 'true');
    assert.equal(await attachment('Clamp').getAttribute('aria-pressed'), 'false');
    assert.equal(await attachment('Tie').getAttribute('aria-pressed'), 'false');
    const clampTieHandle = c.locator('[data-handle="left"]');
    assert.equal(await clampTieHandle.locator('[data-connection-diamond="target"][data-marker="clamp-tie"]').count(), 1);
    assert.equal(await clampTieHandle.locator('[data-connection-diamond="source"][data-marker="tie"]').count(), 1);
    await button('Undo').click();
    assert.equal(await attachment('Tie').getAttribute('aria-pressed'), 'true');
    await panel.getByRole('button', { name: 'Right', exact: true }).click();
    assert.equal(await type.inputValue(), 'preferred');
    assert.equal(await panel.getByRole('spinbutton', { name: 'Preferred gap' }).count(), 0);
    await sharedMargin.fill('3');
    await sharedMargin.press('Enter');
    await panel.getByText('Preferred gap is 6 for borders and between objects, and 3 to a guide.').waitFor();
    await button('Undo').click();
    assert.equal(await sharedMargin.inputValue(), '4.13');
    await panel.getByRole('button', { name: 'Width', exact: true }).click();
    assert.equal(await type.inputValue(), 'spring-fixed');
    await mode.uncheck();
    await button('Ungroup selection').click();
    await button('Create Rapid Group').click();
    await nearest.selectOption('fixed');
    await setup.getByLabel('Link horizontal neighbours with fixed gaps').uncheck();
    await create.click();
    await panel.waitFor();
    assert.equal(await c.getByLabel('Content scale', { exact: true }).textContent(), '100%');
    const leaf = (id) => c.locator('[data-rapid-leaf="' + id + '"]');
    await leaf('Name').click();
    const target = panel.getByRole('combobox', { name: 'Target', exact: true });
    assert.equal(await type.inputValue(), 'spring');
    assert.equal(await type.locator('option').count(), 7);
    await type.selectOption('fixed');
    await target.selectOption('Photo');
    const length = panel.getByLabel('Length', { exact: true });
    assert.equal(await length.inputValue(), '20');
    await length.fill('24.125');
    await length.press('Enter');
    assert.equal(await length.inputValue(), '24.13');
    await length.focus();
    await length.press('Tab');
    await button('Undo').click();
    assert.equal(await length.inputValue(), '20');
    await panel.getByLabel('Drag lock').check();
    assert.equal(await target.inputValue(), 'Photo');
    const left = c.locator('[data-handle="left"]');
    await left.locator('[data-marker="lock"]').waitFor();
    const gap = await left.locator('[data-basis]').boundingBox();
    await page.mouse.dblclick(gap.x + gap.width / 2, gap.y + gap.height / 2);
    assert.equal(await type.inputValue(), 'spring-fixed');
    await left.locator('[data-spring=true] .connection-coil').waitFor();
    await button('Undo').click();
    assert.equal(await type.inputValue(), 'fixed');
    assert.equal(await c.locator('[data-handle="width"]').count(), 1);
    assert.equal(await c.locator('[data-member-outline]').count(), 0);
    await c.locator('[data-sizes]').click();
    assert.equal(await c.locator('[data-handle="width"]').count(), 0);
    await c.locator('[data-member-outline]').waitFor();
    await c.locator('[data-sizes]').click();
    assert.equal(await c.locator('[data-handle="width"] [data-hit]').count(), 2);
    assert.equal(await c.locator('[data-handle="height"] [data-hit]').count(), 2);
    const resize = await c.locator('[data-rim-resize="e"]').boundingBox();
    const originalWidth = (await leaf('Name').boundingBox()).width;
    await page.mouse.move(resize.x + resize.width / 2, resize.y + resize.height / 2);
    await page.mouse.down();
    await page.mouse.move(resize.x + resize.width / 2 - 16, resize.y + resize.height / 2, { steps: 5 });
    await page.mouse.up();
    assert.ok((await leaf('Name').boundingBox()).width < originalWidth - 10);
    await button('Undo').click();
    assert.equal((await leaf('Name').boundingBox()).width, originalWidth);
    if (process.env.PANNRUM_RAPID_SCREENSHOT)
      await page.screenshot({ path: process.env.PANNRUM_RAPID_SCREENSHOT });
    await c.locator('[data-sizes]').click();
    const start = (await leaf('Name').boundingBox()).x;
    const move = async (cancel) => {
      const photo = await leaf('Photo').boundingBox();
      await page.mouse.move(photo.x + 50, photo.y + 55);
      await page.mouse.down();
      await page.mouse.move(photo.x + 25, photo.y + 55, { steps: 8 });
      assert.ok((await leaf('Name').boundingBox()).x < start - 15);
      if (cancel) await page.keyboard.press('Escape');
      await page.mouse.up();
    };
    await move(true);
    assert.equal((await leaf('Name').boundingBox()).x, start);
    await move(false);
    await button('Undo').click();
    assert.equal((await leaf('Name').boundingBox()).x, start);
    await button('Redo').click();
    assert.ok((await leaf('Name').boundingBox()).x < start - 15);
    const artwork = await canvas.boundingBox();
    await page.mouse.move(artwork.x + 14, artwork.y + 20);
    await page.mouse.down();
    await page.mouse.move(artwork.x + 36, artwork.y + 34, { steps: 3 });
    await page.mouse.up();
    assert.equal(await panel.isVisible(), true, 'Dragging on the background must not exit group editing');
    await page.mouse.click(artwork.x + 14, artwork.y + 20);
    await panel.waitFor({ state: 'hidden' });
    await button('Edit Rapid Group connections').waitFor();
    await tab('File').click();
    const pending = page.waitForEvent('download');
    await button('Download project').click();
    const file = await pending;
    const bytes = await fs.readFile(await file.path());
    const saved = parseProject(JSON.parse(bytes));
    assert.equal(saved.Layers[1].X - saved.Layers[0].X, 150);
    await open('reopened', bytes);
    const screen = async (x, y) => {
      const r = await canvas.boundingBox();
      return [r.x + (x * r.width) / 640, r.y + (y * r.height) / 420];
    };
    await page.mouse.dblclick(...(await screen(130, 160)));
    await panel.getByRole('combobox', { name: 'Selected member' }).selectOption('Name');
    assert.equal(await target.inputValue(), 'Photo');
    assert.equal(await length.inputValue(), '20');
    assert.equal(await panel.getByLabel('Drag lock').isChecked(), true);
    await mode.uncheck();
    await panel.waitFor({ state: 'hidden' });
    await mode.check();
    await panel.getByRole('combobox', { name: 'Selected member' }).selectOption('Name');
    assert.equal(await panel.getByLabel('Drag lock').isChecked(), true);
    if (!(await button('Rapid Text').isVisible())) await tab('Arrange').click();
    await button('Rapid Text').click();
    const editor = c.getByRole('dialog', { name: 'Rapid Text' });
    const input = editor.getByRole('textbox');
    assert.match(await input.inputValue(), /Name.left -> Photo.right .*draglock/);
    await input.fill('update Group\nName.left -> missing.right + 42');
    await button('Apply text').click();
    await editor.getByRole('alert').filter({ hasText: 'line 2' }).waitFor();
    await input.fill('update Group\nName.left -> Photo.right + 42 draglock');
    await button('Apply text').click();
    await editor.waitFor({ state: 'hidden' });
    assert.equal(await length.inputValue(), '42');
    await button('Undo').click();
    assert.equal(await length.inputValue(), '20');
    await canvas.focus();
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'hidden' });
    if (!(await button('Ungroup selection').isVisible())) await tab('Arrange').click();
    await button('Ungroup selection').click();
    assert.equal(await button('Edit Rapid Group connections').count(), 0);
    await button('Undo').click();
    await button('Edit Rapid Group connections').waitFor();
    // A resize uses the saved allocation, even when the first leaf has moved.
    await page.mouse.move(...(await screen(470, 175)));
    await page.mouse.down();
    await page.mouse.move(...(await screen(396, 175)), { steps: 6 });
    await page.mouse.up();
    if (!(await button('Rotate 90° right').isVisible())) await tab('Arrange').click();
    await button('Rotate 90° right').click();
    await button('Edit Rapid Group connections').click();
    const turned = await leaf('Photo').boundingBox();
    assert.ok(turned.height < 120 && turned.height > 100);
    assert.ok(parseFloat(await c.getByLabel('Content scale', { exact: true }).textContent()) < 100);
    assert.match(await c.locator('.rapid-overlay > g').getAttribute('transform'), /rotate\(90 /);
    await panel.getByRole('combobox', { name: 'Selected member' }).selectOption('Name');
    assert.equal(await target.inputValue(), 'Photo');
    assert.equal(await length.inputValue(), '20');
    await button('Exit group').click();
    await tab('File').click();
    await button('Open Examples').click();
    await button('Rapid Coast Card').click();
    await c.locator('.document-name').filter({ hasText: 'rapid-coast-card' }).waitFor();
    await page.mouse.dblclick(...(await screen(150, 205)));
    await panel.waitFor();
    await panel.getByRole('combobox', { name: 'Selected member' }).selectOption('Title');
    assert.equal(await target.inputValue(), 'Coast');
    assert.equal(await length.inputValue(), '24');
    await leaf('Group/Compass').click({ modifiers: ['Control', 'Alt'] });
    assert.equal(await panel.getByRole('combobox', { name: 'Selected member' }).inputValue(), 'Compass');
    await page.keyboard.press('Escape');
    assert.equal(await panel.getByRole('combobox', { name: 'Selected member' }).inputValue(), 'Group');
    await leaf('Group/Compass').click({ modifiers: ['Control', 'Alt'] });
    await leaf('Coast').click();
    assert.equal(await panel.getByRole('combobox', { name: 'Selected member' }).inputValue(), 'Group');
    await button('Exit group').click();
    if (!(await button('Rapid Text').isVisible())) await tab('Arrange').click();
    await button('Rapid Text').click();
    await button('Load example').click();
    await button('Apply text').click();
    await button('Edit Rapid Group connections').waitFor();
    assert.ok(await mode.isChecked());
    await button('Rapid Text').click();
    await button('Group source').click();
    assert.match(await input.inputValue(), /^group Badge\nsize 400 x 120/);
    assert.equal(await input.getAttribute('readonly'), '');
    await button('Back to editing').click();
    assert.match(await input.inputValue(), /^update Badge/);
    assert.deepEqual(errors, []);
  },
);

test('a shape drag uses its starting point to join or exit the active Rapid Group', { timeout: 45000 }, async (t) => {
  const host = await harness(t);
  const browser = await chromium.launch({
    executablePath: process.env.PANNRUM_TEST_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  await page.goto(host.launch.url);
  await page.getByRole('button', { name: 'Canvas Workshop' }).click();
  const card = page.frameLocator('#app-container iframe');
  const button = name => card.getByRole('button', { name, exact: true });
  const tab = name => card.getByRole('tab', { name, exact: true });
  await button('Full screen').click();
  await page.getByRole('button', { name: 'Full view', exact: true }).click();
  await page.getByRole('button', { name: 'Minimize composer', exact: true }).click();
  const initial = createRapid({ ...blank(640, 420), Layers: [
    makeLayer(Kind.Rectangle, { X: 100, Y: 110, Width: 130, Height: 130 }),
    makeLayer(Kind.Ellipse, { X: 250, Y: 140, Width: 220, Height: 60 }),
  ] }, [0, 1]);
  await card.getByLabel('Open artwork', { exact: true }).setInputFiles({ name: 'shape-start.canvaswork',
    mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(initial)) });
  await card.locator('.document-name').filter({ hasText: 'shape-start' }).waitFor();
  const canvas = card.getByLabel('Artwork canvas', { exact: true });
  await canvas.focus();
  await page.keyboard.press('Control+a');
  await tab('Arrange').click();
  await button('Edit Rapid Group').click();
  const panel = card.locator('.rapid-panel');
  const arm = async kind => {
    await tab('Insert').click();
    await button('Shapes').click();
    await button('Insert ' + kind).click();
  };
  async function place(x1, y1, x2, y2) {
    const rect = await canvas.boundingBox();
    const x = value => rect.x + value / 640 * rect.width;
    const y = value => rect.y + value / 420 * rect.height;
    await page.mouse.move(x(x1), y(y1));
    await page.mouse.down();
    await page.mouse.move(x(x2), y(y2), { steps: 5 });
    await page.mouse.up();
  }
  await arm('arrow');
  await card.getByText('2 objects', { exact: true }).waitFor();
  await place(300, 160, 490, 260);
  await card.locator('[data-rapid-leaf="Arrow"]').waitFor();
  assert.equal(await panel.getByRole('combobox', { name: 'Selected member' }).inputValue(), 'Arrow');
  await arm('ellipse');
  await place(50, 80, 145, 160);
  await panel.waitFor({ state: 'hidden' });
  await tab('File').click();
  const pending = page.waitForEvent('download');
  await button('Download project').click();
  const saved = JSON.parse(await fs.readFile(await (await pending).path(), 'utf8'));
  const geometry = ({ X, Y, Width, Height }) => [X, Y, Width, Height];
  assert.deepEqual(saved.Layers.slice(0, 2).map(geometry), initial.Layers.map(geometry));
  const [, , arrow, ellipse] = saved.Layers;
  assert.equal(arrow.Kind, Kind.Arrow);
  assert.equal(arrow.Group, saved.Layers[0].Group);
  assert.deepEqual(arrow.Rapid.path, ['Arrow']);
  assert.equal(ellipse.Group, null);
  for (const [item, expected] of [[arrow, [300, 160, 190, 100]], [ellipse, [50, 80, 95, 80]]])
    geometry(item).forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 2));
});

test('tablet selection can group objects and fingers can grab resize handles off centre', { timeout: 45000 }, async (t) => {
  const host = await harness(t);
  const browser = await chromium.launch({
    executablePath:
      process.env.PANNRUM_TEST_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1200, height: 900 },
    hasTouch: true,
    deviceScaleFactor: 2,
    acceptDownloads: true,
  });
  await page.goto(host.launch.url);
  await page.getByRole('button', { name: 'Canvas Workshop' }).click();
  const card = page.frameLocator('#app-container iframe');
  const button = (name) => card.getByRole('button', { name, exact: true });
  await button('Full screen').click();
  await page.getByRole('button', { name: 'Full view', exact: true }).click();
  await page.getByRole('button', { name: 'Minimize composer', exact: true }).click();
  const project = {
    ...blank(640, 420),
    Layers: [
      makeLayer(Kind.Rectangle, { X: 100, Y: 100, Width: 160, Height: 120, Name: 'Tablet box' }),
      makeLayer(Kind.Ellipse, { X: 320, Y: 105, Width: 54, Height: 54, Name: 'Dot' }),
      makeLayer(Kind.Star, { X: 460, Y: 290, Width: 48, Height: 48, Name: 'Star' }),
    ],
  };
  await card.getByLabel('Open artwork', { exact: true }).setInputFiles({
    name: 'tablet.canvaswork',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await card.locator('.document-name').filter({ hasText: 'tablet' }).waitFor();
  const canvas = card.getByLabel('Artwork canvas', { exact: true });
  const bounds = await canvas.boundingBox();
  const x = (at) => bounds.x + (at * bounds.width) / 640;
  const y = (at) => bounds.y + (at * bounds.height) / 420;
  const client = await page.context().newCDPSession(page);
  const drag = async (from, to) => {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const tap = async locator => {
    const rect = await locator.boundingBox();
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }]
    });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const cornerPixels = () => canvas.evaluate(node => Array.from(node.getContext('2d').getImageData(
    Math.floor(97 * node.width / 640), Math.floor(97 * node.height / 420), 15, 15).data));
  const baseline = await cornerPixels();
  await drag({ x: x(86), y: y(84) }, { x: x(385), y: y(235) });
  await card.getByText('Selected 2 objects.', { exact: true }).waitFor();
  assert.notDeepEqual(await cornerPixels(), baseline, 'Select must paint a visible outline after a blank drag');
  const actions = card.getByRole('group', { name: 'Selection actions', exact: true });
  await actions.getByRole('button', { name: 'Group', exact: true }).tap();
  const rapidMode = card.getByRole('checkbox', { name: 'Rapid Group', exact: true });
  await rapidMode.waitFor({ timeout: 5000 });
  await button('Undo').tap();
  await rapidMode.waitFor({ state: 'hidden' });

  await card.getByRole('tab', { name: 'Home', exact: true }).tap();
  await button('Select none').tap();
  await card.getByRole('tab', { name: 'Arrange', exact: true }).tap();
  await button('Select multiple').tap();
  await page.touchscreen.tap(x(170), y(145));
  await page.touchscreen.tap(x(484), y(312));
  await tap(button('Group selection'));
  await rapidMode.waitFor();
  await button('Undo').tap();
  await rapidMode.waitFor({ state: 'hidden' });

  await card.getByRole('tab', { name: 'Home', exact: true }).tap();
  await button('Select none').tap();
  await page.touchscreen.tap(x(160), y(140));
  const start = { x: Math.round(x(260) + 12), y: Math.round(y(220) + 12) };
  await drag(start, { x: start.x + 44, y: start.y + 33 });
  await card.getByRole('tab', { name: 'File', exact: true }).click();
  const pending = page.waitForEvent('download');
  await button('Download project').click();
  const saved = JSON.parse(await fs.readFile(await (await pending).path(), 'utf8'));
  assert.equal(saved.Layers[0].X, 100);
  assert.equal(saved.Layers[0].Y, 100);
  assert.ok(saved.Layers[0].Width > 195, 'Touch drag should resize the rectangle');
  await card.getByRole('tab', { name: 'Arrange', exact: true }).click();
  await button('Rapid Text').click();
  await button('Apply text').click();
  await button('Edit Rapid Group connections').click();
  const panel = card.locator('.rapid-panel');
  await panel.getByRole('combobox', { name: 'Selected member' }).selectOption('name');
  const connector = card.locator('[data-handle="left"] [data-basis]');
  const hit = await connector.evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    const target = node.ownerDocument.elementFromPoint(x + width / 2, y + height / 2);
    return target?.closest('[data-handle], [data-rim-resize]')?.getAttribute('data-handle');
  });
  assert.equal(hit, 'left', 'Resize targets should leave the left connection reachable');
  const gap = await connector.boundingBox();
  await page.touchscreen.tap(gap.x + gap.width / 2, gap.y + gap.height / 2);
  await page.touchscreen.tap(gap.x + gap.width / 2, gap.y + gap.height / 2);
  assert.equal(await panel.getByLabel('Connection type').inputValue(), 'spring-fixed', 'Double tapping should add a spring');
});

test('touch drags show pink connection guides and two fingers navigate the canvas', { timeout: 30000 }, async t => {
  const browser = await chromium.launch({
    executablePath: process.env.PANNRUM_TEST_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 420, height: 752 }, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(5000);
  const html = await fs.readFile('dist/card.html', 'utf8');
  await page.route('http://localhost/workshop', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('http://localhost/workshop');
  const project = insertRapidText(blank(640, 480), [
    'group Card', 'size 400 x 240', 'rectangle photo 100 x 80 #135043', 'rectangle caption 120 x 60 #765133',
    'photo.left = 60', 'photo.top = 65', 'caption.left -> photo.right + 40', 'caption.top = 161',
  ].join('\n'), undefined, 120, 105);
  await page.getByLabel('Open artwork', { exact: true }).setInputFiles({
    name: 'touch-navigation.canvaswork', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await page.locator('.document-name').filter({ hasText: 'touch-navigation' }).waitFor();
  const canvas = page.getByLabel('Artwork canvas', { exact: true });
  const fit = page.getByRole('button', { name: 'Fit drawing', exact: true });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const client = await page.context().newCDPSession(page);
  const contact = (x, y, id) => ({ x, y, id });
  const gesture = async (start, end) => {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start[0]] });
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: start });
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: end });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 2, `${actual} is within 2px of ${expected}`);
  const initial = await canvas.boundingBox();
  const centerX = initial.x + initial.width / 2;
  const centerY = initial.y + initial.height / 2;
  const first = contact(centerX - 38, centerY, 1);
  const second = contact(centerX + 38, centerY, 2);
  await gesture([first, second], [contact(first.x + 40, first.y - 25, 1), contact(second.x + 40, second.y - 25, 2)]);
  const panned = await canvas.boundingBox();
  assert.equal(panned.width, initial.width);
  closeTo(panned.x, initial.x + 40);
  closeTo(panned.y, initial.y - 25);
  assert.ok(await undo.isDisabled());

  await fit.tap();
  const center = (rect, x, y) => ({ x: rect.x + x * rect.width / 640, y: rect.y + y * rect.height / 480 });
  const home = await canvas.boundingBox();
  closeTo(home.x, initial.x);
  closeTo(home.y, initial.y);
  const photo = center(home, 225, 207);
  // Start group editing from the ribbon on a narrow touch screen.
  await page.touchscreen.tap(photo.x, photo.y);
  const more = page.getByRole('button', { name: 'More ribbon tabs', exact: true });
  const arrange = page.getByRole('tab', { name: 'Arrange', exact: true });
  if (await arrange.count()) await arrange.tap();
  else {
    await more.tap();
    await page.getByRole('group', { name: 'More ribbon tabs' }).getByRole('button', { name: 'Arrange', exact: true }).tap();
  }
  const arrangePanel = page.getByRole('tabpanel', { name: 'Arrange', exact: true });
  const edit = arrangePanel.getByRole('button', { name: 'Edit Rapid Group', exact: true });
  await edit.tap();
  const overlay = page.getByLabel('Rapid Group connections', { exact: true });
  await overlay.waitFor();
  const properties = page.locator('.rapid-panel');
  await properties.getByRole('combobox', { name: 'Selected member' }).selectOption('caption');
  await properties.getByRole('button', { name: 'Right', exact: true }).tap();
  assert.equal(await properties.getByRole('combobox', { name: 'Target', exact: true }).inputValue(), '/');
  const types = properties.getByRole('combobox', { name: 'Connection type' });
  assert.equal(await types.inputValue(), '');
  assert.equal(await types.getByRole('option', { name: 'Unspecified' }).isDisabled(), true);
  await page.getByRole('button', { name: 'Collapse Properties panel' }).tap();
  for (const slot of ['width', 'height']) {
    assert.equal(await overlay.locator(`[data-handle=${slot}] [data-hit]`).count(), 2);
  }
  const inside = center(await canvas.boundingBox(), 148, 322);
  await page.touchscreen.tap(inside.x, inside.y);
  assert.equal(await overlay.isVisible(), true);
  assert.equal(await overlay.locator('.handle').count(), 0);
  const caption = center(await canvas.boundingBox(), 370, 296);
  await page.touchscreen.tap(caption.x, caption.y);
  await overlay.locator('[data-handle=left] [data-marker=one-way]').waitFor();
  const member = await overlay.locator('[data-rapid-leaf=caption]').boundingBox();
  const origins = slot => overlay.locator(`[data-handle=${slot}] [data-basis]`).evaluateAll(parts =>
    parts.map(part => new DOMPoint().matrixTransform(part.getScreenCTM()).toJSON()));
  const [top, bottom] = await origins('width');
  const [left, right] = await origins('height');
  closeTo(top.y, member.y);
  closeTo(bottom.y, member.y + member.height);
  closeTo(left.x, member.x);
  closeTo(right.x, member.x + member.width);
  assert.equal(await overlay.locator('[data-member-outline]').count(), 0);
  const grips = await overlay.locator('[data-rim-resize]').evaluateAll(nodes => Object.fromEntries(nodes.map(node => [
    node.getAttribute('data-rim-resize'), new DOMPoint().matrixTransform(node.getScreenCTM()).toJSON(),
  ])));
  assert.deepEqual(Object.keys(grips).sort(), ['e', 'n', 's', 'w']);
  closeTo(grips.w.x, member.x);
  closeTo(grips.e.x, member.x + member.width);
  closeTo(grips.w.y, member.y + member.height / 2);
  closeTo(grips.e.y, member.y + member.height / 2);
  closeTo(grips.n.y, member.y);
  closeTo(grips.s.y, member.y + member.height);
  closeTo(grips.n.x, member.x + member.width / 2);
  closeTo(grips.s.x, member.x + member.width / 2);

  for (const [slot, copies] of [['left', 1], ['right', 1], ['top', 1], ['bottom', 1], ['width', 2], ['height', 2]]) {
    const tracks = overlay.locator(`[data-handle=${slot}] .connection-highlight`);
    for (let side = 0; side < copies; side++) {
      const point = await tracks.nth(side).evaluate((track, fraction) => {
        const { x, y } = new DOMPoint(track.width.baseVal.value * fraction, 0).matrixTransform(track.getScreenCTM());
        const hit = document.elementFromPoint(x, y)?.closest('[data-handle], [data-rim-resize], [data-rapid-leaf]');
        return { x, y, slot: hit?.getAttribute('data-handle'), hit: hit?.outerHTML.slice(0, 100) };
      }, copies === 2 ? (side === 0 ? .25 : .75) : .5);
      assert.equal(point.slot, slot, `Touch target for ${slot} at ${point.x}, ${point.y} landed on ${point.hit}`);
      await page.touchscreen.tap(point.x, point.y);
      assert.deepEqual(await tracks.evaluateAll(items => items.map(item => +getComputedStyle(item).opacity)), Array(copies).fill(1));
      assert.equal(await overlay.locator('.handle.active').getAttribute('data-handle'), slot);
      assert.ok((await overlay.locator('.handle:not(.active) .connection-highlight')
        .evaluateAll(items => items.map(item => +getComputedStyle(item).opacity))).every(opacity => opacity === 0));
    }
  }
  const route = overlay.locator('[data-handle=left] [data-connection-route]');
  const endpoint = overlay.locator('[data-handle=left] [data-route-end]');
  async function verifyRoute() {
    const marker = await endpoint.evaluate(node => new DOMPoint().matrixTransform(node.getScreenCTM()).toJSON());
    const peer = await overlay.locator('[data-rapid-leaf=photo]').boundingBox();
    closeTo(marker.x, peer.x + peer.width);
    closeTo(marker.y, peer.y + peer.height);
  }
  await verifyRoute();
  const routeMidpoint = await route.evaluate(node => {
    const { x, y } = node.getPointAtLength(node.getTotalLength() / 2).matrixTransform(node.getScreenCTM());
    return { x, y };
  });
  await page.touchscreen.tap(routeMidpoint.x, routeMidpoint.y);
  assert.equal(await overlay.locator('.handle.active').getAttribute('data-handle'), 'left');
  const moveTouch = ({ x, y }) => client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [contact(x, y, 1)] });
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [contact(routeMidpoint.x, routeMidpoint.y, 1)],
  });
  const artwork = await canvas.boundingBox();
  await moveTouch(center(artwork, 300, 340));
  await overlay.locator('[data-connection-drag-guide=free]').waitFor();
  const targetPoint = center(artwork, 265, 210);
  await moveTouch(targetPoint);
  const guide = overlay.locator('[data-connection-drag-guide=target]');
  const [start, end] = await guide.evaluate(node => [0, node.getTotalLength()].map(length => {
    const { x, y } = node.getPointAtLength(length).matrixTransform(node.getScreenCTM());
    return { x, y };
  }));
  const peer = await overlay.locator('[data-rapid-leaf=photo]').boundingBox();
  closeTo(start.x, targetPoint.x);
  closeTo(start.y, targetPoint.y);
  closeTo(end.x, peer.x + peer.width);
  closeTo(end.y, targetPoint.y);
  await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await guide.waitFor({ state: 'hidden' });
  assert.ok(await undo.isDisabled(), 'Cancelling the drag must leave the connection unchanged');
  const before = await canvas.boundingBox();
  const focal = center(before, 370, 296);
  const from = [contact(focal.x - 38, focal.y, 1), contact(focal.x + 38, focal.y, 2)];
  await gesture(from, [contact(from[0].x - 32, focal.y + 14, 1), contact(from[1].x + 32, focal.y + 14, 2)]);
  const after = await canvas.boundingBox();
  assert.ok(after.width > before.width * 1.7);
  const anchor = center(after, 370, 296);
  closeTo(anchor.x, focal.x);
  closeTo(anchor.y, focal.y + 14);
  assert.equal(await overlay.locator('[data-handle=width] [data-hit]').count(), 2);
  await verifyRoute();
  assert.ok(await undo.isDisabled(), 'A canvas gesture must not commit a group edit');

  const captionLeaf = overlay.locator('[data-rapid-leaf=caption]');
  const beforeResize = await captionLeaf.boundingBox();
  const eastGrip = await overlay.locator('[data-rim-resize=e]').evaluate(node =>
    new DOMPoint().matrixTransform(node.getScreenCTM()).toJSON());
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [contact(eastGrip.x, eastGrip.y, 1)],
  });
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchMove', touchPoints: [contact(eastGrip.x - 22, eastGrip.y, 1)],
  });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.ok((await captionLeaf.boundingBox()).width < beforeResize.width - 15);
  assert.equal(await overlay.locator('.handle.active').getAttribute('data-handle'), 'width');

  await fit.tap();
  const outside = center(await canvas.boundingBox(), 48, 86);
  await gesture([contact(outside.x, outside.y, 1), contact(outside.x + 30, outside.y, 2)],
    [contact(outside.x + 22, outside.y + 18, 1), contact(outside.x + 52, outside.y + 18, 2)]);
  assert.equal(await overlay.isVisible(), true, 'A two-finger pan that starts outside the group must keep editing open');
  await fit.tap();
  const fittedArtwork = await canvas.boundingBox();
  await page.touchscreen.tap(fittedArtwork.x - 10, fittedArtwork.y + fittedArtwork.height / 2);
  await overlay.waitFor({ state: 'hidden' });
  await page.getByText('Exited group editing.', { exact: true }).waitFor({ state: 'attached' });
});
