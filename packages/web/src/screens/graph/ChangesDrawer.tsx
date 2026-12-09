import { useState } from 'react';
import type { ChangeRecord, Doc, DocType } from '@altum/core';
import { api } from '../../api';
import { describeEntry } from '../../model/changes';

/** Unseen changes by others for a doc (graph or architecture map); "Mark seen" is the only thing that advances the seen marker. */
export function ChangesDrawer({ docType, id, revision, unseen, doc, onSelect, beforeSeen, onSeen, onClose }: {
  docType: DocType; id: string; revision: number; unseen: ChangeRecord[]; doc: Doc;
  onSelect: (elementId: string, target: 'node' | 'edge') => void;
  /** Awaited before the seen marker is sent (the graph screen pins its open boxes here). */
  beforeSeen?: () => Promise<void>;
  /** Called after the server accepted the seen marker (the screen reloads so `unseen` empties). */
  onSeen: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = [...unseen].sort((a, b) => b.revision - a.revision).flatMap((r) => r.changes.map((c) => ({ r, c })));

  const markSeen = async () => {
    setBusy(true);
    setError(null);
    try {
      await beforeSeen?.();
      await api.seen(docType, id, revision);
      onSeen();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="drawer changes-drawer" aria-label="Changes">
      <div className="drawer-head">
        <strong>Changes since you last looked</strong>
        <button type="button" onClick={onClose}>Close</button>
      </div>
      <div className="drawer-actions">
        <button type="button" disabled={busy || rows.length === 0} onClick={() => { void markSeen(); }}>Mark seen</button>
      </div>
      {error !== null && <p className="error" role="alert">{error}</p>}
      {rows.length === 0 ? <p className="drawer-empty">Nothing new.</p> : (
        <ul className="drawer-list">
          {rows.map(({ r, c }) => {
            const d = describeEntry(c, doc);
            return (
              <li key={`${r.revision}:${c.target}:${c.id}`}>
                <button type="button" className="drawer-row" disabled={c.action === 'remove'} onClick={() => onSelect(c.id, c.target)}>
                  <span className="drawer-row-meta">{r.actor} · rev {r.revision} · {c.action}</span>
                  <span className="drawer-row-name">{d.name}</span>
                  {c.fields.length > 0 && <span className="drawer-row-fields">{c.fields.join(', ')}</span>}
                  {d.values.map(([f, v]) => <span key={f} className="drawer-row-value">{f}: {v}</span>)}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
