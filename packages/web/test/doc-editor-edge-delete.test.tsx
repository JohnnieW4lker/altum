// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOps as applyCore, flowSteps, planDelete } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';

const h = vi.hoisted(() => ({ graphOps: vi.fn(), graphDelete: vi.fn(), mapOps: vi.fn(), mapDelete: vi.fn(), history: vi.fn() }));
vi.mock('../src/api', async (orig) => ({ ...(await orig<typeof import('../src/api')>()), api: h }));

import { useDocEditor } from '../src/screens/graph/useDocEditor';

afterEach(cleanup); // unmount hooks: each one listens for Cmd+Z on window

beforeEach(() => {
  for (const m of Object.values(h)) m.mockReset();
  for (const m of [h.graphDelete, h.mapDelete]) m.mockResolvedValue({ revision: 6, warnings: [], violations: [] });
});

const nodes = [{ id: 'a', kind: 'module' as const, name: 'A' }, { id: 'b', kind: 'module' as const, name: 'B' }];
const edges = [{ id: 'e1', from: 'a', to: 'b', kind: 'depends-on' as const, status: 'done' as const }];

describe('deleting an edge goes through the delete endpoint (server applies the deletion rule)', () => {
  it('graph', async () => {
    const doc = mkGraph(nodes, edges); doc.revision = 5;
    const { result } = renderHook(() => useDocEditor({
      target: { docType: 'graph', id: 'g1' }, doc, unseen: undefined, reload: async () => {}, defaultParent: null,
    }));
    act(() => result.current.setSelected({ kind: 'edge', id: Object.keys(doc.edges)[0] }));
    act(() => result.current.requestDelete());
    await waitFor(() => expect(h.graphDelete).toHaveBeenCalledWith('g1', 5, [Object.keys(doc.edges)[0]], 'cascade'));
    expect(h.graphOps).not.toHaveBeenCalled();
  });
  it('map', async () => {
    const doc = mkMap(nodes, edges); doc.revision = 5;
    const { result } = renderHook(() => useDocEditor({
      target: { docType: 'architecture', id: 'p1' }, doc, unseen: undefined, reload: async () => {}, defaultParent: null,
    }));
    act(() => result.current.setSelected({ kind: 'edge', id: Object.keys(doc.edges)[0] }));
    act(() => result.current.requestDelete());
    await waitFor(() => expect(h.mapDelete).toHaveBeenCalledWith('p1', 5, [Object.keys(doc.edges)[0]], 'cascade'));
    expect(h.mapOps).not.toHaveBeenCalled();
  });
});

describe('deleting a flow step', () => {
  it('sends removeStepOps in one apply, and undo restores the step and the followers\' after', async () => {
    const { applyOps: applyCore, invertRecord } = await import('@altum/core');
    const doc = mkGraph(nodes, [
      { id: 's1', from: 'a', to: 'b', kind: 'flow', flow: 'f' },
      { id: 's2', from: 'b', to: 'a', kind: 'flow', flow: 'f', after: 's1' },
      { id: 's3', from: 'a', to: 'b', kind: 'flow', flow: 'f', after: 's2' },
    ]);
    doc.revision = 5;
    const ops = [{ op: 'updateEdge', id: 's3', set: { after: 's1' } }, { op: 'removeEdge', id: 's2' }];
    const { record } = applyCore(doc, ops as never, 'user');
    h.graphOps.mockResolvedValue({ revision: 6, warnings: [], violations: [] });
    h.history.mockResolvedValue([record]);
    const { result } = renderHook(() => useDocEditor({
      target: { docType: 'graph', id: 'g1' }, doc, unseen: undefined, reload: async () => {}, defaultParent: null,
    }));
    act(() => result.current.setSelected({ kind: 'edge', id: 's2' }));
    act(() => result.current.requestDelete());
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledTimes(1));
    expect(h.graphOps).toHaveBeenCalledWith('g1', 5, ops);
    expect(h.graphDelete).not.toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true })); });
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledTimes(2));
    const inverse = h.graphOps.mock.calls[1][2];
    expect(inverse).toEqual(invertRecord(record));
    expect(inverse).toContainEqual(expect.objectContaining({ op: 'addEdge', edge: expect.objectContaining({ id: 's2', after: 's1' }) }));
    expect(inverse).toContainEqual({ op: 'updateEdge', id: 's3', set: { after: 's2' } });
  });
});

describe('deleting a class in the middle of a flow', () => {
  const mk = () => {
    const doc = mkGraph([
      { id: 'A', kind: 'class', name: 'A' }, { id: 'B', kind: 'class', name: 'B' }, { id: 'C', kind: 'class', name: 'C' },
      { id: 'D', kind: 'class', name: 'D' }, { id: 'kid', kind: 'class', name: 'Kid', parentId: 'C' },
    ], [
      { id: 's1', from: 'A', to: 'B', kind: 'flow', flow: 'f' },
      { id: 's2', from: 'B', to: 'C', kind: 'flow', flow: 'f', after: 's1' },
      { id: 's3', from: 'B', to: 'D', kind: 'flow', flow: 'f', after: 's2' },
    ]);
    doc.revision = 5;
    return doc;
  };
  const expectRelinked = (doc: ReturnType<typeof mk>, ops: unknown[]) => {
    expect(ops[0]).toEqual({ op: 'updateEdge', id: 's3', set: { after: 's1' } });
    expect(ops.slice(1)).toEqual(planDelete(doc, ['C'], 'cascade'));
    const after = applyCore(doc, ops as never, 'user').doc;
    expect(flowSteps(after)[0].steps.map((x) => [x.edge.id, x.number])).toEqual([['s1', '1'], ['s3', '2']]);
  };
  beforeEach(() => { h.graphOps.mockResolvedValue({ revision: 6, warnings: [], violations: [] }); });

  it('dialog delete (cascade) re-links the cascaded step\'s follower in the same write', async () => {
    const doc = mk();
    const { result } = renderHook(() => useDocEditor({
      target: { docType: 'graph', id: 'g1' }, doc, unseen: undefined, reload: async () => {}, defaultParent: null,
    }));
    await act(async () => { await result.current.submitDelete('C', 'cascade'); });
    expect(h.graphOps).toHaveBeenCalledTimes(1);
    expect(h.graphDelete).not.toHaveBeenCalled();
    expectRelinked(doc, h.graphOps.mock.calls[0][2]);
  });
  it('plain delete (no children) does the same', async () => {
    const doc = mk();
    delete doc.nodes.kid;
    const { result } = renderHook(() => useDocEditor({
      target: { docType: 'graph', id: 'g1' }, doc, unseen: undefined, reload: async () => {}, defaultParent: null,
    }));
    act(() => result.current.setSelected({ kind: 'node', id: 'C' }));
    act(() => result.current.requestDelete());
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledTimes(1));
    expect(h.graphDelete).not.toHaveBeenCalled();
    expectRelinked(doc, h.graphOps.mock.calls[0][2]);
  });
  it('a delete that cascades no step still uses the delete endpoint', async () => {
    const doc = mk();
    const { result } = renderHook(() => useDocEditor({
      target: { docType: 'graph', id: 'g1' }, doc, unseen: undefined, reload: async () => {}, defaultParent: null,
    }));
    await act(async () => { await result.current.submitDelete('kid', 'cascade'); });
    expect(h.graphDelete).toHaveBeenCalledWith('g1', 5, ['kid'], 'cascade');
    expect(h.graphOps).not.toHaveBeenCalled();
  });
});
