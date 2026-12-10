import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { writeZip } from '../../src/portable/zip.ts';
import { findPluginCommand } from '../../src/host/plugin-command.js';
import { harness } from './harness.mjs';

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
  const exited = once(host.child, 'exit');
  host.child.stdin.end();
  await exited;

  const restarted = await harness(t, {}, host.data);
  const { value } = await restarted.call('/api/host/state');
  assert.deepEqual(value.plugins.filter(plugin => !plugin.bundled).map(plugin => plugin.id), ['delivery']);
});

test('direct mentions target installed plugins and strip the mention from the prompt', () => {
  const plugin = { id: 'sitedrop', name: 'SiteDrop', enabled: true };
  const plugins = () => [plugin];
  assert.deepEqual(findPluginCommand('@sitedrop create', plugins), { plugin, prompt: 'create' });
  assert.deepEqual(findPluginCommand('Please @SiteDrop create', plugins), { plugin, prompt: 'Please create' });
  assert.equal(findPluginCommand('Send this to team@sitedrop.example', plugins), undefined);
});
