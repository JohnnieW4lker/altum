// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeRecord } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';
import type { Chat, GraphBundle, ProjectEntry } from '../src/api';

const h = vi.hoisted(() => ({
  projects: vi.fn(), graph: vi.fn(), chats: vi.fn(), layout: vi.fn(), history: vi.fn(), docAt: vi.fn(), seen: vi.fn(),
  graphOps: vi.fn(), graphDelete: vi.fn(),
}));
vi.mock('../src/api', async (orig) => ({
  ...(await orig<typeof import('../src/api')>()),
  api: { projects: h.projects, graph: h.graph, chats: h.chats, layout: h.layout, history: h.history, docAt: h.docAt, seen: h.seen, graphOps: h.graphOps, graphDelete: h.graphDelete },
}));
vi.mock('../src/live', () => ({ subscribe: () => () => {}, useOnline: () => true }));

import { ChangesDrawer } from '../src/screens/graph/ChangesDrawer';
import { HistoryDrawer } from '../src/screens/graph/HistoryDrawer';
import { GraphScreen } from '../src/screens/GraphScreen';

const mk = (rev: number) => {
  const g = mkGraph(
    [{ id: 'Alpha', kind: 'class', name: 'Alpha' }, { id: 'Beta', kind: 'class', name: 'Beta', description: 'changed now' }],
    [{ id: 'e1', from: 'Alpha', to: 'Beta', kind: 'depends-on' }],
  );
  g.id = 'g1'; g.projectId = 'p1'; g.revision = rev; g.branch = 'feat/orders'; g.chatIds = ['c1', 'c2'];
  return g;
};
const records = (): ChangeRecord[] => {
  const g = mk(5);
  return [
    { revision: 3, actor: 'agent:claude-code:c1', at: '2026-01-01T10:00:00Z', changes: [{ target: 'node', id: 'Alpha', action: 'add', fields: [], after: g.nodes.Alpha }] },
    { revision: 4, actor: 'agent:claude-code:c1', at: '2026-01-01T11:00:00Z', changes: [
      { target: 'node', id: 'Beta', action: 'update', fields: ['description'], before: { ...g.nodes.Beta, description: 'old' }, after: g.nodes.Beta },
      { target: 'edge', id: 'e1', action: 'add', fields: [], after: g.edges.e1 },
    ] },
  ];
};
const bundle = (unseen: ChangeRecord[]): GraphBundle => ({
  graph: mk(5), map: mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }]), violations: [], unseen, previousSeen: 2,
});
const entry = (): ProjectEntry => ({
  id: 'p1', name: 'shop', root: '/shop', createdAt: '2026-01-01T00:00:00Z', hasMap: true, mapUnseenByUser: 0,
  graphs: [{ id: 'g1', branch: 'feat/orders', state: 'active', title: 'Orders', revision: 5, chatIds: ['c1', 'c2'], unseenByUser: 3, progress: { done: 0, total: 1 }, branchExists: true }],
});
const chat = (id: string, updatedAt: string): Chat => ({
  id, projectId: 'p1', branch: 'feat/orders', title: `Chat ${id}`, client: 'agent:claude-code:c1', createdAt: '2026-01-01T00:00:00Z', updatedAt, graphId: 'g1',
});

let written: string[] = [];
beforeEach(() => {
  for (const m of Object.values(h)) m.mockReset();
  written = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t: string) => { written.push(t); return Promise.resolve(); } } });
  h.projects.mockResolvedValue([entry()]);
  h.chats.mockResolvedValue([chat('c1', '2026-01-01T00:00:00Z'), chat('c2', '2026-01-02T00:00:00Z')]);
  h.layout.mockResolvedValue({});
  h.history.mockResolvedValue([...records(), { revision: 2, actor: 'user', at: '2026-01-01T09:00:00Z', changes: [] }]);
});
afterEach(cleanup);

describe('HistoryDrawer', () => {
  it('lists newest first, loads a revision read-only and toggles diff', async () => {
    const old = mk(2);
    h.docAt.mockResolvedValue(old);
    const onView = vi.fn();
    render(<HistoryDrawer docType="graph" id="g1" current={mk(5)} onView={onView} onClose={() => {}} />);
    const rows = await screen.findAllByRole('button', { name: /^Revision \d/ });
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual(['Revision 4', 'Revision 3', 'Revision 2']);
    fireEvent.click(rows[2]);
    await waitFor(() => expect(h.docAt).toHaveBeenCalledWith('graph', 'g1', 2));
    expect(await screen.findByText('Viewing revision 2 — read-only')).toBeTruthy();
    await waitFor(() => expect(onView).toHaveBeenLastCalledWith({ doc: old, diff: false }));
    fireEvent.click(screen.getByLabelText('Diff'));
    expect(onView).toHaveBeenLastCalledWith({ doc: old, diff: true });
    fireEvent.click(screen.getByRole('button', { name: 'Back to current' }));
    expect(onView).toHaveBeenLastCalledWith(null);
    expect(screen.queryByText(/read-only/)).toBeNull();
  });
});

describe('ChangesDrawer', () => {
  it('shows a row per change, selects the element and marks seen', async () => {
    h.seen.mockResolvedValue({});
    const onSelect = vi.fn();
    const onSeen = vi.fn();
    render(<ChangesDrawer docType="graph" id="g1" revision={5} unseen={records()} doc={mk(5)} onSelect={onSelect} onSeen={onSeen} onClose={() => {}} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText(/changed now/)).toBeTruthy();
    fireEvent.click(within(rows[0]).getByRole('button'));
    expect(onSelect).toHaveBeenCalledWith('Beta', 'node');
    fireEvent.click(screen.getByRole('button', { name: 'Mark seen' }));
    await waitFor(() => expect(onSeen).toHaveBeenCalled());
    expect(h.seen).toHaveBeenCalledWith('graph', 'g1', 5);
  });
});

const renderScreen = () => render(
  <MemoryRouter initialEntries={['/project/p1/branch/feat%2Forders']}>
    <Routes><Route path="/project/:projectId/branch/:branch" element={<GraphScreen />} /></Routes>
  </MemoryRouter>,
);

describe('GraphScreen changes', () => {
  it('highlights changed nodes, Mark seen calls api.seen and clears the badge; opening never marks seen', async () => {
    h.graph.mockResolvedValueOnce(bundle(records())).mockResolvedValue(bundle([]));
    h.seen.mockResolvedValue({});
    const { container } = renderScreen();
    const badge = await screen.findByRole('button', { name: '3 changes' });
    expect(h.seen).not.toHaveBeenCalled();
    await waitFor(() => expect(container.querySelectorAll('.node-card.highlighted').length).toBe(2));
    fireEvent.click(badge);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark seen' }));
    await waitFor(() => expect(h.seen).toHaveBeenCalledWith('graph', 'g1', 5));
    await waitFor(() => expect(screen.queryByRole('button', { name: /changes$/ })).toBeNull());
    await waitFor(() => expect(container.querySelectorAll('.node-card.highlighted').length).toBe(0));
  });

  it('copies the implement prompt for the most recently updated chat, with a select for several', async () => {
    h.graph.mockResolvedValue(bundle([]));
    renderScreen();
    const pick = await screen.findByLabelText('Chat for prompts');
    await waitFor(() => expect((pick as HTMLSelectElement).value).toBe('c2'));
    fireEvent.click(screen.getByRole('button', { name: 'Implement' }));
    await waitFor(() => expect(written).toEqual([
      'Use Altum: implement the design graph for branch feat/orders (chat c2). Call graph_changes first to see my edits, then implement it and report progress with node_set_status.',
    ]));
    fireEvent.change(pick, { target: { value: 'c1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review my edits' }));
    await waitFor(() => expect(written[1]).toContain('(chat c1)'));
  });

  it('history: viewing a past revision is read-only; back to current restores editing', async () => {
    h.graph.mockResolvedValue(bundle([]));
    const old = mk(2);
    delete old.nodes.Beta; delete old.edges.e1;
    old.nodes.Gone = { ...old.nodes.Alpha, id: 'Gone', name: 'Gone' };
    h.docAt.mockResolvedValue(old);
    const { container } = renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revision 3' }));
    expect(await screen.findByText('Viewing revision 3 — read-only')).toBeTruthy();
    await waitFor(() => expect(container.querySelectorAll('.node-card').length).toBe(2)); // Alpha + Gone; the empty Domain layer is hidden
    expect(screen.queryByRole('button', { name: 'Add node' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Diff'));
    await waitFor(() => expect(container.querySelectorAll('.node-card.diff-added').length).toBe(1));
    expect(container.querySelectorAll('.node-card.diff-removed').length).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back to current' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add node' })).toBeTruthy());
  });
});

describe('flow picker in the past view', () => {
  it('shows the Flow picker for a past revision that has flow steps', async () => {
    h.graph.mockResolvedValue(bundle([]));
    const old = mk(2);
    old.edges.f1 = { ...old.edges.e1, id: 'f1', kind: 'flow', flow: 'checkout' } as never;
    h.docAt.mockResolvedValue(old);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revision 3' }));
    await screen.findByText('Viewing revision 3 — read-only');
    expect(await screen.findByRole('combobox', { name: 'Flow' })).toBeTruthy();
  });
});

describe('read-only past view', () => {
  it('a focus that exists now but not in the viewed revision dims nothing and shows no breadcrumb', async () => {
    const cur = mkGraph([
      { id: 'payments', kind: 'block', name: 'Payments' }, { id: 'Alpha', kind: 'class', name: 'Alpha', parentId: 'payments' },
      { id: 'Other', kind: 'class', name: 'Other' },
    ]);
    cur.id = 'g1'; cur.projectId = 'p1'; cur.revision = 5; cur.branch = 'feat/orders'; cur.chatIds = ['c1'];
    const old = mkGraph([{ id: 'Other', kind: 'class', name: 'Other' }]);
    old.id = 'g1'; old.projectId = 'p1'; old.revision = 2; old.branch = 'feat/orders';
    h.graph.mockResolvedValue({ graph: cur, map: mkMap([]), violations: [], unseen: [], previousSeen: 2 });
    h.docAt.mockResolvedValue(old);
    const { container } = renderScreen();
    fireEvent.doubleClick(await screen.findByText('Payments'));
    await screen.findByRole('navigation', { name: 'Breadcrumb' });
    await waitFor(() => expect(container.querySelectorAll('.dimmed-out').length).toBeGreaterThan(0));
    fireEvent.click(await screen.findByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revision 3' }));
    await screen.findByText('Viewing revision 3 — read-only');
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    await waitFor(() => expect(container.querySelectorAll('.dimmed-out').length).toBe(0));
    expect(screen.getByText('Other')).toBeTruthy();
  });

  it('opens on the unified canvas and draws the diff ghost of a removed class inside its (closed by default) block', async () => {
    const withBlock = (rev: number, gone: boolean) => {
      const g = mkGraph(
        [
          { id: 'payments', kind: 'block', name: 'Payments', parentId: 'arch:domain' },
          { id: 'Alpha', kind: 'class', name: 'Alpha', parentId: 'payments' },
          ...(gone ? [{ id: 'Gone', kind: 'class' as const, name: 'Gone', parentId: 'payments' }] : []),
        ],
      );
      g.id = 'g1'; g.projectId = 'p1'; g.revision = rev; g.branch = 'feat/orders'; g.chatIds = ['c1', 'c2'];
      return g;
    };
    h.graph.mockResolvedValue({
      graph: withBlock(5, false), map: mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }]), violations: [], unseen: [], previousSeen: 2,
    });
    h.docAt.mockResolvedValue(withBlock(2, true));
    const { container } = renderScreen();
    await screen.findByText('Payments');
    expect(screen.queryByText('Alpha')).toBeNull(); // closed: nothing unseen inside
    fireEvent.click(await screen.findByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revision 3' }));
    await screen.findByText('Viewing revision 3 — read-only');
    expect(screen.queryByRole('tab')).toBeNull();
    fireEvent.click(screen.getByLabelText('Diff'));
    await waitFor(() => expect(container.querySelectorAll('.node-card.diff-removed').length).toBe(1));
    expect(screen.getByText('Gone')).toBeTruthy();
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(h.layout).not.toHaveBeenCalled(); // no layout writes in the past view
  });

  it('a past view opens and closes boxes in memory only, without layout writes', async () => {
    const g = (rev: number) => {
      const x = mkGraph([
        { id: 'payments', kind: 'block', name: 'Payments', parentId: 'arch:domain' },
        { id: 'Alpha', kind: 'class', name: 'Alpha', parentId: 'payments' },
      ]);
      x.id = 'g1'; x.projectId = 'p1'; x.revision = rev; x.branch = 'feat/orders'; x.chatIds = ['c1'];
      return x;
    };
    h.graph.mockResolvedValue({ graph: g(5), map: mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }]), violations: [], unseen: [], previousSeen: 2 });
    h.docAt.mockResolvedValue(g(2));
    renderScreen();
    await screen.findByText('Payments');
    fireEvent.click(await screen.findByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revision 3' }));
    await screen.findByText('Viewing revision 3 — read-only');
    expect(screen.queryByText('Alpha')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Expand Payments' }));
    expect(await screen.findByText('Alpha')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Collapse Payments' }));
    await waitFor(() => expect(screen.queryByText('Alpha')).toBeNull());
    expect(h.layout).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Tidy' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to current' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add node' })).toBeTruthy());
    expect(screen.queryByText('Alpha')).toBeNull(); // the in-memory state did not leak into the live canvas
    expect(h.layout).not.toHaveBeenCalled();
  });

  it('a revision fetch that resolves after closing the drawer does not strand the canvas read-only', async () => {
    h.graph.mockResolvedValue(bundle([]));
    let resolveDoc: (d: unknown) => void = () => {};
    h.docAt.mockReturnValue(new Promise((r) => { resolveDoc = r; }));
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revision 3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await act(async () => { resolveDoc(mk(3)); });
    expect(screen.queryByText(/read-only/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Add node' })).toBeTruthy();
  });

  it('blocks delete, undo, side panel and dragging while viewing a past revision', async () => {
    h.graph.mockResolvedValue(bundle([]));
    h.graphDelete.mockResolvedValue({ revision: 6, warnings: [], violations: [] });
    h.docAt.mockResolvedValue(mk(3));
    const { container } = renderScreen();
    // Build an undo entry with a real delete first, so Cmd+Z would have something to undo.
    fireEvent.click(await screen.findByText('Beta'));
    await screen.findByRole('complementary', { name: 'Details' });
    fireEvent.keyDown(window, { key: 'Delete' });
    await waitFor(() => expect(h.graphDelete).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByText('Beta'));
    await screen.findByRole('complementary', { name: 'Details' });

    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revision 3' }));
    await screen.findByText('Viewing revision 3 — read-only');
    expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull();

    h.history.mockClear();
    fireEvent.keyDown(window, { key: 'Delete' });
    fireEvent.keyDown(window, { key: 'Backspace' });
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    fireEvent.click(await screen.findByText('Alpha'));
    expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull();
    expect(h.graphDelete).toHaveBeenCalledTimes(1);
    expect(h.graphOps).not.toHaveBeenCalled();
    expect(h.history).not.toHaveBeenCalled();
    expect(container.querySelectorAll('.react-flow__node.draggable').length).toBe(0);
    expect(h.layout).not.toHaveBeenCalled();
  });
});

describe('no-graph empty state', () => {
  it('offers the design prompt for the latest chat on the branch', async () => {
    h.projects.mockResolvedValue([{ ...entry(), graphs: [] }]);
    h.chats.mockResolvedValue([
      chat('c1', '2026-01-01T00:00:00Z'), chat('c2', '2026-01-02T00:00:00Z'),
      { ...chat('c3', '2026-01-03T00:00:00Z'), branch: 'other' },
    ]);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Copy design prompt' }));
    await waitFor(() => expect(written).toEqual(['Use Altum: design the change for branch feat/orders as a graph (chat c2) and explain it in words.']));
  });
});
