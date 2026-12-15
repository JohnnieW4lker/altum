import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CLASS_KINDS, EDGE_KINDS, STATUSES, SYSTEM_KINDS, afterIds, effectiveStatus, flowSteps, isFlowEdge, nextAfter, normalAfter, removeStepOps,
  type ArchitectureMap, type BranchGraph, type ChangeRecord, type Details, type GEdge, type GNode, type Op,
} from '@altum/core';
import { api } from '../../api';
import { Markdown } from '../../ui/Markdown';
import { PathsEditor } from '../architecture/PathsEditor';
import { RulesEditor } from '../architecture/RulesEditor';
import { CodeLinks } from './CodeLinks';
import { DEFAULT_FLOW_NAME, RELATION_KINDS } from './EdgeKindPicker';

/** Resolves to `false`/`null` (or rejects) when the write did not happen; the panel then keeps the user's draft. */
export type ApplyOps = (ops: Op[]) => Promise<unknown>;

export interface SidePanelProps {
  node?: GNode;
  edge?: GEdge;
  doc: BranchGraph | ArchitectureMap;
  /** Architecture map, for the `arch:` entries of a graph node's parent select. */
  archMap?: ArchitectureMap;
  onApply: ApplyOps;
  /** Flow chosen in the canvas picker: the default flow when a relation becomes a flow step. */
  flow?: string | null;
  onAddChild?: () => void;
  onDelete?: () => void;
  onPromote?: () => void;
  onClose?: () => void;
  /** How the node's code reference drifted from the code, if it did. */
  drift?: 'stale' | 'missing';
}

const GRAPH_KINDS = ['block', ...SYSTEM_KINDS, ...CLASS_KINDS] as const;

async function send(onApply: ApplyOps, ops: Op[]): Promise<boolean> {
  try {
    const r = await onApply(ops);
    return r !== false && r !== null;
  } catch {
    return false;
  }
}

function TextField({ label, value, multiline = false, commit }: {
  label: string; value: string; multiline?: boolean; commit: (text: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [committed, setCommitted] = useState(false);
  // The doc moved on (live event or reload): drop a draft that was already saved, but never an unsaved one.
  useEffect(() => {
    if (committed && !failed) { setDraft(null); setCommitted(false); }
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = draft ?? value;
  const inflight = useRef(false);
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const latestValue = useRef(value);
  latestValue.current = value;
  const sent = useRef<string | null>(null);
  const run = async () => {
    if (inflight.current) return; // the loop below picks up anything typed meanwhile
    inflight.current = true;
    try {
      for (;;) {
        const d = latestDraft.current;
        if (d === null) return;
        if (d === latestValue.current) { setDraft(null); setFailed(false); return; }
        if (sent.current === d) return;
        const ok = await commit(d);
        if (!ok) { setFailed(true); setCommitted(false); return; }
        sent.current = d;
        if (latestDraft.current === d) { setFailed(false); setCommitted(true); return; }
        setFailed(false); // newer text was typed while saving: send it too
      }
    } finally {
      inflight.current = false;
    }
  };
  const edit = (text: string) => { sent.current = null; setDraft(text); setFailed(false); setCommitted(false); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { sent.current = null; setDraft(null); setFailed(false); setCommitted(false); return; }
    if (e.key === 'Enter' && !(multiline && e.shiftKey)) { e.preventDefault(); void run(); }
  };
  const id = `sp-${label.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div className="sp-field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea id={id} value={shown} rows={4} onChange={(e) => edit(e.target.value)} onBlur={() => { void run(); }} onKeyDown={onKeyDown} />
      ) : (
        <input id={id} value={shown} onChange={(e) => edit(e.target.value)} onBlur={() => { void run(); }} onKeyDown={onKeyDown} />
      )}
      {failed && <span className="not-saved">not saved</span>}
    </div>
  );
}

function SelectField({ label, value, options, onChange }: {
  label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void;
}) {
  const id = `sp-${label.replace(/\W+/g, '-').toLowerCase()}`;
  const list = options.some((o) => o.value === value) ? options : [...options, { value, label: value }];
  return (
    <div className="sp-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

const opt = (values: readonly string[]) => values.map((v) => ({ value: v, label: v }));

function descendantIds(doc: BranchGraph | ArchitectureMap, id: string): Set<string> {
  const out = new Set<string>([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const n of Object.values(doc.nodes)) {
      if (n.parentId !== null && out.has(n.parentId) && !out.has(n.id)) { out.add(n.id); grew = true; }
    }
  }
  return out;
}

function History({ doc, id, target }: { doc: BranchGraph | ArchitectureMap; id: string; target: 'node' | 'edge' }) {
  const [records, setRecords] = useState<ChangeRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    api.history(doc.type, doc.id).then(
      (r) => { if (live) { setRecords(r); setFailed(false); } },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [doc.type, doc.id, doc.revision]);
  const rows = useMemo(
    () => (records ?? [])
      .filter((r) => r.changes.some((c) => c.id === id && c.target === target))
      .sort((a, b) => b.revision - a.revision),
    [records, id, target],
  );
  return (
    <section className="sp-history">
      <h3>History</h3>
      {failed && <p className="error">History unavailable</p>}
      {!failed && records !== null && rows.length === 0 && <p className="muted">No recorded changes.</p>}
      <ul>
        {rows.map((r) => {
          const c = r.changes.find((x) => x.id === id && x.target === target)!;
          const what = c.action === 'update' ? `changed ${c.fields.join(', ')}` : c.action === 'add' ? 'added' : 'removed';
          return (
            <li key={r.revision} aria-label={`revision ${r.revision}`}>
              <strong>rev {r.revision}</strong> · {r.actor} · {what}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

type Row = Record<string, string>;
const DETAIL_COLS = {
  methods: ['name', 'signature', 'note'],
  fields: ['name', 'type', 'note'],
} as const;

function DetailsEditor({ details, onCommit }: { details: Details | undefined; onCommit: (d: Details | null) => Promise<boolean> }) {
  const init = () => ({
    responsibilities: [...(details?.responsibilities ?? [])],
    methods: (details?.methods ?? []).map((m) => ({ ...m }) as Row),
    fields: (details?.fields ?? []).map((m) => ({ ...m }) as Row),
  });
  const [rows, setRows] = useState(init);
  const sig = JSON.stringify(details ?? null);
  const [dirty, setDirty] = useState(false);
  const [failed, setFailed] = useState(false);
  const inflight = useRef(false);
  // A reload replaces the rows only when the user has nothing unsaved.
  useEffect(() => { if (!dirty && !failed) setRows(init()); }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps

  const build = (r: typeof rows): Details | null => {
    const out: Details = {};
    const resp = r.responsibilities.map((s) => s.trim()).filter((s) => s !== '');
    if (resp.length > 0) out.responsibilities = resp;
    for (const key of ['methods', 'fields'] as const) {
      const list = r[key]
        .filter((row) => (row.name ?? '').trim() !== '')
        .map((row) => Object.fromEntries(DETAIL_COLS[key].flatMap((c) => ((row[c] ?? '').trim() === '' ? [] : [[c, row[c].trim()]]))));
      if (list.length > 0) (out as Record<string, unknown>)[key] = list;
    }
    return Object.keys(out).length === 0 ? null : out;
  };
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const detailsRef = useRef(details);
  detailsRef.current = details;
  const commit = async () => {
    if (inflight.current) return; // the loop below re-checks the rows after the request settles
    inflight.current = true;
    try {
      for (;;) {
        const snap = rowsRef.current;
        const next = build(snap);
        if (JSON.stringify(next) === JSON.stringify(detailsRef.current ?? null)) { setDirty(false); setFailed(false); return; }
        let ok = false;
        try { ok = (await onCommit(next)) !== false; } catch { ok = false; }
        if (!ok) { setFailed(true); return; }
        if (JSON.stringify(rowsRef.current) === JSON.stringify(snap)) { setDirty(false); setFailed(false); return; }
      }
    } finally {
      inflight.current = false;
    }
  };
  const setResp = (i: number, v: string) => { setDirty(true); setRows((r) => ({ ...r, responsibilities: r.responsibilities.map((x, j) => (j === i ? v : x)) })); };
  const setCell = (key: 'methods' | 'fields', i: number, col: string, v: string) =>
    { setDirty(true); setRows((r) => ({ ...r, [key]: r[key].map((x, j) => (j === i ? { ...x, [col]: v } : x)) })); };
  const remove = (key: keyof typeof rows, i: number) => {
    const next = { ...rows, [key]: (rows[key] as unknown[]).filter((_, j) => j !== i) } as typeof rows;
    setDirty(true);
    rowsRef.current = next;
    setRows(next);
    void commit();
  };
  const blurCommit = () => { void commit(); };

  return (
    <details
      className="sp-details"
      onKeyDown={(e) => { if (e.key === 'Escape') { setRows(init()); setDirty(false); setFailed(false); } }}
    >
      <summary>Details{failed && <span className="not-saved"> not saved</span>}</summary>
      <fieldset>
        <legend>Responsibilities</legend>
        {rows.responsibilities.map((r, i) => (
          <div key={i} className="sp-row">
            <input aria-label={`Responsibility ${i + 1}`} value={r} onChange={(e) => setResp(i, e.target.value)} onBlur={blurCommit} />
            <button type="button" aria-label={`Remove responsibility ${i + 1}`} onClick={() => remove('responsibilities', i)}>×</button>
          </div>
        ))}
        <button type="button" onClick={() => setRows((r) => ({ ...r, responsibilities: [...r.responsibilities, ''] }))}>Add responsibility</button>
      </fieldset>
      {(['methods', 'fields'] as const).map((key) => (
        <fieldset key={key}>
          <legend>{key === 'methods' ? 'Methods' : 'Fields'}</legend>
          {rows[key].map((row, i) => (
            <div key={i} className="sp-row">
              {DETAIL_COLS[key].map((c) => (
                <input
                  key={c} placeholder={c} aria-label={`${key === 'methods' ? 'Method' : 'Field'} ${i + 1} ${c}`}
                  value={row[c] ?? ''} onChange={(e) => setCell(key, i, c, e.target.value)} onBlur={blurCommit}
                />
              ))}
              <button type="button" aria-label={`Remove ${key === 'methods' ? 'method' : 'field'} ${i + 1}`} onClick={() => remove(key, i)}>×</button>
            </div>
          ))}
          <button type="button" onClick={() => setRows((r) => ({ ...r, [key]: [...r[key], {}] }))}>
            {key === 'methods' ? 'Add method' : 'Add field'}
          </button>
        </fieldset>
      ))}
    </details>
  );
}

function Shell({ title, onClose, children }: { title: string; onClose?: () => void; children: ReactNode }) {
  return (
    <aside className="side-panel" aria-label="Details">
      <header className="sp-head">
        <h2>{title}</h2>
        {onClose !== undefined && <button type="button" aria-label="Close panel" onClick={onClose}>×</button>}
      </header>
      {children}
    </aside>
  );
}

function NodePanel({ node, doc, archMap, onApply, onAddChild, onDelete, onPromote, onClose, drift }: SidePanelProps & { node: GNode }) {
  const [preview, setPreview] = useState(false);
  const set = (patch: Extract<Op, { op: 'updateNode' }>['set']) => send(onApply, [{ op: 'updateNode', id: node.id, set: patch }]);
  const isMap = doc.type === 'architecture';
  const excluded = useMemo(() => descendantIds(doc, node.id), [doc, node.id]);
  const parents = useMemo(() => {
    const list = [{ value: '', label: '(root)' }];
    for (const n of Object.values(doc.nodes)) if (!excluded.has(n.id)) list.push({ value: n.id, label: `${n.name} (${n.id})` });
    if (!isMap && archMap !== undefined) {
      for (const m of Object.values(archMap.nodes)) list.push({ value: `arch:${m.id}`, label: `Architecture: ${m.name} (arch:${m.id})` });
    }
    return list;
  }, [doc, excluded, isMap, archMap]);
  const canPromote = onPromote !== undefined && !isMap
    && (SYSTEM_KINDS as readonly string[]).includes(node.kind) && effectiveStatus(doc, node.id) === 'done';

  return (
    <Shell title={node.name} onClose={onClose}>
      <TextField label="Name" value={node.name} commit={(text) => set({ name: text })} />
      <SelectField label="Kind" value={node.kind} options={opt(isMap ? SYSTEM_KINDS : GRAPH_KINDS)} onChange={(v) => { void set({ kind: v as GNode['kind'] }); }} />
      <div className="sp-desc">
        <div className="sp-desc-head">
          <span>{preview ? 'Description' : ''}</span>
          <button type="button" onClick={() => setPreview((p) => !p)}>{preview ? 'Edit' : 'Preview'}</button>
        </div>
        {preview
          ? <Markdown text={node.description} />
          : <TextField label="Description" value={node.description} multiline commit={(text) => set({ description: text })} />}
      </div>
      <SelectField
        label="Parent" value={node.parentId ?? ''} options={parents}
        onChange={(v) => { void set({ parentId: v === '' ? null : v }); }}
      />
      <SelectField label="Status" value={node.status} options={opt(STATUSES)} onChange={(v) => { void set({ status: v as GNode['status'] }); }} />
      <TextField
        label="Tags" value={node.tags.join(', ')}
        commit={async (text) => {
          const tags = text.split(',').map((t) => t.trim()).filter((t) => t !== '');
          if (JSON.stringify(tags) === JSON.stringify(node.tags)) return true;
          return set({ tags });
        }}
      />
      <TextField label="Code ref" value={node.codeRef ?? ''} commit={(text) => set({ codeRef: text.trim() === '' ? null : text.trim() })} />
      {doc.type === 'graph' && node.codeRef !== undefined && node.codeRef.trim() !== '' && (
        <CodeLinks graphId={doc.id} codeRef={node.codeRef} {...(drift !== undefined ? { drift } : {})} />
      )}
      {isMap ? (
        <>
          <PathsEditor paths={node.paths ?? []} onChange={(paths) => set({ paths: paths.length === 0 ? null : paths })} />
          <RulesEditor
            rules={node.rules ?? []} mapNodes={doc.nodes}
            onChange={(rules) => set({ rules: rules.length === 0 ? null : rules })}
          />
        </>
      ) : <DetailsEditor details={node.details} onCommit={(d) => set({ details: d })} />}
      <dl className="sp-meta">
        <div><dt>Created by</dt><dd>{node.createdBy}</dd></div>
        <div><dt>Updated by</dt><dd>{node.updatedBy}</dd></div>
        <div><dt>Revision</dt><dd>rev {node.updatedRev}</dd></div>
      </dl>
      <div className="sp-actions">
        {onAddChild !== undefined && <button type="button" onClick={onAddChild}>Add child</button>}
        {canPromote && <button type="button" onClick={onPromote}>Promote</button>}
        {onDelete !== undefined && <button type="button" className="danger" onClick={onDelete}>Delete</button>}
      </div>
      <History doc={doc} id={node.id} target="node" />
    </Shell>
  );
}

/** Ops that re-link the steps following `edgeId` as if it were removed (removeStepOps without the removal). */
const relinkFollowers = (doc: BranchGraph | ArchitectureMap, edgeId: string): Op[] => removeStepOps(doc, edgeId).slice(0, -1);

function EdgePanel({ edge, doc, flow: pickedFlow = null, onApply, onDelete, onClose }: SidePanelProps & { edge: GEdge }) {
  const set = (patch: Extract<Op, { op: 'updateEdge' }>['set']) => send(onApply, [{ op: 'updateEdge', id: edge.id, set: patch }]);
  const isMap = doc.type === 'architecture';
  const isStep = isFlowEdge(edge);
  const flows = useMemo(() => flowSteps(doc), [doc]);
  const changeKind = (v: GEdge['kind']) => {
    if (v === edge.kind) return;
    if (isStep) {
      // Ruling M: a step leaving its flow re-links its followers in the same write.
      void send(onApply, [...relinkFollowers(doc, edge.id), { op: 'updateEdge', id: edge.id, set: { kind: v, flow: null, after: null, when: null } }]);
    } else if (v === 'flow') {
      const name = pickedFlow ?? flows[0]?.name ?? DEFAULT_FLOW_NAME;
      const after = nextAfter(doc, name, edge.from);
      void set({ kind: 'flow', flow: name, ...(after !== undefined ? { after } : {}) });
    } else {
      void set({ kind: v });
    }
  };
  const changeFlow = async (text: string) => {
    const next = text.trim();
    if (next === '') return false;
    if (next === edge.flow) return true;
    const after = nextAfter(doc, next, edge.from);
    return send(onApply, [...relinkFollowers(doc, edge.id), { op: 'updateEdge', id: edge.id, set: { flow: next, after: after ?? null } }]);
  };
  const follows = useMemo(() => {
    if (!isStep) return [];
    const steps = flows.find((f) => f.name === edge.flow)?.steps ?? [];
    // itself and its own followers would make a cycle
    const own = new Set([edge.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const s of steps) if (afterIds(s.edge).some((id) => own.has(id)) && !own.has(s.edge.id)) { own.add(s.edge.id); grew = true; }
    }
    return [
      { value: '', label: '(none, first step)' },
      ...steps.filter((s) => !own.has(s.edge.id)).map((s) => ({ value: s.edge.id, label: s.edge.label ? `${s.number} ${s.edge.label}` : s.number })),
    ];
  }, [isStep, flows, edge.flow, edge.id]);
  return (
    <Shell title={`${edge.from} → ${edge.to}`} onClose={onClose}>
      <SelectField label="Kind" value={edge.kind} options={opt(isMap ? RELATION_KINDS : EDGE_KINDS)} onChange={(v) => changeKind(v as GEdge['kind'])} />
      {isStep && <TextField label="Flow" value={edge.flow ?? ''} commit={changeFlow} />}
      <TextField label="Label" value={edge.label ?? ''} commit={(text) => set({ label: text.trim() === '' ? null : text.trim() })} />
      {isStep && (
        <>
          <TextField label="Condition" value={edge.when ?? ''} commit={(text) => set({ when: text.trim() === '' ? null : text.trim() })} />
          <SelectField
            label="Follows" value={afterIds(edge)[0] ?? ''} options={follows}
            onChange={(v) => { void set({ after: v === '' ? null : normalAfter([v, ...afterIds(edge).slice(1)]) ?? null }); }}
          />
          {afterIds(edge).length > 0 && (
            <div className="sp-field">
              <label htmlFor="sp-also-follows" title="A join: the paths ending at these steps continue through this step">Also follows</label>
              <div className="sp-joins">
                {afterIds(edge).slice(1).map((id) => (
                  <span key={id} className="sp-join">
                    {follows.find((o) => o.value === id)?.label ?? id}
                    <button
                      type="button" className="ghost" aria-label={`Stop following ${id}`}
                      onClick={() => { void set({ after: normalAfter(afterIds(edge).filter((x) => x !== id)) ?? null }); }}
                    >×</button>
                  </span>
                ))}
                <select
                  id="sp-also-follows" value=""
                  onChange={(ev) => { if (ev.target.value !== '') void set({ after: normalAfter([...afterIds(edge), ev.target.value]) ?? null }); }}
                >
                  <option value="">Add a step to join…</option>
                  {follows.filter((o) => o.value !== '' && !afterIds(edge).includes(o.value)).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
            </div>
          )}
        </>
      )}
      <TextField label="Example data" value={edge.example ?? ''} commit={(text) => set({ example: text.trim() === '' ? null : text.trim() })} />
      <SelectField label="Status" value={edge.status} options={opt(STATUSES)} onChange={(v) => { void set({ status: v as GEdge['status'] }); }} />
      <dl className="sp-meta">
        <div><dt>Created by</dt><dd>{edge.createdBy}</dd></div>
        <div><dt>Updated by</dt><dd>{edge.updatedBy}</dd></div>
        <div><dt>Revision</dt><dd>rev {edge.updatedRev}</dd></div>
      </dl>
      <div className="sp-actions">
        {onDelete !== undefined && <button type="button" className="danger" onClick={onDelete}>Delete</button>}
      </div>
      <History doc={doc} id={edge.id} target="edge" />
    </Shell>
  );
}

/** Editor for one selected node or edge; generic over the document (graph or architecture map). */
export function SidePanel(props: SidePanelProps) {
  if (props.node !== undefined) return <NodePanel key={props.node.id} {...props} node={props.node} />;
  if (props.edge !== undefined) return <EdgePanel key={props.edge.id} {...props} edge={props.edge} />;
  return null;
}
