import type { ChildMode } from '../../api';

export function DeleteDialog({ name, childCount, onChoose, onCancel }: {
  name: string; childCount: number; onChoose: (mode: ChildMode) => void; onCancel: () => void;
}) {
  return (
    <div className="dialog-backdrop">
      <div
        role="dialog" aria-modal="true" aria-label="Delete node" className="dialog"
        onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
      >
        <p>{name} has {childCount} {childCount === 1 ? 'child' : 'children'}. What should happen to them?</p>
        <div className="dialog-actions">
          <button type="button" onClick={() => onChoose('cascade')}>Delete children too</button>
          <button type="button" onClick={() => onChoose('reparent')}>Move children up</button>
          <button type="button" autoFocus onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
