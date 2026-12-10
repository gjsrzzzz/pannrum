import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { harness } from './harness.mjs';
import { SafeZip } from '../../src/portable/zip.ts';

test('Santa Delivery restores live broker state and starts fresh after a desktop restart', { timeout: 45_000,
  skip: !existsSync(resolve('../pannrum-workflow/dist/workflow.mcpb')) || !existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') }, async t => {
  const data = await mkdtemp(resolve('../.tmp/santa-restart-'));
  const first = await harness(t, {}, data);
  const id = 'santa-delivery';
  async function api(host, route, body) {
    const { response, value } = await host.call(route, body);
    assert.ok(response.ok && !value?.isError, JSON.stringify(value));
    return value;
  }
  const bytes = await readFile(resolve('../pannrum-workflow/dist/workflow.mcpb'), 'base64');
  await api(first, '/api/host/plugins/install', { bytes, selected: [id] });
  const { chat } = await api(first, '/api/host/history/create', {});
  const workspaceRoute = `/api/host/history/workspace?id=${chat.id}`;
  const call = (host, name, args = {}) => api(host, '/api/host/tool', { id, chatId: chat.id,
    name: 'santa_delivery_' + name, arguments: args });
  const { tool, resource, result: opened } = await api(first, '/api/host/plugin/open', { id, chatId: chat.id });
  const runId = opened.structuredContent.run.id;
  const dispatched = await call(first, 'advance_workflow_run', { runId, revision: opened.structuredContent.run.revision });
  const delivered = await call(first, 'run_demo_tasks', { runId, revision: dispatched.structuredContent.run.revision, count: 1 });
  assert.equal(delivered.structuredContent.run.stats.complete, 1);

  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  const history = page.locator(`#history button[data-chat-id="${chat.id}"]`);
  const santa = page.frameLocator('#app-container iframe[title="Santa Delivery"]');

  // Simulate a workspace written by a version that saved the entire tool result.
  const legacyWorkspace = { active: id, apps: [[id, { tool, resourceUri: resource.contents[0].uri, args: {}, result: delivered }]], skills: [] };
  await api(first, workspaceRoute, legacyWorkspace);
  await page.goto(first.launch.url);
  await history.click();
  await santa.getByRole('heading', { name: 'Tasker', exact: true }).waitFor();
  await santa.getByText(`1 / ${delivered.structuredContent.run.stats.total}`, { exact: true }).waitFor();
  await page.close();
  await api(first, workspaceRoute, legacyWorkspace);
  const exited = once(first.child, 'exit');
  first.child.stdin.end();
  await exited;

  const restarted = await harness(t, {}, data);
  assert.equal((await call(restarted, 'get_workflow_workspace')).structuredContent.run, null);
  const reopened = await browser.newPage();
  reopened.setDefaultTimeout(10_000);
  await reopened.goto(restarted.launch.url);
  const rewritten = reopened.waitForResponse(response => response.url().endsWith(workspaceRoute) && response.request().method() === 'POST');
  await reopened.locator(`#history button[data-chat-id="${chat.id}"]`).click();
  await reopened.frameLocator('#app-container iframe[title="Santa Delivery"]').getByRole('heading', { name: 'Dispatcher', exact: true }).waitFor();
  assert.ok((await rewritten).ok());
  const fresh = (await call(restarted, 'get_workflow_workspace')).structuredContent.run;
  assert.notEqual(fresh.id, runId);
  assert.equal(fresh.stats.complete, 0);
  const saved = await api(restarted, workspaceRoute);
  assert.equal(saved.apps[0][1].result, undefined);
});

test('Desktop shows Code Mode activity and TypeScript while keeping provisional plans offscreen', { timeout: 55_000, skip: process.platform !== 'win32' || !existsSync(resolve('../pannrum-workflow/dist/workflow.mcpb')) || !existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') }, async t => {
  const requests = [];
  const gates = Array.from({ length: 3 }, () => Promise.withResolvers());
  const arrived = Array.from({ length: 3 }, () => Promise.withResolvers());
  const plans = ['First draft', 'Final 100-day plan'];
  const source = title => `const title: string = ${JSON.stringify(title)};\nawait tools.startCustomWorkflow({title, description:'An onboarding plan.', steps:[{type:'task',title:'Days 1–20'},{type:'task',title:'Days 21–100'}]});`;
  const provider = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const round = requests.push(JSON.parse(Buffer.concat(chunks))) - 1;
    if (!gates[round]) return response.writeHead(500).end();
    arrived[round].resolve();
    await gates[round].promise;
    const body = round < 2 ? { status: 'completed', output: [{ type: 'function_call', call_id: `round-${round}`,
      name: 'workflow__run_typescript', arguments: JSON.stringify({ source: source(plans[round]) }) }] }
      : { status: 'completed', output_text: 'The 100-day plan is ready.' };
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  t.after(() => { for (const gate of gates) gate.resolve(); provider.closeAllConnections(); provider.close(); });

  const host = await harness(t, {}, await mkdtemp(resolve('../.tmp/staged-100-day-')));
  const profile = await host.call('/api/host/profile', { name: 'Local test model', endpoint: `http://127.0.0.1:${provider.address().port}/v1/responses`,
    authHeader: 'Authorization', credential: 'fixture-key', model: 'fixture-model', effort: 'low', tier: 'default' });
  assert.ok(profile.response.ok, JSON.stringify(profile.value));

  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1400, height: 920 } });
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => console.log('browser error:', error.message));
  await page.goto(host.launch.url);
  await page.getByRole('button', { name: 'Plugins & skills', exact: true }).click();
  const bundle = resolve('../pannrum-workflow/dist/workflow.mcpb');
  const manifest = JSON.parse(new TextDecoder().decode(new SafeZip(await readFile(bundle)).read('manifest.json', 32_000)));
  await page.locator('#plugin-file').setInputFiles(bundle);
  await page.getByRole('button', { name: 'Install selected' }).click();
  await page.locator('#plugin-settings').getByText(`Workflow · ${manifest.version} · ${manifest.author.name}`, { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('#connection').selectOption(profile.value.id);
  await page.locator('#mode').selectOption('live');

  await page.locator('#new-chat').click();
  const activeChat = page.locator('#history button[data-chat-id][aria-current="true"]');
  const originalChatId = await activeChat.getAttribute('data-chat-id');
  assert.ok(originalChatId);
  const starting = await host.call('/api/host/tool', { id: 'workflow', name: 'workflow_run_typescript', chatId: originalChatId,
    arguments: { source: source('Previously committed') } });
  assert.equal(starting.value.isError, undefined, starting.value.content?.[0]?.text);
  await page.getByRole('button', { name: 'Workflow', exact: true }).click();
  const workflow = page.frameLocator('#app-container iframe[title="Workflow"]');
  await workflow.getByText('Previously committed', { exact: true }).waitFor();
  await workflow.getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.locator('body[data-workspace-view="side"]').waitFor();
  assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement)), false);
  await page.getByRole('button', { name: 'Full view', exact: true }).click();
  await page.locator('body[data-workspace-view="full"]').waitFor();
  await page.getByRole('button', { name: 'Exit full view', exact: true }).click();
  await page.locator('body[data-workspace-view="side"]').waitFor();
  await workflow.getByRole('button', { name: 'Exit full screen', exact: true }).click();
  await page.locator('body[data-workspace-view="inline"]').waitFor();

  await page.locator('#message').fill('@workflow create a 100-day plan');
  await page.locator('#send').click();
  await arrived[0].promise;
  await page.locator('#app-status').getByText('Preparing', { exact: true }).waitFor();
  gates[0].resolve();
  await arrived[1].promise;
  const firstRun = JSON.parse(requests[1].input.findLast(item => item.type === 'function_call_output').output).structuredContent.observations[0].result.run;
  assert.equal(firstRun.definition.title, plans[0]);
  await page.locator('#app-status').getByText('Processing', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'View TypeScript' }).first().click();
  const viewer = page.locator('#typescript-dialog');
  await viewer.locator('code.hljs .hljs-keyword').first().waitFor();
  assert.match(await viewer.locator('code').innerText(), /First draft/);
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'hidden' });
  await workflow.getByText('Previously committed', { exact: true }).waitFor();
  assert.equal(await workflow.getByText(plans[0], { exact: true }).count(), 0);
  gates[1].resolve();
  await arrived[2].promise;
  const finalDraft = JSON.parse(requests[2].input.findLast(item => item.type === 'function_call_output').output).structuredContent.observations[0].result.run;
  assert.equal(finalDraft.id, firstRun.id);
  assert.equal(await workflow.getByText(plans[1], { exact: true }).count(), 0);
  gates[2].resolve();
  await workflow.getByText(plans[1], { exact: true }).waitFor();
  await page.locator('#app-status').waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('button', { name: 'View TypeScript' }).count(), 2);
  await page.locator('#plugins-button').waitFor();
  await page.locator('#new-chat').click();
  await page.waitForFunction(id => document.querySelector('#history button[data-chat-id][aria-current="true"]')?.dataset.chatId !== id, originalChatId);
  await page.getByRole('button', { name: 'Workflow', exact: true }).click();
  await workflow.getByRole('heading', { name: 'Describe a workflow' }).waitFor();
  assert.equal(await workflow.getByText(plans[1], { exact: true }).count(), 0);
  await page.locator(`#history button[data-chat-id="${originalChatId}"]`).click();
  await workflow.getByText(plans[1], { exact: true }).waitFor();
});
