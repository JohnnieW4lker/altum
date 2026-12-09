// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkGraph, mkMap } from '../../core/test/helpers';

const h = vi.hoisted(() => ({ graphOps: vi.fn(), graphDelete: vi.fn(), mapOps: vi.fn(), mapDelete: vi.fn(), history: vi.fn() }));
vi.mock('../src/api', async (orig) => ({ ...(await orig<typeof import('../src/api')>()), api: h }));

import { useDocEditor } from '../src/screens/graph/useDocEditor';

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
