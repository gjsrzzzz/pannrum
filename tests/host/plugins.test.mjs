import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile, rename } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { writeZip } from '../../src/portable/zip.ts';
import { findPluginCommand } from '../../src/host/plugin-command.js';
import { PluginManager } from '../../scripts/host/plugins.mjs';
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

test('Code Mode plugins declare which server tools may run alongside the runner', async () => {
  const host = new PluginManager({ data: '.', bundled: '.', codeMode: { sourceSchema: {}, toolDescription: () => 'Run TypeScript' } });
  const codeMode = { directTools: ['create_template', 'write_content', 'inline_action', 'app_only'] };
  const plugin = {
    manifest: { _meta: { 'io.pannrum': { definitions: [{ codeMode }] } } },
    codeMode: { bindings: [{ name: 'write_content' }] },
    tools: [
      { name: 'create_template', _meta: { ui: { resourceUri: 'ui://test-editor/template' } } },
      { name: 'write_content' },
      { name: 'inline_action', _meta: { 'pannrum/appTool': true } },
      { name: 'app_only', _meta: { ui: { visibility: ['app'] } } },
      { name: 'undeclared' },
    ],
  };
  host.connect = async () => plugin;
  const ids = ['test-editor'];
  const { tools, mapping } = await host.tools(ids, { appTools: true });
  assert.deepEqual(tools.map(tool => tool.name), ['test_editor__run_typescript', 'test_editor__create_template']);
  assert.deepEqual(mapping.test_editor__create_template,
    { id: 'test-editor', name: 'create_template', resourceUri: 'ui://test-editor/template' });
  assert.deepEqual((await host.tools(ids)).tools, []);
  delete codeMode.directTools;
  assert.deepEqual((await host.tools(ids, { appTools: true })).tools.map(tool => tool.name), ['test_editor__run_typescript']);
});

test('an XLSX questionnaire opens in Form mode with rules while workbook edits use Code Mode', {
  timeout: 40_000, skip: process.platform !== 'win32' || !existsSync(chrome) || !existsSync(resolve('../pannrum-xlsx/dist/xlsx-editor.mcpb')),
}, async t => {
  const questions = ['What is the final gift inventory?', 'What is the fallback plan if the launch is delayed?'];
  const prompt = ['create questionnaire form', ...questions].join('\n');
  const requests = [];
  const provider = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    requests.push(body);
    const result = body.input.at(-1).type === 'function_call_output'
      ? { status: 'completed', output_text: 'The questionnaire is ready.' }
      : { status: 'completed', output: [{ type: 'function_call', name: 'xlsx_editor__create_xlsx_form', call_id: 'questionnaire',
        arguments: JSON.stringify({ title: 'Launch Planning Questionnaire', fields: questions.map((label, index) => ({
          scopeKey: `question_${index + 1}`, label, kind: 'text', topic: 'Launch planning',
        })) }) }] };
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  t.after(() => { provider.closeAllConnections(); provider.close(); });

  const host = await harness(t);
  const bytes = await readFile(resolve('../pannrum-xlsx/dist/xlsx-editor.mcpb'), 'base64');
  const installed = await host.call('/api/host/plugins/install', { bytes });
  assert.ok(installed.response.ok, JSON.stringify(installed.value));
  const profile = await host.call('/api/host/profile', { name: 'Local test model', endpoint: `http://127.0.0.1:${provider.address().port}/v1/responses`,
    authHeader: 'Authorization', credential: 'fixture-key', model: 'fixture-model', effort: 'low', tier: 'default' });
  assert.ok(profile.response.ok, JSON.stringify(profile.value));
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-proxy-server'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1400, height: 920 } });
  page.setDefaultTimeout(10_000);
  await page.goto(host.launch.url);
  await page.locator('#connection').selectOption(profile.value.id);
  await page.locator('#mode').selectOption('live');
  await page.locator('#message').fill(`@pannrum xlsx-editor ${prompt}`);
  await page.locator('#send').click();
  await page.getByText('The questionnaire is ready.', { exact: true }).waitFor();

  assert.equal(requests.length, 2);
  assert.equal(requests[0].input.at(-1).content, prompt);
  assert.deepEqual(requests[0].tools.filter(tool => tool.name.startsWith('xlsx_editor__')).map(tool => tool.name).sort(),
    ['xlsx_editor__create_xlsx_form', 'xlsx_editor__run_typescript']);
  assert.equal(JSON.parse(requests[1].input.at(-1).output).isError, false);
  const xlsx = page.frameLocator('#app-container iframe[title="XLSX Editor"]');
  const formTab = xlsx.getByRole('tab', { name: 'Form', exact: true });
  assert.equal(await formTab.getAttribute('aria-selected'), 'true');
  for (const question of questions) await xlsx.getByText(question, { exact: true }).first().waitFor();
  await xlsx.getByRole('button', { name: 'Form Rules', exact: true }).click();
  const rules = xlsx.getByRole('grid', { name: 'Form Rules worksheet' });
  for (const question of questions) await rules.getByText(question, { exact: true }).waitFor();
});
