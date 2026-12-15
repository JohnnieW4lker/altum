import type { CanvasNode } from '../model/canvas';
import { Fragment } from 'react';
import { KindIcon } from './KindIcon';
import { nameSegments } from './cardSize';

export type NodeCardData = CanvasNode['data'] & {
  /** Render as a container header (children are separate React Flow nodes laid over it). */
  frame?: boolean;
  collapsed?: boolean;
  /** Descendants hidden by collapsing this node. */
  hiddenCount?: number;
  /** Closed box: hidden class-level descendants and how many hidden descendants have an unseen change. */
  summary?: { classes: number; changed: number; steps?: string[] };
  onToggleCollapse?: () => void;
  onOpen?: () => void;
  /** Editing: shows a button that adds a child under this block. */
  onAddChild?: () => void;
  /** History diff mode: how this element differs from the viewed revision. */
  diff?: 'added' | 'removed' | 'changed';
  /** Its code drifted: the file is gone, or changed after the card was marked done. */
  drift?: 'stale' | 'missing';
  /** A box holding other boxes: no zoomed-out label (its inner boxes carry theirs). */
  outerBox?: boolean;
};

export function NodeCard({ data, highlighted = false }: { data: NodeCardData; highlighted?: boolean }) {
  // A box shows one line of its description; a card all of it, clamped to two lines until hovered (CSS).
  const desc = data.frame ? data.description.split('\n')[0] : data.description.trim();
  const removed = data.status === 'removed';
  const cls = [
    'node-card', `status-${data.status}`, data.isBlock ? 'block' : '', data.frame ? 'frame' : '',
    data.dimmed ? 'dimmed' : '', highlighted ? 'highlighted' : '', removed ? 'removed' : '', data.diff !== undefined ? `diff-${data.diff}` : '',
    data.role !== undefined && !data.frame ? `role-${data.role}` : '',
  ].filter(Boolean).join(' ');
  const classes = data.hiddenClassCount;
  const stepNums = data.role === 'main' && !data.frame ? data.steps ?? [] : [];
  return (
    <div className={cls} onDoubleClick={data.onOpen}>
      {data.frame && data.outerBox !== true && (
        // Shown only when zoomed far out (CSS): the box read as one module, its name and purpose large.
        // Text comes from data attributes via CSS, so the name is not duplicated in the page text.
        <div className="node-card-farlabel" aria-hidden="true" data-name={data.name} data-desc={desc} />
      )}
      <div className="node-card-head">
        <KindIcon kind={data.nodeKind} />
        <span className="node-card-name" title={data.frame ? data.name : undefined} style={removed ? { textDecoration: 'line-through' } : undefined}>
          {data.frame ? data.name : nameSegments(data.name).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)}
        </span>
        {stepNums.length > 0 && (
          <span
            className="node-card-badge" aria-label={`${stepNums.length === 1 ? 'step' : 'steps'} ${stepNums.join(', ')}`}
            title={`${stepNums.length === 1 ? 'step' : 'steps'} ${stepNums.join(', ')}`}
          >
            {stepNums.join(', ')}
          </span>
        )}
        {data.drift !== undefined && (
          <span
            className={`node-card-drift drift-${data.drift}`}
            title={data.drift === 'missing' ? 'Its code file does not exist' : 'Its code changed after it was marked done'}
            aria-label={data.drift === 'missing' ? 'code file missing' : 'code changed since done'}
          >{data.drift === 'missing' ? '∅' : '≠'}</span>
        )}
        {data.progress !== null && data.progress.total > 0 && (
          <span className="node-card-progress">{data.progress.done}/{data.progress.total}</span>
        )}
        {data.isBlock && !data.frame && !data.collapsed && data.onOpen !== undefined && (
          // A block drawn as a plain card that is not closed has no children: there is nothing to open, only focus.
          <button type="button" className="node-card-expand nodrag nopan" aria-label={`Focus ${data.name}`} title="Focus" onClick={data.onOpen}>⤢</button>
        )}
        {data.onAddChild !== undefined && (
          <button
            type="button" className="node-card-add nodrag nopan" aria-label={`Add child to ${data.name}`}
            onClick={(e) => { e.stopPropagation(); data.onAddChild?.(); }}
          >
            ＋
          </button>
        )}
        {data.onToggleCollapse !== undefined && (
          <button
            type="button" className="node-card-collapse nodrag nopan"
            aria-label={`${data.collapsed ? 'Expand' : 'Collapse'} ${data.name}`}
            onClick={(e) => { e.stopPropagation(); data.onToggleCollapse?.(); }}
          >
            {data.collapsed ? '+' : '−'}
          </button>
        )}
      </div>
      {desc !== '' && <div className="node-card-desc">{desc}</div>}
      {data.touchedBy !== undefined && data.touchedBy.length > 0 && (
        <div className="node-card-touched">touched by: {data.touchedBy.join(', ')}</div>
      )}
      {data.collapsed && data.summary === undefined && data.hiddenCount !== undefined && <div className="node-card-meta">{data.hiddenCount} hidden</div>}
      {data.collapsed && data.summary !== undefined && (
        <>
          {data.summary.classes > 0
            ? <div className="node-card-meta">{data.summary.classes} {data.summary.classes === 1 ? 'class' : 'classes'}</div>
            : data.hiddenCount !== undefined && data.hiddenCount > 0 && <div className="node-card-meta">{data.hiddenCount} hidden</div>}
          {data.summary.steps !== undefined && data.summary.steps.length > 0 && (
            <div className="node-card-meta">{data.summary.steps.length === 1 ? 'step' : 'steps'} {data.summary.steps.join(', ')}</div>
          )}
          {data.summary.changed > 0 && <div className="node-card-meta node-card-changed">{data.summary.changed} changed</div>}
        </>
      )}
      {!data.collapsed && classes > 0 && <div className="node-card-meta">{classes} {classes === 1 ? 'class' : 'classes'}</div>}
    </div>
  );
}
