// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeRecord } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';
import type { GraphBundle, ProjectEntry } from '../src/api';

const h = vi.hoisted(() => ({
  projects: vi.fn(), graph: vi.fn(), chats: vi.fn(), layout: vi.fn(), graphState: vi.fn(),
  graphOps: vi.fn(), graphDelete: vi.fn(), promote: vi.fn(), history: vi.fn(),
}));
vi.mock('../src/api', async (orig) => ({
  ...(await orig<typeof import('../src/api')>()),
  api: {
    projects: h.projects, graph: h.graph, chats: h.chats, layout: h.layout, graphState: h.graphState,
    graphOps: h.graphOps, graphDelete: h.graphDelete, promote: h.promote, history: h.history,
  },
}));
vi.mock('../src/live', () => ({ subscribe: () => () => {}, useOnline: () => true }));
// Drag-connect cannot be driven in jsdom: capture React Flow's onConnect and call it directly.
const rf = vi.hoisted(() => ({ onConnect: null as null | ((c: { source: string; target: string; sourceHandle: null; targetHandle: null }) => void) }));
vi.mock('@xyflow/react', async (orig) => {
  const real = await orig<typeof import('@xyflow/react')>();
  const { createElement } = await import('react');
  const ReactFlow = (props: Parameters<typeof real.ReactFlow>[0]) => {
    rf.onConnect = (props.onConnect ?? null) as typeof rf.onConnect;
    return createElement(real.ReactFlow, props);
  };
  return { ...real, ReactFlow };
});

import { ApiError } from '../src/api';
import { GraphScreen } from '../src/screens/GraphScreen';
import { Canvas } from '../src/screens/graph/Canvas';

const bundle = (rev = 5): GraphBundle => {
  const graph = mkGraph(
    [
      { id: 'payments', kind: 'block', name: 'Payment integration' },
      { id: 'Gateway', kind: 'interface', name: 'Gateway', parentId: 'payments' },
      { id: 'mod', kind: 'module', name: 'Billing', status: 'done' },
    ],
  );
  graph.id = 'g1'; graph.projectId = 'p1'; graph.revision = rev; graph.branch = 'feat/orders';
  return { graph, map: mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }]), violations: [], unseen: [], previousSeen: 0 };
};
const entry = (): ProjectEntry => ({
  id: 'p1', name: 'shop', root: '/shop', createdAt: '2026-01-01T00:00:00Z', hasMap: true, mapUnseenByUser: 0,
  graphs: [{ id: 'g1', branch: 'feat/orders', state: 'active', title: 'Orders', revision: 5, chatIds: [], unseenByUser: 0, progress: { done: 0, total: 1 }, branchExists: true }],
});
const ok = (revision: number) => ({ revision, warnings: [], violations: [] });

beforeEach(() => {
  for (const m of Object.values(h)) m.mockReset();
  h.projects.mockResolvedValue([entry()]);
  h.graph.mockResolvedValue(bundle());
  h.chats.mockResolvedValue([]);
  h.history.mockResolvedValue([]);
  h.layout.mockResolvedValue({});
});
afterEach(cleanup);

const renderScreen = () => render(
  <MemoryRouter initialEntries={['/project/p1/branch/feat%2Forders']}>
    <Routes><Route path="/project/:projectId/branch/:branch" element={<GraphScreen />} /></Routes>
  </MemoryRouter>,
);
const onCanvas = (id: string) => document.querySelector(`.react-flow__node[data-id="${id}"]`) !== null;
const select = async (text: string) => { fireEvent.click(await screen.findByText(text)); return screen.findByRole('complementary', { name: 'Details' }); };

describe('graph editing', () => {
  it('selecting a node opens the side panel; editing the name POSTs with the loaded revision and reloads', async () => {
    h.graphOps.mockResolvedValue(ok(6));
    renderScreen();
    await select('Billing');
    const name = screen.getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Payments{Enter}');
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledTimes(1));
    expect(h.graphOps).toHaveBeenCalledWith('g1', 5, [{ op: 'updateNode', id: 'mod', set: { name: 'Payments' } }]);
    await waitFor(() => expect(h.graph).toHaveBeenCalledTimes(2));
  });

  it('a conflict toasts the server message verbatim, reloads, and keeps the draft marked not saved', async () => {
    h.graphOps.mockRejectedValue(new ApiError(400, 'conflict: mod changed in rev 6'));
    renderScreen();
    await select('Billing');
    const name = screen.getByLabelText('Name') as HTMLInputElement;
    await userEvent.clear(name);
    await userEvent.type(name, 'Mine{Enter}');
    expect(await screen.findByText('conflict: mod changed in rev 6')).toBeTruthy();
    expect(await screen.findByText('not saved')).toBeTruthy();
    expect(name.value).toBe('Mine');
    expect(h.graph).toHaveBeenCalledTimes(2);
  });

  it('Delete on a node with children asks cascade vs reparent, then calls graphDelete', async () => {
    h.graphDelete.mockResolvedValue(ok(6));
    renderScreen();
    await select('Payment integration');
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dlg = await screen.findByRole('dialog', { name: 'Delete node' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Move children up' }));
    await waitFor(() => expect(h.graphDelete).toHaveBeenCalledWith('g1', 5, ['payments'], 'reparent'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Delete key on a childless node deletes without a dialog', async () => {
    h.graphDelete.mockResolvedValue(ok(6));
    renderScreen();
    await select('Billing');
    fireEvent.keyDown(window, { key: 'Delete' });
    await waitFor(() => expect(h.graphDelete).toHaveBeenCalledWith('g1', 5, ['mod'], 'cascade'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Add child is offered for blocks but not for class-level nodes', async () => {
    renderScreen();
    await select('Payment integration');
    expect(screen.queryByRole('button', { name: 'Add child' })).not.toBeNull();
    fireEvent.click(await screen.findByText('Gateway'));
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveProperty('value', 'Gateway'));
    expect(screen.queryByRole('button', { name: 'Add child' })).toBeNull();
  });

  it('Add node asks kind and name, then sends addNode with a generated id', async () => {
    h.graphOps.mockResolvedValue(ok(6));
    renderScreen();
    await screen.findByText('Billing');
    await userEvent.click(screen.getByRole('button', { name: 'Add node' }));
    const dlg = screen.getByRole('dialog', { name: 'Add node' });
    await userEvent.selectOptions(within(dlg).getByLabelText('Kind'), 'module');
    await userEvent.type(within(dlg).getByLabelText('Name'), 'Order Service');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledWith('g1', 5, [
      { op: 'addNode', node: { id: 'order-service', kind: 'module', name: 'Order Service' } },
    ]));
  });

  it('the block + affordance adds a child under the block', async () => {
    h.graphOps.mockResolvedValue(ok(6));
    renderScreen();
    await userEvent.click(await screen.findByRole('button', { name: 'Add child to Payment integration' }));
    const dlg = screen.getByRole('dialog', { name: 'Add node' });
    expect(within(dlg).getByLabelText('Kind')).toHaveProperty('value', 'class');
    await userEvent.type(within(dlg).getByLabelText('Name'), 'Stripe');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledWith('g1', 5, [
      { op: 'addNode', node: { id: 'stripe', kind: 'class', name: 'Stripe', parentId: 'payments' } },
    ]));
  });

  it('adding a child to a closed block opens the block (saved open, siblings pinned) and shows the new node', async () => {
    const nested = (withStripe: boolean) => {
      const b = bundle(withStripe ? 6 : 5);
      b.graph.nodes.payments = { ...b.graph.nodes.payments, parentId: 'mod' };
      if (withStripe) b.graph.nodes.stripe = { ...b.graph.nodes.Gateway, id: 'stripe', kind: 'class', name: 'Stripe', parentId: 'payments' };
      return b;
    };
    let saved: Record<string, unknown> = {};
    let added = false;
    h.layout.mockImplementation((_t: string, _i: string, _k: string, pos: Record<string, unknown>) => { saved = { ...saved, ...pos }; return Promise.resolve({}); });
    h.graph.mockImplementation(() => { const b = nested(added); b.graph.layout = { canvas: saved as never }; return Promise.resolve(b); });
    h.graphOps.mockImplementation(() => { added = true; return Promise.resolve(ok(6)); });
    renderScreen();
    expect(await screen.findByRole('button', { name: 'Expand Payment integration' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Add child to Payment integration' }));
    const dlg = screen.getByRole('dialog', { name: 'Add node' });
    await userEvent.type(within(dlg).getByLabelText('Name'), 'Stripe');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(h.layout).toHaveBeenCalled());
    const [, , key, positions] = h.layout.mock.calls[0];
    expect(key).toBe('canvas');
    expect(positions.payments).toEqual({ x: expect.any(Number), y: expect.any(Number) });
    expect(positions.mod).toEqual({ x: expect.any(Number), y: expect.any(Number) });
    // the layout PUT lands before the reload GET, so the reload already draws the block open
    expect(h.layout.mock.invocationCallOrder[0]).toBeLessThan(h.graph.mock.invocationCallOrder[1]);
    await waitFor(() => expect(onCanvas('stripe')).toBe(true));
    expect(onCanvas('Gateway')).toBe(true);
    expect(screen.getByRole('button', { name: 'Collapse Payment integration' })).toBeTruthy();
  });

  it('adding a child to a childless block opens it', async () => {
    let saved: Record<string, unknown> = {};
    let added = false;
    const withLeaf = () => {
      const b = bundle(added ? 6 : 5);
      b.graph.nodes.leaf = { ...b.graph.nodes.payments, id: 'leaf', name: 'Leaf', parentId: 'mod' };
      if (added) b.graph.nodes.stripe = { ...b.graph.nodes.Gateway, id: 'stripe', kind: 'class', name: 'Stripe', parentId: 'leaf' };
      b.graph.layout = { canvas: saved as never };
      return b;
    };
    h.layout.mockImplementation((_t: string, _i: string, _k: string, pos: Record<string, unknown>) => { saved = { ...saved, ...pos }; return Promise.resolve({}); });
    h.graph.mockImplementation(() => Promise.resolve(withLeaf()));
    h.graphOps.mockImplementation(() => { added = true; return Promise.resolve(ok(6)); });
    renderScreen();
    await userEvent.click(await screen.findByRole('button', { name: 'Add child to Leaf' }));
    await userEvent.type(within(screen.getByRole('dialog', { name: 'Add node' })).getByLabelText('Name'), 'Stripe');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(onCanvas('stripe')).toBe(true));
    expect(screen.getByRole('button', { name: 'Collapse Leaf' })).toBeTruthy();
    expect((saved.leaf as { collapsed?: boolean }).collapsed).toBeUndefined();
  });

  it('adding under a block hidden inside a closed box opens the whole chain and saves each box open once drawn', async () => {
    let saved: Record<string, unknown> = { payments: { x: 20, y: 60, collapsed: true } };
    let added = false;
    const doc = () => {
      const b = bundle(added ? 6 : 5);
      b.graph.nodes.payments = { ...b.graph.nodes.payments, parentId: 'mod' };
      b.graph.nodes.cards = { ...b.graph.nodes.payments, id: 'cards', name: 'Cards', parentId: 'payments' };
      b.graph.nodes.Visa = { ...b.graph.nodes.Gateway, id: 'Visa', name: 'Visa', parentId: 'cards' };
      if (added) b.graph.nodes.stripe = { ...b.graph.nodes.Gateway, id: 'stripe', kind: 'class', name: 'Stripe', parentId: 'cards' };
      b.graph.layout = { canvas: saved as never };
      const cards = b.graph.nodes.cards;
      const unseen: ChangeRecord[] = [{ revision: 5, actor: 'agent:claude-code:c1', at: 'x', changes: [{ target: 'node', id: 'cards', action: 'update', fields: ['name'], before: cards, after: cards }] }];
      return { ...b, unseen };
    };
    h.layout.mockImplementation((_t: string, _i: string, _k: string, pos: Record<string, unknown>) => { saved = { ...saved, ...pos }; return Promise.resolve({}); });
    h.graph.mockImplementation(() => Promise.resolve(doc()));
    h.graphOps.mockImplementation(() => { added = true; return Promise.resolve(ok(6)); });
    renderScreen();
    expect(await screen.findByRole('button', { name: 'Expand Payment integration' })).toBeTruthy();
    expect(onCanvas('cards')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '1 change' }));
    const drawer = await screen.findByRole('complementary', { name: 'Changes' });
    fireEvent.click(within(drawer).getByRole('button', { name: /Cards/ }));
    const panel = await screen.findByRole('complementary', { name: 'Details' });
    await userEvent.click(within(panel).getByRole('button', { name: 'Add child' }));
    await userEvent.type(within(screen.getByRole('dialog', { name: 'Add node' })).getByLabelText('Name'), 'Stripe');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(onCanvas('stripe')).toBe(true));
    expect(onCanvas('Visa')).toBe(true);
    expect(screen.getByRole('button', { name: 'Collapse Payment integration' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Collapse Cards' })).toBeTruthy();
    await waitFor(() => expect(saved.cards).toEqual({ x: expect.any(Number), y: expect.any(Number) }));
    expect(saved.payments).toEqual({ x: 20, y: 60 });
  });

  it('Add node defaults its parent to the focused block', async () => {
    h.graphOps.mockResolvedValue(ok(6));
    renderScreen();
    fireEvent.doubleClick(await screen.findByText('Payment integration'));
    await screen.findByRole('navigation', { name: 'Breadcrumb' });
    await userEvent.click(screen.getByRole('button', { name: 'Add node' }));
    const dlg = screen.getByRole('dialog', { name: 'Add node' });
    await userEvent.type(within(dlg).getByLabelText('Name'), 'Stripe');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledWith('g1', 5, [
      { op: 'addNode', node: { id: 'stripe', kind: 'class', name: 'Stripe', parentId: 'payments' } },
    ]));
  });

  it('Promote calls api.promote for a done system-kind node', async () => {
    h.promote.mockResolvedValue(ok(6));
    renderScreen();
    await select('Billing');
    await userEvent.click(screen.getByRole('button', { name: 'Promote' }));
    await waitFor(() => expect(h.promote).toHaveBeenCalledWith('g1', ['mod']));
  });

  it('Cmd+Z undoes the last own write via the inverse of its record', async () => {
    h.graphOps.mockResolvedValueOnce(ok(6)).mockResolvedValueOnce(ok(7));
    const before = bundle().graph.nodes.mod;
    const record: ChangeRecord = {
      revision: 6, actor: 'user', at: 'x',
      changes: [{ target: 'node', id: 'mod', action: 'update', fields: ['name'], before, after: { ...before, name: 'Payments' } }],
    };
    h.history.mockImplementation(async (_t: string, _i: string, since?: number) => (since === undefined ? [] : [record]));
    h.graph.mockResolvedValueOnce(bundle(5)).mockResolvedValue(bundle(6));
    renderScreen();
    await select('Billing');
    const name = screen.getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Payments{Enter}');
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(h.graph).toHaveBeenCalledTimes(2));
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledTimes(2));
    expect(h.graphOps).toHaveBeenLastCalledWith('g1', 6, [{ op: 'updateNode', id: 'mod', set: { name: 'Billing' } }]);
  });
});

describe('designing flows', () => {
  const flowBundle = (rev = 5): GraphBundle => {
    const b = bundle(rev);
    for (const id of ['Order', 'Stripe', 'Mailer']) b.graph.nodes[id] = { ...b.graph.nodes.Gateway, id, name: id, kind: 'class', parentId: null };
    const base = { status: 'proposed' as const, createdBy: 'user' as const, updatedBy: 'user' as const, updatedRev: 1 };
    b.graph.edges = {
      s1: { ...base, id: 's1', from: 'Order', to: 'Stripe', kind: 'flow', flow: 'checkout', label: 'charge' },
      s2: { ...base, id: 's2', from: 'Stripe', to: 'Mailer', kind: 'flow', flow: 'checkout', label: 'notify', after: 's1' },
      s3: { ...base, id: 's3', from: 'Mailer', to: 'Order', kind: 'flow', flow: 'refund', label: 'refund' },
      r1: { ...base, id: 'r1', from: 'Order', to: 'Mailer', kind: 'depends-on' },
    };
    return b;
  };
  const connect = async (source: string, target: string) => {
    await waitFor(() => expect(rf.onConnect).not.toBeNull());
    act(() => rf.onConnect!({ source, target, sourceHandle: null, targetHandle: null }));
    return screen.findByRole('dialog', { name: 'New edge' });
  };
  const flowPicker = () => screen.findByRole('combobox', { name: 'Flow' });

  beforeEach(() => { h.graph.mockResolvedValue(flowBundle()); h.graphOps.mockResolvedValue(ok(6)); });

  it('connecting two classes defaults to a Flow step in the picked flow and sets after to the next position', async () => {
    renderScreen();
    await userEvent.selectOptions(await flowPicker(), 'refund');
    const dlg = await connect('Order', 'Stripe');
    expect(within(dlg).getByLabelText('Edge kind')).toHaveProperty('value', 'flow');
    expect(within(dlg).getByLabelText('Flow')).toHaveProperty('value', 'refund');
    await userEvent.type(within(dlg).getByLabelText('Label'), 'pay back');
    await userEvent.type(within(dlg).getByLabelText('Condition'), 'paid');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Add edge' }));
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledWith('g1', 5, [
      { op: 'addEdge', edge: { from: 'Order', to: 'Stripe', kind: 'flow', flow: 'refund', label: 'pay back', when: 'paid', after: 's3' } },
    ]));
  });

  it('a new flow name starts a flow (first step, no after)', async () => {
    renderScreen();
    await flowPicker();
    const dlg = await connect('Stripe', 'Mailer');
    expect(within(dlg).getByLabelText('Flow')).toHaveProperty('value', 'checkout');
    await userEvent.selectOptions(within(dlg).getByLabelText('Flow'), 'New flow…');
    await userEvent.type(within(dlg).getByLabelText('New flow name'), ' returns ');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Add edge' }));
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledWith('g1', 5, [
      { op: 'addEdge', edge: { from: 'Stripe', to: 'Mailer', kind: 'flow', flow: 'returns' } },
    ]));
  });

  it('a relation kind is still possible from the same dialog', async () => {
    renderScreen();
    await flowPicker();
    const dlg = await connect('Stripe', 'Order');
    await userEvent.selectOptions(within(dlg).getByLabelText('Edge kind'), 'calls');
    expect(within(dlg).queryByLabelText('Flow')).toBeNull();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Add edge' }));
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledWith('g1', 5, [
      { op: 'addEdge', edge: { from: 'Stripe', to: 'Order', kind: 'calls' } },
    ]));
  });

  it('a graph without flows still opens on Flow step with "Main flow" as the new name', async () => {
    h.graph.mockResolvedValue(bundle());
    renderScreen();
    await screen.findByText('Billing');
    const dlg = await connect('mod', 'Gateway');
    expect(within(dlg).getByLabelText('Edge kind')).toHaveProperty('value', 'flow');
    expect(within(dlg).getByLabelText('New flow name')).toHaveProperty('value', 'Main flow');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Add edge' }));
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledWith('g1', 5, [
      { op: 'addEdge', edge: { from: 'mod', to: 'Gateway', kind: 'flow', flow: 'Main flow' } },
    ]));
  });

  it('Rename and Delete flow appear only with one flow selected', async () => {
    renderScreen();
    const picker = await flowPicker();
    expect(screen.queryByRole('button', { name: 'Rename flow' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete flow' })).toBeNull();
    await userEvent.selectOptions(picker, 'checkout');
    expect(screen.getByRole('button', { name: 'Rename flow' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete flow' })).toBeTruthy();
  });

  it('Rename sends one write renaming every step of the flow', async () => {
    renderScreen();
    await userEvent.selectOptions(await flowPicker(), 'checkout');
    await userEvent.click(screen.getByRole('button', { name: 'Rename flow' }));
    const dlg = screen.getByRole('dialog', { name: 'Rename flow' });
    const input = within(dlg).getByLabelText('Flow name');
    expect(input).toHaveProperty('value', 'checkout');
    await userEvent.clear(input);
    await userEvent.type(input, 'purchase');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledTimes(1));
    expect(h.graphOps).toHaveBeenCalledWith('g1', 5, [
      { op: 'updateEdge', id: 's1', set: { flow: 'purchase' } },
      { op: 'updateEdge', id: 's2', set: { flow: 'purchase' } },
    ]);
  });

  it('Delete flow confirms, then removes every step in one write', async () => {
    renderScreen();
    await userEvent.selectOptions(await flowPicker(), 'checkout');
    await userEvent.click(screen.getByRole('button', { name: 'Delete flow' }));
    const dlg = screen.getByRole('dialog', { name: 'Delete flow' });
    expect(dlg.textContent).toContain('checkout');
    expect(h.graphOps).not.toHaveBeenCalled();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(h.graphOps).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Delete flow' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Delete flow' })).getByRole('button', { name: 'Delete flow' }));
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledTimes(1));
    expect(h.graphOps).toHaveBeenCalledWith('g1', 5, [{ op: 'removeEdge', id: 's1' }, { op: 'removeEdge', id: 's2' }]);
  });

  it('after a successful Rename the flow picker follows the new name', async () => {
    let renamed = false;
    h.graph.mockImplementation(() => {
      const b = flowBundle(renamed ? 6 : 5);
      if (renamed) for (const id of ['s1', 's2']) b.graph.edges[id] = { ...b.graph.edges[id], flow: 'purchase' };
      return Promise.resolve(b);
    });
    h.graphOps.mockImplementation(() => { renamed = true; return Promise.resolve(ok(6)); });
    renderScreen();
    await userEvent.selectOptions(await flowPicker(), 'checkout');
    await userEvent.click(screen.getByRole('button', { name: 'Rename flow' }));
    const input = within(screen.getByRole('dialog', { name: 'Rename flow' })).getByLabelText('Flow name');
    await userEvent.clear(input);
    await userEvent.type(input, 'purchase{Enter}');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Flow' })).toHaveProperty('value', 'purchase'));
  });

  it('Rename is disabled for a blank, unchanged or already used name', async () => {
    renderScreen();
    await userEvent.selectOptions(await flowPicker(), 'checkout');
    await userEvent.click(screen.getByRole('button', { name: 'Rename flow' }));
    const dlg = screen.getByRole('dialog', { name: 'Rename flow' });
    const input = within(dlg).getByLabelText('Flow name');
    const rename = within(dlg).getByRole('button', { name: 'Rename' });
    expect(rename).toHaveProperty('disabled', true);
    await userEvent.clear(input);
    await userEvent.type(input, '  ');
    expect(rename).toHaveProperty('disabled', true);
    await userEvent.clear(input);
    await userEvent.type(input, ' refund ');
    expect(rename).toHaveProperty('disabled', true);
    expect(within(dlg).getByText('A flow with this name exists')).toBeTruthy();
    await userEvent.keyboard('{Enter}');
    expect(h.graphOps).not.toHaveBeenCalled();
    await userEvent.type(input, 's');
    expect(rename).toHaveProperty('disabled', false);
    expect(within(dlg).queryByText('A flow with this name exists')).toBeNull();
  });

  it('Delete/Backspace and Cmd+Z do nothing while the Delete flow dialog is open', async () => {
    renderScreen();
    await userEvent.selectOptions(await flowPicker(), 'checkout');
    await select('Billing');
    const name = screen.getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Payments{Enter}');
    await waitFor(() => expect(h.graphOps).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('button', { name: 'Delete flow' }));
    const dlg = screen.getByRole('dialog', { name: 'Delete flow' });
    within(dlg).getByRole('button', { name: 'Cancel' }).focus();
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Backspace' });
      fireEvent.keyDown(window, { key: 'Delete' });
      fireEvent.keyDown(window, { key: 'z', metaKey: true });
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(h.graphDelete).not.toHaveBeenCalled();
    expect(h.history).not.toHaveBeenCalledWith('graph', 'g1', expect.any(Number));
    expect(h.graphOps).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: 'Delete flow' })).toBeTruthy();
  });

  it('a read-only canvas shows no Rename / Delete flow', async () => {
    const b = flowBundle();
    render(
      <Canvas graph={b.graph} map={b.map} violations={[]} focus={null} flow="checkout" onFlow={() => {}} onOpen={() => {}}
        readOnly onRenameFlow={() => {}} onDeleteFlow={() => {}}
      />,
    );
    expect(await screen.findByRole('combobox', { name: 'Flow' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rename flow' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete flow' })).toBeNull();
  });
});
