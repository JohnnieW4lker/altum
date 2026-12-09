import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../src/api';

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fn);
  return fn;
}
afterEach(() => vi.unstubAllGlobals());

describe('api', () => {
  it('graphOps POSTs JSON { baseRevision, ops }', async () => {
    const fn = mockFetch(200, { revision: 3, warnings: [], violations: [] });
    const ops = [{ op: 'removeNode' as const, id: 'a' }];
    const res = await api.graphOps('g1', 2, ops);
    expect(res.revision).toBe(3);
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/graphs/g1/ops');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ baseRevision: 2, ops });
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
  });

  it('throws ApiError with status and server message on non-2xx', async () => {
    mockFetch(400, { error: 'op #0 bad' });
    const err = await api.graphOps('g1', 0, []).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 400, message: 'op #0 bad' });
  });

  it('falls back to status text when the error body is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 502 })));
    await expect(api.health()).rejects.toMatchObject({ status: 502 });
  });

  it('builds routes: encoded ids, query strings, verbs', async () => {
    const fn = mockFetch(200, {});
    await api.chats('p 1');
    await api.mapDelete('p1', 4, ['x'], 'cascade');
    await api.mapStyle('p1', { label: 'L' });
    await api.history('graph', 'g1', 5);
    await api.history('architecture', 'p1');
    await api.docAt('graph', 'g1', 2);
    await api.layout('graph', 'g1', 'system', { a: { x: 1, y: 2 } });
    await api.seen('graph', 'g1', 7);
    await api.graphState('g1', 'archived');
    await api.promote('g1', ['n1']);
    const calls = fn.mock.calls as unknown as [string, RequestInit | undefined][];
    expect(calls.map(([u, i]) => `${i?.method ?? 'GET'} ${u}`)).toEqual([
      'GET /api/chats?project=p%201',
      'POST /api/projects/p1/architecture/delete',
      'PUT /api/projects/p1/architecture/style',
      'GET /api/graph/g1/history?since=5',
      'GET /api/architecture/p1/history',
      'GET /api/graph/g1/at/2',
      'PUT /api/graph/g1/layout/system',
      'POST /api/graph/g1/seen',
      'POST /api/graphs/g1/state',
      'POST /api/graphs/g1/promote',
    ]);
    expect(JSON.parse(calls[1]![1]!.body as string)).toEqual({ baseRevision: 4, ids: ['x'], childMode: 'cascade' });
    expect(JSON.parse(calls[7]![1]!.body as string)).toEqual({ revision: 7 });
  });
});
