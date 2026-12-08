export class TypedEmitter<E> {
  private listeners = new Set<(e: E) => void>();

  on(fn: (e: E) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  /** Listener errors are swallowed: an event must never break the write that emitted it. */
  emit(e: E): void {
    for (const fn of [...this.listeners]) {
      try { fn(e); } catch { /* ignored */ }
    }
  }
}
