import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isFlowEdge, removeStepOps, type ChangeRecord, type Doc, type DocType, type EdgeInput, type NodeKind, type Op } from '@altum/core';
import type { ChildMode } from '../../api';
import { highlightedIds } from '../../model/changes';
import { diffDocs, diffMarks, withGhosts, type DiffMark } from '../../model/diff';
import { newElementId } from '../../model/ids';
import { createMutations, type Mutations } from '../../model/mutations';
import type { CanvasEdit, Selection } from './Canvas';
import { deletePlan, isTextTarget, isUndoKey, nodeDeleteOps } from './edit';
import type { PastView } from './HistoryDrawer';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface DocEditorOptions<D extends Doc> {
  target: { docType: DocType; id: string };
  doc: D | null;
  unseen: ChangeRecord[] | undefined;
  reload: () => Promise<void>;
  /** Parent preselected by the toolbar's add button / pane context menu. */
  defaultParent: string | null;
  /**
   * Called after an add was accepted and before the doc is reloaded (the graph screen opens the new node's parent
   * chain here, so the reload already draws it).
   */
  onAdded?: (id: string, parentId: string | null) => Promise<void>;
  /** A screen-owned dialog is open: keyboard shortcuts (delete, undo) stay off, like for the hook's own dialogs. */
  otherDialogOpen?: boolean;
}

/**
 * Editing, undo, selection, dialogs and the changes/history drawers shared by the graph and architecture screens.
 * Everything is generic over the document; the screens only supply rendering and doc-specific menus.
 */
export function useDocEditor<D extends Doc>({ target, doc, unseen, reload, defaultParent, onAdded, otherDialogOpen = false }: DocEditorOptions<D>) {
  const [toast, setToast] = useState<string | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  const onError = useCallback((m: string) => setToast(m), []);

  // --- changes / history ---
  const [drawer, setDrawer] = useState<'changes' | 'history' | 'drift' | null>(null);
  const [past, setPast] = useState<PastView | null>(null);
  const openDrawer = useCallback((d: 'changes' | 'history' | 'drift' | null) => { setDrawer(d); setPast(null); }, []);
  const drawerRef = useRef(drawer);
  drawerRef.current = drawer;
  const viewing = past !== null;
  const highlights = useMemo(() => highlightedIds(unseen ?? []), [unseen]);
  const changeCount = useMemo(() => (unseen ?? []).reduce((n, r) => n + r.changes.length, 0), [unseen]);
  const diff = useMemo(
    () => (past !== null && past.diff && doc !== null ? diffDocs(past.doc, doc) : null),
    [past, doc],
  );
  const marks = useMemo<Map<string, DiffMark> | undefined>(() => (diff === null ? undefined : diffMarks(diff)), [diff]);
  const shownDoc = useMemo<D | null>(() => {
    if (doc === null) return null;
    if (past === null) return doc;
    if (diff !== null) return withGhosts(doc, past.doc, diff.removed);
    return past.doc as D;
  }, [doc, past, diff]);

  // --- editing ---
  const [selected, setSelected] = useState<Selection>(null);
  const [picker, setPicker] = useState<{ from: string; to: string } | null>(null);
  const [adding, setAdding] = useState<{ parentId: string | null } | null>(null);
  const [deleting, setDeleting] = useState<{ id: string } | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const mutations = useMemo<Mutations>(
    () => createMutations(
      { docType: target.docType, id: target.id },
      () => docRef.current?.revision ?? 0,
      (m) => { setToast(m); void reloadRef.current(); },
    ),
    [target.docType, target.id],
  );

  /** Run a write, refresh the doc, and report whether it was applied (conflicts are toasted by the mutations layer). */
  const write = useCallback(async (run: () => Promise<unknown>): Promise<boolean> => {
    try {
      const r = await run();
      if (r === null) return false; // conflict: the mutations layer already toasted and reloaded
      await reloadRef.current();
      return true;
    } catch (e) {
      setToast(message(e));
      return false;
    }
  }, []);
  const applyOps = useCallback((ops: Op[]) => write(() => mutations.apply(ops)), [write, mutations]);

  /** Delete nodes; steps cascaded away with them have their followers re-linked in the same write. */
  const removeNodes = useCallback((ids: string[], mode: ChildMode): Promise<boolean> => {
    const d = docRef.current;
    const ops = d !== null ? nodeDeleteOps(d, ids, mode) : null;
    return ops !== null ? applyOps(ops) : write(() => mutations.remove(ids, mode));
  }, [applyOps, write, mutations]);

  const requestDelete = useCallback(() => {
    const d = docRef.current;
    if (selected === null || d === null) return;
    if (selected.kind === 'edge') {
      setSelected(null);
      // A flow step: re-link its followers to its own `after` in the same write (one undo entry).
      if (Object.hasOwn(d.edges, selected.id) && isFlowEdge(d.edges[selected.id])) void applyOps(removeStepOps(d, selected.id));
      else void write(() => mutations.remove([selected.id], 'cascade'));
      return;
    }
    if (!Object.hasOwn(d.nodes, selected.id)) return;
    if (deletePlan(d, selected.id).needsDialog) setDeleting({ id: selected.id });
    else {
      setSelected(null);
      void removeNodes([selected.id], 'cascade');
    }
  }, [selected, applyOps, write, mutations, removeNodes]);

  const dialogOpen = picker !== null || adding !== null || deleting !== null || otherDialogOpen;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTextTarget(e.target) || dialogOpen || viewing) return;
      if (isUndoKey(e)) {
        e.preventDefault();
        void write(() => mutations.undo());
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected !== null) {
        e.preventDefault();
        requestDelete();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialogOpen, viewing, selected, mutations, write, requestDelete]);

  const edit = useMemo<CanvasEdit>(() => ({
    selected,
    onSelect: setSelected,
    onReparent: (id, parentId) => applyOps([{ op: 'updateNode', id, set: { parentId } }]),
    onConnect: (from, to) => setPicker({ from, to }),
    onAddChild: (id) => setAdding({ parentId: id }),
    onAddAt: (parentId) => setAdding({ parentId: parentId ?? defaultParent }),
  }), [selected, applyOps, defaultParent]);

  const submitAdd = async (parentId: string | null, kind: NodeKind, name: string) => {
    const d = docRef.current;
    if (d === null) return;
    const id = newElementId(name, new Set(Object.keys(d.nodes)));
    setAdding(null);
    const ok = await write(async () => {
      const r = await mutations.apply([{ op: 'addNode', node: { id, kind, name, ...(parentId !== null ? { parentId } : {}) } }]);
      if (r !== null && onAdded !== undefined) {
        try { await onAdded(id, parentId); } catch (e) { setToast(message(e)); }
      }
      return r;
    });
    if (ok) setSelected({ kind: 'node', id });
  };
  const submitEdge = async (from: string, to: string, edge: Omit<EdgeInput, 'from' | 'to'>) => {
    setPicker(null);
    await applyOps([{ op: 'addEdge', edge: { from, to, ...edge } }]);
  };
  const submitDelete = async (id: string, mode: ChildMode) => {
    setDeleting(null);
    setSelected(null);
    await removeNodes([id], mode);
  };

  return {
    toast, setToast, closeToast, onError,
    drawer, openDrawer, drawerRef, past, setPast, viewing, highlights, changeCount, marks, shownDoc,
    selected, setSelected, picker, setPicker, adding, setAdding, deleting, setDeleting,
    write, applyOps, requestDelete, edit, submitAdd, submitEdge, submitDelete,
  };
}
