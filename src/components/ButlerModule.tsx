import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import {
  Bell,
  Cake,
  CalendarClock,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  MessageSquarePlus,
  MoreVertical,
  Paperclip,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { ClipboardEvent as ReactClipboardEvent, ReactNode } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { API_BASE, api, getApiToken } from "../api";
import { AppDialog, type AppDialogRequest } from "./AppDialog";
import { AppleDateTimePicker } from "./AppleDateTimePicker";
import { cacheSourceImageFile } from "../sourceImageCache";
import type {
  AuthUser,
  ButlerAttachment,
  ButlerConversation,
  ButlerGeneratedFile,
  ButlerMessage,
  ButlerTurn,
  EventItem,
  ModelProfile,
  NoteItem,
  Tag,
} from "../types";
import { resolveDefaultModel } from "../utils/appHelpers";
import { getActiveTimeZone } from "../utils/timezone";
import {
  areButlerConversationsEqual,
  areButlerMessagesEqual,
  loadButlerCache,
  mergeLocalMessagePreviews,
  writeButlerCache,
} from "../utils/butlerCache";
import type { BirthdayItem } from "../utils/birthdays";
import { AppleSelect, type ApplePickerOption } from "./ApplePicker";
import { ButlerAvatarOrb, ButlerIcon } from "./ButlerIcon";

export type ButlerFileSort = "modified_desc" | "modified_asc" | "type_asc" | "type_desc";

export interface CachedButlerFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedAt: string;
}

export interface NativeButlerFileBridge {
  listButlerFiles: (options: { userId: string }) => Promise<{ files: CachedButlerFile[] }>;
  downloadButlerFile: (options: {
    url: string;
    token: string;
    userId: string;
    fileId: string;
    name: string;
    mimeType: string;
    modifiedAt: string;
  }) => Promise<CachedButlerFile>;
  openButlerFile: (options: { userId: string; fileId: string }) => Promise<unknown>;
  readButlerMarkdown: (options: { userId: string; fileId: string }) => Promise<{ file: CachedButlerFile; content: string }>;
  deleteButlerFile: (options: { userId: string; fileId: string }) => Promise<unknown>;
}

interface PendingAttachment {
  id: string;
  file: File;
  name: string;
  kind: "image" | "document";
  previewUrl?: string;
}

interface ButlerModuleProps {
  isActive?: boolean;
  models: ModelProfile[];
  user: AuthUser;
  tags: Tag[];
  tagMap: Map<string, Tag>;
  onEventsCreated: (events: EventItem[]) => void;
  onEventsUpdated?: (events: EventItem[]) => void;
  onBirthdaysCreated?: (birthdays: BirthdayItem[]) => void;
  onOpenBirthdays?: () => void;
  draftPromptRequest?: { id: number; prompt: string; autoSend?: boolean } | null;
  onDraftPromptHandled?: (id: number) => void;
  onNotesChanged?: () => void;
  onOpenNote?: (noteId: string) => void;
  onSelectEvent: (event: EventItem) => void;
  renderCreateModal: (props: {
    onClose: () => void;
    onCreated: (event: EventItem) => void;
  }) => ReactNode;
  nativeBridge: NativeButlerFileBridge;
  formatDateTime: (value: string | null) => string;
  formatTagName: (tag: Tag, tagMap: Map<string, Tag>) => string;
}

const BUTLER_FILE_SORT_OPTIONS: ApplePickerOption[] = [
  { value: "modified_desc", label: "修改时间：最新优先" },
  { value: "modified_asc", label: "修改时间：最早优先" },
  { value: "type_asc", label: "文件类型：升序" },
  { value: "type_desc", label: "文件类型：降序" },
];

function formatButlerConversationTime(value: string) {
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", {
    timeZone: getActiveTimeZone(),
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isMarkdownFile(name: string, mimeType = "") {
  const lowerName = name.toLowerCase();
  const lowerMime = mimeType.toLowerCase();
  return lowerName.endsWith(".md") || lowerName.endsWith(".markdown") || lowerMime.includes("markdown");
}

function butlerFileExtension(name: string) {
  const match = /\.([^.]+)$/.exec(name.trim().toLowerCase());
  return match ? match[1] : "";
}

function butlerFileTypeLabel(name: string) {
  const ext = butlerFileExtension(name);
  if (ext === "md" || ext === "markdown") return "Markdown";
  if (ext === "docx" || ext === "doc") return "Word";
  if (ext === "xlsx" || ext === "xls" || ext === "csv") return "Excel";
  if (ext === "pdf") return "PDF";
  return ext ? ext.toUpperCase() : "文件";
}

function butlerFileIcon(name: string, mimeType = "") {
  const ext = butlerFileExtension(name);
  if (ext === "xlsx" || ext === "xls" || ext === "csv" || mimeType.includes("spreadsheet")) {
    return <FileSpreadsheet size={18} />;
  }
  return <FileText size={18} />;
}

function formatButlerFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function sortCachedButlerFiles(files: CachedButlerFile[], sort: ButlerFileSort) {
  return [...files].sort((left, right) => {
    const leftTime = new Date(left.modifiedAt).getTime() || 0;
    const rightTime = new Date(right.modifiedAt).getTime() || 0;
    const leftType = butlerFileExtension(left.name);
    const rightType = butlerFileExtension(right.name);
    if (sort === "modified_asc") return leftTime - rightTime || left.name.localeCompare(right.name, "zh-CN");
    if (sort === "type_asc") return leftType.localeCompare(rightType, "zh-CN") || rightTime - leftTime;
    if (sort === "type_desc") return rightType.localeCompare(leftType, "zh-CN") || rightTime - leftTime;
    return rightTime - leftTime || left.name.localeCompare(right.name, "zh-CN");
  });
}

function isImageFile(file: File) {
  return (
    file.type.startsWith("image/")
    || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)
  );
}

function createClientTurnId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `turn-${crypto.randomUUID()}`;
  }
  return `turn-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function butlerMessageTimestamp(message: ButlerMessage) {
  const value = Date.parse(message.turn_created_at || message.created_at);
  return Number.isFinite(value) ? value : 0;
}

function compareButlerMessages(left: ButlerMessage, right: ButlerMessage) {
  const leftPending = left.id.startsWith("pending-");
  const rightPending = right.id.startsWith("pending-");
  if (leftPending !== rightPending) return leftPending ? 1 : -1;
  const timeDelta = butlerMessageTimestamp(left) - butlerMessageTimestamp(right);
  if (timeDelta !== 0) return timeDelta;
  const leftTurn = left.turn_id || `message:${left.id}`;
  const rightTurn = right.turn_id || `message:${right.id}`;
  if (leftTurn !== rightTurn) return leftTurn.localeCompare(rightTurn);
  if (left.role !== right.role) return left.role === "user" ? -1 : 1;
  return Date.parse(left.created_at) - Date.parse(right.created_at) || left.id.localeCompare(right.id);
}

function mergeButlerMessages(existing: ButlerMessage[], incoming: ButlerMessage[]) {
  const incomingMap = new Map(incoming.map((message) => [message.id, message]));
  const merged = existing.map((message) => {
    if (message.id.startsWith("pending-")) return message;
    const updated = incomingMap.get(message.id);
    if (!updated) return message;
    return mergeLocalMessagePreviews([message], [updated])[0] ?? updated;
  });
  const knownIds = new Set(existing.map((message) => message.id));
  for (const message of incoming) {
    if (!knownIds.has(message.id)) {
      merged.push(message);
    }
  }
  return merged.sort(compareButlerMessages);
}

function mergeButlerTurns(existing: ButlerTurn[], incoming: ButlerTurn[]) {
  const byId = new Map(existing.map((turn) => [turn.id, turn]));
  for (const turn of incoming) {
    byId.set(turn.id, turn);
  }
  return Array.from(byId.values())
    .sort((left, right) => {
      const timeDelta = Date.parse(left.created_at) - Date.parse(right.created_at);
      return timeDelta || left.id.localeCompare(right.id);
    })
    .slice(-50);
}

export function ButlerModule({
  isActive = true,
  models,
  user,
  tagMap,
  onEventsCreated,
  onEventsUpdated,
  onBirthdaysCreated,
  onOpenBirthdays,
  draftPromptRequest,
  onDraftPromptHandled,
  onNotesChanged,
  onOpenNote,
  onSelectEvent,
  renderCreateModal,
  nativeBridge,
  formatDateTime,
  formatTagName,
}: ButlerModuleProps) {
  const [conversations, setConversations] = useState<ButlerConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ButlerMessage[]>([]);
  const [turnsByConversation, setTurnsByConversation] = useState<Record<string, ButlerTurn[]>>({});
  const [unreadConversationIds, setUnreadConversationIds] = useState<Set<string>>(() => new Set());
  const [input, setInput] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [cacheReady, setCacheReady] = useState(false);
  const [sending, setSending] = useState(false);
  const [retryingTurnId, setRetryingTurnId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [showManualCreate, setShowManualCreate] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fileManagerOpen, setFileManagerOpen] = useState(false);
  const [cachedFiles, setCachedFiles] = useState<CachedButlerFile[]>([]);
  const [fileSort, setFileSort] = useState<ButlerFileSort>("modified_desc");
  const [filesLoading, setFilesLoading] = useState(false);
  const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);
  const [openingFileId, setOpeningFileId] = useState<string | null>(null);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ file: CachedButlerFile; content: string } | null>(null);
  const [dialog, setDialog] = useState<AppDialogRequest | null>(null);
  const [editingCreatedEvent, setEditingCreatedEvent] = useState<EventItem | null>(null);
  const [editingDeadlineDraft, setEditingDeadlineDraft] = useState("");
  const [cardActionBusyId, setCardActionBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoSendCameraRef = useRef(false);
  const scrollBehaviorRef = useRef<"instant" | "smooth" | "none">("instant");
  const isAtBottomRef = useRef(true);
  const savedScrollTopRef = useRef(0);
  const mountedRef = useRef(true);
  const hasLocalCacheRef = useRef(false);
  const conversationsRef = useRef<ButlerConversation[]>([]);
  const activeConversationIdRef = useRef<string | null>(null);
  const messagesRef = useRef<ButlerMessage[]>([]);
  const messagesCacheRef = useRef<Record<string, ButlerMessage[]>>({});
  const turnsByConversationRef = useRef<Record<string, ButlerTurn[]>>({});
  const syncCursorRef = useRef(0);
  const syncingRef = useRef(false);
  const localMutationVersionRef = useRef(0);
  const isActiveRef = useRef(isActive);
  const sendingRef = useRef(false);
  const syncEpochRef = useRef(0);

  conversationsRef.current = conversations;
  activeConversationIdRef.current = activeConversationId;
  messagesRef.current = messages;
  isActiveRef.current = isActive;
  sendingRef.current = sending;

  const persistLocalCache = (overrides?: {
    conversations?: ButlerConversation[];
    activeConversationId?: string | null;
  }) => {
    const nextConversations = overrides?.conversations ?? conversationsRef.current;
    const nextActiveId =
      overrides?.activeConversationId !== undefined
        ? overrides.activeConversationId
        : activeConversationIdRef.current;
    hasLocalCacheRef.current = true;
    writeButlerCache(user.id, {
      version: 1,
      updatedAt: Date.now(),
      activeConversationId: nextActiveId,
      conversations: nextConversations,
      messagesByConversation: messagesCacheRef.current,
      turnsByConversation: turnsByConversationRef.current,
      syncCursor: syncCursorRef.current,
    });
  };

  const defaultModel = useMemo(() => resolveDefaultModel(models), [models]);
  const canChat = Boolean(defaultModel?.api_key_configured || defaultModel?.is_system);
  const isNativeApp = Capacitor.isNativePlatform();
  const sortedCachedFiles = useMemo(() => sortCachedButlerFiles(cachedFiles, fileSort), [cachedFiles, fileSort]);

  const refreshCachedFiles = async () => {
    if (!isNativeApp) {
      setCachedFiles([]);
      return;
    }
    setFilesLoading(true);
    try {
      const result = await nativeBridge.listButlerFiles({ userId: user.id });
      setCachedFiles(result.files);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "本地文件读取失败");
    } finally {
      setFilesLoading(false);
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadButlerCache(user.id)
      .then((cache) => {
        if (cancelled || !mountedRef.current) return;
        if (cache) {
          const nextConversations = cache.conversations;
          const nextActiveId =
            cache.activeConversationId
            && nextConversations.some((item) => item.id === cache.activeConversationId)
              ? cache.activeConversationId
              : nextConversations[0]?.id ?? null;
          const nextMessages =
            nextActiveId && cache.messagesByConversation[nextActiveId]
              ? cache.messagesByConversation[nextActiveId]
              : [];
          const nextTurns = cache.turnsByConversation ?? {};
          conversationsRef.current = nextConversations;
          activeConversationIdRef.current = nextActiveId;
          messagesRef.current = nextMessages;
          messagesCacheRef.current = { ...cache.messagesByConversation };
          turnsByConversationRef.current = nextTurns;
          syncCursorRef.current = cache.syncCursor ?? 0;
          hasLocalCacheRef.current = true;
          setConversations(nextConversations);
          setActiveConversationId(nextActiveId);
          setMessages(nextMessages);
          setTurnsByConversation(nextTurns);
          setLoading(false);
        }
        setCacheReady(true);
      })
      .catch(() => {
        if (!cancelled && mountedRef.current) {
          setLoading(false);
          setCacheReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user.id]);

  useEffect(() => {
    void refreshCachedFiles();
  }, [user.id]);

  // Incremental sync: merge server changes into local cache without interrupting the current view
  const syncFromServer = async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    const requestCursor = syncCursorRef.current;
    const mutationVersion = localMutationVersionRef.current;
    const hadCache = hasLocalCacheRef.current;
    if (!hadCache) {
      setLoading(true);
    }
    try {
      const sync = await api.butlerSync(requestCursor);
      if (!mountedRef.current) return;
      if (requestCursor > 0 && sync.cursor < requestCursor) {
        syncCursorRef.current = 0;
        window.setTimeout(() => {
          void syncFromServer();
        }, 0);
        return;
      }

      const fullSnapshot =
        requestCursor === 0 && mutationVersion === localMutationVersionRef.current;
      const deletedIds = new Set(sync.deleted_conversation_ids);
      let nextConversations: ButlerConversation[];
      if (fullSnapshot) {
        nextConversations = sync.conversations.filter(
          (conversation) => !deletedIds.has(conversation.id),
        );
      } else {
        const byId = new Map(
          conversationsRef.current.map((conversation) => [conversation.id, conversation]),
        );
        for (const deletedId of deletedIds) byId.delete(deletedId);
        for (const conversation of sync.conversations) {
          byId.set(conversation.id, conversation);
        }
        nextConversations = Array.from(byId.values());
      }
      nextConversations.sort(
        (left, right) =>
          Date.parse(right.updated_at) - Date.parse(left.updated_at)
          || right.id.localeCompare(left.id),
      );
      const validConversationIds = new Set(
        nextConversations.map((conversation) => conversation.id),
      );

      const incomingByConversation = new Map<string, ButlerMessage[]>();
      for (const message of sync.messages) {
        const list = incomingByConversation.get(message.conversation_id) ?? [];
        list.push(message);
        incomingByConversation.set(message.conversation_id, list);
      }
      const nextMessagesCache: Record<string, ButlerMessage[]> = fullSnapshot
        ? {}
        : { ...messagesCacheRef.current };
      for (const deletedId of deletedIds) {
        delete nextMessagesCache[deletedId];
      }
      for (const conversationId of Object.keys(nextMessagesCache)) {
        if (!validConversationIds.has(conversationId)) {
          delete nextMessagesCache[conversationId];
        }
      }

      const newUnreadIds = new Set<string>();
      const newlyReceivedAssistantMessages: ButlerMessage[] = [];
      if (fullSnapshot) {
        for (const conversation of nextConversations) {
          const incoming = incomingByConversation.get(conversation.id) ?? [];
          const pendingLocal = (messagesCacheRef.current[conversation.id] ?? []).filter(
            (message) => message.id.startsWith("pending-"),
          );
          nextMessagesCache[conversation.id] = [...incoming, ...pendingLocal].sort(
            compareButlerMessages,
          );
        }
      } else {
        for (const [conversationId, incoming] of incomingByConversation.entries()) {
          if (deletedIds.has(conversationId) || !validConversationIds.has(conversationId)) {
            continue;
          }
          const existing = nextMessagesCache[conversationId] ?? [];
          const existingIds = new Set(existing.map((message) => message.id));
          const genuinelyNew = incoming.filter(
            (message) => !existingIds.has(message.id) && !message.id.startsWith("pending-"),
          );
          if (genuinelyNew.length > 0) {
            newlyReceivedAssistantMessages.push(
              ...genuinelyNew.filter((message) => message.role === "assistant"),
            );
            newUnreadIds.add(conversationId);
          }
          nextMessagesCache[conversationId] = mergeButlerMessages(existing, incoming);
        }
      }

      const incomingTurnsByConversation = new Map<string, ButlerTurn[]>();
      for (const turn of sync.turns) {
        const list = incomingTurnsByConversation.get(turn.conversation_id) ?? [];
        list.push(turn);
        incomingTurnsByConversation.set(turn.conversation_id, list);
      }
      const nextTurnsByConversation: Record<string, ButlerTurn[]> = fullSnapshot
        ? {}
        : { ...turnsByConversationRef.current };
      for (const deletedId of deletedIds) {
        delete nextTurnsByConversation[deletedId];
      }
      for (const conversationId of Object.keys(nextTurnsByConversation)) {
        if (!validConversationIds.has(conversationId)) {
          delete nextTurnsByConversation[conversationId];
        }
      }
      for (const [conversationId, incoming] of incomingTurnsByConversation.entries()) {
        if (deletedIds.has(conversationId) || !validConversationIds.has(conversationId)) {
          continue;
        }
        nextTurnsByConversation[conversationId] = mergeButlerTurns(
          nextTurnsByConversation[conversationId] ?? [],
          incoming,
        );
      }

      const currentActiveId = activeConversationIdRef.current;
      const resolvedActiveId =
        currentActiveId && validConversationIds.has(currentActiveId)
          ? currentActiveId
          : nextConversations[0]?.id ?? null;
      const localPendingMessages = messagesRef.current.filter((message) =>
        message.id.startsWith("pending-"),
      );
      for (const pendingMessage of localPendingMessages) {
        const targetConversationId =
          pendingMessage.conversation_id === "pending"
            ? resolvedActiveId
            : pendingMessage.conversation_id;
        if (targetConversationId && validConversationIds.has(targetConversationId)) {
          nextMessagesCache[targetConversationId] = mergeButlerMessages(
            nextMessagesCache[targetConversationId] ?? [],
            [pendingMessage],
          );
        }
      }
      const activeChanged = resolvedActiveId !== currentActiveId;
      const conversationsChanged = !areButlerConversationsEqual(
        conversationsRef.current,
        nextConversations,
      );
      const oldActiveMessages = messagesRef.current;
      const nextActiveMessages = resolvedActiveId
        ? nextMessagesCache[resolvedActiveId] ?? []
        : localPendingMessages;
      const oldActiveIds = new Set(oldActiveMessages.map((message) => message.id));
      const receivedInActive = nextActiveMessages.some(
        (message) => !oldActiveIds.has(message.id) && !message.id.startsWith("pending-"),
      );
      const messagesChanged =
        activeChanged
        || !areButlerMessagesEqual(oldActiveMessages, nextActiveMessages);
      const turnsChanged = JSON.stringify(turnsByConversationRef.current)
        !== JSON.stringify(nextTurnsByConversation);
      const cursorChanged = sync.cursor > syncCursorRef.current;

      conversationsRef.current = nextConversations;
      messagesCacheRef.current = nextMessagesCache;
      turnsByConversationRef.current = nextTurnsByConversation;
      syncCursorRef.current = Math.max(syncCursorRef.current, sync.cursor);
      activeConversationIdRef.current = resolvedActiveId;
      messagesRef.current = nextActiveMessages;
      if (conversationsChanged) setConversations(nextConversations);
      if (turnsChanged) setTurnsByConversation(nextTurnsByConversation);
      if (activeChanged) setActiveConversationId(resolvedActiveId);
      if (messagesChanged) {
        scrollBehaviorRef.current =
          activeChanged || !hadCache
            ? "instant"
            : receivedInActive && isAtBottomRef.current
              ? "smooth"
              : "none";
        setMessages(nextActiveMessages);
      }

      if (newlyReceivedAssistantMessages.length > 0) {
        const createdEvents = newlyReceivedAssistantMessages.flatMap(
          (message) => message.created_events ?? [],
        );
        if (createdEvents.length > 0) {
          onEventsCreated(createdEvents);
        }
        const updatedEvents = newlyReceivedAssistantMessages.flatMap(
          (message) => message.updated_events ?? [],
        );
        if (updatedEvents.length > 0) {
          onEventsUpdated?.(updatedEvents);
        }
        const changedNotes = newlyReceivedAssistantMessages.flatMap(
          (message) => [...(message.created_notes ?? []), ...(message.updated_notes ?? [])],
        );
        if (changedNotes.length > 0) {
          void api.mergeNotesToLocal(changedNotes);
        }
        if (
          newlyReceivedAssistantMessages.some(
            (message) => message.created_notes?.length || message.updated_notes?.length,
          )
        ) {
          onNotesChanged?.();
        }
        const createdBirthdays = newlyReceivedAssistantMessages.flatMap(
          (message) => message.created_birthdays ?? [],
        );
        if (createdBirthdays.length > 0) {
          onBirthdaysCreated?.(createdBirthdays);
        }
        const warnings = newlyReceivedAssistantMessages.flatMap(
          (message) => message.warnings ?? [],
        );
        if (warnings.length > 0) {
          setMessage(warnings.join("；"));
        }
      }

      setUnreadConversationIds((current) => {
        const next = new Set(current);
        for (const deletedId of deletedIds) next.delete(deletedId);
        for (const unreadId of newUnreadIds) {
          if (unreadId !== resolvedActiveId || !isActiveRef.current) {
            next.add(unreadId);
          }
        }
        if (isActiveRef.current && resolvedActiveId) {
          next.delete(resolvedActiveId);
        }
        if (
          next.size === current.size
          && Array.from(next).every((item) => current.has(item))
        ) {
          return current;
        }
        return next;
      });

      if (
        conversationsChanged
        || messagesChanged
        || turnsChanged
        || activeChanged
        || cursorChanged
        || !hadCache
      ) {
        persistLocalCache({
          conversations: nextConversations,
          activeConversationId: resolvedActiveId,
        });
      }
      if (sync.has_more) {
        window.setTimeout(() => {
          void syncFromServer();
        }, 0);
      }
    } catch (error) {
      if (mountedRef.current && !hadCache) {
        setMessage(error instanceof Error ? error.message : "事件管家加载失败");
      }
    } finally {
      syncingRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  };

  // Immediate sync when entering Event Butler, plus foreground/background polling
  useEffect(() => {
    if (!isActive) {
      setMenuOpen(false);
      return;
    }
    if (!cacheReady) return;
    void syncFromServer();
  }, [cacheReady, isActive]);

  useEffect(() => {
    if (!cacheReady) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let removeNativeListener: (() => void) | undefined;

    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    const schedule = () => {
      clearTimer();
      if (stopped || document.visibilityState === "hidden") return;
      const delay = isActiveRef.current ? 2000 : 10000;
      timer = setTimeout(async () => {
        await syncFromServer();
        schedule();
      }, delay);
    };
    const syncNowAndReschedule = () => {
      if (stopped || document.visibilityState === "hidden") return;
      clearTimer();
      void syncFromServer().finally(schedule);
    };
    const forceSyncAndReschedule = () => {
      if (stopped) return;
      clearTimer();
      void syncFromServer().finally(schedule);
    };
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        clearTimer();
      } else {
        syncNowAndReschedule();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", syncNowAndReschedule);
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener("appStateChange", ({ isActive: nativeActive }) => {
        if (nativeActive) {
          forceSyncAndReschedule();
        } else {
          clearTimer();
        }
      }).then((listener) => {
        if (stopped) {
          void listener.remove();
        } else {
          removeNativeListener = () => {
            void listener.remove();
          };
        }
      });
    }
    schedule();
    return () => {
      stopped = true;
      clearTimer();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", syncNowAndReschedule);
      removeNativeListener?.();
    };
  }, [cacheReady, user.id, isActive]);

  useEffect(() => {
    if (!isActive || !activeConversationId) return;
    setUnreadConversationIds((current) => {
      if (!current.has(activeConversationId)) return current;
      const next = new Set(current);
      next.delete(activeConversationId);
      return next;
    });
  }, [activeConversationId, isActive]);

  // Synchronously position container before paint on load/switch; smooth scroll ONLY when user sends/receives
  useLayoutEffect(() => {
    if (!isActive) return;
    const container = messagesContainerRef.current;
    if (!container) return;
    if (!messages.length && !sending) {
      container.scrollTop = 0;
      savedScrollTopRef.current = 0;
      isAtBottomRef.current = true;
      return;
    }
    if (scrollBehaviorRef.current === "none") return;
    if (scrollBehaviorRef.current === "smooth") {
      container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
      isAtBottomRef.current = true;
    } else {
      container.scrollTop = container.scrollHeight;
      savedScrollTopRef.current = container.scrollTop;
      isAtBottomRef.current = true;
    }
  }, [messages, sending]);

  // Restore scroll position synchronously when returning to this tab from another view
  useLayoutEffect(() => {
    if (!isActive) return;
    const container = messagesContainerRef.current;
    if (!container) return;
    if (!messagesRef.current.length && !sendingRef.current) {
      container.scrollTop = 0;
      return;
    }
    container.scrollTop = isAtBottomRef.current ? container.scrollHeight : savedScrollTopRef.current;
  }, [isActive]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      pendingAttachments.forEach((att) => {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      });
    };
  }, []);

  const selectConversation = async (conversationId: string) => {
    setHistoryOpen(false);
    setUnreadConversationIds((current) => {
      if (!current.has(conversationId)) return current;
      const next = new Set(current);
      next.delete(conversationId);
      return next;
    });
    if (conversationId === activeConversationIdRef.current) return;

    syncEpochRef.current += 1;
    const epoch = syncEpochRef.current;
    activeConversationIdRef.current = conversationId;
    setActiveConversationId(conversationId);

    const hasCachedMessages = Object.prototype.hasOwnProperty.call(messagesCacheRef.current, conversationId);
    if (hasCachedMessages) {
      const cached = messagesCacheRef.current[conversationId];
      scrollBehaviorRef.current = "instant";
      messagesRef.current = cached;
      setMessages(cached);
      setLoading(false);
    } else {
      scrollBehaviorRef.current = "instant";
      messagesRef.current = [];
      setMessages([]);
      setLoading(true);
    }
    persistLocalCache({ activeConversationId: conversationId });

    try {
      const remoteMessages = await api.butlerMessages(conversationId);
      if (
        !mountedRef.current
        || epoch !== syncEpochRef.current
        || activeConversationIdRef.current !== conversationId
      ) return;
      const currentDisplayed = messagesRef.current;
      if (!hasCachedMessages || !areButlerMessagesEqual(currentDisplayed, remoteMessages)) {
        const hydratedRemote = mergeLocalMessagePreviews(currentDisplayed, remoteMessages);
        const merged = mergeButlerMessages(currentDisplayed, hydratedRemote);
        scrollBehaviorRef.current = "instant";
        messagesRef.current = merged;
        messagesCacheRef.current[conversationId] = merged;
        setMessages(merged);
        persistLocalCache({ activeConversationId: conversationId });
      }
    } catch (error) {
      if (mountedRef.current && !hasCachedMessages) {
        setMessage(error instanceof Error ? error.message : "对话记录加载失败");
      }
    } finally {
      if (mountedRef.current && epoch === syncEpochRef.current) {
        setLoading(false);
      }
    }
  };

  const startConversation = async (resetToEmpty = true) => {
    if (creating) return null;
    setCreating(true);
    setMessage(null);
    syncEpochRef.current += 1;
    try {
      const created = await api.createButlerConversation();
      const nextConversations = [created, ...conversationsRef.current.filter((item) => item.id !== created.id)];
      conversationsRef.current = nextConversations;
      activeConversationIdRef.current = created.id;
      messagesCacheRef.current[created.id] = [];
      turnsByConversationRef.current = {
        ...turnsByConversationRef.current,
        [created.id]: [],
      };
      localMutationVersionRef.current += 1;
      setConversations(nextConversations);
      setActiveConversationId(created.id);
      setTurnsByConversation(turnsByConversationRef.current);
      if (resetToEmpty) {
        scrollBehaviorRef.current = "instant";
        messagesRef.current = [];
        setMessages([]);
      }
      persistLocalCache({
        conversations: nextConversations,
        activeConversationId: created.id,
      });
      setHistoryOpen(false);
      setMenuOpen(false);
      return created;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "新建对话失败");
      return null;
    } finally {
      setCreating(false);
    }
  };

  const addFilesToPending = (fileList: FileList | File[], autoSend = false) => {
    const rawFiles = Array.from(fileList);
    if (!rawFiles.length) return;
    const MAX_FILE_BYTES = 30 * 1024 * 1024;
    const validSizeFiles = rawFiles.filter((file) => file.size <= MAX_FILE_BYTES);
    const notices: string[] = [];
    if (validSizeFiles.length < rawFiles.length) {
      notices.push("已跳过超过 30MB 的大文件");
    }
    const availableSlots = Math.max(0, 6 - (autoSend ? 0 : pendingAttachments.length));
    if (validSizeFiles.length > availableSlots) {
      notices.push("单次最多携带 6 个附件，已自动截断多余文件");
    }
    const incoming = validSizeFiles.slice(0, Math.max(0, availableSlots));
    if (notices.length) setMessage(notices.join("；"));
    if (!incoming.length) return;
    if (autoSend) {
      void sendMessage({ filesOverride: incoming, textOverride: "" });
      return;
    }
    const items: PendingAttachment[] = incoming.map((file, idx) => {
      const image = isImageFile(file);
      return {
        id: `${Date.now()}-${idx}-${file.name || "file"}`,
        file,
        name: file.name || (image ? `截图 ${idx + 1}.png` : `文档 ${idx + 1}`),
        kind: image ? "image" : "document",
        previewUrl: image ? URL.createObjectURL(file) : undefined,
      };
    });
    setPendingAttachments((current) => [...current, ...items].slice(0, 6));
    textareaRef.current?.focus();
  };

  const removePendingAttachment = (id: string) => {
    setPendingAttachments((current) => {
      const target = current.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return current.filter((item) => item.id !== id);
    });
  };

  const clearPendingAttachments = () => {
    setPendingAttachments((current) => {
      current.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
      return [];
    });
  };

  const handlePaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files).filter((file) => isImageFile(file));
    if (!files.length) return;
    event.preventDefault();
    addFilesToPending(files, false);
  };

  const sendMessage = async (options?: { textOverride?: string; filesOverride?: File[] }) => {
    const text = (options?.textOverride !== undefined ? options.textOverride : input).trim();
    const attachedFiles = options?.filesOverride ?? pendingAttachments.map((item) => item.file);
    if ((!text && !attachedFiles.length) || sendingRef.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setMessage("当前处于离线状态，AI 对话暂不可用，可使用「普通创建」离线添加事件");
      return;
    }
    if (!canChat) {
      setMessage("请先在「设置 → AI 模型配置」中配置可用模型");
      return;
    }

    setSending(true);
    sendingRef.current = true;
    syncEpochRef.current += 1;
    setMessage(null);
    scrollBehaviorRef.current = isAtBottomRef.current ? "smooth" : "none";

    const savedPendingAttachments = options?.filesOverride ? [] : pendingAttachments;
    const localPreviews: ButlerAttachment[] = attachedFiles.map((file, idx) => {
      const existing = pendingAttachments.find((att) => att.file === file);
      const image = isImageFile(file);
      return {
        name: file.name || (image ? `图片 ${idx + 1}` : `文档 ${idx + 1}`),
        kind: image ? "image" : "document",
        preview_url: existing?.previewUrl ?? (image ? URL.createObjectURL(file) : undefined),
      };
    });

    if (options?.textOverride === undefined) setInput("");
    if (!options?.filesOverride) setPendingAttachments([]);

    const displayContent =
      text
      || (attachedFiles.length > 1
        ? `发送了 ${attachedFiles.length} 个附件，请识别并帮我创建相关事件`
        : `发送了附件「${localPreviews[0]?.name ?? "图片"}」，请识别并帮我创建相关事件`);

    const clientTurnId = createClientTurnId();
    const temporaryId = `pending-${clientTurnId}`;
    const optimisticCreatedAt = new Date().toISOString();
    const temporaryMessage: ButlerMessage = {
      id: temporaryId,
      conversation_id: activeConversationIdRef.current ?? "pending",
      role: "user",
      content: displayContent,
      model_profile_id: defaultModel?.id ?? null,
      created_at: optimisticCreatedAt,
      files: [],
      attachments: localPreviews,
      turn_id: clientTurnId,
      turn_created_at: optimisticCreatedAt,
    };
    const optimisticMessages = [...messagesRef.current, temporaryMessage];
    localMutationVersionRef.current += 1;
    messagesRef.current = optimisticMessages;
    setMessages(optimisticMessages);

    let conversationId = activeConversationIdRef.current;
    if (!conversationId) {
      const created = await startConversation(false);
      conversationId = created?.id ?? null;
    }
    if (!conversationId) {
      const reverted = messagesRef.current.filter((item) => item.id !== temporaryId);
      messagesRef.current = reverted;
      setMessages(reverted);
      sendingRef.current = false;
      setSending(false);
      return;
    }

    try {
      const result = attachedFiles.length
        ? await api.sendButlerMessageWithFiles(
            conversationId,
            text,
            attachedFiles,
            defaultModel?.id,
            undefined,
            clientTurnId,
          )
        : await api.sendButlerMessage(
            conversationId,
            text,
            defaultModel?.id,
            undefined,
            null,
            clientTurnId,
          );

      // Cache uploaded images locally by source_id so ImageEventGallery & EventDrawer can preview them instantly
      if (attachedFiles.length && result.user_message.attachments?.length) {
        for (let idx = 0; idx < attachedFiles.length; idx += 1) {
          const file = attachedFiles[idx];
          const savedAtt = result.user_message.attachments[idx];
          if (isImageFile(file) && savedAtt?.source_id) {
            void cacheSourceImageFile(savedAtt.source_id, file).catch(() => undefined);
          }
        }
      }

      // Preserve preview URLs on the returned user message attachments for current session
      const hydratedUserMessage: ButlerMessage = {
        ...result.user_message,
        attachments: (result.user_message.attachments ?? []).map((att, idx) => ({
          ...att,
          preview_url: localPreviews[idx]?.preview_url,
        })),
      };

      const withoutTemporary = messagesRef.current.filter((item) => item.id !== temporaryId);
      const incomingMessages = result.assistant_message
        ? [hydratedUserMessage, result.assistant_message]
        : [hydratedUserMessage];
      const nextMessages = mergeButlerMessages(withoutTemporary, incomingMessages);
      const nextConversations = [
        result.conversation,
        ...conversationsRef.current.filter((item) => item.id !== result.conversation.id),
      ].sort(
        (left, right) =>
          Date.parse(right.updated_at) - Date.parse(left.updated_at)
          || right.id.localeCompare(left.id),
      );
      const nextTurns = {
        ...turnsByConversationRef.current,
        [result.conversation.id]: mergeButlerTurns(
          turnsByConversationRef.current[result.conversation.id] ?? [],
          [result.turn],
        ),
      };
      localMutationVersionRef.current += 1;
      messagesRef.current = nextMessages;
      conversationsRef.current = nextConversations;
      messagesCacheRef.current[result.conversation.id] = nextMessages;
      turnsByConversationRef.current = nextTurns;
      activeConversationIdRef.current = result.conversation.id;
      scrollBehaviorRef.current = isAtBottomRef.current ? "smooth" : "none";
      setMessages(nextMessages);
      setConversations(nextConversations);
      setTurnsByConversation(nextTurns);
      setActiveConversationId(result.conversation.id);
      persistLocalCache({
        conversations: nextConversations,
        activeConversationId: result.conversation.id,
      });

      const created = result.created_events ?? result.assistant_message?.created_events ?? [];
      if (created.length > 0) {
        onEventsCreated(created);
      }
      const updated = result.updated_events ?? result.assistant_message?.updated_events ?? [];
      if (updated.length > 0) {
        onEventsUpdated?.(updated);
      }
      const changedNotes = [
        ...(result.created_notes ?? []),
        ...(result.updated_notes ?? []),
        ...(result.assistant_message?.created_notes ?? []),
        ...(result.assistant_message?.updated_notes ?? []),
      ];
      if (changedNotes.length > 0) {
        void api.mergeNotesToLocal(changedNotes);
      }
      if (result.created_notes?.length || result.updated_notes?.length) {
        onNotesChanged?.();
      }
      const createdBirthdays = [
        ...(result.created_birthdays ?? []),
        ...(result.assistant_message?.created_birthdays ?? []),
      ];
      if (createdBirthdays.length > 0) {
        onBirthdaysCreated?.(createdBirthdays);
      }
      if (result.warnings.length) {
        setMessage(result.warnings.join("；"));
      }
    } catch (error) {
      const reverted = messagesRef.current.filter((item) => item.id !== temporaryId);
      messagesRef.current = reverted;
      setMessages(reverted);
      setMessage(error instanceof Error ? error.message : "事件管家暂时无法回答");
      if (options?.textOverride === undefined) setInput(text);
      if (savedPendingAttachments.length > 0) {
        setPendingAttachments(savedPendingAttachments);
      }
      void syncFromServer();
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const retryTurn = async (turn: ButlerTurn) => {
    if (retryingTurnId) return;
    setRetryingTurnId(turn.id);
    setMessage(null);
    try {
      const result = await api.retryButlerTurn(turn.conversation_id, turn.id);
      const nextTurns = {
        ...turnsByConversationRef.current,
        [turn.conversation_id]: mergeButlerTurns(
          turnsByConversationRef.current[turn.conversation_id] ?? [],
          [result.turn],
        ),
      };
      const nextConversations = [
        result.conversation,
        ...conversationsRef.current.filter(
          (conversation) => conversation.id !== result.conversation.id,
        ),
      ].sort(
        (left, right) =>
          Date.parse(right.updated_at) - Date.parse(left.updated_at)
          || right.id.localeCompare(left.id),
      );
      localMutationVersionRef.current += 1;
      turnsByConversationRef.current = nextTurns;
      conversationsRef.current = nextConversations;
      setTurnsByConversation(nextTurns);
      setConversations(nextConversations);
      persistLocalCache({
        conversations: nextConversations,
        activeConversationId: activeConversationIdRef.current,
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "重试失败");
    } finally {
      setRetryingTurnId(null);
    }
  };

  const openCachedFile = async (file: CachedButlerFile) => {
    if (!isNativeApp || openingFileId) return;
    setOpeningFileId(file.id);
    setMessage(null);
    try {
      if (isMarkdownFile(file.name, file.mimeType)) {
        const result = await nativeBridge.readButlerMarkdown({ userId: user.id, fileId: file.id });
        setPreviewFile({ file: result.file, content: result.content });
      } else {
        await nativeBridge.openButlerFile({ userId: user.id, fileId: file.id });
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "文件打开失败");
    } finally {
      setOpeningFileId(null);
    }
  };

  const downloadGeneratedFile = async (file: ButlerGeneratedFile) => {
    if (downloadingFileId) return;
    const cached = cachedFiles.find((item) => item.id === file.id);
    if (cached) {
      await openCachedFile(cached);
      return;
    }
    setDownloadingFileId(file.id);
    setMessage(null);
    try {
      const url = file.download_url.startsWith("http") ? file.download_url : `${API_BASE}${file.download_url}`;
      if (isNativeApp) {
        const downloaded = await nativeBridge.downloadButlerFile({
          url,
          token: getApiToken(),
          userId: user.id,
          fileId: file.id,
          name: file.name,
          mimeType: file.mime_type,
          modifiedAt: file.modified_at,
        });
        setCachedFiles((current) => [downloaded, ...current.filter((item) => item.id !== downloaded.id)]);
      } else {
        const response = await fetch(url, { headers: { Authorization: `Bearer ${getApiToken()}` } });
        if (!response.ok) throw new Error(`文件下载失败（${response.status}）`);
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = file.name;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "文件下载失败");
    } finally {
      setDownloadingFileId(null);
    }
  };

  const deleteCachedFile = async (file: CachedButlerFile) => {
    if (!isNativeApp || deletingFileId) return;
    setDialog({
      title: "删除本地文件",
      message: `确认删除本地文件「${file.name}」？`,
      confirmLabel: "删除",
      tone: "danger",
      onConfirm: async () => {
        setDeletingFileId(file.id);
        setMessage(null);
        try {
          await nativeBridge.deleteButlerFile({ userId: user.id, fileId: file.id });
          setCachedFiles((current) => current.filter((item) => item.id !== file.id));
          if (previewFile?.file.id === file.id) setPreviewFile(null);
        } catch (error) {
          setMessage(error instanceof Error ? error.message : "删除本地文件失败");
          throw error;
        } finally {
          setDeletingFileId(null);
        }
      },
    });
  };

  const deleteConversation = async (conversation: ButlerConversation) => {
    if (deletingId) return;
    const removeConversation = async () => {
      setDeletingId(conversation.id);
      setMessage(null);
      syncEpochRef.current += 1;
      await api.deleteButlerConversation(conversation.id);
      const remaining = conversationsRef.current.filter((item) => item.id !== conversation.id);
      const nextTurns = { ...turnsByConversationRef.current };
      delete nextTurns[conversation.id];
      localMutationVersionRef.current += 1;
      conversationsRef.current = remaining;
      delete messagesCacheRef.current[conversation.id];
      turnsByConversationRef.current = nextTurns;
      setConversations(remaining);
      setTurnsByConversation(nextTurns);
      setUnreadConversationIds((current) => {
        if (!current.has(conversation.id)) return current;
        const next = new Set(current);
        next.delete(conversation.id);
        return next;
      });

      if (activeConversationIdRef.current === conversation.id) {
        const nextActiveId = remaining[0]?.id ?? null;
        activeConversationIdRef.current = nextActiveId;
        scrollBehaviorRef.current = "instant";
        setActiveConversationId(nextActiveId);
        if (nextActiveId && Object.prototype.hasOwnProperty.call(messagesCacheRef.current, nextActiveId)) {
          const cached = messagesCacheRef.current[nextActiveId];
          messagesRef.current = cached;
          setMessages(cached);
          persistLocalCache({ conversations: remaining, activeConversationId: nextActiveId });
          void syncFromServer();
        } else if (nextActiveId) {
          messagesRef.current = [];
          setMessages([]);
          persistLocalCache({ conversations: remaining, activeConversationId: nextActiveId });
          void syncFromServer();
        } else {
          messagesRef.current = [];
          setMessages([]);
          persistLocalCache({ conversations: remaining, activeConversationId: null });
        }
      } else {
        persistLocalCache({ conversations: remaining });
      }
      setDeletingId(null);
    };
    setDialog({
      title: "删除对话",
      message: `确认删除对话「${conversation.title}」？`,
      confirmLabel: "删除",
      tone: "danger",
      onConfirm: removeConversation,
    });
  };

  const triggerCameraCapture = (autoSend = false) => {
    autoSendCameraRef.current = autoSend;
    cameraInputRef.current?.click();
  };

  const triggerFilePicker = () => {
    fileInputRef.current?.click();
  };

  const activeTitle =
    conversations.find((item) => item.id === activeConversationId)?.title ?? "事件管家";
  const activeTurns = activeConversationId
    ? turnsByConversation[activeConversationId] ?? []
    : [];
  const pendingTurns = activeTurns.filter(
    (turn) => turn.status === "queued" || turn.status === "running",
  );
  const latestTurn = activeTurns[activeTurns.length - 1];
  const failedTurns = latestTurn?.status === "failed" ? [latestTurn] : [];
  const unreadCount = unreadConversationIds.size;

  useEffect(() => {
    if (!draftPromptRequest || !isActive) return;
    onDraftPromptHandled?.(draftPromptRequest.id);
    if (draftPromptRequest.autoSend && canChat && !sendingRef.current) {
      void sendMessage({ textOverride: draftPromptRequest.prompt });
    } else {
      setInput(draftPromptRequest.prompt);
      textareaRef.current?.focus();
    }
  }, [canChat, draftPromptRequest, isActive, onDraftPromptHandled]);

  const matrixCards = [
    {
      id: "unfinished",
      title: "还有哪些计划没做",
      subtitle: "按截止时间梳理待办",
      tone: "blue",
      icon: ListChecks,
      disabled: sending || !canChat,
      onClick: () => void sendMessage({ textOverride: "还有哪些计划没做？请按紧急程度帮我梳理一下" }),
    },
    {
      id: "schedule",
      title: "帮我制定计划安排",
      subtitle: "排好优先级与时间节奏",
      tone: "purple",
      icon: CalendarClock,
      disabled: sending || !canChat,
      onClick: () => void sendMessage({ textOverride: "请结合我目前的待办和截止时间，帮我制定一份清晰的计划安排" }),
    },
    {
      id: "manual-create",
      title: "普通创建",
      subtitle: "手动填写标题、时间与提醒",
      tone: "green",
      icon: Plus,
      disabled: false,
      onClick: () => setShowManualCreate(true),
    },
    {
      id: "camera-create",
      title: "拍照创建",
      subtitle: "拍通知/海报，先预览再创建",
      tone: "orange",
      icon: Camera,
      disabled: sending || !canChat,
      onClick: () => triggerCameraCapture(false),
    },
    {
      id: "upload-create",
      title: "上传图片 / 文档",
      subtitle: "截图、PDF、Word、Excel",
      tone: "teal",
      icon: Upload,
      disabled: sending || !canChat,
      onClick: () => triggerFilePicker(),
    },
    {
      id: "chat-create",
      title: "一句话建待办",
      subtitle: "直接告诉管家时间即可创建",
      tone: "indigo",
      icon: MessageSquarePlus,
      disabled: sending || !canChat,
      onClick: () => {
        setInput("帮我创建一个待办：明天下午 18:00 前完成");
        textareaRef.current?.focus();
      },
    },
  ] as const;

  const patchLocalMessageCreatedEvent = (eventId: string, updated: EventItem | null) => {
    setMessages((prev) => {
      const next = prev.map((message) => {
        if (!message.created_events?.some((item) => item.id === eventId)) return message;
        const nextCreated = updated
          ? message.created_events.map((item) => item.id === eventId ? updated : item)
          : message.created_events.filter((item) => item.id !== eventId);
        return { ...message, created_events: nextCreated };
      });
      messagesRef.current = next;
      messagesCacheRef.current[activeConversationIdRef.current || ""] = next;
      persistLocalCache();
      return next;
    });
  };

  const saveCreatedEventDeadline = async () => {
    const target = editingCreatedEvent;
    if (!target || !editingDeadlineDraft || cardActionBusyId) return;
    const parsed = new Date(editingDeadlineDraft);
    if (!Number.isFinite(parsed.getTime())) {
      setMessage("请选择有效的截止时间");
      return;
    }
    setCardActionBusyId(target.id);
    try {
      const updated = await api.updateEventConfirmed(target.id, { deadline_at: parsed.toISOString() });
      onEventsUpdated?.([updated]);
      patchLocalMessageCreatedEvent(target.id, updated);
      setEditingCreatedEvent(null);
      setMessage("已更新截止时间");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "修改截止时间失败，请稍后重试");
    } finally {
      setCardActionBusyId(null);
    }
  };

  const undoCreatedEvent = (ev: EventItem) => {
    setDialog({
      title: "撤销本次 AI 创建",
      message: `确认删除刚由 AI 创建的事件「${ev.title}」吗？删除后可在事件回收站找回。`,
      confirmLabel: "删除事件",
      cancelLabel: "保留",
      tone: "danger",
      onConfirm: async () => {
        try {
          await api.deleteEventConfirmed(ev.id);
          patchLocalMessageCreatedEvent(ev.id, null);
          window.dispatchEvent(new CustomEvent("event-schedule-local-event-trashed", { detail: { id: ev.id } }));
          setMessage("已撤销该事件");
        } catch (error) {
          setMessage(error instanceof Error ? error.message : "撤销失败，请稍后重试");
        }
      },
    });
  };

  return (
    <section
      className={isActive ? "apple-butler-shell" : "apple-butler-shell is-hidden"}
      aria-hidden={!isActive}
    >
      {/* Hidden native file & camera inputs */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(event) => {
          const files = event.target.files;
          if (files?.length) {
            addFilesToPending(files, autoSendCameraRef.current);
          }
          autoSendCameraRef.current = false;
          event.currentTarget.value = "";
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,.docx,.xlsx,.xlsm,.txt,.md,.csv,image/*"
        className="sr-only"
        onChange={(event) => {
          const files = event.target.files;
          if (files?.length) {
            addFilesToPending(files, false);
          }
          event.currentTarget.value = "";
        }}
      />

      {/* Top Header */}
      <header className="apple-butler-head">
        <div className="apple-butler-head-title">
          <span className="apple-butler-head-badge">
            <ButlerIcon size={18} />
          </span>
          <div className="apple-butler-head-text">
            <strong>{activeTitle}</strong>
            <small>{defaultModel ? defaultModel.name : "未配置 AI 模型"}</small>
          </div>
        </div>
        <div className="apple-butler-head-actions">
          {unreadCount > 0 && (
            <button
              type="button"
              className="apple-butler-unread-btn"
              title="查看有新消息的会话"
              onClick={() => {
                setMenuOpen(false);
                setHistoryOpen(true);
              }}
            >
              <Bell size={14} />
              <span>{unreadCount} 个新消息</span>
            </button>
          )}
          <button
            type="button"
            className="apple-butler-new-btn"
            title="新建对话"
            onClick={() => void startConversation(true)}
            disabled={creating}
          >
            {creating ? <Loader2 className="spin" size={16} /> : <Plus size={16} />}
            <span>新对话</span>
          </button>
          <div className="butler-more-wrap">
            <button
              type="button"
              className="icon-button"
              title="更多"
              aria-label="更多"
              onClick={() => setMenuOpen((current) => !current)}
            >
              <MoreVertical size={18} />
            </button>
            {menuOpen && (
              <>
                <button
                  type="button"
                  className="butler-menu-backdrop"
                  aria-label="关闭菜单"
                  onClick={() => setMenuOpen(false)}
                />
                <div className="butler-more-menu">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setHistoryOpen(true);
                    }}
                  >
                    <Clock3 size={17} />
                    <span>历史对话</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setFileManagerOpen(true);
                      void refreshCachedFiles();
                    }}
                  >
                    <FolderOpen size={17} />
                    <span>文件管家</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Scrollable Chat / Welcome Area (instant snap on load, zero scroll-down jump) */}
      <div
        className="apple-butler-messages"
        ref={messagesContainerRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          savedScrollTopRef.current = el.scrollTop;
          isAtBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
        }}
      >
        {!messages.length && !loading && !pendingTurns.length && (
          <div className="apple-butler-welcome">
            <div className="apple-butler-hero">
              <ButlerAvatarOrb size={50} />
              <h2>事件管家</h2>
              <p>发文字、拍照或传文档，随时对话规划与创建待办</p>
            </div>

            <div className="apple-butler-matrix" aria-label="快捷入口">
              {matrixCards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.id}
                    type="button"
                    className="apple-matrix-card"
                    disabled={card.disabled}
                    onClick={card.onClick}
                  >
                    <span className={`apple-matrix-icon ${card.tone}`}>
                      <Icon size={18} />
                    </span>
                    <strong>{card.title}</strong>
                    <small>{card.subtitle}</small>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {messages.map((item) => (
          <article className={`apple-chat-row ${item.role}`} key={item.id}>
            {item.role === "assistant" && (
              <span className="apple-chat-avatar">
                <ButlerAvatarOrb size={28} />
              </span>
            )}
            <div className="apple-chat-bubble-wrap">
              {item.role === "user" ? (
                <div className="apple-chat-bubble user">
                  {Boolean(item.attachments?.length) && (
                    <div className="apple-msg-attachments">
                      {item.attachments!.map((att, idx) => (
                        <div className="apple-msg-attachment-chip" key={`${att.name}-${idx}`}>
                          {att.preview_url ? (
                            <img src={att.preview_url} alt={att.name} className="apple-msg-attachment-thumb" />
                          ) : att.kind === "image" ? (
                            <ImageIcon size={15} />
                          ) : (
                            <FileText size={15} />
                          )}
                          <span>{att.name}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <p>{item.content}</p>
                </div>
              ) : (
                <div className="apple-chat-assistant-stack">
                  <div className="apple-chat-bubble assistant markdown-body">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.content}</ReactMarkdown>
                  </div>

                  {/* Clickable Created Event Cards */}
                  {Boolean(item.created_events?.length) && (
                    <div className="apple-butler-created-events">
                      {item.created_events!.map((ev) => {
                        const tag = ev.tag_id ? tagMap.get(ev.tag_id) ?? null : null;
                        return (
                          <div className="apple-butler-event-card-wrap" key={ev.id}>
                            <button
                              type="button"
                              className="apple-butler-event-card"
                              onClick={() => onSelectEvent(ev)}
                            >
                              <span className="apple-butler-event-check">
                                <CheckCircle2 size={18} />
                              </span>
                              <span className="apple-butler-event-info">
                                <strong>{ev.title}</strong>
                                <small>
                                  <span>截止 {formatDateTime(ev.deadline_at)}</span>
                                  {tag && (
                                    <span> · {formatTagName(tag, tagMap)}</span>
                                  )}
                                  {ev.reminder_enabled && (
                                    <span className="apple-butler-event-bell">
                                      <Bell size={11} />
                                      {ev.reminder_at ? formatDateTime(ev.reminder_at) : "截止提醒"}
                                    </span>
                                  )}
                                </small>
                              </span>
                              <ChevronRight size={16} className="apple-chevron" />
                            </button>
                            <div className="apple-butler-card-quick-actions">
                              <button
                                type="button"
                                disabled={Boolean(cardActionBusyId)}
                                onClick={() => {
                                  setEditingCreatedEvent(ev);
                                  setEditingDeadlineDraft(ev.deadline_at);
                                }}
                              >
                                <Clock3 size={12} /> 改时间
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(cardActionBusyId)}
                                onClick={() => undoCreatedEvent(ev)}
                              >
                                <RotateCcw size={12} /> 撤销
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {/* Clickable Updated Event Cards */}
                  {Boolean(item.updated_events?.length) && (
                    <div className="apple-butler-created-events">
                      {item.updated_events!.map((ev) => {
                        const tag = ev.tag_id ? tagMap.get(ev.tag_id) ?? null : null;
                        return (
                          <button
                            type="button"
                            key={`updated-${ev.id}`}
                            className="apple-butler-event-card"
                            onClick={() => onSelectEvent(ev)}
                          >
                            <span className="apple-butler-event-check">
                              <CheckCircle2 size={18} />
                            </span>
                            <span className="apple-butler-event-info">
                              <strong>{ev.title}</strong>
                              <small>
                                <span>{ev.status === "done" ? "已标记完成" : `已更新 · 截止 ${formatDateTime(ev.deadline_at)}`}</span>
                                {tag && <span> · {formatTagName(tag, tagMap)}</span>}
                              </small>
                            </span>
                            <ChevronRight size={16} className="apple-chevron" />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Clickable Created Birthday Cards */}
                  {Boolean(item.created_birthdays?.length) && (
                    <div className="apple-butler-created-events">
                      {item.created_birthdays!.map((bday) => (
                        <button
                          type="button"
                          key={`bday-${bday.id}`}
                          className="apple-butler-event-card"
                          onClick={() => onOpenBirthdays?.()}
                        >
                          <span className="apple-butler-event-check">
                            <Cake size={18} />
                          </span>
                          <span className="apple-butler-event-info">
                            <strong>{bday.name} 的生日</strong>
                            <small>
                              <span>
                                {bday.calendar_type === "lunar" ? "农历" : "阳历"} {bday.birth_month}月{bday.birth_day}日
                              </span>
                              <span> · {bday.reminder_enabled ? `${bday.reminder_time || "10:00"} 提醒` : "未开提醒"}</span>
                            </small>
                          </span>
                          <ChevronRight size={16} className="apple-chevron" />
                        </button>
                      ))}
                    </div>
                  )}

                  {[...(item.created_notes ?? []), ...(item.updated_notes ?? [])].length > 0 && (
                    <div className="apple-butler-created-events">
                      {[...(item.created_notes ?? []), ...(item.updated_notes ?? [])].map((note: NoteItem) => (
                        <button
                          type="button"
                          key={`${item.id}-${note.id}`}
                          className="apple-butler-event-card"
                          onClick={() => onOpenNote?.(note.id)}
                        >
                          <span className="apple-butler-event-check">
                            <FileText size={18} />
                          </span>
                          <span className="apple-butler-event-info">
                            <strong>{note.title}</strong>
                            <small>{item.created_notes?.some((created) => created.id === note.id) ? "AI 已创建笔记" : "AI 已修改笔记"} · 点击打开</small>
                          </span>
                          <ChevronRight size={16} className="apple-chevron" />
                        </button>
                      ))}
                    </div>
                  )}

                  {Boolean(item.knowledge_sources?.length) && (
                    <div className="butler-knowledge-sources">
                      <div className="butler-knowledge-sources-title">
                        <Sparkles size={12} /> 参考来源（来自个人知识库）
                      </div>
                      <div className="butler-knowledge-sources-list">
                        {item.knowledge_sources!.map((src) => (
                          <button
                            type="button"
                            key={`${item.id}-src-${src.note_id}`}
                            className="butler-knowledge-source-chip"
                            onClick={() => onOpenNote?.(src.note_id)}
                            title={src.snippet || src.note_title}
                          >
                            <FileText size={13} />
                            <span>{src.note_title}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Generated Downloadable Files */}
                  {(item.files ?? []).map((file) => {
                    const cached = cachedFiles.some((cachedFile) => cachedFile.id === file.id);
                    return (
                      <button
                        type="button"
                        className="butler-generated-file"
                        key={file.id}
                        onClick={() => void downloadGeneratedFile(file)}
                        disabled={Boolean(downloadingFileId || openingFileId)}
                      >
                        {butlerFileIcon(file.name, file.mime_type)}
                        <span>
                          <strong>{file.name}</strong>
                          <small>
                            {formatButlerFileSize(file.size)} · {cached ? "已下载" : "点击下载"}
                          </small>
                        </span>
                        {downloadingFileId === file.id || openingFileId === file.id ? (
                          <Loader2 className="spin" size={17} />
                        ) : cached ? (
                          <Eye size={17} />
                        ) : (
                          <Download size={17} />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </article>
        ))}

        {loading && !pendingTurns.length && (
          <div className="butler-messages-loading">
            <Loader2 className="spin" size={17} />
            <span>正在加载会话…</span>
          </div>
        )}

        {pendingTurns.length > 0 && (
          <article className="apple-chat-row assistant">
            <span className="apple-chat-avatar">
              <ButlerAvatarOrb size={28} />
            </span>
            <div className="apple-chat-bubble assistant pending">
              <Loader2 className="spin" size={16} />
              <span>
                {pendingTurns[0]?.status === "running"
                  ? "事件管家正在思考与处理…"
                  : "已提交，正在排队等待处理…"}
                {pendingTurns.length > 1 ? `（另有 ${pendingTurns.length - 1} 条）` : ""}
              </span>
            </div>
          </article>
        )}

        {failedTurns.map((turn) => (
          <article className="apple-chat-row assistant" key={`failed-${turn.id}`}>
            <span className="apple-chat-avatar">
              <ButlerAvatarOrb size={28} />
            </span>
            <div className="apple-chat-bubble assistant butler-turn-failed">
              <span>{turn.error || "这次回复没有成功生成，可以重试。"}</span>
              <button
                type="button"
                onClick={() => void retryTurn(turn)}
                disabled={retryingTurnId === turn.id}
              >
                {retryingTurnId === turn.id ? (
                  <Loader2 className="spin" size={14} />
                ) : (
                  <RotateCcw size={14} />
                )}
                <span>重试</span>
              </button>
            </div>
          </article>
        ))}
      </div>

      {message && <p className="apple-butler-notice">{message}</p>}

      {/* Unified Multimodal Composer */}
      <div className="apple-butler-composer-wrap">
        {pendingAttachments.length > 0 && (
          <div className="apple-pending-attachments">
            {pendingAttachments.map((att) => (
              <div className="apple-pending-chip" key={att.id}>
                {att.previewUrl ? (
                  <img src={att.previewUrl} alt={att.name} />
                ) : (
                  <span className="apple-pending-doc-icon">
                    <FileText size={16} />
                  </span>
                )}
                <span className="apple-pending-name">{att.name}</span>
                <button
                  type="button"
                  aria-label="移除附件"
                  onClick={() => removePendingAttachment(att.id)}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            {pendingAttachments.length > 1 && (
              <button
                type="button"
                className="apple-pending-clear"
                onClick={clearPendingAttachments}
              >
                清空
              </button>
            )}
          </div>
        )}
        {pendingAttachments.length > 0 && !input.trim() && (
          <div className="apple-pending-intent-row">
            {["识别并创建事件", "识别其中的生日", "整理成一篇笔记"].map((intent) => (
              <button
                key={intent}
                type="button"
                className="apple-quick-time-chip"
                onClick={() => void sendMessage({ textOverride: intent })}
              >
                {intent}
              </button>
            ))}
          </div>
        )}

        <div className="apple-butler-quickbar">
          <button
            type="button"
            className="apple-composer-tool-btn"
            onClick={() => triggerCameraCapture(false)}
            disabled={sending}
            title="拍照识别"
          >
            <Camera size={16} />
            <span>拍照</span>
          </button>
          <button
            type="button"
            className="apple-composer-tool-btn"
            onClick={triggerFilePicker}
            disabled={sending}
            title="上传图片或文档"
          >
            <Paperclip size={16} />
            <span>图片/文档</span>
          </button>
          <button
            type="button"
            className="apple-composer-tool-btn accent"
            onClick={() => setShowManualCreate(true)}
            title="普通新建事件"
          >
            <Plus size={16} />
            <span>普通创建</span>
          </button>
        </div>

        <form
          className="apple-butler-input-row"
          onSubmit={(event) => {
            event.preventDefault();
            void sendMessage();
          }}
        >
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onPaste={handlePaste}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void sendMessage();
              }
            }}
            placeholder=""
            aria-label="输入消息"
            rows={1}
            maxLength={4000}
          />
          <button
            type="submit"
            className="apple-butler-send-btn"
            title="发送"
            aria-label="发送"
            disabled={sending || (!input.trim() && !pendingAttachments.length) || !canChat}
          >
            {sending ? <Loader2 className="spin" size={18} /> : <Send size={18} />}
          </button>
        </form>
      </div>

      {/* Manual Create Event Modal */}
      {showManualCreate &&
        renderCreateModal({
          onClose: () => setShowManualCreate(false),
          onCreated: (createdEvent) => {
            setShowManualCreate(false);
            onEventsCreated([createdEvent]);
            setMessage(`已新建事件「${createdEvent.title}」`);
          },
        })}

      {/* History Drawer */}
      {historyOpen &&
        createPortal(
          <div className="modal-layer butler-history-layer" onMouseDown={() => setHistoryOpen(false)}>
            <aside className="butler-history-drawer" onMouseDown={(event) => event.stopPropagation()}>
              <div className="butler-history-drawer-head">
                <div>
                  <Clock3 size={19} />
                  <div>
                    <strong>历史会话</strong>
                    <span>{conversations.length} 个会话</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  title="关闭历史会话"
                  onClick={() => setHistoryOpen(false)}
                >
                  <X size={18} />
                </button>
              </div>
              <div className="butler-conversation-list">
                {conversations.map((conversation) => (
                  <div className="butler-conversation-row" key={conversation.id}>
                    <button
                      type="button"
                      className={
                        activeConversationId === conversation.id
                          ? "butler-conversation active"
                          : unreadConversationIds.has(conversation.id)
                            ? "butler-conversation unread"
                            : "butler-conversation"
                      }
                      onClick={() => void selectConversation(conversation.id)}
                    >
                      <span>
                        {conversation.title}
                        {unreadConversationIds.has(conversation.id) && (
                          <i className="butler-conversation-unread-dot" aria-label="有新消息" />
                        )}
                      </span>
                      <small>
                        {unreadConversationIds.has(conversation.id) ? "有新消息 · " : ""}
                        {formatButlerConversationTime(conversation.updated_at)}
                      </small>
                    </button>
                    <button
                      type="button"
                      className="icon-button butler-conversation-delete"
                      title="删除对话"
                      onClick={() => void deleteConversation(conversation)}
                      disabled={Boolean(deletingId)}
                    >
                      {deletingId === conversation.id ? (
                        <Loader2 className="spin" size={14} />
                      ) : (
                        <Trash2 size={14} />
                      )}
                    </button>
                  </div>
                ))}
                {!conversations.length && !loading && (
                  <span className="butler-history-empty">还没有历史对话</span>
                )}
              </div>
            </aside>
          </div>,
          document.body,
        )}

      {/* File Manager Drawer */}
      {fileManagerOpen &&
        createPortal(
          <div className="modal-layer butler-history-layer" onMouseDown={() => setFileManagerOpen(false)}>
            <aside
              className="butler-history-drawer butler-file-drawer"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="butler-history-drawer-head">
                <div>
                  <FolderOpen size={19} />
                  <div>
                    <strong>文件管家</strong>
                    <span>{cachedFiles.length} 个本地文件</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  title="关闭文件管家"
                  onClick={() => setFileManagerOpen(false)}
                >
                  <X size={18} />
                </button>
              </div>
              <div className="butler-file-toolbar">
                <AppleSelect
                  value={fileSort}
                  options={BUTLER_FILE_SORT_OPTIONS}
                  onChange={(next) => setFileSort(next as ButlerFileSort)}
                  title="文件排序"
                  ariaLabel="文件排序"
                  compact
                />
              </div>
              <div className="butler-file-list">
                {sortedCachedFiles.map((file) => (
                  <div className="butler-file-row" key={file.id}>
                    <button
                      type="button"
                      className="butler-file-open"
                      onClick={() => void openCachedFile(file)}
                      disabled={Boolean(openingFileId)}
                    >
                      {openingFileId === file.id ? (
                        <Loader2 className="spin" size={19} />
                      ) : (
                        butlerFileIcon(file.name, file.mimeType)
                      )}
                      <span>
                        <strong>{file.name}</strong>
                        <small>
                          {butlerFileTypeLabel(file.name)} · {formatButlerFileSize(file.size)} ·{" "}
                          {formatButlerConversationTime(file.modifiedAt)}
                        </small>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      title="删除本地文件"
                      onClick={() => void deleteCachedFile(file)}
                      disabled={Boolean(deletingFileId)}
                    >
                      {deletingFileId === file.id ? (
                        <Loader2 className="spin" size={15} />
                      ) : (
                        <Trash2 size={15} />
                      )}
                    </button>
                  </div>
                ))}
                {filesLoading && (
                  <span className="butler-history-empty">
                    <Loader2 className="spin" size={16} /> 正在读取本地文件…
                  </span>
                )}
                {!filesLoading && !sortedCachedFiles.length && (
                  <span className="butler-history-empty">
                    {isNativeApp
                      ? "在对话中点击下载生成的文件后，会显示在这里"
                      : "手机客户端下载的文件会显示在本地文件管家"}
                  </span>
                )}
              </div>
            </aside>
          </div>,
          document.body,
        )}

      {/* Markdown Preview Modal */}
      {previewFile &&
        createPortal(
          <div className="modal-layer butler-preview-layer" onMouseDown={() => setPreviewFile(null)}>
            <section className="butler-preview-modal" onMouseDown={(event) => event.stopPropagation()}>
              <div className="butler-preview-head">
                <div>
                  <Sparkles size={17} />
                  <strong>{previewFile.file.name}</strong>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  title="关闭预览"
                  onClick={() => setPreviewFile(null)}
                >
                  <X size={18} />
                </button>
              </div>
              <div className="butler-preview-body markdown-body">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{previewFile.content}</ReactMarkdown>
              </div>
            </section>
          </div>,
          document.body,
        )}
      {editingCreatedEvent && createPortal(
        <div
          className="app-dialog-layer"
          role="presentation"
          onClick={() => { if (!cardActionBusyId) setEditingCreatedEvent(null); }}
        >
          <section
            className="app-dialog-card"
            role="dialog"
            aria-modal="true"
            aria-label="修改截止时间"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="app-dialog-icon"><Clock3 size={22} /></div>
            <h2>修改截止时间</h2>
            <p>「{editingCreatedEvent.title}」</p>
            <div className="apple-reminder-picker-field" style={{ marginTop: 12 }}>
              <AppleDateTimePicker
                value={editingDeadlineDraft}
                onChange={setEditingDeadlineDraft}
                title="设置截止时间"
              />
            </div>
            <div className="app-dialog-actions">
              <button
                type="button"
                className="app-dialog-secondary"
                disabled={Boolean(cardActionBusyId)}
                onClick={() => setEditingCreatedEvent(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="app-dialog-primary"
                disabled={Boolean(cardActionBusyId)}
                onClick={() => void saveCreatedEventDeadline()}
              >
                {cardActionBusyId ? <Loader2 className="spin" size={15} /> : <CheckCircle2 size={15} />}
                保存
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}

      <AppDialog request={dialog} onClose={() => setDialog(null)} />
    </section>
  );
}
