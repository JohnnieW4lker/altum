import { describe, expect, it } from 'vitest';
import { newElementId } from '../src/model/ids';

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

describe('newElementId', () => {
  it('kebab-cases the name', () => {
    expect(newElementId('Order Service', new Set())).toBe('order-service');
  });
  it('adds -2, -3 on collision', () => {
    expect(newElementId('Order Service', new Set(['order-service']))).toBe('order-service-2');
    expect(newElementId('Order Service', new Set(['order-service', 'order-service-2']))).toBe('order-service-3');
  });
  it('produces a valid id for non-ASCII and punctuation', () => {
    const id = newElementId('Účet!', new Set());
    expect(id).toMatch(ID_RE);
    expect(id).toBe('ucet');
    expect(newElementId('!!! ???', new Set())).toMatch(ID_RE);
  });
  it('prefixes n- for an empty name', () => {
    expect(newElementId('', new Set()).startsWith('n-')).toBe(true);
    expect(newElementId('', new Set())).toMatch(ID_RE);
  });
  it('caps the length and still matches after a suffix', () => {
    const long = 'a'.repeat(300);
    const id = newElementId(long, new Set());
    expect(id.length).toBeLessThanOrEqual(90);
    const id2 = newElementId(long, new Set([id]));
    expect(id2.length).toBeLessThanOrEqual(100);
    expect(id2).toMatch(ID_RE);
  });
});
