// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Violation } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';
import type { Chat, GraphBundle, ProjectEntry } from '../src/api';
import type { LiveEvent } from '../src/live';

const h = vi.hoisted(() => ({
  projects: vi.fn(), graph: vi.fn(), chats: vi.fn(), layout: vi.fn(), graphState: vi.fn(),
  handlers: [] as Array<(e: LiveEvent) => void>,
  online: true,
}));
vi.mock('../src/api', async (orig) => ({
  ...(await orig<typeof import('../src/api')>()),
  api: { projects: h.projects, graph: h.graph, chats: h.chats, layout: h.layout, graphState: h.graphState },
}));
vi.mock('../src/live', () => ({
  subscribe: (fn: (e: LiveEvent) => void) => {
    h.handlers.push(fn);
    return () => { h.handlers = h.handlers.filter((x) => x !== fn); };
  },
  useOnline: () => h.online,
}));

import { ApiError } from '../src/api';
import { GraphScreen, useGraphDoc } from '../src/screens/GraphScreen';

const bundle = (rev = 5): GraphBundle => {
  const graph = mkGraph(
    [
      { id: 'Order', kind: 'class', name: 'Order', parentId: 'arch:orders' },
      { id: 'PlaceOrder', kind: 'class', name: 'PlaceOrder', parentId: 'arch:app' },
      { id: 'payments', kind: 'block', name: 'Payment integration' },
      { id: 'PaymentGateway', kind: 'interface', name: 'PaymentGateway', parentId: 'payments', status: 'done' },
      { id: 'StripeGateway', kind: 'class', name: 'StripeGateway', parentId: 'payments' },
    ],
    [{ id: 'e2', from: 'Order', to: 'PaymentGateway', kind: 'depends-on' }],
  );
  graph.id = 'g1';
  graph.projectId = 'p1';
  graph.revision = rev;
  graph.branch = 'feat/orders';
  graph.chatIds = ['c1'];
  const map = mkMap([
    { id: 'domain', kind: 'layer', name: 'Domain' },
    { id: 'orders', kind: 'module', name: 'Orders', parentId: 'domain' },
    { id: 'app', kind: 'layer', name: 'App' },
  ]);
  const v: Violation = {
    edgeId: 'e2', ruleOwner: 'domain', rule: { type: 'may-not-depend-on', target: 'infra' }, message: 'Domain must not depend on infra',
  };
  return { graph, map, violations: [v], unseen: [], previousSeen: 0 };
};
const entry = (): ProjectEntry => ({
  id: 'p1', name: 'shop', root: '/shop', createdAt: '2026-01-01T00:00:00Z', hasMap: true, mapUnseenByUser: 0,
  graphs: [{
    id: 'g1', branch: 'feat/orders', state: 'active', title: 'Orders', revision: 5, chatIds: ['c1'],
    unseenByUser: 0, progress: { done: 1, total: 4 }, branchExists: true,
  }],
});
const chat: Chat = {
  id: 'c1', projectId: 'p1', branch: 'feat/orders', title: 'Build orders', client: 'claude-code',
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', graphId: 'g1',
};

const emit = (e: LiveEvent) => act(() => { h.handlers.forEach((fn) => fn(e)); });
const changed = (revision: number, docId = 'g1', docType: 'graph' | 'architecture' = 'graph'): LiveEvent =>
  ({ type: 'doc.changed', projectId: 'p1', docType, docId, revision, actor: 'user' });
const renderScreen = () => render(
  <MemoryRouter initialEntries={['/project/p1/branch/feat%2Forders']}>
    <Routes>
      <Route path="/" element={<p>chats home</p>} />
      <Route path="/project/:projectId/branch/:branch" element={<GraphScreen />} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => {
  h.handlers = [];
  h.online = true;
  h.projects.mockReset().mockResolvedValue([entry()]);
  h.graph.mockReset().mockResolvedValue(bundle());
  h.chats.mockReset().mockResolvedValue([chat]);
  h.layout.mockReset().mockResolvedValue({});
  h.graphState.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

describe('GraphScreen', () => {
  it('shows the header: branch, chats, rev, progress, live, violations', async () => {
    renderScreen();
    expect(await screen.findByRole('heading', { name: 'feat/orders' })).toBeTruthy();
    expect(screen.getByText('rev 5')).toBeTruthy();
    expect(screen.getByText('1/4 done')).toBeTruthy();
    expect(screen.getByText('live')).toBeTruthy();
    expect(screen.getByText('base master')).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Build orders/)).toBeTruthy());
    await userEvent.click(screen.getByRole('button', { name: '1 violation' }));
    expect(screen.getByText('Domain must not depend on infra')).toBeTruthy();
  });

  it('shows offline when disconnected', async () => {
    h.online = false;
    renderScreen();
    expect(await screen.findByText('offline')).toBeTruthy();
  });

  it('system view shows frames and the block as a card with its class count', async () => {
    renderScreen();
    expect(await screen.findByText('Payment integration')).toBeTruthy();
    expect(screen.getByText('Domain')).toBeTruthy();
    expect(screen.getByText('2 classes')).toBeTruthy();
    expect(screen.queryByText('StripeGateway')).toBeNull();
  });

  it('class tab shows class nodes', async () => {
    renderScreen();
    await screen.findByText('Payment integration');
    await userEvent.click(screen.getByRole('tab', { name: 'Class' }));
    expect(await screen.findByText('StripeGateway')).toBeTruthy();
    expect(screen.getByText('PlaceOrder')).toBeTruthy();
  });

  it('double-click drills into a block with a breadcrumb that navigates back', async () => {
    renderScreen();
    // user-event's mousedown has no `view` in jsdom, which d3-zoom (pane) dereferences; fire the dblclick directly.
    fireEvent.doubleClick(await screen.findByText('Payment integration'));
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(nav.textContent).toBe('System › Payment integration');
    expect(await screen.findByText('StripeGateway')).toBeTruthy();
    expect(screen.queryByText('PlaceOrder')).toBeNull();
    await userEvent.click(within(nav).getByRole('button', { name: 'System' }));
    expect(await screen.findByText('2 classes')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
  });

  it('refetches on a higher revision, ignores an equal one, and refetches on reconnect', async () => {
    renderScreen();
    await screen.findByText('rev 5');
    expect(h.graph).toHaveBeenCalledTimes(1);
    await emit(changed(5));
    await emit(changed(4));
    expect(h.graph).toHaveBeenCalledTimes(1);
    h.graph.mockResolvedValue(bundle(6));
    await emit(changed(6));
    expect(await screen.findByText('rev 6')).toBeTruthy();
    expect(h.graph).toHaveBeenCalledTimes(2);
    await emit({ type: 'reconnected' });
    await waitFor(() => expect(h.graph).toHaveBeenCalledTimes(3));
  });

  it('refetches when the project map changes with a newer revision', async () => {
    renderScreen();
    await screen.findByText('rev 5');
    await emit(changed(1, 'p1', 'architecture'));
    expect(h.graph).toHaveBeenCalledTimes(1);
    await emit(changed(2, 'p1', 'architecture'));
    await waitFor(() => expect(h.graph).toHaveBeenCalledTimes(2));
  });

  it('shows the no-graph message when the branch has none', async () => {
    h.projects.mockResolvedValue([{ ...entry(), graphs: [] }]);
    renderScreen();
    expect(await screen.findByText('No graph for this branch yet.')).toBeTruthy();
    expect(h.graph).not.toHaveBeenCalled();
  });

  it('falls back to the latest archived graph', async () => {
    const e = entry();
    const base = e.graphs[0];
    h.projects.mockResolvedValue([{
      ...e, graphs: [{ ...base, id: 'old', state: 'archived', revision: 2 }, { ...base, id: 'newer', state: 'archived', revision: 9 }],
    }]);
    renderScreen();
    await screen.findByText('rev 5');
    expect(h.graph).toHaveBeenCalledWith('newer');
  });

  it('shows the empty-graph message', async () => {
    const b = bundle();
    b.graph.nodes = {};
    b.graph.edges = {};
    b.violations = [];
    h.graph.mockResolvedValue(b);
    renderScreen();
    expect(await screen.findByText('The graph is empty. Ask the agent to design the change.')).toBeTruthy();
  });

  it('shows the server error text with a back link', async () => {
    h.graph.mockRejectedValue(new ApiError(500, 'Internal error'));
    renderScreen();
    expect(await screen.findByText('Internal error')).toBeTruthy();
    await userEvent.click(screen.getByRole('link', { name: 'Back to chats' }));
    expect(await screen.findByText('chats home')).toBeTruthy();
  });

  it('collapsing a block in class view hides its children and saves collapsed in the layout', async () => {
    renderScreen();
    await screen.findByText('Payment integration');
    await userEvent.click(screen.getByRole('tab', { name: 'Class' }));
    await screen.findByText('StripeGateway');
    await userEvent.click(screen.getByRole('button', { name: 'Collapse Payment integration' }));
    await waitFor(() => expect(screen.queryByText('StripeGateway')).toBeNull());
    expect(screen.queryByText('PaymentGateway')).toBeNull();
    expect(await screen.findByText('2 hidden')).toBeTruthy();
    expect(h.layout).toHaveBeenCalledWith('graph', 'g1', 'class:all', {
      payments: expect.objectContaining({ collapsed: true }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Expand Payment integration' }));
    expect(await screen.findByText('StripeGateway')).toBeTruthy();
  });

  it('Tidy saves auto-layout positions for the current view', async () => {
    renderScreen();
    await screen.findByText('Payment integration');
    await userEvent.click(screen.getByRole('button', { name: 'Tidy' }));
    await waitFor(() => expect(h.layout).toHaveBeenCalledTimes(1));
    const [docType, id, view, positions] = h.layout.mock.calls[0];
    expect([docType, id, view]).toEqual(['graph', 'g1', 'system']);
    expect(Object.keys(positions)).toContain('payments');
    expect(positions.payments).toEqual({ x: expect.any(Number), y: expect.any(Number) });
  });

  it('Archive calls graphState and reloads', async () => {
    renderScreen();
    await userEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    expect(h.graphState).toHaveBeenCalledWith('g1', 'archived');
    await waitFor(() => expect(h.graph).toHaveBeenCalledTimes(2));
  });
});

describe('useGraphDoc', () => {
  it('ignores stale responses', async () => {
    let resolveFirst!: (b: GraphBundle) => void;
    h.graph.mockReset()
      .mockImplementationOnce(() => new Promise<GraphBundle>((r) => { resolveFirst = r; }))
      .mockResolvedValue(bundle(7));
    function Probe() {
      const { data, reload } = useGraphDoc('g1');
      return <><span>{`rev:${data?.graph.revision ?? '-'}`}</span><button type="button" onClick={() => { void reload(); }}>go</button></>;
    }
    render(<Probe />);
    await userEvent.click(screen.getByText('go'));
    await screen.findByText('rev:7');
    await act(async () => { resolveFirst(bundle(3)); });
    expect(screen.getByText('rev:7')).toBeTruthy();
  });
});
