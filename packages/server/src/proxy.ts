import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema, CallToolResultSchema, GetPromptRequestSchema, GetPromptResultSchema,
  ListPromptsRequestSchema, ListPromptsResultSchema, ListToolsRequestSchema, ListToolsResultSchema,
  McpError, ErrorCode,
} from '@modelcontextprotocol/sdk/types.js';
import { ensureDaemon } from './daemon.js';

const UNREACHABLE = 'Altum daemon unreachable. Run: altum start';

export async function runStdioProxy(target: URL): Promise<void> {
  let client = new Client({ name: 'altum-proxy', version: '0.1.0' });
  await client.connect(new StreamableHTTPClientTransport(target));

  const reconnect = async (): Promise<void> => {
    await client.close().catch(() => undefined);
    await ensureDaemon({ port: Number(target.port) });
    client = new Client({ name: 'altum-proxy', version: '0.1.0' });
    await client.connect(new StreamableHTTPClientTransport(target));
  };
  // Retry once after re-ensuring the daemon. Non-idempotent calls (tools/call) are retried only when the
  // request provably never reached the daemon (connection refused); read-only requests retry on any transport error.
  const neverReached = (err: unknown): boolean => {
    const code = (err as { cause?: { code?: string } }).cause?.code;
    return code === 'ECONNREFUSED';
  };
  const isProtocolError = (err: unknown): boolean =>
    err instanceof McpError && err.code !== ErrorCode.ConnectionClosed && err.code !== ErrorCode.RequestTimeout;
  const forward = async <T>(call: (c: Client) => Promise<T>, idempotent: boolean): Promise<T> => {
    try {
      return await call(client);
    } catch (err) {
      if (isProtocolError(err)) throw err;
      if (!idempotent && !neverReached(err)) throw err;
      try {
        await reconnect();
        return await call(client);
      } catch (err2) {
        if (isProtocolError(err2)) throw err2;
        process.stderr.write(`altum proxy: ${String(err2)}\n`);
        throw new McpError(ErrorCode.InternalError, UNREACHABLE);
      }
    }
  };

  const server = new Server(
    { name: 'altum', version: '0.1.0' },
    { capabilities: { tools: {}, prompts: {} }, instructions: client.getInstructions() },
  );
  server.setRequestHandler(ListToolsRequestSchema, (req) =>
    forward((c) => c.request({ method: 'tools/list', params: req.params }, ListToolsResultSchema), true));
  server.setRequestHandler(CallToolRequestSchema, (req) =>
    forward((c) => c.request({ method: 'tools/call', params: req.params }, CallToolResultSchema), false));
  server.setRequestHandler(ListPromptsRequestSchema, (req) =>
    forward((c) => c.request({ method: 'prompts/list', params: req.params }, ListPromptsResultSchema), true));
  server.setRequestHandler(GetPromptRequestSchema, (req) =>
    forward((c) => c.request({ method: 'prompts/get', params: req.params }, GetPromptResultSchema), true));

  const done = new Promise<void>((resolve) => { server.onclose = resolve; });
  await server.connect(new StdioServerTransport());
  await done;
  await client.close().catch(() => undefined);
}
