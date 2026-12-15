import { useState } from 'react';
import { progress } from '@altum/core';
import type { BranchGraph, Violation } from '@altum/core';
import { implementPrompt, reviewPrompt } from '../../model/prompts';
import { CopyButton } from '../../ui/CopyButton';

export interface PromptChat { id: string; title: string }

export function Header({ graph, chatTitles, violations, online, busy, onToggleState, changeCount, onOpenChanges, onOpenHistory, driftCount = 0, onOpenDrift, promptChats }: {
  graph: BranchGraph; chatTitles: string[]; violations: Violation[]; online: boolean; busy: boolean;
  onToggleState: () => void;
  changeCount: number; onOpenChanges: () => void; onOpenHistory: () => void;
  /** How far design and code drifted apart; the badge opens the list. */
  driftCount?: number; onOpenDrift?: () => void;
  /** Chats of this graph, most recently updated first. */
  promptChats: PromptChat[];
}) {
  const [showViolations, setShowViolations] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const chatId = promptChats.find((c) => c.id === picked)?.id ?? promptChats[0]?.id ?? null;
  const p = progress(graph);
  const pct = p.total === 0 ? 0 : Math.round((p.done / p.total) * 100);
  return (
    <header className="graph-header">
      <div className="graph-header-main">
        <div className="graph-title">
          <h1 title={graph.branch}>{graph.branch}</h1>
          <span className="graph-base" title="Base branch">base {graph.baseBranch}</span>
          <span className="graph-rev">rev {graph.revision}</span>
        </div>
        <span className="graph-progress">
          <progress value={p.done} max={Math.max(p.total, 1)} aria-label="Progress" title={`${pct}%`} />
          <span>{p.done}/{p.total} done</span>
        </span>
        <span className={`live-indicator ${online ? 'live' : 'offline'}`}>{online ? 'live' : 'offline'}</span>
        <div className="graph-actions">
          {violations.length > 0 && (
            <button type="button" className="violations-toggle" aria-expanded={showViolations} onClick={() => setShowViolations((v) => !v)}>
              {violations.length} {violations.length === 1 ? 'violation' : 'violations'}
            </button>
          )}
          {changeCount > 0 && (
            <button type="button" className="changes-badge" onClick={onOpenChanges}>
              {changeCount} {changeCount === 1 ? 'change' : 'changes'}
            </button>
          )}
          {driftCount > 0 && onOpenDrift !== undefined && (
            <button type="button" className="drift-badge" title="Where the design and the code differ" onClick={onOpenDrift}>
              {driftCount} code {driftCount === 1 ? 'difference' : 'differences'}
            </button>
          )}
          <button type="button" onClick={onOpenHistory}>History</button>
          {chatId !== null && (
            <span className="prompt-buttons">
              {promptChats.length > 1 && (
                <select aria-label="Chat for prompts" value={chatId} onChange={(e) => setPicked(e.target.value)}>
                  {promptChats.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              )}
              <CopyButton label="Implement" text={implementPrompt(graph.branch, chatId)} />
              <CopyButton label="Review my edits" text={reviewPrompt(graph.branch, chatId)} />
            </span>
          )}
          <button type="button" className="ghost" disabled={busy} onClick={onToggleState}>
            {graph.state === 'active' ? 'Archive' : 'Activate'}
          </button>
        </div>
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
