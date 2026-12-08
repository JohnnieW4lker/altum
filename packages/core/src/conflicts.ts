import type { Actor, ChangeRecord, Op } from './model.js';

export interface Conflict { opIndex: number; elementId: string; fields: string[]; reason: string }

type Target = 'node' | 'edge';
interface Hit { actor: Actor; revision: number }

/** Latest-wins index of what happened to elements in `since`, keyed by `<target>:<id>`. */
function index(since: ChangeRecord[]) {
  const removed = new Map<string, Hit>();
  const added = new Map<string, Hit>();
  const changed = new Map<string, Hit>();
  const updates = new Map<string, (Hit & { fields: string[] })[]>();
  const latest = (m: Map<string, Hit>, k: string, h: Hit) => {
    const cur = m.get(k);
    if (!cur || h.revision >= cur.revision) m.set(k, h);
  };
  for (const r of since) {
    for (const c of r.changes) {
      const k = `${c.target}:${c.id}`;
      const h = { actor: r.actor, revision: r.revision };
      latest(changed, k, h);
      if (c.action === 'remove') latest(removed, k, h);
      else if (c.action === 'add') latest(added, k, h);
      else {
        const list = updates.get(k) ?? [];
        list.push({ ...h, fields: c.fields });
        updates.set(k, list);
      }
    }
  }
  return { removed, added, changed, updates };
}

export function findConflicts(ops: Op[], since: ChangeRecord[]): Conflict[] {
  const { removed, added, changed, updates } = index(since);
  const out: Conflict[] = [];
  const key = (t: Target, id: string) => `${t}:${id}`;
  const removedNode = (id: string | null | undefined) =>
    typeof id === 'string' && !id.startsWith('arch:') ? removed.get(key('node', id)) : undefined;

  ops.forEach((op, opIndex) => {
    const push = (elementId: string, fields: string[], reason: string) =>
      out.push({ opIndex, elementId, fields, reason });
    const gone = (id: string, h: Hit) => push(id, [], `${id} was removed by ${h.actor} at revision ${h.revision}`);

    switch (op.op) {
      case 'addNode':
      case 'addEdge': {
        const isNode = op.op === 'addNode';
        const id = isNode ? op.node.id : op.edge.id;
        const refs = isNode ? [op.node.parentId] : [op.edge.from, op.edge.to];
        for (const ref of refs) {
          const h = removedNode(ref);
          if (h) return gone(ref as string, h);
        }
        const dup = id === undefined ? undefined : added.get(key(isNode ? 'node' : 'edge', id));
        if (dup) push(id as string, [], `${id} was added by ${dup.actor} at revision ${dup.revision}`);
        return;
      }
      case 'updateNode':
      case 'updateEdge': {
        const target: Target = op.op === 'updateNode' ? 'node' : 'edge';
        const k = key(target, op.id);
        const h = removed.get(k);
        if (h) return gone(op.id, h);
        if (op.op === 'updateNode') {
          const ph = removedNode(op.set.parentId);
          if (ph) return gone(op.set.parentId as string, ph);
        }
        const keys = Object.keys(op.set);
        let best: (Hit & { fields: string[] }) | undefined;
        for (const u of updates.get(k) ?? []) {
          const hit = u.fields.filter((f) => keys.includes(f));
          if (hit.length && (!best || u.revision >= best.revision)) best = { ...u, fields: hit };
        }
        if (best) {
          const fields = [...new Set(best.fields)].sort();
          push(op.id, fields, `${fields.join(', ')} changed by ${best.actor} at revision ${best.revision}`);
        }
        return;
      }
      case 'removeNode':
      case 'removeEdge': {
        const k = key(op.op === 'removeNode' ? 'node' : 'edge', op.id);
        const rh = removed.get(k);
        if (rh) return gone(op.id, rh);
        const ch = changed.get(k);
        if (ch) push(op.id, [], `${op.id} was changed by ${ch.actor} at revision ${ch.revision}`);
        return;
      }
    }
  });
  return out;
}
