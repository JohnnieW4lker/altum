import { describe, expect, it } from 'vitest';
import {
  applyOps, flowSteps, invertRecord, isFlowEdge, nextAfter, relinkStepsOps, removeStepOps, renderOutline, validateDoc,
  type EdgeInput,
} from '../src/index.js';
import { mkGraph, mkMap } from './helpers.js';

const nodes = [
  { id: 'a', kind: 'class' as const, name: 'Order' },
  { id: 'b', kind: 'class' as const, name: 'StripeGateway' },
  { id: 'c', kind: 'class' as const, name: 'Mailer' },
];
const step = (id: string, over: Partial<EdgeInput> = {}): EdgeInput =>
  ({ id, from: 'a', to: 'b', kind: 'flow', flow: 'checkout', ...over });
const g = (...edges: EdgeInput[]) => mkGraph(nodes, edges);
const numbers = (doc: ReturnType<typeof g>, flow = 'checkout') =>
  flowSteps(doc).find((f) => f.name === flow)!.steps.map((s) => [s.edge.id, s.number]);

describe('flow edges via ops', () => {
  it('adds a flow edge with its fields (flow trimmed)', () => {
    const { doc } = applyOps(g(), [{ op: 'addEdge', edge: step('s1', { flow: ' checkout ', after: undefined, when: 'paid', label: 'go' }) }], 'user');
    expect(doc.edges.s1).toMatchObject({ kind: 'flow', flow: 'checkout', when: 'paid', label: 'go' });
    expect(isFlowEdge(doc.edges.s1)).toBe(true);
  });
  it('updateEdge sets and clears when/after', () => {
    const base = g(step('s1'), step('s2'));
    const set = applyOps(base, [{ op: 'updateEdge', id: 's2', set: { after: 's1', when: 'x' } }], 'user').doc;
    expect(set.edges.s2).toMatchObject({ after: 's1', when: 'x' });
    const cleared = applyOps(set, [{ op: 'updateEdge', id: 's2', set: { after: null, when: null } }], 'user').doc;
    expect(cleared.edges.s2.after).toBeUndefined();
    expect(Object.hasOwn(cleared.edges.s2, 'when')).toBe(false);
  });
  it('undo of an after/when/flow change restores them', () => {
    const base = g(step('s1'), step('s2', { after: 's1', when: 'old' }));
    const { doc, record } = applyOps(base, [{ op: 'updateEdge', id: 's2', set: { after: null, when: 'new', flow: 'pay' } }], 'user');
    const back = applyOps(doc, invertRecord(record), 'user').doc;
    expect(back.edges.s2).toMatchObject({ after: 's1', when: 'old', flow: 'checkout' });
    const rec2 = applyOps(base, [{ op: 'updateEdge', id: 's1', set: { when: 'w' } }], 'user');
    const back2 = applyOps(rec2.doc, invertRecord(rec2.record), 'user').doc;
    expect(Object.hasOwn(back2.edges.s1, 'when')).toBe(false);
  });
});

describe('relation <-> step conversion', () => {
  it('converts a relation to a step and undo restores it exactly', () => {
    const base = g({ id: 'r', from: 'a', to: 'b', kind: 'calls' });
    const { doc, record } = applyOps(base, [{ op: 'updateEdge', id: 'r', set: { kind: 'flow', flow: 'x' } }], 'user');
    expect(doc.edges.r.flow).toBe('x');
    const back = applyOps(doc, invertRecord(record), 'user').doc;
    expect(back.edges.r).toEqual({ ...base.edges.r, updatedBy: 'user', updatedRev: 3 });
    expect(Object.hasOwn(back.edges.r, 'flow')).toBe(false);
  });
  it('one op converts a step back to a relation', () => {
    const base = g(step('s1'), step('s2', { after: 's1', when: 'w' }));
    const doc = applyOps(base, [{ op: 'updateEdge', id: 's2', set: { kind: 'calls', flow: null, after: null, when: null } }], 'user').doc;
    expect(doc.edges.s2).toMatchObject({ kind: 'calls' });
    for (const f of ['flow', 'after', 'when']) expect(Object.hasOwn(doc.edges.s2, f)).toBe(false);
  });
  it('still rejects clearing flow on a step', () => {
    expect(() => applyOps(g(step('s1')), [{ op: 'updateEdge', id: 's1', set: { flow: null } }], 'user')).toThrow();
  });
});

describe('flow validation', () => {
  it('errors on flow fields of a non-flow edge', () => {
    const doc = g({ id: 'x', from: 'a', to: 'b', kind: 'calls', when: 'paid' });
    expect(validateDoc(doc).some((i) => i.level === 'error' && i.elementId === 'x')).toBe(true);
    expect(() => applyOps(g(), [{ op: 'addEdge', edge: { id: 'x', from: 'a', to: 'b', kind: 'calls', after: 'q' } }], 'user')).toThrow();
  });
  it('errors on a flow edge without flow', () => {
    expect(validateDoc(g(step('s', { flow: undefined }))).some((i) => i.level === 'error')).toBe(true);
    expect(validateDoc(g(step('s', { flow: '  ' }))).some((i) => i.level === 'error')).toBe(true);
  });
  it('errors on a flow edge in the architecture map', () => {
    const m = mkMap([{ id: 'x', kind: 'layer', name: 'X' }, { id: 'y', kind: 'layer', name: 'Y' }],
      [{ id: 's', from: 'x', to: 'y', kind: 'flow', flow: 'f' }]);
    expect(validateDoc(m).some((i) => i.level === 'error' && i.elementId === 's')).toBe(true);
  });
  it('warns on dangling, wrong-kind, other-flow and cyclic after', () => {
    const doc = g(
      step('s1', { after: 'nope' }),
      { id: 'r', from: 'a', to: 'b', kind: 'calls' },
      step('s2', { after: 'r' }),
      step('o', { flow: 'other' }),
      step('s3', { after: 'o' }),
      step('c1', { after: 'c2' }), step('c2', { after: 'c1' }),
    );
    const issues = validateDoc(doc);
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
    const warned = new Set(issues.filter((i) => i.level === 'warning').map((i) => i.elementId));
    expect([...warned].sort()).toEqual(['c1', 'c2', 's1', 's2', 's3']);
  });
});

describe('flowSteps numbering', () => {
  it('chain + fork: 1, 2, 3a, 3b, 4a', () => {
    const doc = g(step('s1'), step('s2', { after: 's1' }), step('s3a', { after: 's2' }), step('s3b', { after: 's2' }), step('s4', { after: 's3a' }));
    expect(numbers(doc)).toEqual([['s1', '1'], ['s2', '2'], ['s3a', '3a'], ['s4', '4a'], ['s3b', '3b']]);
  });
  it('nested fork: 5aa, 5ab', () => {
    const doc = g(step('s1'), step('s2', { after: 's1' }), step('s3a', { after: 's2' }), step('s3b', { after: 's2' }),
      step('s4', { after: 's3a' }), step('s5a', { after: 's4' }), step('s5b', { after: 's4' }));
    const n = Object.fromEntries(numbers(doc));
    expect(n).toMatchObject({ s4: '4a', s5a: '5aa', s5b: '5ab' });
  });
  it('two first steps: 1a, 1b; ordered by id regardless of insertion', () => {
    const doc = g(step('s2'), step('s1'));
    expect(numbers(doc)).toEqual([['s1', '1a'], ['s2', '1b']]);
  });
  it('dangling or cyclic after counts as a first step; depth is reported', () => {
    expect(numbers(g(step('s1', { after: 'gone' })))).toEqual([['s1', '1']]);
    const cyc = g(step('c1', { after: 'c2' }), step('c2', { after: 'c1' }));
    expect(numbers(cyc)).toEqual([['c1', '1a'], ['c2', '1b']]);
    const doc = g(step('s1'), step('s2', { after: 's1' }));
    expect(flowSteps(doc)[0].steps.map((s) => s.depth)).toEqual([1, 2]);
  });
  it('flows sorted by name', () => {
    expect(flowSteps(g(step('s1', { flow: 'b' }), step('s2', { flow: 'a' }))).map((f) => f.name)).toEqual(['a', 'b']);
  });
});

describe('nextAfter / removeStepOps', () => {
  it('nextAfter picks the latest step ending at the node', () => {
    const doc = g(step('s1'), step('s2'));
    doc.edges.s1.updatedRev = 5; doc.edges.s2.updatedRev = 3;
    expect(nextAfter(doc, 'checkout', 'b')).toBe('s1');
    expect(nextAfter(doc, 'checkout', 'a')).toBeUndefined();
    expect(nextAfter(doc, 'other', 'b')).toBeUndefined();
  });
  it('removeStepOps re-links followers', () => {
    const doc = g(step('s1'), step('s2', { after: 's1' }), step('s3', { after: 's2' }), step('s4', { after: 's2' }));
    const ops = removeStepOps(doc, 's2');
    expect(ops).toEqual([
      { op: 'updateEdge', id: 's3', set: { after: 's1' } },
      { op: 'updateEdge', id: 's4', set: { after: 's1' } },
      { op: 'removeEdge', id: 's2' },
    ]);
    const out = applyOps(doc, ops, 'user').doc;
    expect(out.edges.s3.after).toBe('s1');
    const first = removeStepOps(doc, 's1');
    expect(first[0]).toEqual({ op: 'updateEdge', id: 's2', set: { after: null } });
    expect(applyOps(doc, first, 'user').doc.edges.s2.after).toBeUndefined();
  });
});

describe('more edge cases', () => {
  it('after naming another flow\'s step numbers as a first step', () => {
    const doc = g(step('o', { flow: 'other' }), step('s1', { after: 'o' }));
    expect(numbers(doc)).toEqual([['s1', '1']]);
  });
  it('removeStepOps on a first step with a fork under it', () => {
    const doc = g(step('s1'), step('s2a', { after: 's1' }), step('s2b', { after: 's1' }));
    const ops = removeStepOps(doc, 's1');
    const out = applyOps(doc, ops, 'user').doc;
    expect(numbers(out)).toEqual([['s2a', '1a'], ['s2b', '1b']]);
  });
  it('removeStepOps nulls after for cycle and dangling cases', () => {
    const cyc = g(step('A', { after: 'B' }), step('B', { after: 'A' }));
    expect(removeStepOps(cyc, 'A')).toEqual([{ op: 'updateEdge', id: 'B', set: { after: null } }, { op: 'removeEdge', id: 'A' }]);
    const dang = g(step('A', { after: 'gone' }), step('B', { after: 'A' }));
    expect(removeStepOps(dang, 'A')[0]).toEqual({ op: 'updateEdge', id: 'B', set: { after: null } });
  });
  it('nextAfter tie on updatedRev picks the higher id', () => {
    const doc = g(step('s1'), step('s2'));
    expect(nextAfter(doc, 'checkout', 'b')).toBe('s2');
  });
});

describe('relinkStepsOps (steps cascaded away with a deleted class)', () => {
  it('re-links each surviving follower to the nearest surviving earlier step, through chains of removed steps', () => {
    const doc = g(step('s1'), step('s2', { after: 's1' }), step('s3', { after: 's2' }), step('s4', { after: 's3' }), step('s5', { after: 's2' }));
    expect(relinkStepsOps(doc, new Set(['s2', 's3']))).toEqual([
      { op: 'updateEdge', id: 's4', set: { after: 's1' } },
      { op: 'updateEdge', id: 's5', set: { after: 's1' } },
    ]);
  });
  it('a follower of a removed first step becomes a first step; cycles never relink to the follower itself', () => {
    expect(relinkStepsOps(g(step('s1'), step('s2', { after: 's1' })), new Set(['s1']))).toEqual([{ op: 'updateEdge', id: 's2', set: { after: null } }]);
    const cyc = g(step('x', { after: 'y' }), step('y', { after: 'x' }));
    expect(relinkStepsOps(cyc, new Set(['x']))).toEqual([{ op: 'updateEdge', id: 'y', set: { after: null } }]);
  });
  it('agrees with removeStepOps for a single step', () => {
    const doc = g(step('s1'), step('s2', { after: 's1' }), step('s3', { after: 's2' }));
    expect([...relinkStepsOps(doc, new Set(['s2'])), { op: 'removeEdge', id: 's2' }]).toEqual(removeStepOps(doc, 's2'));
  });
});

describe('outline Flows section', () => {
  it('lists steps with names, when and label', () => {
    const doc = g(step('s1', { label: 'place' }), step('s2', { after: 's1', when: 'paid', label: 'charge card' }), step('s3', { after: 's1', from: 'b', to: 'c' }));
    const out = renderOutline({ graph: doc });
    // each line ends with the step id so an agent can name it in a later step's after
    expect(out).toContain('Flows:\n  checkout\n    1 Order → StripeGateway: place (s1)\n    2a [paid] Order → StripeGateway: charge card (s2)\n    2b StripeGateway → Mailer (s3)');
  });
  it('uses map node names for arch: endpoints when the map is given, else raw id', () => {
    const map = mkMap([{ id: 'infra', kind: 'layer', name: 'Infrastructure' }]);
    const doc = g(step('s1', { to: 'arch:infra' }));
    expect(renderOutline({ graph: doc, map })).toContain('Order → Infrastructure');
    expect(renderOutline({ graph: doc })).toContain('Order → arch:infra');
  });
  it('does not list flow edges under Edges', () => {
    const only = renderOutline({ graph: g(step('s1')) });
    expect(only).not.toContain('Edges:');
    expect(only).not.toContain('-flow->');
    const mixed = renderOutline({ graph: g(step('s1'), { id: 'r', from: 'a', to: 'c', kind: 'calls' }) });
    expect(mixed).toContain('Edges:\n  a -calls-> c');
    expect(mixed).not.toContain('-flow->');
  });
  it('has no Flows section without flow edges', () => {
    expect(renderOutline({ graph: g() })).not.toContain('Flows');
  });
});

describe('flow cases', () => {
  const cases = (doc: ReturnType<typeof g>, flow = 'checkout') => flowSteps(doc).find((f) => f.name === flow)!.cases;

  it('a flow without forks is one case named after the flow', () => {
    expect(cases(g(step('s1'), step('s2', { after: 's1' })))).toEqual([{ id: 's2', name: 'checkout', stepIds: ['s1', 's2'] }]);
  });

  it('every root-to-leaf path is a case, named by the whens of its forks, in reading order', () => {
    const doc = g(
      step('s1'),
      step('s2a', { after: 's1', when: 'paid' }), step('s2b', { after: 's1', when: 'declined' }),
      step('s3a', { after: 's2a', when: 'in stock' }), step('s3b', { after: 's2a', when: 'backorder' }),
      step('s4', { after: 's3a' }),
    );
    expect(cases(doc)).toEqual([
      { id: 's4', name: 'paid › in stock', stepIds: ['s1', 's2a', 's3a', 's4'] },
      { id: 's3b', name: 'paid › backorder', stepIds: ['s1', 's2a', 's3b'] },
      { id: 's2b', name: 'declined', stepIds: ['s1', 's2b'] },
    ]);
  });

  it('a fork step without when is named by its number', () => {
    const doc = g(step('s1'), step('s2a', { after: 's1', when: 'paid' }), step('s2b', { after: 's1' }));
    expect(cases(doc).map((c) => c.name)).toEqual(['paid', '2b']);
  });

  it('several first steps each start a case', () => {
    const doc = g(step('s1', { when: 'web' }), step('s2', { when: 'app' }));
    expect(cases(doc).map((c) => [c.id, c.name])).toEqual([['s1', 'web'], ['s2', 'app']]);
  });
});

describe('flow cases in validation and outline', () => {
  const forked = () => g(step('s1'), step('s2a', { after: 's1', when: 'paid' }), step('s2b', { after: 's1' }), step('s3', { after: 's2a' }));

  it('warns on a fork step without when, not on named ones or plain steps', () => {
    const msgs = validateDoc(forked()).filter((i) => i.level === 'warning').map((i) => i.message);
    expect(msgs).toEqual([`flow step 's2b' forks without 'when': name the case it starts`]);
  });

  it('lists the cases of a forked flow, and none for a straight one', () => {
    const text = renderOutline({ graph: forked(), map: mkMap([]) });
    expect(text).toContain('    Cases:');
    expect(text).toContain('      Case "paid": 1 s1 → 2 s2a → 3 s3');
    expect(text).toContain('      Case "2b": 1 s1 → 2 s2b');
    expect(renderOutline({ graph: g(step('s1'), step('s2', { after: 's1' })), map: mkMap([]) })).not.toContain('Cases:');
  });
});

describe('flow joins', () => {
  const info = (doc: ReturnType<typeof g>) => flowSteps(doc).find((f) => f.name === 'checkout')!;
  const forkJoin = () => g(
    step('s1'),
    step('s2a', { after: 's1', when: 'paid' }), step('s2b', { after: 's1', when: 'invoice' }),
    step('s3b', { after: 's2b' }),
    step('s4', { after: ['s2a', 's3b'] }), step('s5', { after: 's4' }),
  );

  it('numbers a join once, after its last path, one deeper than its deepest parent, with shared letters', () => {
    expect(numbers(forkJoin())).toEqual([['s1', '1'], ['s2a', '2a'], ['s2b', '2b'], ['s3b', '3b'], ['s4', '4'], ['s5', '5']]);
  });

  it('cases run through the join; their numbers are path positions', () => {
    expect(info(forkJoin()).cases).toEqual([
      { id: 's5~s2a', name: 'paid', stepIds: ['s1', 's2a', 's4', 's5'] },
      { id: 's5~s2b', name: 'invoice', stepIds: ['s1', 's2b', 's3b', 's4', 's5'] },
    ]);
    const text = renderOutline({ graph: forkJoin(), map: mkMap([]) });
    expect(text).toContain('Case "invoice": 1 s1 → 2 s2b → 3 s3b → 4 s4 → 5 s5');
  });

  it('stores one after as a string and drops duplicates', () => {
    const { doc } = applyOps(g(step('s1')), [{ op: 'addEdge', edge: step('s2', { after: ['s1', 's1'] }) }], 'user');
    expect(doc.edges.s2.after).toBe('s1');
    const set = applyOps(forkJoin(), [{ op: 'updateEdge', id: 's5', set: { after: ['s4', 's2a', 's4'] } }], 'user').doc;
    expect(set.edges.s5.after).toEqual(['s4', 's2a']);
  });

  it('ignores a missing id in a join and survives a cycle through a join', () => {
    const doc = g(step('s1'), step('s2', { after: ['s1', 'nope'] }), step('s3', { after: ['s2', 's4'] }), step('s4', { after: 's3' }));
    const warns = validateDoc(doc).filter((i) => i.level === 'warning').map((i) => i.message);
    expect(warns).toContain(`flow step 's2' has 'after' that names missing step 'nope'; treated as a first step`);
    expect(warns.some((m) => m.includes("'s3' is part of an 'after' cycle"))).toBe(true);
    expect(info(doc).steps.map((s) => s.edge.id).sort()).toEqual(['s1', 's2', 's3', 's4']);
  });

  it('removing a step relinks its followers to every step it followed', () => {
    const ops = removeStepOps(forkJoin(), 's4');
    expect(ops).toContainEqual({ op: 'updateEdge', id: 's5', set: { after: ['s2a', 's3b'] } });
    const doc = applyOps(forkJoin(), removeStepOps(forkJoin(), 's2a'), 'user').doc;
    expect(doc.edges.s4.after).toEqual(['s1', 's3b']);
  });
});
