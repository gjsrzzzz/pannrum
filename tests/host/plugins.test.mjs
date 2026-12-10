import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { writeZip } from '../../src/portable/zip.ts';
import { findPluginCommand } from '../../src/host/plugin-command.js';
import { harness } from './harness.mjs';

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

test('plugin Full screen requests dock even with legacy full-screen metadata', {
  timeout: 20_000, skip: !existsSync(chrome),
}, async t => {
  const host = await harness(t);
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-proxy-server'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5_000);
  await page.addInitScript(() => {
    window.nativeFullscreenCalls = [];
    window.__TAURI__ = { window: { getCurrentWindow: () => ({
      setFullscreen: async enabled => { window.nativeFullscreenCalls.push(enabled); },
    }) } };
  });
  await page.route('**/api/host/plugin/open', async route => {
    const response = await route.fetch();
    const json = await response.json();
    const resource = json.resource.contents[0];
    resource._meta = { ...resource._meta, 'io.pannrum.fullscreen': true };
    await route.fulfill({ response, json });
  });
  await page.goto(host.launch.url);
  await page.getByRole('button', { name: 'Canvas Workshop', exact: true }).click();
  const card = page.frameLocator('#app-container iframe');
  await card.getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.locator('body[data-workspace-view="side"]').waitFor();
  assert.equal(await page.getByRole('log').isVisible(), true);
  assert.deepEqual(await page.evaluate(() => window.nativeFullscreenCalls), []);

  await page.getByRole('button', { name: 'Full view', exact: true }).click();
  await page.locator('body[data-workspace-view="full"]').waitFor();
  await card.getByRole('button', { name: 'Exit full screen', exact: true }).click();
  await page.locator('body[data-workspace-view="side"]').waitFor();
  assert.deepEqual(await page.evaluate(() => window.nativeFullscreenCalls), [true, false]);
  await card.getByRole('button', { name: 'Exit full screen', exact: true }).click();
  await page.locator('body[data-workspace-view="inline"]').waitFor();
});

test('a bundle installs selected definitions and keeps the selection after reopening the host', async t => {
  const definitions = ['site', 'delivery'].map(id => ({
    id, displayName: id, description: 'Test plugin', toolPrefix: `${id}_`, openTool: `${id}_open`,
  }));
  const manifest = {
    manifest_version: '0.3', name: 'test-bundle', version: '1.0.0', description: 'Install selection test', author: { name: 'Test' },
    server: { type: 'node', entry_point: 'server/index.cjs' },
    _meta: { 'io.pannrum.plugins': { schemaVersion: 1, definitions } },
  };
  const bundle = { bytes: Buffer.from(writeZip({ 'manifest.json': Buffer.from(JSON.stringify(manifest)),
    'server/index.cjs': Buffer.from('// These definitions are installed without starting the server.') })).toString('base64') };
  const host = await harness(t);
  const inspected = await host.call('/api/host/plugins/inspect', bundle);
  assert.deepEqual(inspected.value.choices.map(({ id, installed }) => [id, installed]), [['site', false], ['delivery', false]]);
  assert.deepEqual((await host.call('/api/host/plugins/install', { ...bundle, selected: ['site'] })).value, { ids: ['site'] });
  assert.deepEqual((await host.call('/api/host/plugins/inspect', bundle)).value.choices.map(({ id, installed }) => [id, installed]), [['site', true], ['delivery', false]]);
  assert.deepEqual((await host.call('/api/host/plugins/install', { ...bundle, selected: ['delivery'] })).value, { ids: ['delivery'] });
  const removed = await host.call('/api/host/plugins/change', { id: 'site', remove: true });
  assert.ok(removed.response.ok);
  const update = { bytes: Buffer.from(writeZip({ 'manifest.json': Buffer.from(JSON.stringify({ ...manifest, version: '2.0.0' })),
    'server/index.cjs': Buffer.from('// Updated plugin.') })).toString('base64') };
  const { value: review } = await host.call('/api/host/plugins/inspect', update);
  assert.equal(review.replacement.version, '1.0.0');
  assert.equal(review.version, '2.0.0');
  assert.equal((await host.call('/api/host/plugins/install', { ...update, selected: ['delivery'] })).response.ok, false);
  const { response, value: updated } = await host.call('/api/host/plugins/install', { ...update, selected: ['delivery'], replacementId: review.replacement.id });
  assert.ok(response.ok, JSON.stringify(updated));
  assert.deepEqual(updated, { ids: ['delivery'], replaced: ['delivery'] });
  assert.equal((await host.call('/api/host/plugins/install', { ...update, selected: ['delivery'], replacementId: review.replacement.id })).response.ok, false);
  const exited = once(host.child, 'exit');
  host.child.stdin.end();
  await exited;

  // Simulate a shutdown after moving the old directory into the replacement backup.
  await rename(resolve(host.data, 'host/plugins/test-bundle'), resolve(host.data, 'host/plugins/.replace-test-bundle'));
  const restarted = await harness(t, {}, host.data);
  const { value } = await restarted.call('/api/host/state');
  assert.deepEqual(value.plugins.filter(plugin => !plugin.bundled).map(({ id, version }) => [id, version]), [['delivery', '2.0.0']]);
});

test('reinstalling Forms opens a replacement prompt with both versions and skips the selection dialog', {
  timeout: 35_000, skip: !existsSync(chrome) || !existsSync(resolve('../pannrum-forms/dist/forms.mcpb')),
}, async t => {
  const file = resolve('../pannrum-forms/dist/forms.mcpb');
  const bundle = { bytes: await readFile(file, 'base64') };
  const host = await harness(t);
  const first = await host.call('/api/host/plugins/install', bundle);
  assert.ok(first.response.ok, JSON.stringify(first.value));
  const { value: review } = await host.call('/api/host/plugins/inspect', bundle);
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-proxy-server'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto(host.launch.url);
  const app = page.locator('#app-container iframe[title="Forms"]');
  await page.getByRole('button', { name: 'Forms', exact: true }).click();
  await app.waitFor();
  await page.locator('#app-status').waitFor({ state: 'hidden' });
  const forms = page.frameLocator('#app-container iframe[title="Forms"]');
  await forms.getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.locator('body[data-workspace-view="side"]').waitFor();
  assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement)), false);
  await forms.getByRole('button', { name: 'Exit full screen', exact: true }).click();
  await page.locator('body[data-workspace-view="inline"]').waitFor();
  await page.getByRole('button', { name: 'Plugins & skills', exact: true }).click();
  const input = page.locator('#plugin-file');
  const prompt = page.getByRole('dialog', { name: 'Replace Forms?' });
  await input.setInputFiles(file);
  await prompt.waitFor();
  assert.deepEqual(await prompt.locator('dd').allTextContents(), [review.version, review.version]);
  assert.equal(await page.locator('#bundle-plugins').isVisible(), false);
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await page.locator('#plugin-file:not([disabled])').waitFor({ state: 'attached' });
  const untouched = await host.call('/api/host/plugins/inspect', bundle);
  assert.equal(untouched.value.replacement.id, review.replacement.id);
  assert.equal(await app.count(), 1);

  await input.setInputFiles(file);
  await prompt.waitFor();
  const installed = page.waitForResponse(response => response.url().endsWith('/api/host/plugins/install'));
  await prompt.getByRole('button', { name: 'Replace', exact: true }).click();
  const response = await installed;
  assert.ok(response.ok(), await response.text());
  await page.locator('#plugin-file:not([disabled])').waitFor({ state: 'attached' });
  const updated = await host.call('/api/host/plugins/inspect', bundle);
  assert.notEqual(updated.value.replacement.id, review.replacement.id);
  assert.equal(await page.locator('#bundle-plugins').isVisible(), false);
  assert.equal(await page.locator('#plugin-settings').getByText(/^Forms ·/).count(), 1);
  assert.equal(await app.count(), 0);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Forms', exact: true }).click();
  await app.waitFor();
});

test('direct mentions target installed plugins and strip the mention from the prompt', () => {
  const plugin = { id: 'sitedrop', name: 'SiteDrop', enabled: true };
  const plugins = () => [plugin];
  assert.deepEqual(findPluginCommand('@sitedrop create', plugins), { plugin, prompt: 'create' });
  assert.deepEqual(findPluginCommand('Please @SiteDrop create', plugins), { plugin, prompt: 'Please create' });
  assert.equal(findPluginCommand('Send this to team@sitedrop.example', plugins), undefined);
});
