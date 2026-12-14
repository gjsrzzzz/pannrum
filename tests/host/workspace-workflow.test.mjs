import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { harness } from './harness.mjs';

test('desktop chat opens a Workflow run by name from the selected workspace', async t => {
  let bundle;
  try {
    await fs.access('src-tauri/resources/codemode/workspace.cjs');
    bundle = await fs.readFile('../pannrum-workflow/dist/workflow.mcpb');
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('Build the desktop assets and Workflow bundle to run this test.');
    throw error;
  }
  const h = await harness(t);
  const install = await h.call('/api/host/plugins/install', { bytes: bundle.toString('base64'), selected: ['workflow', 'santa-delivery'] });
  assert.equal(install.response.status, 200, JSON.stringify(install.value));
  const { value: settings } = await h.call('/api/host/file-workspaces');
  const { root } = settings.entries.find(entry => entry.id === settings.active);
  const tool = async (name, args = {}) => {
    const { response, value } = await h.call('/api/host/tool', { id: 'workflow', name: `workflow_${name}`, arguments: args, chatId: 'owner-chat' });
    assert.equal(response.status, 200, JSON.stringify(value));
    assert.equal(value.isError, undefined, value.content[0].text);
    return value.structuredContent;
  };
  const { matches: [client] } = await tool('search_workspace_directory', { kind: 'clients', query: 'Lantern' });
  const { run } = await tool('start_custom_workflow', { title: 'Blue Lantern Setup', description: 'Prepare workspace access.', clientId: client.id,
    steps: [{ type: 'task', title: 'Prepare accounts' }] });
  assert.equal(run.workspaceDirectory.client.name, 'Blue Lantern');
  assert.equal(JSON.parse(await fs.readFile(path.join(root, '.pannrum', 'workflows.json'), 'utf8')).records[0][1].value.id, run.id);

  const chat = async (id, message) => {
    const { response, value } = await h.call('/api/host/chat', {
      chatId: id, message, pluginIds: [], profileId: 'simulated',
    });
    assert.equal(response.status, 200);
    return value.trim().split('\n').map(line => JSON.parse(line));
  };
  const reopened = await chat('other-chat', 'Open workflow "Blue Lantern Setup"');
  const opened = reopened.find(event => event.type === 'tool-result');
  assert.equal(opened?.resourceUri, 'ui://workflow/workspace.html', JSON.stringify(reopened));
  assert.equal(opened.result.structuredContent.run.id, run.id);

  const { value: workspaces } = await h.call('/api/host/file-workspaces', { action: 'create', folder: path.join(h.data, 'second') });
  const { id } = workspaces.entries.find(entry => entry.id !== settings.active);
  await h.call('/api/host/file-workspaces', { action: 'select', id });
  const missing = await chat('other-chat', 'Open workflow "Blue Lantern Setup"');
  assert.match(missing.find(event => event.type === 'done')?.reply ?? '', /No workflow named.*was found in this workspace/);
});
