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
  gate: () => Promise.resolve(),
}));
vi.mock('../src/api', async (orig) => ({
  ...(await orig<typeof import('../src/api')>()),
  api: { projects: h.projects, graph: h.graph, chats: h.chats, layout: h.layout, graphState: h.graphState },
}));
vi.mock('../src/model/layout', async (orig) => {
  const actual = await orig<typeof import('../src/model/layout')>();
  return { ...actual, autoLayout: (...a: Parameters<typeof actual.autoLayout>) => h.gate().then(() => actual.autoLayout(...a)) };
});
vi.mock('../src/live', () => ({
  subscribe: (fn: (e: LiveEvent) => void) => {
    h.handlers.push(fn);
    return () => { h.handlers = h.handlers.filter((x) => x !== fn); };
  },
  useOnline: () => h.online,
}));

import { GraphScreen } from '../src/screens/GraphScreen';

const bundle = (rev = 5): GraphBundle => {
  const graph = mkGraph(
    [
      { id: 'Order', kind: 'class', name: 'Order', parentId: 'arch:orders' },
      { id: 'PlaceOrder', kind: 'class', name: 'PlaceOrder', parentId: 'arch:app' },
      { id: 'payments', kind: 'block', name: 'Payment integration', parentId: 'arch:app' },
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
  h.gate = () => Promise.resolve();
  h.projects.mockReset().mockResolvedValue([entry()]);
  h.graph.mockReset().mockResolvedValue(bundle());
  h.chats.mockReset().mockResolvedValue([chat]);
  h.layout.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

describe('Tidy race', () => {
  it('a Tidy that resolves after opening a box does not blank the canvas', async () => {
    renderScreen();
    await screen.findByText('Payment integration');
    let release!: () => void;
    h.gate = () => new Promise<void>((r) => { release = r; });
    await userEvent.click(screen.getByRole('button', { name: 'Tidy' }));
    h.gate = () => Promise.resolve();
    await userEvent.click(screen.getByRole('button', { name: 'Expand Payment integration' }));
    expect(await screen.findByText('StripeGateway')).toBeTruthy();
    await act(async () => { release(); });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText('StripeGateway')).toBeTruthy();
    expect(screen.getByText('PlaceOrder')).toBeTruthy();
    // the canvas must still follow data changes (a stale auto-layout sig would freeze it on the old frame)
    const b = bundle(6);
    b.graph.nodes.StripeGateway.name = 'AdyenGateway';
    b.graph.layout = { canvas: { payments: { x: 0, y: 0 } } }; // what the server now has saved after the open
    h.graph.mockResolvedValue(b);
    await act(async () => { h.handlers.forEach((fn) => fn({ type: 'doc.changed', projectId: 'p1', docType: 'graph', docId: 'g1', revision: 6, actor: 'user' })); });
    expect(await screen.findByText('AdyenGateway')).toBeTruthy();
  });
});
