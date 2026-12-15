// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeRecord } from '@altum/core';
import { mkGraph, mkMap } from '../../core/test/helpers';

const h = vi.hoisted(() => ({ history: vi.fn() }));
vi.mock('../src/api', async (orig) => ({ ...(await orig<typeof import('../src/api')>()), api: { history: h.history } }));

import { SidePanel } from '../src/screens/graph/SidePanel';

const graph = mkGraph(
  [
    { id: 'payments', kind: 'block', name: 'Payments' },
    { id: 'Gateway', kind: 'interface', name: 'Gateway', parentId: 'payments', status: 'done', description: 'Talks to PSP', tags: ['pci'] },
    { id: 'Stripe', kind: 'class', name: 'Stripe', parentId: 'Gateway' },
    { id: 'mod', kind: 'module', name: 'Mod', status: 'done' },
  ],
  [{ id: 'e1', from: 'Gateway', to: 'Stripe', kind: 'depends-on', label: 'uses' }],
);
graph.revision = 4;
const map = mkMap([
  { id: 'domain', kind: 'layer', name: 'Domain' },
  { id: 'orders', kind: 'module', name: 'Orders', parentId: 'domain' },
]);
const gateway = graph.nodes.Gateway;
const history: ChangeRecord[] = [
  { revision: 2, actor: 'user', at: '2026-01-01T00:00:00Z', changes: [{ target: 'node', id: 'Gateway', action: 'add', fields: [] }] },
  { revision: 3, actor: 'agent:claude-code:abc', at: '2026-01-02T00:00:00Z', changes: [{ target: 'node', id: 'Gateway', action: 'update', fields: ['name', 'status'] }] },
  { revision: 4, actor: 'user', at: '2026-01-03T00:00:00Z', changes: [{ target: 'node', id: 'Other', action: 'add', fields: [] }] },
];

beforeEach(() => { h.history.mockReset().mockResolvedValue(history); });
afterEach(cleanup);

const panel = (props: Partial<React.ComponentProps<typeof SidePanel>> = {}) => {
  const onApply = vi.fn().mockResolvedValue(undefined);
  const view = render(<SidePanel node={gateway} doc={graph} archMap={map} onApply={onApply} {...props} />);
  return { onApply, ...view };
};

describe('SidePanel node', () => {
  it('blur on an edited name sends exactly one updateNode', async () => {
    const { onApply } = panel();
    const name = screen.getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Gateway2');
    await userEvent.tab();
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith([{ op: 'updateNode', id: 'Gateway', set: { name: 'Gateway2' } }]);
  });

  it('blur without a change sends nothing', async () => {
    const { onApply } = panel();
    await userEvent.click(screen.getByLabelText('Name'));
    await userEvent.tab();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('Enter commits the name (and the following blur does not resend)', async () => {
    const { onApply } = panel();
    const name = screen.getByLabelText('Name');
    await userEvent.type(name, 'X{Enter}');
    await userEvent.tab();
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith([{ op: 'updateNode', id: 'Gateway', set: { name: 'GatewayX' } }]);
  });

  it('Shift+Enter in the description inserts a newline, Enter commits', async () => {
    const { onApply } = panel();
    const d = screen.getByLabelText('Description');
    await userEvent.type(d, '!{Shift>}{Enter}{/Shift}more');
    expect(onApply).not.toHaveBeenCalled();
    await userEvent.type(d, '{Enter}');
    expect(onApply).toHaveBeenCalledWith([{ op: 'updateNode', id: 'Gateway', set: { description: 'Talks to PSP!\nmore' } }]);
  });

  it('status select commits on change', async () => {
    const { onApply } = panel();
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'approved');
    expect(onApply).toHaveBeenCalledWith([{ op: 'updateNode', id: 'Gateway', set: { status: 'approved' } }]);
  });

  it('kind select offers all kinds for a graph and system kinds only for the map', () => {
    panel();
    const kinds = within(screen.getByLabelText('Kind')).getAllByRole('option').map((o) => (o as HTMLOptionElement).value);
    expect(kinds).toContain('class');
    expect(kinds).toContain('block');
    cleanup();
    render(<SidePanel node={map.nodes.orders} doc={map} onApply={vi.fn()} />);
    const mapKinds = within(screen.getByLabelText('Kind')).getAllByRole('option').map((o) => (o as HTMLOptionElement).value);
    expect(mapKinds).toEqual(['system', 'container', 'layer', 'module', 'external']);
  });

  it('graph parent select lists graph nodes (not self or descendants) and arch frames; root clears the parent', async () => {
    const { onApply } = panel();
    const parent = screen.getByLabelText('Parent');
    const values = within(parent).getAllByRole('option').map((o) => (o as HTMLOptionElement).value);
    expect(values).toEqual(expect.arrayContaining(['', 'payments', 'mod', 'arch:domain', 'arch:orders']));
    expect(values).not.toContain('Gateway');
    expect(values).not.toContain('Stripe');
    await userEvent.selectOptions(parent, 'arch:orders');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateNode', id: 'Gateway', set: { parentId: 'arch:orders' } }]);
    await userEvent.selectOptions(parent, '');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateNode', id: 'Gateway', set: { parentId: null } }]);
  });

  it('map parent select lists map nodes only, without arch: prefix', () => {
    render(<SidePanel node={map.nodes.orders} doc={map} onApply={vi.fn()} />);
    const values = within(screen.getByLabelText('Parent')).getAllByRole('option').map((o) => (o as HTMLOptionElement).value);
    expect(values).toEqual(['', 'domain']);
  });

  it('tags commit as an array and codeRef clears with null', async () => {
    const { onApply } = panel();
    const tags = screen.getByLabelText('Tags');
    await userEvent.clear(tags);
    await userEvent.type(tags, 'a, b ,,c{Enter}');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateNode', id: 'Gateway', set: { tags: ['a', 'b', 'c'] } }]);
    await userEvent.type(screen.getByLabelText('Code ref'), 'src/x.ts{Enter}');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateNode', id: 'Gateway', set: { codeRef: 'src/x.ts' } }]);
  });

  it('keeps the draft and shows "not saved" when onApply rejects; Escape discards it', async () => {
    const onApply = vi.fn().mockRejectedValue(new Error('conflict'));
    render(<SidePanel node={gateway} doc={graph} archMap={map} onApply={onApply} />);
    const name = screen.getByLabelText('Name') as HTMLInputElement;
    await userEvent.clear(name);
    await userEvent.type(name, 'Mine{Enter}');
    expect(await screen.findByText('not saved')).toBeTruthy();
    expect(name.value).toBe('Mine');
    await userEvent.type(name, '{Escape}');
    expect(screen.queryByText('not saved')).toBeNull();
    expect(name.value).toBe('Gateway');
  });

  it('keeps the draft when onApply resolves null (conflict reported elsewhere) and across a reload', async () => {
    const onApply = vi.fn().mockResolvedValue(null);
    const { rerender } = render(<SidePanel node={gateway} doc={graph} archMap={map} onApply={onApply} />);
    const name = screen.getByLabelText('Name') as HTMLInputElement;
    await userEvent.clear(name);
    await userEvent.type(name, 'Mine{Enter}');
    expect(await screen.findByText('not saved')).toBeTruthy();
    rerender(<SidePanel node={{ ...gateway, name: 'Theirs' }} doc={{ ...graph, revision: 5 }} archMap={map} onApply={onApply} />);
    expect(name.value).toBe('Mine');
    expect(screen.getByText('not saved')).toBeTruthy();
    // committing again clears the marker on success
    onApply.mockResolvedValue({ revision: 6 });
    await userEvent.type(name, '{Enter}');
    await waitFor(() => expect(screen.queryByText('not saved')).toBeNull());
  });

  it('Enter then an immediate blur while the request is pending sends once', async () => {
    let resolve!: (v: unknown) => void;
    const onApply = vi.fn().mockReturnValue(new Promise((r) => { resolve = r; }));
    render(<SidePanel node={gateway} doc={graph} archMap={map} onApply={onApply} />);
    const name = screen.getByLabelText('Name');
    await userEvent.type(name, 'X{Enter}');
    fireEvent.blur(name);
    expect(onApply).toHaveBeenCalledTimes(1);
    resolve(undefined);
  });

  it('text typed while the first commit is pending is sent after it resolves', async () => {
    const resolvers: Array<(v: unknown) => void> = [];
    const onApply = vi.fn().mockImplementation(() => new Promise((r) => { resolvers.push(r); }));
    render(<SidePanel node={gateway} doc={graph} archMap={map} onApply={onApply} />);
    const name = screen.getByLabelText('Name') as HTMLInputElement;
    await userEvent.type(name, 'X{Enter}');
    await userEvent.type(name, 'Y');
    fireEvent.blur(name);
    expect(onApply).toHaveBeenCalledTimes(1);
    await act(async () => { resolvers[0](undefined); });
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(2));
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateNode', id: 'Gateway', set: { name: 'GatewayXY' } }]);
    expect(name.value).toBe('GatewayXY');
    await act(async () => { resolvers[1](undefined); });
  });

  it('details edited while a commit is pending are re-sent and survive a reload', async () => {
    const resolvers: Array<(v: unknown) => void> = [];
    const onApply = vi.fn().mockImplementation(() => new Promise((r) => { resolvers.push(r); }));
    const { rerender } = render(<SidePanel node={gateway} doc={graph} archMap={map} onApply={onApply} />);
    await userEvent.click(screen.getByText('Details'));
    await userEvent.click(screen.getByRole('button', { name: 'Add responsibility' }));
    await userEvent.type(screen.getByLabelText('Responsibility 1'), 'One');
    await userEvent.tab();
    expect(onApply).toHaveBeenCalledTimes(1);
    await userEvent.type(screen.getByLabelText('Responsibility 1'), 'Two');
    await userEvent.tab();
    expect(onApply).toHaveBeenCalledTimes(1);
    await act(async () => { resolvers[0](undefined); });
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(2));
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateNode', id: 'Gateway', set: { details: { responsibilities: ['OneTwo'] } } }]);
    rerender(<SidePanel node={{ ...gateway, details: { responsibilities: ['Other'] } }} doc={{ ...graph, revision: 5 }} archMap={map} onApply={onApply} />);
    expect((screen.getByLabelText('Responsibility 1') as HTMLInputElement).value).toBe('OneTwo');
    await act(async () => { resolvers[1](undefined); });
  });

  it('details: a failed commit keeps the rows, marks not saved, survives a reload; Escape reverts', async () => {
    const onApply = vi.fn().mockRejectedValue(new Error('conflict'));
    const { rerender } = render(<SidePanel node={gateway} doc={graph} archMap={map} onApply={onApply} />);
    await userEvent.click(screen.getByText('Details'));
    await userEvent.click(screen.getByRole('button', { name: 'Add responsibility' }));
    const row = screen.getByLabelText('Responsibility 1') as HTMLInputElement;
    await userEvent.type(row, 'Mine');
    await userEvent.tab();
    expect(await screen.findByText('not saved')).toBeTruthy();
    rerender(<SidePanel node={{ ...gateway, details: { responsibilities: ['Theirs'] } }} doc={{ ...graph, revision: 5 }} archMap={map} onApply={onApply} />);
    expect((screen.getByLabelText('Responsibility 1') as HTMLInputElement).value).toBe('Mine');
    expect(screen.getByText('not saved')).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText('Responsibility 1'), { key: 'Escape' });
    expect(screen.queryByText('not saved')).toBeNull();
    expect((screen.getByLabelText('Responsibility 1') as HTMLInputElement).value).toBe('Theirs');
  });

  it('shows provenance and history of this element only, newest first', async () => {
    panel({ node: { ...gateway, createdBy: 'user', updatedBy: 'agent:claude-code:abc', updatedRev: 3 } });
    expect(screen.getByText('rev 3')).toBeTruthy();
    expect(screen.getByText('Created by').parentElement?.textContent).toContain('user');
    expect(screen.getByText('Updated by').parentElement?.textContent).toContain('agent:claude-code:abc');
    const items = await screen.findAllByRole('listitem', { name: /revision/ });
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('rev 3');
    expect(items[0].textContent).toContain('agent:claude-code:abc');
    expect(items[0].textContent).toContain('name, status');
    expect(items[1].textContent).toContain('rev 2');
    expect(h.history).toHaveBeenCalledWith('graph', graph.id);
  });

  it('description has a Markdown preview toggle', async () => {
    panel({ node: { ...gateway, description: 'hello **bold**' } });
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Description')).toBeTruthy();
  });

  it('details editor commits responsibilities and clears with null', async () => {
    const { onApply } = panel();
    await userEvent.click(screen.getByText('Details'));
    await userEvent.click(screen.getByRole('button', { name: 'Add responsibility' }));
    await userEvent.type(screen.getByLabelText('Responsibility 1'), 'Charge cards');
    await userEvent.tab();
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateNode', id: 'Gateway', set: { details: { responsibilities: ['Charge cards'] } } }]);
  });

  it('Add child, Delete and Promote buttons appear when handlers exist (promote only for done system kinds)', async () => {
    const onAddChild = vi.fn(); const onDelete = vi.fn(); const onPromote = vi.fn();
    const { rerender } = panel({ onAddChild, onDelete, onPromote });
    await userEvent.click(screen.getByRole('button', { name: 'Add child' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onAddChild).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Promote' })).toBeNull(); // interface, not a system kind
    rerender(<SidePanel node={graph.nodes.mod} doc={graph} archMap={map} onApply={vi.fn()} onPromote={onPromote} />);
    await userEvent.click(screen.getByRole('button', { name: 'Promote' }));
    expect(onPromote).toHaveBeenCalledTimes(1);
    const pending = mkGraph([{ id: 'mod', kind: 'module', name: 'Mod', status: 'proposed' }]);
    rerender(<SidePanel node={pending.nodes.mod} doc={pending} archMap={map} onApply={vi.fn()} onPromote={onPromote} />);
    expect(screen.queryByRole('button', { name: 'Promote' })).toBeNull();
  });
});

describe('SidePanel edge', () => {
  it('edits kind, label and status', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined);
    render(<SidePanel edge={graph.edges.e1} doc={graph} onApply={onApply} />);
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'calls');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 'e1', set: { kind: 'calls' } }]);
    const label = screen.getByLabelText('Label');
    await userEvent.clear(label);
    await userEvent.type(label, 'invokes{Enter}');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 'e1', set: { label: 'invokes' } }]);
    await userEvent.clear(label);
    await userEvent.type(label, '{Enter}');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 'e1', set: { label: null } }]);
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'done' } });
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 'e1', set: { status: 'done' } }]);
  });

  it('has a delete button that calls onDelete', async () => {
    const onDelete = vi.fn();
    render(<SidePanel edge={graph.edges.e1} doc={graph} onApply={vi.fn()} onDelete={onDelete} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalled();
  });
});

describe('SidePanel flow step', () => {
  const fg = mkGraph(
    [
      { id: 'A', kind: 'class', name: 'A' }, { id: 'B', kind: 'class', name: 'B' },
      { id: 'C', kind: 'class', name: 'C' }, { id: 'D', kind: 'class', name: 'D' },
    ],
    [
      { id: 's1', from: 'A', to: 'B', kind: 'flow', flow: 'checkout', label: 'place' },
      { id: 's2', from: 'B', to: 'C', kind: 'flow', flow: 'checkout', label: 'charge', after: 's1' },
      { id: 's3', from: 'C', to: 'D', kind: 'flow', flow: 'checkout', label: 'mail', after: 's2', when: 'paid' },
      { id: 'r1', from: 'B', to: 'D', kind: 'depends-on' },
    ],
  );
  const apply = () => vi.fn().mockResolvedValue(undefined);

  it('edits flow, condition and "Follows" (other steps by number, or none)', async () => {
    const onApply = apply();
    render(<SidePanel edge={fg.edges.s2} doc={fg} onApply={onApply} />);
    expect(screen.getByLabelText('Flow')).toHaveProperty('value', 'checkout');
    const follows = screen.getByLabelText('Follows') as HTMLSelectElement;
    // itself and its own followers are not offered
    expect([...follows.options].map((o) => o.text)).toEqual(['(none, first step)', '1 place']);
    expect(follows.value).toBe('s1');
    await userEvent.selectOptions(follows, '');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 's2', set: { after: null } }]);
    const cond = screen.getByLabelText('Condition');
    await userEvent.type(cond, 'card ok{Enter}');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 's2', set: { when: 'card ok' } }]);
    cleanup();
    render(<SidePanel edge={fg.edges.s3} doc={fg} onApply={onApply} />);
    const cond3 = screen.getByLabelText('Condition');
    await userEvent.clear(cond3);
    await userEvent.type(cond3, '{Enter}');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 's3', set: { when: null } }]);
  });

  it('a step can also follow more steps (a join), and drop them again', async () => {
    const onApply = apply();
    const g2 = mkGraph(
      [{ id: 'A', kind: 'class', name: 'A' }, { id: 'B', kind: 'class', name: 'B' }],
      [
        { id: 's1', from: 'A', to: 'B', kind: 'flow', flow: 'checkout', label: 'place' },
        { id: 's2', from: 'B', to: 'A', kind: 'flow', flow: 'checkout', label: 'card', after: 's1', when: 'card' },
        { id: 's3', from: 'B', to: 'A', kind: 'flow', flow: 'checkout', label: 'invoice', after: 's1', when: 'invoice' },
        { id: 's4', from: 'A', to: 'B', kind: 'flow', flow: 'checkout', label: 'ship', after: ['s2', 's3'] },
      ],
    );
    render(<SidePanel edge={g2.edges.s4} doc={g2} onApply={onApply} />);
    expect((screen.getByLabelText('Follows') as HTMLSelectElement).value).toBe('s2');
    await userEvent.click(screen.getByRole('button', { name: 'Stop following s3' }));
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 's4', set: { after: 's2' } }]);
    await userEvent.selectOptions(screen.getByLabelText('Also follows'), 's1');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 's4', set: { after: ['s2', 's3', 's1'] } }]);
  });

  it('moving a step to another flow re-links its followers in the same write', async () => {
    const onApply = apply();
    render(<SidePanel edge={fg.edges.s2} doc={fg} onApply={onApply} />);
    const flow = screen.getByLabelText('Flow');
    await userEvent.clear(flow);
    await userEvent.type(flow, 'refund{Enter}');
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenLastCalledWith([
      { op: 'updateEdge', id: 's3', set: { after: 's1' } },
      { op: 'updateEdge', id: 's2', set: { flow: 'refund', after: null } },
    ]);
  });

  it('changing a step to a relation kind re-links followers and clears the flow fields in one write (Ruling M)', async () => {
    const onApply = apply();
    render(<SidePanel edge={fg.edges.s2} doc={fg} onApply={onApply} />);
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'calls');
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenLastCalledWith([
      { op: 'updateEdge', id: 's3', set: { after: 's1' } },
      { op: 'updateEdge', id: 's2', set: { kind: 'calls', flow: null, after: null, when: null } },
    ]);
  });

  it('changing a relation to a flow step uses the picked flow (else the first flow) and the next step position', async () => {
    const onApply = apply();
    const { unmount } = render(<SidePanel edge={fg.edges.r1} doc={fg} flow="refund" onApply={onApply} />);
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'flow');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 'r1', set: { kind: 'flow', flow: 'refund' } }]);
    unmount();
    render(<SidePanel edge={fg.edges.r1} doc={fg} onApply={onApply} />);
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'flow');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 'r1', set: { kind: 'flow', flow: 'checkout', after: 's1' } }]);
  });

  it('a graph without flows defaults a converted relation to "Main flow"; a map offers no flow kind', async () => {
    const onApply = apply();
    render(<SidePanel edge={graph.edges.e1} doc={graph} onApply={onApply} />);
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'flow');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 'e1', set: { kind: 'flow', flow: 'Main flow' } }]);
    cleanup();
    const m = mkMap([{ id: 'a', kind: 'module', name: 'A' }, { id: 'b', kind: 'module', name: 'B' }], [{ id: 'm1', from: 'a', to: 'b', kind: 'depends-on' }]);
    render(<SidePanel edge={m.edges.m1} doc={m} onApply={onApply} />);
    expect([...(screen.getByLabelText('Kind') as HTMLSelectElement).options].map((o) => o.value)).not.toContain('flow');
  });

  it('trims the label before saving (blank clears it)', async () => {
    const onApply = apply();
    render(<SidePanel edge={fg.edges.s2} doc={fg} onApply={onApply} />);
    const label = screen.getByLabelText('Label');
    await userEvent.clear(label);
    await userEvent.type(label, '  pay now  {Enter}');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 's2', set: { label: 'pay now' } }]);
    await userEvent.clear(label);
    await userEvent.type(label, '   {Enter}');
    expect(onApply).toHaveBeenLastCalledWith([{ op: 'updateEdge', id: 's2', set: { label: null } }]);
  });

  it('relation edges show no flow fields', () => {
    render(<SidePanel edge={fg.edges.r1} doc={fg} onApply={vi.fn()} />);
    expect(screen.queryByLabelText('Flow')).toBeNull();
    expect(screen.queryByLabelText('Follows')).toBeNull();
    expect(screen.queryByLabelText('Condition')).toBeNull();
  });
});
