import { useRef, useState } from 'react';
import { SYSTEM_KINDS, ruleText, type ArchitectureMap, type NodeKind, type Rule } from '@altum/core';

type RuleType = Rule['type'];
const TYPES: { value: RuleType; label: string }[] = [
  { value: 'may-not-depend-on', label: 'may not depend on' },
  { value: 'may-depend-only-on', label: 'may depend only on' },
  { value: 'placement', label: 'placement' },
  { value: 'note', label: 'note' },
];

interface Draft { type: RuleType; target: string; targets: string[]; kind: string; pattern: string; note: string; text: string }
const blank = (firstId: string): Draft => ({ type: 'may-not-depend-on', target: firstId, targets: [], kind: '', pattern: '', note: '', text: '' });

function toDraft(rule: Rule, firstId: string): Draft {
  const d = blank(firstId);
  switch (rule.type) {
    case 'may-not-depend-on': return { ...d, type: rule.type, target: rule.target };
    case 'may-depend-only-on': return { ...d, type: rule.type, targets: [...rule.targets] };
    case 'placement': return { ...d, type: rule.type, kind: rule.kind ?? '', pattern: rule.pattern, note: rule.note ?? '' };
    case 'note': return { ...d, type: rule.type, text: rule.text };
  }
}

/** The rule a draft describes, or null while it is incomplete. */
function toRule(d: Draft): Rule | null {
  switch (d.type) {
    case 'may-not-depend-on': return d.target === '' ? null : { type: d.type, target: d.target };
    case 'may-depend-only-on': return d.targets.length === 0 ? null : { type: d.type, targets: d.targets };
    case 'placement': {
      if (d.pattern.trim() === '') return null;
      return {
        type: d.type, pattern: d.pattern.trim(),
        ...(d.kind !== '' ? { kind: d.kind as NodeKind } : {}),
        ...(d.note.trim() !== '' ? { note: d.note.trim() } : {}),
      };
    }
    case 'note': return d.text.trim() === '' ? null : { type: d.type, text: d.text.trim() };
  }
}

/** Rules of an architecture element: list (with `ruleText`), add / edit / remove. Targets are bare map ids. */
export function RulesEditor({ rules, mapNodes, onChange }: {
  rules: Rule[]; mapNodes: ArchitectureMap['nodes']; onChange: (rules: Rule[]) => Promise<unknown> | void;
}) {
  const options = Object.values(mapNodes).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const firstId = options[0]?.id ?? '';
  const [draft, setDraft] = useState<Draft>(() => blank(firstId));
  const [editing, setEditing] = useState<number | null>(null);
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const rule = toRule(draft);

  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const inflight = useRef(false);
  /** One write at a time (the next list is built from the committed `rules`); false/null/throw means not saved. */
  const run = async (next: Rule[]): Promise<boolean> => {
    if (inflight.current) return false;
    inflight.current = true;
    setBusy(true);
    try {
      const r = await onChange(next);
      const ok = r !== false && r !== null;
      setFailed(!ok);
      return ok;
    } catch {
      setFailed(true);
      return false;
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  };
  const reset = () => { setEditing(null); setDraft(blank(firstId)); };
  const submit = async () => {
    if (rule === null) return;
    if (await run(editing === null ? [...rules, rule] : rules.map((r, i) => (i === editing ? rule : r)))) reset();
  };
  const nodeOptions = options.map((m) => <option key={m.id} value={m.id}>{`${m.name} (${m.id})`}</option>);
  return (
    <fieldset className="sp-rules">
      <legend>Rules{failed && <span className="not-saved"> not saved</span>}</legend>
      <ul>
        {rules.map((r, i) => (
          <li key={i} className="sp-row">
            <span className="sp-rule-text">{ruleText(r)}</span>
            <button type="button" aria-label={`Edit rule ${i + 1}`} onClick={() => { setEditing(i); setDraft(toDraft(r, firstId)); }}>Edit</button>
            <button
              type="button" aria-label={`Remove rule ${i + 1}`} disabled={busy}
              onClick={() => { void run(rules.filter((_, j) => j !== i)).then((ok) => { if (!ok) return; if (editing === i) reset(); else if (editing !== null && i < editing) setEditing(editing - 1); }); }}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <div className="sp-rule-form">
        <label className="sp-field">Rule type
          <select value={draft.type} onChange={(e) => patch({ type: e.target.value as RuleType })}>
            {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
        {draft.type === 'may-not-depend-on' && (
          <label className="sp-field">Target
            <select value={draft.target} onChange={(e) => patch({ target: e.target.value })}>{nodeOptions}</select>
          </label>
        )}
        {draft.type === 'may-depend-only-on' && (
          <label className="sp-field">Targets
            <select
              multiple value={draft.targets}
              onChange={(e) => patch({ targets: Array.from(e.target.selectedOptions, (o) => o.value) })}
            >
              {nodeOptions}
            </select>
          </label>
        )}
        {draft.type === 'placement' && (
          <>
            <label className="sp-field">Kind
              <select value={draft.kind} onChange={(e) => patch({ kind: e.target.value })}>
                <option value="">(any)</option>
                {SYSTEM_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label className="sp-field">Pattern
              <input value={draft.pattern} onChange={(e) => patch({ pattern: e.target.value })} />
            </label>
            <label className="sp-field">Note
              <input value={draft.note} onChange={(e) => patch({ note: e.target.value })} />
            </label>
          </>
        )}
        {draft.type === 'note' && (
          <label className="sp-field">Text
            <input value={draft.text} onChange={(e) => patch({ text: e.target.value })} />
          </label>
        )}
        <div className="sp-actions">
          <button type="button" disabled={rule === null || busy} onClick={() => { void submit(); }}>{editing === null ? 'Add rule' : 'Save rule'}</button>
          {editing !== null && <button type="button" onClick={() => { setEditing(null); setDraft(blank(firstId)); }}>Cancel</button>}
        </div>
      </div>
    </fieldset>
  );
}
