import { useEffect, useRef } from 'react';
import { compareStepNumbers, type CanvasModel } from '../../model/canvas';

export interface NavStep {
  id: string; flow: string; number: string; color?: string;
  label?: string; when?: string; from: string; to: string; fromName: string; toName: string;
}

/** The shown flow steps in reading order: by flow (as the picker lists them), then step number; numberless last. */
export function navSteps(model: CanvasModel): NavStep[] {
  const names = new Map(model.nodes.map((n) => [n.id, n.data.name]));
  const out: NavStep[] = [];
  for (const e of model.edges) {
    if (e.variant !== 'step' || e.flow === undefined) continue;
    out.push({
      id: e.id, flow: e.flow, number: e.stepNumbers?.[0] ?? '', from: e.from, to: e.to,
      fromName: names.get(e.from) ?? e.from, toName: names.get(e.to) ?? e.to,
      ...(e.color !== undefined ? { color: e.color } : {}),
      ...(e.label !== undefined ? { label: e.label } : {}), ...(e.when !== undefined ? { when: e.when } : {}),
    });
  }
  const flowOrder = new Map(model.flows.map((f, i) => [f, i]));
  return out.sort((a, b) =>
    (flowOrder.get(a.flow) ?? 0) - (flowOrder.get(b.flow) ?? 0)
    || ((a.number === '') !== (b.number === '') ? (a.number === '' ? 1 : -1) : 0)
    || (a.number !== '' && b.number !== '' ? compareStepNumbers(a.number, b.number) : 0)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Bottom bar in flow mode: previous / next and one chip per step. Going to a step is the caller's (select it and
 * centre the view on it); `current` is the step being looked at, if any.
 */
export function FlowNavigator({ steps, current, onGo }: { steps: NavStep[]; current: string | null; onGo: (id: string) => void }) {
  const at = steps.findIndex((s) => s.id === current);
  const cur = at >= 0 ? steps[at] : null;
  const chips = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (current === null) return;
    const el = chips.current?.querySelector<HTMLElement>(`[data-step="${CSS.escape(current)}"]`);
    el?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [current]);
  const multi = new Set(steps.map((s) => s.flow)).size > 1;
  return (
    <nav className="flow-nav" aria-label="Flow steps">
      <div className="flow-nav-row">
        <button type="button" aria-label="Previous step" title="Previous step" disabled={at === 0} onClick={() => onGo(steps[at < 0 ? steps.length - 1 : at - 1].id)}>◀</button>
        <div className="flow-nav-chips" ref={chips}>
          {steps.map((s, i) => (
            <span key={s.id} className="flow-nav-item">
              {multi && (i === 0 || steps[i - 1].flow !== s.flow) && <span className="flow-nav-flow">{s.flow}</span>}
              <button
                type="button" data-step={s.id} className={s.id === current ? 'flow-nav-chip current' : 'flow-nav-chip'}
                style={s.color !== undefined ? { borderColor: s.color } : undefined}
                aria-label={`Step ${s.number || '?'}${multi ? ` of ${s.flow}` : ''}`} aria-current={s.id === current ? 'step' : undefined}
                title={`${s.number} ${s.label ?? ''} — ${s.fromName} → ${s.toName}`}
                onClick={() => onGo(s.id)}
              >
                {s.number || '?'}
              </button>
            </span>
          ))}
        </div>
        <button type="button" aria-label="Next step" title="Next step" disabled={at === steps.length - 1} onClick={() => onGo(steps[at + 1 >= steps.length ? 0 : at + 1].id)}>▶</button>
      </div>
      <div className="flow-nav-caption">
        {cur === null
          ? 'Step through the flow with ◀ ▶ or pick a step.'
          : <><b>{cur.number}</b>{cur.label !== undefined ? ` · ${cur.label}` : ''}{cur.when !== undefined ? ` [${cur.when}]` : ''} — {cur.fromName} → {cur.toName}</>}
      </div>
    </nav>
  );
}
