/**
 * Zone layouts: how a zone places the branches and cards pinned to it.
 *
 * `free` zones keep each entity's stored position. `row`, `column` and `grid`
 * zones arrange entities in slots computed on every screen from measured
 * heights; those positions are display-only and are never written back. The
 * zone keeps its card order as one list of ids, so reordering or switching
 * layouts is a single write of the zone.
 *
 * `list` zones are not arranged: they keep their stored size like a free zone
 * and show pinned branches as compact rows inside the zone frame, so none of
 * the slot planning below applies to them.
 */
import type { BoardPosition, ZoneBoardObject, ZoneLayout } from '../types/board.js';
import { BRANCH_CARD_HEIGHT, BRANCH_CARD_WIDTH } from './board-placement.js';

export const ZONE_LAYOUTS: readonly ZoneLayout[] = ['free', 'row', 'column', 'grid', 'list'];

/**
 * The layout of a zone that stores none (or an unknown one). Upstream's is
 * `free`; this deployment's zones have always shown their branches as a list
 * and store no layout, so `list` keeps them as they are without a data
 * migration. Choosing Free therefore has to store `layout: 'free'` explicitly,
 * which every switch path does (`placeZoneEntities`, `mergeObjectFields`).
 */
export const DEFAULT_ZONE_LAYOUT: ZoneLayout = 'list';

/** Board grid step; every computed top and pitch snaps to it. */
export const ZONE_GRID_STEP = 20;
/** Preferred column width: the branch card's own width. */
export const ZONE_GRID_COLUMN_WIDTH = BRANCH_CARD_WIDTH;
/** Columns stretch or shrink within these bounds so cards fill the zone's width. */
export const ZONE_GRID_MIN_COLUMN_WIDTH = 320;
export const ZONE_GRID_MAX_COLUMN_WIDTH = 560;
export const ZONE_GRID_GAP = 20;
export const ZONE_GRID_PADDING = 20;
/** Space kept clear for the zone label and status above the first row. */
export const ZONE_GRID_HEADER = 80;
/** Smallest zone that holds one branch card under its header: the floor for resizing and fitting. */
export const ZONE_MIN_WIDTH = BRANCH_CARD_WIDTH + 2 * ZONE_GRID_PADDING;
export const ZONE_MIN_HEIGHT = ZONE_GRID_HEADER + BRANCH_CARD_HEIGHT + ZONE_GRID_PADDING;

/** Layouts that place pinned canvas nodes in computed slots. `free` and `list` do not. */
export type AutoZoneLayout = Exclude<ZoneLayout, 'free' | 'list'>;

/** The zone's layout, treating missing or unknown values as `DEFAULT_ZONE_LAYOUT`. */
export function zoneLayoutOf(zone: Pick<ZoneBoardObject, 'layout'> | undefined): ZoneLayout {
  const layout = zone?.layout;
  return ZONE_LAYOUTS.includes(layout as ZoneLayout) ? (layout as ZoneLayout) : DEFAULT_ZONE_LAYOUT;
}

export function isAutoZoneLayout(layout: ZoneLayout): layout is AutoZoneLayout {
  return layout === 'row' || layout === 'column' || layout === 'grid';
}

const snapUp = (value: number) => Math.ceil(value / ZONE_GRID_STEP) * ZONE_GRID_STEP;

/** Fewest columns a grid shows; a narrower zone widens on screen to fit them. */
export const ZONE_GRID_MIN_COLUMNS = 2;

/** Fewest grid columns that fill this width without any exceeding the maximum. */
function gridColumnsToFill(zoneWidth: number): number {
  const usable = Math.max(0, zoneWidth - 2 * ZONE_GRID_PADDING);
  return Math.ceil((usable + ZONE_GRID_GAP) / (ZONE_GRID_MAX_COLUMN_WIDTH + ZONE_GRID_GAP));
}

export interface ZoneGridColumns {
  count: number;
  /** Width every card in the zone is shown at. */
  width: number;
}

/**
 * The columns an arranged zone shows, sized to fill its width. A row has one
 * per card and a column one; a grid has the fewest that keep each within the
 * maximum width, no more than it has cards, and at least two. Widths stay within the bounds, so a zone
 * too narrow or too wide for them shows wider or narrower than set.
 */
export function zoneGridColumns(
  layout: AutoZoneLayout,
  zoneWidth: number,
  itemCount = 1
): ZoneGridColumns {
  const usable = Math.max(0, zoneWidth - 2 * ZONE_GRID_PADDING);
  const count =
    layout === 'row'
      ? Math.max(1, itemCount)
      : layout === 'column'
        ? 1
        : Math.max(ZONE_GRID_MIN_COLUMNS, Math.min(gridColumnsToFill(zoneWidth), itemCount));
  const fill = Math.floor((usable - (count - 1) * ZONE_GRID_GAP) / count);
  return {
    count,
    width: Math.min(ZONE_GRID_MAX_COLUMN_WIDTH, Math.max(ZONE_GRID_MIN_COLUMN_WIDTH, fill)),
  };
}

/**
 * Width a zone takes when it switches to grid, or undefined to keep its own.
 * A width that would put every card in one row (say, left over from a row)
 * gets roughly square columns instead, so the grid looks like a grid.
 */
export function zoneGridWidthOnSwitch(zoneWidth: number, itemCount: number): number | undefined {
  if (itemCount < 3 || gridColumnsToFill(zoneWidth) < itemCount) return undefined;
  return zoneWidthFor(Math.max(ZONE_GRID_MIN_COLUMNS, Math.ceil(Math.sqrt(itemCount))));
}

/** Zone width that fits these columns, padding included. */
function zoneWidthFor(count: number, width = ZONE_GRID_COLUMN_WIDTH): number {
  return 2 * ZONE_GRID_PADDING + count * width + (count - 1) * ZONE_GRID_GAP;
}

export interface ZoneGridOrderItem {
  id: string;
  /** Stored zone-relative position: orders cards the zone hasn't listed yet. */
  position: BoardPosition;
}

export interface ZoneGridPlanItem {
  id: string;
  /** Measured rendered height; callers estimate it until the node is measured. */
  height: number;
}

export interface ZoneGridPlan {
  /** Zone-relative top-left of each item, keyed by id. */
  positions: Map<string, BoardPosition>;
  /** Column of each item, keyed by id. */
  columns: Map<string, number>;
  /** Zone height that fits every item, header and bottom padding included, and at least one card. */
  contentHeight: number;
  /** Zone width that fits every column, padding included. */
  contentWidth: number;
  /** Width every card is shown at. */
  columnWidth: number;
}

/**
 * Place already-ordered items. Item n always goes in column n mod columns and
 * stacks under the item above it, so a height change only moves the items
 * below it in the same column and never moves an item to another column.
 */
export function planZoneGrid(
  layout: AutoZoneLayout,
  zoneWidth: number,
  items: readonly ZoneGridPlanItem[]
): ZoneGridPlan {
  const { count: columnCount, width: columnWidth } = zoneGridColumns(
    layout,
    zoneWidth,
    items.length
  );
  const columnTops = new Array<number>(columnCount).fill(ZONE_GRID_HEADER);
  const positions = new Map<string, BoardPosition>();
  const columns = new Map<string, number>();
  let bottom = ZONE_GRID_HEADER;

  items.forEach((item, index) => {
    const column = index % columnCount;
    const y = columnTops[column];
    positions.set(item.id, {
      x: ZONE_GRID_PADDING + column * (columnWidth + ZONE_GRID_GAP),
      y,
    });
    columns.set(item.id, column);
    const height = Number.isFinite(item.height) && item.height > 0 ? item.height : 0;
    columnTops[column] = snapUp(y + height + ZONE_GRID_GAP);
    bottom = Math.max(bottom, y + height);
  });

  return {
    positions,
    columns,
    contentHeight: Math.max(ZONE_MIN_HEIGHT, snapUp(bottom + ZONE_GRID_PADDING)),
    contentWidth: zoneWidthFor(columnCount, columnWidth),
    columnWidth,
  };
}

/**
 * Where a list zone's branches go when it switches to free. A list row has no
 * position worth keeping, so the cards are laid out in list order with the
 * arranged-zone planner: as many columns as fit the zone at the card's own
 * width (a free zone shows cards at that width, so narrower slots would
 * overlap), or one column when the zone is narrower than two cards. The plan's
 * content size says how big the zone must be to hold them.
 */
export function planZoneListAsFree(
  zoneWidth: number,
  items: readonly ZoneGridPlanItem[]
): ZoneGridPlan {
  const pitch = ZONE_GRID_COLUMN_WIDTH + ZONE_GRID_GAP;
  const fit = Math.floor((zoneWidth - 2 * ZONE_GRID_PADDING + ZONE_GRID_GAP) / pitch);
  return fit >= ZONE_GRID_MIN_COLUMNS && items.length >= ZONE_GRID_MIN_COLUMNS
    ? planZoneGrid('grid', zoneWidthFor(fit), items)
    : planZoneGrid('column', Math.max(zoneWidth, ZONE_MIN_WIDTH), items);
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Reading order of a zone's entities: row by row across the grid columns that
 * fit the zone, each entity in the column nearest its stored x. Every
 * arranged layout reads the same way, so switching keeps the order. It inverts
 * planZoneGrid, and order keys in one column read top to bottom.
 */
export function readZoneGridOrder<T extends ZoneGridOrderItem>(
  zoneWidth: number,
  items: readonly T[]
): T[] {
  const { count: columnCount, width } = zoneGridColumns('grid', zoneWidth, items.length);
  const pitch = width + ZONE_GRID_GAP;
  const columns = new Map<number, T[]>();
  for (const item of items) {
    const raw = Math.round((item.position.x - ZONE_GRID_PADDING) / pitch);
    const column = Math.min(columnCount - 1, Math.max(0, raw));
    columns.set(column, [...(columns.get(column) ?? []), item]);
  }
  const keyed: Array<{ item: T; column: number; rank: number }> = [];
  for (const [column, members] of columns) {
    members
      .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x || byId(a, b))
      .forEach((item, rank) => {
        keyed.push({ item, column, rank });
      });
  }
  return keyed
    .sort((a, b) => a.rank - b.rank || a.column - b.column || byId(a.item, b.item))
    .map(({ item }) => item);
}

/**
 * Where a card dropped inside an auto zone goes: the index among the other
 * cards whose planned slot for it lies nearest the drop point.
 */
export function zoneGridDropIndex(
  layout: AutoZoneLayout,
  zoneWidth: number,
  others: readonly ZoneGridPlanItem[],
  dragged: ZoneGridPlanItem,
  drop: BoardPosition
): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index <= others.length; index++) {
    const order = [...others.slice(0, index), dragged, ...others.slice(index)];
    const slot = planZoneGrid(layout, zoneWidth, order).positions.get(dragged.id);
    if (!slot) continue;
    const distance = Math.hypot(slot.x - drop.x, slot.y - drop.y);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  }
  return best;
}

/** Most ids a zone's order keeps; longer lists are cut, not rejected. */
export const ZONE_ORDER_MAX = 2000;

/** A zone's stored order as a clean id list, or undefined when it isn't one. */
export function sanitizeZoneOrder(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids = value.filter(
    (id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128
  );
  return [...new Set(ids)].slice(0, ZONE_ORDER_MAX);
}

/**
 * The order an arranged zone shows: ids in the zone's stored order first, then
 * anything not listed yet (a card an agent or a person just added) in reading
 * order of its stored position. Ids of cards no longer in the zone are ignored.
 */
export function orderZoneEntities<T extends ZoneGridOrderItem>(
  zoneOrder: readonly string[] | undefined,
  zoneWidth: number,
  items: readonly T[]
): T[] {
  const byItemId = new Map(items.map((item) => [item.id, item]));
  const listed: T[] = [];
  for (const id of zoneOrder ?? []) {
    const item = byItemId.get(id);
    if (!item) continue;
    listed.push(item);
    byItemId.delete(id);
  }
  return [...listed, ...readZoneGridOrder(zoneWidth, [...byItemId.values()])];
}

export interface ZoneListOrderItem {
  /** The id a zone's `order` lists the entity by (a branch's node id is its branch id). */
  id: string;
  /** When the entity joined the zone; absent on memberships older than the field. */
  zoneAddedAt?: string;
  /** Tie-break for entities with no join time. */
  name: string;
}

/**
 * The order a list zone shows its branches: ones the zone has not ordered yet
 * come first, newest added first (those with no join time after them, by
 * name), then the ones in the zone's stored order. A branch just dropped in
 * therefore shows on top until someone drags it to a place of its own.
 */
export function orderZoneListEntities<T extends ZoneListOrderItem>(
  zoneOrder: readonly string[] | undefined,
  items: readonly T[]
): T[] {
  const unlisted = new Map(items.map((item) => [item.id, item]));
  const listed: T[] = [];
  for (const id of zoneOrder ?? []) {
    const item = unlisted.get(id);
    if (!item) continue;
    listed.push(item);
    unlisted.delete(id);
  }
  const fresh = [...unlisted.values()].sort((a, b) => {
    // ISO timestamps compare chronologically as strings.
    if (a.zoneAddedAt && b.zoneAddedAt && a.zoneAddedAt !== b.zoneAddedAt) {
      return a.zoneAddedAt < b.zoneAddedAt ? 1 : -1;
    }
    if (a.zoneAddedAt && !b.zoneAddedAt) return -1;
    if (!a.zoneAddedAt && b.zoneAddedAt) return 1;
    return a.name.localeCompare(b.name) || byId(a, b);
  });
  return [...fresh, ...listed];
}

/**
 * A list zone's order after one branch is dragged onto another's row: the
 * displayed ids with `movedId` placed before or after `targetId`, followed by
 * any other ids the zone already listed (cards, or branches this viewer cannot
 * see), so those keep their place when the zone is arranged again. Returns
 * undefined when nothing would change.
 */
export function reorderZoneListEntities(
  displayedIds: readonly string[],
  storedOrder: readonly string[] | undefined,
  movedId: string,
  targetId: string,
  place: 'before' | 'after'
): string[] | undefined {
  if (movedId === targetId || !displayedIds.includes(movedId) || !displayedIds.includes(targetId)) {
    return undefined;
  }
  const others = displayedIds.filter((id) => id !== movedId);
  const at = others.indexOf(targetId) + (place === 'after' ? 1 : 0);
  const next = [...others.slice(0, at), movedId, ...others.slice(at)];
  if (next.every((id, index) => id === displayedIds[index])) return undefined;
  const shown = new Set(next);
  return [...next, ...(storedOrder ?? []).filter((id) => !shown.has(id))];
}
