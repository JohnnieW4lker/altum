import { useEffect, useState } from 'react';
import { api, type CodeSnippet, type RepoInfo } from '../../api';

/** Editors a codeRef can open in, by URL scheme. */
export const EDITORS = [
  { id: 'vscode', name: 'VS Code' },
  { id: 'cursor', name: 'Cursor' },
  { id: 'phpstorm', name: 'PhpStorm' },
  { id: 'idea', name: 'IntelliJ IDEA' },
] as const;
export type EditorId = typeof EDITORS[number]['id'];

const EDITOR_KEY = 'altum.editor';
export function loadEditor(): EditorId {
  try {
    const v = globalThis.localStorage?.getItem(EDITOR_KEY);
    return EDITORS.some((e) => e.id === v) ? (v as EditorId) : 'vscode';
  } catch { return 'vscode'; }
}
function saveEditor(id: EditorId): void {
  try { globalThis.localStorage?.setItem(EDITOR_KEY, id); } catch { /* storage off */ }
}

/** The codeRef's file part, without `:line` or `#symbol`. */
export function refPath(ref: string): { path: string; line?: number } {
  const text = ref.trim();
  const hash = text.indexOf('#');
  if (hash >= 0) return { path: text.slice(0, hash).trim() };
  const m = /^(.*?):(\d+)(?::\d+)?$/.exec(text);
  return m ? { path: m[1], line: Number(m[2]) } : { path: text };
}

/** A link that opens `file` (absolute) at `line` in the editor. */
export function editorUrl(editor: EditorId, file: string, line?: number): string {
  const abs = file.split('/').map(encodeURIComponent).join('/');
  switch (editor) {
    case 'vscode': return `vscode://file${abs}${line !== undefined ? `:${line}` : ''}`;
    case 'cursor': return `cursor://file${abs}${line !== undefined ? `:${line}` : ''}`;
    case 'phpstorm':
    case 'idea': return `${editor}://open?file=${encodeURIComponent(file)}${line !== undefined ? `&line=${line}` : ''}`;
  }
}

/** The file on GitHub at the graph's branch, at `line`. */
export function githubUrl(repo: NonNullable<RepoInfo['github']>, path: string, line?: number): string {
  const seg = (s: string) => s.split('/').map(encodeURIComponent).join('/');
  return `${repo.url}/blob/${seg(repo.branch)}/${seg(path.replace(/^\.\//, ''))}${line !== undefined ? `#L${line}` : ''}`;
}

const repoCache = new Map<string, Promise<RepoInfo>>();
const repoOf = (gid: string): Promise<RepoInfo> => {
  let p = repoCache.get(gid);
  if (p === undefined) { p = api.repo(gid); repoCache.set(gid, p); p.catch(() => repoCache.delete(gid)); }
  return p;
};

/**
 * Under a node's code ref: open the file in the editor or on GitHub, and a preview of the code around the line or
 * symbol. `drift` says when the file is gone or changed after the node was marked done.
 */
export function CodeLinks({ graphId, codeRef, drift }: { graphId: string; codeRef: string; drift?: 'stale' | 'missing' }) {
  const [repo, setRepo] = useState<RepoInfo | null>(null);
  const [code, setCode] = useState<CodeSnippet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [editor, setEditor] = useState<EditorId>(loadEditor);
  useEffect(() => {
    let live = true;
    setCode(null); setError(null);
    repoOf(graphId).then((r) => { if (live) setRepo(r); }, () => {});
    api.codeSnippet(graphId, codeRef).then((c) => { if (live) setCode(c); }, (e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [graphId, codeRef]);
  const { path, line: refLine } = refPath(codeRef);
  const line = code?.focusLine ?? refLine;
  const gone = drift === 'missing' || code?.exists === false;
  return (
    <div className="code-links">
      {drift === 'stale' && <p className="code-drift" role="note">The code changed after this was marked done: check the description still matches.</p>}
      {gone && <p className="code-drift" role="note">{path} does not exist on this branch.</p>}
      {error !== null && <p className="code-drift" role="note">{error}</p>}
      {!gone && error === null && (
        <div className="code-links-row">
          {repo !== null && (
            <a href={editorUrl(editor, `${repo.root.replace(/\/$/, '')}/${path.replace(/^\.\//, '')}`, line)}>Open in {EDITORS.find((e) => e.id === editor)!.name}</a>
          )}
          <select
            aria-label="Editor" value={editor} title="Which editor the link opens"
            onChange={(ev) => { const v = ev.target.value as EditorId; setEditor(v); saveEditor(v); }}
          >
            {EDITORS.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          {repo?.github !== undefined && <a href={githubUrl(repo.github, path, line)} target="_blank" rel="noreferrer">Open on GitHub</a>}
          {code !== null && code.lines.length > 0 && (
            <button type="button" className="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'Hide code' : 'Show code'}</button>
          )}
        </div>
      )}
      {open && code !== null && code.lines.length > 0 && (
        <pre className="code-preview" aria-label={`Code of ${path}`}>
          {code.lines.map((l, i) => {
            const n = code.startLine + i;
            return <div key={n} className={n === code.focusLine ? 'code-focus' : undefined}><span className="code-ln">{n}</span>{l}{'\n'}</div>;
          })}
        </pre>
      )}
    </div>
  );
}
