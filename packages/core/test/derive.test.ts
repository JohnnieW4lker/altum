import { describe, expect, it } from 'vitest';
import { aggregateEdges, childrenOf, effectiveStatus, progress } from '../src/index.js';
import { mkGraph } from './helpers.js';

const blockWith = (...ss: string[]) =>
  mkGraph([
    { id: 'b', kind: 'block', name: 'B' },
    ...ss.map((s, i) => ({ id: `c${i}`, kind: 'class' as const, name: `C${i}`, parentId: 'b', status: s as any })),
  ]);

describe('effectiveStatus', () => {
  it('in-progress when mixed done/in-progress', () => expect(effectiveStatus(blockWith('done', 'in-progress'), 'b')).toBe('in-progress'));
  it('done when done+existing', () => expect(effectiveStatus(blockWith('done', 'existing'), 'b')).toBe('done'));
  it('missing wins', () => expect(effectiveStatus(blockWith('done', 'missing'), 'b')).toBe('missing'));
  it('ignores removed', () => expect(effectiveStatus(blockWith('done', 'removed'), 'b')).toBe('done'));
  it('all approved', () => expect(effectiveStatus(blockWith('approved', 'approved'), 'b')).toBe('approved'));
  it('proposed otherwise', () => expect(effectiveStatus(blockWith('approved', 'proposed'), 'b')).toBe('proposed'));
  it('own status when childless or all removed', () => {
    const g = blockWith('removed');
    g.nodes.b.status = 'approved';
    expect(effectiveStatus(g, 'b')).toBe('approved');
    expect(effectiveStatus(g, 'c0')).toBe('removed');
  });
  it('throws a clear error for unknown or prototype ids', () => {
    const g = blockWith('done');
    expect(() => effectiveStatus(g, 'nope')).toThrow('Unknown node nope');
    expect(() => effectiveStatus(g, 'constructor')).toThrow('Unknown node constructor');
  });
  it('childrenOf', () => expect(childrenOf(blockWith('done', 'done'), 'b')).toHaveLength(2));
});

describe('progress', () => {
  it('excludes existing and removed', () => {
    expect(progress(blockWith('done', 'existing', 'removed', 'proposed'), 'b')).toEqual({ done: 1, total: 2 });
  });
  it('counts childless blocks, whole doc', () => {
    const g = mkGraph([{ id: 'b', kind: 'block', name: 'B', status: 'done' }, { id: 'm', kind: 'module', name: 'M' }]);
    expect(progress(g)).toEqual({ done: 1, total: 1 });
  });
});

describe('aggregateEdges', () => {
  const g = mkGraph(
    [
      { id: 'a1', kind: 'class', name: 'A1', parentId: 'arch:billing' },
      { id: 'a2', kind: 'class', name: 'A2', parentId: 'arch:billing' },
      { id: 'o1', kind: 'class', name: 'O1', parentId: 'arch:orders' },
      { id: 'o2', kind: 'class', name: 'O2', parentId: 'arch:orders' },
    ],
    [
      { from: 'a1', to: 'o1', kind: 'calls' },
      { from: 'a2', to: 'o2', kind: 'depends-on' },
      { from: 'a1', to: 'a2', kind: 'calls' },
    ],
  );
  it('aggregates to arch refs and drops self-loops', () => {
    expect(aggregateEdges(g, () => false)).toEqual([
      { from: 'arch:billing', to: 'arch:orders', count: 2, kinds: ['calls', 'depends-on'] },
    ]);
  });
  it('uses visible ancestors', () => {
    const r = aggregateEdges(g, (n) => n.id.startsWith('a'));
    expect(r.map((x) => `${x.from}>${x.to}`)).toEqual(['a1>a2', 'a1>arch:orders', 'a2>arch:orders']);
  });
});
