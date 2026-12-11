import { describe, expect, it } from 'vitest';
import { LANE_HEADER, MARGIN, MIN_SEP, SEP, crowdedGaps, routeArrows, routeSteps, stepObstacles, widenChannels, type Obstacle } from '../src/screens/graph/gutter';
import type { Rect } from '../src/screens/graph/floating';
import type { Pt } from '../src/screens/graph/routing';

const card = (id: string, x: number, y: number, width = 200, height = 60): Obstacle => ({ id, rect: { x, y, width, height } });
const endsOf = (obs: Obstacle[]) => new Map(obs.map((o) => [o.id, o.rect]));

/** Whether the segment p–q passes strictly through the inside of r. */
function crossesInside(p: Pt, q: Pt, r: Rect): boolean {
  const eps = 0.01;
  if (p.x === q.x) {
    const lo = Math.min(p.y, q.y), hi = Math.max(p.y, q.y);
    return p.x > r.x + eps && p.x < r.x + r.width - eps && hi > r.y + eps && lo < r.y + r.height - eps;
  }
  const lo = Math.min(p.x, q.x), hi = Math.max(p.x, q.x);
  return p.y > r.y + eps && p.y < r.y + r.height - eps && hi > r.x + eps && lo < r.x + r.width - eps;
}

function expectClean(pts: Pt[], obstacles: Obstacle[], ends: [string, string]) {
  expect(pts.length).toBeGreaterThanOrEqual(2);
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i], q = pts[i + 1];
    expect(p.x === q.x || p.y === q.y, `segment ${i} axis-aligned`).toBe(true);
    for (const o of obstacles) {
      // The first and last segments leave and enter their own cards.
      const own = (i === 0 && o.id === ends[0]) || (i === pts.length - 2 && o.id === ends[1]);
      if (!own) expect(crossesInside(p, q, o.rect), `segment ${i} crosses ${o.id}`).toBe(false);
    }
  }
}

const length = (pts: Pt[]) => pts.slice(1).reduce((t, p, i) => t + Math.abs(p.x - pts[i].x) + Math.abs(p.y - pts[i].y), 0);

describe('routeArrows', () => {
  it('draws one straight segment between facing cards with nothing between', () => {
    const obs = [card('a', 0, 0), card('b', 0, 200)];
    const r = routeArrows(obs, endsOf(obs), [{ id: 'e', from: 'a', to: 'b' }]).get('e')!;
    expect(r).toEqual([{ x: 100, y: 60 }, { x: 100, y: 200 }]);
  });

  it('goes through the gap beside a card in the way instead of around everything', () => {
    // Three columns; the arrow goes from the left column to the right one past a middle card.
    const obs = [card('a', 0, 0), card('mid', 260, 0, 200, 300), card('b', 520, 240), card('far', 260, -400, 200, 300)];
    const r = routeArrows(obs, endsOf(obs), [{ id: 'e', from: 'a', to: 'b' }]).get('e')!;
    expectClean(r, obs, ['a', 'b']);
    const manhattan = Math.abs(620 - 100) + Math.abs(270 - 30);
    expect(length(r)).toBeLessThan(1.6 * manhattan);
  });

  it('keeps every segment off every card in a busy grid', () => {
    const obs: Obstacle[] = [];
    for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) obs.push(card(`n${c}${row}`, c * 300, row * 140));
    const arrows = [
      { id: 'e1', from: 'n00', to: 'n33' }, { id: 'e2', from: 'n30', to: 'n03' }, { id: 'e3', from: 'n11', to: 'n22' },
      { id: 'e4', from: 'n02', to: 'n31' }, { id: 'e5', from: 'n13', to: 'n20' },
    ];
    const routes = routeArrows(obs, endsOf(obs), arrows);
    for (const a of arrows) expectClean(routes.get(a.id)!, obs, [a.from, a.to]);
  });

  it('draws two arrows between the same cards as separate parallel lines', () => {
    const obs = [card('a', 0, 0), card('b', 400, 300)];
    const routes = routeArrows(obs, endsOf(obs), [{ id: 'x', from: 'a', to: 'b' }, { id: 'y', from: 'a', to: 'b' }]);
    const x = routes.get('x')!, y = routes.get('y')!;
    expect(x[0]).not.toEqual(y[0]);
    expect(x[x.length - 1]).not.toEqual(y[y.length - 1]);
    // No point of one lies on the other.
    const key = (p: Pt) => `${p.x},${p.y}`;
    const xs = new Set(x.map(key));
    expect(y.some((p) => xs.has(key(p)))).toBe(false);
  });

  it('spreads arrows sharing a gap across it', () => {
    // Two columns of cards with a 120px gap; three arrows run down that gap from the top row to the bottom row.
    const obs = [
      card('a1', 0, 0), card('a2', 0, 100), card('a3', 0, 200), card('wall', 0, 300, 200, 300),
      card('b1', 320, 0, 200, 300), card('t1', 0, 700), card('t2', 0, 800), card('t3', 0, 900),
    ];
    const arrows = [{ id: 'e1', from: 'a1', to: 't1' }, { id: 'e2', from: 'a2', to: 't2' }, { id: 'e3', from: 'a3', to: 't3' }];
    const routes = routeArrows(obs, endsOf(obs), arrows);
    const gapXs = arrows.map((a) => {
      const r = routes.get(a.id)!;
      expectClean(r, obs, [a.from, a.to]);
      // The vertical run that passes the wall.
      const run = r.slice(1).findIndex((p, i) => p.x === r[i].x && Math.min(p.y, r[i].y) <= 310 && Math.max(p.y, r[i].y) >= 590);
      expect(run, `${a.id} passes the wall in one run`).toBeGreaterThanOrEqual(0);
      return r[run].x;
    }).sort((p, q) => p - q);
    for (let i = 1; i < gapXs.length; i++) expect(gapXs[i] - gapXs[i - 1]).toBeGreaterThanOrEqual(MIN_SEP);
  });

  it('leaves out an arrow whose target is walled in', () => {
    const obs = [
      card('a', 0, 0), card('b', 400, 400, 100, 40),
      card('n', 380, 360, 140, 20), card('s', 380, 460, 140, 20), card('w', 360, 360, 20, 120), card('e', 520, 360, 20, 120),
    ];
    // The walls sit closer than 2 × MARGIN to b, so no stub point is free.
    expect(MARGIN).toBeGreaterThan(0);
    expect(routeArrows(obs, endsOf(obs), [{ id: 'z', from: 'a', to: 'b' }]).has('z')).toBe(false);
  });

  it('skips arrows whose ends overlap', () => {
    const obs = [card('outer', 0, 0, 400, 400), card('inner', 50, 50)];
    expect(routeArrows(obs, endsOf(obs), [{ id: 'z', from: 'inner', to: 'outer' }]).size).toBe(0);
  });

  it('routes 150 cards and 150 arrows quickly', () => {
    const obs: Obstacle[] = [];
    for (let c = 0; c < 10; c++) for (let row = 0; row < 15; row++) obs.push(card(`n${c}_${row}`, c * 280, row * 120, 200, 60));
    const arrows = Array.from({ length: 150 }, (_, i) => ({ id: `e${i}`, from: `n${i % 10}_${(i * 7) % 15}`, to: `n${(i * 3 + 1) % 10}_${(i * 11 + 3) % 15}` }));
    const t0 = performance.now();
    const routes = routeArrows(obs, endsOf(obs), arrows);
    const ms = performance.now() - t0;
    expect(routes.size).toBeGreaterThan(140);
    expect(ms).toBeLessThan(1500);
  });
});

describe('stepObstacles and routeSteps', () => {
  it('lets open architecture boxes block nothing, closed ones whole', () => {
    const rects = new Map<string, Rect>([
      ['arch:l', { x: 0, y: 0, width: 300, height: 500 }], ['c', { x: 20, y: 60, width: 200, height: 60 }],
      ['arch:closed', { x: 400, y: 0, width: 200, height: 60 }],
    ]);
    const obs = stepObstacles([{ id: 'arch:l' }, { id: 'c', parentId: 'arch:l' }, { id: 'arch:closed' }], rects);
    expect(obs.map((o) => o.id)).toEqual(['c', 'arch:closed']);
  });

  it('blocks cards whole and open boxes only by their header strip', () => {
    const rects = new Map<string, Rect>([['lane', { x: 0, y: 0, width: 300, height: 500 }], ['c', { x: 20, y: 60, width: 200, height: 60 }]]);
    const obs = stepObstacles([{ id: 'lane' }, { id: 'c', parentId: 'lane' }], rects);
    expect(obs).toEqual([{ id: 'lane', rect: { x: 0, y: 0, width: 300, height: LANE_HEADER } }, { id: 'c', rect: rects.get('c') }]);
  });

  it('crosses a lane between two others instead of going around it', () => {
    const lanes = ['l1', 'l2', 'l3'].map((id, i) => ({ id, rect: { x: i * 320, y: 0, width: 260, height: 600 } }));
    const rects = new Map<string, Rect>([
      ...lanes.map((l) => [l.id, l.rect] as [string, Rect]),
      ['a', { x: 20, y: 80, width: 200, height: 60 }], ['m', { x: 340, y: 80, width: 200, height: 60 }], ['b', { x: 660, y: 300, width: 200, height: 60 }],
    ]);
    const nodes = [{ id: 'l1' }, { id: 'l2' }, { id: 'l3' }, { id: 'a', parentId: 'l1' }, { id: 'm', parentId: 'l2' }, { id: 'b', parentId: 'l3' }];
    const step = (id: string, from: string, to: string, n: string) => ({ id, from, to, kinds: ['flow'], count: 1, variant: 'step' as const, stepNumbers: [n] });
    const routes = routeSteps([step('s1', 'a', 'b', '1')] as never, nodes, rects);
    const r = routes.get('s1')!;
    // Never above the lane headers (the old router went over the top of everything).
    expect(Math.min(...r.map((p) => p.y))).toBeGreaterThan(LANE_HEADER);
    expect(Math.max(...r.map((p) => p.y))).toBeLessThan(600);
  });
});

describe('crowdedGaps and widenChannels', () => {
  // Two lanes side by side with a 40px gap; four arrows run down that gap past a tall card.
  const lanes = { l1: { x: 0, y: 0, width: 240, height: 900 }, l2: { x: 280, y: 0, width: 240, height: 900 } };
  const kids = {
    a1: { x: 20, y: 60, width: 200, height: 40 }, a2: { x: 20, y: 110, width: 200, height: 40 },
    a3: { x: 20, y: 160, width: 200, height: 40 }, a4: { x: 20, y: 210, width: 200, height: 40 },
    wall: { x: 20, y: 270, width: 200, height: 300 },
    t1: { x: 20, y: 640, width: 200, height: 40 }, t2: { x: 20, y: 690, width: 200, height: 40 },
    t3: { x: 20, y: 740, width: 200, height: 40 }, t4: { x: 20, y: 790, width: 200, height: 40 },
    other: { x: 20, y: 270, width: 200, height: 300 },
  };
  const nodes: { id: string; parentId?: string }[] = [{ id: 'l1' }, { id: 'l2' }, ...Object.keys(kids).map((id) => ({ id, parentId: id === 'other' ? 'l2' : 'l1' }))];
  const boxes: Record<string, { x: number; y: number; width: number; height: number }> = { ...lanes, ...kids };
  const absRects = () => {
    const m = new Map<string, Rect>();
    for (const n of nodes) {
      const b = boxes[n.id], p = n.parentId !== undefined ? boxes[n.parentId] : { x: 0, y: 0 };
      m.set(n.id, { x: p.x + b.x, y: p.y + b.y, width: b.width, height: b.height });
    }
    return m;
  };
  const arrows = [1, 2, 3, 4].map((i) => ({ id: `e${i}`, from: `a${i}`, to: `t${i}` }));

  it('widens a gap too narrow for the arrows in it, moving what lies past it and growing what spans it', () => {
    const rects = absRects();
    const obs = stepObstacles(nodes, rects);
    const routes = routeArrows(obs, rects, arrows);
    const gaps = crowdedGaps(routes, obs);
    expect(gaps.x.size).toBeGreaterThan(0);
    const out = widenChannels(boxes, nodes, rects, gaps);
    const added = [...gaps.x.values()].reduce((t, v) => t + v, 0);
    // Cards keep their size.
    expect(out.wall.width).toBe(200);
    // Lane 2 (past the gap) moved right by everything inserted before it; its child stays put inside it.
    expect(out.l2.x).toBeGreaterThan(lanes.l2.x);
    expect(out.other).toEqual(kids.other);
    // Routing again on the widened layout: the arrows past the wall are at least SEP − 1 apart.
    const after = new Map<string, Rect>();
    for (const n of nodes) {
      const b = out[n.id], p = n.parentId !== undefined ? out[n.parentId] : { x: 0, y: 0 };
      after.set(n.id, { x: p.x + b.x, y: p.y + b.y, width: b.width!, height: b.height! });
    }
    expect(added).toBeGreaterThan(0);
    const again = routeArrows(stepObstacles(nodes, after), after, arrows);
    const runs = arrows.map((a) => {
      const r = again.get(a.id)!;
      const i = r.slice(1).findIndex((p, k) => p.x === r[k].x && Math.min(p.y, r[k].y) <= 300 && Math.max(p.y, r[k].y) >= 560);
      return r[i].x;
    }).sort((p, q) => p - q);
    for (let i = 1; i < runs.length; i++) expect(runs[i] - runs[i - 1]).toBeGreaterThanOrEqual(SEP - 1);
  });

  it('changes nothing when every gap has room', () => {
    const rects = new Map<string, Rect>([['a', { x: 0, y: 0, width: 200, height: 60 }], ['b', { x: 0, y: 300, width: 200, height: 60 }]]);
    const obs = stepObstacles([{ id: 'a' }, { id: 'b' }], rects);
    const gaps = crowdedGaps(routeArrows(obs, rects, [{ id: 'e', from: 'a', to: 'b' }]), obs);
    expect(gaps.x.size + gaps.y.size).toBe(0);
  });
});

describe('route hygiene', () => {
  it('never returns repeated points or two collinear runs in a row', () => {
    const obs: Obstacle[] = [];
    for (let c = 0; c < 5; c++) for (let row = 0; row < 6; row++) obs.push(card(`n${c}_${row}`, c * 260, row * 110, 200, 60));
    const arrows = Array.from({ length: 40 }, (_, i) => ({ id: `e${i}`, from: `n${i % 5}_${(i * 7) % 6}`, to: `n${(i * 3 + 1) % 5}_${(i * 5 + 2) % 6}` }));
    for (const pts of routeArrows(obs, endsOf(obs), arrows).values()) {
      for (let i = 0; i + 1 < pts.length; i++) expect(pts[i].x === pts[i + 1].x && pts[i].y === pts[i + 1].y).toBe(false);
      for (let i = 0; i + 2 < pts.length; i++) {
        const [a, b, c] = [pts[i], pts[i + 1], pts[i + 2]];
        expect((a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y)).toBe(false);
      }
    }
  });
});
