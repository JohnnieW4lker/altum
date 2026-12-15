import { useMemo, useState } from 'react';
import { CLASS_KINDS, type NodeKind } from '@altum/core';
import { FLOW_COLORS, type CanvasModel } from '../../model/canvas';
import { legendCounts, type HiddenSet } from '../../model/filter';
import { KindIcon } from '../../ui/KindIcon';

/**
 * Legend and filter: what the cards and lines mean, with a checkbox per class-level kind (and, in flow mode, per
 * role) to hide it. `model` is the unfiltered model, so hidden kinds keep their counts.
 */
export function Legend({ model, hidden, onToggle, emptyArch }: {
  model: CanvasModel; hidden: HiddenSet; onToggle: (key: string) => void;
  /** Architecture elements with nothing of this branch inside: hidden unless shown here. */
  emptyArch?: { shown: boolean; count: number; onToggle: () => void };
}) {
  const [open, setOpen] = useState(false);
  const { kinds, roles } = useMemo(() => legendCounts(model), [model]);
  const flows = model.mode === 'flows';
  const shownKinds = CLASS_KINDS.filter((k) => kinds.has(k) || hidden.has(k));
  const rowKeys = [...shownKinds, ...(flows ? ['role:main', 'role:helper'] : [])];
  const hiddenCount = rowKeys.filter((k) => hidden.has(k)).length;
  const row = (key: string, icon: React.ReactNode, text: string, count: number) => (
    <label key={key} className="legend-row">
      <input type="checkbox" checked={!hidden.has(key)} onChange={() => onToggle(key)} aria-label={`Show ${text}`} />
      {icon}<span className="legend-text">{text}</span><span className="legend-count">{count}</span>
    </label>
  );
  return (
    <div className="legend" onKeyDown={(ev) => { if (ev.key === 'Escape') setOpen(false); }}>
      <button type="button" aria-expanded={open} aria-controls="canvas-legend" onClick={() => setOpen((o) => !o)} title="What the boxes and lines mean; hide kinds of classes">
        Legend{hiddenCount > 0 ? ` (${hiddenCount} hidden)` : ''}
      </button>
      {open && (
        <div id="canvas-legend" className="legend-panel" role="group" aria-label="Legend">
          <div className="legend-head">Show</div>
          {emptyArch !== undefined && emptyArch.count > 0 && (
            <label className="legend-row">
              <input type="checkbox" checked={emptyArch.shown} onChange={emptyArch.onToggle} aria-label="Show empty architecture" />
              <span className="legend-swatch legend-empty-arch" /><span className="legend-text">empty architecture</span>
              <span className="legend-count">{emptyArch.count}</span>
            </label>
          )}
          {shownKinds.length === 0 && <div className="legend-note">No classes yet.</div>}
          {shownKinds.map((k) => row(k, <KindIcon kind={k as NodeKind} />, k.replace('-', ' '), kinds.get(k) ?? 0))}
          {flows && (
            <>
              {row('role:main', <span className="legend-swatch legend-main" />, 'main classes (on a flow step)', roles.get('main') ?? 0)}
              {row('role:helper', <span className="legend-swatch legend-helper" />, 'helper classes (used by the flow)', roles.get('helper') ?? 0)}
              <div className="legend-head">Lines</div>
              {model.flows.map((f, i) => (
                <div key={f} className="legend-row">
                  <span className="legend-line" style={{ borderTopColor: FLOW_COLORS[i % FLOW_COLORS.length] }} />
                  <span className="legend-text">step of “{f}” (numbered, in order)</span>
                </div>
              ))}
              <div className="legend-row">
                <span className="legend-line legend-dotted" />
                <span className="legend-text">uses or implements (click a class to bring its lines forward)</span>
              </div>
            </>
          )}
          {!flows && (
            <>
              <div className="legend-head">Lines</div>
              <div className="legend-row"><span className="legend-line" /><span className="legend-text">relation (its kind is on the label)</span></div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
