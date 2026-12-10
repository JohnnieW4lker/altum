import type { ChangeClass } from '../../model/lens';

const LABELS: [ChangeClass, string, string][] = [
  ['new', 'new', 'Added or built on this branch'],
  ['touched', 'touched', 'Existing code that a new line touches'],
  ['removed', 'removed', 'Removed on this branch'],
  ['context', 'context', 'Existing code shown for context, untouched'],
];

export interface RippleInfo { name: string; direct: number; indirect: number }

/** Change lens summary (top left): counts per change class, and what a picked card's change reaches. */
export function LensBar({ counts, ripple, onClearRipple }: {
  counts: Record<ChangeClass, number>; ripple: RippleInfo | null; onClearRipple: () => void;
}) {
  return (
    <div className="lens-bar" role="status">
      <div className="lens-counts">
        {LABELS.filter(([c]) => counts[c] > 0).map(([c, label, title]) => (
          <span key={c} className={`lens-chip lens-chip-${c}`} title={title}><b>{counts[c]}</b> {label}</span>
        ))}
      </div>
      <div className="lens-ripple">
        {ripple === null
          ? 'Pick a card to see what changing it reaches.'
          : (
            <>
              Changing <b>{ripple.name}</b> reaches <b>{ripple.direct}</b> direct users, <b>{ripple.indirect}</b> one step further
              <button type="button" className="ghost lens-clear" aria-label="Clear ripple" title="Clear" onClick={onClearRipple}>×</button>
            </>
          )}
      </div>
    </div>
  );
}
