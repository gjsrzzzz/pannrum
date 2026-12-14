import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { blank } from '../../src/workshop/model.mjs';
import { harness } from './harness.mjs';

const bundle = 'src-tauri/resources/codemode/workspace.cjs';

test('desktop file operations target the active workspace and reject stale scopes', async t => {
  try { await fs.access(bundle); }
  catch { return t.skip('Build desktop assets to run this workspace integration test.'); }
  const h = await harness(t);
  const route = '/api/host/file-workspaces';
  const { value: original } = await h.call(route);
  const write = (workspaceId, data, revision) => h.call('/api/host/workspace-files', {
    workspaceId, operation: 'write', path: 'report.docx', data: Buffer.from(data).toString('base64'), revision,
  });
  const { value: first } = await write(original.active, 'first', null);
  assert.equal(typeof first.revision, 'string');
  const folder = path.join(h.data, 'another');
  const { value: configured } = await h.call(route, { action: 'create', folder });
  const otherId = configured.entries.find(entry => entry.id !== original.active).id;
  const { response: selected } = await h.call(route, { action: 'select', id: otherId });
  assert.equal(selected.status, 200);
  const { response: stale } = await write(original.active, 'second', first.revision);
  assert.equal(stale.status, 400);
  const { response: saved } = await write(otherId, 'second', null);
  assert.equal(saved.status, 200);
  assert.equal(await fs.readFile(path.join(original.entries[0].root, 'report.docx'), 'utf8'), 'first');
  assert.equal(await fs.readFile(path.join(folder, 'report.docx'), 'utf8'), 'second');
});

test('chat opens a workspace project and the editor saves it inside the selected folder', async t => {
  const edge = process.env.PANNRUM_TEST_BROWSER ?? path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe');
  try { await Promise.all([fs.access(bundle), fs.access(edge)]); }
  catch { return t.skip('Build desktop assets and install Edge to run this browser test.'); }
  const h = await harness(t);
  const { value: settings } = await h.call('/api/host/file-workspaces');
  const root = settings.entries[0].root;
  assert.equal(root, await fs.realpath(path.join(h.data, 'pannrum-workspace')));
  await fs.writeFile(path.join(root, 'Plan.canvaswork'), JSON.stringify(blank(420, 300)));
  await fs.mkdir(path.join(root, 'Reports'));
  await fs.writeFile(path.join(root, 'Reports', 'Other.canvaswork'), JSON.stringify(blank(300, 200)));
  await fs.writeFile(path.join(root, 'Small.canvaswork'), '{}');
  await fs.utimes(path.join(root, 'Small.canvaswork'), new Date('2025-01-01'), new Date('2025-01-01'));
  await fs.utimes(path.join(root, 'Plan.canvaswork'), new Date('2025-02-01'), new Date('2025-02-01'));

  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.on('dialog', dialog => dialog.accept());
  await page.goto(h.launch.url);
  const workspace = page.getByRole('button', { name: 'Workspace', exact: true });
  await workspace.click();
  assert.equal(await page.locator('#file-workspace-location').textContent(), root);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Open Plan.canvaswork');
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.getByText('Opened Plan.canvaswork.', { exact: true }).first().waitFor();

  const card = page.frameLocator('#app-container iframe');
  await card.getByRole('region', { name: 'Editing ribbon' }).getByRole('tab', { name: 'File', exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: 'Download project', exact: true }).click()]);
  assert.equal(download.suggestedFilename(), 'Plan.canvaswork');
  assert.equal(await page.getByRole('dialog', { name: 'Save to workspace' }).isVisible(), false);
  await card.getByRole('region', { name: 'Editing ribbon' }).getByRole('tab', { name: 'File', exact: true }).click();
  await card.getByRole('button', { name: 'Save project', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Save to workspace' });
  await picker.getByRole('button', { name: 'New folder', exact: true }).click();
  await picker.getByRole('textbox', { name: 'Folder name', exact: true }).fill('New Documents');
  await picker.getByRole('button', { name: 'Create', exact: true }).click();
  await picker.getByRole('button', { name: 'New Documents/', exact: true }).dblclick();
  await picker.getByRole('button', { name: 'New Documents', exact: true }).waitFor();
  await picker.getByRole('textbox', { name: 'File name' }).fill('Copy.canvaswork');
  await picker.getByRole('button', { name: 'Save', exact: true }).click();
  await picker.waitFor({ state: 'hidden' });
  await card.getByText('Saved to workspace.', { exact: true }).first().waitFor();
  const copy = JSON.parse(await fs.readFile(path.join(root, 'New Documents', 'Copy.canvaswork'), 'utf8'));
  assert.equal(copy.Width, 420);
  await card.getByRole('region', { name: 'Editing ribbon' }).getByRole('tab', { name: 'File', exact: true }).click();
  await card.getByRole('button', { name: 'Open file', exact: true }).click();
  const open = page.getByRole('dialog', { name: 'Open workspace file' });
  const files = open.getByRole('table', { name: 'Files and folders' });
  await files.getByRole('button', { name: 'Plan.canvaswork', exact: true }).waitFor();
  await files.getByRole('button', { name: 'Size', exact: true }).click();
  assert.equal(await files.getByRole('row').nth(3).getByRole('button').textContent(), 'Small.canvaswork');
  await files.getByRole('button', { name: 'Date modified', exact: true }).dblclick();
  assert.equal(await files.getByRole('columnheader', { name: 'Date modified' }).getAttribute('aria-sort'), 'descending');
  assert.equal(await files.getByRole('row').nth(3).getByRole('button').textContent(), 'Plan.canvaswork');
  await files.getByRole('row', { name: /Small.canvaswork/ }).getByText('2 B', { exact: true }).waitFor();
  await open.getByRole('button', { name: 'Reports/', exact: true }).dblclick();
  await open.getByRole('button', { name: 'Other.canvaswork', exact: true }).click();
  await open.getByRole('button', { name: 'Open', exact: true }).click();
  await card.getByText('Opened Other.canvaswork.', { exact: true }).first().waitFor();
});

test('editor cards without workspace access show upload and download controls', async t => {
  const browserPath = process.env.PANNRUM_TEST_BROWSER ?? path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe');
  try { await fs.access(browserPath); }
  catch { return t.skip('Install Edge or set PANNRUM_TEST_BROWSER to run this browser test.'); }
  const h = await harness(t);
  const editors = [
    { name: 'Canvas Workshop', upload: 'Upload file', open: 'Open file', save: 'Save project', download: 'Download project', tab: true },
    { name: 'DOCX Editor', bundle: '../pannrum-docx/dist/docx-editor.mcpb', upload: 'Upload DOCX', open: 'Open DOCX form', save: 'Save DOCX', download: 'Download DOCX', tab: true },
    { name: 'XLSX Editor', bundle: '../pannrum-xlsx/dist/xlsx-editor.mcpb', upload: 'Upload XLSX', open: 'Open XLSX', save: 'Save XLSX', download: 'Download XLSX', tab: true },
    { name: 'PDF Viewer', bundle: '../pannrum-pdf/dist/pdf-viewer.mcpb', upload: 'Upload PDF', open: 'Open PDF', save: 'Save PDF', download: 'Download PDF' },
  ];
  const browser = await chromium.launch({ executablePath: browserPath, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  for (const editor of editors) await t.test(editor.name, async subtest => {
    if (editor.bundle) {
      let bundle;
      try { bundle = await fs.readFile(editor.bundle); }
      catch (error) { if (error.code === 'ENOENT') return subtest.skip('Build the editor bundle first.'); throw error; }
      const { response, value } = await h.call('/api/host/plugins/install', { bytes: bundle.toString('base64') });
      assert.equal(response.status, 200, JSON.stringify(value));
    }
    const page = await browser.newPage();
    subtest.after(() => page.close());
    await page.route('**/api/host/file-workspaces', route => route.fulfill({ status: 404, json: { message: 'Workspace unavailable' } }));
    await page.goto(h.launch.url);
    await page.getByRole('button', { name: editor.name, exact: true }).click();
    const card = page.frameLocator('#app-container iframe');
    if (editor.tab) await card.getByRole('tab', { name: 'File', exact: true }).click();
    const upload = card.getByRole('button', { name: editor.upload, exact: true }).first();
    await upload.waitFor();
    await card.getByRole('button', { name: editor.download, exact: true }).first().waitFor();
    assert.equal(await card.getByRole('button', { name: editor.open, exact: true }).count(), 0);
    assert.equal(await card.getByRole('button', { name: editor.save, exact: true }).count(), 0);
    const chosen = page.waitForEvent('filechooser');
    await upload.click();
    await chosen;
    assert.equal(await page.getByRole('dialog', { name: 'Open workspace file' }).isVisible(), false);
  });
});
