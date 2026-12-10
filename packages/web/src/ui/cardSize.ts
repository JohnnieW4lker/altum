import type { CanvasNode } from '../model/canvas';

/**
 * Card geometry, shared by the card's CSS (`.node-card` in styles.css) and the layout: a card is sized from its own
 * text so its whole name shows (wrapped at word, camelCase and namespace breaks) with up to two lines of description.
 * Keep these numbers in step with the CSS.
 */
export const CARD = {
  leafWidth: 240, helperWidth: 210,
  border: 2.5, mainBorder: 3.5, padX: 8, padY: 6,
  nameLine: 16, descLine: 15, metaLine: 15, gap: 6, icon: 16, button: 20,
  descLines: 2, minHeight: 56,
  font: { name: '600 12px', helperName: '600 11px', desc: '400 11.5px' },
  family: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
} as const;

/**
 * Pieces of a class name between which a line may break: after a namespace or path separator, before a capital that
 * starts a word (`PairRetail|Assortment`, `HTTP|Client`), and at spaces.
 */
export function nameSegments(name: string): string[] {
  const parts = name.split(/(?<=[\\/:._\-\s])|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/);
  return parts.filter((p) => p !== '');
}

type Measure = (text: string, font: string) => number;

let ctx: OffscreenCanvasRenderingContext2D | null | undefined;
/** Text width in px: the browser's own measure when it has one, else an average glyph width (tests, SSR). */
export const measureText: Measure = (text, font) => {
  if (ctx === undefined) ctx = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
  if (ctx === null) return text.length * parseFloat(font.split(' ')[1]) * 0.6;
  ctx.font = `${font} ${CARD.family}`;
  return ctx.measureText(text).width;
};

/** Lines `segments` take when filled greedily into `width` (a segment wider than a line breaks anywhere). */
export function lineCount(segments: readonly string[], width: number, font: string, measure: Measure = measureText): number {
  let lines = 1, used = 0;
  for (const s of segments) {
    let w = measure(s, font);
    if (used > 0 && used + w > width) { lines++; used = 0; }
    while (w > width) { lines++; w -= width; }
    used += w;
  }
  return lines;
}

/** Words of a description, each a break point, with its spacing kept. */
const words = (text: string): string[] => text.split(/(?<=\s)/);

const cache = new Map<string, { width: number; height: number }>();

/** Width and height of a card for this node (boxes keep their fixed size; their children size them). */
export function cardSize(n: CanvasNode, measure: Measure = measureText): { width: number; height: number } {
  if (measure !== measureText) return size(n, measure);
  const d = n.data;
  const key = [d.name, d.description, d.role ?? '', (d.steps ?? []).join(','), d.progress === null ? '' : `${d.progress.done}/${d.progress.total}`,
    d.isBlock, d.nodeKind ?? '', d.hiddenClassCount, (d.touchedBy ?? []).length].join('\u0000');
  let hit = cache.get(key);
  if (hit === undefined) {
    if (cache.size > 5000) cache.clear();
    hit = size(n, measure);
    cache.set(key, hit);
  }
  return hit;
}

function size(n: CanvasNode, measure: Measure): { width: number; height: number } {
  const d = n.data;
  const helper = d.role === 'helper';
  const width = helper ? CARD.helperWidth : CARD.leafWidth;
  const border = d.role === 'main' ? CARD.mainBorder : CARD.border;
  const inner = width - 2 * border - 2 * CARD.padX;
  // Head row: icon, name, then the step badge (capped at 45%), progress and buttons.
  const steps = d.role === 'main' ? d.steps ?? [] : [];
  // Badge digits are tabular (wider than the measured text): allow 10% more.
  const badge = steps.length > 0 ? Math.min(inner * 0.45, measure(steps.join(', '), '700 11px') * 1.1 + 14) + CARD.gap : 0;
  const progress = d.progress !== null && d.progress.total > 0 ? measure(`${d.progress.done}/${d.progress.total}`, '400 12px') + CARD.gap : 0;
  const buttons = (d.isBlock ? 2 : 0) * (CARD.button + CARD.gap);
  const nameWidth = inner - (d.nodeKind !== null ? CARD.icon + CARD.gap : 0) - badge - progress - buttons - 4;
  const nameFont = helper ? CARD.font.helperName : CARD.font.name;
  const nameLines = lineCount(nameSegments(d.name), Math.max(nameWidth, 40), nameFont, measure);
  const desc = d.description.trim();
  const descLines = desc === '' ? 0 : Math.min(CARD.descLines, lineCount(words(desc), inner - 2, CARD.font.desc, measure));
  const meta = (d.hiddenClassCount > 0 ? 1 : 0) + (d.touchedBy !== undefined && d.touchedBy.length > 0 ? 1 : 0);
  const height = 2 * border + 2 * CARD.padY + nameLines * CARD.nameLine + (descLines > 0 ? 2 + descLines * CARD.descLine : 0) + meta * CARD.metaLine;
  return { width, height: Math.max(CARD.minHeight, Math.ceil(height)) };
}
