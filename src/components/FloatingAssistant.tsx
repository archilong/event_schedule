import { Camera, Check, ImagePlus, Loader2, RefreshCw, RotateCcw, Send, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, ApiError, mergeRemoteRecordsIntoLocal } from "../api";
import type {
  ButlerAttachment,
  EventItem,
  ModelProfile,
  NoteItem,
  PageAssistantStep,
  PageAssistantTask,
  PageAssistantTurn,
} from "../types";
import { resolveDefaultModel } from "../utils/appHelpers";
import { getActiveTimeZone } from "../utils/timezone";
import type { BirthdayItem } from "../utils/birthdays";
import type { AnniversaryItem } from "../utils/anniversaries";
import type { HolidayItem } from "../utils/holidays";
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
  onOpenRequestHandled?: (id: number) => void;
  showOrb?: boolean;
  backEventName: string;
  onPrepareTask: () => Promise<PreparedPageAssistantTask>;
  onNoteUpdated: (note: NoteItem) => void;
  onNoteCreated: (note: NoteItem) => void;
  onEventUpdated: (event: EventItem) => void;
  onBirthdayUpdated: (birthday: BirthdayItem) => void;
  onAnniversaryUpdated: (anniversary: AnniversaryItem) => void;
  onHolidayUpdated: (holiday: HolidayItem) => void;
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

interface PendingPageAttachment {
  id: string;
  file: File;
  name: string;
  previewUrl: string;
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
    return ["上传图片识别生日", "这个月有谁过生日？", "帮我添加一条生日记录"];
  }
  if (context.view === "notes" && context.pageKind === "anniversaries") {
    return ["上传图片识别纪念日", "帮我添加一条纪念日记录", "今年有哪些纪念日？"];
  }
  if (context.view === "notes" && context.pageKind === "holidays") {
    return ["上传图片识别节日", "接下来有哪些节日？", "帮我添加一条节日记录"];
  }
  if (context.view === "notes") {
    if (!context.note) {
      return ["帮我检索相关笔记", "帮我新建一篇笔记", "总结知识库中的关键主题"];
    }
    return ["润色当前笔记", "总结并追加到当前笔记", "修改当前笔记标题"];
  }
  if (context.view === "events" || context.view === "calendar" || context.view === "gantt") {
    if (context.eventId) {
      return ["完成当前选中的事件", "把选中的事件改到明天", "给选中的事件开启提醒"];
    }
    return ["在当前页面新建一个事件", "整理最近最紧急的事件", "有哪些事件已逾期？"];
  }
  if (context.view === "settings") {
    return ["如何修改提醒设置？", "在哪里配置 AI 模型？"];
  }
  return [];
}

function isImageFile(file: File) {
  return file.type.startsWith("image/") || /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(file.name);
}

function defaultPageImagePrompt(context: AssistantContext) {
  if (context.view === "notes" && context.pageKind === "birthdays") {
    return "请识别图片中的生日信息，并创建对应的生日记录。信息不完整时请先询问我。";
  }
  if (context.view === "notes" && context.pageKind === "anniversaries") {
    return "请识别图片中的纪念日信息，并创建对应的纪念日记录。信息不完整时请先询问我。";
  }
  if (context.view === "notes" && context.pageKind === "holidays") {
    return "请识别图片中的节日信息，并创建对应的节日记录。信息不完整时请先询问我。";
  }
  if (context.view === "notes" && context.pageKind === "knowledge") {
    return "请识别图片中的内容，并基于我的个人知识库帮我分析或整理。";
  }
  if (context.view === "notes") {
    return "请识别图片中的内容，并按我的要求处理当前笔记。";
  }
  if (context.view === "events" || context.view === "calendar" || context.view === "gantt") {
    return "请识别图片中的日期和待办信息，并创建或更新相关事件。";
  }
  if (context.view === "settings") {
    return "请识别图片中的内容，并说明它和当前设置页面的关系。";
  }
  return "请识别图片中的内容并帮我处理。";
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
  onOpenRequestHandled,
  showOrb = true,
  backEventName,
  onPrepareTask,
  onNoteUpdated,
  onNoteCreated,
  onEventUpdated,
  onBirthdayUpdated,
  onAnniversaryUpdated,
  onHolidayUpdated,
  onTaskBusyChange,
}: FloatingAssistantProps) {
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<Record<string, PageAssistantSession>>({});
  const [dismissedContexts, setDismissedContexts] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pendingAttachments, setPendingAttachments] = useState<Record<string, PendingPageAttachment[]>>({});
  const [position, setPosition] = useState(orbInitialPosition);
  const [sheetHeight, setSheetHeight] = useState(initialSheetHeight);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const previewUrlsRef = useRef<Set<string>>(new Set());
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
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const defaultModel = useMemo(() => resolveDefaultModel(models), [models]);
  const contextKey = buildAssistantContextKey(context);
  const isButler = context.view === "butler";
  const activeSession = sessions[contextKey] ?? createSession(context.label);
  const activeDraft = drafts[contextKey] ?? "";
  const activeAttachments = pendingAttachments[contextKey] ?? [];
  const activeRunning = activeSession.submitting
    || activeSession.turns.some((turn) => turn.status === "running");

  const createPreviewUrl = useCallback((file: File) => {
    const url = URL.createObjectURL(file);
    previewUrlsRef.current.add(url);
    return url;
  }, []);

  const releasePreviewUrl = useCallback((url?: string | null) => {
    if (!url || !previewUrlsRef.current.has(url)) return;
    previewUrlsRef.current.delete(url);
    URL.revokeObjectURL(url);
  }, []);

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

  const addImageFiles = useCallback((fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter(isImageFile);
    if (!incoming.length) return;
    const existing = pendingAttachments[contextKey] ?? [];
    const available = Math.max(0, 6 - existing.length);
    if (!available) return;
    const items: PendingPageAttachment[] = incoming.slice(0, available).map((file, index) => ({
      id: `${Date.now()}-${index}-${file.name || "image"}`,
      file,
      name: file.name || `图片 ${index + 1}.png`,
      previewUrl: createPreviewUrl(file),
    }));
    setPendingAttachments((current) => ({
      ...current,
      [contextKey]: [...(current[contextKey] ?? []), ...items],
    }));
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, [contextKey, createPreviewUrl, pendingAttachments]);

  const removePendingAttachment = useCallback((id: string) => {
    setPendingAttachments((current) => {
      const existing = current[contextKey] ?? [];
      const target = existing.find((item) => item.id === id);
      if (target) releasePreviewUrl(target.previewUrl);
      return {
        ...current,
        [contextKey]: existing.filter((item) => item.id !== id),
      };
    });
  }, [contextKey, releasePreviewUrl]);

  const clearPendingAttachments = useCallback(() => {
    const existing = pendingAttachments[contextKey] ?? [];
    existing.forEach((item) => releasePreviewUrl(item.previewUrl));
    setPendingAttachments((current) => ({ ...current, [contextKey]: [] }));
  }, [contextKey, pendingAttachments, releasePreviewUrl]);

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
        } else if (resourceEvent.resource_type === "anniversary") {
          onAnniversaryUpdated(resourceEvent.resource as AnniversaryItem);
        } else if (resourceEvent.resource_type === "holiday") {
          onHolidayUpdated(resourceEvent.resource as HolidayItem);
        } else {
          const event = resourceEvent.resource as EventItem;
          void api.mergeEventsToLocal([event]);
          onEventUpdated(event);
        }
      }
    }
    writeStoredTaskId(accountId, key, snapshot.task_id);
    updateSession(key, fallbackLabel, (current) => {
      const hydrateRemoteTurn = (turn: PageAssistantTurn): PageAssistantTurn => {
        const attachments = turn.attachments ?? [];
        if (!attachments.length) return { ...turn, attachments };
        const localAttachments = current.turns.find((item) => item.id === turn.id)?.attachments ?? [];
        return {
          ...turn,
          attachments: attachments.map((attachment, index) => {
            const local = (attachment.source_id
              ? localAttachments.find((item) => item.source_id === attachment.source_id)
              : undefined)
              ?? localAttachments[index]
              ?? localAttachments.find((item) => item.name === attachment.name);
            return local?.preview_url
              ? { ...attachment, preview_url: local.preview_url }
              : attachment;
          }),
        };
      };
      const remoteTurns = snapshot.turns.map(hydrateRemoteTurn);
      const remoteIds = new Set(remoteTurns.map((turn) => turn.id));
      const mergedTurns = [...remoteTurns];
      for (const localTurn of current.turns) {
        if (remoteIds.has(localTurn.id)) continue;
        const insertIndex = mergedTurns.findIndex((remote) => remote.created_at > localTurn.created_at);
        if (insertIndex === -1) mergedTurns.push(localTurn);
        else mergedTurns.splice(insertIndex, 0, localTurn);
      }
      return {
        ...current,
        taskId: snapshot.task_id,
        label: snapshot.label || current.label || fallbackLabel,
        turns: mergedTurns,
        loading: false,
        error: null,
      };
    });
  }, [accountId, onAnniversaryUpdated, onBirthdayUpdated, onEventUpdated, onHolidayUpdated, onNoteCreated, onNoteUpdated, updateSession]);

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
        const nowSeconds = Date.now() / 1000;
        updateSession(key, sessionsRef.current[key]?.label ?? "", (current) => ({
          ...current,
          taskId: null,
          turns: current.turns.map((turn) => (
            turn.status === "running"
              ? {
                  ...turn,
                  status: "error",
                  error: "本页任务连接已失效，本次对话已保留。请重新发送消息继续。",
                  updated_at: nowSeconds,
                }
              : turn
          )),
          loading: false,
          error: "本页任务已过期，已保留当前对话。请重新发送消息继续。",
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

  const sendMessage = useCallback(async (overrideText?: string, filesOverride?: File[]) => {
    const targetKey = contextKey;
    const targetLabel = context.label;
    const text = (overrideText !== undefined ? overrideText : drafts[targetKey] ?? "").trim();
    const queuedAttachments = overrideText === undefined && filesOverride === undefined
      ? pendingAttachments[targetKey] ?? []
      : [];
    const filesToSend = filesOverride ?? queuedAttachments.map((item) => item.file);
    if ((!text && !filesToSend.length) || startingKeysRef.current.has(targetKey)) return;
    if (sessionsRef.current[targetKey]?.turns.some((turn) => turn.status === "running")) return;
    startingKeysRef.current.add(targetKey);
    setDrafts((current) => ({ ...current, [targetKey]: "" }));
    if (!filesOverride && queuedAttachments.length) {
      setPendingAttachments((current) => ({ ...current, [targetKey]: [] }));
    }

    const localPreviews: ButlerAttachment[] = filesToSend.map((file, index) => {
      const queued = queuedAttachments.find((item) => item.file === file);
      const image = isImageFile(file);
      return {
        name: file.name || (image ? `图片 ${index + 1}.png` : `附件 ${index + 1}`),
        kind: image ? "image" : "document",
        preview_url: queued?.previewUrl ?? (image ? createPreviewUrl(file) : undefined),
      };
    });
    const displayText = text || defaultPageImagePrompt(context);
    const turnId = `page-turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const nowSeconds = Date.now() / 1000;
    const optimisticTurn: PageAssistantTurn = {
      id: turnId,
      content: displayText,
      status: "running",
      steps: [],
      resources: [],
      attachments: localPreviews,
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

    const sendRequest = (taskId: string) => (
      filesToSend.length
        ? api.sendPageAssistantMessageWithFiles(
            taskId,
            displayText,
            filesToSend,
            defaultModel?.id,
            turnId,
          getActiveTimeZone(),
          )
        : api.sendPageAssistantMessage(
            taskId,
            displayText,
            defaultModel?.id,
            turnId,
          getActiveTimeZone(),
          )
    );

    try {
      let taskId = sessionsRef.current[targetKey]?.taskId
        ?? readStoredTaskId(accountId, targetKey);
      if (!taskId) taskId = await ensureTask(targetKey, targetLabel);
      let snapshot: PageAssistantTask;
      try {
        snapshot = await sendRequest(taskId);
      } catch (reason) {
        if (!(reason instanceof ApiError) || reason.status !== 404) throw reason;
        writeStoredTaskId(accountId, targetKey, null);
        updateSession(targetKey, targetLabel, (current) => ({
          ...current,
          taskId: null,
        }));
        const freshTaskId = await ensureTask(targetKey, targetLabel, true);
        snapshot = await sendRequest(freshTaskId);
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
    context,
    contextKey,
    createPreviewUrl,
    defaultModel?.id,
    drafts,
    ensureTask,
    pendingAttachments,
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
    (pendingAttachments[key] ?? []).forEach((item) => releasePreviewUrl(item.previewUrl));
    sessionsRef.current[key]?.turns.forEach((turn) => {
      turn.attachments?.forEach((attachment) => releasePreviewUrl(attachment.preview_url));
    });
    setPendingAttachments((current) => ({ ...current, [key]: [] }));
    writeStoredTaskId(accountId, key, null);
    setDrafts((current) => ({ ...current, [key]: "" }));
    updateSession(key, context.label, () => createSession(context.label));
  }, [accountId, context.label, contextKey, pendingAttachments, releasePreviewUrl, updateSession]);

  useEffect(() => () => {
    previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    previewUrlsRef.current.clear();
  }, []);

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
    setDismissedContexts((current) => ({ ...current, [contextKey]: false }));
    setOpen(true);
    if (openRequest.prompt) {
      if (openRequest.autoSend) {
        setDrafts((current) => ({ ...current, [contextKey]: "" }));
        void sendMessage(openRequest.prompt);
      } else {
        setDrafts((current) => ({ ...current, [contextKey]: openRequest.prompt ?? "" }));
      }
    }
    onOpenRequestHandled?.(openRequest.id);
  }, [openRequest?.id, onOpenRequestHandled]);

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

  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files).filter(isImageFile);
    if (!files.length) return;
    event.preventDefault();
    addImageFiles(files);
  };

  if (isButler) return null;

  const suggestions = suggestionsFor(context);
  const canSend = (Boolean(activeDraft.trim()) || activeAttachments.length > 0) && !activeRunning;

  return (
    <>
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(event) => {
          const files = event.target.files;
          if (files?.length) addImageFiles(files);
          event.currentTarget.value = "";
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(event) => {
          const files = event.target.files;
          if (files?.length) addImageFiles(files);
          event.currentTarget.value = "";
        }}
      />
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
          aria-label="唤起 AI 小助手"
          title="AI 小助手（可拖动）"
        >
          <ButlerAvatarOrb size={52} />
          <span className="floating-ai-orb-halo" />
          {Object.values(sessions).some((session) => session.submitting || session.turns.some((turn) => turn.status === "running")) && (
            <span className="floating-ai-orb-busy-dot" aria-label="后台任务运行中" />
          )}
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
            aria-label="AI 小助手"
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
                  <strong>AI 小助手</strong>
                  <span>仅处理「{activeSession.label || context.label}」· 收起后继续</span>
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
                          onClick={() => {
                            if (
                              context.view === "notes"
                              && (
                                (context.pageKind === "birthdays" && suggestion === "上传图片识别生日")
                                || (context.pageKind === "anniversaries" && suggestion === "上传图片识别纪念日")
                                || (context.pageKind === "holidays" && suggestion === "上传图片识别节日")
                              )
                            ) {
                              fileInputRef.current?.click();
                              return;
                            }
                            setDrafts((current) => ({
                              ...current,
                              [contextKey]: suggestion,
                            }));
                          }}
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
                    <div className="page-ai-user-stack">
                      {Boolean(turn.attachments?.length) && (
                        <div className="page-ai-user-attachments">
                          {turn.attachments!.map((attachment, index) => {
                            const key = `${attachment.source_id ?? attachment.name}-${index}`;
                            return attachment.preview_url ? (
                              <img
                                key={key}
                                className="page-ai-user-image"
                                src={attachment.preview_url}
                                alt={attachment.name || "上传图片"}
                              />
                            ) : (
                              <span className="page-ai-user-file-chip" key={key}>
                                <ImagePlus size={13} />
                                {attachment.name}
                              </span>
                            );
                          })}
                        </div>
                      )}
                      {turn.content && <div className="page-ai-user-bubble">{turn.content}</div>}
                    </div>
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
                    {turn.result && (
                      <div className="page-ai-result markdown-body">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{turn.result}</ReactMarkdown>
                      </div>
                    )}
                    {turn.error && (
                      <div className="page-ai-error">
                        <span>{turn.error}</span>
                        {turn.content && (
                          <button
                            type="button"
                            className="page-ai-retry-btn"
                            disabled={activeSession.submitting}
                            onClick={() => void sendMessage(turn.content)}
                          >
                            <RotateCcw size={13} />
                            <span>重试</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {activeSession.error && (
                <div className="page-ai-error">{activeSession.error}</div>
              )}
            </div>

            <div className="page-ai-composer-wrap">
              {(activeDraft.trim() || activeAttachments.length > 0) && (
                <div className="page-ai-points-estimate">
                  预计消耗 {activeAttachments.length > 0 || activeDraft.length > 300 ? "约 3～6" : "约 1～3"} 积分
                </div>
              )}
              {activeAttachments.length > 0 && (
                <div className="page-ai-pending-attachments">
                  {activeAttachments.map((attachment) => (
                    <div className="page-ai-pending-chip" key={attachment.id}>
                      <img src={attachment.previewUrl} alt={attachment.name} />
                      <span>{attachment.name}</span>
                      <button
                        type="button"
                        aria-label="移除图片"
                        onClick={() => removePendingAttachment(attachment.id)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                  {activeAttachments.length > 1 && (
                    <button
                      type="button"
                      className="page-ai-pending-clear"
                      onClick={clearPendingAttachments}
                    >
                      清空
                    </button>
                  )}
                </div>
              )}
              <div className="page-ai-composer">
                <button
                  type="button"
                  className="page-ai-tool-button"
                  title="添加图片"
                  disabled={activeRunning}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImagePlus size={17} />
                </button>
                <button
                  type="button"
                  className="page-ai-tool-button"
                  title="拍照识别"
                  disabled={activeRunning}
                  onClick={() => cameraInputRef.current?.click()}
                >
                  <Camera size={17} />
                </button>
                <textarea
                  ref={textareaRef}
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
                  onPaste={handlePaste}
                  rows={1}
                  placeholder={context.pageKind === "birthdays"
                    ? "输入生日信息，或添加图片识别…"
                    : context.pageKind === "anniversaries"
                      ? "输入纪念日信息，或添加图片识别…"
                    : context.pageKind === "holidays"
                      ? "输入节日信息，或添加图片识别…"
                    : context.pageKind === "knowledge"
                      ? "向个人知识库提问…"
                      : context.note
                        ? `修改《${context.note.title}》…`
                        : `操作当前${context.label}…`}
                />
                <button
                  type="button"
                  className="page-ai-send-button"
                  title={activeRunning ? "正在后台执行" : "发送"}
                  disabled={!canSend}
                  onClick={() => void sendMessage()}
                >
                  {activeRunning ? <Loader2 className="spin" size={17} /> : <Send size={17} />}
                </button>
              </div>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
