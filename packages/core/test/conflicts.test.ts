import { describe, it, expect } from 'vitest';
import { findConflicts } from '@altum/core';
import type { Actor, ChangeEntry, ChangeRecord } from '@altum/core';

const rec = (revision: number, actor: Actor, changes: ChangeEntry[]): ChangeRecord =>
  ({ revision, actor, at: '2026-01-01T00:00:00Z', changes });
const upd = (id: string, fields: string[], target: 'node' | 'edge' = 'node'): ChangeEntry =>
  ({ target, id, action: 'update', fields });
const rem = (id: string, target: 'node' | 'edge' = 'node'): ChangeEntry =>
  ({ target, id, action: 'remove', fields: [] });
const add = (id: string, target: 'node' | 'edge' = 'node'): ChangeEntry =>
  ({ target, id, action: 'add', fields: [] });

describe('findConflicts', () => {
  it('no conflict for different fields of same node', () => {
    const since = [rec(5, 'user', [upd('order', ['description'])])];
    expect(findConflicts([{ op: 'updateNode', id: 'order', set: { status: 'done' } }], since)).toEqual([]);
  });
  it('conflict for same field', () => {
    const since = [rec(5, 'user', [upd('order', ['status', 'name'])])];
    const c = findConflicts([{ op: 'updateNode', id: 'order', set: { status: 'done', tags: [] } }], since);
    expect(c).toEqual([{ opIndex: 0, elementId: 'order', fields: ['status'], reason: 'status changed by user at revision 5' }]);
  });
  it('remove conflicts with any change', () => {
    const since = [rec(5, 'user', [upd('order', ['name'])])];
    const c = findConflicts([{ op: 'removeNode', id: 'order' }], since);
    expect(c).toHaveLength(1);
    expect(c[0].reason).toBe('order was changed by user at revision 5');
  });
  it('update conflicts with removal', () => {
    const since = [rec(5, 'user', [rem('order')])];
    const c = findConflicts([{ op: 'updateNode', id: 'order', set: { name: 'x' } }], since);
    expect(c[0].reason).toContain('was removed by user at revision 5');
  });
  it('add edge to removed endpoint conflicts', () => {
    const since = [rec(5, 'user', [rem('b')])];
    const c = findConflicts([{ op: 'addEdge', edge: { from: 'a', to: 'b', kind: 'calls' } }], since);
    expect(c).toHaveLength(1);
    expect(c[0].reason).toBe('b was removed by user at revision 5');
  });
  it('add node under removed parent conflicts, arch: parents ignored', () => {
    const since = [rec(5, 'user', [rem('p')])];
    const ops = [
      { op: 'addNode', node: { id: 'n', kind: 'class', name: 'N', parentId: 'p' } },
      { op: 'addNode', node: { id: 'm', kind: 'class', name: 'M', parentId: 'arch:p' } },
    ] as const;
    expect(findConflicts([...ops], since).map((c) => c.opIndex)).toEqual([0]);
  });
  it('add with duplicate id conflicts', () => {
    const since = [rec(5, 'agent:x:y', [add('n')])];
    const c = findConflicts([{ op: 'addNode', node: { id: 'n', kind: 'class', name: 'N' } }], since);
    expect(c[0].reason).toBe('n was added by agent:x:y at revision 5');
  });
  it('edge ops use edge targets and latest record', () => {
    const since = [rec(5, 'user', [upd('e', ['label'], 'edge')]), rec(6, 'user', [upd('e', ['label'], 'edge')])];
    const c = findConflicts([{ op: 'updateEdge', id: 'e', set: { label: 'z' } }], since);
    expect(c[0].reason).toBe('label changed by user at revision 6');
    expect(findConflicts([{ op: 'updateNode', id: 'e', set: { name: 'z' } }], since)).toEqual([]);
  });
});
