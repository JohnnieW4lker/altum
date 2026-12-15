import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DocType, Op } from '@altum/core';
import type { z } from 'zod';
import { UserError } from '../errors.js';
import type { Workspace } from '../workspace.js';
import {
  deleteBodySchema, layoutBodySchema, promoteBodySchema, seenBodySchema, stateBodySchema, styleBodySchema, writeBodySchema,
} from './schemas.js';

type Params = Record<string, string>;
type Query = Record<string, string | undefined>;

const parse = <S extends z.ZodType>(schema: S, body: unknown): z.infer<S> => schema.parse(body ?? {});

function revisionParam(v: string): number {
  return /^\d+$/.test(v) ? Number(v) : NaN; // NaN is rejected by Workspace (not an integer)
}

export function registerRest(app: FastifyInstance, ws: Workspace, version: string): void {
  const docRoute = '/api/:docType(graph|architecture)/:id';
  const dt = (req: FastifyRequest) => (req.params as Params).docType as DocType;
  const p = (req: FastifyRequest) => req.params as Params;
  const q = (req: FastifyRequest) => req.query as Query;
  const noBody = (reply: FastifyReply) => reply.send({});

  app.get('/api/health', async () => ({ ok: true, name: 'altum', version, pid: process.pid }));
  app.get('/api/projects', () => ws.listProjects());
  app.get('/api/chats', (req) => ws.listChats(q(req).project));

  app.get('/api/projects/:pid/architecture', (req) => ws.getMap(p(req).pid));
  app.post('/api/projects/:pid/architecture/ops', (req) => {
    const b = parse(writeBodySchema, req.body);
    return ws.applyMap(p(req).pid, 'user', b.baseRevision, b.ops as Op[]);
  });
  app.post('/api/projects/:pid/architecture/delete', (req) => {
    const b = parse(deleteBodySchema, req.body);
    return ws.deleteInMap(p(req).pid, 'user', b.baseRevision, b.ids, b.childMode);
  });
  app.put('/api/projects/:pid/architecture/style', async (req, reply) => {
    await ws.setMapStyle(p(req).pid, 'user', parse(styleBodySchema, req.body));
    return noBody(reply);
  });

  // Read-only: the UI marks changes seen explicitly via POST /api/graph/:id/seen.
  app.get('/api/graphs/:gid', (req) => ws.getGraph(p(req).gid, 'user', { peek: true }));
  app.post('/api/graphs/:gid/ops', (req) => {
    const b = parse(writeBodySchema, req.body);
    return ws.applyGraph(p(req).gid, 'user', b.baseRevision, b.ops as Op[]);
  });
  app.post('/api/graphs/:gid/delete', (req) => {
    const b = parse(deleteBodySchema, req.body);
    return ws.deleteInGraph(p(req).gid, 'user', b.baseRevision, b.ids, b.childMode);
  });
  // read-only code access for the graph's branch: a preview around a codeRef, repo links, and design/code drift
  app.get('/api/graphs/:gid/code', (req) => {
    const ref = q(req).ref;
    if (ref === undefined || ref.trim() === '') throw new UserError('ref is required');
    return ws.codeSnippet(p(req).gid, ref);
  });
  app.get('/api/graphs/:gid/repo', (req) => ws.repoInfo(p(req).gid));
  app.get('/api/graphs/:gid/drift', (req) => ws.drift(p(req).gid));
  app.post('/api/graphs/:gid/promote', (req) => ws.promote(p(req).gid, 'user', parse(promoteBodySchema, req.body).nodeIds));
  app.post('/api/graphs/:gid/state', async (req, reply) => {
    await ws.setGraphState(p(req).gid, parse(stateBodySchema, req.body).state);
    return noBody(reply);
  });

  app.get(`${docRoute}/history`, (req) => {
    const since = q(req).since;
    return ws.history(dt(req), p(req).id, since === undefined ? undefined : revisionParam(since));
  });
  app.get(`${docRoute}/at/:rev`, (req) => ws.docAt(dt(req), p(req).id, revisionParam(p(req).rev)));
  app.put(`${docRoute}/layout/:view`, async (req, reply) => {
    await ws.setLayout(dt(req), p(req).id, p(req).view, parse(layoutBodySchema, req.body));
    return noBody(reply);
  });
  app.post(`${docRoute}/seen`, async (req, reply) => {
    await ws.markSeen(dt(req), p(req).id, 'user', parse(seenBodySchema, req.body).revision);
    return noBody(reply);
  });
}
