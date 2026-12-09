// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BranchGraph } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';

const h = vi.hoisted(() => ({ layout: vi.fn() }));
vi.mock('../src/api', async (orig) => ({ ...(await orig<typeof import('../src/api')>()), api: { layout: h.layout } }));

import { Canvas } from '../src/screens/graph/Canvas';

const map = mkMap([{ id: 'app', kind: 'layer', name: 'App' }]);
const nodes = [
  { id: 'Order', kind: 'class' as const, name: 'Order', parentId: 'arch:app' },
  { id: 'Stripe', kind: 'class' as const, name: 'Stripe', parentId: 'arch:app' },
  { id: 'Mailer', kind: 'class' as const, name: 'Mailer', parentId: 'arch:app' },
];
const relations = (): BranchGraph => {
  const g = mkGraph(nodes, [{ id: 'r1', from: 'Order', to: 'Mailer', kind: 'calls' }]);
  g.id = 'g1';
  return g;
};
const withFlow = (): BranchGraph => {
  const g = mkGraph(nodes, [{ id: 'r1', from: 'Order', to: 'Mailer', kind: 'calls' }, { id: 's1', from: 'Order', to: 'Stripe', kind: 'flow', flow: 'pay' }]);
  g.id = 'g1';
  return g;
};
const props = { map, violations: [], focus: null, onOpen: () => {} };

beforeEach(() => { h.layout.mockReset().mockResolvedValue({}); });
afterEach(cleanup);

describe('relations → flows flip (Ruling Q)', () => {
  it('the live canvas pins every drawn box before the flow layout applies', async () => {
    const { rerender } = render(<Canvas {...props} graph={relations()} />);
    await screen.findByText('Stripe');
    expect(h.layout).not.toHaveBeenCalled();
    rerender(<Canvas {...props} graph={withFlow()} />);
    await waitFor(() => expect(h.layout).toHaveBeenCalledTimes(1));
    const [docType, id, key, positions] = h.layout.mock.calls[0];
    expect([docType, id, key]).toEqual(['graph', 'g1', 'canvas']);
    expect(Object.keys(positions).sort()).toEqual(expect.arrayContaining(['Mailer', 'Order', 'Stripe', 'arch:app']));
  });
  it('not on first mount in flow mode, not in a read-only view, not on flows → relations', async () => {
    const first = render(<Canvas {...props} graph={withFlow()} />);
    await screen.findByText('Stripe');
    first.rerender(<Canvas {...props} graph={relations()} />);
    await new Promise((r) => setTimeout(r, 30));
    first.unmount();
    const ro = render(<Canvas {...props} graph={relations()} readOnly />);
    await screen.findByText('Stripe');
    ro.rerender(<Canvas {...props} graph={withFlow()} readOnly />);
    await new Promise((r) => setTimeout(r, 30));
    expect(h.layout).not.toHaveBeenCalled();
  });
});

describe('diff view numbering (wiring)', () => {
  it('Canvas numbers live steps without the ghosts when given the viewed revision', async () => {
    const ns = nodes;
    const old = mkGraph(ns, [
      { id: 's1', from: 'Order', to: 'Stripe', kind: 'flow', flow: 'pay' },
      { id: 's2', from: 'Stripe', to: 'Mailer', kind: 'flow', flow: 'pay', after: 's1' },
      { id: 's3', from: 'Mailer', to: 'Order', kind: 'flow', flow: 'pay', after: 's2' },
    ]);
    const live = mkGraph(ns, [
      { id: 's1', from: 'Order', to: 'Stripe', kind: 'flow', flow: 'pay' },
      { id: 's3', from: 'Mailer', to: 'Order', kind: 'flow', flow: 'pay', after: 's1' },
    ]);
    const shown = { ...live, id: 'g1', edges: { ...live.edges, s2: old.edges.s2 } };
    render(<Canvas {...props} graph={shown} readOnly diffMarks={new Map([['s2', 'removed' as const]])} diffBase={old} />);
    // Mailer touches live s3 (2) and the ghost s2 (old number 2): never "2a"/"2b"
    expect((await screen.findByLabelText('step 2', { selector: '.node-card-badge' })).textContent).toBe('2');
    expect(screen.queryByText(/2a|2b/)).toBeNull();
  });
});
