import { describe, expect, it } from 'vitest';
import type { CanvasNode } from '../src/model/canvas';
import { CARD, cardSize, lineCount, nameSegments } from '../src/ui/cardSize';

const mono = (t: string, font: string) => t.length * (font.includes('11px') ? 6 : 7);
const leaf = (name: string, description = '', extra: Partial<CanvasNode['data']> = {}): CanvasNode => ({
  id: 'n', kind: 'node',
  data: { name, nodeKind: 'class', status: 'proposed', description, dimmed: false, hiddenClassCount: 0, progress: null, isBlock: false, ...extra },
} as CanvasNode);

describe('card size', () => {
  it('breaks class names at camelCase, acronyms and namespace separators', () => {
    expect(nameSegments('PairRetailAssortmentHandler')).toEqual(['Pair', 'Retail', 'Assortment', 'Handler']);
    expect(nameSegments('HTTPClient')).toEqual(['HTTP', 'Client']);
    expect(nameSegments('odoo:pair-retail')).toEqual(['odoo:', 'pair-', 'retail']);
    expect(nameSegments('App\\Odoo\\Sync').join('')).toBe('App\\Odoo\\Sync');
  });

  it('counts wrapped lines greedily', () => {
    expect(lineCount(['aaaa', 'bbbb'], 56, '600 12px', mono)).toBe(1);
    expect(lineCount(['aaaa', 'bbbb'], 50, '600 12px', mono)).toBe(2);
    expect(lineCount(['a'.repeat(20)], 50, '600 12px', mono)).toBe(3);
  });

  it('a short name with no description keeps the minimum height', () => {
    expect(cardSize(leaf('Order'), mono)).toEqual({ width: CARD.leafWidth, height: CARD.minHeight });
  });

  it('a long name grows the card so every line of it shows', () => {
    const desc = 'word '.repeat(200);
    const one = cardSize(leaf('Order', desc), mono).height;
    const long = cardSize(leaf('PairRetailAssortmentProductWithOdooCommandHandlerFactory', desc), mono).height;
    expect(long - one).toBeGreaterThanOrEqual(2 * CARD.nameLine);
  });

  it('the description adds at most two lines', () => {
    const name = 'PairRetailAssortmentProductWithOdooCommandHandlerFactory';
    const short = cardSize(leaf(name, 'one line'), mono).height;
    const long = cardSize(leaf(name, 'word '.repeat(200)), mono).height;
    expect(long - short).toBe(CARD.descLine);
  });

  it('helper cards are narrower', () => {
    expect(cardSize(leaf('Order', '', { role: 'helper' }), mono).width).toBe(CARD.helperWidth);
  });
});
