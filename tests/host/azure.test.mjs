import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { AzureFoundry, azureEndpoint } from '../../scripts/host/azure.mjs';
import { harness } from './harness.mjs';

const subscription = '10000000-0000-4000-8000-000000000000';
const endpoint = 'https://foundry-demo.openai.azure.com/openai/v1/responses';

test('Azure CLI connections normalize Foundry endpoints and reject unrelated destinations', () => {
  assert.equal(azureEndpoint('https://foundry-demo.openai.azure.com').href, endpoint);
  assert.equal(azureEndpoint('https://foundry-demo.services.ai.azure.com/api/projects/demo/openai/v1/').href,
    'https://foundry-demo.services.ai.azure.com/api/projects/demo/openai/v1/responses');
  for (const url of ['https://foundry-demo.openai.azure.com.example.org', 'http://foundry-demo.openai.azure.com',
    'https://foundry-demo.openai.azure.com:8443', 'https://foundry-demo.openai.azure.com/openai/v1/chat/completions']) {
    assert.throws(() => azureEndpoint(url), /Foundry/);
  }
});

test('Azure CLI discovery filters active resources and deployments and requests a scoped subscription token', async () => {
  const audiences = [];
  const azure = new AzureFoundry(async args => {
    if (args[1] === 'list') return [
      { id: subscription, name: 'Development', state: 'Enabled', isDefault: true, cloudName: 'AzureCloud' },
      { id: subscription, name: 'Disabled', state: 'Disabled', cloudName: 'AzureCloud' }
    ];
    if (args[0] === 'account') {
      assert.deepEqual(args.slice(-2), ['--subscription', subscription]);
      audiences.push(args[3]);
      return 'synthetic.azure.token';
    }
    if (args[2] === 'list') return [
      { name: 'foundry-demo', kind: 'AIServices', id: '/subscriptions/' + subscription + '/resourceGroups/Research(1)/providers/Microsoft.CognitiveServices/accounts/foundry-demo', location: 'eastus',
        properties: { endpoint: 'https://foundry-demo.cognitiveservices.azure.com/', endpoints: { openAI: endpoint } } },
      { name: 'speech', kind: 'SpeechServices' }
    ];
    assert.deepEqual(args.slice(-6), ['--subscription', subscription, '--resource-group', 'Research(1)', '--name', 'foundry-demo']);
    return [
      { name: 'my-deployment', properties: { provisioningState: 'Succeeded', model: { name: 'test-model' } } },
      { name: 'pending', properties: { provisioningState: 'Creating' } }
    ];
  });
  assert.deepEqual(await azure.subscriptions(), [{ id: subscription, name: 'Development', isDefault: true }]);
  const [resource] = await azure.resources(subscription);
  assert.equal(resource.endpoint, endpoint);
  assert.deepEqual(await azure.deployments(subscription, resource.group, resource.name), [{ name: 'my-deployment', model: 'test-model' }]);
  assert.equal(await azure.token(endpoint, subscription), 'synthetic.azure.token');
  assert.equal(await azure.token(endpoint, subscription, true), 'synthetic.azure.token');
  assert.deepEqual(audiences, ['https://ai.azure.com', 'https://cognitiveservices.azure.com']);
});

test('the Foundry picker saves the deployment and subscription without a stored key', { timeout: 30000 }, async t => {
  const h = await harness(t);
  const edge = process.env.PANNRUM_TEST_BROWSER ?? path.join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe');
  const browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: false });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/api/host/azure/**', route => {
    const url = new URL(route.request().url());
    const action = url.pathname.split('/').at(-1);
    if (action !== 'subscriptions') assert.equal(url.searchParams.get('subscription'), subscription);
    if (action === 'deployments') assert.equal(url.searchParams.get('name'), 'foundry-demo');
    return route.fulfill({ json: {
      subscriptions: [{ id: subscription, isDefault: true, name: 'Development' }],
      resources: [{ name: 'foundry-demo', group: 'Research', location: 'eastus', endpoint }],
      deployments: [{ name: 'my-deployment', model: 'test-model' }]
    }[action] });
  });
  await page.goto(h.launch.url);
  await page.getByRole('combobox', { name: 'AI connection' }).getByRole('option', { name: 'Simulated chat' }).waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'AI connections' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Browse Azure AI Foundry' }).click();
  await dialog.getByRole('combobox', { name: 'Foundry resource' }).selectOption({ label: 'foundry-demo · Research · eastus' });
  await dialog.getByRole('combobox', { name: 'Model deployment' }).selectOption('my-deployment');
  await dialog.getByRole('button', { name: 'Use deployment' }).click();
  assert.equal(await dialog.getByLabel('Authentication').inputValue(), 'azure-cli');
  assert.equal(await dialog.getByLabel('Responses endpoint').inputValue(), endpoint);
  assert.equal(await dialog.getByLabel('Model or Azure deployment').inputValue(), 'my-deployment');
  assert.equal(await dialog.getByLabel('API credential').isVisible(), false);
  await dialog.getByRole('button', { name: 'Save connection' }).click();
  await dialog.waitFor({ state: 'hidden' });
  const { value: state } = await h.call('/api/host/state');
  const [profile] = state.profiles;
  assert.equal(profile.azureSubscription, subscription);
  assert.equal(profile.hasCredential, false);
  assert.equal(profile.authHeader, 'azure-cli');
});
