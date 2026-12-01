/**
 * ZoneWorktreeList — the body of a zone in the `list` layout: its pinned
 * branches as compact ~42px rows instead of cards on the canvas.
 *
 * Why this exists: a branch card shows its sessions inline and is far taller
 * than a row, so a zone holding more than a few branches is hard to read in
 * any card layout. In a list zone the canvas does not render the pinned
 * branches' cards (see SessionCanvas); the zone renders them here.
 *
 * Interaction model (native HTML5 drag-and-drop plus the `nodrag`/`nopan`/
 * `nowheel` classes, so React Flow's pointer gestures stay out of the way):
 *  - Click a row, or its caret, to expand the branch's sessions; click a
 *    session to open it.
 *  - "+" opens the branch's full card in a modal; the branch stays pinned.
 *  - X (on hover) removes the branch from the zone, after a confirmation.
 *  - Drag a row onto another row of the same zone to reorder the list.
 *  - Drag a row anywhere else on the board to move it: the canvas owns that
 *    drop (another zone re-parents it, empty canvas unpins it there).
 *
 * Each row subscribes to its own branch's sessions for the count and status
 * dot. While every row is collapsed the list is windowed, so only visible rows
 * mount that subscription; an expanded row makes heights vary, and the list
 * then renders every row rather than track offsets.
 */

import type { Session } from '@agor-live/client';
import { isSessionExecuting, SessionStatus } from '@agor-live/client';
import {
  CaretDownOutlined,
  CaretRightOutlined,
  CloseOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { Badge, Button, Tooltip, Typography, theme } from 'antd';
import React, { useMemo, useState } from 'react';
import { useAgorStore } from '../../../store/agorStore';
import { makeSessionsForBranchSelector, type ZoneMember } from '../../../store/selectors';

/** Row height; matches the branch card's session tree rhythm. */
export const ZONE_WORKTREE_ROW_HEIGHT = 42;

/** Height of each session row inside an expanded branch. */
const SESSION_ROW_HEIGHT = 28;

/** dataTransfer type of a branch-row drag; namespaced so OS drags never match. */
export const ZONE_WORKTREE_DRAG_MIME = 'application/x-agor-zone-worktree';

/** Payload carried on a branch-row drag. */
export interface ZoneWorktreeDragPayload {
  branchId: string;
  objectId: string;
  sourceZoneId: string;
}

/**
 * The row drag in progress. `dataTransfer` data is unreadable during
 * `dragover`, so drop targets read the dragged row from here instead.
 */
let activeDrag: ZoneWorktreeDragPayload | null = null;

/** Read a branch-row drag's payload from a drop event, or null when it is not one. */
export function readZoneWorktreeDrag(dataTransfer: DataTransfer): ZoneWorktreeDragPayload | null {
  if (!dataTransfer.types.includes(ZONE_WORKTREE_DRAG_MIME)) return null;
  try {
    const payload = JSON.parse(dataTransfer.getData(ZONE_WORKTREE_DRAG_MIME));
    return typeof payload?.branchId === 'string' &&
      typeof payload?.objectId === 'string' &&
      typeof payload?.sourceZoneId === 'string'
      ? payload
      : null;
  } catch {
    return null;
  }
}

const EMPTY_SESSIONS: Session[] = Object.freeze([] as Session[]) as Session[];

type WorktreeStatus = 'running' | 'failed' | 'idle';

/** The branch's latest activity as one status, from the sessions already loaded. */
function deriveWorktreeStatus(sessions: Session[]): WorktreeStatus {
  let sawFailed = false;
  for (const session of sessions) {
    if (session.archived) continue;
    if (isSessionExecuting(session)) return 'running';
    if (session.status === SessionStatus.FAILED) sawFailed = true;
  }
  return sawFailed ? 'failed' : 'idle';
}

/** One session inside an expanded branch row. */
const ZoneSessionRow: React.FC<{
  session: Session;
  textColor: string;
  index: number;
  onOpen?: (sessionId: string) => void;
}> = ({ session, textColor, index, onOpen }) => {
  const { token } = theme.useToken();
  const [hovered, setHovered] = useState(false);
  const isRunning = isSessionExecuting(session);
  const statusColor = isRunning
    ? token.colorPrimary
    : session.status === SessionStatus.FAILED
      ? token.colorError
      : token.colorTextQuaternary;

  const label = session.title || `Session ${index + 1}`;
  const statusLabel = isRunning
    ? 'Running'
    : session.status === SessionStatus.FAILED
      ? 'Failed'
      : 'Idle';

  return (
    // biome-ignore lint/a11y/useSemanticElements: a light link-style row inside the list
    <div
      role="button"
      tabIndex={0}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={(event) => {
        event.stopPropagation();
        onOpen?.(session.session_id);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen?.(session.session_id);
        }
      }}
      aria-label={`Open session: ${label}; ${statusLabel}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: token.marginXXS,
        height: SESSION_ROW_HEIGHT,
        paddingLeft: token.paddingXL,
        paddingRight: token.paddingXS,
        boxSizing: 'border-box',
        cursor: 'pointer',
        background: hovered ? token.colorFillSecondary : 'transparent',
        borderRadius: token.borderRadiusSM,
      }}
    >
      <Tooltip title={statusLabel}>
        <span
          aria-hidden="true"
          style={{
            flex: '0 0 auto',
            width: 6,
            height: 6,
            borderRadius: '50%',
            background: statusColor,
          }}
        />
      </Tooltip>
      <Typography.Text
        ellipsis={{ tooltip: label }}
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: token.fontSizeSM - 1,
          color: textColor,
          opacity: 0.75,
        }}
      >
        {label}
      </Typography.Text>
    </div>
  );
};

type DropPlace = 'before' | 'after';

interface ZoneWorktreeRowProps {
  member: ZoneMember;
  zoneId: string;
  canEdit: boolean;
  isExpanded: boolean;
  /** Where a row dragged over this one would land, while one is. */
  dropPlace?: DropPlace;
  /**
   * Text color that contrasts with the zone's fill. Rows use it instead of
   * theme text tokens, which vanish on a dark or strongly colored zone. The
   * status dot keeps its semantic color.
   */
  textColor: string;
  onToggleExpand: (branchId: string) => void;
  onOpenWorktreeCard?: (branchId: string) => void;
  onRemoveFromZone?: (member: ZoneMember) => void;
  onSessionClick?: (sessionId: string) => void;
  onReorderHover: (branchId: string | null, place?: DropPlace) => void;
  onReorderDrop: (movedBranchId: string, targetBranchId: string, place: DropPlace) => void;
}

const ZoneWorktreeRowComponent: React.FC<ZoneWorktreeRowProps> = ({
  member,
  zoneId,
  canEdit,
  isExpanded,
  dropPlace,
  textColor,
  onToggleExpand,
  onOpenWorktreeCard,
  onRemoveFromZone,
  onSessionClick,
  onReorderHover,
  onReorderDrop,
}) => {
  const { token } = theme.useToken();
  const [hovered, setHovered] = useState(false);

  // The same per-branch slice a branch card subscribes to: a session patch for
  // another branch leaves this array untouched, so only this row re-renders.
  const sessionsSelector = useMemo(
    () => makeSessionsForBranchSelector(member.branchId),
    [member.branchId]
  );
  const sessions = useAgorStore(sessionsSelector) ?? EMPTY_SESSIONS;
  const activeSessions = useMemo(() => sessions.filter((s) => !s.archived), [sessions]);
  const status = useMemo(() => deriveWorktreeStatus(sessions), [sessions]);

  const statusColor =
    status === 'running'
      ? token.colorPrimary
      : status === 'failed'
        ? token.colorError
        : token.colorTextQuaternary;
  const statusLabel =
    status === 'running' ? 'Running' : status === 'failed' ? 'Latest task failed' : 'Idle';

  const handleDragStart = (event: React.DragEvent<HTMLElement>) => {
    // A press on one of the row's buttons is a click, not a drag.
    if (!canEdit || (event.target as HTMLElement).closest('button')) {
      event.preventDefault();
      return;
    }
    const payload: ZoneWorktreeDragPayload = {
      branchId: member.branchId,
      objectId: member.objectId,
      sourceZoneId: zoneId,
    };
    activeDrag = payload;
    event.dataTransfer.setData(ZONE_WORKTREE_DRAG_MIME, JSON.stringify(payload));
    event.dataTransfer.effectAllowed = 'move';
    event.stopPropagation();
  };

  const handleDragEnd = () => {
    activeDrag = null;
    onReorderHover(null);
  };

  // A row of this same zone dragged over this row reorders the list. Any other
  // row drag (from another zone) is left to the canvas, which moves it here.
  const reorderPlace = (event: React.DragEvent<HTMLElement>): DropPlace | null => {
    const drag = activeDrag;
    if (!canEdit || !drag || drag.sourceZoneId !== zoneId || drag.branchId === member.branchId) {
      return null;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
  };

  const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
    const place = reorderPlace(event);
    if (!place) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (place !== dropPlace) onReorderHover(member.branchId, place);
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    const place = reorderPlace(event);
    const drag = activeDrag;
    if (!place || !drag) return;
    event.preventDefault();
    event.stopPropagation();
    onReorderHover(null);
    onReorderDrop(drag.branchId, member.branchId, place);
  };

  const dropLine = `inset 0 ${dropPlace === 'before' ? 2 : -2}px 0 ${token.colorPrimary}`;

  return (
    <div
      className="nodrag nopan nowheel"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{ userSelect: 'none' }}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: the row holds nested action buttons, so it cannot be a button itself */}
      <div
        role="button"
        tabIndex={0}
        draggable={canEdit}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onClick={(event) => {
          event.stopPropagation();
          onToggleExpand(member.branchId);
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onToggleExpand(member.branchId);
          }
        }}
        aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${member.branch.name}; ${activeSessions.length} sessions; ${statusLabel}`}
        aria-expanded={isExpanded}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: token.marginXS,
          height: ZONE_WORKTREE_ROW_HEIGHT,
          padding: `0 ${token.paddingXS}px`,
          borderRadius: isExpanded
            ? `${token.borderRadiusSM}px ${token.borderRadiusSM}px 0 0`
            : token.borderRadiusSM,
          cursor: canEdit ? 'grab' : 'pointer',
          background: hovered || isExpanded ? token.colorFillTertiary : 'transparent',
          boxShadow: dropPlace ? dropLine : undefined,
          boxSizing: 'border-box',
        }}
      >
        <span
          aria-hidden="true"
          style={{ flex: '0 0 auto', color: textColor, opacity: 0.6, fontSize: token.fontSizeSM }}
        >
          {isExpanded ? <CaretDownOutlined /> : <CaretRightOutlined />}
        </span>
        <Tooltip title={statusLabel}>
          <span
            aria-hidden="true"
            style={{
              flex: '0 0 auto',
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: statusColor,
            }}
          />
        </Tooltip>
        <Typography.Text
          ellipsis={{ tooltip: member.branch.name }}
          style={{ flex: 1, minWidth: 0, fontSize: token.fontSizeSM, color: textColor }}
        >
          {member.branch.name}
        </Typography.Text>
        <Badge
          count={activeSessions.length}
          showZero
          style={{ backgroundColor: token.colorPrimaryBgHover, color: token.colorText }}
        />
        <Tooltip title="Open card">
          <Button
            type="text"
            size="small"
            className="nodrag"
            style={{ flex: '0 0 auto', color: textColor }}
            icon={<PlusOutlined />}
            aria-label={`Open card for ${member.branch.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onOpenWorktreeCard?.(member.branchId);
            }}
          />
        </Tooltip>
        {hovered && canEdit && (
          <Tooltip title="Remove from zone">
            <Button
              type="text"
              size="small"
              className="nodrag"
              style={{ flex: '0 0 auto', color: textColor }}
              icon={<CloseOutlined />}
              aria-label={`Remove ${member.branch.name} from zone`}
              onClick={(event) => {
                event.stopPropagation();
                onRemoveFromZone?.(member);
              }}
            />
          </Tooltip>
        )}
      </div>

      {isExpanded && (
        <div
          className="nodrag nopan nowheel"
          style={{
            background: hovered ? token.colorFillTertiary : token.colorFillQuaternary,
            borderRadius: `0 0 ${token.borderRadiusSM}px ${token.borderRadiusSM}px`,
            paddingBottom: token.paddingXXS,
          }}
        >
          {activeSessions.length === 0 ? (
            <div
              style={{
                height: SESSION_ROW_HEIGHT,
                display: 'flex',
                alignItems: 'center',
                paddingLeft: token.paddingXL,
                paddingRight: token.paddingXS,
              }}
            >
              <Typography.Text
                style={{ fontSize: token.fontSizeSM - 1, color: textColor, opacity: 0.45 }}
              >
                No sessions
              </Typography.Text>
            </div>
          ) : (
            activeSessions.map((session, index) => (
              <ZoneSessionRow
                key={session.session_id}
                session={session}
                textColor={textColor}
                index={index}
                onOpen={onSessionClick}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
};

const ZoneWorktreeRow = React.memo(ZoneWorktreeRowComponent);

export interface ZoneWorktreeListProps {
  /** The zone's branches in the order to show them. */
  members: ZoneMember[];
  zoneId: string;
  /** Height (px) available to the list inside the fixed-size zone. */
  height: number;
  canEdit: boolean;
  /** Text color that contrasts with the zone's fill; every row uses it. */
  textColor: string;
  /** Open a branch's full card in a modal. The branch stays pinned. */
  onOpenWorktreeCard?: (branchId: string) => void;
  /** Remove a branch from the zone (the caller confirms and writes). */
  onRemoveFromZone?: (member: ZoneMember) => void;
  /** Open one of a branch's sessions. */
  onSessionClick?: (sessionId: string) => void;
  /** A row was dropped on another row of this zone. */
  onReorder?: (movedBranchId: string, targetBranchId: string, place: DropPlace) => void;
}

/** Extra rows rendered above and below the viewport to smooth fast scrolls. */
const OVERSCAN_ROWS = 4;

export const ZoneWorktreeList: React.FC<ZoneWorktreeListProps> = ({
  members,
  zoneId,
  height,
  canEdit,
  textColor,
  onOpenWorktreeCard,
  onRemoveFromZone,
  onSessionClick,
  onReorder,
}) => {
  const viewportHeight = Math.max(ZONE_WORKTREE_ROW_HEIGHT, height);
  const [scrollTop, setScrollTop] = useState(0);
  const [expandedBranchId, setExpandedBranchId] = useState<string | null>(null);
  const [reorderHover, setReorderHover] = useState<{ branchId: string; place: DropPlace } | null>(
    null
  );

  const handleToggleExpand = React.useCallback((branchId: string) => {
    setExpandedBranchId((previous) => (previous === branchId ? null : branchId));
  }, []);
  const handleReorderHover = React.useCallback((branchId: string | null, place?: DropPlace) => {
    setReorderHover(branchId && place ? { branchId, place } : null);
  }, []);
  const onReorderRef = React.useRef(onReorder);
  onReorderRef.current = onReorder;
  const handleReorderDrop = React.useCallback(
    (movedBranchId: string, targetBranchId: string, place: DropPlace) =>
      onReorderRef.current?.(movedBranchId, targetBranchId, place),
    []
  );

  // An expanded branch that left the zone no longer holds the list open.
  const hasExpanded =
    expandedBranchId !== null && members.some((member) => member.branchId === expandedBranchId);
  const total = members.length;

  let visibleMembers = members;
  let startIndex = 0;
  if (!hasExpanded) {
    const visibleCount = Math.ceil(viewportHeight / ZONE_WORKTREE_ROW_HEIGHT);
    startIndex = Math.max(0, Math.floor(scrollTop / ZONE_WORKTREE_ROW_HEIGHT) - OVERSCAN_ROWS);
    const endIndex = Math.min(total, startIndex + visibleCount + OVERSCAN_ROWS * 2);
    visibleMembers = members.slice(startIndex, endIndex);
  }

  const rows = visibleMembers.map((member) => (
    <ZoneWorktreeRow
      key={member.objectId}
      member={member}
      zoneId={zoneId}
      canEdit={canEdit}
      isExpanded={hasExpanded && member.branchId === expandedBranchId}
      dropPlace={reorderHover?.branchId === member.branchId ? reorderHover.place : undefined}
      textColor={textColor}
      onToggleExpand={handleToggleExpand}
      onOpenWorktreeCard={onOpenWorktreeCard}
      onRemoveFromZone={onRemoveFromZone}
      onSessionClick={onSessionClick}
      onReorderHover={handleReorderHover}
      onReorderDrop={handleReorderDrop}
    />
  ));

  // The zone frame ignores pointer events so the canvas behind it stays
  // usable; the list turns them back on for itself.
  return (
    <div
      className="nodrag nopan nowheel"
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      // Scrolling the list must not pan or zoom the canvas.
      onWheelCapture={(event) => event.stopPropagation()}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setReorderHover(null);
      }}
      style={{
        pointerEvents: 'auto',
        flex: 1,
        minHeight: 0,
        width: '100%',
        height: viewportHeight,
        overflowY: 'auto',
        overflowX: 'hidden',
      }}
    >
      {hasExpanded ? (
        <div>{rows}</div>
      ) : (
        // Sized to the whole list so the scrollbar reflects every row.
        <div style={{ height: total * ZONE_WORKTREE_ROW_HEIGHT, position: 'relative' }}>
          <div style={{ transform: `translateY(${startIndex * ZONE_WORKTREE_ROW_HEIGHT}px)` }}>
            {rows}
          </div>
        </div>
      )}
    </div>
  );
};
