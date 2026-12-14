// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BranchGraph } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';
import { canvasView } from '../src/model/canvas';
import { navSteps } from '../src/screens/graph/FlowNavigator';

const h = vi.hoisted(() => ({ layout: vi.fn() }));
vi.mock('../src/api', async (orig) => ({ ...(await orig<typeof import('../src/api')>()), api: { layout: h.layout } }));

import { Canvas, caseLabel, type CanvasEdit } from '../src/screens/graph/Canvas';

const map = mkMap([{ id: 'app', kind: 'layer', name: 'App' }]);
const nodes = ['Order', 'Stripe', 'Mailer', 'Audit'].map((id) => ({ id, kind: 'class' as const, name: id, parentId: 'arch:app' }));
const graph = (): BranchGraph => {
  const g = mkGraph(nodes, [
    { id: 'p1', from: 'Order', to: 'Stripe', kind: 'flow', flow: 'pay', label: 'charge card' },
    { id: 'p3', from: 'Stripe', to: 'Mailer', kind: 'flow', flow: 'pay', after: 'p1', when: 'failed' },
    { id: 'p2', from: 'Stripe', to: 'Order', kind: 'flow', flow: 'pay', after: 'p1', when: 'paid' },
    { id: 'a1', from: 'Order', to: 'Audit', kind: 'flow', flow: 'audit' },
  ]);
  g.id = 'g1';
  return g;
};
const props = { map, violations: [], focus: null, onOpen: () => {} };

beforeEach(() => { localStorage.clear(); h.layout.mockReset().mockResolvedValue({}); });
afterEach(cleanup);

describe('navSteps', () => {
  it('orders steps by flow (as the picker lists them), then step number', () => {
    const s = navSteps(canvasView(graph(), map, []));
    expect(s.map((x) => [x.flow, x.number, x.id])).toEqual([['audit', '1', 'a1'], ['pay', '1', 'p1'], ['pay', '2a', 'p2'], ['pay', '2b', 'p3']]);
    expect(s[1]).toMatchObject({ fromName: 'Order', toName: 'Stripe', label: 'charge card' });
    expect(s[2]).toMatchObject({ when: 'paid' });
  });
  it('lists only the shown flow when one is picked', () => {
    expect(navSteps(canvasView(graph(), map, [], { flow: 'pay' })).map((x) => x.id)).toEqual(['p1', 'p2', 'p3']);
  });
});

describe('flow navigator (wiring)', () => {
  const edit = (selected: CanvasEdit['selected'], onSelect = vi.fn()): CanvasEdit => ({
    selected, onSelect, onReparent: async () => true, onConnect: () => {}, onAddChild: () => {}, onAddAt: () => {},
  });

  it('steps forward and back through the flow, selecting each step', async () => {
    const onSelect = vi.fn();
    const { rerender } = render(<Canvas {...props} graph={graph()} flow="pay" edit={edit(null, onSelect)} />);
    await screen.findByText('Stripe');
    const nav = screen.getByRole('navigation', { name: 'Flow steps' });
    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'edge', id: 'p1' });
    rerender(<Canvas {...props} graph={graph()} flow="pay" edit={edit({ kind: 'edge', id: 'p1' }, onSelect)} />);
    expect(nav.textContent).toContain('charge card');
    expect(nav.textContent).toContain('Order → Stripe');
    expect(screen.getByRole('button', { name: 'Step 1' }).getAttribute('aria-current')).toBe('step');
    expect((screen.getByRole('button', { name: 'Previous step' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'edge', id: 'p2' });
    fireEvent.click(screen.getByRole('button', { name: 'Step 2b' }));
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'edge', id: 'p3' });
    rerender(<Canvas {...props} graph={graph()} flow="pay" edit={edit({ kind: 'edge', id: 'p3' }, onSelect)} />);
    expect((screen.getByRole('button', { name: 'Next step' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Previous step' }));
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'edge', id: 'p2' });
  });

  it('works in a read-only view without selection, and is absent without flows', async () => {
    const ro = render(<Canvas {...props} graph={graph()} readOnly />);
    await screen.findByText('Stripe');
    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(screen.getByRole('navigation', { name: 'Flow steps' }).textContent).toContain('Order → Audit');
    ro.unmount();
    const plain = mkGraph(nodes, [{ id: 'r1', from: 'Order', to: 'Stripe', kind: 'calls' }]);
    render(<Canvas {...props} graph={plain} />);
    await screen.findByText('Stripe');
    expect(screen.queryByRole('navigation', { name: 'Flow steps' })).toBeNull();
  });

  it('story mode starts at the first step, shows a scene card with the example and steps with the arrow keys', async () => {
    const g = graph();
    g.edges.p1 = { ...g.edges.p1, example: 'order #42, 19.90 EUR' };
    render(<Canvas {...props} graph={g} flow="pay" readOnly />);
    await screen.findByText('Stripe');
    fireEvent.click(screen.getByRole('button', { name: 'Story' }));
    const nav = screen.getByRole('navigation', { name: 'Flow steps' });
    expect(nav.textContent).toContain('Step 1 of 3');
    expect(nav.textContent).toContain('order #42, 19.90 EUR');
    const nodeEl = (id: string) => document.querySelector(`.react-flow__node[data-id="${id}"]`);
    expect(nodeEl('Order')?.classList.contains('story-on')).toBe(true);
    expect(nodeEl('Stripe')?.classList.contains('story-on')).toBe(true);
    expect(nodeEl('Mailer')?.classList.contains('story-off')).toBe(true);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(nav.textContent).toContain('Step 2 of 3');
    expect(nav.textContent).toContain('only when paid');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Story' }).getAttribute('aria-pressed')).toBe('false');
    expect(nav.textContent).not.toContain('Step 2 of 3');
  });
});

describe('flow cases', () => {
  it('a forked flow offers its cases; one case shows only its steps, numbered by depth', () => {
    const all = canvasView(graph(), map, [], { flow: 'pay' });
    expect(all.cases).toEqual([{ id: 'p2', name: 'paid' }, { id: 'p3', name: 'failed' }]);
    expect(all.flowCase).toBeUndefined();
    const one = canvasView(graph(), map, [], { flow: 'pay', flowCase: 'p3' });
    expect(one.flowCase).toBe('p3');
    expect(navSteps(one).map((x) => [x.number, x.id])).toEqual([['1', 'p1'], ['2', 'p3']]);
  });

  it('no cases for a straight flow or with no flow picked; an unknown case shows the whole flow', () => {
    expect(canvasView(graph(), map, [], { flow: 'audit' }).cases).toBeUndefined();
    expect(canvasView(graph(), map, []).cases).toBeUndefined();
    const stale = canvasView(graph(), map, [], { flow: 'pay', flowCase: 'gone' });
    expect(stale.flowCase).toBeUndefined();
    expect(navSteps(stale).map((x) => x.id)).toEqual(['p1', 'p2', 'p3']);
  });

  it('the Case picker appears for a forked flow and limits the steps', async () => {
    const onFlowCase = vi.fn();
    const { rerender } = render(<Canvas {...props} graph={graph()} readOnly flow="audit" onFlowCase={onFlowCase} />);
    await screen.findByText('Order');
    expect(screen.queryByRole('combobox', { name: /Case/ })).toBeNull();
    rerender(<Canvas {...props} graph={graph()} readOnly flow="pay" onFlowCase={onFlowCase} />);
    fireEvent.change(screen.getByRole('combobox', { name: /Case/ }), { target: { value: 'p3' } });
    expect(onFlowCase).toHaveBeenCalledWith('p3');
    rerender(<Canvas {...props} graph={graph()} readOnly flow="pay" flowCase="p3" onFlowCase={onFlowCase} />);
    expect((screen.getByRole('combobox', { name: /Case/ }) as HTMLSelectElement).value).toBe('p3');
    expect(document.querySelector('.react-flow__edge[data-id="p2"]')).toBeNull();
  });
});

describe('caseLabel', () => {
  it('shows the number and the last fork, shortened', () => {
    expect(caseLabel('paid › in stock', 0)).toBe('1. in stock');
    expect(caseLabel(`a › ${'x'.repeat(80)}`, 2)).toBe(`3. ${'x'.repeat(59)}…`);
  });
});
