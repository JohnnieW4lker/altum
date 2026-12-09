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

import { ApiError } from '../src/api';
import { GraphScreen } from '../src/screens/GraphScreen';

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
