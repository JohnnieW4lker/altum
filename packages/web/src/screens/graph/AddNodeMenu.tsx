import { useState, type FormEvent } from 'react';
import type { NodeKind } from '@altum/core';

export function AddNodeMenu({ kinds, defaultKind, parentLabel, onSubmit, onCancel }: {
  kinds: readonly NodeKind[]; defaultKind: NodeKind; parentLabel?: string;
  onSubmit: (kind: NodeKind, name: string) => void; onCancel: () => void;
}) {
  const [kind, setKind] = useState<NodeKind>(defaultKind);
  const [name, setName] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() !== '') onSubmit(kind, name.trim());
  };
  return (
    <div className="dialog-backdrop">
      <form
        role="dialog" aria-modal="true" aria-label="Add node" className="dialog" onSubmit={submit}
        onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
      >
        {parentLabel !== undefined && <p>Inside {parentLabel}</p>}
        <label>
          Kind
          <select value={kind} onChange={(e) => setKind(e.target.value as NodeKind)}>
            {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
        <label>
          Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="dialog-actions">
          <button type="submit" disabled={name.trim() === ''}>Add</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
