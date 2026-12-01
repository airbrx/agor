import type { BoardEntityObject, Branch } from '@agor-live/client';
import { describe, expect, it } from 'vitest';
import type { AgorState } from './agorStore';
import {
  makeZoneMembersSelector,
  orderZoneMembers,
  zoneMembersEqual,
  zoneMembersOf,
} from './selectors';

const branch = (id: string, name = id, archived = false) =>
  ({ branch_id: id, name, archived }) as unknown as Branch;
const placement = (branchId: string | undefined, zoneId?: string, zoneAddedAt?: string) =>
  ({
    object_id: `bo-${branchId ?? 'card'}`,
    branch_id: branchId,
    card_id: branchId ? undefined : 'card-1',
    zone_id: zoneId,
    zone_added_at: zoneAddedAt,
    position: { x: 0, y: 0 },
  }) as unknown as BoardEntityObject;

describe('zone members', () => {
  const branchById = new Map(
    [branch('a'), branch('b'), branch('archived', 'archived', true)].map((row) => [
      row.branch_id as string,
      row,
    ])
  );
  const objects = [
    placement('a', 'zone-1', '2026-01-01T00:00:00.000Z'),
    placement('b', 'zone-1', '2026-02-01T00:00:00.000Z'),
    placement('archived', 'zone-1'),
    placement('unloaded', 'zone-1'),
    placement(undefined, 'zone-1'),
    placement('a-elsewhere', 'zone-2'),
  ];

  it('are the loaded, unarchived branches pinned to the zone, and nothing else', () => {
    const members = zoneMembersOf(objects, branchById, 'zone-1');
    expect(members.map((member) => [member.objectId, member.branchId])).toEqual([
      ['bo-a', 'a'],
      ['bo-b', 'b'],
    ]);
    expect(zoneMembersOf(objects, branchById, 'zone-3')).toEqual([]);
    expect(zoneMembersOf(undefined, branchById, 'zone-1')).toEqual([]);
  });

  it('show newest first until the zone stores an order for them', () => {
    const members = zoneMembersOf(objects, branchById, 'zone-1');
    expect(orderZoneMembers(members, undefined).map((member) => member.branchId)).toEqual([
      'b',
      'a',
    ]);
    expect(orderZoneMembers(members, ['a', 'b']).map((member) => member.branchId)).toEqual([
      'a',
      'b',
    ]);
  });

  it('are read once per board-object or branch change, and are empty for a board with no rows yet', () => {
    const state = (boardObjects: BoardEntityObject[] | undefined, branches = branchById) =>
      ({
        boardObjectsByBoardId: new Map(boardObjects ? [['board-1', boardObjects]] : []),
        branchById: branches,
      }) as unknown as AgorState;
    const select = makeZoneMembersSelector('board-1', 'zone-1');

    expect(select(state(undefined))).toEqual([]);
    const loaded = state(objects);
    const first = select(loaded);
    expect(first.map((member) => member.branchId)).toEqual(['a', 'b']);
    expect(select(loaded)).toBe(first);
    expect(select(state(objects, new Map(branchById)))).not.toBe(first);
    expect(makeZoneMembersSelector('board-1', null)(loaded)).toEqual([]);
  });

  it('compare equal across reads until a member, its branch or its join time changes', () => {
    const before = zoneMembersOf(objects, branchById, 'zone-1');
    expect(zoneMembersEqual(before, zoneMembersOf(objects, branchById, 'zone-1'))).toBe(true);

    const renamed = new Map(branchById).set('a', branch('a', 'renamed'));
    expect(zoneMembersEqual(before, zoneMembersOf(objects, renamed, 'zone-1'))).toBe(false);

    const rejoined = objects.map((row) =>
      row.branch_id === 'a' ? placement('a', 'zone-1', '2026-03-01T00:00:00.000Z') : row
    );
    expect(zoneMembersEqual(before, zoneMembersOf(rejoined, branchById, 'zone-1'))).toBe(false);
    expect(zoneMembersEqual(before, zoneMembersOf(objects.slice(1), branchById, 'zone-1'))).toBe(
      false
    );
  });
});
