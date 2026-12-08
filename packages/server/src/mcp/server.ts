import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Workspace } from '../workspace.js';
import { registerPrompts, SERVER_INSTRUCTIONS } from './prompts.js';
import { registerTools } from './tools.js';

const version: string = (createRequire(import.meta.url)('../../package.json') as { version: string }).version;

export function createMcpServer(ws: Workspace): McpServer {
  const server = new McpServer({ name: 'altum', version }, { instructions: SERVER_INSTRUCTIONS });
  registerTools(server, ws);
  registerPrompts(server);
  return server;
}
