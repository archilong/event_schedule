import { Check, Loader2, Send, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import type {
  EventItem,
  ModelProfile,
  NoteItem,
  PageAssistantStreamEvent,
} from "../types";
import { resolveDefaultModel } from "../utils/appHelpers";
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
  models: ModelProfile[];
  context: AssistantContext;
  openRequest: AssistantOpenRequest | null;
  backEventName: string;
  onPrepareTask: () => Promise<PreparedPageAssistantTask>;
  onNoteUpdated: (note: NoteItem) => void;
  onNoteCreated: (note: NoteItem) => void;
  onEventUpdated: (event: EventItem) => void;
  onTaskBusyChange: (busy: boolean) => void;
}

interface TaskStep {
  id: number;
  kind: "working" | "success" | "error";
  text: string;
}

const ORB_POSITION_KEY = "event_schedule_floating_ai_orb";
const SHEET_MIN_HEIGHT = 220;
const SHEET_MAX_VIEWPORT_RATIO = 0.52;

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

export function FloatingAssistant({
  models,
  context,
  openRequest,
  backEventName,
  onPrepareTask,
  onNoteUpdated,
  onNoteCreated,
  onEventUpdated,
  onTaskBusyChange,
}: FloatingAssistantProps) {
  const [open, setOpen] = useState(false);
  const [, setTaskId] = useState<string | null>(null);
  const [taskLabel, setTaskLabel] = useState(context.label);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [steps, setSteps] = useState<TaskStep[]>([]);
  const [result, setResult] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState(orbInitialPosition);
  const [sheetHeight, setSheetHeight] = useState(initialSheetHeight);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const taskIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sendingRef = useRef(false);
  const stepSequenceRef = useRef(0);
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
  const defaultModel = useMemo(() => resolveDefaultModel(models), [models]);
  const contextKey = `${context.view}:${context.pageKind ?? ""}:${context.note?.id ?? ""}:${context.eventId ?? ""}`;
  const isButler = context.view === "butler";

  const appendStep = useCallback((kind: TaskStep["kind"], text: string) => {
    const clean = text.trim();
    if (!clean) return;
    stepSequenceRef.current += 1;
    const next: TaskStep = {
      id: stepSequenceRef.current,
      kind,
      text: clean.slice(0, 260),
    };
    setSteps((current) => [...current.slice(-9), next]);
  }, []);

  const clearTaskState = useCallback((deleteRemote = true) => {
    abortRef.current?.abort();
    abortRef.current = null;
    const previousTaskId = taskIdRef.current;
    taskIdRef.current = null;
    if (deleteRemote && previousTaskId) {
      void api.deletePageAssistantTask(previousTaskId).catch(() => undefined);
    }
    setTaskId(null);
    setSteps([]);
    setResult("");
    setInput("");
    setError(null);
    setSending(false);
    sendingRef.current = false;
    onTaskBusyChange(false);
  }, [onTaskBusyChange]);

  const closeAssistant = useCallback(() => {
    clearTaskState(true);
    setOpen(false);
  }, [clearTaskState]);

  useEffect(() => {
    if (!previousContextKeyRef.current) {
      previousContextKeyRef.current = contextKey;
      return;
    }
    if (previousContextKeyRef.current === contextKey) return;
    previousContextKeyRef.current = contextKey;
    if (open) closeAssistant();
  }, [closeAssistant, contextKey, open]);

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

  useEffect(() => () => {
    abortRef.current?.abort();
    const previousTaskId = taskIdRef.current;
    if (previousTaskId) void api.deletePageAssistantTask(previousTaskId).catch(() => undefined);
    onTaskBusyChange(false);
  }, [onTaskBusyChange]);

  const ensureTask = async () => {
    if (taskIdRef.current) return taskIdRef.current;
    const prepared = await onPrepareTask();
    const created = await api.createPageAssistantTask(prepared);
    taskIdRef.current = created.task_id;
    setTaskId(created.task_id);
    setTaskLabel(created.label);
    return created.task_id;
  };

  const handleStreamEvent = useCallback((event: PageAssistantStreamEvent) => {
    if (event.type === "task.started") {
      setTaskLabel(event.label);
      return;
    }
    if (event.type === "status") {
      appendStep(event.level === "error" ? "error" : "working", event.message);
      return;
    }
    if (event.type === "resource.updated") {
      appendStep("success", event.summary);
      if (event.resource_type === "note") {
        const note = event.resource as NoteItem;
        if (event.action === "created") onNoteCreated(note);
        else onNoteUpdated(note);
      } else {
        onEventUpdated(event.resource as EventItem);
      }
      return;
    }
    if (event.type === "task.completed") {
      setSteps((current) => current.map((step) => step.kind === "working" ? { ...step, kind: "success" } : step));
      setResult(event.message);
      return;
    }
    if (event.type === "task.error") {
      setSteps((current) => current.map((step) => step.kind === "working" ? { ...step, kind: "error" } : step));
      setError(event.message);
    }
  }, [appendStep, onEventUpdated, onNoteCreated, onNoteUpdated]);

  const sendMessage = useCallback(async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    setResult("");
    setSteps([]);
    onTaskBusyChange(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let terminal = false;
    try {
      const activeTaskId = await ensureTask();
      await api.streamPageAssistantMessage(
        activeTaskId,
        text,
        defaultModel?.id,
        (event) => {
          if (event.type === "task.completed" || event.type === "task.error") terminal = true;
          handleStreamEvent(event);
        },
        controller.signal,
      );
      if (!terminal && !controller.signal.aborted) {
        setError("任务提前结束，请重试。");
      }
      if (!overrideText && !controller.signal.aborted) setInput("");
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === "AbortError")) {
        const message = reason instanceof Error ? reason.message : "页面助手执行失败";
        setError(message);
        if (message.includes("临时任务已结束")) {
          taskIdRef.current = null;
          setTaskId(null);
        }
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (!controller.signal.aborted) {
        sendingRef.current = false;
        setSending(false);
        onTaskBusyChange(false);
      }
    }
  }, [defaultModel?.id, handleStreamEvent, input, onTaskBusyChange]);

  useEffect(() => {
    if (!openRequest || isButler) return;
    if (open) clearTaskState(true);
    setOpen(true);
    setTaskLabel(context.label);
    if (openRequest.prompt) {
      if (openRequest.autoSend) {
        setInput("");
        void sendMessage(openRequest.prompt);
      } else {
        setInput(openRequest.prompt);
      }
    }
  }, [openRequest?.id]);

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

  return (
    <>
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
            clearTaskState(true);
            setTaskLabel(context.label);
            setOpen(true);
          }
        }}
        aria-label="唤起页面临时任务助手"
        title="页面临时任务助手（可拖动）"
      >
        <ButlerAvatarOrb size={52} />
        <span className="floating-ai-orb-halo" />
      </button>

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
                  <span>关闭后清空，不保留会话</span>
                </div>
              </div>
              <div className="page-ai-context" title={taskLabel}>
                <Sparkles size={12} />
                {taskLabel}
              </div>
              <button className="page-ai-close" title="关闭并取消" onClick={closeAssistant}>
                <X size={18} />
              </button>
            </header>

            <div className="page-ai-content">
              {steps.length > 0 && (
                <div className="page-ai-steps" aria-live="polite">
                  {steps.map((step) => (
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

              {!result && steps.length === 0 && (
                <div className="page-ai-empty">
                  <p>只处理当前页面，修改会直接显示在底层界面中。</p>
                  {suggestions.length > 0 && (
                    <div className="page-ai-suggestions">
                      {suggestions.map((suggestion) => (
                        <button key={suggestion} onClick={() => setInput(suggestion)}>
                          {suggestion}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {result && <div className="page-ai-result">{result}</div>}
              {error && <div className="page-ai-error">{error}</div>}
            </div>

            <div className="page-ai-composer">
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void sendMessage();
                  }
                }}
                rows={1}
                placeholder={context.note ? `修改《${context.note.title}》…` : `操作当前${context.label}…`}
              />
              <button
                title={sending ? "正在执行" : "发送"}
                disabled={sending || !input.trim()}
                onClick={() => void sendMessage()}
              >
                {sending ? <Loader2 className="spin" size={17} /> : <Send size={17} />}
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
