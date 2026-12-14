import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { harness } from './harness.mjs';

test('full view reports the host inset and keeps the editor above it', { timeout: 30000 }, async t => {
  const host = await harness(t);
  const browser = await chromium.launch({
    executablePath: process.env.PANNRUM_TEST_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, hasTouch: true });
  page.setDefaultTimeout(6000);
  await page.goto(host.launch.url);
  await page.getByRole('button', { name: 'Canvas Workshop' }).click();

  const frame = page.locator('#app-container iframe');
  const card = frame.contentFrame();
  const button = name => card.getByRole('button', { name, exact: true });
  await button('Full screen').click();
  await page.getByRole('button', { name: 'Full view', exact: true }).click();
  await page.getByRole('button', { name: 'Minimize composer', exact: true }).click();
  await card.getByRole('tab', { name: 'Help', exact: true }).click();
  await button('About Canvas Workshop').click();
  const stage = card.getByLabel('Artwork viewport', { exact: true });
  const editor = card.getByRole('main', { name: 'Canvas Workshop' });
  const originalBounds = await stage.boundingBox();
  await button('Measure full view').click();

  const measurements = card.getByRole('complementary', { name: 'Full view layout measurements' });
  await measurements.getByText('MCP bottom inset: Unavailable', { exact: true }).waitFor();
  await measurements.getByText('ChatGPT bottom inset: Unavailable', { exact: true }).waitFor();
  assert.deepEqual(await stage.boundingBox(), originalBounds);

  await frame.evaluate(iframe => iframe.contentWindow.postMessage({
    jsonrpc: '2.0', method: 'ui/notifications/host-context-changed',
    params: { safeAreaInsets: { bottom: 172, left: 0, right: 0, top: 0 } },
  }, '*'));
  await measurements.getByText('MCP bottom inset: 172 px', { exact: true }).waitFor();
  assert.equal((await editor.boundingBox()).height, (await frame.boundingBox()).height - 172);
  assert.equal((await stage.boundingBox()).height, originalBounds.height - 172);
  await stage.evaluate(() => {
    window.openai = { safeArea: { insets: { bottom: 0 } } };
    window.dispatchEvent(new Event('openai:set_globals'));
  });
  await measurements.getByText('ChatGPT bottom inset: 0 px', { exact: true }).waitFor();
  assert.equal((await stage.boundingBox()).height, originalBounds.height - 172);

  await button('Close measurements').click();
  await measurements.waitFor({ state: 'hidden' });
});

test('the ribbon and status bar stay on one row in a narrow card and zoom accepts touch', { timeout: 30000 }, async t => {
  const browser = await chromium.launch({
    executablePath: process.env.PANNRUM_TEST_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 720 }, hasTouch: true });
  const html = await readFile('dist/card.html', 'utf8');
  await page.route('http://localhost/workshop', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('http://localhost/workshop');
  const footer = page.getByLabel('Drawing status', { exact: true });
  const slider = footer.getByRole('slider', { name: 'Zoom percent', exact: true });
  const ribbon = page.getByLabel('Editing ribbon', { exact: true });
  const more = ribbon.getByRole('button', { name: 'More ribbon tabs', exact: true });

  for (const width of [280, 320, 360, 390, 550, 551, 768, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    const layout = await footer.evaluate(element => {
      const bar = element.getBoundingClientRect();
      const controls = [...element.querySelectorAll('button, input')]
        .filter(control => control.offsetWidth).map(control => control.getBoundingClientRect());
      return { height: bar.height, fits: controls.every(rect => rect.left >= bar.left && rect.right <= bar.right &&
        Math.abs(rect.top + rect.height / 2 - (bar.top + bar.height / 2)) < 1) };
    });
    assert.ok(layout.fits && layout.height <= 53, `one row at ${width}px`);
    const track = await slider.boundingBox();
    assert.ok(track.height >= 44 && track.width >= 95, `touch slider fits at ${width}px`);
    const tabRows = await ribbon.getByRole('tab').evaluateAll(tabs => tabs.map(tab => tab.getBoundingClientRect().top));
    assert.equal(new Set(tabRows).size, 1, `ribbon tabs fit on one row at ${width}px`);
  }

  await page.setViewportSize({ width: 320, height: 720 });
  await more.waitFor();
  assert.equal(await ribbon.getByRole('tab', { name: 'Arrange', exact: true }).count(), 0);
  await more.tap();
  const overflow = ribbon.getByRole('group', { name: 'More ribbon tabs', exact: true });
  await overflow.getByRole('button', { name: 'Arrange', exact: true }).tap();
  await ribbon.getByRole('tabpanel', { name: 'Arrange', exact: true }).waitFor();
  assert.equal(await more.getAttribute('aria-current'), 'true');
  await more.press('Enter');
  await overflow.getByRole('button', { name: 'Arrange', exact: true }).press('Escape');
  await overflow.waitFor({ state: 'hidden' });
  assert.equal(await more.evaluate(button => document.activeElement === button), true);
  const track = await slider.boundingBox();
  const y = track.y + track.height / 2;
  await page.touchscreen.tap(track.x + track.width * .43, y + 12);
  const tapped = +(await slider.inputValue());
  assert.ok(tapped > 65 && tapped < 110, 'tap works within the extended touch target');
  const client = await page.context().newCDPSession(page);
  const thumb = track.x + 11 + (track.width - 22) * (tapped - 1) / 199;
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: thumb, y }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: track.x + track.width * .78, y }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const dragged = +(await slider.inputValue());
  assert.ok(dragged > tapped + 30, 'finger drag changes the zoom');
  assert.equal(await footer.getByRole('spinbutton', { name: 'Exact zoom percent' }).inputValue(), String(dragged));

  const beforeError = await footer.boundingBox();
  await page.goto('http://localhost/workshop#drawing=invalid');
  const error = footer.getByRole('alert');
  await error.waitFor();
  assert.ok((await error.boundingBox()).y < beforeError.y);
  assert.deepEqual(await footer.boundingBox(), beforeError);
  await page.setViewportSize({ width: 1280, height: 720 });
  await more.waitFor({ state: 'hidden' });
  assert.equal(await ribbon.getByRole('tab', { name: 'Arrange', exact: true }).getAttribute('aria-selected'), 'true');
});
