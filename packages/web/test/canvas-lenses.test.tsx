// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BranchGraph } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';

const h = vi.hoisted(() => ({ layout: vi.fn() }));
vi.mock('../src/api', async (orig) => ({ ...(await orig<typeof import('../src/api')>()), api: { layout: h.layout } }));

import { Canvas } from '../src/screens/graph/Canvas';

const map = mkMap([{ id: 'app', kind: 'layer', name: 'App' }]);
const graph = (): BranchGraph => {
  const g = mkGraph(
    [
      { id: 'Repo', kind: 'class', name: 'Repo', status: 'existing', parentId: 'arch:app' },
      { id: 'Service', kind: 'class', name: 'Service', status: 'done', parentId: 'arch:app' },
      { id: 'Controller', kind: 'class', name: 'Controller', status: 'proposed', parentId: 'arch:app' },
      { id: 'Old', kind: 'class', name: 'Old', status: 'removed', parentId: 'arch:app' },
      { id: 'Lonely', kind: 'class', name: 'Lonely', status: 'existing', parentId: 'arch:app' },
    ],
    [
      { id: 'e1', from: 'Service', to: 'Repo', kind: 'calls' },
      { id: 'e2', from: 'Controller', to: 'Service', kind: 'calls' },
    ],
  );
  g.id = 'g1';
  return g;
};
const props = { map, violations: [], focus: null, onOpen: () => {} };
const nodeEl = (id: string) => document.querySelector(`.react-flow__node[data-id="${id}"]`)!;
const has = (id: string, cls: string) => nodeEl(id).classList.contains(cls);

beforeEach(() => { localStorage.clear(); h.layout.mockReset().mockResolvedValue({}); });
afterEach(cleanup);

describe('change lens', () => {
  it('marks cards new / touched / removed / context, counts them, and remembers the choice', async () => {
    render(<Canvas {...props} graph={graph()} readOnly />);
    await screen.findByText('Service');
    expect(has('Service', 'lens-new')).toBe(false);
    fireEvent.change(screen.getByRole('combobox', { name: /Lens/ }), { target: { value: 'changes' } });
    expect(has('Service', 'lens-new')).toBe(true);
    expect(has('Controller', 'lens-new')).toBe(true);
    expect(has('Repo', 'lens-touched')).toBe(true);
    expect(has('Old', 'lens-removed')).toBe(true);
    expect(has('Lonely', 'lens-context')).toBe(true);
    expect(screen.getByRole('status').textContent).toMatch(/2 new.*1 touched.*1 removed.*1 context/);
    expect(localStorage.getItem('altum.lens')).toBe('changes');
  });

  it('a picked card shows what changing it reaches', async () => {
    localStorage.setItem('altum.lens', 'changes');
    render(<Canvas {...props} graph={graph()} readOnly />);
    await screen.findByText('Repo');
    fireEvent.click(nodeEl('Repo'));
    expect(has('Repo', 'ripple-0')).toBe(true);
    expect(has('Service', 'ripple-1')).toBe(true);
    expect(has('Controller', 'ripple-2')).toBe(true);
    expect(has('Lonely', 'ripple-off')).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('Changing Repo reaches 1 direct users, 1 one step further');
    fireEvent.click(screen.getByRole('button', { name: 'Clear ripple' }));
    expect(has('Lonely', 'ripple-off')).toBe(false);
  });
});

describe('neighbourhood focus', () => {
  it('keeps the picked card and its neighbours, F toggles and Esc leaves', async () => {
    render(<Canvas {...props} graph={graph()} readOnly />);
    await screen.findByText('Repo');
    expect(screen.queryByRole('button', { name: 'Focus' })).toBeNull();
    fireEvent.click(nodeEl('Service'));
    fireEvent.click(screen.getByRole('button', { name: 'Focus' }));
    expect(has('Service', 'nbr-origin')).toBe(true);
    expect(has('Repo', 'nbr-off')).toBe(false);
    expect(has('Controller', 'nbr-off')).toBe(false);
    expect(has('Lonely', 'nbr-off')).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(has('Lonely', 'nbr-off')).toBe(false);
    fireEvent.keyDown(window, { key: 'f' });
    expect(has('Lonely', 'nbr-off')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Exit focus' }));
    expect(has('Lonely', 'nbr-off')).toBe(false);
  });
});

describe('semantic zoom', () => {
  it('writes the zoom level on the canvas, and an innermost box carries a zoomed-out label', async () => {
    render(<Canvas {...props} graph={graph()} readOnly />);
    await screen.findByText('Repo');
    const canvas = document.querySelector('.graph-canvas') as HTMLElement;
    expect(['far', 'mid', 'near']).toContain(canvas.dataset.zoom);
    expect(canvas.style.getPropertyValue('--zoom')).not.toBe('');
    const label = nodeEl('arch:app').querySelector('.node-card-farlabel');
    expect(label?.getAttribute('data-name')).toBe('App');
  });
});

describe('architecture boxes in a branch graph', () => {
  it('are background: not selectable, not draggable, click-through; cards stay selectable', async () => {
    render(<Canvas {...props} graph={graph()} readOnly />);
    await screen.findByText('Service');
    const arch = nodeEl('arch:app');
    expect(arch.classList.contains('arch-background')).toBe(true);
    expect(arch.classList.contains('selectable')).toBe(false);
    expect(arch.classList.contains('draggable')).toBe(false);
    expect(has('Service', 'arch-background')).toBe(false);
    expect(has('Service', 'selectable')).toBe(true);
  });
});

describe('architecture boxes while editing', () => {
  it('cannot be dragged, while cards can', async () => {
    const edit = { selected: null, onSelect: () => {}, onReparent: async () => true, onConnect: () => {}, onAddChild: () => {}, onAddAt: () => {} };
    render(<Canvas {...props} graph={graph()} edit={edit} />);
    await screen.findByText('Service');
    expect(nodeEl('arch:app').classList.contains('draggable')).toBe(false);
    expect(has('Service', 'draggable')).toBe(true);
  });
});
