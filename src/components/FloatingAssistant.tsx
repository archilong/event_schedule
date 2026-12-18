import { Check, Loader2, RefreshCw, Send, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, ApiError, mergeRemoteRecordsIntoLocal } from "../api";
import type {
  EventItem,
  ModelProfile,
  NoteItem,
  PageAssistantStep,
  PageAssistantTask,
  PageAssistantTurn,
} from "../types";
import { resolveDefaultModel } from "../utils/appHelpers";
import type { BirthdayItem } from "../utils/birthdays";
import { ButlerAvatarOrb } from "./ButlerIcon";
import type { ActiveNoteContext } from "./NotesModule";

export interface AssistantContext {
  view: string;
  pageKind?: string;
  label: string;
  note?: ActiveNoteContext | null;
  eventId?: string | null;
  eventTitle?: string | null;
}

export interface AssistantOpenRequest {
  id: number;
  prompt?: string;
  autoSend?: boolean;
}

export interface PreparedPageAssistantTask {
  view: string;
  page_kind?: string | null;
  resource_id?: string | null;
  page_label?: string;
  visible_event_ids?: string[];
  scope_to_visible_events?: boolean;
}

interface FloatingAssistantProps {
  accountId: string;
  models: ModelProfile[];
  context: AssistantContext;
  openRequest: AssistantOpenRequest | null;
  showOrb?: boolean;
  backEventName: string;
  onPrepareTask: () => Promise<PreparedPageAssistantTask>;
  onNoteUpdated: (note: NoteItem) => void;
  onNoteCreated: (note: NoteItem) => void;
  onEventUpdated: (event: EventItem) => void;
  onBirthdayUpdated: (birthday: BirthdayItem) => void;
  onTaskBusyChange: (contextKey: string, busy: boolean) => void;
}

interface PageAssistantSession {
  taskId: string | null;
  label: string;
  turns: PageAssistantTurn[];
  loading: boolean;
  submitting: boolean;
  error: string | null;
}

const ORB_POSITION_KEY = "event_schedule_floating_ai_orb";
const TASK_STORAGE_PREFIX = "event_schedule_page_ai_tasks_v3";
const SHEET_MIN_HEIGHT = 220;
const SHEET_MAX_VIEWPORT_RATIO = 0.52;

export function buildAssistantContextKey(context: AssistantContext) {
  return `${context.view}:${context.pageKind ?? ""}:${context.note?.id ?? ""}:${context.eventId ?? ""}`;
}

function clampSheetHeight(value: number) {
  const maximum = Math.max(SHEET_MIN_HEIGHT, Math.floor(window.innerHeight * SHEET_MAX_VIEWPORT_RATIO));
  return Math.min(Math.max(SHEET_MIN_HEIGHT, value), maximum);
}

function initialSheetHeight() {
  return clampSheetHeight(Math.max(260, window.innerHeight * 0.38));
}

function orbInitialPosition() {
  try {
    const raw = window.localStorage.getItem(ORB_POSITION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { x?: number; y?: number };
      if (typeof parsed.x === "number" && typeof parsed.y === "number") {
        return {
          x: Math.min(Math.max(10, parsed.x), Math.max(10, window.innerWidth - 68)),
          y: Math.min(Math.max(52, parsed.y), Math.max(52, window.innerHeight - 92)),
        };
      }
    }
  } catch {
    // Use the default dock position.
  }
  return {
    x: Math.max(16, window.innerWidth - 76),
    y: Math.max(96, window.innerHeight - 170),
  };
}

function suggestionsFor(context: AssistantContext) {
  if (context.view === "notes" && context.pageKind === "knowledge") {
    return ["总结知识库中的关键主题", "检索与当前主题相关的笔记"];
  }
  if (context.view === "notes" && context.pageKind === "birthdays") {
    return ["这个月有谁过生日？", "帮我添加一条生日记录"];
  }
  if (context.view === "notes") {
    if (!context.note) return [];
    return ["润色当前笔记", "总结并追加到当前笔记", "修改当前笔记标题"];
  }
  if (context.view === "events" || context.view === "calendar" || context.view === "gantt") {
    return ["完成当前选中的事件", "把选中的事件改到明天", "在当前页面新建一个事件"];
  }
  if (context.view === "settings") {
    return ["如何修改提醒设置？", "在哪里配置 AI 模型？"];
  }
  return [];
}

function storageKey(accountId: string) {
  return `${TASK_STORAGE_PREFIX}:${accountId || "anonymous"}`;
}

function readTaskMap(accountId: string): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(storageKey(accountId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string" && Boolean(entry[1]),
      ),
    );
  } catch {
    return {};
  }
}

function readStoredTaskId(accountId: string, contextKey: string) {
  return readTaskMap(accountId)[contextKey] ?? null;
}

function writeStoredTaskId(accountId: string, contextKey: string, taskId: string | null) {
  try {
    const current = readTaskMap(accountId);
    if (taskId) current[contextKey] = taskId;
    else delete current[contextKey];
    const key = storageKey(accountId);
    if (Object.keys(current).length) window.localStorage.setItem(key, JSON.stringify(current));
    else window.localStorage.removeItem(key);
  } catch {
    // Task state still remains available for the current app session.
  }
}

function createSession(label = ""): PageAssistantSession {
  return {
    taskId: null,
    label,
    turns: [],
    loading: false,
    submitting: false,
    error: null,
  };
}

export function FloatingAssistant({
  accountId,
  models,
  context,
  openRequest,
  showOrb = true,
  backEventName,
  onPrepareTask,
  onNoteUpdated,
  onNoteCreated,
  onEventUpdated,
  onBirthdayUpdated,
  onTaskBusyChange,
}: FloatingAssistantProps) {
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<Record<string, PageAssistantSession>>({});
  const [dismissedContexts, setDismissedContexts] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [position, setPosition] = useState(orbInitialPosition);
  const [sheetHeight, setSheetHeight] = useState(initialSheetHeight);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const refreshingRef = useRef<Set<string>>(new Set());
  const startingKeysRef = useRef<Set<string>>(new Set());
  const appliedResourcesRef = useRef<Set<string>>(new Set());
  const previousBusyRef = useRef<Map<string, boolean>>(new Map());
  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const dragMovedRef = useRef(false);
  const sheetDragRef = useRef<{ startY: number; startHeight: number } | null>(null);
  const previousContextKeyRef = useRef("");
  const contentRef = useRef<HTMLDivElement | null>(null);
  const defaultModel = useMemo(() => resolveDefaultModel(models), [models]);
  const contextKey = buildAssistantContextKey(context);
  const isButler = context.view === "butler";
  const activeSession = sessions[contextKey] ?? createSession(context.label);
  const activeDraft = drafts[contextKey] ?? "";
  const activeRunning = activeSession.submitting
    || activeSession.turns.some((turn) => turn.status === "running");

  const updateSession = useCallback((
    key: string,
    fallbackLabel: string,
    updater: (current: PageAssistantSession) => PageAssistantSession,
  ) => {
    setSessions((current) => {
      const base = current[key] ?? createSession(fallbackLabel);
      const next = updater(base);
      const all = { ...current, [key]: next };
      sessionsRef.current = all;
      return all;
    });
  }, []);

  const applySnapshot = useCallback((
    key: string,
    fallbackLabel: string,
    snapshot: PageAssistantTask,
  ) => {
    const applied = appliedResourcesRef.current;
    for (const turn of snapshot.turns) {
      for (let index = 0; index < turn.resources.length; index += 1) {
        const resourceEvent = turn.resources[index];
        const eventId = resourceEvent.event_id || `${snapshot.task_id}:${turn.id}:${index}`;
        if (applied.has(eventId)) continue;
        applied.add(eventId);
        if (resourceEvent.resource_type === "note") {
          const note = resourceEvent.resource as NoteItem;
          void mergeRemoteRecordsIntoLocal(accountId, { notes: [note] });
          if (resourceEvent.action === "created") onNoteCreated(note);
          else onNoteUpdated(note);
        } else if (resourceEvent.resource_type === "birthday") {
          onBirthdayUpdated(resourceEvent.resource as BirthdayItem);
        } else {
          const event = resourceEvent.resource as EventItem;
          void api.mergeEventsToLocal([event]);
          onEventUpdated(event);
        }
      }
    }
    writeStoredTaskId(accountId, key, snapshot.task_id);
    updateSession(key, fallbackLabel, (current) => ({
      ...current,
      taskId: snapshot.task_id,
      label: snapshot.label || current.label || fallbackLabel,
      turns: current.submitting
        ? [
            ...snapshot.turns,
            ...current.turns.filter((turn) => (
              turn.status === "running"
              && !snapshot.turns.some((remote) => remote.id === turn.id)
            )),
          ]
        : snapshot.turns,
      loading: false,
      error: null,
    }));
  }, [accountId, onBirthdayUpdated, onEventUpdated, onNoteCreated, onNoteUpdated, updateSession]);

  const fetchTask = useCallback(async (key: string, taskId: string, quiet = false) => {
    const guardKey = `${key}:${taskId}`;
    if (refreshingRef.current.has(guardKey)) return;
    refreshingRef.current.add(guardKey);
    if (!quiet) {
      updateSession(key, sessionsRef.current[key]?.label ?? "", (current) => ({
        ...current,
        taskId,
        loading: true,
      }));
    }
    try {
      const snapshot = await api.getPageAssistantTask(taskId);
      applySnapshot(key, snapshot.label, snapshot);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 404) {
        writeStoredTaskId(accountId, key, null);
        appliedResourcesRef.current = new Set(
          [...appliedResourcesRef.current].filter((item) => !item.startsWith(`${taskId}:`)),
        );
        updateSession(key, sessionsRef.current[key]?.label ?? "", (current) => ({
          ...current,
          taskId: null,
          turns: [],
          loading: false,
          error: "本页任务已过期，请重新发送。",
        }));
      } else if (!quiet) {
        const message = reason instanceof Error ? reason.message : "页面任务加载失败";
        updateSession(key, sessionsRef.current[key]?.label ?? "", (current) => ({
          ...current,
          loading: false,
          error: message,
        }));
      }
    } finally {
      refreshingRef.current.delete(guardKey);
    }
  }, [accountId, applySnapshot, updateSession]);

  const ensureTask = useCallback(async (
    key: string,
    targetLabel: string,
    forceNew = false,
  ) => {
    const existing = forceNew
      ? null
      : sessionsRef.current[key]?.taskId ?? readStoredTaskId(accountId, key);
    if (existing) return existing;
    const prepared = await onPrepareTask();
    const created = await api.createPageAssistantTask(prepared);
    writeStoredTaskId(accountId, key, created.task_id);
    updateSession(key, created.label || targetLabel, (current) => ({
      ...current,
      taskId: created.task_id,
      label: created.label || current.label || targetLabel,
      loading: false,
      error: null,
    }));
    return created.task_id;
  }, [accountId, onPrepareTask, updateSession]);

  const sendMessage = useCallback(async (overrideText?: string) => {
    const targetKey = contextKey;
    const targetLabel = context.label;
    const text = (overrideText !== undefined ? overrideText : drafts[targetKey] ?? "").trim();
    if (!text || startingKeysRef.current.has(targetKey)) return;
    if (sessionsRef.current[targetKey]?.turns.some((turn) => turn.status === "running")) return;
    startingKeysRef.current.add(targetKey);
    setDrafts((current) => ({ ...current, [targetKey]: "" }));

    const turnId = `page-turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const nowSeconds = Date.now() / 1000;
    const optimisticTurn: PageAssistantTurn = {
      id: turnId,
      content: text,
      status: "running",
      steps: [],
      resources: [],
      result: "",
      error: "",
      created_at: nowSeconds,
      updated_at: nowSeconds,
    };
    updateSession(targetKey, targetLabel, (current) => ({
      ...current,
      label: current.label || targetLabel,
      turns: [...current.turns, optimisticTurn],
      submitting: true,
      error: null,
    }));

    try {
      let taskId = sessionsRef.current[targetKey]?.taskId
        ?? readStoredTaskId(accountId, targetKey);
      if (!taskId) taskId = await ensureTask(targetKey, targetLabel);
      let snapshot: PageAssistantTask;
      try {
        snapshot = await api.sendPageAssistantMessage(
          taskId,
          text,
          defaultModel?.id,
          turnId,
        );
      } catch (reason) {
        if (!(reason instanceof ApiError) || reason.status !== 404) throw reason;
        writeStoredTaskId(accountId, targetKey, null);
        appliedResourcesRef.current = new Set(
          [...appliedResourcesRef.current].filter((item) => !item.startsWith(`${taskId}:`)),
        );
        updateSession(targetKey, targetLabel, (current) => ({
          ...current,
          taskId: null,
          turns: [],
        }));
        const freshTaskId = await ensureTask(targetKey, targetLabel, true);
        snapshot = await api.sendPageAssistantMessage(
          freshTaskId,
          text,
          defaultModel?.id,
          turnId,
        );
      }
      applySnapshot(targetKey, targetLabel, snapshot);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "页面助手执行失败";
      if (reason instanceof ApiError && reason.status === 404) {
        writeStoredTaskId(accountId, targetKey, null);
      }
      updateSession(targetKey, targetLabel, (current) => ({
        ...current,
        taskId: reason instanceof ApiError && reason.status === 404 ? null : current.taskId,
        turns: current.turns.map((turn) => (
          turn.id === turnId
            ? { ...turn, status: "error", error: message, updated_at: Date.now() / 1000 }
            : turn
        )),
      }));
    } finally {
      startingKeysRef.current.delete(targetKey);
      updateSession(targetKey, targetLabel, (current) => ({
        ...current,
        submitting: false,
      }));
    }
  }, [
    accountId,
    applySnapshot,
    context.label,
    contextKey,
    defaultModel?.id,
    drafts,
    ensureTask,
    updateSession,
  ]);

  const closeAssistant = useCallback(() => {
    setDismissedContexts((current) => ({ ...current, [contextKey]: true }));
    setOpen(false);
  }, [contextKey]);

  const resetActiveTask = useCallback(async () => {
    const key = contextKey;
    const taskId = sessionsRef.current[key]?.taskId ?? readStoredTaskId(accountId, key);
    if (taskId) {
      await api.deletePageAssistantTask(taskId).catch(() => undefined);
      appliedResourcesRef.current = new Set(
        [...appliedResourcesRef.current].filter((item) => !item.startsWith(`${taskId}:`)),
      );
    }
    writeStoredTaskId(accountId, key, null);
    setDrafts((current) => ({ ...current, [key]: "" }));
    updateSession(key, context.label, () => createSession(context.label));
  }, [accountId, context.label, contextKey, updateSession]);

  useEffect(() => {
    if (!previousContextKeyRef.current) {
      previousContextKeyRef.current = contextKey;
      return;
    }
    if (previousContextKeyRef.current === contextKey) return;
    previousContextKeyRef.current = contextKey;
    setOpen(false);
  }, [contextKey]);

  useEffect(() => {
    if (!open || isButler) return;
    if (dismissedContexts[contextKey]) return;
    const existing = sessionsRef.current[contextKey];
    if (existing?.taskId) {
      void fetchTask(contextKey, existing.taskId, existing.turns.length > 0);
      return;
    }
    const storedTaskId = readStoredTaskId(accountId, contextKey);
    if (storedTaskId) {
      updateSession(contextKey, context.label, (current) => ({
        ...current,
        taskId: storedTaskId,
        label: current.label || context.label,
      }));
      void fetchTask(contextKey, storedTaskId);
      return;
    }
    updateSession(contextKey, context.label, (current) => ({
      ...current,
      label: current.label || context.label,
    }));
  }, [accountId, context.label, contextKey, dismissedContexts, fetchTask, isButler, open, updateSession]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeAssistant();
    };
    const onBack = (event: Event) => {
      if (event.cancelable) event.preventDefault();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      closeAssistant();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(backEventName, onBack, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(backEventName, onBack, true);
    };
  }, [backEventName, closeAssistant, open]);

  useEffect(() => {
    const visualViewport = window.visualViewport;
    const updateKeyboardInset = () => {
      if (!visualViewport) {
        setKeyboardInset(0);
        return;
      }
      setKeyboardInset(Math.max(0, window.innerHeight - visualViewport.height - visualViewport.offsetTop));
    };
    const updateSheetSize = () => setSheetHeight((current) => clampSheetHeight(current));
    visualViewport?.addEventListener("resize", updateKeyboardInset);
    visualViewport?.addEventListener("scroll", updateKeyboardInset);
    window.addEventListener("resize", updateSheetSize);
    return () => {
      visualViewport?.removeEventListener("resize", updateKeyboardInset);
      visualViewport?.removeEventListener("scroll", updateKeyboardInset);
      window.removeEventListener("resize", updateSheetSize);
    };
  }, []);

  useEffect(() => {
    const currentBusy = new Map<string, boolean>();
    for (const [key, session] of Object.entries(sessions)) {
      const busy = session.submitting
        || session.turns.some((turn) => turn.status === "running");
      currentBusy.set(key, busy);
      if (previousBusyRef.current.get(key) !== busy) {
        onTaskBusyChange(key, busy);
      }
    }
    for (const [key, busy] of previousBusyRef.current) {
      if (busy && !currentBusy.get(key)) onTaskBusyChange(key, false);
    }
    previousBusyRef.current = currentBusy;
  }, [onTaskBusyChange, sessions]);

  useEffect(() => () => {
    for (const key of previousBusyRef.current.keys()) {
      onTaskBusyChange(key, false);
    }
  }, [onTaskBusyChange]);

  useEffect(() => {
    if (!openRequest || isButler) return;
    setOpen(true);
    if (openRequest.prompt) {
      if (openRequest.autoSend) {
        setDrafts((current) => ({ ...current, [contextKey]: "" }));
        void sendMessage(openRequest.prompt);
      } else {
        setDrafts((current) => ({ ...current, [contextKey]: openRequest.prompt ?? "" }));
      }
    }
  }, [openRequest?.id]);

  const runningSignature = useMemo(
    () => Object.entries(sessions)
      .filter(([, session]) => (
        session.taskId
        && !session.submitting
        && session.turns.some((turn) => turn.status === "running")
      ))
      .map(([key, session]) => `${key}@${session.taskId}`)
      .join("|"),
    [sessions],
  );

  useEffect(() => {
    if (!runningSignature) return undefined;
    let cancelled = false;
    let timer = 0;
    const tick = async () => {
      if (cancelled) return;
      const running = Object.entries(sessionsRef.current).filter(([, session]) => (
        session.taskId
        && !session.submitting
        && session.turns.some((turn) => turn.status === "running")
      ));
      await Promise.all(
        running.map(([key, session]) => fetchTask(key, session.taskId as string, true)),
      );
      if (cancelled) return;
      const activeIsRunning = sessionsRef.current[contextKey]?.turns.some(
        (turn) => turn.status === "running",
      );
      timer = window.setTimeout(tick, open && activeIsRunning ? 450 : 1000);
    };
    timer = window.setTimeout(tick, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [contextKey, fetchTask, open, runningSignature]);

  const lastTurn = activeSession.turns[activeSession.turns.length - 1];
  useEffect(() => {
    if (!open) return;
    const node = contentRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [
    activeSession.turns.length,
    contextKey,
    lastTurn?.status,
    lastTurn?.steps.length,
    lastTurn?.updated_at,
    open,
  ]);

  const onOrbPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragMovedRef.current = false;
    dragStateRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: position.x,
      originY: position.y,
      moved: false,
    };
  };

  const onOrbPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (Math.abs(deltaX) + Math.abs(deltaY) > 5) {
      drag.moved = true;
      dragMovedRef.current = true;
    }
    if (!drag.moved) return;
    setPosition({
      x: Math.min(Math.max(10, drag.originX + deltaX), window.innerWidth - 68),
      y: Math.min(Math.max(52, drag.originY + deltaY), window.innerHeight - 92),
    });
  };

  const onOrbPointerUp = () => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    if (!drag?.moved) return;
    setPosition((current) => {
      const snapped = {
        x: current.x + 28 < window.innerWidth / 2 ? 12 : window.innerWidth - 68,
        y: current.y,
      };
      window.localStorage.setItem(ORB_POSITION_KEY, JSON.stringify(snapped));
      return snapped;
    });
  };

  const onSheetHandlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    sheetDragRef.current = { startY: event.clientY, startHeight: sheetHeight };
  };

  const onSheetHandlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = sheetDragRef.current;
    if (!drag) return;
    setSheetHeight(clampSheetHeight(drag.startHeight + drag.startY - event.clientY));
  };

  const onSheetHandlePointerUp = () => {
    sheetDragRef.current = null;
  };

  if (isButler) return null;

  const suggestions = suggestionsFor(context);
  const canSend = Boolean(activeDraft.trim()) && !activeRunning;

  return (
    <>
      {showOrb && (
        <button
          className={`floating-ai-orb ${open ? "is-open" : ""}`}
          style={{ left: position.x, top: position.y }}
          onPointerDown={onOrbPointerDown}
          onPointerMove={onOrbPointerMove}
          onPointerUp={onOrbPointerUp}
          onPointerCancel={onOrbPointerUp}
          onClick={() => {
            if (dragMovedRef.current) {
              dragMovedRef.current = false;
              return;
            }
            if (open) closeAssistant();
            else {
              setDismissedContexts((current) => ({ ...current, [contextKey]: false }));
              setOpen(true);
            }
          }}
          aria-label="唤起页面临时任务助手"
          title="页面临时任务助手（可拖动）"
        >
          <ButlerAvatarOrb size={52} />
          <span className="floating-ai-orb-halo" />
        </button>
      )}

      {open && createPortal(
        <div
          className="page-ai-layer"
          style={{ bottom: keyboardInset }}
        >
          <section
            className="page-ai-sheet"
            style={{ height: sheetHeight }}
            aria-label="页面临时任务助手"
          >
            <button
              className="page-ai-drag-handle"
              aria-label="拖动调整高度"
              onPointerDown={onSheetHandlePointerDown}
              onPointerMove={onSheetHandlePointerMove}
              onPointerUp={onSheetHandlePointerUp}
              onPointerCancel={onSheetHandlePointerUp}
            >
              <span />
            </button>

            <header className="page-ai-header">
              <div className="page-ai-title">
                <ButlerAvatarOrb size={28} />
                <div>
                  <strong>页面临时任务</strong>
                  <span>各页面独立 · 收起后后台继续</span>
                </div>
              </div>
              <div className="page-ai-context" title={activeSession.label || context.label}>
                <Sparkles size={12} />
                {activeSession.label || context.label}
              </div>
              <div className="page-ai-header-actions">
                <button
                  className="page-ai-close"
                  title="为本页开启新任务"
                  onClick={() => void resetActiveTask()}
                >
                  <RefreshCw size={16} />
                </button>
                <button
                  className="page-ai-close"
                  title="收起（任务继续在后台执行）"
                  onClick={closeAssistant}
                >
                  <X size={18} />
                </button>
              </div>
            </header>

            <div className="page-ai-content" ref={contentRef}>
              {activeSession.loading && activeSession.turns.length === 0 && (
                <div className="page-ai-empty">
                  <Loader2 className="spin" size={16} />
                  <p>正在恢复本页任务…</p>
                </div>
              )}

              {!activeSession.loading && activeSession.turns.length === 0 && (
                <div className="page-ai-empty">
                  <p>只处理当前页面，回复会在后台完成，实时修改会直接显示在底层界面中。</p>
                  {suggestions.length > 0 && (
                    <div className="page-ai-suggestions">
                      {suggestions.map((suggestion) => (
                        <button
                          key={suggestion}
                          onClick={() => setDrafts((current) => ({
                            ...current,
                            [contextKey]: suggestion,
                          }))}
                        >
                          {suggestion}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeSession.turns.map((turn) => (
                <div className="page-ai-turn" key={turn.id}>
                  <div className="page-ai-user-row">
                    <div className="page-ai-user-bubble">{turn.content}</div>
                  </div>
                  <div className="page-ai-assistant-row">
                    {turn.steps.length > 0 && (
                      <div className="page-ai-steps" aria-live="polite">
                        {turn.steps.map((step: PageAssistantStep) => (
                          <div key={step.id} className={`page-ai-step ${step.kind}`}>
                            {step.kind === "working"
                              ? <Loader2 className="spin" size={13} />
                              : step.kind === "success"
                                ? <Check size={13} />
                                : <X size={13} />}
                            <span>{step.text}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {turn.status === "running" && (
                      <div className="page-ai-typing" aria-live="polite">
                        <Loader2 className="spin" size={14} />
                        <span>正在后台处理，收起窗口不会中断</span>
                      </div>
                    )}
                    {turn.result && <div className="page-ai-result">{turn.result}</div>}
                    {turn.error && <div className="page-ai-error">{turn.error}</div>}
                  </div>
                </div>
              ))}

              {activeSession.error && (
                <div className="page-ai-error">{activeSession.error}</div>
              )}
            </div>

            <div className="page-ai-composer">
              <textarea
                value={activeDraft}
                onChange={(event) => setDrafts((current) => ({
                  ...current,
                  [contextKey]: event.target.value,
                }))}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    if (canSend) void sendMessage();
                  }
                }}
                rows={1}
                placeholder={context.pageKind === "knowledge"
                  ? "向个人知识库提问…"
                  : context.note
                    ? `修改《${context.note.title}》…`
                    : `操作当前${context.label}…`}
              />
              <button
                title={activeRunning ? "正在后台执行" : "发送"}
                disabled={!canSend}
                onClick={() => void sendMessage()}
              >
                {activeRunning ? <Loader2 className="spin" size={17} /> : <Send size={17} />}
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
