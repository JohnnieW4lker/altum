// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CanvasNode } from '../src/model/canvas';
import { Markdown } from '../src/ui/Markdown';
import { NodeCard, type NodeCardData } from '../src/ui/NodeCard';

afterEach(cleanup);

const data = (o: Partial<NodeCardData> = {}): NodeCardData => ({
  name: 'OrderService', nodeKind: 'class', status: 'proposed', description: '', dimmed: false,
  hiddenClassCount: 0, progress: null, isBlock: false, ...o,
} satisfies CanvasNode['data']);

const card = () => document.querySelector('.node-card') as HTMLElement;

describe('NodeCard', () => {
  it('renders name, kind icon and status class', () => {
    render(<NodeCard data={data({ status: 'done' })} />);
    expect(screen.getByText('OrderService')).toBeTruthy();
    expect(screen.getByLabelText('class')).toBeTruthy();
    expect(card().classList.contains('status-done')).toBe(true);
  });

  it('a card holds its whole description (CSS clamps it to two lines until hovered); a box only its first line', () => {
    render(<NodeCard data={data({ description: 'First line\nSecond line' })} />);
    expect(document.querySelector('.node-card-desc')!.textContent).toBe('First line\nSecond line');
    cleanup();
    render(<NodeCard data={data({ description: 'First line\nSecond line', frame: true })} />);
    expect(document.querySelector('.node-card-desc')!.textContent).toBe('First line');
  });

  it('shows the whole name, with break points between its words', () => {
    render(<NodeCard data={data({ name: 'PairRetailAssortmentHandler' })} />);
    const name = document.querySelector('.node-card-name')!;
    expect(name.textContent).toBe('PairRetailAssortmentHandler');
    expect(name.querySelectorAll('wbr')).toHaveLength(3);
  });

  it('shows hidden class count and progress', () => {
    render(<NodeCard data={data({ hiddenClassCount: 3, progress: { done: 1, total: 3 } })} />);
    expect(screen.getByText('3 classes')).toBeTruthy();
    expect(screen.getByText('1/3')).toBeTruthy();
  });

  it('a closed box shows its class and changed counts from the summary', () => {
    render(<NodeCard data={data({ isBlock: true, nodeKind: 'block', collapsed: true, hiddenCount: 4, summary: { classes: 2, changed: 1 } })} />);
    expect(screen.getByText('2 classes')).toBeTruthy();
    expect(screen.getByText('1 changed')).toBeTruthy();
  });

  it('a closed box with one class and no changes says "1 class" only', () => {
    render(<NodeCard data={data({ collapsed: true, hiddenCount: 1, summary: { classes: 1, changed: 0 } })} />);
    expect(screen.getByText('1 class')).toBeTruthy();
    expect(screen.queryByText(/changed/)).toBeNull();
  });

  it('renders a childless block dashed with a Focus button (it has nothing to open)', () => {
    const onOpen = vi.fn();
    render(<NodeCard data={data({ isBlock: true, nodeKind: 'block', onOpen })} />);
    expect(card().classList.contains('block')).toBe(true);
    expect(screen.queryByRole('button', { name: /^Open / })).toBeNull();
    const focus = screen.getByRole('button', { name: 'Focus OrderService' });
    expect(focus.getAttribute('title')).toBe('Focus');
    fireEvent.click(focus);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('blocks with add-child render distinct Focus and Add child buttons', () => {
    render(<NodeCard data={data({ isBlock: true, nodeKind: 'block', onOpen: vi.fn(), onAddChild: vi.fn() })} />);
    const open = screen.getByRole('button', { name: 'Focus OrderService' });
    const add = screen.getByRole('button', { name: 'Add child to OrderService' });
    expect(open.textContent).not.toBe(add.textContent);
  });

  it('double-click calls onOpen', () => {
    const onOpen = vi.fn();
    render(<NodeCard data={data({ onOpen })} />);
    fireEvent.doubleClick(screen.getByText('OrderService'));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('strikes through removed nodes', () => {
    render(<NodeCard data={data({ status: 'removed' })} />);
    expect(card().classList.contains('removed')).toBe(true);
    expect(screen.getByText('OrderService').style.textDecoration).toBe('line-through');
  });

  it('applies dimmed and highlighted classes', () => {
    render(<NodeCard data={data({ dimmed: true })} highlighted />);
    expect(card().classList.contains('dimmed')).toBe(true);
    expect(card().classList.contains('highlighted')).toBe(true);
  });

  it('shows N hidden and an expand toggle when collapsed', () => {
    const onToggleCollapse = vi.fn();
    render(<NodeCard data={data({ collapsed: true, hiddenCount: 2, onToggleCollapse })} />);
    expect(screen.getByText('2 hidden')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Expand OrderService' }));
    expect(onToggleCollapse).toHaveBeenCalledOnce();
  });
});

describe('Markdown', () => {
  it('renders markdown and does not render raw HTML', () => {
    render(<Markdown text={'**bold** <b id="raw">x</b>'} />);
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(document.getElementById('raw')).toBeNull();
  });

  it('a main class has role-main and a step badge; a helper has role-helper', () => {
    const { unmount } = render(<NodeCard data={data({ role: 'main', steps: ['1', '3a'] })} />);
    expect(card().classList.contains('role-main')).toBe(true);
    expect(screen.getByLabelText('steps 1, 3a').textContent).toBe('1, 3a');
    unmount();
    render(<NodeCard data={data({ role: 'helper' })} />);
    expect(card().classList.contains('role-helper')).toBe(true);
    expect(screen.queryByLabelText(/^steps?\b/)).toBeNull();
  });

  it('a single step reads "step 2"; frames never show a badge or role class', () => {
    const { unmount } = render(<NodeCard data={data({ role: 'main', steps: ['2'] })} />);
    expect(screen.getByLabelText('step 2')).toBeTruthy();
    unmount();
    render(<NodeCard data={data({ role: 'main', steps: ['2'], frame: true })} />);
    expect(screen.queryByLabelText(/^step/)).toBeNull();
    expect(card().classList.contains('role-main')).toBe(false);
  });

  it('a closed box summary lists step numbers', () => {
    render(<NodeCard data={data({ collapsed: true, hiddenCount: 2, summary: { classes: 2, changed: 0, steps: ['2', '3a'] } })} />);
    expect(screen.getByText('steps 2, 3a')).toBeTruthy();
  });

  it('the step badge never shrinks (the class name truncates instead)', () => {
    const css = readFileSync(resolve(__dirname, '../src/styles.css'), 'utf8');
    expect(css).toMatch(/\.node-card-badge\s*\{[^}]*flex-shrink:\s*0/);
  });

  it('a badge with many numbers is capped (ellipsis) so the name keeps room; the full list is in title and aria-label', () => {
    const css = readFileSync(resolve(__dirname, '../src/styles.css'), 'utf8');
    const rule = /\.node-card-badge\s*\{([^}]*)\}/.exec(css)![1];
    expect(rule).toMatch(/max-width:\s*45%/);
    expect(rule).toMatch(/overflow:\s*hidden/);
    expect(rule).toMatch(/text-overflow:\s*ellipsis/);
    const steps = ['1', '2a', '2b', '3a', '3b', '4', '5a', '5b', '6', '7'];
    render(<NodeCard data={data({ role: 'main', steps })} />);
    const badge = screen.getByLabelText(`steps ${steps.join(', ')}`);
    expect(badge.getAttribute('title')).toBe(`steps ${steps.join(', ')}`);
  });
});
