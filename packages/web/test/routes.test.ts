import { describe, expect, it } from 'vitest';
import { architecturePath, graphPath, parseBranch } from '../src/routes';

describe('routes', () => {
  it('encodes the branch in graph paths', () => {
    expect(graphPath('demo-1a2b3c', 'feat/orders')).toBe('/project/demo-1a2b3c/branch/feat%2Forders');
  });
  it('builds architecture paths', () => {
    expect(architecturePath('demo-1a2b3c')).toBe('/project/demo-1a2b3c/architecture');
  });
  it('parseBranch decodes an encoded param and is safe on raw input', () => {
    expect(parseBranch('feat%2Forders')).toBe('feat/orders');
    expect(parseBranch('main')).toBe('main');
    expect(parseBranch('100%')).toBe('100%');
  });
});
