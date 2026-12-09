export interface Crumb { id: string; name: string }

/** `All › Domain › Payment integration`; `onNavigate(null)` clears the focus. */
export function Breadcrumb({ chain, onNavigate }: { chain: Crumb[]; onNavigate: (id: string | null) => void }) {
  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <button type="button" onClick={() => onNavigate(null)}>All</button>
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
