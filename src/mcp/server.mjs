import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ListToolsRequestSchema, CallToolRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema,
  McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';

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

export function createServer() {
  const server = new Server({ name: 'pannrum', version: '0.1.0' }, {
    capabilities: { tools: {}, resources: {} },
    instructions: 'Use open_canvas_workshop to open the editor. Artwork and imported files stay inside the card.'
  });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [tool] }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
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
