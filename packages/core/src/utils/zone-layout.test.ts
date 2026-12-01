import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ZONE_LAYOUT,
  isAutoZoneLayout,
  orderZoneEntities,
  orderZoneListEntities,
  planZoneGrid,
  planZoneListAsFree,
  readZoneGridOrder,
  reorderZoneListEntities,
  sanitizeZoneOrder,
  ZONE_GRID_HEADER,
  ZONE_GRID_PADDING,
  ZONE_LAYOUTS,
  ZONE_MIN_HEIGHT,
  zoneGridColumns,
  zoneGridDropIndex,
  zoneGridWidthOnSwitch,
  zoneLayoutOf,
} from './zone-layout';

const items = (heights: number[]) => heights.map((height, i) => ({ id: `b${i}`, height }));

describe('zoneLayoutOf', () => {
  it('treats missing and unknown layouts as the deployment default, a list', () => {
    expect(DEFAULT_ZONE_LAYOUT).toBe('list');
    expect(zoneLayoutOf(undefined)).toBe(DEFAULT_ZONE_LAYOUT);
    expect(zoneLayoutOf({})).toBe(DEFAULT_ZONE_LAYOUT);
    expect(zoneLayoutOf({ layout: 'masonry' as never })).toBe(DEFAULT_ZONE_LAYOUT);
  });

  it('reads every stored layout as itself, so a zone set to free stays free', () => {
    for (const layout of ZONE_LAYOUTS) expect(zoneLayoutOf({ layout })).toBe(layout);
    expect(zoneLayoutOf({ layout: 'free' })).toBe('free');
    expect(zoneLayoutOf({ layout: 'list' })).toBe('list');
  });
});

describe('isAutoZoneLayout', () => {
  it('counts only the layouts that place cards in slots', () => {
    expect(ZONE_LAYOUTS.filter(isAutoZoneLayout)).toEqual(['row', 'column', 'grid']);
    expect(isAutoZoneLayout('list')).toBe(false);
    expect(isAutoZoneLayout('free')).toBe(false);
  });
});

describe('orderZoneListEntities', () => {
  const member = (id: string, zoneAddedAt?: string, name = id) => ({ id, zoneAddedAt, name });

  it('shows branches the zone has not ordered newest first', () => {
    const ordered = orderZoneListEntities(undefined, [
      member('old', '2026-01-01T00:00:00.000Z'),
      member('new', '2026-03-01T00:00:00.000Z'),
      member('mid', '2026-02-01T00:00:00.000Z'),
    ]);
    expect(ordered.map((item) => item.id)).toEqual(['new', 'mid', 'old']);
  });

  it('puts memberships with no join time after dated ones, by name', () => {
    const ordered = orderZoneListEntities(
      [],
      [
        member('z', undefined, 'zebra'),
        member('dated', '2026-01-01T00:00:00.000Z'),
        member('a', undefined, 'apple'),
      ]
    );
    expect(ordered.map((item) => item.id)).toEqual(['dated', 'a', 'z']);
  });

  it('keeps the stored order below new arrivals and ignores ids no longer in the zone', () => {
    const ordered = orderZoneListEntities(
      ['c', 'gone', 'card-1', 'a'],
      [
        member('a', '2026-03-01T00:00:00.000Z'),
        member('fresh', '2026-01-01T00:00:00.000Z'),
        member('c', '2026-02-01T00:00:00.000Z'),
      ]
    );
    expect(ordered.map((item) => item.id)).toEqual(['fresh', 'c', 'a']);
  });
});

describe('planZoneListAsFree', () => {
  // A free zone shows branch cards at their own width, whatever the slot.
  const CARD_WIDTH = 500;
  const overlaps = (plan: ReturnType<typeof planZoneListAsFree>, heights: number[]) => {
    const boxes = heights.map((height, i) => ({ ...plan.positions.get(`b${i}`)!, height }));
    return boxes.some((a, i) =>
      boxes.some(
        (b, j) =>
          i < j &&
          a.x < b.x + CARD_WIDTH &&
          b.x < a.x + CARD_WIDTH &&
          a.y < b.y + b.height &&
          b.y < a.y + a.height
      )
    );
  };

  it('lays the cards out in list order without overlap at any zone width', () => {
    const heights = [200, 420, 260, 200, 330, 200, 200];
    for (const zoneWidth of [300, 540, 700, 1080, 1500, 1620, 2400, 5400]) {
      const plan = planZoneListAsFree(zoneWidth, items(heights));
      expect(plan.columnWidth).toBeGreaterThanOrEqual(CARD_WIDTH);
      expect(overlaps(plan, heights)).toBe(false);
      expect(plan.positions.get('b0')).toEqual({ x: ZONE_GRID_PADDING, y: ZONE_GRID_HEADER });
      expect(plan.contentWidth).toBeGreaterThanOrEqual(
        Math.max(...[...plan.positions.values()].map((p) => p.x)) + CARD_WIDTH
      );
    }
  });

  it('uses one column for a single card or a zone narrower than two cards', () => {
    expect(new Set(planZoneListAsFree(2000, items([200])).columns.values())).toEqual(new Set([0]));
    expect(new Set(planZoneListAsFree(700, items([200, 200, 200])).columns.values())).toEqual(
      new Set([0])
    );
    expect(new Set(planZoneListAsFree(1080, items([200, 200, 200])).columns.values())).toEqual(
      new Set([0, 1])
    );
  });
});

describe('reorderZoneListEntities', () => {
  it('places the moved branch before or after the row it was dropped on', () => {
    expect(reorderZoneListEntities(['a', 'b', 'c'], undefined, 'c', 'a', 'before')).toEqual([
      'c',
      'a',
      'b',
    ]);
    expect(reorderZoneListEntities(['a', 'b', 'c'], undefined, 'a', 'b', 'after')).toEqual([
      'b',
      'a',
      'c',
    ]);
  });

  it('keeps ids the zone listed but the list does not show, after the shown ones', () => {
    expect(
      reorderZoneListEntities(['a', 'b'], ['card-1', 'a', 'hidden', 'b'], 'b', 'a', 'before')
    ).toEqual(['b', 'a', 'card-1', 'hidden']);
  });

  it('writes nothing when the drop leaves the order as shown', () => {
    expect(reorderZoneListEntities(['a', 'b', 'c'], undefined, 'b', 'a', 'after')).toBeUndefined();
    expect(reorderZoneListEntities(['a', 'b', 'c'], undefined, 'b', 'c', 'before')).toBeUndefined();
    expect(reorderZoneListEntities(['a', 'b'], undefined, 'a', 'a', 'after')).toBeUndefined();
    expect(reorderZoneListEntities(['a', 'b'], undefined, 'x', 'a', 'after')).toBeUndefined();
  });
});

describe('zoneGridColumns', () => {
  it('fills a grid zone with the fewest columns that stay within the maximum width', () => {
    expect(zoneGridColumns('grid', 1060, 9)).toEqual({ count: 2, width: 500 });
    expect(zoneGridColumns('grid', 1600, 9)).toEqual({ count: 3, width: 506 });
    expect(zoneGridColumns('grid', 1140, 9)).toEqual({ count: 2, width: 540 });
    expect(zoneGridColumns('grid', 1200, 9)).toEqual({ count: 3, width: 373 });
  });

  it('never shows more grid columns than cards, so a few cards stretch instead', () => {
    expect(zoneGridColumns('grid', 2600, 3)).toEqual({ count: 3, width: 560 });
  });

  it('keeps at least two grid columns, at no less than the minimum width', () => {
    expect(zoneGridColumns('grid', 400)).toEqual({ count: 2, width: 320 });
    expect(planZoneGrid('grid', 400, items([100])).contentWidth).toBe(700);
  });

  it('fits a column to a narrow zone instead of widening it', () => {
    expect(zoneGridColumns('column', 370)).toEqual({ count: 1, width: 330 });
    expect(planZoneGrid('column', 370, items([100])).contentWidth).toBe(370);
    expect(zoneGridColumns('column', 1580).width).toBe(560);
  });

  it('gives a row one column per card', () => {
    expect(zoneGridColumns('row', 1060, 2)).toEqual({ count: 2, width: 500 });
    expect(zoneGridColumns('row', 400, 3)).toEqual({ count: 3, width: 320 });
  });
});

describe('planZoneGrid', () => {
  it('assigns item n to column n mod columns and stacks on the 20px grid', () => {
    const plan = planZoneGrid('grid', 1060, items([150, 300, 210]));
    expect(plan.columns.get('b0')).toBe(0);
    expect(plan.columns.get('b1')).toBe(1);
    expect(plan.columns.get('b2')).toBe(0);
    expect(plan.positions.get('b0')).toEqual({ x: ZONE_GRID_PADDING, y: ZONE_GRID_HEADER });
    expect(plan.positions.get('b1')).toEqual({ x: ZONE_GRID_PADDING + 520, y: ZONE_GRID_HEADER });
    // 80 + 150 + 20 = 250, snapped up to 260.
    expect(plan.positions.get('b2')).toEqual({ x: ZONE_GRID_PADDING, y: 260 });
    // Column 0 ends at 260 + 210 = 470; plus padding, snapped = 500.
    expect(plan.contentHeight).toBe(500);
  });

  it('moves only the items below a grown item in its own column', () => {
    const before = planZoneGrid('grid', 1060, items([150, 150, 150, 150, 150]));
    const after = planZoneGrid('grid', 1060, items([150, 260, 150, 150, 150]));
    const moved = [...before.positions.keys()].filter(
      (id) => before.positions.get(id)?.y !== after.positions.get(id)?.y
    );
    expect(moved).toEqual(['b3']);
    expect([...after.columns]).toEqual([...before.columns]);
  });

  it('is idempotent for the same input', () => {
    const input = items([180, 240, 90, 400]);
    expect(planZoneGrid('grid', 1600, input)).toEqual(planZoneGrid('grid', 1600, input));
  });

  it('stacks a column', () => {
    const plan = planZoneGrid('column', 1600, items([100, 100]));
    expect(plan.positions.get('b1')).toEqual({ x: ZONE_GRID_PADDING, y: 200 });
  });

  it('lines a row up side by side, as wide as its cards', () => {
    const plan = planZoneGrid('row', 1060, items([150, 300]));
    expect(plan.positions.get('b1')).toEqual({ x: ZONE_GRID_PADDING + 520, y: ZONE_GRID_HEADER });
    expect(plan.contentWidth).toBe(1060);
    expect(plan.contentHeight).toBe(400);
  });

  it('keeps room for one card in an empty or short zone', () => {
    expect(ZONE_MIN_HEIGHT).toBe(300);
    expect(planZoneGrid('grid', 1060, []).contentHeight).toBe(ZONE_MIN_HEIGHT);
    expect(planZoneGrid('row', 1060, items([120])).contentHeight).toBe(ZONE_MIN_HEIGHT);
  });

  it('treats unusable heights as zero', () => {
    const plan = planZoneGrid('column', 600, items([Number.NaN, -5, 100]));
    expect(plan.positions.get('b1')?.y).toBe(100);
    expect(plan.positions.get('b2')?.y).toBe(120);
  });
});

describe('readZoneGridOrder', () => {
  const ids = (list: Array<{ id: string }>) => list.map((item) => item.id);

  it('reads positions saved from a grid back in the same order', () => {
    const order = ['a', 'b', 'c', 'd', 'e'];
    const plan = planZoneGrid(
      'grid',
      1060,
      order.map((id, i) => ({ id, height: [150, 300, 260, 120, 200][i] }))
    );
    const saved = order
      .map((id) => ({ id, position: plan.positions.get(id) ?? { x: 0, y: 0 } }))
      .reverse();
    expect(ids(readZoneGridOrder(1060, saved))).toEqual(order);
  });

  it('reads free positions row by row across their nearest columns', () => {
    const ordered = readZoneGridOrder(1060, [
      { id: 'right-top', position: { x: 600, y: 40 } },
      { id: 'left-second', position: { x: 10, y: 500 } },
      { id: 'left-top', position: { x: 30, y: 90 } },
      { id: 'far-right', position: { x: 2000, y: 300 } },
    ]);
    expect(ids(ordered)).toEqual(['left-top', 'right-top', 'left-second', 'far-right']);
  });

  it('reads the same order whichever auto layout the zone switches to', () => {
    const shownAsGrid = [
      { id: 'a', position: { x: 20, y: 80 } },
      { id: 'b', position: { x: 540, y: 80 } },
      { id: 'c', position: { x: 20, y: 400 } },
      { id: 'd', position: { x: 540, y: 320 } },
    ];
    expect(ids(readZoneGridOrder(1060, shownAsGrid))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('breaks exact ties by id', () => {
    const ordered = readZoneGridOrder(600, [
      { id: 'b', position: { x: 0, y: 0 } },
      { id: 'a', position: { x: 0, y: 0 } },
    ]);
    expect(ids(ordered)).toEqual(['a', 'b']);
  });
});

describe('zoneGridDropIndex', () => {
  const others = items([150, 150, 150, 150]);
  const dragged = { id: 'moved', height: 150 };

  it('takes the slot nearest the drop point', () => {
    // Slots in a two-column grid: 0 (20,80), 1 (540,80), 2 (20,260), 3 (540,260), 4 (20,440).
    expect(zoneGridDropIndex('grid', 1060, others, dragged, { x: 30, y: 90 })).toBe(0);
    expect(zoneGridDropIndex('grid', 1060, others, dragged, { x: 530, y: 250 })).toBe(3);
    expect(zoneGridDropIndex('grid', 1060, others, dragged, { x: 0, y: 2000 })).toBe(4);
  });

  it('reads a column top to bottom, and a row left to right', () => {
    expect(zoneGridDropIndex('column', 600, others, dragged, { x: 20, y: 270 })).toBe(1);
    expect(zoneGridDropIndex('row', 2620, others, dragged, { x: 1050, y: 80 })).toBe(2);
  });
});

describe('zoneGridWidthOnSwitch', () => {
  it('gives a grid square-ish columns when its width would make a single row', () => {
    // Six cards in a 3140px zone (a row's width) would all fit side by side.
    expect(zoneGridWidthOnSwitch(3140, 6)).toBe(1580);
    expect(zoneGridWidthOnSwitch(5000, 9)).toBe(1580);
  });

  it('keeps a width that already wraps the cards, or a small zone', () => {
    expect(zoneGridWidthOnSwitch(1060, 6)).toBeUndefined();
    expect(zoneGridWidthOnSwitch(3140, 2)).toBeUndefined();
  });
});

describe('orderZoneEntities', () => {
  const at = (id: string, x: number, y: number) => ({ id, position: { x, y } });
  const ids = (list: Array<{ id: string }>) => list.map((item) => item.id);

  it('shows listed cards in the zone order, then unlisted ones in reading order', () => {
    const items = [
      at('new-low', 20, 900),
      at('b', 20, 80),
      at('a', 540, 80),
      at('new-high', 20, 600),
    ];
    expect(ids(orderZoneEntities(['a', 'b'], 1060, items))).toEqual([
      'a',
      'b',
      'new-high',
      'new-low',
    ]);
  });

  it('ignores listed ids that are no longer in the zone', () => {
    expect(ids(orderZoneEntities(['gone', 'a'], 1060, [at('a', 0, 0)]))).toEqual(['a']);
  });
});

describe('sanitizeZoneOrder', () => {
  it('keeps unique, reasonable string ids and rejects non-lists', () => {
    expect(sanitizeZoneOrder(['a', 'b', 'a', 7, '', 'x'.repeat(200)])).toEqual(['a', 'b']);
    expect(sanitizeZoneOrder('a,b')).toBeUndefined();
  });
});
