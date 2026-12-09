import { CLASS_KINDS } from '@altum/core';
import { UNPLACED_ID, type CanvasModel } from './canvas';

/**
 * What the user hid from the canvas: class-level kinds (`class`, `interface`, …) and, in flow mode, the roles
 * `role:main` / `role:helper`. Boxes (layers, blocks) are never hidden by this.
 */
export type HiddenSet = ReadonlySet<string>;

const KEY = 'altum.hidden';
const KNOWN = new Set<string>([...CLASS_KINDS, 'role:main', 'role:helper']);

export function loadHidden(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && KNOWN.has(x)) : []);
  } catch {
    return new Set();
  }
}

export function saveHidden(hidden: HiddenSet): void {
  try { localStorage.setItem(KEY, JSON.stringify([...hidden].sort())); } catch { /* storage unavailable: keep it in memory only */ }
}

/** Whether a node is hidden: a class-level card (not a box with children) whose kind or role the user hid. */
function isHidden(n: CanvasModel['nodes'][number], hidden: HiddenSet, hasKids: ReadonlySet<string>): boolean {
  if (n.kind !== 'node' || hasKids.has(n.id) || n.id.startsWith('arch:')) return false;
  if (n.data.nodeKind !== null && hidden.has(n.data.nodeKind)) return true;
  return n.data.role !== undefined && hidden.has(`role:${n.data.role}`);
}

/** The model without hidden nodes and without any arrow or line touching one. */
export function hideNodes(model: CanvasModel, hidden: HiddenSet): CanvasModel {
  if (hidden.size === 0) return model;
  const hasKids = new Set(model.nodes.map((n) => n.parentId).filter((p): p is string => p !== undefined));
  const gone = new Set(model.nodes.filter((n) => isHidden(n, hidden, hasKids)).map((n) => n.id));
  if (gone.size === 0) return model;
  const kept = model.nodes.filter((n) => !gone.has(n.id));
  // The Unplaced bucket is only a holder: it goes when everything in it is hidden.
  const usedParents = new Set(kept.map((n) => n.parentId));
  return {
    ...model,
    nodes: kept.filter((n) => n.id !== UNPLACED_ID || usedParents.has(n.id)),
    edges: model.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to)),
  };
}

/** Legend counts: class-level cards per kind and, in flow mode, per role (boxes not counted). */
export function legendCounts(model: CanvasModel): { kinds: Map<string, number>; roles: Map<'main' | 'helper', number> } {
  const hasKids = new Set(model.nodes.map((n) => n.parentId).filter((p): p is string => p !== undefined));
  const kinds = new Map<string, number>();
  const roles = new Map<'main' | 'helper', number>();
  for (const n of model.nodes) {
    if (n.kind !== 'node' || hasKids.has(n.id) || n.id.startsWith('arch:') || n.data.nodeKind === null) continue;
    if (!(CLASS_KINDS as readonly string[]).includes(n.data.nodeKind)) continue;
    kinds.set(n.data.nodeKind, (kinds.get(n.data.nodeKind) ?? 0) + 1);
    if (n.data.role !== undefined) roles.set(n.data.role, (roles.get(n.data.role) ?? 0) + 1);
  }
  return { kinds, roles };
}
