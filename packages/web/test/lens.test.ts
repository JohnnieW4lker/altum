import { describe, expect, it } from 'vitest';
import { mkGraph } from '../../core/test/helpers';
import { changeClasses, neighbourhood, ripple, toDrawn, withAncestors, zoomLevel } from '../src/model/lens';

describe('changeClasses', () => {
  it('sorts nodes and edges into new, touched, removed and context', () => {
    const g = mkGraph(
      [
        { id: 'N', kind: 'class', name: 'New', status: 'done' },
        { id: 'T', kind: 'class', name: 'Touched', status: 'existing' },
        { id: 'C', kind: 'class', name: 'Context', status: 'existing' },
        { id: 'R', kind: 'class', name: 'Gone', status: 'removed' },
      ],
      [
        { id: 'e-new', from: 'N', to: 'T', kind: 'calls', status: 'proposed' },
        { id: 'e-old', from: 'T', to: 'C', kind: 'calls', status: 'existing' },
        { id: 'e-gone', from: 'C', to: 'R', kind: 'calls', status: 'removed' },
      ],
    );
    const m = changeClasses(g);
    expect(m.get('N')).toBe('new');
    expect(m.get('T')).toBe('touched');
    expect(m.get('C')).toBe('context');
    expect(m.get('R')).toBe('removed');
    expect(m.get('e-new')).toBe('new');
    expect(m.get('e-old')).toBe('context');
    expect(m.get('e-gone')).toBe('removed');
  });
});

describe('ripple', () => {
  const g = mkGraph(
    ['Repo', 'Service', 'Controller', 'Handler', 'Next', 'Far'].map((id) => ({ id, kind: 'class' as const, name: id })),
    [
      { id: 'd1', from: 'Service', to: 'Repo', kind: 'calls' },          // Service uses Repo
      { id: 'd2', from: 'Controller', to: 'Service', kind: 'depends-on' },
      { id: 'f1', from: 'Handler', to: 'Repo', kind: 'flow', flow: 'x' }, // Handler hands a step to Repo
      { id: 'w1', from: 'Next', to: 'Handler', kind: 'writes' },
      { id: 'w2', from: 'Far', to: 'Next', kind: 'writes' },
    ],
  );
  it('reaches whatever uses the origin, any edge kind, by hop', () => {
    const { levels, edges } = ripple(g, 'Repo', 2);
    expect(Object.fromEntries(levels)).toEqual({ Repo: 0, Service: 1, Handler: 1, Controller: 2, Next: 2 });
    expect([...edges].sort()).toEqual(['d1', 'd2', 'f1', 'w1']);
  });
  it('does not travel against the impact direction', () => {
    const { levels } = ripple(g, 'Controller', 2);
    expect([...levels.keys()]).toEqual(['Controller']);
  });
  it('removed edges carry nothing', () => {
    const h = mkGraph(
      [{ id: 'A', kind: 'class', name: 'A' }, { id: 'B', kind: 'class', name: 'B' }],
      [{ id: 'e', from: 'B', to: 'A', kind: 'calls', status: 'removed' }],
    );
    expect(ripple(h, 'A').levels.size).toBe(1);
  });
});

describe('graph walking helpers', () => {
  const parentOf = new Map<string, string | undefined>([['leaf', 'box'], ['box', 'outer'], ['outer', undefined]]);
  it('toDrawn finds the nearest drawn ancestor', () => {
    expect(toDrawn('leaf', new Set(['outer', 'box']), parentOf)).toBe('box');
    expect(toDrawn('leaf', new Set(['nothing']), parentOf)).toBeNull();
  });
  it('neighbourhood walks both directions by hop', () => {
    const edges = [{ from: 'a', to: 'b' }, { from: 'c', to: 'b' }, { from: 'c', to: 'd' }];
    expect([...neighbourhood(edges, 'b', 1)].sort()).toEqual(['a', 'b', 'c']);
    expect([...neighbourhood(edges, 'b', 2)].sort()).toEqual(['a', 'b', 'c', 'd']);
  });
  it('withAncestors adds the boxes around each id', () => {
    expect([...withAncestors(['leaf'], parentOf)].sort()).toEqual(['box', 'leaf', 'outer']);
  });
  it('zoomLevel thresholds', () => {
    expect(zoomLevel(0.3)).toBe('far');
    expect(zoomLevel(0.6)).toBe('mid');
    expect(zoomLevel(1)).toBe('near');
  });
});
