import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { harness } from './harness.mjs';
import { parseProject } from '../../src/workshop/model.mjs';

test('the bundled plugin exposes the fingerprinted Canvas Workshop', async t => {
  const h = await harness(t);
  const { response, value } = await h.call('/api/host/plugin/open', { id: 'canvas-workshop' });
  assert.equal(response.status, 200, JSON.stringify(value));
  const resource = value.resource.contents[0];
  const revision = value.result.structuredContent.revision;
  assert.match(resource.uri, new RegExp(revision + '\\.html$'));
  assert.ok(resource.text.includes('data-card-revision="' + revision + '"'));
  assert.equal(resource.text, await fs.readFile('dist/card.html', 'utf8'));
});

export async function exerciseCanvas(page, { downloads = true } = {}) {
  await page.getByRole('button', { name: 'Canvas Workshop' }).click();
  const card = page.frameLocator('#app-container iframe');
  await card.getByRole('heading', { name: 'Canvas Workshop' }).waitFor();
  assert.match(await card.locator('html').getAttribute('data-card-revision'), /^[a-f0-9]{16}$/);
  const toolbar = card.getByRole('group', { name: 'Canvas tools' });
  for (const name of ['Move', 'Brush', 'Line', 'Region', 'Pan', 'Curve', 'Freeform', 'Arrow', 'Rectangle', 'Ellipse', 'Draw AutoShapes', 'More tools']) {
    const control = toolbar.getByRole('button', { name, exact: true });
    assert.equal((await control.textContent()).trim(), '', name + ' uses an icon as its visible label');
    const icon = await control.locator('svg').boundingBox();
    assert.ok(icon?.width >= 20 && icon.height >= 20, name + ' renders its icon at toolbar size');
  }
  const more = toolbar.getByRole('button', { name: 'More tools', exact: true });
  await more.click();
  const toolMenu = toolbar.getByLabel('More tools commands', { exact: true });
  for (const name of ['Edit path nodes', 'Photo Stamps', 'Artistic Brushes'])
    await toolMenu.getByRole('button', { name, exact: true }).locator('svg').waitFor({ timeout: 5000 });
  await more.press('Escape');
  for (const [group, count] of [['File and output tools', 9], ['Editing tools', 4], ['History', 2], ['Object tools', 4]])
    assert.equal(await card.getByRole('group', { name: group }).locator('button > svg').count(), count);
  const lineIcon = toolbar.getByRole('button', { name: 'Line', exact: true }).locator('svg');
  assert.equal(await lineIcon.evaluate(svg => new Set([...svg.querySelectorAll('path')]
    .map(path => getComputedStyle(path).stroke)).size), 1);
  await card.getByRole('button', { name: 'Full screen' }).click();
  await card.getByRole('button', { name: 'Exit full screen' }).waitFor();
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
  const mainMenu = card.getByRole('navigation', { name: 'Main menu' });
  await mainMenu.getByRole('button', { name: 'View', exact: true }).click();
  await mainMenu.getByRole('button', { name: 'Customize Toolbars', exact: true }).click();
  const customization = card.getByRole('dialog', { name: 'Customize Toolbars' });
  await customization.getByRole('checkbox', { name: 'Formatting toolbar' }).check();
  await customization.getByRole('button', { name: 'Close', exact: true }).click();
  const formatting = card.getByRole('group', { name: 'Formatting toolbar' });
  await card.getByRole('button', { name: 'Title Text', exact: true }).click();
  const bold = formatting.getByRole('button', { name: 'Bold', exact: true });
  const beforeBold = await bold.getAttribute('aria-pressed');
  await bold.click();
  assert.notEqual(await bold.getAttribute('aria-pressed'), beforeBold);
  await card.getByRole('button', { name: 'Undo', exact: true }).click();
  await card.getByRole('button', { name: 'Format Painter', exact: true }).click();
  const artwork = await card.locator('canvas').boundingBox();
  await page.mouse.click(artwork.x + artwork.width * .71, artwork.y + artwork.height * .28);
  await card.getByText('Applied formatting to Sun.').waitFor({ timeout: 5000 });
  await card.getByRole('button', { name: 'Undo', exact: true }).click();
  await card.getByRole('combobox', { name: 'Add shape' }).selectOption({ label: 'Star' });
  await card.getByRole('button', { name: 'Star Star' }).waitFor();
  await card.getByRole('textbox', { name: 'Name', exact: true }).fill('North star');
  await card.getByRole('button', { name: 'Apply changes' }).click();
  await card.getByRole('button', { name: 'North star Star' }).waitFor();
  await card.getByRole('button', { name: 'Undo' }).click();
  await card.getByRole('button', { name: 'Star Star', exact: true }).waitFor();
  await card.getByRole('button', { name: 'Redo' }).click();
  await card.getByRole('button', { name: 'North star Star' }).waitFor();
  await card.getByRole('button', { name: 'Line', exact: true }).click();
  assert.equal(await toolbar.getByRole('button', { name: 'Line', exact: true }).getAttribute('aria-pressed'), 'true');
  await draw(.5, 1 / 3, .61, .39);
  await card.getByRole('button', { name: 'Line Stroke' }).waitFor();
  await card.getByRole('button', { name: 'Canvas size and crop' }).click();
  const dialog = card.getByRole('dialog');
  await dialog.getByRole('spinbutton', { name: 'Width (px)' }).fill('960');
  await dialog.getByRole('spinbutton', { name: 'Crop left (px)' }).fill('20');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await card.getByText('960 × 700 px').waitFor();
  if (downloads) {
    await card.getByRole('button', { name: 'Save', exact: true }).click();
    const pending = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Save' }).click();
    const file = await pending;
    assert.equal(file.suggestedFilename(), 'after-the-rain.canvaswork');
    const project = parseProject(JSON.parse(await fs.readFile(await file.path(), 'utf8')));
    assert.equal(project.Width, 960);
    assert.equal(project.Layers.length, 10);
    assert.equal(project.Layers[0].X, 20);
    assert.equal(project.Layers.at(-2).Name, 'North star');
    await card.getByLabel('Open artwork').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
    await card.getByText('Opened after-the-rain.canvaswork.').waitFor();
    const exported = {};
    for (const [format, extension, magic] of [['PNG', 'png', '89504e47'], ['JPEG', 'jpg', 'ffd8'], ['BMP', 'bmp', '424d'], ['TIFF', 'tiff', '49492a00']]) {
      await card.getByRole('button', { name: 'Export', exact: true }).click();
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
  await card.getByRole('button', { name: 'Exit full screen' }).click();
  await card.getByRole('button', { name: 'Full screen' }).waitFor();
  await card.getByText('960 × 700 px').waitFor();
}

const edge = process.env.PANNRUM_TEST_BROWSER ?? path.join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe');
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
    await page.getByRole('heading', { name: 'Open a plugin' }).waitFor();
    assert.equal(await page.locator('#app-container iframe:visible').count(), 0);
  } finally { resume.resolve(); }
  await page.waitForFunction(() => !document.getElementById('plugins-button').disabled);
  assert.equal(await page.getByRole('log').getByText(edit, { exact: true }).count(), 0);
  await page.getByRole('heading', { name: 'Open a plugin' }).waitFor();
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

test('the local bridge edits, saves, reopens and exports artwork offline in Edge', { timeout: 60000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, acceptDownloads: true });
  await context.route('**/*', route => /^(http:\/\/127\.0\.0\.1:|blob:|data:)/.test(route.request().url()) ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(h.launch.url);
  await exerciseCanvas(page);
  assert.deepEqual(errors, []);
  if (process.env.PANNRUM_TEST_SCREENSHOT)
    await page.screenshot({ path: process.env.PANNRUM_TEST_SCREENSHOT });
});

test('File examples open independent SVG projects and export an animated GIF', { timeout: 60000 }, async t => {
  const h = await harness(t);
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, acceptDownloads: true });
  await context.route('**/*', route => /^(http:\/\/127\.0\.0\.1:|blob:|data:)/.test(route.request().url()) ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(h.launch.url);
  await page.getByRole('button', { name: 'Canvas Workshop' }).click();
  const card = page.frameLocator('#app-container iframe');
  const ribbon = card.getByRole('region', { name: 'Editing ribbon' });
  await ribbon.getByRole('button', { name: 'Text', exact: true }).waitFor();
  assert.equal(await ribbon.locator('.ribbon-button svg path').count(), 20);
  const main = card.getByRole('navigation', { name: 'Main menu' });
  const headings = ['File', 'Edit', 'View', 'Insert', 'Format', 'Tools', 'Effects', 'Arrange', 'Window', 'Help'];
  const visibleIcons = locator => locator.evaluateAll(elements => elements.filter(element => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width >= 16 && box.height >= 16 && style.visibility === 'visible' && Number(style.opacity) > 0;
  }).length);
  assert.deepEqual(await main.locator('.editor-menu > button').allTextContents(), headings);
  for (const name of headings) {
    const heading = main.getByRole('button', { name, exact: true });
    await heading.click();
    const menu = main.getByLabel(name + ' commands', { exact: true });
    const icons = menu.locator('.command-row svg, .command-row img');
    assert.ok(await visibleIcons(icons) > 0, name + ' has visible command artwork');
    await heading.press('Escape');
  }
  let commandCount = 0;
  for (const label of ['Text', 'Crop & size', 'Templates', 'Draw & paint', 'Fill', 'Edge', 'Retouch', 'Effects', 'Web effects', 'Output']) {
    const trigger = ribbon.getByRole('button', { name: label, exact: true });
    await trigger.click();
    const flyout = ribbon.getByRole('group', { name: label + ' commands', exact: true });
    const rows = await flyout.getByRole('button').count();
    assert.equal(await visibleIcons(flyout.locator('button svg')), rows, label + ' has a visible icon for each command');
    commandCount += rows;
    await trigger.press('Escape');
  }
  assert.equal(commandCount, 67);
  await ribbon.getByRole('button', { name: 'Crop & size', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Canvas size and crop', exact: true }).click();
  const ribbonDialog = card.getByRole('dialog', { name: 'Canvas size and crop' });
  await ribbonDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Text', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Insert text', exact: true }).click();
  await card.getByLabel('Font family', { exact: true }).waitFor();
  await main.getByRole('button', { name: 'Format', exact: true }).click();
  await main.getByRole('button', { name: 'Designer Text', exact: true }).click();
  const gallery = card.getByRole('dialog', { name: 'Designer Text' });
  await gallery.locator('.catalog-grid button').first().click();
  await gallery.waitFor({ state: 'hidden' });
  assert.ok(await card.getByLabel('Font family', { exact: true }).inputValue());
  const view = main.getByRole('button', { name: 'View', exact: true });
  await view.click();
  await main.getByRole('button', { name: 'Pan and Zoom', exact: true }).click();
  const navigator = card.getByRole('group', { name: 'Pan and zoom navigator' });
  await navigator.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await navigator.getByRole('button', { name: 'Fit artwork', exact: true }).click();
  await navigator.getByRole('button', { name: 'Close navigator' }).click();
  await view.click();
  await main.getByRole('button', { name: 'Hide scratch area', exact: true }).click();
  async function example(name) {
    await card.getByRole('button', { name: 'File', exact: true }).click();
    await card.getByText('Open Examples', { exact: true }).click();
    assert.equal(await visibleIcons(main.locator('.menu-submenu[open] .picture-preview')), 6);
    await card.getByRole('button', { name, exact: true }).click();
  }
  await example('Coastal Field Day');
  const coast = card.getByRole('button', { name: 'Coast Image', exact: true });
  await coast.click();
  await ribbon.getByRole('button', { name: 'Retouch', exact: true }).click();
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
  await card.getByRole('button', { name: 'View', exact: true }).click();
  await card.getByRole('button', { name: 'Background and guides', exact: true }).click();
  await card.getByLabel('Vertical guides (px)').fill('70, 120');
  await card.getByRole('dialog').getByRole('button', { name: 'Apply', exact: true }).click();
  await card.getByRole('dialog').waitFor({ state: 'hidden' });
  await main.getByRole('button', { name: 'Insert', exact: true }).click();
  await main.getByRole('button', { name: 'Insert diamond', exact: true }).click();
  await example('Coastal Motion Study');
  await card.getByRole('button', { name: 'coastal-field-day •', exact: true }).click();
  await card.getByRole('button', { name: 'Diamond Diamond', exact: true }).waitFor();
  await card.getByRole('button', { name: 'coastal-motion-study', exact: true }).click();
  await card.getByRole('button', { name: 'Export', exact: true }).click();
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
  await ribbon.getByRole('button', { name: 'Output', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Preview in Browser', exact: true }).click();
  const preview = card.getByRole('dialog', { name: 'Output preview' });
  await preview.frameLocator('iframe').getByRole('img').waitFor({ timeout: 5000 });
  await preview.getByRole('button', { name: 'Close', exact: true }).click();
  await main.getByRole('button', { name: 'File', exact: true }).click();
  await main.getByRole('button', { name: 'Open from Web', exact: true }).click();
  const web = card.getByRole('dialog', { name: 'Open from Web' });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="blue"/></svg>';
  await web.getByLabel('Saved web page').setInputFiles({ name: 'saved.html', mimeType: 'text/html',
    buffer: Buffer.from('<img alt="Blue square" src="data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') + '">') });
  await web.getByRole('button', { name: 'Blue square', exact: true }).click();
  await card.getByRole('button', { name: 'web-image', exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test('the packaged Tauri WebView opens and edits the embedded card', { skip: !process.env.PANNRUM_NATIVE_CDP, timeout: 90_000 }, async () => {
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
    await exerciseCanvas(page, { downloads: false });
    if (process.env.PANNRUM_TEST_SCREENSHOT)
      await page.screenshot({ path: process.env.PANNRUM_TEST_SCREENSHOT });
  } finally { await browser.close(); }
});
