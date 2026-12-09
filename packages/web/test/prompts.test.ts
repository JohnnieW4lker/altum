import { describe, expect, it } from 'vitest';
import { designPrompt, implementPrompt, mapPrompt, reviewPrompt } from '../src/model/prompts';

describe('prompts', () => {
  it('match the fixed texts', () => {
    expect(implementPrompt('feat/x', 'c1')).toBe('Use Altum: implement the design graph for branch feat/x (chat c1). Call graph_changes first to see my edits, then implement it and report progress with node_set_status.');
    expect(reviewPrompt('feat/x', 'c1')).toBe('Use Altum: I edited the design graph for branch feat/x. Read my changes with graph_get (chat c1) and update your proposal in words and in the graph.');
    expect(designPrompt('feat/x', 'c1')).toBe('Use Altum: design the change for branch feat/x as a graph (chat c1) and explain it in words.');
    expect(mapPrompt()).toContain('altum_map_architecture');
  });
});
