import { describe, expect, it } from 'vitest';
import { mkGraph } from '../../core/test/helpers';
import type { CanvasNode } from '../src/model/canvas';
import { deletePlan, isUndoKey, reparentTarget } from '../src/screens/graph/edit';

const cn = (id: string, kind: CanvasNode['kind'], parentId?: string, isBlock = false): CanvasNode => ({
  id, kind, ...(parentId !== undefined ? { parentId } : {}),
  data: { name: id, nodeKind: null, status: 'proposed', description: '', dimmed: false, hiddenClassCount: 0, progress: null, isBlock },
});

const nodes = [
  cn('arch:domain', 'frame'),
  cn('arch:orders', 'frame', 'arch:domain'),
  cn('arch:app', 'frame'),
  cn('Order', 'node', 'arch:orders'),
  cn('payments', 'frame', 'arch:app'),
  cn('Gateway', 'node', 'payments'),
  cn('emptyBlock', 'node', undefined, true),
  cn('leaf', 'node'),
];

describe('reparentTarget', () => {
  it('picks the deepest intersecting frame', () => {
    expect(reparentTarget('leaf', ['arch:domain', 'arch:orders'], nodes, null)).toBe('arch:orders');
    expect(reparentTarget('leaf', ['arch:orders', 'arch:domain'], nodes, null)).toBe('arch:orders');
  });
  it('ignores itself, its descendants, and non-containers', () => {
    expect(reparentTarget('payments', ['payments', 'Gateway', 'leaf'], nodes, 'arch:app')).toBeNull();
    expect(reparentTarget('arch:x', [], nodes, null)).toBeNull();
  });
  it('can drop onto an empty block card', () => {
    expect(reparentTarget('leaf', ['emptyBlock'], nodes, null)).toBe('emptyBlock');
  });
  it('returns null when the target is already the parent, or nothing intersects', () => {
    expect(reparentTarget('Order', ['arch:orders', 'arch:domain'], nodes, 'arch:orders')).toBeNull();
    expect(reparentTarget('Order', [], nodes, 'arch:orders')).toBeNull();
  });
  it('never reparents arch frames or the unplaced bucket', () => {
    expect(reparentTarget('arch:orders', ['arch:app'], nodes, null)).toBeNull();
    expect(reparentTarget('leaf', ['__unplaced'], [...nodes, cn('__unplaced', 'unplaced')], null)).toBeNull();
  });
  it('does not drop a frame into its own subtree', () => {
    expect(reparentTarget('payments', ['payments', 'arch:app'], nodes, 'arch:domain')).toBe('arch:app');
    const nested = [...nodes, cn('inner', 'frame', 'payments')];
    expect(reparentTarget('payments', ['inner'], nested, null)).toBeNull();
  });
});

describe('deletePlan', () => {
  const g = mkGraph([
    { id: 'b', kind: 'block', name: 'B' },
    { id: 'c1', kind: 'class', name: 'C1', parentId: 'b' },
    { id: 'c2', kind: 'class', name: 'C2', parentId: 'c1' },
    { id: 'solo', kind: 'class', name: 'Solo' },
  ]);
  it('needs a dialog only when there are children', () => {
    expect(deletePlan(g, 'b')).toEqual({ needsDialog: true, childCount: 1, descendantCount: 2 });
    expect(deletePlan(g, 'solo')).toEqual({ needsDialog: false, childCount: 0, descendantCount: 0 });
  });
});

describe('isUndoKey', () => {
  const ev = (o: Partial<KeyboardEvent>) => ({ key: 'z', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o }) as KeyboardEvent;
  it('matches Cmd/Ctrl+Z only', () => {
    expect(isUndoKey(ev({ metaKey: true }))).toBe(true);
    expect(isUndoKey(ev({ ctrlKey: true, key: 'Z' }))).toBe(true);
    expect(isUndoKey(ev({}))).toBe(false);
    expect(isUndoKey(ev({ metaKey: true, shiftKey: true }))).toBe(false);
  });
});
