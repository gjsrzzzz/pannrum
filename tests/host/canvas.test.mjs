import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { harness } from './harness.mjs';
import { blank, Kind, makeLayer, parseProject } from '../../src/workshop/model.mjs';

async function showLayersPanel(card) {
  const expandPanel = card.getByRole('button', { name: 'Expand Layers panel', exact: true });
  if (await expandPanel.isVisible()) await expandPanel.click();
}

async function expandLayer(card, name) {
  await showLayersPanel(card);
  await card.getByRole('region', { name: 'Layer ' + name, exact: true })
    .getByRole('button', { name: /^Expand /, expanded: false }).click();
}

async function fileCommand(card, name) {
  const ribbon = card.getByRole('region', { name: 'Editing ribbon' });
  await ribbon.getByRole('tab', { name: 'File', exact: true }).click();
  await ribbon.getByRole('button', { name, exact: true }).click();
}

function disableWorkspace(browser) {
  return browser.route('**/api/host/file-workspaces', route => route.fulfill({ status: 404, json: { message: 'Workspace unavailable' } }));
}

async function dragInsertedShape(page, card) {
  const canvas = await card.getByLabel('Artwork canvas', { exact: true }).boundingBox();
  const stage = await card.getByLabel('Artwork viewport', { exact: true }).boundingBox();
  const x = Math.max(canvas.x, stage.x), y = Math.max(canvas.y, stage.y);
  const width = Math.min(canvas.x + canvas.width, stage.x + stage.width) - x;
  const height = Math.min(canvas.y + canvas.height, stage.y + stage.height) - y;
  await page.mouse.move(x + width * .4, y + height * .4);
  await page.mouse.down();
  await page.mouse.move(x + width * .6, y + height * .6, { steps: 4 });
  await page.mouse.up();
}

test('the bundled plugin exposes the fingerprinted Canvas Workshop', async t => {
  const h = await harness(t);
  const { value: state } = await h.call('/api/host/state');
  const plugin = state.plugins.find(item => item.id === 'canvas-workshop');
  for (const name of ['rapid-create', 'rapid-edit'])
    assert.ok(plugin.skills.some(skill => skill.name === name && skill.description.includes('Rapid')));
  const { response, value } = await h.call('/api/host/plugin/open', { id: 'canvas-workshop' });
  assert.equal(response.status, 200, JSON.stringify(value));
  const resource = value.resource.contents[0];
  const revision = value.result.structuredContent.revision;
  assert.match(resource.uri, new RegExp(revision + '\\.html$'));
  assert.ok(resource.text.includes('data-card-revision="' + revision + '"'));
  assert.equal(resource.text, await fs.readFile('dist/card.html', 'utf8'));
});

export async function exerciseCanvas(page, { downloads = true, workspaceFiles = true } = {}) {
  assert.equal(await page.locator('#workspace').isHidden(), true);
  await page.getByRole('button', { name: 'Canvas Workshop' }).click();
  await page.locator('body[data-workspace-view=inline]').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Full view', exact: true }).count(), 0);
  const card = page.frameLocator('#app-container iframe');
  await card.getByRole('heading', { name: 'Canvas Workshop' }).waitFor();
  assert.match(await card.locator('html').getAttribute('data-card-revision'), /^[a-f0-9]{16}$/);
  const tabs = card.getByRole('navigation', { name: 'Open pictures' });
  const documentName = card.locator('.document-name');
  assert.equal(await documentName.textContent(), 'untitled');
  assert.equal(await card.locator('.layer-list button').count(), 0);
  assert.equal(await tabs.count(), 0);
  const add = card.getByRole('group', { name: 'Add artwork' });
  await showLayersPanel(card);
  for (const name of ['Add photo', 'Add text', 'Add shape', 'Stock artwork']) {
    const control = add.getByRole('button', { name, exact: true });
    assert.equal((await control.textContent()).trim(), '');
    await control.locator('svg').waitFor();
  }
  const ribbon = card.getByRole('region', { name: 'Editing ribbon' });
  const tab = name => ribbon.getByRole('tab', { name, exact: true });
  const quickAccess = card.getByRole('toolbar', { name: 'Quick access' });
  assert.deepEqual(await quickAccess.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))), ['Undo', 'Redo']);
  const expandRibbon = ribbon.getByRole('button', { name: 'Expand ribbon', exact: true });
  const collapseRibbon = ribbon.getByRole('button', { name: 'Collapse ribbon', exact: true });
  await expandRibbon.waitFor();
  assert.equal(await ribbon.getByRole('tabpanel', { name: 'Home', exact: true }).isVisible(), false);
  async function openExample(name) {
    const title = workspaceFiles ? 'Open Examples' : 'Examples';
    await tab('File').click();
    await ribbon.getByRole('button', { name: title, exact: true }).click();
    await card.getByRole('dialog', { name: title }).getByRole('button', { name, exact: true }).click();
  }
  await openExample('After the Rain');
  assert.equal(await documentName.textContent(), 'after-the-rain');
  assert.equal(await tabs.count(), 0);
  await openExample('Coastal Field Day');
  await tabs.getByRole('button', { name: 'after-the-rain', exact: true }).click();
  assert.equal(await documentName.textContent(), 'after-the-rain');
  await tabs.getByRole('button', { name: 'coastal-field-day', exact: true }).click();
  await tab('File').click();
  await ribbon.getByRole('button', { name: 'Close picture', exact: true }).click();
  await tabs.waitFor({ state: 'hidden' });
  assert.equal(await documentName.textContent(), 'after-the-rain');
  await card.getByRole('button', { name: 'Full screen' }).click();
  await card.getByRole('button', { name: 'Exit full screen' }).waitFor();
  await collapseRibbon.click();
  await card.getByRole('button', { name: 'Exit full screen' }).click();
  await expandRibbon.waitFor();
  await card.getByRole('button', { name: 'Full screen' }).click();
  await card.getByRole('button', { name: 'Exit full screen' }).waitFor();
  await expandRibbon.click();
  assert.equal(await page.getByRole('log').isVisible(), true);
  await page.getByRole('button', { name: 'Full view', exact: true }).click();
  await page.locator('body[data-workspace-view=full]').waitFor();
  await page.getByRole('button', { name: 'Minimize composer' }).click();
  await expandLayer(card, 'Layer 1');
  await tab('Draw').click();
  const toolbar = ribbon.getByRole('region', { name: 'Canvas tools' });
  for (const name of ['Select', 'Brush', 'Line', 'Select area', 'Pan', 'Curve', 'Freeform', 'Arrow', 'Rectangle', 'Ellipse']) {
    const control = toolbar.getByRole('button', { name, exact: true });
    assert.equal((await control.textContent()).trim(), ['Select', 'Brush', 'Select area', 'Freeform'].includes(name) ? name : '');
    await control.locator('svg').waitFor();
  }
  async function draw(fromX, fromY, toX, toY) {
    const box = await card.locator('canvas').boundingBox();
    assert.ok(box.width > 100 && box.height > 100);
    await page.mouse.move(box.x + box.width * fromX, box.y + box.height * fromY);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * toX, box.y + box.height * toY, { steps: 4 });
    await page.mouse.up();
  }
  for (const [name, representation] of [['Rectangle', 'Rectangle'], ['Ellipse', 'Ellipse'], ['Arrow', 'Stroke']]) {
    await toolbar.getByRole('button', { name, exact: true }).click();
    await draw(.5, .35, .68, .54);
    const created = card.getByRole('button', { name: name + ' ' + representation, exact: true });
    await created.waitFor();
    await card.getByRole('button', { name: 'Undo', exact: true }).click();
    await created.waitFor({ state: 'hidden' });
  }
  await tab('Text').click();
  const formatting = card.getByRole('group', { name: 'Text formatting' });
  await card.getByRole('button', { name: 'Title Text', exact: true }).click();
  await card.getByRole('button', { name: 'Palette', exact: true }).locator('svg').waitFor();
  await card.getByRole('button', { name: 'Palette', exact: true }).click();
  const palette = card.getByRole('dialog', { name: 'Palette', exact: true });
  await palette.getByRole('button', { name: 'Apply colour', exact: true }).locator('svg').waitFor();
  await palette.getByRole('button', { name: 'Close', exact: true }).click();
  const bold = formatting.getByRole('button', { name: 'Bold', exact: true });
  const beforeBold = await bold.getAttribute('aria-pressed');
  await bold.click();
  assert.notEqual(await bold.getAttribute('aria-pressed'), beforeBold);
  await card.getByRole('button', { name: 'Undo', exact: true }).click();
  await tab('Home').click();
  await card.getByRole('button', { name: 'Format Painter', exact: true }).click();
  const artwork = await card.locator('canvas').boundingBox();
  await page.mouse.click(artwork.x + artwork.width * .71, artwork.y + artwork.height * .28);
  await card.getByText('Applied formatting to Sun.').waitFor({ timeout: 5000 });
  await card.getByRole('button', { name: 'Undo', exact: true }).click();
  await add.getByRole('button', { name: 'Add shape', exact: true }).click();
  await add.getByRole('button', { name: 'Insert star', exact: true }).click();
  await dragInsertedShape(page, card);
  await card.getByRole('button', { name: 'Star Star' }).waitFor();
  await card.getByRole('textbox', { name: 'Name', exact: true }).fill('North star');
  await card.getByRole('button', { name: 'Apply changes' }).click();
  await card.getByRole('button', { name: 'North star Star' }).waitFor();
  await card.getByRole('button', { name: 'Undo', exact: true }).click();
  await card.getByRole('button', { name: 'Star Star', exact: true }).waitFor();
  await card.getByRole('button', { name: 'Redo', exact: true }).click();
  await card.getByRole('button', { name: 'North star Star' }).waitFor();
  await tab('Draw').click();
  await toolbar.getByRole('button', { name: 'Line', exact: true }).click();
  assert.equal(await toolbar.getByRole('button', { name: 'Line', exact: true }).getAttribute('aria-pressed'), 'true');
  await draw(.5, 1 / 3, .61, .39);
  await card.getByRole('button', { name: 'Line Stroke' }).waitFor();
  await card.getByRole('button', { name: 'Canvas size and crop' }).click();
  const dialog = card.getByRole('dialog');
  await dialog.getByRole('spinbutton', { name: 'Width (px)' }).fill('960');
  await dialog.getByRole('spinbutton', { name: 'Crop left (px)' }).fill('20');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await card.locator('.drawing-metrics button').getByText('960 × 700 px', { exact: true }).waitFor();
  if (downloads) {
    const pending = page.waitForEvent('download');
    await fileCommand(card, 'Download project');
    const file = await pending;
    assert.equal(file.suggestedFilename(), 'after-the-rain.canvaswork');
    const project = parseProject(JSON.parse(await fs.readFile(await file.path(), 'utf8')));
    assert.equal(project.Width, 960);
    assert.equal(project.Layers.length, 10);
    assert.equal(project.Layers[0].X, 20);
    assert.equal(project.Layers.at(-2).Name, 'North star');
    const choosing = page.waitForEvent('filechooser');
    await fileCommand(card, workspaceFiles ? 'Open file' : 'Upload file');
    await (await choosing).setFiles({ name: file.suggestedFilename(), mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
    await card.getByText('Opened after-the-rain.canvaswork.').waitFor();
    const exported = {};
    for (const [format, extension, magic] of [['PNG', 'png', '89504e47'], ['JPEG', 'jpg', 'ffd8'], ['BMP', 'bmp', '424d'], ['TIFF', 'tiff', '49492a00']]) {
      await fileCommand(card, 'Export image');
      await dialog.getByLabel('Format').selectOption({ label: format });
      const pending = page.waitForEvent('download');
      await dialog.getByRole('button', { name: 'Export' }).click();
      const file = await pending;
      assert.equal(file.suggestedFilename(), 'after-the-rain.' + extension);
      const buffer = await fs.readFile(await file.path());
      assert.ok(buffer.toString('hex', 0, magic.length / 2) === magic, format + ' signature');
      await dialog.waitFor({ state: 'hidden' });
      exported[extension] = buffer;
    }
    assert.equal(exported.png.readUInt32BE(16), 960);
    assert.equal(exported.png.readUInt32BE(20), 700);
    await card.getByLabel('Add photo from file').setInputFiles({ name: 'test-photo.png', mimeType: 'image/png', buffer: exported.png });
    await card.getByRole('button', { name: 'test-photo Image' }).waitFor();
    await card.getByText('Flip and cutout').click();
    await card.getByRole('button', { name: 'Oval', exact: true }).click();
    await card.getByText('Updated test-photo.').waitFor();
  }
  await page.getByRole('button', { name: 'Exit full view' }).click();
  await page.locator('body[data-workspace-view=side]').waitFor();
  await card.getByRole('button', { name: 'Exit full screen' }).click();
  await card.getByRole('button', { name: 'Full screen' }).waitFor();
  await expandRibbon.waitFor();
  await card.locator('.drawing-metrics button').getByText('960 × 700 px', { exact: true }).waitFor();
}

async function exercisePluginClose(page) {
  const card = page.frameLocator('#app-container iframe');
  await card.getByRole('button', { name: 'Full screen', exact: true }).click();
  await card.getByRole('button', { name: 'Exit full screen', exact: true }).waitFor();
  assert.equal(await page.getByRole('log').isVisible(), true);
  await page.getByRole('button', { name: 'Full view', exact: true }).click();
  await page.locator('body[data-workspace-view=full]').waitFor();
  if (await page.evaluate(() => Boolean(window.__TAURI__?.window)))
    await page.waitForFunction(() => window.__TAURI__.window.getCurrentWindow().isFullscreen());
  assert.equal(await page.getByRole('log').isHidden(), true);
  const message = page.getByRole('textbox', { name: 'Message' });
  await message.fill('A draft stays with the composer');
  const floating = page.locator('#chat-composer');
  const previous = await floating.boundingBox();
  const grip = await page.getByRole('button', { name: 'Move composer' }).boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 - 60, grip.y + grip.height / 2 - 60, { steps: 4 });
  await page.mouse.up();
  const moved = await floating.boundingBox();
  assert.ok(moved.x < previous.x - 30 && moved.y < previous.y - 30);
  await page.getByRole('button', { name: 'Minimize composer' }).click();
  await message.waitFor({ state: 'hidden' });
  const minimized = await floating.boundingBox();
  assert.ok(minimized.x > moved.x && minimized.y > moved.y);
  await page.getByRole('button', { name: 'Restore composer' }).click();
  assert.equal(await message.inputValue(), 'A draft stays with the composer');
  await page.getByRole('button', { name: 'Exit full view' }).click();
  await page.locator('body[data-workspace-view=side]').waitFor();
  assert.equal(await page.getByRole('log').isVisible(), true);
  await card.getByRole('button', { name: 'Collapse ribbon', exact: true }).click();
  await card.getByRole('button', { name: 'Close Canvas Workshop', exact: true }).click();
  await page.locator('#workspace').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Canvas Workshop', exact: true }).click();
  await card.locator('.drawing-metrics button').getByText('960 × 700 px', { exact: true }).waitFor();
  await card.getByRole('button', { name: 'Full screen', exact: true }).click();
  await card.getByRole('button', { name: 'Exit full screen', exact: true }).waitFor();
  await card.getByRole('button', { name: 'Expand ribbon', exact: true }).waitFor();
  await card.getByRole('button', { name: 'Close Canvas Workshop', exact: true }).click();
  await page.locator('#workspace').waitFor({ state: 'hidden' });
}

const edge = process.env.PANNRUM_TEST_BROWSER ?? path.join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe');
test('a custom chat name and panel sizes persist when the desktop host restarts', { timeout: 45000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  await page.goto(h.launch.url);
  await page.getByRole('group', { name: 'Chats', exact: true }).getByRole('button', { name: 'New chat', exact: true }).click();
  await page.getByRole('button', { name: 'Rename chat: New chat', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Chat name' });
  await name.fill('  Canvas notes  ');
  await name.press('Enter');
  const entry = page.locator('#history').getByRole('button', { name: 'Canvas notes', exact: true });
  await entry.waitFor();
  const message = page.getByRole('textbox', { name: 'Message' });
  await message.fill('This first message should keep the custom title');
  await message.press('Enter');
  await page.waitForFunction(() => !document.getElementById('plugins-button').disabled);
  assert.equal(await entry.getAttribute('aria-current'), 'true');

  const dock = async () => {
    await page.frameLocator('#app-container iframe').getByRole('button', { name: 'Full screen', exact: true }).click();
    await page.getByRole('button', { name: 'Full view', exact: true }).waitFor();
  };
  await page.getByRole('button', { name: 'Canvas Workshop', exact: true }).click();
  await dock();
  const sidebar = page.getByRole('separator', { name: 'Sidebar width' });
  const chat = page.getByRole('separator', { name: 'Chat width' });
  const pixels = async handle => Number(await handle.getAttribute('aria-valuenow'));
  const initialSidebar = await pixels(sidebar);
  const { x, y, width, height } = await sidebar.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 72, y + height / 2, { steps: 4 });
  const sidebarSaved = page.waitForResponse(response => response.url().endsWith('/api/host/layout') && response.ok());
  await page.mouse.up();
  await sidebarSaved;
  assert.equal(await pixels(sidebar), initialSidebar + 72);
  const initialChat = await pixels(chat);
  const chatSaved = page.waitForResponse(response => response.url().endsWith('/api/host/layout') && response.ok());
  await chat.press('ArrowRight');
  await chatSaved;
  assert.equal(await pixels(chat), initialChat + 12);

  const stopped = once(h.child, 'exit');
  h.child.stdin.end();
  await stopped;
  const restarted = await harness(t, {}, h.data);
  await page.goto(restarted.launch.url);
  await entry.click();
  await page.getByRole('log').getByText('This first message should keep the custom title', { exact: true }).waitFor();
  await dock();
  assert.equal(await pixels(sidebar), initialSidebar + 72);
  assert.equal(await pixels(chat), initialChat + 12);
});

test('new chats clear the draft and deleted chats can be undone from the Recycle Bin', { timeout: 30000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  await page.goto(h.launch.url);
  await page.getByRole('combobox', { name: 'AI connection' }).getByRole('option', { name: 'Simulated chat' }).waitFor({ state: 'attached' });
  const message = page.getByRole('textbox', { name: 'Message' });
  await message.fill('First conversation');
  await message.press('Enter');
  await page.getByRole('button', { name: 'First conversation', exact: true }).waitFor();
  const { value: state } = await h.call('/api/host/state');
  const id = state.chats[0].id;
  await message.fill('A draft that belongs to the first chat');
  await page.getByRole('group', { name: 'Chats', exact: true }).getByRole('button', { name: 'New chat', exact: true }).click();
  const newEntry = page.locator('#history').getByRole('button', { name: 'New chat', exact: true });
  await newEntry.waitFor();
  assert.equal(await newEntry.getAttribute('aria-current'), 'true');
  assert.equal(await message.inputValue(), '');
  await page.getByRole('heading', { name: 'Your local workspace' }).waitFor();
  await message.fill('Second conversation');
  await message.press('Enter');
  await page.getByRole('button', { name: 'Second conversation', exact: true }).waitFor();
  await page.getByRole('button', { name: 'First conversation', exact: true }).click();
  await page.getByRole('log').getByText('First conversation', { exact: true }).waitFor();
  const dialogs = [];
  page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
  await page.getByRole('button', { name: 'Delete chat: First conversation' }).click();
  await page.getByRole('button', { name: 'First conversation', exact: true }).waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'Your local workspace' }).waitFor();
  const { response: deleted } = await h.call('/api/host/history?id=' + id);
  assert.equal(deleted.status, 400);
  assert.deepEqual(dialogs, []);
  await page.getByText('Recycle Bin', { exact: false }).filter({ hasText: 'Recycle Bin (1)' }).click();
  await page.getByRole('button', { name: 'Undo deletion of First conversation' }).click();
  await page.getByRole('button', { name: 'First conversation', exact: true }).click();
  await page.getByRole('log').getByText('First conversation', { exact: true }).waitFor();
  await page.getByText('The Recycle Bin is empty.').waitFor();
  await page.getByRole('button', { name: 'Second conversation', exact: true }).click();
  await page.getByRole('log').getByText('Second conversation', { exact: true }).waitFor();
});

test('a new chat clears the canvas while the earlier chat keeps its in-flight edits', { timeout: 45000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  await page.goto(h.launch.url);
  await page.getByRole('combobox', { name: 'AI connection' }).getByRole('option', { name: 'Simulated chat' }).waitFor({ state: 'attached' });
  const message = page.getByRole('textbox', { name: 'Message' });
  const card = page.frameLocator('#app-container iframe:not([hidden])');
  const original = '@pannrum canvas-workshop create a Christmas tree';
  const edit = '@pannrum canvas-workshop change the background to #263755';
  await message.fill(original);
  await message.press('Enter');
  const originalEntry = page.locator('#history').getByRole('button', { name: original, exact: true });
  await originalEntry.waitFor();
  const id = await originalEntry.getAttribute('data-chat-id');
  await card.getByText('800 × 520 px').waitFor();
  const pending = Promise.withResolvers(), resume = Promise.withResolvers();
  await page.route('**/api/host/chat', async route => {
    pending.resolve(route.request().postDataJSON());
    await resume.promise;
    await route.continue();
  });
  await message.fill(edit);
  await message.press('Enter');
  try {
    const request = await pending.promise;
    assert.equal(request.chatId, id);
    assert.equal(JSON.parse(request.uiContext['canvas-workshop'].content[0].text).width, 800);
    await page.getByRole('group', { name: 'Chats', exact: true }).getByRole('button', { name: 'New chat', exact: true }).click();
    await page.locator('#history').getByRole('button', { name: 'New chat', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Your local workspace' }).waitFor();
    await page.locator('#workspace').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#app-container iframe:visible').count(), 0);
  } finally { resume.resolve(); }
  await page.waitForFunction(() => !document.getElementById('plugins-button').disabled);
  assert.equal(await page.getByRole('log').getByText(edit, { exact: true }).count(), 0);
  await page.locator('#workspace').waitFor({ state: 'hidden' });
  const { value: stored } = await h.call('/api/host/history/workspace?id=' + id);
  assert.equal(stored.active, 'canvas-workshop');
  assert.ok(stored.apps.find(([plugin]) => plugin === 'canvas-workshop')[1].snapshot);
  const stopped = once(h.child, 'exit');
  h.child.stdin.end();
  await stopped;
  const restarted = await harness(t, {}, h.data);
  await page.goto(restarted.launch.url);
  await page.locator('#history').getByRole('button', { name: 'New chat', exact: true }).waitFor();
  await originalEntry.click();
  await page.getByRole('log').getByText(edit, { exact: true }).waitFor();
  await expandLayer(card, 'Presents');
  await card.getByRole('button', { name: 'Present Rectangle', exact: true }).first().waitFor();
  const background = await card.locator('canvas').evaluate(canvas => [...canvas.getContext('2d').getImageData(5, 5, 1, 1).data]);
  assert.deepEqual(background, [38, 55, 85, 255]);
});

test('the chat plugin picker opens Canvas Workshop and routes simulated create and edit prompts', { timeout: 45000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(h.launch.url);
  await page.getByRole('combobox', { name: 'AI connection' }).getByRole('option', { name: 'Simulated chat' }).waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Plugins & skills' }).click();
  assert.equal(await page.getByRole('checkbox', { name: 'Use this plugin in this chat', exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const message = page.getByRole('textbox', { name: 'Message' });
  const card = page.frameLocator('#app-container iframe');
  const picker = page.getByRole('listbox', { name: 'Plugins' });
  await message.fill('me@example');
  assert.equal(await picker.count(), 0);
  await message.fill('@');
  await picker.getByRole('option', { name: 'Canvas Workshop', selected: true }).waitFor();
  await message.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  await message.fill('@canvas');
  await picker.getByRole('option', { name: 'Canvas Workshop' }).waitFor();
  await message.press('ArrowDown');
  await message.press('Enter');
  assert.equal(await message.inputValue(), '@pannrum canvas-workshop ');
  await picker.waitFor({ state: 'hidden' });
  await message.press('End');
  await message.press('Escape');
  await message.pressSequentially('create a Christmas tree scene with presents under the tree');
  await message.press('Enter');
  await page.getByText('I opened the simulated Christmas tree scene', { exact: false }).waitFor();
  assert.equal(await page.getByText('Simulated · no API call', { exact: true }).count(), 1);
  await expandLayer(card, 'Presents');
  await card.getByRole('button', { name: 'Present Rectangle', exact: true }).first().waitFor();
  await card.getByText('800 × 520 px').waitFor();
  await message.fill('change @can the background to #263755');
  await message.evaluate(input => input.setSelectionRange(12, 12));
  await message.press('ArrowLeft');
  await picker.getByRole('option', { name: 'Canvas Workshop' }).click();
  assert.equal(await message.inputValue(), 'change @pannrum canvas-workshop the background to #263755');
  await message.press('Enter');
  await page.getByText('I changed the active picture’s background to #263755.').waitFor();
  const color = () => card.locator('canvas').evaluate(canvas => [...canvas.getContext('2d').getImageData(5, 5, 1, 1).data]);
  assert.deepEqual(await color(), [38, 55, 85, 255]);
  await card.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.deepEqual(await color(), [23, 45, 73, 255]);
  assert.deepEqual(errors, []);
});

test('wedding cake chat prompts create sensible layers, reorganize them and support manual moves', { timeout: 60000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  await page.goto(h.launch.url);
  const message = page.getByRole('textbox', { name: 'Message' });
  const card = page.frameLocator('#app-container iframe');
  const layer = name => card.getByRole('region', { name: 'Layer ' + name, exact: true });
  await message.fill('pannrum canvas-workshop create me a wedding cake');
  await message.press('Enter');
  await page.getByText('Created “Wedding Cake”', { exact: false }).waitFor();
  const plate = { name: 'Plate rim Ellipse', exact: true };
  const cake = { name: 'Cake base icing Rectangle', exact: true };
  const rose = { name: 'Rose Ellipse', exact: true };
  await showLayersPanel(card);
  await layer('Plate').getByRole('button', { name: /^Expand Plate/, expanded: false }).waitFor();
  assert.equal(await layer('Plate').getByRole('button', plate).count(), 0);
  for (const name of ['Plate', 'Cake', 'Decorations']) await expandLayer(card, name);
  await layer('Plate').getByRole('button', plate).waitFor();
  await layer('Cake').getByRole('button', cake).waitFor();
  await layer('Decorations').getByRole('button', rose).waitFor();
  await message.fill('add the plate to layer one, the cake to layer 2 and the rest to layer 3');
  await message.press('Enter');
  await page.getByText('I assigned the wedding cake objects to the requested layers.', { exact: true }).waitFor();
  await layer('Layer 1').getByRole('button', plate).waitFor();
  await layer('Layer 2').getByRole('button', cake).waitFor();
  await layer('Layer 3').getByRole('button', rose).click();
  const move = card.getByLabel('Move selection to layer');
  await move.selectOption({ label: 'New layer…' });
  await card.getByRole('dialog', { name: 'Move to New Layer' }).getByLabel('Layer name').fill('Flowers');
  await card.getByRole('button', { name: 'Save Layer', exact: true }).click();
  const moved = layer('Flowers').getByRole('button', rose);
  await moved.waitFor();
  assert.equal(await moved.getAttribute('aria-pressed'), 'true');
  await move.selectOption({ label: 'Layer 2' });
  await layer('Layer 2').getByRole('button', rose).waitFor();
});

test('the local bridge edits, saves, reopens and exports artwork offline in Edge', { timeout: 60000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, acceptDownloads: true });
  await context.route('**/*', route => /^(http:\/\/127\.0\.0\.1:|blob:|data:)/.test(route.request().url()) ? route.continue() : route.abort());
  await disableWorkspace(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(h.launch.url);
  await exerciseCanvas(page, { workspaceFiles: false });
  if (process.env.PANNRUM_TEST_SCREENSHOT)
    await page.screenshot({ path: process.env.PANNRUM_TEST_SCREENSHOT });
  await exercisePluginClose(page);
  assert.deepEqual(errors, []);
});

test('the object list and transform cursors keep overlapping objects independently editable', { timeout: 60000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, deviceScaleFactor: 2 });
  await page.goto(h.launch.url);
  await page.getByRole('button', { name: 'Canvas Workshop' }).click();
  const card = page.frameLocator('#app-container iframe');
  await card.getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.getByRole('button', { name: 'Full view', exact: true }).click();
  await page.getByRole('button', { name: 'Minimize composer', exact: true }).click();
  const back = makeLayer(Kind.Rectangle, { Name: 'Back', X: 140, Y: 150, Width: 210, Height: 160 });
  const front = makeLayer(Kind.Rectangle, { Name: 'Front', X: 250, Y: 180, Width: 140, Height: 100, Color: '#EC9355' });
  await card.getByLabel('Open artwork', { exact: true }).setInputFiles({ name: 'overlap.canvaswork', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...blank(560, 420), Layers: [back, front] })) });
  await card.locator('.document-name').filter({ hasText: /^overlap$/ }).waitFor();
  await expandLayer(card, 'Layer 1');
  const list = card.getByRole('list', { name: 'Object stacking order' });
  const rear = list.getByRole('button', { name: 'Back Rectangle', exact: true });
  const fore = list.getByRole('button', { name: 'Front Rectangle', exact: true });
  const canvas = card.locator('canvas[aria-label="Artwork canvas"]');
  await rear.click();
  const box = await canvas.boundingBox();
  const toScreen = (x, y) => [box.x + x * box.width / 560, box.y + y * box.height / 420];
  async function checkCursor(x, y, expected, offset = 0) {
    const [cx, cy] = toScreen(x, y);
    await page.mouse.move(cx, cy + offset);
    await canvas.and(card.locator('canvas[data-cursor="' + expected + '"]')).waitFor({ timeout: 5000 });
    const cursor = await canvas.evaluate(element => getComputedStyle(element).cursor);
    if (expected === 'rotate') assert.match(cursor, /^url\(.+\) 12 12, crosshair$/);
    else assert.equal(cursor, expected);
    return [cx, cy + offset];
  }
  await checkCursor(95, 95, 'default');
  await checkCursor(200, 200, 'move');
  await checkCursor(140, 150, 'nwse-resize');
  await checkCursor(245, 150, 'ns-resize');
  const [left, middle] = await checkCursor(140, 230, 'ew-resize');
  await page.mouse.down();
  await page.mouse.move(left - 24, middle, { steps: 6 });
  await page.mouse.up();
  const properties = card.getByRole('complementary', { name: 'Object properties' });
  const value = async name => Number(await properties.getByLabel(name, { exact: true }).inputValue());
  const x = await value('Left'), width = await value('Width');
  assert.ok(width > 210);
  assert.ok(Math.abs(x + width - 350) < .05, 'side resize kept the opposite side anchored');
  assert.equal(await value('Height'), 160);
  const [cornerX, cornerY] = await checkCursor(350, 310, 'nwse-resize');
  await page.keyboard.down('Control');
  await page.mouse.down();
  await page.mouse.move(cornerX + 28, cornerY + 20, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Control');
  const resizedWidth = await value('Width'), resizedHeight = await value('Height');
  assert.ok(resizedWidth > width);
  assert.ok(Math.abs(resizedWidth / resizedHeight - width / 160) < .001);
  assert.ok(Math.abs(await value('Left') + resizedWidth / 2 - (x + width / 2)) < .05);
  assert.ok(Math.abs(await value('Top') + resizedHeight / 2 - 230) < .05);
  await card.getByRole('button', { name: 'Undo', exact: true }).click();
  await checkCursor(x + width / 2, 150, 'rotate', -20);
  const [right, center] = toScreen(350, 230);
  await page.mouse.down();
  await page.mouse.move(right + 28, center, { steps: 6 });
  await page.mouse.up();
  assert.ok(Math.abs(await value('Angle (°)') - 90) < 3);
  await fore.click();
  assert.equal(await value('Left'), 250);
  assert.equal(await value('Width'), 140);
  assert.equal(await value('Angle (°)'), 0);
  await rear.dragTo(fore, { targetPosition: { x: 28, y: 3 } });
  assert.match((await list.getByRole('button').allTextContents())[0], /^Back/);
  await fore.click({ modifiers: ['Shift'] });
  const menu = card.getByRole('region', { name: 'Editing ribbon' });
  await menu.getByRole('tab', { name: 'Arrange', exact: true }).click();
  await menu.getByRole('button', { name: 'Group selection', exact: true }).click();
  await rear.click({ modifiers: ['Alt'] });
  assert.equal(await rear.getAttribute('aria-pressed'), 'true');
  assert.equal(await fore.getAttribute('aria-pressed'), 'false');
  await rear.click();
  assert.equal(await fore.getAttribute('aria-pressed'), 'true');
});

test('Select draws a marquee and the floating toolbar groups the moved objects', { timeout: 30000 }, async t => {
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1340, height: 820 }, acceptDownloads: true });
  page.setDefaultTimeout(5000);
  const html = await fs.readFile('dist/card.html', 'utf8');
  await page.route('http://localhost/workshop', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('http://localhost/workshop');
  const project = { ...blank(560, 400), Layers: [
    makeLayer(Kind.Rectangle, { Name: 'Left', X: 90, Y: 90, Width: 110, Height: 95 }),
    makeLayer(Kind.Ellipse, { Name: 'Right', X: 255, Y: 120, Width: 100, Height: 85 }),
    makeLayer(Kind.Star, { Name: 'Outside', X: 430, Y: 290, Width: 50, Height: 50 }),
  ] };
  await page.getByLabel('Open artwork', { exact: true }).setInputFiles({
    name: 'marquee.canvaswork', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await page.locator('.document-name').filter({ hasText: 'marquee' }).waitFor();
  const canvas = page.getByLabel('Artwork canvas', { exact: true });
  const drag = async (x1, y1, x2, y2) => {
    const box = await canvas.boundingBox();
    const point = (x, y) => [box.x + x * box.width / 560, box.y + y * box.height / 400];
    await page.mouse.move(...point(x1, y1));
    await page.mouse.down();
    await page.mouse.move(...point(x2, y2), { steps: 6 });
    await page.mouse.up();
  };
  // The marquee starts in the stage margin outside the artwork.
  await drag(-12, 55, 386, 234);
  await page.getByText('Selected 2 objects.', { exact: true }).waitFor();
  const actions = page.getByRole('group', { name: 'Selection actions', exact: true });
  await actions.waitFor({ state: 'hidden' });
  await drag(132, 131, 172, 153);
  const group = actions.getByRole('button', { name: 'Group', exact: true });
  await group.waitFor();
  await group.click();
  await actions.getByRole('button', { name: 'Ungroup', exact: true }).waitFor();

  const pending = page.waitForEvent('download');
  await fileCommand(page, 'Download project');
  const saved = parseProject(JSON.parse(await fs.readFile(await (await pending).path(), 'utf8')));
  const [left, right, outside] = saved.Layers;
  assert.ok(left.Group && left.Group === right.Group);
  assert.equal(outside.Group, null);
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1.5, `${actual} is near ${expected}`);
  close(left.X, 130); close(left.Y, 112);
  close(right.X, 295); close(right.Y, 142);
  assert.equal(outside.X, 430);
});

test('named layers preserve stacking, visibility and locks across save and reopen', { timeout: 60000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, acceptDownloads: true });
  await disableWorkspace(page);
  await page.goto(h.launch.url);
  await page.getByRole('button', { name: 'Canvas Workshop', exact: true }).click();
  const card = page.frameLocator('#app-container iframe');
  await card.getByRole('button', { name: 'Full screen', exact: true }).click();
  const open = card.getByLabel('Open artwork', { exact: true });
  await open.setInputFiles({ name: 'old-picture.canvaswork', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    Width: 400, Height: 300, Background: '#FFFFFF',
    Layers: [
      makeLayer(Kind.Rectangle, { Name: 'Paper', X: 40, Y: 40, Width: 220, Height: 220, Color: '#FF0000' }),
      makeLayer(Kind.Rectangle, { Name: 'Badge', X: 80, Y: 80, Width: 170, Height: 140, Color: '#0000FF' }),
      makeLayer(Kind.Rectangle, { Name: 'Mark', X: 135, Y: 135, Width: 30, Height: 35, Color: '#00FF00' })
    ]
  })) });
  const base = card.getByRole('region', { name: 'Layer Layer 1', exact: true });
  await card.locator('.document-name').filter({ hasText: /^old-picture$/ }).waitFor();
  await showLayersPanel(card);
  const expand = base.getByRole('button', { name: /^Expand Layer 1/, expanded: false });
  await expand.waitFor();
  await base.getByRole('button', { name: 'Layer 1', exact: true }).click();
  assert.equal(await base.getByRole('button', { name: 'Paper Rectangle' }).count(), 0);
  await expand.press('Enter');
  await base.getByRole('button', { name: 'Paper Rectangle' }).waitFor();
  await base.getByRole('button', { name: /^Collapse Layer 1/, expanded: true }).click();
  assert.equal(await base.getByRole('button', { name: 'Paper Rectangle' }).count(), 0);
  await expandLayer(card, 'Layer 1');
  await base.getByRole('button', { name: 'Actions for Layer 1' }).click();
  await base.getByRole('button', { name: 'Rename Layer', exact: true }).click();
  await card.getByLabel('Layer name').fill('Paper');
  await card.getByRole('button', { name: 'Save Layer', exact: true }).click();
  const paper = card.getByRole('region', { name: 'Layer Paper', exact: true });
  await card.getByRole('button', { name: 'New Layer', exact: true }).click();
  await card.getByLabel('Layer name').fill('Artwork');
  await card.getByRole('button', { name: 'Save Layer', exact: true }).click();
  const artwork = card.getByRole('region', { name: 'Layer Artwork', exact: true });
  await artwork.getByRole('button', { name: /^Expand Artwork/, expanded: false }).waitFor();
  await paper.getByRole('button', { name: 'Badge Rectangle' }).click();
  await paper.getByRole('button', { name: 'Mark Rectangle' }).click({ modifiers: ['Shift'] });
  await card.getByLabel('Move selection to layer').selectOption({ label: 'Artwork' });
  const badge = artwork.getByRole('button', { name: 'Badge Rectangle', exact: true });
  const mark = artwork.getByRole('button', { name: 'Mark Rectangle', exact: true });
  await badge.click();
  assert.equal(await mark.getAttribute('aria-pressed'), 'false');
  await paper.getByRole('button', { name: /^Collapse Paper/, expanded: true }).click();
  await mark.dragTo(paper.getByRole('button', { name: 'Paper', exact: true }));
  await paper.getByRole('button', { name: 'Mark Rectangle', exact: true }).waitFor();
  await card.getByRole('button', { name: 'Undo', exact: true }).click();
  await mark.waitFor();
  const canvas = card.locator('canvas[aria-label="Artwork canvas"]');
  async function expectPixel(x, y, rgb) {
    await canvas.evaluate(async (element, { x, y, rgb }) => {
      const ctx = element.getContext('2d');
      for (let i = 0; i < 30; i++) {
        const actual = [...ctx.getImageData(Math.floor(element.width * x / 400), Math.floor(element.height * y / 300), 1, 1).data].slice(0, 3);
        if (actual.every((value, index) => value === rgb[index])) return;
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      throw Error('The expected layer colour did not render.');
    }, { x, y, rgb });
  }
  await artwork.getByRole('button', { name: 'Artwork', exact: true }).click();
  await artwork.getByRole('button', { name: /^Collapse Artwork/, expanded: true }).click();
  assert.equal(await mark.count(), 0);
  await expectPixel(100, 105, [0, 0, 255]);
  await expectPixel(150, 150, [0, 255, 0]);
  await expandLayer(card, 'Artwork');
  await artwork.getByRole('button', { name: 'Hide Artwork' }).click();
  await expectPixel(100, 105, [255, 0, 0]);
  await expectPixel(150, 150, [255, 0, 0]);
  assert.equal(await mark.isEnabled(), false);
  await artwork.getByRole('button', { name: 'Show Artwork' }).click();
  await expectPixel(100, 105, [0, 0, 255]);
  await artwork.getByRole('button', { name: 'Actions for Artwork' }).click();
  await artwork.getByRole('button', { name: 'Lower Layer', exact: true }).click();
  await expectPixel(150, 150, [255, 0, 0]);
  await card.getByRole('button', { name: 'Undo', exact: true }).click();
  await expectPixel(150, 150, [0, 255, 0]);
  await mark.click();
  await artwork.getByRole('button', { name: 'Lock Artwork' }).click();
  assert.equal(await mark.isEnabled(), false);
  assert.equal(await mark.getAttribute('aria-pressed'), 'false');
  await canvas.press('Delete');
  await mark.waitFor();
  await expectPixel(150, 150, [0, 255, 0]);
  await paper.getByRole('button', { name: 'Paper Rectangle' }).click();
  await paper.getByRole('button', { name: 'Hide Paper' }).click();
  const fileMenu = card.getByRole('region', { name: 'Editing ribbon' });
  await fileMenu.getByRole('tab', { name: 'File', exact: true }).click();
  assert.equal(await fileMenu.getByRole('button', { name: /scan/i }).count(), 0);
  const pending = page.waitForEvent('download');
  await fileMenu.getByRole('button', { name: 'Download project', exact: true }).click();
  const file = await pending;
  const bytes = await fs.readFile(await file.path());
  const saved = JSON.parse(bytes);
  assert.deepEqual(saved.NamedLayers.map(({ Name, Visible, Locked }) => [Name, Visible, Locked]),
    [['Paper', false, false], ['Artwork', true, true]]);
  assert.deepEqual(saved.Layers.map(item => item.LayerId), [saved.NamedLayers[0].Id, saved.NamedLayers[1].Id, saved.NamedLayers[1].Id]);
  await open.setInputFiles({ name: 'named-layers.canvaswork', mimeType: 'application/json', buffer: bytes });
  await card.getByText('Opened named-layers.canvaswork.').waitFor();
  await artwork.getByRole('button', { name: 'Unlock Artwork', exact: true }).waitFor();
  await paper.getByRole('button', { name: 'Show Paper', exact: true }).waitFor();
  assert.equal(await artwork.getByRole('button', { name: /^Expand Artwork/, expanded: false }).count(), 1);
  assert.equal(await paper.getByRole('button', { name: /^Expand Paper/, expanded: false }).count(), 1);
  await fileCommand(card, 'Export image');
  const exportDialog = card.getByRole('dialog', { name: 'Export image', exact: true });
  const exporting = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
  const png = await fs.readFile(await (await exporting).path());
  const colours = await page.evaluate(async data => {
    const binary = Uint8Array.from(atob(data), character => character.charCodeAt(0));
    const image = await createImageBitmap(new Blob([binary], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    image.close();
    return [[60, 60], [150, 150]].map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
  }, png.toString('base64'));
  assert.deepEqual(colours, [[255, 255, 255, 255], [0, 255, 0, 255]]);
});

test('File examples open independent SVG projects and export an animated GIF', { timeout: 60000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, acceptDownloads: true });
  await context.route('**/*', route => /^(http:\/\/127\.0\.0\.1:|blob:|data:)/.test(route.request().url()) ? route.continue() : route.abort());
  await disableWorkspace(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(h.launch.url);
  await page.getByRole('button', { name: 'Canvas Workshop' }).click();
  const card = page.frameLocator('#app-container iframe');
  const ribbon = card.getByRole('region', { name: 'Editing ribbon' });
  const main = ribbon;
  const tab = name => ribbon.getByRole('tab', { name, exact: true });
  const headings = ['File','Home','Insert','Draw','Text','Design','Format','Picture','Effects','Arrange','Publish','View','Help'];
  await tab('Home').waitFor();
  await ribbon.getByRole('button', { name: 'Expand ribbon', exact: true }).click();
  assert.deepEqual(await ribbon.getByRole('tab').allTextContents(), headings);
  let commandCount = 0;
  const iconOwners = new Map();
  const sameAction = new Map([['Print Reprints', 'Print and reprints']]);
  for (const name of headings) {
    await tab(name).click();
    const panel = ribbon.getByRole('tabpanel', { name, exact: true });
    await panel.waitFor();
    const buttons = panel.locator('.ribbon-command');
    const rows = await buttons.count();
    assert.ok(rows > 0, name + ' has a populated ribbon panel');
    assert.equal(await buttons.locator('svg').count(), rows, name + ' has icons for every command');
    for (const command of await buttons.evaluateAll(items => items.map(button => ({
      label: button.getAttribute('aria-label'),
      paths: [...button.querySelectorAll('svg path')].map(path => path.getAttribute('d')).join(' '),
    })))) {
      const action = sameAction.get(command.label) ?? command.label;
      assert.ok(command.paths, `${action} has a drawn icon`);
      assert.equal(iconOwners.get(command.paths) ?? action, action, `Ribbon icon reused by ${action}`);
      iconOwners.set(command.paths, action);
    }
    commandCount += rows;
    if (name === 'File') await panel.getByRole('button', { name: 'Back to drawing' }).click();
  }
  assert.ok(commandCount >= 120);
  await tab('Insert').click();
  await ribbon.getByRole('button', { name: 'Shapes', exact: true }).click();
  const shapeGallery = card.getByRole('dialog', { name: 'Shapes', exact: true });
  const shapeButtons = shapeGallery.getByRole('button', { name: /^Insert / });
  assert.deepEqual(await shapeButtons.allTextContents(), [
    'Insert rectangle', 'Insert ellipse', 'Insert triangle', 'Insert star', 'Insert arrow', 'Insert diamond',
    'Insert callout', 'Insert banner', 'Insert hexagon', 'Insert chevron', 'Insert trapezoid', 'Insert pentagon'
  ]);
  const silhouettes = await shapeButtons.locator('svg path').evaluateAll(paths => paths.map(path => path.getAttribute('d')));
  assert.equal(new Set(silhouettes).size, 12);
  assert.ok(silhouettes.every(path => path.endsWith('Z')));
  if (process.env.PANNRUM_SHAPES_SCREENSHOT)
    await shapeGallery.screenshot({ path: process.env.PANNRUM_SHAPES_SCREENSHOT });
  await shapeGallery.getByRole('button', { name: 'Insert star', exact: true }).click();
  await dragInsertedShape(page, card);
  await card.getByText('1 object', { exact: true }).waitFor();
  await card.getByRole('button', { name: 'Undo', exact: true }).click();
  await card.getByText('0 objects', { exact: true }).waitFor();
  await tab('Home').click();
  const home = ribbon.getByRole('tabpanel', { name: 'Home', exact: true });
  const copy = home.getByRole('button', { name: 'Copy objects', exact: true });
  assert.equal(await copy.textContent(), 'Copy');
  assert.equal(await copy.evaluate(button => getComputedStyle(button).flexDirection), 'column');
  const cut = home.getByRole('button', { name: 'Cut objects', exact: true });
  assert.equal(await cut.textContent(), '');
  assert.match(await cut.getAttribute('title'), /^Cut objects/);
  await tab('Draw').click();
  const draw = ribbon.getByRole('tabpanel', { name: 'Draw', exact: true });
  assert.equal(await draw.getByRole('button', { name: /^(Draw|Paint) Tools$/ }).count(), 0);
  const line = draw.getByRole('button', { name: 'Line', exact: true });
  assert.equal(await line.textContent(), '');
  await line.click();
  assert.equal(await line.getAttribute('aria-pressed'), 'true');
  await draw.getByRole('button', { name: 'More Shapes', exact: true }).click();
  const moreShapes = card.getByRole('dialog', { name: 'More Shapes' });
  await moreShapes.getByRole('button', { name: 'Triangle', exact: true }).waitFor();
  assert.equal(await moreShapes.getByRole('button', { name: /^(Rectangle|Ellipse)$/ }).count(), 0);
  await moreShapes.getByRole('button', { name: 'Close', exact: true }).click();
  await tab('Picture').dblclick();
  await ribbon.getByRole('tabpanel', { name: 'Picture' }).waitFor({ state: 'hidden' });
  await tab('Picture').click();
  await ribbon.getByRole('tabpanel', { name: 'Picture' }).waitFor();
  await tab('Picture').press('Escape');
  await ribbon.getByRole('tabpanel', { name: 'Picture' }).waitFor({ state: 'hidden' });
  await tab('Picture').press('Control+F1');
  await ribbon.getByRole('tabpanel', { name: 'Picture' }).waitFor();
  await tab('Picture').press('ArrowLeft');
  await ribbon.getByRole('tabpanel', { name: 'Format' }).waitFor();
  const slider = card.getByRole('slider', { name: 'Zoom percent' });
  await slider.fill('100');
  assert.equal(await card.getByRole('spinbutton', { name: 'Exact zoom percent' }).inputValue(), '100');
  await card.getByRole('group', { name: 'Document zoom' }).getByRole('button', { name: 'Zoom in' }).click();
  assert.equal(await slider.inputValue(), '110');
  await card.getByRole('button', { name: 'Fit drawing', exact: true }).click();
  await tab('Picture').click();
  await ribbon.getByRole('button', { name: 'Canvas size and crop', exact: true }).click();
  const ribbonDialog = card.getByRole('dialog', { name: 'Canvas size and crop' });
  await ribbonDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await tab('Text').click();
  await ribbon.getByRole('button', { name: 'Insert text', exact: true }).click();
  await card.getByLabel('Font family', { exact: true }).waitFor();
  await main.getByRole('button', { name: 'Designer Text', exact: true }).click();
  const gallery = card.getByRole('dialog', { name: 'Designer Text' });
  await gallery.locator('.catalog-grid button').first().click();
  await gallery.waitFor({ state: 'hidden' });
  assert.ok(await card.getByLabel('Font family', { exact: true }).inputValue());
  const view = tab('View');
  await view.click();
  await main.getByRole('button', { name: 'Pan and Zoom', exact: true }).click();
  const navigator = card.getByRole('group', { name: 'Pan and zoom navigator' });
  await navigator.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await navigator.getByRole('button', { name: 'Fit artwork', exact: true }).click();
  await navigator.getByRole('button', { name: 'Close navigator' }).click();
  await view.click();
  await main.getByRole('button', { name: 'Hide scratch area', exact: true }).click();
  async function example(name) {
    await card.getByRole('tab', { name: 'File', exact: true }).click();
    await card.getByRole('button', { name: 'Examples', exact: true }).click();
    const catalog = card.getByRole('dialog', { name: 'Examples', exact: true });
    assert.equal(await catalog.locator('.picture-preview').count(), 7);
    await catalog.getByRole('button', { name, exact: true }).click();
    await expandLayer(card, 'Layer 1');
  }
  await example('Coastal Field Day');
  const coast = card.getByRole('button', { name: 'Coast Image', exact: true });
  await coast.click();
  await tab('Picture').click();
  await ribbon.getByRole('button', { name: 'Remove Dust', exact: true }).click();
  assert.equal(await card.locator('[data-section="repair"] select').inputValue({ timeout: 5000 }), 'dust');
  const data = await card.locator('canvas').evaluate(async canvas => {
    const context = canvas.getContext('2d');
    const point = () => Array.from(context.getImageData(Math.floor(canvas.width * .4), Math.floor(canvas.height * .24), 1, 1).data);
    for (let i = 0; i < 40; i++) {
      const sample = point();
      if (sample[2] > sample[0]) return sample;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return point();
  });
  assert.ok(data[2] > data[0], 'SVG coast art renders to the canvas');
  await tab('View').click();
  await card.getByRole('button', { name: 'Background and guides', exact: true }).click();
  await card.getByLabel('Vertical guides (px)').fill('70, 120');
  await card.getByRole('dialog').getByRole('button', { name: 'Apply', exact: true }).click();
  await card.getByRole('dialog').waitFor({ state: 'hidden' });
  await tab('Insert').click();
  await main.getByRole('button', { name: 'Shapes', exact: true }).click();
  await card.getByRole('dialog', { name: 'Shapes', exact: true }).getByRole('button', { name: 'Insert diamond', exact: true }).click();
  await dragInsertedShape(page, card);
  await example('Coastal Motion Study');
  await card.getByRole('button', { name: 'coastal-field-day •', exact: true }).click();
  await card.getByRole('button', { name: 'Diamond Diamond', exact: true }).waitFor();
  await card.getByRole('button', { name: 'coastal-motion-study', exact: true }).click();
  await fileCommand(card, 'Export image');
  const dialog = card.getByRole('dialog');
  await dialog.getByLabel('Format').selectOption('gif');
  await dialog.getByLabel('Output width').fill('96');
  await dialog.getByLabel('Output height').fill('57');
  await dialog.getByLabel('Duration (seconds)').fill('1');
  await dialog.getByLabel('Frames per second').fill('4');
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export' }).click();
  const file = await pending;
  const bytes = await fs.readFile(await file.path());
  assert.equal(bytes.toString('ascii', 0, 6), 'GIF89a');
  const result = await page.evaluate(async encoded => {
    const data = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
    const decoder = new ImageDecoder({ type: 'image/gif', data });
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    const first = await decoder.decode({ frameIndex: 0 });
    const last = await decoder.decode({ frameIndex: track.frameCount - 1 });
    const dimensions = [first.image.displayWidth, last.image.displayHeight];
    first.image.close(); last.image.close(); decoder.close();
    return { frameCount: track.frameCount, dimensions };
  }, bytes.toString('base64'));
  assert.deepEqual(result, { frameCount: 4, dimensions: [96, 57] });
  await tab('Publish').click();
  await ribbon.getByRole('button', { name: 'Preview in Browser', exact: true }).click();
  const preview = card.getByRole('dialog', { name: 'Output preview' });
  await preview.frameLocator('iframe').getByRole('img').waitFor({ timeout: 5000 });
  await preview.getByRole('button', { name: 'Close', exact: true }).click();

  // Web import belongs to the workspace-enabled file commands.
  await context.unroute('**/api/host/file-workspaces');
  await page.reload();
  await page.getByRole('button', { name: 'Canvas Workshop', exact: true }).click();
  await main.getByRole('tab', { name: 'File', exact: true }).click();
  await main.getByRole('button', { name: 'Open from Web', exact: true }).click();
  const web = card.getByRole('dialog', { name: 'Open from Web' });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="blue"/></svg>';
  await web.getByLabel('Saved web page').setInputFiles({ name: 'saved.html', mimeType: 'text/html',
    buffer: Buffer.from('<img alt="Blue square" src="data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') + '">') });
  await web.getByRole('button', { name: 'Blue square', exact: true }).click();
  await card.locator('.document-name').filter({ hasText: /^web-image$/ }).waitFor();
  assert.deepEqual(errors, []);
});

test('the side panels collapse independently and leave room for the drawing at narrow widths', { timeout: 45000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  await page.goto(h.launch.url);
  await page.getByRole('button', { name: 'Canvas Workshop', exact: true }).click();
  const card = page.frameLocator('#app-container iframe');
  const layers = card.getByRole('complementary', { name: 'Layers', exact: true });
  const properties = card.getByRole('complementary', { name: 'Object properties', exact: true });
  const stage = card.getByRole('region', { name: 'Artwork viewport' });
  const toggle = (name, expanded) => card.getByRole('button', { name: (expanded ? 'Collapse ' : 'Expand ') + name + ' panel', exact: true });
  await layers.waitFor();
  await properties.waitFor();
  const width = (await stage.boundingBox()).width;
  await toggle('Layers', true).press('Enter');
  await layers.waitFor({ state: 'hidden' });
  assert.equal(await properties.isVisible(), true);
  assert.ok((await stage.boundingBox()).width > width);
  await toggle('Properties', true).click();
  await properties.waitFor({ state: 'hidden' });
  await toggle('Layers', false).click();
  await layers.waitFor();
  assert.equal(await properties.isVisible(), false);

  await page.setViewportSize({ width: 920, height: 940 });
  await card.getByRole('group', { name: 'Editor panels' }).waitFor();
  assert.equal(await layers.isVisible(), false);
  assert.equal(await properties.isVisible(), false);
  const narrowWidth = (await stage.boundingBox()).width;
  await toggle('Layers', false).click();
  await layers.waitFor();
  assert.ok((await stage.boundingBox()).width < narrowWidth);
  await layers.getByRole('button', { name: 'Add shape', exact: true }).click();
  await layers.getByRole('button', { name: 'Insert rectangle', exact: true }).click();
  await dragInsertedShape(page, card);
  const ribbon = card.getByRole('region', { name: 'Editing ribbon' });
  await ribbon.getByRole('tab', { name: 'Format', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Two-Color Gradient', exact: true }).click();
  await properties.getByRole('button', { name: 'Second colour', exact: true }).waitFor();
  assert.equal(await layers.isVisible(), false);
  await toggle('Properties', true).click();
  await properties.waitFor({ state: 'hidden' });
  assert.equal((await stage.boundingBox()).width, narrowWidth);
  await card.getByRole('button', { name: 'Fit drawing', exact: true }).press('F9');
  await layers.waitFor();

  await page.setViewportSize({ width: 1440, height: 940 });
  await toggle('Layers', true).waitFor();
  assert.equal(await properties.isVisible(), false);
});

test('the shared colour chooser edits canvas, brush, object, photo and effect colours', { timeout: 60000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  await page.goto(h.launch.url);
  await page.getByRole('button', { name: 'Canvas Workshop', exact: true }).click();
  const card = page.frameLocator('#app-container iframe');
  const ribbon = card.getByRole('region', { name: 'Editing ribbon' });
  const tab = name => ribbon.getByRole('tab', { name, exact: true });
  const layer = card.getByRole('region', { name: 'Layer Layer 1', exact: true });
  const properties = card.getByRole('complementary', { name: 'Object properties' });
  const choose = async (label, value, options = {}) => {
    const button = card.getByRole('button', { name: label, exact: true });
    await button.click();
    const dialog = card.getByRole('dialog', { name: label, exact: true });
    const hex = dialog.getByRole('textbox', { name: 'Hex colour' });
    if (options.swatch) await dialog.getByRole('button', { name: 'Use ' + value, exact: true }).click();
    else if (value) await hex.fill(value);
    if (options.opacity) await dialog.getByRole('spinbutton', { name: 'Opacity (%)', exact: true }).fill(options.opacity);
    if (options.cancel) await hex.press('Escape');
    else await dialog.getByRole('button', { name: value ? 'Apply colour' : 'None', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    return button;
  };
  await card.getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.getByRole('button', { name: 'Full view', exact: true }).click();
  await page.getByRole('button', { name: 'Minimize composer', exact: true }).click();

  await tab('View').click();
  await ribbon.getByRole('button', { name: 'Preferences', exact: true }).click();
  await choose('Default background colour', '#FDE047', { swatch: true });
  await card.getByRole('dialog', { name: 'Preferences', exact: true }).getByRole('button', { name: 'Apply', exact: true }).click();
  await fileCommand(card, 'New canvas');
  const newCanvas = card.getByRole('dialog', { name: 'New canvas', exact: true });
  assert.equal(await newCanvas.getByRole('button', { name: 'Background colour', exact: true }).textContent(), '#FDE047');
  const background = await choose('Background colour', '#ABCDEF', { cancel: true });
  assert.equal(await background.textContent(), '#FDE047');
  await choose('Background colour', '#F8FAFC');
  await newCanvas.getByRole('button', { name: 'Apply', exact: true }).click();
  await tab('View').click();
  await ribbon.getByRole('button', { name: 'Background and guides', exact: true }).click();
  await choose('Background colour', '#E5E7EB');
  await card.getByRole('dialog', { name: 'Background and guides', exact: true }).getByRole('button', { name: 'Apply', exact: true }).click();

  const add = card.getByRole('group', { name: 'Add artwork' });
  await add.getByRole('button', { name: 'Add shape', exact: true }).click();
  await add.getByRole('button', { name: 'Insert rectangle', exact: true }).click();
  await dragInsertedShape(page, card);
  await choose('Colour', '#112233', { opacity: '50' });
  await properties.getByText('Gradient and outline', { exact: true }).click();
  await choose('Second colour', '#445566');
  await choose('Middle colour', '#778899');
  await choose('Middle colour', null);
  await choose('Outline colour', '#ABCDEF');
  await properties.getByText('Drop shadow', { exact: true }).click();
  await choose('Shadow colour', '#40335577');
  await properties.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await properties.getByText('Effects stack', { exact: true }).click();
  await choose('Effect colour', '#123456');
  await properties.getByRole('button', { name: 'Lock effect', exact: true }).click();

  await tab('Draw').click();
  await choose('Brush colour', '#2563EB', { swatch: true });
  await ribbon.getByRole('button', { name: 'Line', exact: true }).click();
  const canvas = await card.locator('canvas[aria-label="Artwork canvas"]').boundingBox();
  await page.mouse.move(canvas.x + canvas.width * .1, canvas.y + canvas.height * .1);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width * .24, canvas.y + canvas.height * .2, { steps: 3 });
  await page.mouse.up();
  await layer.getByRole('button', { name: 'Line Stroke', exact: true }).waitFor();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="white"/></svg>';
  await card.getByLabel('Add photo from file').setInputFiles({ name: 'colour-test.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  await layer.getByRole('button', { name: 'colour-test Image', exact: true }).click();
  await properties.getByText('Photo adjustments', { exact: true }).click();
  await choose('Colorize colour', '#DC2626', { swatch: true });
  await properties.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await card.getByText('Updated colour-test.', { exact: true }).waitFor();

  const pending = page.waitForEvent('download');
  await fileCommand(card, 'Download project');
  const file = await pending;
  const project = parseProject(JSON.parse(await fs.readFile(await file.path(), 'utf8')));
  const [rectangle, line, photo] = project.Layers;
  assert.equal(project.Background, '#E5E7EB');
  assert.equal(rectangle.Color, '#80112233');
  assert.equal(rectangle.Appearance.GradientColor, '#445566');
  assert.equal(rectangle.Appearance.GradientMiddle, null);
  assert.equal(rectangle.Appearance.OutlineColor, '#ABCDEF');
  assert.equal(rectangle.Appearance.ShadowColor, '#40335577');
  assert.equal(rectangle.Effects[0].Color, '#123456');
  assert.equal(line.Color, '#2563EB');
  assert.equal(photo.Photo.Colorize, '#DC2626');
});

test('the packaged Tauri window is decorated and opens and edits the embedded card', { skip: !process.env.PANNRUM_NATIVE_CDP, timeout: 90_000 }, async () => {
  const endpoint = process.env.PANNRUM_NATIVE_CDP;
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    ready = await fetch(endpoint + '/json/version').then(r => r.ok).catch(() => false);
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(ready, 'The native WebView debug port did not open.');
  const browser = await chromium.connectOverCDP(endpoint);
  try {
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? await context.waitForEvent('page');
    await page.waitForURL(/127\.0\.0\.1/);
    await context.route('**/*', route => /^(http:\/\/127\.0\.0\.1:|blob:|data:)/.test(route.request().url()) ? route.continue() : route.abort());
    assert.equal(await page.evaluate(() => window.__TAURI__.window.getCurrentWindow().isDecorated()), true);
    assert.equal(await page.getByRole('button', { name: 'Close Pannrum' }).count(), 0);
    await exerciseCanvas(page, { downloads: false });
    if (process.env.PANNRUM_TEST_SCREENSHOT)
      await page.screenshot({ path: process.env.PANNRUM_TEST_SCREENSHOT });
    await exercisePluginClose(page);
  } finally { await browser.close(); }
});
