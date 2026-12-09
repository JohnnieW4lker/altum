// @vitest-environment jsdom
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

  it('shows only the first line of the description', () => {
    render(<NodeCard data={data({ description: 'First line\nSecond line' })} />);
    expect(screen.getByText('First line')).toBeTruthy();
    expect(screen.queryByText(/Second line/)).toBeNull();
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
});
