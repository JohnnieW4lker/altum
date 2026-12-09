// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chat, GraphSummary, ProjectEntry } from '../src/api';
import type { LiveEvent } from '../src/live';

const h = vi.hoisted(() => ({
  projects: vi.fn(),
  chats: vi.fn(),
  handlers: [] as Array<(e: LiveEvent) => void>,
}));
vi.mock('../src/api', () => ({ api: { projects: h.projects, chats: h.chats } }));
vi.mock('../src/live', () => ({
  subscribe: (fn: (e: LiveEvent) => void) => {
    h.handlers.push(fn);
    return () => { h.handlers = h.handlers.filter((x) => x !== fn); };
  },
}));

import { Home } from '../src/screens/Home';
import { mapPrompt } from '../src/model/prompts';

const graph = (o: Partial<GraphSummary> = {}): GraphSummary => ({
  id: 'g1', branch: 'feat/orders', state: 'active', title: 'Orders', revision: 3, chatIds: ['c1'],
  unseenByUser: 0, progress: { done: 1, total: 4 }, branchExists: true, ...o,
});
const project = (o: Partial<ProjectEntry> = {}): ProjectEntry => ({
  id: 'p1', name: 'shop', root: '/code/shop', createdAt: '2026-01-01T00:00:00Z',
  hasMap: true, mapUnseenByUser: 0, graphs: [graph()], ...o,
});
const chat = (o: Partial<Chat> = {}): Chat => ({
  id: 'c1', projectId: 'p1', branch: 'feat/orders', title: 'Build orders', client: 'claude-code',
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', graphId: 'g1', ...o,
});

const emit = (e: LiveEvent) => act(() => { h.handlers.forEach((fn) => fn(e)); });
const renderHome = () => render(<MemoryRouter><Home /></MemoryRouter>);

beforeEach(() => {
  h.handlers = [];
  h.projects.mockReset().mockResolvedValue([project()]);
  h.chats.mockReset().mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Home', () => {
  it('lists chats newest first', async () => {
    h.chats.mockResolvedValue([
      chat({ id: 'a', title: 'Older', updatedAt: '2026-01-01T00:00:00Z' }),
      chat({ id: 'b', title: 'Newer', updatedAt: '2026-02-01T00:00:00Z' }),
    ]);
    renderHome();
    const items = await screen.findAllByRole('listitem', { name: /chat/i });
    expect(items.map((i) => within(i).getByRole('heading').textContent)).toEqual(['Newer', 'Older']);
  });

  it('shows graph progress linking to the graph screen and the unseen dot', async () => {
    h.projects.mockResolvedValue([project({ graphs: [graph({ unseenByUser: 2 })] })]);
    h.chats.mockResolvedValue([chat()]);
    renderHome();
    const link = await screen.findByRole('link', { name: 'graph · 1/4 done' });
    expect(link.getAttribute('href')).toBe('/project/p1/branch/feat%2Forders');
    expect(screen.getAllByLabelText('unseen changes').length).toBeGreaterThan(0);
  });

  it('filters: no graph hides graph chats', async () => {
    h.chats.mockResolvedValue([chat(), chat({ id: 'c2', title: 'Loose chat', graphId: null })]);
    renderHome();
    await screen.findByText('Build orders');
    await userEvent.selectOptions(screen.getByLabelText('Graph'), 'none');
    expect(screen.queryByText('Build orders')).toBeNull();
    expect(screen.getByText('Loose chat')).toBeTruthy();
    expect(screen.getByText('no graph')).toBeTruthy();
  });

  it('search filters by title', async () => {
    h.chats.mockResolvedValue([chat(), chat({ id: 'c2', title: 'Fix checkout bug', graphId: null })]);
    renderHome();
    await screen.findByText('Build orders');
    await userEvent.type(screen.getByRole('searchbox'), 'checkout');
    expect(screen.queryByText('Build orders')).toBeNull();
    expect(screen.getByText('Fix checkout bug')).toBeTruthy();
  });

  it('client filter lists only clients present', async () => {
    h.chats.mockResolvedValue([chat(), chat({ id: 'c2', title: 'Other', client: 'cursor' })]);
    renderHome();
    await screen.findByText('Build orders');
    const opts = within(screen.getByLabelText('Client')).getAllByRole('option').map((o) => o.textContent);
    expect(opts).toEqual(['All clients', 'claude-code', 'cursor']);
  });

  it('project without a map shows the copy button with the map prompt', async () => {
    h.projects.mockResolvedValue([project({ hasMap: false })]);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderHome();
    expect(await screen.findByText('no architecture map')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /copy/i }));
    expect(writeText).toHaveBeenCalledWith(mapPrompt());
    expect(await screen.findByText('Copied')).toBeTruthy();
  });

  it('mapPrompt text is exact', () => {
    expect(mapPrompt()).toBe(
      "Use Altum: map this repository's architecture (altum_map_architecture), then show me the map.",
    );
  });

  it('shows the empty state without projects', async () => {
    h.projects.mockResolvedValue([]);
    renderHome();
    expect(await screen.findByText('No projects yet. Ask your agent to use Altum in a repository.')).toBeTruthy();
  });

  it('refetches (debounced 200ms) on chat.changed', async () => {
    renderHome();
    await waitFor(() => expect(h.chats).toHaveBeenCalledTimes(1));
    vi.useFakeTimers();
    emit({ type: 'chat.changed', projectId: 'p1', chatId: 'c1' });
    emit({ type: 'reconnected' });
    expect(h.chats).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(h.chats).toHaveBeenCalledTimes(2);
    expect(h.projects).toHaveBeenCalledTimes(2);
  });

  it('project column: architecture link, archived and branch-gone graphs, project filter', async () => {
    h.projects.mockResolvedValue([project({
      graphs: [
        graph({ id: 'g2', branch: 'old', state: 'archived', branchExists: false, progress: { done: 3, total: 3 } }),
        graph(),
      ],
    })]);
    h.chats.mockResolvedValue([chat(), chat({ id: 'c9', projectId: 'p2', title: 'Elsewhere', graphId: null })]);
    renderHome();
    const col = await screen.findByRole('navigation', { name: 'Projects' });
    expect(within(col).getByRole('link', { name: 'architecture' }).getAttribute('href')).toBe('/project/p1/architecture');
    expect(within(col).getByText('branch gone')).toBeTruthy();
    const rows = within(col).getAllByRole('link').filter((a) => a.getAttribute('href')?.includes('/branch/'));
    expect(rows[0].textContent).toContain('feat/orders');
    await userEvent.click(within(col).getByRole('button', { name: 'shop' }));
    expect(screen.queryByText('Elsewhere')).toBeNull();
  });

  it('ignores a stale slow response that resolves after a newer one', async () => {
    let resolveFirst!: (v: Chat[]) => void;
    h.chats
      .mockReset()
      .mockImplementationOnce(() => new Promise<Chat[]>((r) => { resolveFirst = r; }))
      .mockResolvedValue([chat({ id: 'new', title: 'Fresh chat' })]);
    renderHome();
    await waitFor(() => expect(h.chats).toHaveBeenCalledTimes(1));
    vi.useFakeTimers();
    emit({ type: 'chat.changed', projectId: 'p1', chatId: 'c1' });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    vi.useRealTimers();
    expect(await screen.findByText('Fresh chat')).toBeTruthy();
    await act(async () => { resolveFirst([chat({ id: 'old', title: 'Stale chat' })]); });
    expect(screen.queryByText('Stale chat')).toBeNull();
    expect(screen.getByText('Fresh chat')).toBeTruthy();
  });
});
