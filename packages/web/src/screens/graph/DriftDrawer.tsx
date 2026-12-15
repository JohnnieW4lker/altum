import type { BranchGraph } from '@altum/core';
import type { Drift } from '../../api';

/** How many things drifted between the design and the code. */
export const driftCount = (d: Drift | null): number => (d === null ? 0 : d.missing.length + d.stale.length + d.uncovered.length);

/** Per node, how its code reference drifted (missing wins over stale). */
export function driftMarks(d: Drift | null): Map<string, 'stale' | 'missing'> {
  const out = new Map<string, 'stale' | 'missing'>();
  if (d === null) return out;
  for (const s of d.stale) out.set(s.nodeId, 'stale');
  for (const m of d.missing) out.set(m.nodeId, 'missing');
  return out;
}

/**
 * Design vs code: nodes whose file is gone, nodes marked done whose code changed later, and files this branch changed
 * that no node points at. Picking a node selects it.
 */
export function DriftDrawer({ drift, graph, onSelect, onClose }: {
  drift: Drift; graph: BranchGraph; onSelect: (nodeId: string) => void; onClose: () => void;
}) {
  const name = (id: string) => (Object.hasOwn(graph.nodes, id) ? graph.nodes[id].name : id);
  return (
    <aside className="drawer drift-drawer" aria-label="Design vs code">
      <div className="drawer-head">
        <strong>Design vs code</strong>
        <button type="button" onClick={onClose}>Close</button>
      </div>
      {driftCount(drift) === 0 && <p className="drawer-empty">The design matches the code.</p>}
      {drift.stale.length > 0 && (
        <section>
          <h3>Changed after marked done</h3>
          <ul className="drawer-list">
            {drift.stale.map((s) => (
              <li key={s.nodeId}>
                <button type="button" className="drawer-row" onClick={() => onSelect(s.nodeId)}>
                  <span className="drawer-row-name">{name(s.nodeId)}</span>
                  <span className="drawer-row-fields">{s.path}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {drift.missing.length > 0 && (
        <section>
          <h3>Code file missing</h3>
          <ul className="drawer-list">
            {drift.missing.map((m) => (
              <li key={m.nodeId}>
                <button type="button" className="drawer-row" onClick={() => onSelect(m.nodeId)}>
                  <span className="drawer-row-name">{name(m.nodeId)}</span>
                  <span className="drawer-row-fields">{m.path}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(drift.uncovered.length > 0 || drift.uncoveredError !== undefined) && (
        <section>
          <h3>Not in the design</h3>
          {drift.uncoveredError !== undefined && <p className="drawer-empty">{drift.uncoveredError}</p>}
          <ul className="drift-files">
            {drift.uncovered.map((f) => <li key={f}><code>{f}</code></li>)}
          </ul>
          {drift.uncovered.length > 0 && <p className="drawer-empty">Changed on this branch, but no node's code ref points here.</p>}
        </section>
      )}
    </aside>
  );
}
