import {
  Bell,
  BellOff,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  ListChecks,
  Loader2,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { MutableRefObject, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { API_BASE } from "../api";
import type { EventItem, Tag } from "../types";
import {
  readStoredEventDisplayMode,
  writeStoredEventDisplayMode,
  type EventDisplayMode,
} from "../utils/appHelpers";
import { AppleSelect, type ApplePickerOption } from "./ApplePicker";
import type { SettingsConfirmAction } from "./SettingsModule";

function eventNoteImageUrl(value: string) {
  if (/^(?:data:|blob:|https?:)/i.test(value)) return value;
  return `${API_BASE.replace(/\/+$/, "")}${value.startsWith("/") ? value : `/${value}`}`;
}

export type EventQuickFilter = "all" | "active" | "done" | "overdue";
export type EventSortMode = "urgency" | "deadline" | "remaining" | "created";

export interface EventsPageAiBridge {
  getVisibleEventIds: () => string[];
}

const EVENT_SORT_OPTIONS: ApplePickerOption[] = [
  { value: "deadline", label: "按截止时间" },
  { value: "urgency", label: "按紧急度" },
  { value: "created", label: "按创建时间" },
];

interface EventsModuleProps {
  events: EventItem[];
  aiBridgeRef?: MutableRefObject<EventsPageAiBridge | null>;
  openCreateRequest?: { id: number } | null;
  onOpenCreateRequestHandled?: (id: number) => void;
  quickFilterRequest?: { id: number; filter: EventQuickFilter } | null;
  onQuickFilterRequestHandled?: (id: number) => void;
  tags: Tag[];
  tagMap: Map<string, Tag>;
  onEventCreated: (event: EventItem) => void;
  onEventChanged: (event: EventItem) => void;
  onEventRemoved: (eventId: string) => void;
  onSelect: (event: EventItem) => void;
  onAiCreate: () => void;
  requestConfirm: (action: SettingsConfirmAction) => void;
  renderCreateModal: (props: {
    onClose: () => void;
    onCreated: (event: EventItem) => void;
  }) => ReactNode;
  buildTagOptions: (tags: Tag[], tagMap: Map<string, Tag>) => Tag[];
  formatTagName: (tag: Tag, tagMap: Map<string, Tag>) => string;
  matchesQuickFilter: (event: EventItem, filter: EventQuickFilter) => boolean;
  compareEvents: (left: EventItem, right: EventItem, sortMode: EventSortMode) => number;
  formatDateRange: (event: EventItem) => string;
  formatDateTime: (value: string | null) => string;
  formatRemaining: (event: EventItem) => string;
  remainingSeconds: (event: EventItem) => number;
  priorityLabel: Record<string, string>;
  statusLabel: Record<string, string>;
}

const SWIPE_THRESHOLD_PX = 56;
const SWIPE_VELOCITY_THRESHOLD = 0.35;

export function EventsModule({
  events,
  aiBridgeRef,
  openCreateRequest,
  onOpenCreateRequestHandled,
  quickFilterRequest,
  onQuickFilterRequestHandled,
  tags,
  tagMap,
  onEventCreated,
  onEventChanged,
  onEventRemoved,
  onSelect,
  onAiCreate,
  requestConfirm,
  renderCreateModal,
  buildTagOptions,
  formatTagName,
  matchesQuickFilter,
  compareEvents,
  formatDateRange,
  formatDateTime,
  formatRemaining,
  remainingSeconds,
  priorityLabel,
  statusLabel,
}: EventsModuleProps) {
  const [query, setQuery] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [quickFilter, setQuickFilter] = useState<EventQuickFilter>("active");
  const [sortMode, setSortMode] = useState<EventSortMode>("deadline");
  const [displayMode, setDisplayMode] = useState<EventDisplayMode>(() => readStoredEventDisplayMode());
  const [activeStackIndex, setActiveStackIndex] = useState(0);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [flyDirection, setFlyDirection] = useState<"left" | "right" | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [pendingEventId, setPendingEventId] = useState<string | null>(null);
  const [pendingActionKind, setPendingActionKind] = useState<"complete" | "delete" | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    axis: "pending" | "horizontal" | "vertical";
  } | null>(null);
  const suppressClickRef = useRef(false);
  const flyTimerRef = useRef<number | null>(null);

  const eventTagOptions = useMemo(() => buildTagOptions(tags, tagMap), [buildTagOptions, tags, tagMap]);

  const searchableEvents = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return events.filter((event) => {
      const tag = event.tag_id ? tagMap.get(event.tag_id) ?? null : null;
      const tagText = tag ? formatTagName(tag, tagMap).toLowerCase() : "";
      const matchesQuery =
        !normalized
        || event.title.toLowerCase().includes(normalized)
        || (event.notes?.toLowerCase().includes(normalized) ?? false)
        || (event.location?.toLowerCase().includes(normalized) ?? false)
        || tagText.includes(normalized);
      const matchesTag = !tagFilter || event.tag_id === tagFilter;
      return matchesQuery && matchesTag && event.status !== "trashed";
    });
  }, [events, formatTagName, query, tagFilter, tagMap]);

  const visibleEvents = useMemo(
    () =>
      searchableEvents
        .filter((event) => matchesQuickFilter(event, quickFilter))
        .sort((left, right) => compareEvents(left, right, sortMode)),
    [compareEvents, matchesQuickFilter, quickFilter, searchableEvents, sortMode],
  );
  const visibleEventsRef = useRef(visibleEvents);
  visibleEventsRef.current = visibleEvents;

  useEffect(() => {
    if (!aiBridgeRef) return undefined;
    const bridge: EventsPageAiBridge = {
      getVisibleEventIds: () => visibleEventsRef.current.map((event) => event.id),
    };
    aiBridgeRef.current = bridge;
    return () => {
      if (aiBridgeRef.current === bridge) aiBridgeRef.current = null;
    };
  }, [aiBridgeRef]);

  useEffect(() => {
    if (!openCreateRequest) return;
    setShowCreate(true);
    onOpenCreateRequestHandled?.(openCreateRequest.id);
  }, [onOpenCreateRequestHandled, openCreateRequest]);

  useEffect(() => {
    if (!quickFilterRequest) return;
    setQuickFilter(quickFilterRequest.filter);
    onQuickFilterRequestHandled?.(quickFilterRequest.id);
  }, [onQuickFilterRequestHandled, quickFilterRequest]);

  const quickCounts: Record<EventQuickFilter, number> = useMemo(
    () => ({
      active: searchableEvents.filter((e) => matchesQuickFilter(e, "active")).length,
      all: searchableEvents.length,
      done: searchableEvents.filter((e) => matchesQuickFilter(e, "done")).length,
      overdue: searchableEvents.filter((e) => matchesQuickFilter(e, "overdue")).length,
    }),
    [matchesQuickFilter, searchableEvents],
  );

  const quickFilters: Array<{ id: EventQuickFilter; label: string }> = [
    { id: "active", label: "进行中" },
    { id: "all", label: "全部" },
    { id: "done", label: "已完成" },
    { id: "overdue", label: "已逾期" },
  ];

  // Keep active index valid when list changes
  useEffect(() => {
    if (!visibleEvents.length) {
      setActiveStackIndex(0);
      return;
    }
    setActiveStackIndex((current) => Math.min(current, visibleEvents.length - 1));
  }, [visibleEvents.length]);

  useEffect(() => {
    return () => {
      if (flyTimerRef.current !== null) {
        window.clearTimeout(flyTimerRef.current);
      }
    };
  }, []);

  const switchDisplayMode = (mode: EventDisplayMode) => {
    setDisplayMode(mode);
    writeStoredEventDisplayMode(mode);
    setDragX(0);
    setIsDragging(false);
    setFlyDirection(null);
  };

  const commitCardStep = (direction: "left" | "right") => {
    if (visibleEvents.length <= 1) {
      setDragX(0);
      setIsDragging(false);
      return;
    }
    if (flyTimerRef.current !== null) {
      window.clearTimeout(flyTimerRef.current);
    }
    setIsDragging(false);
    setFlyDirection(direction);
    flyTimerRef.current = window.setTimeout(() => {
      setActiveStackIndex((current) => {
        const delta = direction === "left" ? 1 : -1;
        return (current + delta + visibleEvents.length) % visibleEvents.length;
      });
      setFlyDirection(null);
      setDragX(0);
      flyTimerRef.current = null;
    }, 210);
  };

  const handleCardPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (visibleEvents.length <= 1 || flyDirection) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea")) return;
    suppressClickRef.current = false;
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      axis: "pending",
    };
  };

  const handleCardPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;

    if (state.axis === "pending") {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) >= Math.abs(dy) * 1.1) {
        state.axis = "horizontal";
        suppressClickRef.current = true;
        setIsDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore capture errors on synthetic events
        }
      } else {
        state.axis = "vertical";
        return;
      }
    }

    if (state.axis === "horizontal") {
      setDragX(dx);
    }
  };

  const finishCardDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }

    if (state.axis !== "horizontal") {
      setIsDragging(false);
      setDragX(0);
      return;
    }

    const dx = e.clientX - state.startX;
    const elapsed = Math.max(1, Date.now() - state.startTime);
    const velocity = Math.abs(dx) / elapsed;
    if (Math.abs(dx) >= SWIPE_THRESHOLD_PX || (Math.abs(dx) >= 28 && velocity >= SWIPE_VELOCITY_THRESHOLD)) {
      commitCardStep(dx < 0 ? "left" : "right");
    } else {
      setIsDragging(false);
      setDragX(0);
    }
  };

  const markDone = async (event: EventItem) => {
    if (pendingEventId) return;
    const completed = event.status === "done" || event.status === "archived";
    const nextStatus: EventItem["status"] = completed ? "in_progress" : "done";
    setPendingEventId(event.id);
    setPendingActionKind("complete");
    setActionMessage(null);
    try {
      const [updatedEvent] = await Promise.all([
        api.updateEventConfirmed(event.id, { status: nextStatus }),
        new Promise((resolve) => window.setTimeout(resolve, 300)),
      ]);
      onEventChanged({
        ...updatedEvent,
        status: nextStatus,
        reminder_enabled: updatedEvent.reminder_enabled ?? event.reminder_enabled,
        reminder_at: updatedEvent.reminder_at ?? event.reminder_at ?? null,
      });
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "事件状态更新失败");
    } finally {
      setPendingEventId(null);
      setPendingActionKind(null);
    }
  };

  const moveToTrash = (event: EventItem) => {
    requestConfirm({
      title: "删除事件",
      body: `确认删除「${event.title}」吗？事件会先进入回收站，随时可以恢复。`,
      confirmText: "移入回收站",
      tone: "danger",
      onConfirm: async () => {
        setPendingEventId(event.id);
        setPendingActionKind("delete");
        setActionMessage(null);
        try {
          await Promise.all([
            api.deleteEventConfirmed(event.id),
            new Promise((resolve) => window.setTimeout(resolve, 300)),
          ]);
          onEventRemoved(event.id);
        } catch (error) {
          setActionMessage(error instanceof Error ? error.message : "事件删除失败");
          throw error;
        } finally {
          setPendingEventId(null);
          setPendingActionKind(null);
        }
      },
    });
  };

  const optimisticDisplay = (event: EventItem, busy: boolean) => {
    const action = busy ? pendingActionKind : null;
    const completedNow = event.status === "done" || event.status === "archived";
    const optimisticChecked = action === "complete" && !completedNow;
    const completed = completedNow || optimisticChecked;
    const overdue = remainingSeconds(event) < 0 && !completed;
    return { completed, action, overdue, optimisticChecked };
  };

  const formatReminderBadge = (event: EventItem) => {
    if (!event.reminder_enabled) return null;
    if (event.reminder_at) return `提醒 ${formatDateTime(event.reminder_at)}`;
    return "截止时提醒";
  };

  const hasFilters = Boolean(query || tagFilter || quickFilter !== "all");
  const safeActiveIndex = visibleEvents.length
    ? Math.min(activeStackIndex, visibleEvents.length - 1)
    : 0;

  // Build ordered layers for portrait card deck (front + up to 2 peeking cards behind)
  const deckLayers = useMemo(() => {
    const count = visibleEvents.length;
    if (count === 0) return [];
    const maxVisible = Math.min(count, 3);
    const items: Array<{ event: EventItem; layer: number; index: number }> = [];
    for (let layer = maxVisible - 1; layer >= 0; layer -= 1) {
      const idx = (safeActiveIndex + layer) % count;
      items.push({ event: visibleEvents[idx], layer, index: idx });
    }
    return items;
  }, [safeActiveIndex, visibleEvents]);
  const dotWindowStart = Math.max(
    0,
    Math.min(safeActiveIndex - 5, Math.max(0, visibleEvents.length - 12)),
  );
  const visibleDotEvents = visibleEvents.slice(dotWindowStart, dotWindowStart + 12);

  const dragProgress = flyDirection ? 1 : Math.min(1, Math.abs(dragX) / 140);

  return (
    <section className="apple-events-panel">
      {/* Row 1: Search + Sort + Sync */}
      <div className="apple-events-top">
        <div className="apple-search-pill">
          <Search size={16} />
          <input
            placeholder="搜索事件、地点、标签或备注"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="apple-search-clear"
              aria-label="清空搜索"
              onClick={() => setQuery("")}
            >
              ×
            </button>
          )}
        </div>
        <AppleSelect
          value={sortMode}
          options={EVENT_SORT_OPTIONS}
          onChange={(next) => setSortMode(next as EventSortMode)}
          title="排序方式"
          ariaLabel="排序方式"
          compact
          className="apple-sort-picker"
        />
      </div>

      {/* Row 2: Display Mode Toggle (平铺 / 堆叠) + Create Actions */}
      <div className="apple-events-controls">
        <div className="apple-segmented display-mode-switch" role="radiogroup" aria-label="事件卡片展示方式">
          <button
            type="button"
            role="radio"
            aria-checked={displayMode === "flat"}
            className={displayMode === "flat" ? "active" : ""}
            onClick={() => switchDisplayMode("flat")}
          >
            <LayoutGrid size={14} />
            <span>平铺</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={displayMode === "stack"}
            className={displayMode === "stack" ? "active" : ""}
            onClick={() => switchDisplayMode("stack")}
          >
            <Layers size={14} />
            <span>堆叠</span>
          </button>
        </div>

        <div className="apple-events-cta-group">
          <button type="button" className="apple-pill-button" onClick={onAiCreate}>
            <Sparkles size={15} />
            <span>AI 创建</span>
          </button>
          <button
            type="button"
            className="apple-compact-primary"
            onClick={() => setShowCreate(true)}
          >
            <Plus size={16} />
            <span>新建</span>
          </button>
        </div>
      </div>

      {/* Row 3: Status Segmented Filter */}
      <div className="apple-status-segments" role="tablist" aria-label="事件状态筛选">
        {quickFilters.map((filter) => (
          <button
            key={filter.id}
            type="button"
            role="tab"
            aria-selected={quickFilter === filter.id}
            className={quickFilter === filter.id ? "active" : ""}
            onClick={() => setQuickFilter(filter.id)}
          >
            <span>{filter.label}</span>
            <small>{quickCounts[filter.id]}</small>
          </button>
        ))}
      </div>

      {/* Row 4: Single Tag Pill Strip */}
      {eventTagOptions.length > 0 && (
        <div className="apple-tag-strip" aria-label="按标签筛选">
          <button
            type="button"
            className={!tagFilter ? "apple-tag-pill active" : "apple-tag-pill"}
            onClick={() => setTagFilter("")}
          >
            <span className="event-tag-color all" />
            <span>全部标签</span>
          </button>
          {eventTagOptions.map((tag) => (
            <button
              type="button"
              key={tag.id}
              className={tagFilter === tag.id ? "apple-tag-pill active" : "apple-tag-pill"}
              onClick={() => setTagFilter(tagFilter === tag.id ? "" : tag.id)}
              title={formatTagName(tag, tagMap)}
            >
              <span className="event-tag-color" style={{ background: tag.color || "#8e8e93" }} />
              <span>{tag.parent_id ? formatTagName(tag, tagMap) : tag.name}</span>
            </button>
          ))}
        </div>
      )}

      {actionMessage && <p className="apple-field-error">{actionMessage}</p>}

      {/* Event Content: Flat Mode vs Portrait Horizontal Swipe Stack Mode */}
      <div className={displayMode === "stack" ? "apple-events-body is-deck-mode" : "apple-events-body"}>
        {!visibleEvents.length ? (
          <div className="empty-state apple-empty">
            <ListChecks size={34} />
            <strong>{hasFilters ? "没有符合筛选条件的事件" : "暂无事件"}</strong>
            <p>{hasFilters ? "尝试清空关键词、切换状态或选择全部标签。" : "点击右上角「新建」或「AI 创建」添加第一条事件。"}</p>
            {hasFilters && (
              <button
                type="button"
                className="apple-pill-button"
                style={{ marginTop: 10 }}
                onClick={() => {
                  setQuery("");
                  setTagFilter("");
                  setQuickFilter("all");
                }}
              >
                <RotateCcw size={14} />
                <span>重置筛选</span>
              </button>
            )}
          </div>
        ) : displayMode === "flat" ? (
          <div className="apple-flat-event-grid">
            {visibleEvents.map((event) => {
              const tag = event.tag_id ? tagMap.get(event.tag_id) ?? null : null;
              const busy = pendingEventId === event.id;
              const { completed, action, overdue } = optimisticDisplay(event, busy);
              const accentColor = overdue ? "#ff3b30" : tag?.color ?? "#007aff";
              const reminderLabel = formatReminderBadge(event);

              return (
                <article
                  key={event.id}
                  className={[
                    "apple-event-card",
                    overdue ? "is-overdue" : "",
                    completed ? "is-done" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{ "--card-accent": accentColor } as React.CSSProperties}
                  onClick={() => onSelect(event)}
                >
                  <div className="apple-event-card-accent" />
                  <div className="apple-event-card-body">
                    <div className="apple-event-card-top">
                      <span className="apple-event-tag-badge">
                        <span className="tag-dot" style={{ background: tag?.color ?? "#8e8e93" }} />
                        <span>{tag ? formatTagName(tag, tagMap) : "未分类"}</span>
                      </span>
                      <div className="apple-event-pills">
                        {event.priority !== "normal" && (
                          <span className={`apple-mini-pill priority-${event.priority}`}>
                            {priorityLabel[event.priority]}
                          </span>
                        )}
                        <span className={overdue ? "apple-mini-pill danger" : completed ? "apple-mini-pill ok" : "apple-mini-pill"}>
                          {formatRemaining(event)}
                        </span>
                      </div>
                    </div>

                    <h3 className="apple-event-title">
                      {event.source_type === "image" && (
                        <span className="apple-img-tag" title="图片事件">
                          <ImageIcon size={12} />
                        </span>
                      )}
                      {event.title}
                    </h3>
                    {event.note_images?.[0] && (
                      <img
                        className="apple-event-note-thumb"
                        src={eventNoteImageUrl(event.note_images[0])}
                        alt=""
                      />
                    )}

                    <div className="apple-event-meta-row">
                      <span className="apple-event-time">
                        <Clock3 size={13} />
                        <span>截止 {formatDateTime(event.deadline_at)}</span>
                      </span>
                      {reminderLabel && (
                        <span className="apple-event-reminder-chip">
                          <Bell size={12} />
                          <span>{reminderLabel}</span>
                        </span>
                      )}
                      {event.location && (
                        <span className="apple-event-location">
                          <MapPin size={12} />
                          <span>{event.location}</span>
                        </span>
                      )}
                    </div>

                    <div
                      className="apple-event-card-footer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className={`apple-card-action-btn ${completed ? (action === "complete" ? "optimistic-checked" : "subtle") : "primary"}`}
                        disabled={busy}
                        onClick={() => void markDone(event)}
                      >
                        {action === "complete" ? (
                          <Check size={15} strokeWidth={2.8} />
                        ) : completed ? (
                          <RotateCcw size={15} />
                        ) : (
                          <Check size={15} />
                        )}
                        <span>{completed ? "已完成" : "完成"}</span>
                      </button>
                      <button
                        type="button"
                        className="apple-card-action-btn danger-ghost"
                        title="移入回收站"
                        disabled={busy}
                        onClick={() => moveToTrash(event)}
                      >
                        {action === "delete" ? <Loader2 className="spin" size={15} /> : <Trash2 size={15} />}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div
            className="apple-portrait-deck"
            tabIndex={0}
            aria-label="竖向堆叠事件卡片，左右滑动切换"
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                commitCardStep("right");
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                commitCardStep("left");
              }
            }}
          >
            <div className="apple-stack-bar">
              <span className="apple-stack-counter">
                {safeActiveIndex + 1} / {visibleEvents.length} · 左右滑动切换卡片
              </span>
              {visibleEvents.length > 1 && (
                <div className="apple-stack-steppers">
                  <button
                    type="button"
                    className="apple-icon-btn"
                    title="上一张"
                    aria-label="上一张"
                    onClick={() => commitCardStep("right")}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    className="apple-icon-btn"
                    title="下一张"
                    aria-label="下一张"
                    onClick={() => commitCardStep("left")}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              )}
            </div>

            <div className="apple-portrait-stage">
              {deckLayers.map(({ event, layer }) => {
                const tag = event.tag_id ? tagMap.get(event.tag_id) ?? null : null;
                const busy = pendingEventId === event.id;
                const { completed, action, overdue } = optimisticDisplay(event, busy);
                const accentColor = overdue ? "#ff3b30" : tag?.color ?? "#007aff";
                const isFront = layer === 0;
                const reminderLabel = formatReminderBadge(event);

                let cardStyle: React.CSSProperties;
                if (isFront) {
                  const tx =
                    flyDirection === "left"
                      ? -360
                      : flyDirection === "right"
                        ? 360
                        : dragX;
                  const rot =
                    flyDirection === "left"
                      ? -11
                      : flyDirection === "right"
                        ? 11
                        : Math.max(-10, Math.min(10, dragX * 0.038));
                  const ty = Math.min(14, Math.abs(dragX) * 0.04);
                  cardStyle = {
                    "--stack-accent": accentColor,
                    zIndex: 3,
                    transform: `translate3d(${tx}px, ${ty}px, 0) rotate(${rot}deg)`,
                    opacity: flyDirection ? 0 : 1,
                    transition: isDragging
                      ? "none"
                      : "transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease",
                  } as React.CSSProperties;
                } else {
                  const baseOffsetX = layer * 14;
                  const baseOffsetY = layer * 8;
                  const baseScale = 1 - layer * 0.055;
                  const nextOffsetX = (layer - 1) * 14;
                  const nextOffsetY = (layer - 1) * 8;
                  const nextScale = 1 - (layer - 1) * 0.055;
                  const currentX = baseOffsetX + (nextOffsetX - baseOffsetX) * dragProgress;
                  const currentY = baseOffsetY + (nextOffsetY - baseOffsetY) * dragProgress;
                  const currentScale = baseScale + (nextScale - baseScale) * dragProgress;
                  const baseOpacity = layer === 1 ? 0.92 : 0.76;
                  const currentOpacity = Math.min(1, baseOpacity + dragProgress * 0.14);
                  cardStyle = {
                    "--stack-accent": accentColor,
                    zIndex: Math.max(1, 3 - layer),
                    transform: `translate3d(${currentX}px, ${currentY}px, 0) scale(${currentScale})`,
                    opacity: currentOpacity,
                    transition: isDragging
                      ? "none"
                      : "transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease",
                  } as React.CSSProperties;
                }

                return (
                  <article
                    key={event.id}
                    className={[
                      "apple-portrait-card",
                      isFront ? "is-front" : "is-behind",
                      isFront && isDragging ? "is-dragging" : "",
                      overdue ? "is-overdue" : "",
                      completed ? "is-done" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={cardStyle}
                    onPointerDown={isFront ? handleCardPointerDown : undefined}
                    onPointerMove={isFront ? handleCardPointerMove : undefined}
                    onPointerUp={isFront ? finishCardDrag : undefined}
                    onPointerCancel={isFront ? finishCardDrag : undefined}
                    onClick={() => {
                      if (!isFront) {
                        commitCardStep("left");
                        return;
                      }
                      if (suppressClickRef.current) {
                        suppressClickRef.current = false;
                        return;
                      }
                      onSelect(event);
                    }}
                  >
                    <div className="apple-portrait-band" />

                    <div className="apple-portrait-top">
                      <span className="apple-portrait-tag">
                        <span className="apple-stack-tag-dot" style={{ background: accentColor }} />
                        <span>{tag ? formatTagName(tag, tagMap) : "未分类"}</span>
                      </span>
                      {event.priority !== "normal" && (
                        <span className={`apple-mini-pill priority-${event.priority}`}>
                          {priorityLabel[event.priority]}
                        </span>
                      )}
                    </div>

                    <div className="apple-portrait-hero">
                      <span
                        className={
                          overdue
                            ? "apple-portrait-countdown danger"
                            : completed
                              ? "apple-portrait-countdown ok"
                              : "apple-portrait-countdown"
                        }
                      >
                        {formatRemaining(event)}
                      </span>
                      <h3 className="apple-portrait-title">
                        {event.source_type === "image" && (
                          <span className="apple-img-tag" title="图片事件">
                            <ImageIcon size={12} />
                          </span>
                        )}
                        {event.title}
                      </h3>
                    </div>

                    <div className="apple-portrait-meta">
                      <div className="apple-portrait-meta-row">
                        <span className="apple-portrait-meta-label">截止时间</span>
                        <strong>{formatDateTime(event.deadline_at)}</strong>
                      </div>
                      <div className="apple-portrait-meta-row">
                        <span className="apple-portrait-meta-label">提醒设置</span>
                        <strong className={event.reminder_enabled ? "is-reminder-on" : "is-reminder-off"}>
                          {event.reminder_enabled ? <Bell size={13} /> : <BellOff size={13} />}
                          <span>{reminderLabel ?? "未开启提醒"}</span>
                        </strong>
                      </div>
                      <div className="apple-portrait-meta-row">
                        <span className="apple-portrait-meta-label">当前状态</span>
                        <strong>{statusLabel[event.status]}</strong>
                      </div>
                      {event.location && (
                        <div className="apple-portrait-meta-row">
                          <span className="apple-portrait-meta-label">地点</span>
                          <strong>{event.location}</strong>
                        </div>
                      )}
                      {event.notes && (
                        <div className="apple-portrait-note">
                          <span>备注</span>
                          <p>{event.notes}</p>
                        </div>
                      )}
                      {event.note_images?.[0] && (
                        <img
                          className="apple-portrait-note-thumb"
                          src={eventNoteImageUrl(event.note_images[0])}
                          alt=""
                        />
                      )}
                    </div>

                    <div
                      className="apple-portrait-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className={`apple-card-action-btn ${completed ? (action === "complete" ? "optimistic-checked" : "subtle") : "primary"}`}
                        disabled={busy}
                        onClick={() => void markDone(event)}
                      >
                        {action === "complete" ? (
                          <Check size={15} strokeWidth={2.8} />
                        ) : completed ? (
                          <RotateCcw size={15} />
                        ) : (
                          <Check size={15} />
                        )}
                        <span>{completed ? "已完成" : "标记完成"}</span>
                      </button>
                      <button
                        type="button"
                        className="apple-card-action-btn subtle"
                        onClick={() => onSelect(event)}
                      >
                        <span>详情</span>
                        <ChevronRight size={15} />
                      </button>
                      <button
                        type="button"
                        className="apple-card-action-btn danger-ghost"
                        title="移入回收站"
                        disabled={busy}
                        onClick={() => moveToTrash(event)}
                      >
                        {action === "delete" ? <Loader2 className="spin" size={15} /> : <Trash2 size={15} />}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            {visibleEvents.length > 1 && (
              <div className="apple-portrait-dots" role="tablist" aria-label="卡片进度">
                {visibleDotEvents.map((event, offset) => {
                  const idx = dotWindowStart + offset;
                  return (
                    <button
                      key={event.id}
                      type="button"
                      role="tab"
                      aria-selected={idx === safeActiveIndex}
                      aria-label={`切换到第 ${idx + 1} 张卡片`}
                      className={idx === safeActiveIndex ? "apple-portrait-dot active" : "apple-portrait-dot"}
                      onClick={() => {
                        setDragX(0);
                        setFlyDirection(null);
                        setActiveStackIndex(idx);
                      }}
                    />
                  );
                })}
                {visibleEvents.length > 12 && (
                  <span className="apple-portrait-dot-more">
                    {dotWindowStart + 1}-{dotWindowStart + visibleDotEvents.length}/{visibleEvents.length}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {showCreate &&
        renderCreateModal({
          onClose: () => setShowCreate(false),
          onCreated: (createdEvent) => {
            onEventCreated(createdEvent);
            setShowCreate(false);
          },
        })}
    </section>
  );
}
