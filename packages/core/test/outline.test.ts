import { describe, expect, it } from 'vitest';
import { effectiveStatus, renderOutline, ruleViolations } from '../src/index.js';
import { mkGraph, mkMap } from './helpers.js';

const map = mkMap([
  { id: 'domain', kind: 'layer', name: 'Domain', status: 'existing', paths: ['src/Domain'], rules: [
    { type: 'may-not-depend-on', target: 'infrastructure' },
    { type: 'placement', kind: 'class', pattern: '*Entity.php', note: 'entities live here' },
  ] },
  { id: 'billing', kind: 'module', name: 'Billing', parentId: 'domain', status: 'existing' },
  { id: 'infrastructure', kind: 'layer', name: 'Infrastructure', status: 'existing', paths: ['src/Infra'] },
]);
const graph = mkGraph(
  [
    { id: 'invoicing', kind: 'block', name: 'Invoicing', description: 'Issue invoices\nsecond line', parentId: 'arch:domain' },
    { id: 'invoice', kind: 'class', name: 'Invoice', parentId: 'invoicing', status: 'done' },
    { id: 'repo', kind: 'class', name: 'InvoiceRepo', parentId: 'invoicing' },
    { id: 'stray', kind: 'class', name: 'Stray' },
  ],
  [
    { id: 'e1', from: 'invoice', to: 'arch:infrastructure', kind: 'depends-on' },
    { id: 'e2', from: 'invoice', to: 'repo', kind: 'calls' },
  ],
);
graph.revision = 4;
map.revision = 2;
map.style = { label: 'Layered' };

describe('renderOutline', () => {
  it('renders map + graph', () => {
    expect(renderOutline({ map, graph, violations: ruleViolations(graph, map) })).toMatchInlineSnapshot(`
      "Branch feat/x · rev 4 · 1/3 done
      Architecture · rev 2 · Layered
      layer Domain [domain] (existing)
        paths: src/Domain
        rule: may not depend on infrastructure
        rule: placement: class *Entity.php — entities live here
        module Billing [billing] (existing) …
        block Invoicing [invoicing] (in-progress) — Issue invoices
          class Invoice [invoice] (done)
          class InvoiceRepo [repo] (proposed)
      layer Infrastructure [infrastructure] (existing) …
      Unplaced:
        class Stray [stray] (proposed)
      Edges:
        invoice -depends-on-> arch:infrastructure (proposed)
        invoice -calls-> repo (proposed)
      Rule violations:
        invoice → arch:infrastructure breaks rule on domain: domain may not depend on infrastructure"
    `);
  });
  it('shows own status for map nodes, derived for graph nodes', () => {
    expect(effectiveStatus(map, 'domain')).toBe('done');
    const out = renderOutline({ map, graph });
    expect(out).toContain('layer Domain [domain] (existing)');
    expect(out).toContain('block Invoicing [invoicing] (in-progress)');
  });
  it('renders map only without collapsing', () => {
    const out = renderOutline({ map });
    expect(out).not.toContain('…');
    expect(out).toContain('rule: may not depend on infrastructure');
    expect(out).toContain('placement: class *Entity.php — entities live here');
    expect(out).toContain('Architecture · rev 2 · Layered');
  });
  it('renders graph only', () => {
    const out = renderOutline({ graph });
    expect(out.split('\n')[0]).toBe('Branch feat/x · rev 4 · 1/3 done');
    expect(out).toContain('  class Invoice [invoice] (done)');
  });
  it('fullDescriptions prints whole descriptions with indented continuation lines', () => {
    const g = mkGraph([
      { id: 'b', kind: 'block', name: 'B', description: `${'y'.repeat(100)}\nsecond line\n\nthird` },
      { id: 'c', kind: 'class', name: 'C', parentId: 'b', description: 'one\ntwo' },
    ]);
    expect(renderOutline({ graph: g, fullDescriptions: true }).split('\n').slice(1)).toEqual([
      `block B [b] (proposed) — ${'y'.repeat(100)}`,
      '    second line',
      '',
      '    third',
      '  class C [c] (proposed) — one',
      '      two',
    ]);
  });
  it('truncates long descriptions and renders other rules', () => {
    const m = mkMap([{ id: 'a', kind: 'layer', name: 'A', description: 'x'.repeat(100), rules: [
      { type: 'may-depend-only-on', targets: ['b', 'c'] }, { type: 'note', text: 'hi' }, { type: 'placement', pattern: '*.ts' },
    ] }]);
    const out = renderOutline({ map: m });
    expect(out).toContain(` — ${'x'.repeat(79)}…`);
    expect(out).toContain('rule: may depend only on b, c');
    expect(out).toContain('rule: note: hi');
    expect(out).toContain('rule: placement: any *.ts');
  });
});
