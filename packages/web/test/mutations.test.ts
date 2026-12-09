import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invertRecord, type ChangeRecord, type GNode, type Op } from '@altum/core';
import { createMutations } from '../src/model/mutations';

const fetchMock = vi.fn();
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => vi.unstubAllGlobals());

const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, statusText: '', text: async () => JSON.stringify(body) });
const ok = (revision: number) => json(200, { revision, warnings: [], violations: [] });
const calls = () => fetchMock.mock.calls.map(([url, init]) => ({
  url: url as string, method: (init as RequestInit | undefined)?.method ?? 'GET',
  body: (init as RequestInit | undefined)?.body === undefined ? undefined : JSON.parse((init as RequestInit).body as string),
}));
const ops: Op[] = [{ op: 'updateNode', id: 'a', set: { name: 'B' } }];

describe('createMutations', () => {
  it('apply POSTs with the current revision as base and records it for undo', async () => {
    fetchMock.mockResolvedValueOnce(ok(8));
    const m = createMutations({ docType: 'graph', id: 'g1' }, () => 7, vi.fn());
    expect(m.canUndo()).toBe(false);
    const res = await m.apply(ops);
    expect(res?.revision).toBe(8);
    expect(calls()).toEqual([{ url: '/api/graphs/g1/ops', method: 'POST', body: { baseRevision: 7, ops } }]);
    expect(m.canUndo()).toBe(true);
  });

  it('400 reports the message to onConflict and resolves null without pushing undo', async () => {
    fetchMock.mockResolvedValueOnce(json(400, { error: 'conflict: node a changed in rev 8' }));
    const onConflict = vi.fn();
    const m = createMutations({ docType: 'graph', id: 'g1' }, () => 7, onConflict);
    await expect(m.apply(ops)).resolves.toBeNull();
    expect(onConflict).toHaveBeenCalledWith('conflict: node a changed in rev 8');
    expect(m.canUndo()).toBe(false);
  });

  it('rethrows non-400 errors', async () => {
    fetchMock.mockResolvedValueOnce(json(500, { error: 'boom' }));
    const m = createMutations({ docType: 'graph', id: 'g1' }, () => 7, vi.fn());
    await expect(m.apply(ops)).rejects.toThrow('boom');
  });

  it('does not push undo when the write changed nothing', async () => {
    fetchMock.mockResolvedValueOnce(ok(7));
    const m = createMutations({ docType: 'graph', id: 'g1' }, () => 7, vi.fn());
    await m.apply(ops);
    expect(m.canUndo()).toBe(false);
  });

  it('remove POSTs to /delete', async () => {
    fetchMock.mockResolvedValueOnce(ok(9));
    const m = createMutations({ docType: 'graph', id: 'g1' }, () => 8, vi.fn());
    await m.remove(['a'], 'reparent');
    expect(calls()).toEqual([{ url: '/api/graphs/g1/delete', method: 'POST', body: { baseRevision: 8, ids: ['a'], childMode: 'reparent' } }]);
    expect(m.canUndo()).toBe(true);
  });

  it('undo inverts the last own record with the current revision as base, then pops', async () => {
    const before = { id: 'a', kind: 'class', name: 'A' } as GNode;
    const record: ChangeRecord = {
      revision: 8, actor: 'user', at: '2026-01-01T00:00:00Z',
      changes: [{ target: 'node', id: 'a', action: 'update', fields: ['name'], before, after: { ...before, name: 'B' } }],
    };
    let rev = 7;
    fetchMock
      .mockResolvedValueOnce(ok(8))
      .mockResolvedValueOnce(json(200, [{ ...record, revision: 7 }, record]))
      .mockResolvedValueOnce(ok(10));
    const m = createMutations({ docType: 'graph', id: 'g1' }, () => rev, vi.fn());
    await m.apply(ops);
    rev = 9; // someone else wrote in between
    await m.undo();
    const c = calls();
    expect(c[1]).toEqual({ url: '/api/graph/g1/history?since=7', method: 'GET', body: undefined });
    expect(c[2]).toEqual({ url: '/api/graphs/g1/ops', method: 'POST', body: { baseRevision: 9, ops: invertRecord(record) } });
    expect(m.canUndo()).toBe(false);
    await m.undo(); // empty stack: no requests
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('a definitively rejected undo (400) pops its entry so the next undo reaches the older write', async () => {
    const rec = (revision: number): ChangeRecord => ({ revision, actor: 'user', at: 'x', changes: [] });
    fetchMock
      .mockResolvedValueOnce(ok(8))
      .mockResolvedValueOnce(ok(9))
      .mockResolvedValueOnce(json(200, [rec(9)]))
      .mockResolvedValueOnce(json(400, { error: 'cannot undo' }))
      .mockResolvedValueOnce(json(200, [rec(8)]))
      .mockResolvedValueOnce(ok(10));
    const onConflict = vi.fn();
    const m = createMutations({ docType: 'graph', id: 'g1' }, () => 7, onConflict);
    await m.apply(ops);
    await m.apply(ops);
    await m.undo();
    expect(onConflict).toHaveBeenCalledWith('cannot undo');
    expect(m.canUndo()).toBe(true);
    await m.undo();
    expect(calls()[4].url).toBe('/api/graph/g1/history?since=7');
    expect(m.canUndo()).toBe(false);
  });

  it('two undo() calls without awaiting send one inverse write; the older entry stays undoable', async () => {
    const rec = (revision: number): ChangeRecord => ({ revision, actor: 'user', at: 'x', changes: [] });
    fetchMock
      .mockResolvedValueOnce(ok(8))
      .mockResolvedValueOnce(ok(9))
      .mockResolvedValueOnce(json(200, [rec(9)]))
      .mockResolvedValueOnce(ok(10))
      .mockResolvedValueOnce(json(200, [rec(8)]))
      .mockResolvedValueOnce(ok(11));
    const m = createMutations({ docType: 'graph', id: 'g1' }, () => 7, vi.fn());
    await m.apply(ops);
    await m.apply(ops);
    await Promise.all([m.undo(), m.undo()]);
    expect(calls().filter((c) => c.url.includes('/history'))).toHaveLength(1);
    expect(calls().filter((c) => c.method === 'POST')).toHaveLength(3); // 2 applies + 1 inverse
    expect(m.canUndo()).toBe(true);
    await m.undo();
    expect(calls()[4].url).toBe('/api/graph/g1/history?since=7');
    expect(m.canUndo()).toBe(false);
  });

  it('a record missing from history is reported and popped', async () => {
    fetchMock.mockResolvedValueOnce(ok(8)).mockResolvedValueOnce(json(200, []));
    const onConflict = vi.fn();
    const m = createMutations({ docType: 'graph', id: 'g1' }, () => 7, onConflict);
    await m.apply(ops);
    await m.undo();
    expect(onConflict).toHaveBeenCalledTimes(1);
    expect(m.canUndo()).toBe(false);
  });

  it('a transient undo failure (5xx) keeps the entry', async () => {
    const record: ChangeRecord = { revision: 8, actor: 'user', at: 'x', changes: [] };
    fetchMock
      .mockResolvedValueOnce(ok(8))
      .mockResolvedValueOnce(json(200, [record]))
      .mockResolvedValueOnce(json(500, { error: 'boom' }));
    const m = createMutations({ docType: 'graph', id: 'g1' }, () => 7, vi.fn());
    await m.apply(ops);
    await expect(m.undo()).rejects.toThrow('boom');
    expect(m.canUndo()).toBe(true);
  });

  it('architecture target uses the project architecture endpoints', async () => {
    fetchMock.mockResolvedValueOnce(ok(3)).mockResolvedValueOnce(ok(4));
    const m = createMutations({ docType: 'architecture', id: 'p1' }, () => 2, vi.fn());
    await m.apply(ops);
    await m.remove(['x'], 'cascade');
    expect(calls().map((c) => c.url)).toEqual(['/api/projects/p1/architecture/ops', '/api/projects/p1/architecture/delete']);
  });
});
