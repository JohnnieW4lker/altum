import { useEffect, useSyncExternalStore } from 'react';
import type { AltumEvent } from './api';

export type LiveEvent = AltumEvent | { type: 'reconnected' };

const MIN_DELAY = 500;
const MAX_DELAY = 10_000;

const subscribers = new Set<(e: LiveEvent) => void>();
const statusListeners = new Set<() => void>();
let users = 0; // subscribers + mounted useOnline hooks keep the shared socket alive
let socket: WebSocket | null = null;
let online = false;
let wasDown = false;
let delay = MIN_DELAY;
let timer: ReturnType<typeof setTimeout> | null = null;

function setOnline(v: boolean): void {
  if (online === v) return;
  online = v;
  for (const l of statusListeners) l();
}

function emit(e: LiveEvent): void {
  for (const fn of [...subscribers]) {
    try { fn(e); } catch { /* one failing subscriber must not starve the rest */ }
  }
}

function connect(): void {
  timer = null;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/api/events`);
  socket = ws;
  ws.onopen = () => {
    delay = MIN_DELAY;
    setOnline(true);
    if (wasDown) emit({ type: 'reconnected' });
    wasDown = false;
  };
  ws.onmessage = (m) => {
    try { emit(JSON.parse(String(m.data)) as AltumEvent); } catch { /* ignore malformed frames */ }
  };
  ws.onerror = () => { /* a close event always follows */ };
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    wasDown = true;
    setOnline(false);
    if (users > 0) {
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, MAX_DELAY);
    }
  };
}

function retain(): () => void {
  users++;
  if (socket === null && timer === null) connect();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    users--;
    if (users > 0) return;
    if (timer !== null) { clearTimeout(timer); timer = null; }
    const ws = socket;
    socket = null;
    wasDown = false;
    delay = MIN_DELAY;
    if (ws !== null) { ws.onclose = null; ws.close(); }
    setOnline(false);
  };
}

/** Subscribe to workspace events over the page's single shared WebSocket. Returns an unsubscribe function. */
export function subscribe(fn: (e: LiveEvent) => void): () => void {
  subscribers.add(fn);
  const release = retain();
  return () => { subscribers.delete(fn); release(); };
}

/** True while the live socket is connected. */
export function useOnline(): boolean {
  useEffect(() => retain(), []);
  return useSyncExternalStore(
    (l) => { statusListeners.add(l); return () => { statusListeners.delete(l); }; },
    () => online,
    () => false,
  );
}
