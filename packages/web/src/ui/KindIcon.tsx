import type { NodeKind } from '@altum/core';

const GLYPHS: Record<NodeKind, string> = {
  system: 'S', container: 'C', layer: 'L', module: 'M', external: 'X', block: 'B',
  class: 'c', interface: 'i', 'abstract-class': 'a', enum: 'e', trait: 't', function: 'f',
};

export function KindIcon({ kind }: { kind: NodeKind | null }) {
  if (kind === null) return null;
  return <span className={`kind-icon kind-${kind}`} role="img" aria-label={kind} title={kind}>{GLYPHS[kind]}</span>;
}
