import { invertRecord, type DocType, type Op } from '@altum/core';
import { ApiError, api, type ChildMode, type WriteResult } from '../api';

export interface MutationTarget { docType: DocType; id: string }

export interface Mutations {
  apply: (ops: Op[]) => Promise<WriteResult | null>;
  remove: (ids: string[], childMode: ChildMode) => Promise<WriteResult | null>;
  undo: () => Promise<void>;
  canUndo: () => boolean;
}

/**
 * Writes to one document (graph or architecture map) with an undo stack of this session's own revisions.
 * A 400 (stale base revision, validation error) is reported to `onConflict` and resolves `null`; other errors throw.
 */
export function createMutations(
  target: MutationTarget,
  getRevision: () => number,
  onConflict: (message: string) => void,
): Mutations {
  const stack: number[] = [];
  let undoing = false;
  /** Drop one entry by revision identity (never whatever happens to be on top). */
  const drop = (rev: number) => { const i = stack.lastIndexOf(rev); if (i >= 0) stack.splice(i, 1); };

  async function write(send: (base: number) => Promise<WriteResult>, track: boolean): Promise<WriteResult | null> {
    const base = getRevision();
    try {
      const res = await send(base);
      if (track && res.revision > base) stack.push(res.revision);
      return res;
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) { onConflict(e.message); return null; }
      throw e;
    }
  }

  const sendOps = (ops: Op[]) => (base: number) => (target.docType === 'graph'
    ? api.graphOps(target.id, base, ops)
    : api.mapOps(target.id, base, ops));

  return {
    apply: (ops) => write(sendOps(ops), true),
    remove: (ids, childMode) => write((base) => (target.docType === 'graph'
      ? api.graphDelete(target.id, base, ids, childMode)
      : api.mapDelete(target.id, base, ids, childMode)), true),
    async undo() {
      if (undoing) return; // serialize: a second press while one is in flight would read the same top revision
      undoing = true;
      try {
        const rev = stack[stack.length - 1];
        if (rev === undefined) return;
        let inverse: Op[];
        try {
          const records = await api.history(target.docType, target.id, rev - 1);
          const record = records.find((r) => r.revision === rev);
          if (record === undefined) {
            drop(rev); // definitive: this write can never be undone, don't block older ones
            onConflict(`Cannot undo: revision ${rev} is no longer in the history`);
            return;
          }
          inverse = invertRecord(record);
        } catch (e) {
          if (e instanceof ApiError && e.status === 400) { drop(rev); onConflict(e.message); return; }
          throw e; // transient (network / 5xx): keep the entry for a retry
        }
        // `write` resolves null on a definitive 400 (already reported); either way the entry is spent. Transient errors throw.
        await write(sendOps(inverse), false);
        drop(rev);
      } finally {
        undoing = false;
      }
    },
    canUndo: () => stack.length > 0,
  };
}
