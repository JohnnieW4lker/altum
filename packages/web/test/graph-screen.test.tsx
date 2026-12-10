// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeRecord, Violation } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';
import type { Chat, GraphBundle, ProjectEntry } from '../src/api';
import type { LiveEvent } from '../src/live';

const h = vi.hoisted(() => ({
  projects: vi.fn(), graph: vi.fn(), chats: vi.fn(), layout: vi.fn(), graphState: vi.fn(), seen: vi.fn(),
  handlers: [] as Array<(e: LiveEvent) => void>,
  online: true,
}));
vi.mock('../src/api', async (orig) => ({
  ...(await orig<typeof import('../src/api')>()),
  api: { projects: h.projects, graph: h.graph, chats: h.chats, layout: h.layout, graphState: h.graphState, seen: h.seen },
}));
vi.mock('../src/live', () => ({
  subscribe: (fn: (e: LiveEvent) => void) => {
    h.handlers.push(fn);
    return () => { h.handlers = h.handlers.filter((x) => x !== fn); };
  },
  useOnline: () => h.online,
}));

import { ApiError } from '../src/api';
import { sizeOf } from '../src/screens/graph/Canvas';
import { GraphScreen, useGraphDoc } from '../src/screens/GraphScreen';

const bundle = (rev = 5): GraphBundle => {
  const graph = mkGraph(
    [
      { id: 'Order', kind: 'class', name: 'Order', parentId: 'arch:orders' },
      { id: 'PlaceOrder', kind: 'class', name: 'PlaceOrder', parentId: 'arch:app' },
      { id: 'payments', kind: 'block', name: 'Payment integration', parentId: 'arch:app' },
      { id: 'PaymentGateway', kind: 'interface', name: 'PaymentGateway', parentId: 'payments', status: 'done' },
      { id: 'StripeGateway', kind: 'class', name: 'StripeGateway', parentId: 'payments' },
      { id: 'search', kind: 'block', name: 'Search', parentId: 'arch:app' },
      { id: 'Index', kind: 'class', name: 'Index', parentId: 'search' },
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
/** An unseen edit to StripeGateway, which sits inside the otherwise untouched `payments` block. */
const stripeChange = (): ChangeRecord[] => {
  const node = bundle().graph.nodes.StripeGateway;
  return [{
    revision: 5, actor: 'agent:claude-code:c1', at: '2026-01-01T10:00:00Z',
    changes: [{ target: 'node', id: 'StripeGateway', action: 'update', fields: ['description'], before: { ...node, description: 'old' }, after: node }],
  }];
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
  h.seen.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

describe('GraphScreen', () => {
  it('shows the header: branch, chats, rev, progress, live, violations', async () => {
    renderScreen();
    expect(await screen.findByRole('heading', { name: 'feat/orders' })).toBeTruthy();
    expect(screen.getByText('rev 5')).toBeTruthy();
    expect(screen.getByText('1/5 done')).toBeTruthy();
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

  it('renders one canvas without System/Class tabs; an untouched block is closed with a class count', async () => {
    renderScreen();
    expect(await screen.findByText('Payment integration')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByText('Domain')).toBeTruthy();
    expect(screen.getByText('2 classes')).toBeTruthy();
    expect(screen.getAllByText('1 class')).toHaveLength(2); // Orders and Search
    expect(screen.queryByText('StripeGateway')).toBeNull();
    expect(screen.getByText('PlaceOrder')).toBeTruthy();
  });

  it('opens a block that holds an unseen change on first load, next to its class', async () => {
    h.graph.mockResolvedValue({ ...bundle(), unseen: stripeChange() });
    renderScreen();
    expect(await screen.findByText('StripeGateway')).toBeTruthy();
    expect(screen.getByText('Payment integration')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Collapse Payment integration' })).toBeTruthy();
    expect(screen.getAllByText('1 class')).toHaveLength(2); // Orders and Search stay closed
    expect(screen.queryByText('Index')).toBeNull();
  });

  it('the toggle saves collapsed under the canvas key and pins closed-by-default siblings closed', async () => {
    h.graph.mockResolvedValue({ ...bundle(), unseen: stripeChange() });
    renderScreen();
    await screen.findByText('StripeGateway');
    await userEvent.click(screen.getByRole('button', { name: 'Collapse Payment integration' }));
    await waitFor(() => expect(screen.queryByText('StripeGateway')).toBeNull());
    expect(await screen.findByText('1 changed')).toBeTruthy();
    expect(h.layout).toHaveBeenCalledWith('graph', 'g1', 'canvas', expect.objectContaining({
      payments: expect.objectContaining({ collapsed: true }),
      search: expect.objectContaining({ collapsed: true }),
    }));
    await userEvent.click(screen.getByRole('button', { name: 'Expand Payment integration' }));
    expect(await screen.findByText('StripeGateway')).toBeTruthy();
    const last = h.layout.mock.calls[h.layout.mock.calls.length - 1];
    expect(last[2]).toBe('canvas');
    expect(last[3].payments.collapsed).toBeUndefined();
  });

  it('a saved collapsed entry wins over the unseen-change default after reload', async () => {
    const b = { ...bundle(), unseen: stripeChange() };
    b.graph.layout = { canvas: { payments: { x: 0, y: 0, collapsed: true } } };
    h.graph.mockResolvedValue(b);
    renderScreen();
    expect(await screen.findByText('Payment integration')).toBeTruthy();
    expect(await screen.findByText('1 changed')).toBeTruthy();
    expect(screen.queryByText('StripeGateway')).toBeNull();
    expect(screen.getByRole('button', { name: 'Expand Payment integration' })).toBeTruthy();
  });

  it('a saved entry without collapsed keeps a box open', async () => {
    const b = bundle();
    b.graph.layout = { canvas: { payments: { x: 0, y: 0 } } };
    h.graph.mockResolvedValue(b);
    renderScreen();
    expect(await screen.findByText('StripeGateway')).toBeTruthy();
  });

  it('closing a box that hides the focus dims nothing', async () => {
    h.graph.mockResolvedValue({ ...bundle(), unseen: stripeChange() });
    renderScreen();
    fireEvent.doubleClick(await screen.findByText('Payment integration'));
    await screen.findByRole('navigation', { name: 'Breadcrumb' });
    await waitFor(() => expect(document.querySelectorAll('.dimmed-out').length).toBeGreaterThan(0));
    await userEvent.click(screen.getByRole('button', { name: 'Collapse App' }));
    await waitFor(() => expect(screen.queryByText('StripeGateway')).toBeNull());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Collapse Payment integration' })).toBeNull());
    expect(document.querySelectorAll('.dimmed-out').length).toBe(0);
  });

  it('a focus whose box is deleted is cleared and does not come back when the box returns', async () => {
    h.graph.mockResolvedValue({ ...bundle(), unseen: stripeChange() });
    renderScreen();
    fireEvent.doubleClick(await screen.findByText('Payment integration'));
    await screen.findByRole('navigation', { name: 'Breadcrumb' });
    const gone = bundle(6);
    delete gone.graph.nodes.search; delete gone.graph.nodes.Index;
    delete gone.graph.nodes.payments; delete gone.graph.nodes.PaymentGateway; delete gone.graph.nodes.StripeGateway;
    gone.graph.edges = {};
    h.graph.mockResolvedValue(gone);
    await emit(changed(6));
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull());
    h.graph.mockResolvedValue(bundle(7));
    await emit(changed(7));
    expect(await screen.findByText('Payment integration')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
  });

  it('Mark seen first pins boxes that were open only because of the change, so they stay open after reload', async () => {
    h.graph.mockResolvedValueOnce({ ...bundle(), unseen: stripeChange() });
    let saved: Record<string, unknown> = {};
    h.layout.mockImplementation((_t: string, _i: string, _k: string, pos: Record<string, unknown>) => { saved = { ...saved, ...pos }; return Promise.resolve({}); });
    h.graph.mockImplementation(() => { const b = bundle(); b.graph.layout = { canvas: saved as never }; return Promise.resolve(b); });
    h.graph.mockResolvedValueOnce({ ...bundle(), unseen: stripeChange() });
    renderScreen();
    await screen.findByText('StripeGateway');
    await userEvent.click(screen.getByRole('button', { name: /^1 changes?$/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mark seen' }));
    await waitFor(() => expect(h.seen).toHaveBeenCalled());
    expect(h.layout).toHaveBeenCalledWith('graph', 'g1', 'canvas', expect.objectContaining({ payments: { x: expect.any(Number), y: expect.any(Number) } }));
    await waitFor(() => expect(h.graph).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('StripeGateway')).toBeTruthy();
    expect(screen.queryByText('Index')).toBeNull(); // closed-by-default boxes are pinned closed
  });

  it('Mark seen waits for the pin PUT to settle before reloading', async () => {
    h.graph.mockResolvedValueOnce({ ...bundle(), unseen: stripeChange() });
    let saved: Record<string, unknown> = {};
    let release!: () => void;
    h.layout.mockImplementation((_t: string, _i: string, _k: string, pos: Record<string, unknown>) => new Promise((r) => {
      release = () => { saved = { ...saved, ...pos }; r({}); };
    }));
    h.graph.mockImplementation(() => { const b = bundle(); b.graph.layout = { canvas: saved as never }; return Promise.resolve(b); });
    renderScreen();
    await screen.findByText('StripeGateway');
    await userEvent.click(screen.getByRole('button', { name: /^1 changes?$/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mark seen' }));
    await waitFor(() => expect(h.layout).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(h.graph).toHaveBeenCalledTimes(1); // no reload while the PUT is pending
    expect(h.seen).not.toHaveBeenCalled(); // the pin lands before the seen marker moves
    await act(async () => { release(); });
    await waitFor(() => expect(h.graph).toHaveBeenCalledTimes(2));
    expect(h.seen.mock.invocationCallOrder[0]).toBeLessThan(h.graph.mock.invocationCallOrder[1]);
    expect(await screen.findByText('StripeGateway')).toBeTruthy();
  });

  it('a live change inside a closed box does not open it: the summary counts it and no layout is written', async () => {
    renderScreen();
    expect(await screen.findByRole('button', { name: 'Expand Payment integration' })).toBeTruthy();
    expect(screen.queryByText('1 changed')).toBeNull();
    h.graph.mockResolvedValue({ ...bundle(6), unseen: stripeChange() });
    await emit(changed(6));
    expect(await screen.findByText('rev 6')).toBeTruthy();
    expect(await screen.findByText('1 changed')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('StripeGateway')).toBeNull();
    expect(screen.getByRole('button', { name: 'Expand Payment integration' })).toBeTruthy();
    expect(h.layout).not.toHaveBeenCalled();
  });

  it('after Mark seen the default-open set is taken again from the (now empty) unseen set', async () => {
    // payments (saved closed) holds the box `cards`, which holds the changed class Visa.
    const withCards = (rev = 5) => {
      const b = bundle(rev);
      b.graph.nodes.cards = { ...b.graph.nodes.search, id: 'cards', name: 'Cards', parentId: 'payments' };
      b.graph.nodes.Visa = { ...b.graph.nodes.Index, id: 'Visa', name: 'Visa', parentId: 'cards' };
      return b;
    };
    const visa = withCards().graph.nodes.Visa;
    const unseen: ChangeRecord[] = [{ revision: 5, actor: 'agent:claude-code:c1', at: 'x', changes: [{ target: 'node', id: 'Visa', action: 'update', fields: ['name'], before: visa, after: visa }] }];
    let saved: Record<string, unknown> = { payments: { x: 240, y: 60, collapsed: true } };
    h.layout.mockImplementation((_t: string, _i: string, _k: string, pos: Record<string, unknown>) => { saved = { ...saved, ...pos }; return Promise.resolve({}); });
    h.graph.mockImplementation(() => { const b = withCards(); b.graph.layout = { canvas: saved as never }; return Promise.resolve(b); });
    h.graph.mockImplementationOnce(() => { const b = withCards(); b.graph.layout = { canvas: saved as never }; return Promise.resolve({ ...b, unseen }); });
    renderScreen();
    expect(await screen.findByText('1 changed')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^1 changes?$/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mark seen' }));
    await waitFor(() => expect(h.graph).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('1 changed')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Expand Payment integration' }));
    expect(await screen.findByRole('button', { name: 'Expand Cards' })).toBeTruthy();
    expect(screen.queryByText('Visa')).toBeNull();
  });

  it('opening a pinned closed box pushes the pinned box to its right out of the way', async () => {
    const b = bundle();
    // App is a top-level frame; its children are pinned side by side, the boxes closed (a closed box is a 240-wide card).
    b.graph.layout = { canvas: {
      PlaceOrder: { x: 20, y: 60 }, payments: { x: 320, y: 60, collapsed: true }, search: { x: 620, y: 60, collapsed: true },
    } };
    h.graph.mockResolvedValue(b);
    renderScreen();
    await userEvent.click(await screen.findByRole('button', { name: 'Expand Payment integration' }));
    await screen.findByText('StripeGateway');
    // React Flow draws absolute positions; children of App are compared to App's origin.
    const abs = (id: string) => {
      const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
      const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(el.style.transform)!;
      return { x: Number(m[1]), y: Number(m[2]), width: parseFloat(el.style.width), height: parseFloat(el.style.height) };
    };
    const box = (id: string) => { const b = abs(id), p = abs('arch:app'); return { ...b, x: b.x - p.x, y: b.y - p.y }; };
    await waitFor(() => expect(box('payments').width).toBeGreaterThan(240));
    const pay = box('payments');
    const search = box('search');
    expect(pay).toMatchObject({ x: 320, y: 60 });
    expect(search.x >= pay.x + pay.width || search.y >= pay.y + pay.height).toBe(true); // moved clear of the opened box
    expect(box('PlaceOrder')).toMatchObject({ x: 20, y: 60 }); // left of it: untouched
  });

  it('Mark seen still marks, closes the drawer and reloads when the pin PUT throws', async () => {
    h.graph.mockResolvedValueOnce({ ...bundle(), unseen: stripeChange() });
    h.layout.mockImplementation(() => { throw new Error('layout boom'); });
    renderScreen();
    await screen.findByText('StripeGateway');
    await userEvent.click(screen.getByRole('button', { name: /^1 changes?$/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mark seen' }));
    await waitFor(() => expect(h.graph).toHaveBeenCalledTimes(2));
    expect(h.seen).toHaveBeenCalledWith('graph', 'g1', 5);
    expect(screen.queryByRole('complementary', { name: 'Changes' })).toBeNull();
    expect(await screen.findByText('layout boom')).toBeTruthy();
  });

  it('double-click focuses a block with an All breadcrumb that clears the focus', async () => {
    renderScreen();
    // user-event's mousedown has no `view` in jsdom, which d3-zoom (pane) dereferences; fire the dblclick directly.
    fireEvent.doubleClick(await screen.findByText('Payment integration'));
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(nav.textContent).toBe('All › App › Payment integration');
    const node = (t: string) => [...document.querySelectorAll<HTMLElement>('.react-flow__node')].find((n) => n.textContent?.includes(t))!;
    expect(node('PlaceOrder').classList.contains('dimmed-out')).toBe(true);
    expect(node('Search').classList.contains('dimmed-out')).toBe(true);
    expect(node('Payment integration').classList.contains('dimmed-out')).toBe(false);
    await userEvent.click(within(nav).getByRole('button', { name: 'All' }));
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    expect(document.querySelectorAll('.dimmed-out').length).toBe(0);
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

  it('Tidy saves auto-layout positions for the current view', async () => {
    renderScreen();
    await screen.findByText('Payment integration');
    await userEvent.click(screen.getByRole('button', { name: 'Tidy' }));
    await waitFor(() => expect(h.layout).toHaveBeenCalledTimes(1));
    const [docType, id, view, positions] = h.layout.mock.calls[0];
    expect([docType, id, view]).toEqual(['graph', 'g1', 'canvas']);
    expect(Object.keys(positions)).toContain('payments');
    expect(positions.payments).toEqual({ x: expect.any(Number), y: expect.any(Number), collapsed: true });
  });

  it('Spacing choice is remembered, spreads Tidy wider, and ignores junk', async () => {
    const spread = (pos: Record<string, { x: number; y: number }>) =>
      Math.max(...Object.values(pos).map((p) => p.x + p.y));
    localStorage.setItem('altum.spacing', 'huge');
    renderScreen();
    await screen.findByText('Payment integration');
    const select = screen.getByRole('combobox', { name: 'Spacing' }) as HTMLSelectElement;
    expect(select.value).toBe('normal');
    await userEvent.selectOptions(select, 'compact');
    await userEvent.click(screen.getByRole('button', { name: 'Tidy' }));
    await waitFor(() => expect(h.layout).toHaveBeenCalledTimes(1));
    const compact = spread(h.layout.mock.calls[0][3]);
    await userEvent.selectOptions(select, 'roomy');
    expect(localStorage.getItem('altum.spacing')).toBe('roomy');
    await userEvent.click(screen.getByRole('button', { name: 'Tidy' }));
    await waitFor(() => expect(h.layout).toHaveBeenCalledTimes(2));
    expect(spread(h.layout.mock.calls[1][3])).toBeGreaterThan(compact);
    cleanup();
    renderScreen();
    await screen.findByText('Payment integration');
    expect((screen.getByRole('combobox', { name: 'Spacing' }) as HTMLSelectElement).value).toBe('roomy');
    localStorage.removeItem('altum.spacing');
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

  describe('flow mode', () => {
    const flowBundle = (): GraphBundle => {
      const b = bundle();
      b.graph.nodes.Mailer = { ...b.graph.nodes.PlaceOrder, id: 'Mailer', name: 'Mailer' };
      b.graph.nodes.Audit = { ...b.graph.nodes.PlaceOrder, id: 'Audit', name: 'Audit' };
      const base = { ...b.graph.edges.e2, status: 'proposed' as const };
      b.graph.edges.f1 = { ...base, id: 'f1', from: 'PlaceOrder', to: 'Mailer', kind: 'flow', flow: 'checkout', label: 'place' } as never;
      b.graph.edges.f2 = { ...base, id: 'f2', from: 'Mailer', to: 'Audit', kind: 'flow', flow: 'refund', label: 'mail' } as never;
      return b;
    };
    const node = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;

    it('sizeOf gives helper classes the narrower card', () => {
      const n = (role?: 'main' | 'helper') => ({
        id: 'x', kind: 'node' as const,
        data: { name: 'X', nodeKind: 'class', status: 'proposed', description: 'One line.', dimmed: false, hiddenClassCount: 0, progress: null, isBlock: false, role } as never,
      });
      expect(sizeOf(n('helper')).width).toBeLessThan(sizeOf(n('main')).width);
      expect(sizeOf(n('helper')).height).toBe(sizeOf(n()).height); // heights follow the text: same text, same height
    });

    it('no picker and no role classes without flow steps', async () => {
      renderScreen();
      await screen.findByText('PlaceOrder');
      expect(screen.queryByRole('combobox', { name: 'Flow' })).toBeNull();
      expect(document.querySelector('.role-main, .role-helper')).toBeNull();
    });

    it('shows the picker; choosing a flow recomputes main and helper', async () => {
      h.graph.mockResolvedValue(flowBundle());
      renderScreen();
      const picker = await screen.findByRole('combobox', { name: 'Flow' });
      expect([...(picker as HTMLSelectElement).options].map((o) => o.text)).toEqual(['All flows', 'checkout', 'refund']);
      await waitFor(() => expect(node('Mailer').querySelector('.role-main')).not.toBeNull());
      expect(node('PlaceOrder').querySelector('.role-main')).not.toBeNull();
      await userEvent.selectOptions(picker, 'refund');
      await waitFor(() => expect(node('PlaceOrder').querySelector('.role-helper')).not.toBeNull());
      expect(node('Mailer').querySelector('.role-main')).not.toBeNull();
      expect(within(node('Audit')).getByLabelText('step 1')).toBeTruthy();
    });
  });
});
