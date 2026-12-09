import { describe, expect, it } from 'vitest';
import { mkGraph } from '../../core/test/helpers';
import { diffDocs } from '../src/model/diff';

const base = () => mkGraph(
  [{ id: 'A', kind: 'class', name: 'Alpha', description: 'one' }, { id: 'B', kind: 'class', name: 'Beta' }],
  [{ id: 'e1', from: 'A', to: 'B', kind: 'depends-on' }],
);

describe('diffDocs', () => {
  it('detects an added node, a removed edge and a changed description', () => {
    const before = base();
    const after = base();
    after.nodes.C = { ...after.nodes.A, id: 'C', name: 'Gamma' };
    delete after.edges.e1;
    after.nodes.A = { ...after.nodes.A, description: 'two' };
    const d = diffDocs(before, after);
    expect([...d.added]).toEqual(['C']);
    expect([...d.removed]).toEqual(['e1']);
    expect([...d.changed]).toEqual(['A']);
  });
  it('ignores updatedBy / updatedRev only differences', () => {
    const before = base();
    const after = base();
    after.nodes.A = { ...after.nodes.A, updatedRev: 9, updatedBy: 'agent:claude-code:c1' };
    after.edges.e1 = { ...after.edges.e1, updatedRev: 9 };
    const d = diffDocs(before, after);
    expect(d.added.size + d.removed.size + d.changed.size).toBe(0);
  });
});
