// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { architecturePath, graphPath } from '../src/routes';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';
import { render, screen, cleanup } from '@testing-library/react';

afterEach(cleanup);

describe('routes', () => {
  it('encodes the branch in graph paths', () => {
    expect(graphPath('demo-1a2b3c', 'feat/orders')).toBe('/project/demo-1a2b3c/branch/feat%2Forders');
  });
  it('builds architecture paths', () => {
    expect(architecturePath('demo-1a2b3c')).toBe('/project/demo-1a2b3c/architecture');
  });
  it('a branch containing % round-trips through the route builder and router params (decoded once)', () => {
    cleanup();
    const Probe = () => <span data-testid="b">{useParams().branch}</span>;
    for (const branch of ['feat/a%b', 'feat/100%25']) {
      render(
        <MemoryRouter initialEntries={[graphPath('p', branch)]}>
          <Routes><Route path="/project/:projectId/branch/:branch" element={<Probe />} /></Routes>
        </MemoryRouter>,
      );
      expect(screen.getByTestId('b').textContent).toBe(branch);
      cleanup();
    }
  });
});
