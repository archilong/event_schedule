import {
  Bell,
  BellOff,
  Check,
  Clock3,
  Image as ImageIcon,
  SlidersHorizontal,
  ListChecks,
  Loader2,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { MutableRefObject, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { API_BASE } from "../api";
import type { EventItem, Tag } from "../types";
import { createPortal } from "react-dom";
import type { ApplePickerOption } from "./ApplePicker";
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
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [quickFilter, setQuickFilter] = useState<EventQuickFilter>("active");
  const [sortMode, setSortMode] = useState<EventSortMode>("deadline");
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftTagFilter, setDraftTagFilter] = useState<string[]>([]);
  const [draftSortMode, setDraftSortMode] = useState<EventSortMode>("deadline");
  const [showCreate, setShowCreate] = useState(false);
  const [pendingEventId, setPendingEventId] = useState<string | null>(null);
  const [pendingActionKind, setPendingActionKind] = useState<"complete" | "delete" | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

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
      const matchesTag = !tagFilter.length || (event.tag_id ? tagFilter.includes(event.tag_id) : false);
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

  const hasFilters = Boolean(query || tagFilter || quickFilter !== "all" || sortMode !== "deadline");
  const activeTags = tagFilter.map((id) => tagMap.get(id)).filter((tag): tag is Tag => Boolean(tag));
  const activeFilterCount = (tagFilter.length ? 1 : 0) + (sortMode !== "deadline" ? 1 : 0);
  const toggleDraftTag = (tagId: string) => {
    setDraftTagFilter((current) => current.includes(tagId) ? current.filter((id) => id !== tagId) : [...current, tagId]);
  };

  useEffect(() => {
    if (!filterOpen) return undefined;
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      setFilterOpen(false);
    };
    window.addEventListener("event-schedule-back", onBack, true);
    return () => window.removeEventListener("event-schedule-back", onBack, true);
  }, [filterOpen]);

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
        <button
          type="button"
          className={`apple-icon-btn apple-filter-trigger${activeFilterCount ? " is-active" : ""}`}
          aria-label="筛选和排序"
          title="筛选和排序"
          onClick={() => {
            setDraftTagFilter(tagFilter);
            setDraftSortMode(sortMode);
            setFilterOpen(true);
          }}
        >
          <SlidersHorizontal size={17} />
          {activeFilterCount > 0 && <i className="apple-filter-dot" />}
        </button>
      </div>

      {/* Row 2: Create Actions */}
      <div className="apple-events-controls">
        <div className="apple-events-cta-group">
          {activeTags.map((tag) => (
            <button
              key={tag.id}
              type="button"
              className="apple-tag-pill active apple-active-tag-chip"
              onClick={() => setTagFilter((current) => current.filter((id) => id !== tag.id))}
              title="点击移除此标签筛选"
            >
              <span className="event-tag-color" style={{ background: tag.color || "#8e8e93" }} />
              <span>{formatTagName(tag, tagMap)}</span>
              <span aria-hidden="true">×</span>
            </button>
          ))}
          {activeTags.length > 1 && (
            <button type="button" className="calendar-clear-filters" onClick={() => setTagFilter([])}>清空</button>
          )}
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

      {actionMessage && <p className="apple-field-error">{actionMessage}</p>}

      <div className="apple-events-body">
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
                  setTagFilter([]);
                  setQuickFilter("all");
                }}
              >
                <RotateCcw size={14} />
                <span>重置筛选</span>
              </button>
            )}
          </div>
        ) : (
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
        )}
      </div>

      {filterOpen && createPortal(
        <div className="app-dialog-layer" role="presentation" onClick={() => setFilterOpen(false)}>
          <section
            className="app-dialog-card event-filter-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="筛选和排序"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="event-filter-head">
              <strong>筛选和排序</strong>
              <button type="button" className="app-dialog-close" aria-label="关闭" onClick={() => setFilterOpen(false)}>×</button>
            </div>
            <div className="event-filter-body">
              <div className="event-filter-field">
                <span>排序方式</span>
                <div className="filter-chip-row" role="radiogroup" aria-label="排序方式">
                  {EVENT_SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={draftSortMode === opt.value}
                      className={`filter-chip${draftSortMode === opt.value ? " active" : ""}`}
                      onClick={() => setDraftSortMode(opt.value as EventSortMode)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="event-filter-field">
                <div className="event-filter-label-row">
                  <span>标签（可多选）</span>
                  {draftTagFilter.length > 0 && (
                    <button type="button" className="calendar-clear-filters" onClick={() => setDraftTagFilter([])}>清空已选 ({draftTagFilter.length})</button>
                  )}
                </div>
                {eventTagOptions.length ? (
                  <div className="filter-chip-cloud" role="group" aria-label="标签多选">
                    {eventTagOptions.map((tag) => {
                      const selected = draftTagFilter.includes(tag.id);
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          aria-pressed={selected}
                          className={`filter-tag-chip${selected ? " active" : ""}`}
                          style={selected && tag.color ? ({ "--tag-color": tag.color } as React.CSSProperties) : undefined}
                          onClick={() => toggleDraftTag(tag.id)}
                        >
                          <i style={{ background: tag.color || "#8e8e93" }} />
                          <span>{formatTagName(tag, tagMap)}</span>
                          {selected && <span className="filter-chip-check" aria-hidden="true">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="event-filter-empty-hint">还没有标签，去设置 → 数据与分类里创建</p>
                )}
              </div>
            </div>
            <div className="app-dialog-actions">
              <button
                type="button"
                className="app-dialog-secondary"
                onClick={() => { setDraftTagFilter([]); setDraftSortMode("deadline"); }}
              >
                重置
              </button>
              <button
                type="button"
                className="app-dialog-primary"
                onClick={() => { setTagFilter(draftTagFilter); setSortMode(draftSortMode); setFilterOpen(false); }}
              >
                应用
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}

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
