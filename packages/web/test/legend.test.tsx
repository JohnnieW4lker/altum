// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BranchGraph } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';
import { canvasView } from '../src/model/canvas';
import { hideNodes, legendCounts, loadHidden, saveHidden } from '../src/model/filter';

const h = vi.hoisted(() => ({ layout: vi.fn() }));
vi.mock('../src/api', async (orig) => ({ ...(await orig<typeof import('../src/api')>()), api: { layout: h.layout } }));

import { Canvas } from '../src/screens/graph/Canvas';

const map = mkMap([{ id: 'app', kind: 'layer', name: 'App' }]);
const nodes = [
  { id: 'Order', kind: 'class' as const, name: 'Order', parentId: 'arch:app' },
  { id: 'Stripe', kind: 'class' as const, name: 'Stripe', parentId: 'arch:app' },
  { id: 'Repo', kind: 'interface' as const, name: 'Repo', parentId: 'arch:app' },
  { id: 'SqlRepo', kind: 'class' as const, name: 'SqlRepo', parentId: 'arch:app' },
];
const withFlow = (): BranchGraph => {
  const g = mkGraph(nodes, [
    { id: 's1', from: 'Order', to: 'Stripe', kind: 'flow', flow: 'pay' },
    { id: 'r1', from: 'Order', to: 'Repo', kind: 'writes' },
    { id: 'r2', from: 'SqlRepo', to: 'Repo', kind: 'implements' },
  ]);
  g.id = 'g1';
  return g;
};
const props = { map, violations: [], focus: null, onOpen: () => {} };

beforeEach(() => { localStorage.clear(); h.layout.mockReset().mockResolvedValue({}); });
afterEach(cleanup);

describe('filter model', () => {
  const v = canvasView(withFlow(), map, []);
  it('counts class-level cards per kind and per role', () => {
    const { kinds, roles } = legendCounts(v);
    expect(Object.fromEntries(kinds)).toEqual({ class: 3, interface: 1 });
    expect(Object.fromEntries(roles)).toEqual({ main: 2, helper: 2 });
  });
  it('hides a kind with every arrow and line touching it, and never a box', () => {
    const f = hideNodes(v, new Set(['interface']));
    expect(f.nodes.map((n) => n.id)).not.toContain('Repo');
    expect(f.nodes.map((n) => n.id)).toContain('arch:app');
    expect(f.edges.some((e) => e.from === 'Repo' || e.to === 'Repo')).toBe(false);
    expect(f.edges.map((e) => e.id)).toContain('s1');
  });
  it('hides a flow role', () => {
    const f = hideNodes(v, new Set(['role:helper']));
    expect(f.nodes.map((n) => n.id).filter((id) => !id.startsWith('arch:')).sort()).toEqual(['Order', 'Stripe']);
    expect(f.edges.every((e) => e.variant === 'step')).toBe(true);
    expect(hideNodes(v, new Set())).toBe(v);
  });
  it('drops the Unplaced bucket when everything in it is hidden', () => {
    const g = mkGraph([...nodes, { id: 'Loose', kind: 'enum' as const, name: 'Loose', parentId: 'gone' }], [{ id: 's1', from: 'Order', to: 'Stripe', kind: 'flow', flow: 'pay' }]);
    const v = canvasView(g, map, []);
    expect(v.nodes.some((n) => n.id === '__unplaced')).toBe(true);
    expect(hideNodes(v, new Set(['enum'])).nodes.some((n) => n.id === '__unplaced')).toBe(false);
    expect(hideNodes(v, new Set(['interface'])).nodes.some((n) => n.id === '__unplaced')).toBe(true);
  });
  it('remembers the hidden set and ignores junk', () => {
    saveHidden(new Set(['interface', 'role:helper']));
    expect([...loadHidden()].sort()).toEqual(['interface', 'role:helper']);
    localStorage.setItem('altum.hidden', '{"x":1}');
    expect(loadHidden().size).toBe(0);
    localStorage.setItem('altum.hidden', '["interface","bogus",3]');
    expect([...loadHidden()]).toEqual(['interface']);
  });
});

describe('legend (wiring)', () => {
  it('lists kinds, roles and flows; unticking a kind hides its cards and is remembered', async () => {
    render(<Canvas {...props} graph={withFlow()} />);
    await screen.findByText('Repo');
    fireEvent.click(screen.getByRole('button', { name: 'Legend' }));
    const panel = screen.getByRole('group', { name: 'Legend' });
    expect(panel.textContent).toContain('“pay”');
    expect((screen.getByLabelText('Show interface') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(/Show helper classes/) as HTMLInputElement).checked).toBe(true);
    expect(h.layout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Show interface'));
    await waitFor(() => expect(screen.queryByText('Repo')).toBeNull());
    // every drawn box was pinned before hiding, so nothing else moves
    expect(h.layout).toHaveBeenCalledTimes(1);
    expect(Object.keys(h.layout.mock.calls[0][3])).toEqual(expect.arrayContaining(['Order', 'Stripe', 'SqlRepo', 'Repo']));
    expect(screen.getByText('SqlRepo')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Legend (1 hidden)' })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('altum.hidden')!)).toEqual(['interface']);
    fireEvent.click(screen.getByLabelText('Show interface'));
    await screen.findByText('Repo');
  });
  it('counts a hidden kind in the button even when the graph has no card of it', async () => {
    saveHidden(new Set(['trait']));
    render(<Canvas {...props} graph={withFlow()} />);
    await screen.findByText('Order');
    fireEvent.click(screen.getByRole('button', { name: 'Legend (1 hidden)' }));
    expect((screen.getByLabelText('Show trait') as HTMLInputElement).checked).toBe(false);
  });
});
