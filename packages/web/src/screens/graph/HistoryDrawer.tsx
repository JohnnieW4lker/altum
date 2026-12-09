import { useEffect, useRef, useState } from 'react';
import type { ChangeRecord, Doc, DocType } from '@altum/core';
import { api } from '../../api';

export interface PastView { doc: Doc; diff: boolean }

/** Revision list for a doc. Selecting one loads it and reports it via `onView` so the screen can render it read-only. */
export function HistoryDrawer({ docType, id, current, onView, onClose }: {
  docType: DocType; id: string; current: Doc;
  onView: (v: PastView | null) => void; onClose: () => void;
}) {
  const [records, setRecords] = useState<ChangeRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rev, setRev] = useState<number | null>(null);
  const [past, setPast] = useState<Doc | null>(null);
  const [diff, setDiff] = useState(false);
  const latest = useRef(0);
  const diffRef = useRef(diff);
  diffRef.current = diff;

  // Drop any in-flight revision fetch when the drawer goes away, so a late response can't leave the canvas read-only.
  useEffect(() => () => { latest.current++; }, []);

  useEffect(() => {
    let live = true;
    setRecords(null);
    api.history(docType, id).then(
      (r) => { if (live) setRecords(r); },
      (e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { live = false; };
  }, [docType, id, current.revision]);

  const select = async (r: number) => {
    const n = ++latest.current;
    setRev(r);
    setError(null);
    try {
      const doc = await api.docAt(docType, id, r);
      if (latest.current !== n) return;
      setPast(doc);
      onView({ doc, diff: diffRef.current });
    } catch (e) {
      if (latest.current !== n) return;
      setRev(null);
      setPast(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const back = () => { latest.current++; setRev(null); setPast(null); setDiff(false); onView(null); };
  const toggleDiff = (on: boolean) => {
    setDiff(on);
    if (past !== null) onView({ doc: past, diff: on });
  };

  const sorted = records === null ? [] : [...records].sort((a, b) => b.revision - a.revision);
  return (
    <aside className="drawer history-drawer" aria-label="History">
      <div className="drawer-head">
        <strong>History</strong>
        <button type="button" onClick={onClose}>Close</button>
      </div>
      {rev !== null && past !== null && (
        <div className="read-only-banner" role="status">
          <span>Viewing revision {rev} — read-only</span>
          <label><input type="checkbox" checked={diff} onChange={(e) => toggleDiff(e.target.checked)} />Diff</label>
          <button type="button" onClick={back}>Back to current</button>
        </div>
      )}
      {error !== null && <p className="error" role="alert">{error}</p>}
      {records === null && error === null && <p className="drawer-empty">Loading…</p>}
      {records !== null && sorted.length === 0 && <p className="drawer-empty">No history yet.</p>}
      <ul className="drawer-list">
        {sorted.map((r) => (
          <li key={r.revision}>
            <button
              type="button" className={`drawer-row${r.revision === rev ? ' selected' : ''}`}
              aria-label={`Revision ${r.revision}`} aria-pressed={r.revision === rev} onClick={() => { void select(r.revision); }}
            >
              <span className="drawer-row-meta">rev {r.revision} · {r.actor}</span>
              <span className="drawer-row-name">{new Date(r.at).toLocaleString()}</span>
              <span className="drawer-row-fields">{r.changes.length} {r.changes.length === 1 ? 'element' : 'elements'}</span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
