import { useState } from 'react';
import { progress } from '@altum/core';
import type { BranchGraph, Violation } from '@altum/core';

export function Header({ graph, chatTitles, violations, online, busy, onToggleState }: {
  graph: BranchGraph; chatTitles: string[]; violations: Violation[]; online: boolean; busy: boolean;
  onToggleState: () => void;
}) {
  const [showViolations, setShowViolations] = useState(false);
  const p = progress(graph);
  const pct = p.total === 0 ? 0 : Math.round((p.done / p.total) * 100);
  return (
    <header className="graph-header">
      <div className="graph-header-main">
        <h1>{graph.branch}</h1>
        <span className="graph-base">base {graph.baseBranch}</span>
        <span className="graph-rev">rev {graph.revision}</span>
        <span className="graph-progress">
          <progress value={p.done} max={Math.max(p.total, 1)} aria-label="Progress" title={`${pct}%`} />
          <span>{p.done}/{p.total} done</span>
        </span>
        <span className={`live-indicator ${online ? 'live' : 'offline'}`}>{online ? 'live' : 'offline'}</span>
        {violations.length > 0 && (
          <button type="button" className="violations-toggle" aria-expanded={showViolations} onClick={() => setShowViolations((v) => !v)}>
            {violations.length} {violations.length === 1 ? 'violation' : 'violations'}
          </button>
        )}
        <button type="button" disabled={busy} onClick={onToggleState}>
          {graph.state === 'active' ? 'Archive' : 'Activate'}
        </button>
      </div>
      {chatTitles.length > 0 && <div className="graph-chats">Chats: {chatTitles.join(', ')}</div>}
      {showViolations && violations.length > 0 && (
        <ul className="violation-list">
          {violations.map((v) => <li key={`${v.edgeId}:${v.ruleOwner}`}>{v.message}</li>)}
        </ul>
      )}
    </header>
  );
}
