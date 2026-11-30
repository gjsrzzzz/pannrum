import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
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
  await card.getByRole('button', { name: 'Full screen' }).click();
  await card.getByRole('button', { name: 'Exit full screen' }).waitFor();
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
  const box = await card.locator('canvas').boundingBox();
  assert.ok(box.width > 100 && box.height > 100);
  const px = box.x + box.width / 2, py = box.y + box.height / 3;
  await page.mouse.move(px, py);
  await page.mouse.down();
  await page.mouse.move(px + 54, py + 17, { steps: 4 });
  await page.mouse.up();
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
  await ribbon.getByRole('button', { name: 'Crop & size', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Canvas size and crop', exact: true }).click();
  const ribbonDialog = card.getByRole('dialog', { name: 'Canvas size and crop' });
  await ribbonDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Text', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Insert text', exact: true }).click();
  await card.getByLabel('Font family', { exact: true }).waitFor();
  async function example(name) {
    await card.getByRole('button', { name: 'File', exact: true }).click();
    await card.getByText('Open Examples', { exact: true }).click();
    await card.getByRole('button', { name, exact: true }).click();
  }
  await example('Coastal Field Day');
  await card.getByRole('button', { name: 'Coast Image', exact: true }).waitFor();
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
  await card.getByRole('combobox', { name: 'Add shape' }).selectOption({ label: 'Diamond' });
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
