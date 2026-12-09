import { useEffect, useRef, useState } from 'react';

/** Glob list of an element. Commits the whole cleaned list on blur / remove; a failed commit keeps the draft. */
export function PathsEditor({ paths, onChange }: { paths: string[]; onChange: (paths: string[]) => Promise<unknown> | void }) {
  const [rows, setRows] = useState<string[]>(paths);
  const [dirty, setDirty] = useState(false);
  const [failed, setFailed] = useState(false);
  const inflight = useRef(false);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const pathsRef = useRef(paths);
  pathsRef.current = paths;
  const sig = JSON.stringify(paths);
  useEffect(() => { if (!dirty && !failed) setRows(paths); }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps

  const clean = (r: string[]) => r.map((s) => s.trim()).filter((s) => s !== '');
  const commit = async () => {
    if (inflight.current) return; // the loop re-checks the rows once the request settles
    inflight.current = true;
    try {
      for (;;) {
        const snap = rowsRef.current;
        const next = clean(snap);
        if (JSON.stringify(next) === JSON.stringify(pathsRef.current)) { setDirty(false); setFailed(false); return; }
        let ok = false;
        try { const r = await onChange(next); ok = r !== false && r !== null; } catch { ok = false; }
        if (!ok) { setFailed(true); return; }
        if (JSON.stringify(rowsRef.current) === JSON.stringify(snap)) { setDirty(false); setFailed(false); return; }
      }
    } finally {
      inflight.current = false;
    }
  };

  const set = (i: number, v: string) => { setDirty(true); setRows((r) => r.map((x, j) => (j === i ? v : x))); };
  const remove = (i: number) => {
    const next = rows.filter((_, j) => j !== i);
    rowsRef.current = next;
    setRows(next);
    setDirty(true);
    void commit();
  };
  return (
    <fieldset className="sp-paths">
      <legend>Paths{failed && <span className="not-saved"> not saved</span>}</legend>
      {rows.map((p, i) => (
        <div key={i} className="sp-row">
          <input
            aria-label={`Path ${i + 1}`} placeholder="src/**" value={p}
            onChange={(e) => set(i, e.target.value)} onBlur={() => { void commit(); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void commit(); } }}
          />
          <button type="button" aria-label={`Remove path ${i + 1}`} onClick={() => remove(i)}>×</button>
        </div>
      ))}
      <button type="button" onClick={() => { setDirty(true); setRows((r) => [...r, '']); }}>Add path</button>
    </fieldset>
  );
}
