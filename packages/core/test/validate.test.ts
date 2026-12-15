import { describe, expect, it } from 'vitest';
import { validateDoc } from '@altum/core';
import { mkGraph, mkMap } from './helpers.js';

const errors = (is: ReturnType<typeof validateDoc>) => is.filter(i => i.level === 'error');
const warnings = (is: ReturnType<typeof validateDoc>) => is.filter(i => i.level === 'warning');

describe('validateDoc', () => {
  it('accepts a layered graph referencing the map', () => {
    const map = mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }]);
    const g = mkGraph([{ id: 'order', kind: 'class', name: 'Order', parentId: 'arch:domain' }]);
    expect(errors(validateDoc(g, map))).toEqual([]);
  });

  it('warns (not errors) on unknown arch ref, so map removals never brick graphs', () => {
    const g = mkGraph([{ id: 'x', kind: 'class', name: 'X', parentId: 'arch:nope' }]);
    expect(validateDoc(g, mkMap([]))).toEqual([
      { level: 'warning', message: "node 'x' references unknown architecture node 'arch:nope'", elementId: 'x' },
    ]);
  });

  it('warns on map rule targets that name no map node, with a hint for arch: prefixes', () => {
    const map = mkMap([
      { id: 'infra', kind: 'layer', name: 'Infra' },
      { id: 'domain', kind: 'layer', name: 'Domain', rules: [
        { type: 'may-not-depend-on', target: 'arch:infra' },
        { type: 'may-depend-only-on', targets: ['infra', 'nope', 'toString'] },
        { type: 'may-not-depend-on', target: 'infra' },
      ] },
    ]);
    expect(validateDoc(map)).toEqual([
      { level: 'warning', message: "rule on 'domain' targets unknown map node 'arch:infra' (use the bare id 'infra')", elementId: 'domain' },
      { level: 'warning', message: "rule on 'domain' targets unknown map node 'nope'", elementId: 'domain' },
      { level: 'warning', message: "rule on 'domain' targets unknown map node 'toString'", elementId: 'domain' },
    ]);
  });

  it('treats prototype keys as missing ids', () => {
    const g = mkGraph([
      { id: 'a', kind: 'block', name: 'A', parentId: 'constructor' },
      { id: 'b', kind: 'block', name: 'B', parentId: 'arch:toString' },
    ], [{ from: 'a', to: 'hasOwnProperty', kind: 'calls' }, { from: 'a', to: 'arch:constructor', kind: 'calls' }]);
    const is = validateDoc(g, mkMap([]));
    expect(errors(is).map(e => e.message)).toEqual([
      "node 'a' has missing parent 'constructor'",
      "edge 'e1' endpoint 'hasOwnProperty' does not exist",
    ]);
    expect(warnings(is).map(e => e.message)).toEqual([
      "node 'b' references unknown architecture node 'arch:toString'",
      "edge 'e2' references unknown architecture node 'arch:constructor'",
    ]);
  });

  it('rejects parent cycle', () => {
    const g = mkGraph([
      { id: 'a', kind: 'block', name: 'A', parentId: 'b' },
      { id: 'b', kind: 'block', name: 'B', parentId: 'a' },
    ]);
    const errs = errors(validateDoc(g));
    expect(errs.length).toBeGreaterThan(0);
    expect(errs.some(e => e.message.includes('a') && e.message.includes('b') && /cycle/i.test(e.message))).toBe(true);
  });

  it('rejects missing parent', () => {
    const g = mkGraph([{ id: 'a', kind: 'block', name: 'A', parentId: 'ghost' }]);
    expect(errors(validateDoc(g))).toMatchObject([{ elementId: 'a' }]);
  });

  it('rejects children under a class other than its functions', () => {
    const g = mkGraph([
      { id: 'c', kind: 'class', name: 'C' },
      { id: 'm', kind: 'class', name: 'm', parentId: 'c' },
    ]);
    expect(errors(validateDoc(g))).toMatchObject([{ elementId: 'm' }]);
  });

  it('rejects class kinds and arch refs inside the map', () => {
    const map = mkMap([
      { id: 'c', kind: 'class', name: 'C' },
      { id: 's', kind: 'system', name: 'S', parentId: 'arch:other' },
    ]);
    const errs = errors(validateDoc(map));
    expect(errs.map(e => e.elementId).sort()).toEqual(['c', 's']);
  });

  it('rejects paths/rules on graph nodes', () => {
    const g = mkGraph([
      { id: 'a', kind: 'block', name: 'A', paths: ['src/**'] },
      { id: 'b', kind: 'block', name: 'B', rules: [{ type: 'note', text: 'x' }] },
    ]);
    expect(errors(validateDoc(g)).map(e => e.elementId).sort()).toEqual(['a', 'b']);
  });

  it('warns on unusual nesting', () => {
    const g = mkGraph([
      { id: 'b', kind: 'block', name: 'B' },
      { id: 'l', kind: 'layer', name: 'L', parentId: 'b' },
    ]);
    const is = validateDoc(g);
    expect(errors(is)).toEqual([]);
    expect(warnings(is)).toEqual([
      { level: 'warning', message: "layer 'l' inside block 'b' is unusual", elementId: 'l' },
    ]);
  });

  it('does not warn on standard nesting, incl. arch parent kind', () => {
    const map = mkMap([{ id: 'domain', kind: 'layer', name: 'Domain' }]);
    const g = mkGraph([
      { id: 'mod', kind: 'module', name: 'M', parentId: 'arch:domain' },
      { id: 'blk', kind: 'block', name: 'B', parentId: 'mod' },
      { id: 'cls', kind: 'class', name: 'C', parentId: 'blk' },
    ]);
    expect(validateDoc(g, map)).toEqual([]);
  });

  it('rejects edge to missing node', () => {
    const g = mkGraph([{ id: 'a', kind: 'block', name: 'A' }], [{ from: 'a', to: 'zzz', kind: 'calls' }]);
    expect(errors(validateDoc(g))).toMatchObject([{ elementId: 'e1' }]);
  });

  it('rejects arch edge endpoint in a map; warns on unknown arch endpoint in a graph', () => {
    const map = mkMap([{ id: 's', kind: 'system', name: 'S' }], [{ from: 's', to: 'arch:x', kind: 'calls' }]);
    expect(errors(validateDoc(map)).map(e => e.elementId)).toEqual(['e1']);
    const g = mkGraph([{ id: 'a', kind: 'block', name: 'A' }], [{ from: 'a', to: 'arch:nope', kind: 'calls' }]);
    const is = validateDoc(g, mkMap([]));
    expect(errors(is)).toEqual([]);
    expect(warnings(is)).toEqual([
      { level: 'warning', message: "edge 'e1' references unknown architecture node 'arch:nope'", elementId: 'e1' },
    ]);
  });

  it('rejects unknown kind, edge kind and status', () => {
    const g = mkGraph(
      [{ id: 'a', kind: 'weird' as never, name: 'A', status: 'bogus' as never }, { id: 'b', kind: 'block', name: 'B' }],
      [{ from: 'a', to: 'b', kind: 'teleports' as never }],
    );
    expect(errors(validateDoc(g)).length).toBe(3);
  });
});

describe('functions inside classes', () => {
  const errs = (parentKind: string, childKind: string) => validateDoc(mkGraph([
    { id: 'P', kind: parentKind as never, name: 'P' },
    { id: 'c', kind: childKind as never, name: 'c', parentId: 'P' },
  ], [])).filter((i) => i.level !== 'info');

  it('a class, abstract class, trait or interface may hold functions, quietly', () => {
    for (const k of ['class', 'abstract-class', 'trait', 'interface']) expect(errs(k, 'function')).toEqual([]);
  });

  it('nothing else may sit inside a class-level node', () => {
    expect(errs('class', 'class')[0].message).toBe("node 'c' cannot be inside class 'P': only functions (its methods) can be");
    expect(errs('enum', 'function')[0].message).toMatch(/class-level nodes cannot have children/);
    expect(errs('function', 'function')[0].message).toMatch(/class-level nodes cannot have children/);
  });
});
