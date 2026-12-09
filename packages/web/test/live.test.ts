// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeSocket {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  open() { this.onopen?.(); }
  close() { this.onclose?.(); }
  message(o: unknown) { this.onmessage?.({ data: JSON.stringify(o) }); }
}

describe('live', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.resetModules();
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('a throwing subscriber does not stop delivery to the others', async () => {
    const { subscribe } = await import('../src/live');
    const bad = vi.fn(() => { throw new Error('boom'); });
    const good = vi.fn();
    subscribe(bad); subscribe(good);
    FakeSocket.all[0].open();
    FakeSocket.all[0].message({ type: 'chat.changed' });
    expect(bad).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledTimes(1);
  });

  it('shares one socket, delivers events, reconnects with 500ms then 1000ms backoff, emits reconnected', async () => {
    const { subscribe } = await import('../src/live');
    const a = vi.fn(); const b = vi.fn();
    const offA = subscribe(a); subscribe(b);
    expect(FakeSocket.all).toHaveLength(1);
    expect(FakeSocket.all[0]!.url).toMatch(/^ws:\/\/.*\/api\/events$/);
    FakeSocket.all[0]!.open();
    FakeSocket.all[0]!.message({ type: 'chat.changed', projectId: 'p', chatId: 'c' });
    expect(a).toHaveBeenCalledWith({ type: 'chat.changed', projectId: 'p', chatId: 'c' });
    expect(b).toHaveBeenCalledTimes(1);

    FakeSocket.all[0]!.close();
    vi.advanceTimersByTime(499);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);

    FakeSocket.all[1]!.close(); // never opened: backoff doubles
    vi.advanceTimersByTime(999);
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(3);

    offA();
    a.mockClear(); b.mockClear();
    FakeSocket.all[2]!.open();
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledWith({ type: 'reconnected' });
  });

  it('caps backoff at 10s and resets after a successful open', async () => {
    const { subscribe } = await import('../src/live');
    subscribe(() => {});
    for (let i = 0; i < 7; i++) { FakeSocket.all.at(-1)!.close(); vi.advanceTimersByTime(10_000); }
    const n = FakeSocket.all.length;
    FakeSocket.all.at(-1)!.close();
    vi.advanceTimersByTime(9_999);
    expect(FakeSocket.all).toHaveLength(n);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(n + 1);
    FakeSocket.all.at(-1)!.open();
    FakeSocket.all.at(-1)!.close();
    vi.advanceTimersByTime(500);
    expect(FakeSocket.all).toHaveLength(n + 2);
  });

  it('useOnline is false while closed and true once open', async () => {
    const { subscribe, useOnline } = await import('../src/live');
    subscribe(() => {});
    const { result } = renderHook(() => useOnline());
    expect(result.current).toBe(false);
    act(() => FakeSocket.all[0]!.open());
    expect(result.current).toBe(true);
    act(() => FakeSocket.all[0]!.close());
    expect(result.current).toBe(false);
  });

  it('closes the socket when the last subscriber leaves', async () => {
    const { subscribe } = await import('../src/live');
    const off = subscribe(() => {});
    FakeSocket.all[0]!.open();
    const close = vi.spyOn(FakeSocket.all[0]!, 'close');
    off();
    expect(close).toHaveBeenCalled();
  });
});
