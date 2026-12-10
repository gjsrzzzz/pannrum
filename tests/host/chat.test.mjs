import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MemoryKV } from '../../src/core/memory.ts';
import { HostChat } from '../../scripts/host/chat.mjs';

test('plugin commands accept a space after the at sign in offline chat', async () => {
  const id = 'christmas-citation';
  const plugins = {
    list: () => [{ id, name: 'Christmas Citation', enabled: true }],
    plugins: new Map([[id, { skills: [] }]]),
    offlineTool: async pluginId => {
      assert.equal(pluginId, id);
      return { id, name: 'handle_prompt', resourceUri: 'ui://christmas-citation/viewer.html' };
    },
    call: async (pluginId, name, args) => {
      assert.equal(pluginId, id);
      assert.equal(name, 'handle_prompt');
      assert.deepEqual(args, { prompt: 'tell me about the reader' });
      return { content: [{ type: 'text', text: 'Page 7 · The Reader' }] };
    }
  };
  const chat = new HostChat({ store: new MemoryKV(), plugins, profiles: async () => undefined });
  const events = [];
  const result = await chat.send({
    message: '@ pannrum christmas citation tell me about the reader', pluginIds: []
  }, event => events.push(event));
  assert.equal(result.messages.at(-1).text, 'Page 7 · The Reader');
  assert.deepEqual(result.pluginIds, []);
  assert.equal(events.find(event => event.type === 'tool-result')?.resourceUri, 'ui://christmas-citation/viewer.html');
});

test('Azure CLI authorization retries the alternate audience and leaves replay independent of sign-in', async t => {
  const recordings = path.resolve('.tmp/azure-cache-' + crypto.randomUUID());
  t.after(() => fs.rm(recordings, { recursive: true, force: true }));
  const tokens = [], headers = [], progress = [];
  const emit = event => { if (event.type === 'status') progress.push(event.message); };
  const chat = new HostChat({
    store: new MemoryKV(), recordings, plugins: { tools: async () => ({ tools: [], mapping: {} }) },
    profiles: async () => ({
      id: 'azure-test', endpoint: 'https://sample.openai.azure.com/openai/v1/responses',
      authHeader: 'azure-cli', effort: 'none', model: 'deployment-name',
      getCredential: async alternate => {
        assert.equal(progress.at(-1), 'Getting token from Azure CLI…');
        tokens.push(alternate);
        return alternate ? 'alternate-token' : 'primary-token';
      }
    }),
    fetcher: async (_url, init) => {
      assert.equal(progress.at(-1), 'Requesting AI');
      headers.push(init.headers.Authorization);
      assert.equal(init.redirect, 'error');
      const request = JSON.parse(init.body);
      assert.equal(request.model, 'deployment-name');
      assert.equal(request.reasoning, undefined);
      assert.equal(request.service_tier, undefined);
      return headers.length === 1 ? new Response('', { status: 401 }) :
        Response.json({ status: 'completed', output_text: 'Azure is ready.' });
    }
  });
  const input = { message: 'Hello from Pannrum.', pluginIds: [] };
  const live = await chat.send({ ...input, mode: 'auto' }, emit);
  const replay = await chat.send({ ...input, mode: 'replay' }, emit);
  assert.equal(live.messages.at(-1).text, 'Azure is ready.');
  assert.equal(replay.messages.at(-1).query.source, 'replay');
  assert.deepEqual(tokens, [false, true]);
  assert.deepEqual(headers, ['Bearer primary-token', 'Bearer alternate-token']);
  assert.deepEqual(progress, ['Getting token from Azure CLI…', 'Requesting AI', 'Getting token from Azure CLI…', 'Requesting AI']);
});

test('Azure CLI retries a forbidden response with an explicit token audience error', async () => {
  const audiences = [];
  const chat = new HostChat({
    store: new MemoryKV(), plugins: { tools: async () => ({ tools: [], mapping: {} }) },
    profiles: async () => ({
      id: 'azure-test', endpoint: 'https://sample.openai.azure.com/openai/v1/responses',
      authHeader: 'azure-cli', effort: 'none', model: 'deployment-name',
      getCredential: async alternate => { audiences.push(alternate); return alternate ? 'legacy-token' : 'foundry-token'; }
    }),
    fetcher: async (_url, init) => init.headers.Authorization === 'Bearer foundry-token'
      ? Response.json({ error: { code: 'InvalidAuthenticationTokenAudience' } },
        { status: 403, headers: { 'x-ms-error-code': 'Forbidden' } })
      : Response.json({ status: 'completed', output_text: 'Azure is ready.' })
  });
  const result = await chat.send({ message: 'Hello from Pannrum.', pluginIds: [], mode: 'live' });
  assert.equal(result.messages.at(-1).text, 'Azure is ready.');
  assert.deepEqual(audiences, [false, true]);
});

test('Azure CLI shows a forbidden request ID and firewall hint without leaking the provider body', async () => {
  const audiences = [], logged = [];
  const chat = new HostChat({
    store: new MemoryKV(), plugins: { tools: async () => ({ tools: [], mapping: {} }) },
    log: { write: async entry => logged.push(entry) },
    profiles: async () => ({
      id: 'azure-test', endpoint: 'https://sample.openai.azure.com/openai/v1/responses',
      authHeader: 'azure-cli', effort: 'none', model: 'deployment-name',
      getCredential: async alternate => { audiences.push(alternate); return 'fixture-token'; }
    }),
    fetcher: async () => Response.json({ error: { code: 'Forbidden', message: 'Access denied due to Virtual Network/Firewall rules. private provider text' } },
      { status: 403, headers: { 'x-ms-request-id': 'test-request-403' } })
  });
  await assert.rejects(chat.send({ message: 'Hello from Pannrum.', pluginIds: [], mode: 'live' }), error => {
    assert.match(error.message, /HTTP 403.*while generating a chat reply.*Azure code Forbidden.*Request ID test-request-403.*firewall/i);
    assert.doesNotMatch(error.message, /private provider text/);
    return true;
  });
  assert.deepEqual(audiences, [false]);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].status, 403);
  assert.equal(logged[0].requestId, 'test-request-403');
  assert.doesNotMatch(JSON.stringify(logged), /private provider text|fixture-token/);
});

test('non-Azure authorization errors do not expose or log provider response bodies', async () => {
  const logged = [];
  const chat = new HostChat({
    store: new MemoryKV(), plugins: { tools: async () => ({ tools: [], mapping: {} }) },
    log: { write: async entry => logged.push(entry) },
    profiles: async () => ({ endpoint: 'https://example.invalid/responses', credential: 'fixture-key', model: 'test' }),
    fetcher: async () => Response.json({ error: { code: 'Forbidden', message: 'private denial details' } },
      { status: 403, headers: { 'x-request-id': 'request-403' } })
  });

  await assert.rejects(chat.send({ message: 'Hello.', pluginIds: [], mode: 'live' }), error => {
    assert.match(error.message, /HTTP 403 while generating a chat reply/);
    assert.doesNotMatch(error.message, /private denial details/);
    return true;
  });
  assert.equal(logged.length, 1);
  assert.equal(logged[0].code, 'Forbidden');
  assert.equal(logged[0].requestId, 'request-403');
  assert.doesNotMatch(JSON.stringify(logged), /private denial details|fixture-key/);
});

test('Responses tool loop preserves reasoning, activates skills, streams and replays exact SHA matches', async t => {
  const recordings = path.resolve('.tmp/host-cache-' + crypto.randomUUID());
  t.after(() => fs.rm(recordings, { recursive: true, force: true }));
  const store = new MemoryKV(); let requests = 0, actions = 0;
  const plugins = { plugins: new Map([['sample', { skills: [{ name: 'writing', description: 'Write clearly', content: 'Use plain language.' }] }]]),
    tools: async () => ({ tools: [{ type: 'function', name: 'sample__read', parameters: { type: 'object', properties: {} }, strict: false }], mapping: { sample__read: { id: 'sample', name: 'read' } } }),
    call: async () => { actions++; return { content: [{ type: 'text', text: 'Stable local result' }], _meta: { secret: 'Never send UI metadata to the model' } }; } };
  const fetcher = async (url, init) => {
    requests++; assert.equal(url, 'https://azure.example/openai/v1/responses'); assert.equal(init.headers['api-key'], 'synthetic-key'); assert.equal(init.headers.Authorization, undefined);
    const body = JSON.parse(init.body); assert.equal(body.store, false); assert.ok(body.input[0].content.includes('Use plain language.'));
    const last = body.input.at(-1);
    const output = last.type === 'function_call_output' ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Finished.' }] }] : [
      { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'encrypted-reasoning' },
      { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'sample__read', arguments: '{}' }];
    if (last.type === 'function_call_output') { assert.ok(body.input.some(i => i.encrypted_content === 'encrypted-reasoning')); assert.ok(!last.output.includes('Never send UI metadata')); }
    const payload = { status: 'completed', output, usage: { input_tokens: 100, output_tokens: 30, output_tokens_details: { reasoning_tokens: 5 } }, service_tier: 'fast' };
    const events = [{ type: 'response.output_text.delta', delta: last.type === 'function_call_output' ? 'Finished.' : '' }, { type: 'response.completed', response: payload }];
    return new Response(events.map(e => 'data: ' + JSON.stringify(e) + '\n\n').join(''), { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const chat = new HostChat({ store, plugins, recordings, fetcher, profiles: async () => ({ id: 'azure-test', endpoint: 'https://azure.example/openai/v1/responses', model: 'test-deployment', effort: 'none', tier: 'fast', credential: 'synthetic-key', authHeader: 'api-key' }) });
  const input = { message: 'Read the local information', pluginIds: ['sample'], skillIds: ['sample/writing'], uiContext: { sample: { revision: 'abc' } } };
  const events = []; const recorded = await chat.send({ ...input, chatId: 'recorded-chat', mode: 'auto' }, e => events.push(e));
  assert.equal(requests, 2); assert.equal(actions, 1); assert.equal(recorded.messages.at(-1).query.inputTokens, 200); assert.equal(recorded.messages.at(-1).query.reasoningTokens, 10);
  assert.ok(events.some(e => e.type === 'estimate' && e.estimatedInputTokens > 0)); assert.ok(events.some(e => e.type === 'delta' && e.text === 'Finished.'));
  const replay = await chat.send({ ...input, chatId: 'replayed-chat', mode: 'replay' });
  assert.equal(requests, 2, 'Replay makes zero provider requests'); assert.equal(actions, 2, 'Recorded model decisions still execute local tools'); assert.equal(replay.messages.at(-1).query.source, 'replay');
  await assert.rejects(chat.send({ ...input, message: 'A different prompt', chatId: 'missing-chat', mode: 'replay' }), /No AI recording matches/);
  assert.equal(requests, 2);
  await chat.send({ ...input, chatId: 'live-chat', mode: 'live' }); assert.equal(requests, 4, 'Live bypasses matching recordings');
});

test('completed tools survive a later API failure and are included when continuing', async () => {
  const store = new MemoryKV(); let attempt = 0, calls = 0;
  const plugins = { plugins: new Map([['sample', { skills: [] }]]), tools: async () => ({ tools: [], mapping: { sample__edit: { id: 'sample', name: 'edit' } } }), call: async () => { calls++; return { content: [{ type: 'text', text: 'Saved.' }] }; } };
  const chat = new HostChat({ store, plugins, profiles: async () => ({ endpoint: 'https://example.invalid/responses', credential: 'test', model: 'test' }), fetcher: async (_url, init) => {
    attempt++;
    if (attempt === 2) return new Response('', { status: 503 });
    if (attempt === 3) { const body = JSON.parse(init.body); assert.ok(body.input.some(i => i.type === 'function_call_output' && i.output.includes('Saved.'))); assert.ok(body.input.some(i => i.role === 'system' && i.content.includes('already'))); }
    return Response.json({ status: 'completed', output: attempt === 1 ? [{ type: 'function_call', name: 'sample__edit', call_id: 'edit-1', arguments: '{}' }] : [{ type: 'message', content: [{ type: 'output_text', text: 'The earlier edit is saved.' }] }] });
  } });
  const input = { chatId: 'failure-chat', pluginIds: ['sample'], message: 'Make an edit', mode: 'live' };
  await assert.rejects(chat.send(input), /HTTP 503/); assert.equal(calls, 1); assert.ok(await store.get('host/pending/failure-chat'));
  await chat.send({ ...input, message: 'What happened?' }); assert.equal(calls, 1); assert.equal(await store.get('host/pending/failure-chat'), undefined);
});

test('provider validation errors identify the rejected plugin tool and log safe details', async () => {
  const logged = [];
  const plugins = {
    list: () => [{ id: 'sample-plugin', name: 'Sample Editor' }],
    plugins: new Map([['sample-plugin', { skills: [] }]]),
    tools: async () => ({
      tools: [{ type: 'function', name: 'sample_plugin__format_text', parameters: { type: 'object' } }],
      mapping: { sample_plugin__format_text: { id: 'sample-plugin', name: 'format_text' } }
    })
  };
  const chat = new HostChat({
    store: new MemoryKV(), plugins, log: { path: 'C:\\logs\\host.log', write: async entry => logged.push(entry) },
    profiles: async () => ({ endpoint: 'https://example.invalid/responses', credential: 'synthetic-key', model: 'test', authHeader: 'api-key' }),
    fetcher: async () => Response.json({ error: {
      code: 'invalid_json_schema', param: 'tools[0].parameters.properties.font.pattern',
      message: "Invalid schema for function 'sample_plugin__format_text': pattern is not a valid regex"
    } }, { status: 400, headers: { 'x-request-id': 'request-400' } })
  });

  await assert.rejects(chat.send({ message: 'Format this.', pluginIds: ['sample-plugin'], mode: 'live' }), error => {
    assert.match(error.message, /Sample Editor plugin.*format_text.*HTTP 400.*not a valid regex/i);
    assert.match(error.message, /Details were logged to C:\\logs\\host\.log/);
    return true;
  });
  assert.equal(logged.length, 1);
  assert.deepEqual({ status: logged[0].status, code: logged[0].code, param: logged[0].param,
    pluginId: logged[0].pluginId, tool: logged[0].tool, requestId: logged[0].requestId }, {
    status: 400, code: 'invalid_json_schema', param: 'tools[0].parameters.properties.font.pattern',
    pluginId: 'sample-plugin', tool: 'format_text', requestId: 'request-400'
  });
  assert.doesNotMatch(JSON.stringify(logged), /synthetic-key/);
});

test('provider validation errors without tool attribution name enabled plugins', async () => {
  const logged = [];
  const plugins = {
    list: () => [{ id: 'sample-plugin', name: 'Sample Editor' }],
    plugins: new Map([['sample-plugin', { skills: [] }]]),
    tools: async () => ({ tools: [{ type: 'function', name: 'sample_plugin__read', parameters: { type: 'object' } }],
      mapping: { sample_plugin__read: { id: 'sample-plugin', name: 'read' } } })
  };
  const chat = new HostChat({
    store: new MemoryKV(), plugins, log: { path: 'host.log', write: async entry => logged.push(entry) },
    profiles: async () => ({ endpoint: 'https://example.invalid/responses', credential: 'synthetic-key', model: 'test' }),
    fetcher: async () => Response.json({ error: { message: 'The request could not be validated.' } }, { status: 400 })
  });

  await assert.rejects(chat.send({ message: 'Read this.', pluginIds: ['sample-plugin'], mode: 'live' }), error => {
    assert.match(error.message, /HTTP 400.*request could not be validated.*Sample Editor/i);
    return true;
  });
  assert.equal(logged.length, 1);
  assert.equal(logged[0].pluginId, undefined);
  assert.doesNotMatch(JSON.stringify(logged), /synthetic-key/);
});

test('plugin tool exceptions and error results are written to the host log', async () => {
  for (const failure of ['throw', 'result']) {
    const logged = [];
    const plugins = {
      plugins: new Map([['sample-plugin', { skills: [] }]]),
      tools: async () => ({ tools: [{ type: 'function', name: 'sample_plugin__read', parameters: { type: 'object' } }],
        mapping: { sample_plugin__read: { id: 'sample-plugin', name: 'read' } } }),
      call: async () => {
        if (failure === 'throw') throw Error('Plugin transport failed.');
        return { isError: true, content: [{ type: 'text', text: 'Plugin returned an error.' }] };
      }
    };
    let requests = 0;
    const chat = new HostChat({
      store: new MemoryKV(), plugins, log: { path: 'host.log', write: async entry => logged.push(entry) },
      profiles: async () => ({ endpoint: 'https://example.invalid/responses', credential: 'synthetic-key', model: 'test' }),
      fetcher: async () => Response.json({ status: 'completed', output: requests++ === 0 ? [
        { type: 'function_call', name: 'sample_plugin__read', call_id: 'read-1', arguments: '{}' }
      ] : [{ type: 'message', content: [{ type: 'output_text', text: 'Finished.' }] }] })
    });
    await chat.send({ message: 'Read this.', pluginIds: ['sample-plugin'], mode: 'live' });
    assert.equal(logged.length, 1, failure);
    assert.equal(logged[0].pluginId, 'sample-plugin', failure);
    assert.equal(logged[0].tool, 'read', failure);
    assert.match(logged[0].message, failure === 'throw' ? /transport failed/ : /returned an error/);
  }
});

test('a tagged Canvas Workshop turn routes the model tool to the active card and waits for its result', async () => {
  const store = new MemoryKV();
  const plugins = {
    list: () => [{ id: 'canvas-workshop', name: 'Canvas Workshop', enabled: true }],
    plugins: new Map([['canvas-workshop', { skills: [{ name: 'canvas-workshop', description: 'Create art', content: 'Compose in layers.' }] }]]),
    tools: async ids => {
      assert.deepEqual(ids, ['canvas-workshop']);
      return { tools: [], mapping: {} };
    }
  };
  const chat = new HostChat({ store, plugins, profiles: async () => ({ endpoint: 'https://example.invalid/responses', credential: 'test', model: 'test' }), fetcher: async (_url, init) => {
    const body = JSON.parse(init.body);
    assert.ok(body.tools.some(tool => tool.name === 'canvas_workshop__create_picture'));
    assert.ok(body.input[0].content.includes('Compose in layers.'));
    const last = body.input.at(-1);
    if (last.type === 'function_call_output') {
      assert.match(last.output, /Picture created by card/);
      return Response.json({ status: 'completed', output_text: 'The picture is ready.' });
    }
    assert.equal(last.content, 'Create a picture.');
    return Response.json({ status: 'completed', output: [{ type: 'function_call', call_id: 'create', name: 'canvas_workshop__create_picture', arguments: '{"title":"Night"}' }] });
  } });
  const result = await chat.send({
    message: '@pannrum canasworkshop Create a picture.', pluginIds: ['other-plugin'], mode: 'live',
    callApp: async (id, name, args) => {
      assert.equal(id, 'canvas-workshop');
      assert.equal(name, 'create_picture');
      assert.deepEqual(args, { title: 'Night' });
      return { content: [{ type: 'text', text: 'Picture created by card' }] };
    }
  });
  assert.equal(result.messages.at(-1).text, 'The picture is ready.');
});
