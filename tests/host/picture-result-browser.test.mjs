import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { makeDrawingLink } from '../../src/workshop/drawing-link.mjs';
import { diagnosticFor, diagnosticLink } from '../../src/workshop/request-diagnostic.mjs';

const draft = {
  id: '98b3d1f7-2da5-477c-9fe6-f68950fe1fc4',
  args: { title: 'Winter painting', width: 360, height: 240, background: '#FFFFFF', layers: [
    { kind: 'Rectangle', Name: 'Green tree', X: 48, Y: 40, Width: 80, Height: 100, Color: '#146942' },
    { kind: 'Star', Name: 'Golden star', X: 56, Y: 12, Width: 24, Height: 24, Color: '#E3A029' }
  ] }
};
const revision = 'fde6040c9582a305';
const result = { content: [], structuredContent: { revision, picture: draft } };
const legacy = { content: [], structuredContent: { revision }, _meta: { 'pannrum/picture': draft } };

const host = `<!doctype html><iframe title="Canvas Workshop" width="360" height="640"></iframe><script>
  const frame = document.querySelector('iframe');
  addEventListener('message', ({ source, data }) => {
    if (source !== frame.contentWindow || data.method !== 'ui/initialize') return;
    source.postMessage({ jsonrpc: '2.0', id: data.id, result: {
      protocolVersion: data.params.protocolVersion,
      hostInfo: { name: new URLSearchParams(location.search).get('host') || 'Drawing test host', version: '1.0.0' }, hostCapabilities: {},
      hostContext: { displayMode: 'inline', containerDimensions: { width: 360, height: 640 },
        toolInfo: { tool: { name: 'create_picture', inputSchema: { type: 'object' } } } }
    } }, '*');
  });
  window.deliver = result => frame.contentWindow.postMessage({ jsonrpc: '2.0',
    method: 'ui/notifications/tool-result', params: result }, '*');
  window.deliverInput = args => frame.contentWindow.postMessage({ jsonrpc: '2.0',
    method: 'ui/notifications/tool-input', params: { arguments: args } }, '*');
  window.announce = globals => frame.contentWindow.dispatchEvent(new frame.contentWindow.CustomEvent('openai:set_globals', {
    detail: { globals }
  }));
  frame.src = '/card';
</script>`;

test('a generated drawing loads regardless of which result channel reaches the editor first', { timeout: 45000 }, async t => {
  const browser = await chromium.launch({
    executablePath: process.env.PANNRUM_TEST_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  t.after(() => browser.close());
  const html = await readFile('dist/card.html', 'utf8');
  async function launch(subtest, openai, hostName = '') {
    const page = await browser.newPage({ viewport: { width: 420, height: 760 }, hasTouch: true });
    subtest.after(() => page.close());
    page.setDefaultTimeout(4500);
    if (openai) await page.addInitScript(openai => {
      if (location.pathname === '/card') window.openai = openai;
    }, openai);
    await page.route('http://localhost/**', route => route.fulfill({ contentType: 'text/html',
      body: new URL(route.request().url()).pathname === '/card' ? html : host }));
    await page.goto('http://localhost/?host=' + encodeURIComponent(hostName));
    return { page, card: page.frameLocator('iframe') };
  }
  async function assertPainted(page, card, objects = 2) {
    await card.getByText(`${objects} objects`, { exact: true }).waitFor();
    await card.locator('.document-name').filter({ hasText: draft.args.title }).waitFor();
    await page.waitForFunction(() => {
      const canvas = document.querySelector('iframe').contentDocument.querySelector('canvas[aria-label="Artwork canvas"]');
      if (!canvas) return false;
      const [red, green, blue] = canvas.getContext('2d').getImageData(canvas.width / 4, canvas.height / 3, 1, 1).data;
      return red === 20 && green === 105 && blue === 66;
    });
  }

  await t.test('a completed result in ChatGPT globals survives a card reload without a tool-result notification', async subtest => {
    const { page, card } = await launch(subtest, { toolOutput: result.structuredContent });
    await assertPainted(page, card);
    await page.reload();
    await assertPainted(page, card);
  });

  await t.test('a late MCP result imports once, even when ChatGPT also publishes legacy metadata', async subtest => {
    const { page, card } = await launch(subtest);
    await card.getByText('Opening the drawing from chat…', { exact: true }).waitFor();
    await page.evaluate(result => window.deliver(result), result);
    await assertPainted(page, card);
    await page.evaluate(legacy => window.announce({ toolResponseMetadata: { mcp_tool_result: legacy } }), legacy);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    assert.equal(await card.getByRole('navigation', { name: 'Open pictures' }).count(), 0);
  });

  await t.test('saved tool input can draw immediately when ChatGPT has no drawing result', async subtest => {
    const { page, card } = await launch(subtest, { toolInput: draft.args, toolOutput: { revision } });
    await assertPainted(page, card);
    await card.getByText('Opened Winter painting from the drawing request.', { exact: true }).waitFor();
    const { title, ...rest } = draft.args;
    const reordered = { ...result, structuredContent: { revision, picture: { ...draft, args: { ...rest, title } } } };
    await page.evaluate(reordered => window.deliver(reordered), reordered);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    assert.equal(await card.getByRole('navigation', { name: 'Open pictures' }).count(), 0);
  });

  await t.test('final MCP tool input paints without waiting for a result', async subtest => {
    const { page, card } = await launch(subtest);
    await card.getByText('Opening the drawing from chat…', { exact: true }).waitFor();
    const ornaments = Array.from({ length: 96 }, (_, index) => ({
      kind: 'Ellipse', Name: 'Ornament ' + index, X: 150 + index % 12 * 12, Y: 40 + Math.floor(index / 12) * 12,
      Width: 6, Height: 6, Color: '#A82044'
    }));
    await page.evaluate(args => window.deliverInput(args), { ...draft.args, layers: [...draft.args.layers, ...ornaments] });
    await assertPainted(page, card, 98);
  });

  await t.test('a 55-object drawing opens directly with no ChatGPT bridge', async subtest => {
    const page = await browser.newPage({ viewport: { width: 420, height: 760 }, hasTouch: true });
    subtest.after(() => page.close());
    page.setDefaultTimeout(4500);
    const ornaments = Array.from({ length: 53 }, (_, index) => ({
      kind: 'Ellipse', Name: 'Ornament ' + index, X: 150 + index % 10 * 12, Y: 40 + Math.floor(index / 10) * 12,
      Width: 6, Height: 6, Color: '#A82044'
    }));
    const args = { ...draft.args, title: 'Winter painting ❄', layers: [...draft.args.layers, ...ornaments] };
    await page.route('http://localhost/workshop', route => route.fulfill({ contentType: 'text/html', body: html }));
    const link = await makeDrawingLink('http://localhost/workshop', args);
    await page.goto(link);
    await page.getByText('55 objects', { exact: true }).waitFor();
    await page.getByText(args.title, { exact: true }).waitFor();
    await page.reload();
    await page.getByText('55 objects', { exact: true }).waitFor();
    await page.goto('http://localhost/workshop#drawing=not-gzip');
    await page.getByRole('alert').filter({ hasText: 'drawing link could not be opened' }).waitFor();
    await page.getByText('55 objects', { exact: true }).waitFor();
    assert.equal(await page.getByRole('dialog', { name: 'Canvas Workshop request details' }).count(), 0);
    const diagnostic = diagnosticFor('create_picture', 'invalid_drawing', revision);
    await page.goto(diagnosticLink('http://localhost/workshop', diagnostic));
    const details = page.getByRole('dialog', { name: 'Canvas Workshop request details' });
    await details.waitFor();
    assert.deepEqual(JSON.parse(await details.getByLabel('Diagnostic report').inputValue()), diagnostic);
  });

  await t.test('missing data shows an error, and a later compatible legacy result can still load', async subtest => {
    const { page, card } = await launch(subtest);
    await card.getByText('Opening the drawing from chat…', { exact: true }).waitFor();
    await page.evaluate(revision => window.deliver({ content: [], structuredContent: { revision } }), revision);
    await card.getByRole('alert').filter({ hasText: 'ChatGPT’s result did not include the drawing.' }).waitFor();
    await page.evaluate(legacy => window.announce({ toolResponseMetadata: { call_tool_result: legacy } }), legacy);
    await assertPainted(page, card);
    assert.equal(await card.getByRole('alert').count(), 0);
    assert.equal(await card.getByRole('dialog', { name: 'Canvas Workshop request details' }).count(), 0);
  });

  await t.test('ChatGPT gets a rejection dialog and records missing data once without recording the drawing', async subtest => {
    const { page, card } = await launch(subtest, undefined, 'ChatGPT');
    const reports = [];
    await page.route('https://pannrum.jalindi.com/canvas-diagnostics', async route => {
      if (route.request().method() === 'POST') reports.push(route.request().postDataJSON());
      await route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } });
    });
    const details = card.getByRole('dialog', { name: 'Canvas Workshop request details' });
    await card.getByText('Opening the drawing from chat…', { exact: true }).waitFor();
    await page.evaluate(revision => {
      const incomplete = { content: [], structuredContent: { revision } };
      window.deliver(incomplete);
      window.announce({ toolResponseMetadata: { call_tool_result: incomplete } });
    }, revision);
    await details.getByText('This error was logged.', { exact: true }).waitFor();
    const clientReport = JSON.parse(await details.getByLabel('Diagnostic report').inputValue());
    assert.equal(clientReport.code, 'missing_result');
    assert.deepEqual(reports, [clientReport]);
    assert.deepEqual(Object.keys(clientReport).sort(), ['code', 'reference', 'revision', 'stage', 'timestamp', 'tool']);
    await details.getByRole('button', { name: 'Close', exact: true }).click();

    const serverReport = diagnosticFor('create_picture', 'invalid_arguments', revision);
    await page.evaluate(diagnostic => window.deliver({ isError: true,
      content: [{ type: 'text', text: 'Check the drawing dimensions.' }],
      _meta: { 'pannrum/requestDiagnostic': diagnostic } }), serverReport);
    await details.getByText('Check the drawing dimensions.', { exact: true }).waitFor();
    assert.deepEqual(JSON.parse(await details.getByLabel('Diagnostic report').inputValue()), serverReport);
    assert.deepEqual(reports, [clientReport]);
  });
});
