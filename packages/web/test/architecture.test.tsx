// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchitectureMap, ChangeRecord } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';
import type { ProjectEntry } from '../src/api';
import { touchedBy } from '../src/model/canvas';

const h = vi.hoisted(() => ({
  projects: vi.fn(), graph: vi.fn(), map: vi.fn(), mapOps: vi.fn(), mapDelete: vi.fn(), mapStyle: vi.fn(),
  layout: vi.fn(), history: vi.fn(), docAt: vi.fn(), seen: vi.fn(), emit: { fn: null as null | ((e: unknown) => void) },
}));
vi.mock('../src/api', async (orig) => ({
  ...(await orig<typeof import('../src/api')>()),
  api: {
    projects: h.projects, graph: h.graph, map: h.map, mapOps: h.mapOps, mapDelete: h.mapDelete, mapStyle: h.mapStyle,
    layout: h.layout, history: h.history, docAt: h.docAt, seen: h.seen,
  },
}));
vi.mock('../src/live', () => ({
  subscribe: (fn: (e: unknown) => void) => { h.emit.fn = fn; return () => { h.emit.fn = null; }; },
  useOnline: () => true,
}));

import { ArchitectureScreen } from '../src/screens/ArchitectureScreen';

const mkM = (rev = 7, withNodes = true): ArchitectureMap => {
  const m = mkMap(withNodes ? [
    { id: 'domain', kind: 'layer', name: 'Domain' },
    { id: 'orders', kind: 'module', name: 'Orders', parentId: 'domain', paths: ['src/orders/**'] },
    { id: 'infra', kind: 'layer', name: 'Infrastructure' },
  ] : []);
  m.id = 'p1'; m.projectId = 'p1'; m.revision = rev; m.seen = { user: 3 };
  return m;
};
const graphWith = () => {
  const g = mkGraph([{ id: 'ord', kind: 'module', name: 'Orders impl', parentId: 'arch:orders' }]);
  g.id = 'g1'; g.projectId = 'p1'; g.branch = 'feat/orders';
  return g;
};
const entry = (): ProjectEntry => ({
  id: 'p1', name: 'shop', root: '/shop', createdAt: '2026-01-01T00:00:00Z', hasMap: true, mapUnseenByUser: 0,
  graphs: [
    { id: 'g1', branch: 'feat/orders', state: 'active', title: 'Orders', revision: 1, chatIds: [], unseenByUser: 0, progress: { done: 0, total: 1 }, branchExists: true },
    { id: 'g2', branch: 'feat/old', state: 'archived', title: 'Old', revision: 1, chatIds: [], unseenByUser: 0, progress: { done: 0, total: 1 }, branchExists: true },
  ],
});
const ok = (revision: number) => ({ revision, warnings: [], violations: [] });
const rec = (revision: number, actor: string, id: string, action: 'add' | 'update' = 'update'): ChangeRecord => ({
  revision, actor: actor as ChangeRecord['actor'], at: '2026-01-01T10:00:00Z',
  changes: [{ target: 'node', id, action, fields: action === 'update' ? ['description'] : [] }],
});

let written: string[] = [];
beforeEach(() => {
  for (const [k, m] of Object.entries(h)) if (k !== 'emit') (m as ReturnType<typeof vi.fn>).mockReset();
  written = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t: string) => { written.push(t); return Promise.resolve(); } } });
  h.projects.mockResolvedValue([entry()]);
  h.map.mockResolvedValue(mkM());
  h.graph.mockResolvedValue({ graph: graphWith(), map: mkM(), violations: [], unseen: [], previousSeen: 0 });
  h.history.mockResolvedValue([]);
  h.layout.mockResolvedValue({});
  h.mapStyle.mockResolvedValue({});
});
afterEach(cleanup);

const renderScreen = () => render(
  <MemoryRouter initialEntries={['/project/p1/architecture']}>
    <Routes><Route path="/project/:projectId/architecture" element={<ArchitectureScreen />} /></Routes>
  </MemoryRouter>,
);
const select = async (text: string) => { fireEvent.click(await screen.findByText(text)); return screen.findByRole('complementary', { name: 'Details' }); };

describe('touchedBy', () => {
  it('maps an element and its map ancestors to the branches of active graphs touching it', () => {
    const map = mkM();
    const t = touchedBy(map, [graphWith()]);
    expect(t.orders).toEqual(['feat/orders']);
    expect(t.domain).toEqual(['feat/orders']);
    expect(t.infra).toBeUndefined();
  });

  it('lists each branch once, sorted, across graphs', () => {
    const map = mkM();
    const a = graphWith();
    const b = graphWith(); b.id = 'g3'; b.branch = 'feat/a';
    b.nodes.ord2 = { ...b.nodes.ord, id: 'ord2', parentId: 'arch:orders' };
    expect(touchedBy(map, [a, b]).orders).toEqual(['feat/a', 'feat/orders']);
  });
});

describe('ArchitectureScreen', () => {
  it('empty map shows the message and a copy button for the map prompt', async () => {
    h.map.mockResolvedValue(mkM(1, false));
    renderScreen();
    expect(await screen.findByText('No architecture map yet.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));
    expect(written).toEqual(["Use Altum: map this repository's architecture (altum_map_architecture), then show me the map."]);
  });

  it('renders elements with touched-by, and only active graphs are fetched', async () => {
    renderScreen();
    expect(await screen.findByText('Orders')).toBeTruthy();
    expect((await screen.findAllByText('touched by: feat/orders')).length).toBe(2); // orders + domain
    expect(h.graph).toHaveBeenCalledTimes(1);
    expect(h.graph).toHaveBeenCalledWith('g1');
  });

  it('editing an element’s paths sends exactly one updateNode { paths }', async () => {
    h.mapOps.mockResolvedValue(ok(8));
    renderScreen();
    await select('Orders');
    const p = screen.getByLabelText('Path 1');
    await userEvent.clear(p);
    await userEvent.type(p, 'src/shop/orders/**');
    await userEvent.tab();
    await waitFor(() => expect(h.mapOps).toHaveBeenCalledTimes(1));
    expect(h.mapOps).toHaveBeenCalledWith('p1', 7, [{ op: 'updateNode', id: 'orders', set: { paths: ['src/shop/orders/**'] } }]);
  });

  it('adding a rule in the panel sends updateNode { rules }; kind select offers system kinds only', async () => {
    h.mapOps.mockResolvedValue(ok(8));
    renderScreen();
    const panel = await select('Orders');
    const kinds = Array.from((panel.querySelector('#sp-kind') as HTMLSelectElement).options).map((o) => o.value);
    expect(kinds).toEqual(['system', 'container', 'layer', 'module', 'external']);
    await userEvent.selectOptions(screen.getByLabelText('Target'), 'infra');
    await userEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(h.mapOps).toHaveBeenCalledWith('p1', 7, [{ op: 'updateNode', id: 'orders', set: { rules: [{ type: 'may-not-depend-on', target: 'infra' }] } }]));
  });

  it('deleting an element with children asks, then calls mapDelete with the chosen childMode', async () => {
    h.mapDelete.mockResolvedValue(ok(8));
    renderScreen();
    await select('Domain');
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dlg = await screen.findByRole('dialog', { name: 'Delete node' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Move children up' }));
    await waitFor(() => expect(h.mapDelete).toHaveBeenCalledWith('p1', 7, ['domain'], 'reparent'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(h.map).toHaveBeenCalledTimes(2));
  });

  it('adds a map element with the add dialog (system kinds only, bare id)', async () => {
    h.mapOps.mockResolvedValue(ok(8));
    renderScreen();
    await userEvent.click(await screen.findByRole('button', { name: 'Add element' }));
    const dlg = screen.getByRole('dialog', { name: 'Add node' });
    const kinds = Array.from((within(dlg).getByLabelText('Kind') as HTMLSelectElement).options).map((o) => o.value);
    expect(kinds).toEqual(['system', 'container', 'layer', 'module', 'external']);
    await userEvent.type(within(dlg).getByLabelText('Name'), 'Payments');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(h.mapOps).toHaveBeenCalledWith('p1', 7, [{ op: 'addNode', node: { id: 'payments', kind: 'module', name: 'Payments' } }]));
  });

  it('saves the style label and overview on blur through api.mapStyle', async () => {
    renderScreen();
    await screen.findByText('Orders');
    await userEvent.click(screen.getByText('Style overview'));
    const label = screen.getByLabelText('Style label');
    await userEvent.type(label, 'Hexagonal');
    await userEvent.tab();
    await waitFor(() => expect(h.mapStyle).toHaveBeenCalledWith('p1', { label: 'Hexagonal' }));
    await userEvent.type(screen.getByLabelText('Overview'), 'Ports and adapters');
    await userEvent.tab();
    await waitFor(() => expect(h.mapStyle).toHaveBeenCalledWith('p1', { overview: 'Ports and adapters' }));
  });

  it('highlights unseen non-user changes since map.seen.user; mark seen calls api.seen(architecture) and opening never does', async () => {
    h.history.mockImplementation(async (_t: string, _id: string, since?: number) =>
      [rec(5, 'agent:claude-code:c1', 'orders'), rec(6, 'user', 'infra')].filter((r) => r.revision > (since ?? 0)));
    const { container } = renderScreen();
    await waitFor(() => expect(container.querySelectorAll('.node-card.highlighted').length).toBe(1));
    expect(h.history).toHaveBeenCalledWith('architecture', 'p1', 3);
    fireEvent.click(screen.getByRole('button', { name: '1 change' }));
    expect(h.seen).not.toHaveBeenCalled();
    h.history.mockResolvedValue([]);
    h.map.mockResolvedValue({ ...mkM(), seen: { user: 7 } });
    h.seen.mockResolvedValue({});
    fireEvent.click(await screen.findByRole('button', { name: 'Mark seen' }));
    await waitFor(() => expect(h.seen).toHaveBeenCalledWith('architecture', 'p1', 7));
    await waitFor(() => expect(container.querySelectorAll('.node-card.highlighted').length).toBe(0));
  });

  it('history drawer views a past revision read-only (no side panel on click)', async () => {
    const past = mkM(2);
    past.nodes.orders = { ...past.nodes.orders, name: 'Old Orders' };
    h.history.mockResolvedValue([{ ...rec(2, 'user', 'orders'), revision: 2 }]);
    h.docAt.mockResolvedValue(past);
    renderScreen();
    await screen.findByText('Orders');
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revision 2' }));
    await screen.findByText('Old Orders');
    expect(h.docAt).toHaveBeenCalledWith('architecture', 'p1', 2);
    fireEvent.click(screen.getByText('Old Orders'));
    expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull();
  });

  it('refetches the map on a newer doc.changed for this project’s map', async () => {
    renderScreen();
    await screen.findByText('Orders');
    await act(async () => { h.emit.fn?.({ type: 'doc.changed', projectId: 'p1', docType: 'architecture', docId: 'p1', revision: 8, actor: 'user' }); });
    await waitFor(() => expect(h.map).toHaveBeenCalledTimes(2));
  });
});
