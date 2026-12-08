import { describe, expect, it } from 'vitest';
import { archAncestors, ruleViolations } from '../src/index.js';
import { mkGraph, mkMap } from './helpers.js';

describe('rules', () => {
  const map = mkMap([
    { id: 'domain', kind: 'layer', name: 'Domain', rules: [{ type: 'may-not-depend-on', target: 'infrastructure' }] },
    { id: 'infrastructure', kind: 'layer', name: 'Infra' },
    { id: 'billing', kind: 'module', name: 'Billing', rules: [{ type: 'may-depend-only-on', targets: ['shared'] }] },
    { id: 'orders', kind: 'module', name: 'Orders' },
    { id: 'shared', kind: 'module', name: 'Shared' },
    { id: 'invoices', kind: 'module', name: 'Invoices', parentId: 'billing' },
  ]);
  const cls = (id: string, p: string) => ({ id, kind: 'class' as const, name: id, parentId: `arch:${p}` });

  it('may-not-depend-on', () => {
    const g = mkGraph([cls('order', 'domain'), cls('doctrineRepo', 'infrastructure')], [{ id: 'e1', from: 'order', to: 'doctrineRepo', kind: 'depends-on' }]);
    const v = ruleViolations(g, map);
    expect(v).toHaveLength(1);
    expect(v[0].message).toBe('order → doctrineRepo breaks rule on domain: domain may not depend on infrastructure');
    expect(v[0].ruleOwner).toBe('domain');
  });
  it('may-depend-only-on', () => {
    const g = mkGraph(
      [cls('b', 'billing'), cls('b2', 'billing'), cls('o', 'orders'), cls('s', 'shared'), cls('i', 'invoices')],
      [
        { id: 'e1', from: 'b', to: 'o', kind: 'calls' },
        { id: 'e2', from: 'b', to: 's', kind: 'calls' },
        { id: 'e3', from: 'b', to: 'b2', kind: 'calls' },
        { id: 'e4', from: 'b', to: 'arch:orders', kind: 'calls' },
        { id: 'e5', from: 'b', to: 'i', kind: 'calls' },
      ],
    );
    const v = ruleViolations(g, map);
    expect(v.map((x) => x.edgeId)).toEqual(['e1', 'e4']);
    expect(v[0].message).toBe('b → o breaks rule on billing: billing may depend only on shared');
  });
  it('ignores removed edges and edges outside the map', () => {
    const g = mkGraph(
      [cls('order', 'domain'), cls('repo', 'infrastructure'), { id: 'free', kind: 'class', name: 'free' }, cls('b', 'billing')],
      [
        { id: 'e1', from: 'order', to: 'repo', kind: 'depends-on', status: 'removed' },
        { id: 'e2', from: 'b', to: 'free', kind: 'calls' },
      ],
    );
    expect(ruleViolations(g, map)).toEqual([]);
  });
  it('archAncestors', () => {
    const g = mkGraph([cls('i', 'invoices'), { id: 'free', kind: 'class', name: 'free' }]);
    expect(archAncestors(g, map, 'i')).toEqual(['invoices', 'billing']);
    expect(archAncestors(g, map, 'arch:invoices')).toEqual(['invoices', 'billing']);
    expect(archAncestors(g, map, 'free')).toEqual([]);
    expect(archAncestors(g, map, 'constructor')).toEqual([]);
  });
});
