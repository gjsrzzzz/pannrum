import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ListToolsRequestSchema, CallToolRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema,
  McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { pictureTools, runPictureTool } from '../workshop/prompt-tools.mjs';

export const revision = __CARD_REVISION__;
const uri = 'ui://pannrum/canvas-workshop-' + revision + '.html';
const mimeType = 'text/html;profile=mcp-app';
const description = 'Canvas Workshop is the canvas for editable artwork with layers. When it is the active canvas, use create_picture to draw with editable shapes and text. Start blank, open a local project, or choose an example from File.';
const tool = {
  name: 'open_canvas_workshop',
  title: 'Open Canvas Workshop',
  description,
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  outputSchema: { type: 'object', properties: { revision: { type: 'string' } }, required: ['revision'] },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: { ui: { resourceUri: uri }, 'openai/outputTemplate': uri, securitySchemes: [{ type: 'noauth' }] }
};

const pictureTool = {
  ...pictureTools.find(item => item.name === 'create_picture'),
  title: 'Create an editable Canvas Workshop picture',
  description: 'Use this when Canvas Workshop is named or is the active canvas, including in full screen. If the user continues drawing and the active canvas is unclear, use the most recently used Pannrum canvas. For ordinary follow-ups such as “draw a car”, compose editable shapes and text. Use image generation only when explicitly requested. Supply objects in back-to-front order. Group related objects into namedLayers and set layerName on each. Use open_canvas_workshop for a blank canvas.',
  annotations: tool.annotations,
  _meta: tool._meta
};

const resource = { uri, name: 'Canvas Workshop', mimeType, description };

export function createServer({ allowPictureCreation = false, additionalApps = [] } = {}) {
  const workshop = {
    tools: allowPictureCreation ? [tool, pictureTool] : [tool], resources: [resource],
    instructions: allowPictureCreation
      ? 'Use create_picture for an ordinary drawing request in the active Canvas Workshop card. It composes editable objects. Use open_canvas_workshop for a blank editor. Existing pictures and imported files stay inside their cards.'
      : 'Use open_canvas_workshop to open the editor. Artwork and imported files stay inside the card.',
    callTool: callWorkshop,
    readResource: () => ({ contents: [{
      uri, mimeType, text: __CARD_HTML__,
      _meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } },
        'io.pannrum.workspaceFiles': 'canvaswork',
        'openai/widgetDescription': description,
        'openai/widgetCSP': { connect_domains: [], resource_domains: [] } }
    }] })
  };
  const apps = [workshop, ...additionalApps];
  const instructions = apps.map(app => app.instructions);
  if (additionalApps.length) instructions.unshift(
    'For a drawing request, honour the destination the user names. Otherwise use the active Pannrum canvas if the host identifies one. For a continued drawing session, the most recent Pannrum drawing result identifies the canvas to use for follow-ups such as “draw a car” or “draw on the canvas”. Use image generation only when the user explicitly asks for it.'
  );
  const server = new Server({ name: 'pannrum', version: '0.1.0' }, {
    capabilities: { tools: {}, resources: {} },
    instructions: instructions.join('\n')
  });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: apps.flatMap(app => app.tools) }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    const app = apps.find(app => app.tools.some(tool => tool.name === params.name));
    if (!app) throw new McpError(ErrorCode.InvalidParams, 'Unknown Pannrum tool.');
    return app.callTool(params);
  });
  server.setRequestHandler(ListResourcesRequestSchema, () => ({ resources: apps.flatMap(app => app.resources) }));
  server.setRequestHandler(ReadResourceRequestSchema, ({ params }) => {
    const app = apps.find(app => app.resources.some(resource => resource.uri === params.uri)) ??
      additionalApps.find(app => app.matchesResource?.(params.uri));
    if (!app) throw new McpError(ErrorCode.InvalidParams, 'Unknown Pannrum card.');
    return app.readResource(params);
  });
  return server;

  function callWorkshop(params) {
    if (params.name === pictureTool.name) {
      const args = params.arguments ?? {};
      try {
        const summary = runPictureTool(pictureTool.name, args, { create() {} });
        return {
          content: [{ type: 'text', text: `${summary} The picture is editable in Canvas Workshop.` }],
          structuredContent: { revision },
          _meta: { 'pannrum/picture': { id: crypto.randomUUID(), args } }
        };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error.message }] };
      }
    }
    if (Object.keys(params.arguments ?? {}).length)
      throw new McpError(ErrorCode.InvalidParams, 'Call open_canvas_workshop without arguments.');
    return {
      content: [{ type: 'text', text: 'Canvas Workshop is ready.' }],
      structuredContent: { revision }
    };
  }
}
