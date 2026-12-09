import { useState } from 'react';
import { EDGE_KINDS, type EdgeKind } from '@altum/core';

export function EdgeKindPicker({ from, to, onPick, onCancel }: {
  from: string; to: string; onPick: (kind: EdgeKind) => void; onCancel: () => void;
}) {
  const [kind, setKind] = useState<EdgeKind>('depends-on');
  return (
    <div className="dialog-backdrop">
      <div
        role="dialog" aria-modal="true" aria-label="New edge" className="dialog"
        onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
      >
        <p>{from} → {to}</p>
        <label>
          Edge kind
          <select autoFocus value={kind} onChange={(e) => setKind(e.target.value as EdgeKind)}>
            {EDGE_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
        <div className="dialog-actions">
          <button type="button" onClick={() => onPick(kind)}>Add edge</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
