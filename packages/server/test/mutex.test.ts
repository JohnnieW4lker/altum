import { describe, it, expect } from 'vitest';
import { KeyedMutex } from '../src/mutex.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('KeyedMutex', () => {
  it('serialises same key', async () => {
    const m = new KeyedMutex();
    let active = 0, max = 0;
    const job = async () => { active++; max = Math.max(max, active); await sleep(10); active--; };
    await Promise.all([m.run('k', job), m.run('k', job), m.run('k', job)]);
    expect(max).toBe(1);
  });
  it('different keys overlap', async () => {
    const m = new KeyedMutex();
    let active = 0, max = 0;
    const job = async () => { active++; max = Math.max(max, active); await sleep(20); active--; };
    await Promise.all([m.run('a', job), m.run('b', job)]);
    expect(max).toBe(2);
  });
  it('continues after a failure and returns values', async () => {
    const m = new KeyedMutex();
    await expect(m.run('k', async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(await m.run('k', async () => 5)).toBe(5);
  });
});
