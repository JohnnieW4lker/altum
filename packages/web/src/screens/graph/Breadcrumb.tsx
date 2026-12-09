export interface Crumb { id: string; name: string }

/** `System › Domain › Payment integration`; `onNavigate(null)` goes back to the system view. */
export function Breadcrumb({ chain, onNavigate }: { chain: Crumb[]; onNavigate: (scope: string | null) => void }) {
  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <button type="button" onClick={() => onNavigate(null)}>System</button>
      {chain.map((c, i) => (
        <span key={c.id}>
          {' › '}
          {i === chain.length - 1
            ? <span aria-current="page">{c.name}</span>
            : <button type="button" onClick={() => onNavigate(c.id)}>{c.name}</button>}
        </span>
      ))}
    </nav>
  );
}
