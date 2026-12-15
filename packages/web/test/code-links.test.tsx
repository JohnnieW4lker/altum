// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkGraph } from '../../core/test/helpers';

const h = vi.hoisted(() => ({ repo: vi.fn(), codeSnippet: vi.fn() }));
vi.mock('../src/api', async (orig) => ({ ...(await orig<typeof import('../src/api')>()), api: { repo: h.repo, codeSnippet: h.codeSnippet } }));

import { CodeLinks, editorUrl, githubUrl, refPath } from '../src/screens/graph/CodeLinks';
import { DriftDrawer, driftCount, driftMarks } from '../src/screens/graph/DriftDrawer';

beforeEach(() => { localStorage.clear(); h.repo.mockReset(); h.codeSnippet.mockReset(); });
afterEach(cleanup);

describe('code link helpers', () => {
  it('splits a code ref into path and line', () => {
    expect(refPath('src/a.ts:12')).toEqual({ path: 'src/a.ts', line: 12 });
    expect(refPath('src/a.ts#Svc.run')).toEqual({ path: 'src/a.ts' });
  });
  it('builds editor and GitHub links', () => {
    expect(editorUrl('vscode', '/repo/src/a b.ts', 4)).toBe('vscode://file/repo/src/a%20b.ts:4');
    expect(editorUrl('phpstorm', '/repo/a.php', 9)).toBe('phpstorm://open?file=%2Frepo%2Fa.php&line=9');
    expect(githubUrl({ url: 'https://github.com/acme/shop', branch: 'feat/x' }, 'src/a.ts', 3))
      .toBe('https://github.com/acme/shop/blob/feat/x/src/a.ts#L3');
  });
});

describe('CodeLinks', () => {
  it('links to the symbol line in the editor and on GitHub, remembers the editor, and previews the code', async () => {
    h.repo.mockResolvedValue({ root: '/repo', github: { url: 'https://github.com/acme/shop', branch: 'feat/x' } });
    h.codeSnippet.mockResolvedValue({ path: 'src/a.ts', exists: true, focusLine: 3, startLine: 1, lines: ['a', 'b', 'class Svc {}'], totalLines: 3 });
    render(<CodeLinks graphId="g1" codeRef="src/a.ts#Svc" />);
    expect((await screen.findByText('Open in VS Code')).getAttribute('href')).toBe('vscode://file/repo/src/a.ts:3');
    expect(screen.getByText('Open on GitHub').getAttribute('href')).toBe('https://github.com/acme/shop/blob/feat/x/src/a.ts#L3');
    fireEvent.change(screen.getByLabelText('Editor'), { target: { value: 'cursor' } });
    expect(screen.getByText('Open in Cursor').getAttribute('href')).toBe('cursor://file/repo/src/a.ts:3');
    expect(localStorage.getItem('altum.editor')).toBe('cursor');
    fireEvent.click(screen.getByRole('button', { name: 'Show code' }));
    expect(screen.getByLabelText('Code of src/a.ts').textContent).toContain('class Svc {}');
  });

  it('says when the file is gone or changed after done', async () => {
    h.repo.mockResolvedValue({ root: '/repo' });
    h.codeSnippet.mockResolvedValue({ path: 'src/gone.ts', exists: false, startLine: 1, lines: [], totalLines: 0 });
    render(<CodeLinks graphId="g1" codeRef="src/gone.ts" drift="stale" />);
    expect(await screen.findByText('src/gone.ts does not exist on this branch.')).toBeTruthy();
    expect(screen.getByText(/changed after this was marked done/)).toBeTruthy();
    expect(screen.queryByText('Open on GitHub')).toBeNull();
  });
});

describe('DriftDrawer', () => {
  const drift = {
    missing: [{ nodeId: 'gone', path: 'src/gone.ts' }],
    stale: [{ nodeId: 'svc', path: 'src/svc.ts', changedAt: '', nodeAt: '' }],
    uncovered: ['src/other.ts'],
  };
  it('counts, marks and lists drift; picking a node selects it', () => {
    expect(driftCount(drift)).toBe(3);
    expect([...driftMarks(drift)]).toEqual([['svc', 'stale'], ['gone', 'missing']]);
    const onSelect = vi.fn();
    const g = mkGraph([{ id: 'svc', kind: 'class', name: 'Svc' }], []);
    render(<DriftDrawer drift={drift} graph={g} onSelect={onSelect} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Svc/ }));
    expect(onSelect).toHaveBeenCalledWith('svc');
    expect(screen.getByText('src/other.ts')).toBeTruthy();
    expect(screen.getByText('Not in the design')).toBeTruthy();
  });
});
