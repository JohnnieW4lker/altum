import { useState } from 'react';

export function RenameFlowDialog({ name, existing, onRename, onCancel }: {
  name: string; existing: string[]; onRename: (next: string) => void; onCancel: () => void;
}) {
  const [text, setText] = useState(name);
  const next = text.trim();
  const taken = next !== name && existing.includes(next);
  const ok = next !== '' && next !== name && !taken;
  return (
    <div className="dialog-backdrop">
      <form
        role="dialog" aria-modal="true" aria-label="Rename flow" className="dialog"
        onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
        onSubmit={(e) => { e.preventDefault(); if (ok) onRename(next); }}
      >
        <label>
          Flow name
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        {taken && <p className="error">A flow with this name exists</p>}
        <div className="dialog-actions">
          <button type="submit" disabled={!ok}>Rename</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

export function DeleteFlowDialog({ name, steps, onConfirm, onCancel }: {
  name: string; steps: number; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <div className="dialog-backdrop">
      <div
        role="dialog" aria-modal="true" aria-label="Delete flow" className="dialog"
        onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
      >
        <p>Delete the flow “{name}” and its {steps} {steps === 1 ? 'step' : 'steps'}? The classes stay.</p>
        <div className="dialog-actions">
          <button type="button" className="danger" onClick={onConfirm}>Delete flow</button>
          <button type="button" autoFocus onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
