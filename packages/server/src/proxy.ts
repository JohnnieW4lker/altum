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
  // Remote failures: retry once after re-ensuring the daemon; protocol errors from the remote pass through.
  const forward = async <T>(call: (c: Client) => Promise<T>): Promise<T> => {
    try {
      return await call(client);
    } catch (err) {
      if (err instanceof McpError && err.code !== ErrorCode.ConnectionClosed && err.code !== ErrorCode.RequestTimeout) throw err;
      try {
        await reconnect();
        return await call(client);
      } catch (err2) {
        if (err2 instanceof McpError && err2.code !== ErrorCode.ConnectionClosed) throw err2;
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
    forward((c) => c.request({ method: 'tools/list', params: req.params }, ListToolsResultSchema)));
  server.setRequestHandler(CallToolRequestSchema, (req) =>
    forward((c) => c.request({ method: 'tools/call', params: req.params }, CallToolResultSchema)));
  server.setRequestHandler(ListPromptsRequestSchema, (req) =>
    forward((c) => c.request({ method: 'prompts/list', params: req.params }, ListPromptsResultSchema)));
  server.setRequestHandler(GetPromptRequestSchema, (req) =>
    forward((c) => c.request({ method: 'prompts/get', params: req.params }, GetPromptResultSchema)));

  const done = new Promise<void>((resolve) => { server.onclose = resolve; });
  await server.connect(new StdioServerTransport());
  await done;
  await client.close().catch(() => undefined);
}
