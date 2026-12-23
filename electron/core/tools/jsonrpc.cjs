// Transport-neutral MCP JSON-RPC core for Kea's tool server. One `handle(msg, ctx)` that the HTTP adapter (server.cjs)
// and the stdio bridge drive. What it lists and runs comes from the caller:
//   ctx.instructions          what the connecting model is told
//   ctx.list()                → the tools, as MCP lists them (registry.cjs mcpTool)
//   ctx.call(name, input)     → { ok, text, image? }
//   ctx.resources()           → { resources, templates }
//   ctx.read(uri)             → { text? | blob?, mimeType }
const PROTOCOL = '2025-06-18';
const SERVER_INFO = { name: 'kea', version: '2.0.0' };

/** Map a tool's outcome ({ ok, text, image? }) to an MCP tools/call result. */
function toolResult(out) {
  const content = [];
  if (out.image?.dataUrl) content.push({ type: 'image', data: out.image.dataUrl.split(',')[1], mimeType: /^data:(image\/[a-z]+);/.exec(out.image.dataUrl)?.[1] || 'image/png' });
  content.push({ type: 'text', text: out.text || (out.ok ? 'Done.' : 'Failed.') });
  return { content, isError: !out.ok };
}

/**
 * Handle one JSON-RPC message. Returns the JSON-RPC response object, or null for a notification (no id).
 */
async function handle(msg, ctx) {
  const id = msg && msg.id;
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  const err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (!msg || typeof msg !== 'object' || id === undefined || id === null) return null; // notification or junk
  try {
    switch (msg.method) {
      case 'initialize':
        return ok({
          protocolVersion: (msg.params && msg.params.protocolVersion) || PROTOCOL,
          capabilities: { tools: { listChanged: true }, resources: { listChanged: true, subscribe: false } },
          serverInfo: SERVER_INFO,
          instructions: ctx.instructions || ''
        });
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: await ctx.list() });
      case 'tools/call':
        return ok(toolResult(await ctx.call(msg.params && msg.params.name, (msg.params && msg.params.arguments) || {})));
      case 'resources/list':
        return ok({ resources: (await ctx.resources()).resources || [] });
      case 'resources/templates/list':
        return ok({ resourceTemplates: (await ctx.resources()).templates || [] });
      case 'resources/read': {
        const uri = msg.params && msg.params.uri;
        const r = await ctx.read(uri);
        const entry = { uri, mimeType: r.mimeType };
        if (r.text !== undefined) entry.text = r.text;
        if (r.blob !== undefined) entry.blob = r.blob;
        return ok({ contents: [entry] });
      }
      default:
        return err(-32601, `Method not found: ${msg.method}`);
    }
  } catch (e) {
    return err(-32603, String((e && e.message) || e));
  }
}

module.exports = { handle, toolResult, PROTOCOL, SERVER_INFO };
