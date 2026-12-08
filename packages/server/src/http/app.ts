import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { ZodError } from 'zod';
import { CorruptFileError, UserError } from '../errors.js';
import type { Workspace } from '../workspace.js';
import { registerRest } from './rest.js';
import { registerWs } from './ws.js';

const PLAIN_PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>Altum</title></head>'
  + '<body><p>Altum daemon running. Web UI not built yet (Plan 2).</p></body></html>';

const version: string = (createRequire(import.meta.url)('../../package.json') as { version: string }).version;

export async function buildApp(
  ws: Workspace, opts: { webDist?: string; logger?: boolean } = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false });
  await app.register(fastifyWebsocket);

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
