import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ListToolsRequestSchema, CallToolRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema,
  McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { pictureTools, runPictureTool } from '../workshop/prompt-tools.mjs';

export const revision = __CARD_REVISION__;
const uri = 'ui://pannrum/canvas-workshop-' + revision + '.html';
const mimeType = 'text/html;profile=mcp-app';
const description = 'An editable canvas with layers, drawing tools and image export. Start on a blank canvas, open a local project, or choose an example from File.';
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
  description: 'Use this tool when asked to draw, design, or populate a canvas. It opens Canvas Workshop with your drawing as editable objects. Supply positioned shapes and text in back-to-front order. For complex pictures, use namedLayers to group the objects and layerName to assign each one. Use the open tool only when the user wants a blank canvas.',
  annotations: tool.annotations,
  _meta: tool._meta
};

export function createServer({ allowPictureCreation = false } = {}) {
  const server = new Server({ name: 'pannrum', version: '0.1.0' }, {
    capabilities: { tools: {}, resources: {} },
    instructions: allowPictureCreation
      ? 'Use create_picture for requests to draw or populate the canvas. Use open_canvas_workshop to open a blank editor. Existing pictures and imported files stay inside their cards.'
      : 'Use open_canvas_workshop to open the editor. Artwork and imported files stay inside the card.'
  });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: allowPictureCreation ? [tool, pictureTool] : [tool] }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    if (allowPictureCreation && params.name === pictureTool.name) {
      const args = params.arguments ?? {};
      try {
        const summary = runPictureTool(pictureTool.name, args, { create() {} });
        return {
          content: [{ type: 'text', text: summary }],
          structuredContent: { revision },
          _meta: { 'pannrum/picture': { id: crypto.randomUUID(), args } }
        };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error.message }] };
      }
    }
    if (params.name !== tool.name || Object.keys(params.arguments ?? {}).length)
      throw new McpError(ErrorCode.InvalidParams, 'Call open_canvas_workshop without arguments.');
    return {
      content: [{ type: 'text', text: 'Canvas Workshop is ready.' }],
      structuredContent: { revision }
    };
  });
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{ uri, name: 'Canvas Workshop', mimeType, description }]
  }));
  server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
    if (params.uri !== uri) throw new McpError(ErrorCode.InvalidParams, 'Unknown Canvas Workshop card.');
    return { contents: [{
      uri, mimeType, text: __CARD_HTML__,
      _meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } },
        'openai/widgetDescription': description,
        'openai/widgetCSP': { connect_domains: [], resource_domains: [] } }
    }] };
  });
  return server;
}
