import { useState } from 'react';
import { EDGE_KINDS, type EdgeKind } from '@altum/core';

/** Relation kinds: every edge kind except a flow step. */
export const RELATION_KINDS = EDGE_KINDS.filter((k) => k !== 'flow');
/** Name proposed for the first flow of a graph. */
export const DEFAULT_FLOW_NAME = 'Main flow';
const NEW_FLOW = '\u0000new';

export interface PickedEdge { kind: EdgeKind; flow?: string; label?: string; when?: string }

/**
 * New-edge dialog. With `flows` (graph screen) a "Flow step" mode comes first and is the default: flow (existing name
 * or a new one), label and condition. Without `flows` (architecture map) only relation kinds are offered.
 */
export function EdgeKindPicker({ from, to, flows, defaultFlow = null, onPick, onCancel }: {
  from: string; to: string; flows?: string[]; defaultFlow?: string | null;
  onPick: (edge: PickedEdge) => void; onCancel: () => void;
}) {
  const withFlows = flows !== undefined;
  const [kind, setKind] = useState<EdgeKind>(withFlows ? 'flow' : 'depends-on');
  const initialFlow = !withFlows || flows.length === 0 ? NEW_FLOW
    : defaultFlow !== null && flows.includes(defaultFlow) ? defaultFlow : flows[0];
  const [flow, setFlow] = useState(initialFlow);
  const [newName, setNewName] = useState(withFlows && flows.length === 0 ? DEFAULT_FLOW_NAME : '');
  const [label, setLabel] = useState('');
  const [when, setWhen] = useState('');

  const isStep = kind === 'flow';
  const flowName = (flow === NEW_FLOW ? newName : flow).trim();
  const canAdd = !isStep || flowName !== '';
  const submit = () => {
    if (!canAdd) return;
    if (!isStep) { onPick({ kind }); return; }
    onPick({
      kind, flow: flowName,
      ...(label.trim() !== '' ? { label: label.trim() } : {}),
      ...(when.trim() !== '' ? { when: when.trim() } : {}),
    });
  };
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
            {withFlows && <option value="flow">Flow step</option>}
            {RELATION_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
        {isStep && (
          <>
            <label>
              Flow
              <select value={flow} onChange={(e) => setFlow(e.target.value)}>
                {(flows ?? []).map((f) => <option key={f} value={f}>{f}</option>)}
                <option value={NEW_FLOW}>New flow…</option>
              </select>
            </label>
            {flow === NEW_FLOW && (
              <label>
                New flow name
                <input value={newName} onChange={(e) => setNewName(e.target.value)} />
              </label>
            )}
            <label>
              Label
              <input value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <label>
              Condition
              <input value={when} placeholder="optional, e.g. paid" onChange={(e) => setWhen(e.target.value)} />
            </label>
          </>
        )}
        <div className="dialog-actions">
          <button type="button" disabled={!canAdd} onClick={submit}>Add edge</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
