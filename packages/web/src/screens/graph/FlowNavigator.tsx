import { useEffect, useRef } from 'react';
import { compareStepNumbers, type CanvasModel } from '../../model/canvas';

export interface NavStep {
  id: string; flow: string; number: string; color?: string;
  label?: string; when?: string; example?: string; from: string; to: string; fromName: string; toName: string;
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
      ...(e.example !== undefined ? { example: e.example } : {}),
    });
  }
  const flowOrder = new Map(model.flows.map((f, i) => [f, i]));
  return out.sort((a, b) =>
    (flowOrder.get(a.flow) ?? 0) - (flowOrder.get(b.flow) ?? 0)
    || ((a.number === '') !== (b.number === '') ? (a.number === '' ? 1 : -1) : 0)
    || (a.number !== '' && b.number !== '' ? compareStepNumbers(a.number, b.number) : 0)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

/**
 * Bottom bar in flow mode: previous / next and one chip per step. Going to a step is the caller's (select it and
 * centre the view on it); `current` is the step being looked at, if any. Story mode (`story`, toggled by the caller)
 * turns the caption into a scene card (step, action, who hands to whom, condition, example data) and lets ← / →
 * step through; turning it on with no current step goes to the first one.
 */
export function FlowNavigator({ steps, current, onGo, story = false, onStory }: {
  steps: NavStep[]; current: string | null; onGo: (id: string) => void; story?: boolean; onStory?: (on: boolean) => void;
}) {
  const at = steps.findIndex((s) => s.id === current);
  const cur = at >= 0 ? steps[at] : null;
  const prev = () => onGo(steps[at < 0 ? steps.length - 1 : Math.max(0, at - 1)].id);
  const next = () => onGo(steps[at < 0 ? 0 : Math.min(steps.length - 1, at + 1)].id);
  const stop = () => onStory?.(false);
  const keys = useRef({ prev, next, stop });
  keys.current = { prev, next, stop };
  useEffect(() => {
    if (!story) return undefined;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.altKey || ev.ctrlKey || ev.metaKey || isTyping(ev.target)) return;
      if (ev.key === 'ArrowRight') { ev.preventDefault(); keys.current.next(); }
      else if (ev.key === 'ArrowLeft') { ev.preventDefault(); keys.current.prev(); }
      else if (ev.key === 'Escape') keys.current.stop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [story]);
  const toggleStory = () => {
    const on = !story;
    onStory?.(on);
    if (on && cur === null && steps.length > 0) onGo(steps[0].id);
  };
  const chips = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (current === null) return;
    const el = chips.current?.querySelector<HTMLElement>(`[data-step="${CSS.escape(current)}"]`);
    el?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [current]);
  const multi = new Set(steps.map((s) => s.flow)).size > 1;
  return (
    <nav className={story ? 'flow-nav story' : 'flow-nav'} aria-label="Flow steps">
      {story && cur !== null && (
        <div className="flow-story" aria-live="polite">
          <div className="flow-story-head">
            <span className="flow-story-num" style={cur.color !== undefined ? { background: cur.color } : undefined}>{cur.number || '?'}</span>
            <span>Step {at + 1} of {steps.length}{multi ? ` · ${cur.flow}` : ''}</span>
          </div>
          {cur.label !== undefined && <div className="flow-story-title">{cur.label}</div>}
          <div className="flow-story-route"><b>{cur.fromName}</b> → <b>{cur.toName}</b></div>
          {cur.when !== undefined && <div className="flow-story-when">only when {cur.when}</div>}
          {cur.example !== undefined && <code className="flow-story-example">{cur.example}</code>}
        </div>
      )}
      <div className="flow-nav-row">
        {onStory !== undefined && (
          <button type="button" className={story ? 'flow-story-toggle on' : 'flow-story-toggle'} aria-pressed={story} title="Story: one step at a time; ← / → move, Esc leaves" onClick={toggleStory}>Story</button>
        )}
        <button type="button" aria-label="Previous step" title="Previous step" disabled={at === 0} onClick={prev}>◀</button>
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
        <button type="button" aria-label="Next step" title="Next step" disabled={at === steps.length - 1} onClick={next}>▶</button>
      </div>
      {!(story && cur !== null) && (
        <div className="flow-nav-caption">
          {cur === null
            ? (story ? 'Pick a step to start the story.' : 'Step through the flow with ◀ ▶ or pick a step, or press Story.')
            : <><b>{cur.number}</b>{cur.label !== undefined ? ` · ${cur.label}` : ''}{cur.when !== undefined ? ` [${cur.when}]` : ''} — {cur.fromName} → {cur.toName}{cur.example !== undefined ? <> · <code>{cur.example}</code></> : null}</>}
        </div>
      )}
    </nav>
  );
}
