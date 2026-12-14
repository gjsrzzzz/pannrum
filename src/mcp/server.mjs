import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ListToolsRequestSchema, CallToolRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema,
  McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { appendTool, preparePictureAppend, pictureTools, rapidDragLockGuidance, rapidMarginGuidance, runPictureTool } from '../workshop/prompt-tools.mjs';
import { canvasServiceOrigin } from '../workshop/canvas-inbox.mjs';
import { makeDrawingLink } from '../workshop/drawing-link.mjs';
import { diagnosticFor, diagnosticLink } from '../workshop/request-diagnostic.mjs';

export const revision = __CARD_REVISION__;
const uri = 'ui://pannrum/canvas-workshop-' + revision + '.html';
// Public hosts may cache a tool's template URI across releases. Serve the same
// editor as the current tool result, preserving the URI the host requested.
const workshopTemplate = /^ui:\/\/pannrum\/canvas-workshop-[0-9a-f]{16}\.html$/;
const mimeType = 'text/html;profile=mcp-app';
const description = 'Canvas Workshop is the canvas for editable artwork with layers. Start blank, open a local project, or choose an example from File.';
const tool = {
  name: 'open_canvas_workshop',
  title: 'Open Canvas Workshop',
  description,
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  outputSchema: { type: 'object', properties: { revision: { type: 'string' }, recoveryUrl: { type: 'string' } }, required: ['revision'] },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: { ui: { resourceUri: uri }, 'openai/outputTemplate': uri, securitySchemes: [{ type: 'noauth' }] }
};

// Public MCP clients receive tool schemas directly, without the desktop skill loader.
const createPicture = pictureTools.find(item => item.name === 'create_picture');
const rapidExample = [
  'group Badge',
  'size 400 x 120',
  'ellipse avatar 80 x 80 #336677',
  'text name "Alex" 230 x 48 #142E32 28',
  'avatar.left = 20',
  'avatar.top = 20',
  'name.left -> avatar.right + 16',
  'name.top -> avatar.top + 12',
  'name.width = spring',
  'name.right = 18'
].join('\n');
const pictureTool = {
  ...createPicture,
  inputSchema: {
    ...createPicture.inputSchema,
    properties: {
      ...createPicture.inputSchema.properties,
      rapidText: {
        ...createPicture.inputSchema.properties.rapidText,
        description: 'For a connected layout, supply one complete Rapid Group instead of duplicating its objects in layers. Write one statement per line. Use 2–250 shapes or text objects with unique IDs, dimensions and hex colours. Connect edges on the same axis. Use spring for flexible sizes. ' + rapidMarginGuidance + ' ' + rapidDragLockGuidance + '\nExample for a 400 x 120 canvas\n' + rapidExample,
        examples: [rapidExample]
      }
    }
  },
  title: 'Create an editable Canvas Workshop picture',
  description: 'Create a new editable drawing and open it in its own Canvas Workshop card in one call. For an ordinary new drawing such as “draw a car”, compose editable shapes and text. To add artwork to an existing picture, use append_to_picture. Use image generation only when explicitly requested. Supply objects in back-to-front order. Group related objects into namedLayers and set layerName on each. For a connected Rapid Group supply rapidText with a complete group definition. Use open_canvas_workshop only when the user asks for a blank canvas.',
  outputSchema: {
    type: 'object',
    properties: {
      revision: { type: 'string' },
      recoveryUrl: { type: 'string' },
      picture: {
        type: 'object',
        properties: { id: { type: 'string' }, args: createPicture.inputSchema },
        required: ['id', 'args']
      }
    },
    required: ['revision', 'picture']
  },
  annotations: tool.annotations,
  _meta: { ...tool._meta, 'openai/toolInvocation/invoking': 'Preparing an editable drawing…',
    'openai/toolInvocation/invoked': 'Drawing prepared for Canvas Workshop' }
};

const resource = { uri, name: 'Canvas Workshop', mimeType, description };
const append = {
  ...appendTool,
  title: 'Add artwork to an existing picture',
  outputSchema: {
    type: 'object',
    properties: {
      applied: { type: 'boolean' },
      reason: { enum: ['missing_destination', 'unavailable', 'refused', 'unconfirmed'] },
      artwork: { type: 'string' }
    },
    required: ['applied']
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  _meta: {
    securitySchemes: [{ type: 'noauth' }],
    'openai/toolInvocation/invoking': 'Sending artwork to Canvas Workshop…',
    'openai/toolInvocation/invoked': 'Canvas Workshop addition result'
  }
};

export function createServer({ allowPictureCreation = false, additionalApps = [], deliverArtwork, workshopUrl, logDiagnostic } = {}) {
  const connectDomains = deliverArtwork ? [canvasServiceOrigin] : [];
  const workshop = {
    tools: allowPictureCreation ? [tool, pictureTool, append] : [tool], resources: [resource],
    instructions: allowPictureCreation
      ? 'Use create_picture for a new drawing and append_to_picture to add ordinary objects or a Rapid Group to an existing drawing. Both can combine layers and rapidText. When a request is rejected, report the reason and preserve its reference ID and View request details link verbatim. A successful create_picture result means the drawing is prepared. Include recoveryUrl verbatim as an Open drawing in browser link. For append_to_picture, copy the exact destination from the current Canvas Workshop context. Say the artwork was added only when applied is true. If applied is false and artwork was returned, provide its JSON verbatim for Home → Paste artwork in the existing picture. If the reason is unconfirmed, ask the user to check the picture before pasting or retrying. Never open a new drawing to work around a failed addition. For a request to open a blank editor, call open_canvas_workshop directly as the only tool in the turn. Include its recoveryUrl verbatim as an Open Canvas Workshop in browser link and describe the card as available to open. The tool result alone does not confirm that the client rendered the card. To change links in an existing group, use its supplied update text and return a patch for Arrange → Rapid Text. Keep the update header, IDs and unchanged flags. ' + rapidDragLockGuidance
      : 'Use open_canvas_workshop to open the editor. Artwork and imported files stay inside the card.',
    callTool: callWorkshop,
    readResource: ({ uri: requestedUri }) => ({ contents: [{
      uri: requestedUri, mimeType, text: __CARD_HTML__,
      _meta: { ui: { prefersBorder: false, csp: { connectDomains, resourceDomains: [] } },
        'io.pannrum.workspaceFiles': 'canvaswork',
        'openai/widgetDescription': description,
        'openai/widgetCSP': { connect_domains: connectDomains, resource_domains: [] } }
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
    if (!app && allowPictureCreation && workshopTemplate.test(params.uri))
      return workshop.readResource(params);
    if (!app) throw new McpError(ErrorCode.InvalidParams, 'Unknown Pannrum card.');
    return app.readResource(params);
  });
  return server;

  function rejection(toolName, code, message, options) {
    if (!logDiagnostic) return { content: [{ type: 'text', text: message }] };
    const diagnostic = diagnosticFor(toolName, code, revision, options);
    logDiagnostic(diagnostic);
    const link = workshopUrl ? `\n[View request details](${diagnosticLink(workshopUrl, diagnostic)})` : '';
    return {
      content: [{ type: 'text', text: `${message}\nReference ${diagnostic.reference}.${link}` }],
      _meta: { 'pannrum/requestDiagnostic': diagnostic }
    };
  }

  function rejectedInput(toolName, error) {
    const code = error?.cause?.issues?.length || error?.issues?.length ? 'invalid_arguments' : 'invalid_drawing';
    return { isError: true, ...rejection(toolName, code, error.message, { error }) };
  }

  async function callWorkshop(params) {
    if (params.name === append.name) {
      try {
        const { packet, destination, count } = preparePictureAppend(params.arguments ?? {});
        const status = destination && deliverArtwork ? await deliverArtwork(destination, packet) : undefined;
        if (status?.state === 'applied') return {
          content: [{ type: 'text', text: status.message }],
          structuredContent: { applied: true }
        };
        const reason = status?.state ?? (destination ? 'unavailable' : 'missing_destination');
        const message = reason === 'refused' ? status.message :
          reason === 'unconfirmed' ? 'The canvas did not confirm the addition. Check the picture before pasting or retrying.' :
          reason === 'missing_destination' ? 'ChatGPT did not supply a destination for the open Canvas Workshop picture.' :
          'The open Canvas Workshop picture could not be reached.';
        return {
          ...rejection(params.name, status?.cause ?? reason, message + ' Prepared ' + count + ' editable objects for Home → Paste artwork in the original picture.',
            { reference: packet.id }),
          structuredContent: { applied: false, reason, artwork: JSON.stringify(packet, null, 2) }
        };
      } catch (error) {
        return rejectedInput(params.name, error);
      }
    }
    if (params.name === pictureTool.name) {
      const args = params.arguments ?? {};
      try {
        const summary = runPictureTool(pictureTool.name, args, { create() {} }).replace(/^Created /, 'Prepared ');
        const picture = { id: crypto.randomUUID(), args };
        const recoveryUrl = workshopUrl ? await makeDrawingLink(workshopUrl, args).catch(() => undefined) : undefined;
        const fallback = recoveryUrl ? '\n[Open drawing in browser](' + recoveryUrl + ')' : '';
        return {
          content: [{ type: 'text', text: `${summary} The drawing is ready to open in Canvas Workshop.${fallback}` }],
          structuredContent: { revision, picture, ...(recoveryUrl && { recoveryUrl }) },
          _meta: { 'pannrum/picture': picture }
        };
      } catch (error) {
        return rejectedInput(params.name, error);
      }
    }
    if (Object.keys(params.arguments ?? {}).length) {
      if (logDiagnostic) return { isError: true, ...rejection(params.name, 'invalid_arguments', 'Call open_canvas_workshop without arguments.') };
      throw new McpError(ErrorCode.InvalidParams, 'Call open_canvas_workshop without arguments.');
    }
    const fallback = workshopUrl ? '\n[Open Canvas Workshop in browser](' + workshopUrl + ')' : '';
    return {
      content: [{ type: 'text', text: 'Canvas Workshop is available to open.' + fallback }],
      structuredContent: { revision, ...(workshopUrl && { recoveryUrl: workshopUrl }) }
    };
  }
}
