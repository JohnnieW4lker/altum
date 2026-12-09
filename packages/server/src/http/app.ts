import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ZodError } from 'zod';
import { CorruptFileError, UserError } from '../errors.js';
import type { Workspace } from '../workspace.js';
import { createMcpServer } from '../mcp/server.js';
import { registerRest } from './rest.js';
import { registerWs } from './ws.js';

const PLAIN_PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>Altum</title></head>'
  + '<body><p>Altum daemon running. Web UI not built — run `npm run build`.</p></body></html>';

const version: string = (createRequire(import.meta.url)('../../package.json') as { version: string }).version;

export async function buildApp(
  ws: Workspace, opts: { webDist?: string; logger?: boolean } = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false });
  await app.register(fastifyWebsocket);

  // DNS-rebinding / cross-site protection: applies to every route, including websocket upgrades.
  const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
  const hostnameOf = (v: string, scheme: string): string | null => {
    try { return new URL(`${scheme}${v}`).hostname; } catch { return null; }
  };
  app.addHook('onRequest', async (req, reply) => {
    const host = req.headers.host;
    const h = host === undefined ? null : hostnameOf(host, 'http://');
    if (h === null || !LOCAL_HOSTS.has(h)) return reply.status(403).send({ error: 'Forbidden host' });
    const origin = req.headers.origin;
    if (origin !== undefined) {
      let ok = false;
      try { const u = new URL(origin); ok = u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname); } catch { /* invalid */ }
      if (!ok) return reply.status(403).send({ error: 'Forbidden origin' });
    }
  });

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof ZodError) {
      const msg = err.issues.map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');
      return reply.status(400).send({ error: msg });
    }
    if (err instanceof UserError) {
      return reply.status(err.message.startsWith('Unknown ') ? 404 : 400).send({ error: err.message });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500 && !(err instanceof CorruptFileError)) {
      return reply.status(status).send({ error: (err as Error).message }); // framework errors (bad JSON body etc.)
    }
    req.log.error({ err }, "unhandled error");
    return reply.status(500).send({ error: 'Internal error' });
  });

  registerRest(app, ws, version);
  registerWs(app, ws);

  // MCP, stateless Streamable HTTP: a fresh server + transport per request (behind the Host/Origin guard above).
  app.post('/mcp', async (req, reply) => {
    const server = createMcpServer(ws);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    reply.raw.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    reply.hijack();
    try {
      await transport.handleRequest(req.raw, reply.raw, req.body);
    } catch (err) {
      req.log.error({ err }, 'mcp request failed');
      if (!reply.raw.headersSent) reply.raw.writeHead(500, { 'content-type': 'application/json' });
      reply.raw.end(JSON.stringify({ error: 'Internal error' }));
    }
  });
  const methodNotAllowed = (_req: unknown, reply: FastifyReply) => reply.status(405).send({ error: 'Method not allowed' });
  app.get('/mcp', methodNotAllowed);
  app.delete('/mcp', methodNotAllowed);

  const dist = opts.webDist;
  if (dist !== undefined && fs.existsSync(path.join(dist, 'index.html'))) {
    await app.register(fastifyStatic, { root: path.resolve(dist) });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
      return reply.status(404).send({ error: 'Not found' });
    });
  } else {
    app.get('/', (_req, reply) => reply.type('text/html').send(PLAIN_PAGE));
  }
  return app;
}
