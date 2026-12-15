import { Capacitor } from "@capacitor/core";
import {
  Bell,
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
import { cacheSourceImageFile } from "../sourceImageCache";
import type {
  AuthUser,
  ButlerAttachment,
  ButlerConversation,
  ButlerGeneratedFile,
  ButlerMessage,
  EventItem,
  ModelProfile,
  Tag,
} from "../types";
import { resolveDefaultModel } from "../utils/appHelpers";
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
  models: ModelProfile[];
  user: AuthUser;
  tags: Tag[];
  tagMap: Map<string, Tag>;
  onEventsCreated: (events: EventItem[]) => void;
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
    timeZone: "Asia/Shanghai",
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

export function ButlerModule({
  models,
  user,
  tagMap,
  onEventsCreated,
  onSelectEvent,
  renderCreateModal,
  nativeBridge,
  formatDateTime,
  formatTagName,
}: ButlerModuleProps) {
  const [conversations, setConversations] = useState<ButlerConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ButlerMessage[]>([]);
  const [input, setInput] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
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
  const [message, setMessage] = useState<string | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoSendCameraRef = useRef(false);
  const scrollBehaviorRef = useRef<"instant" | "smooth">("instant");
  const newlyCreatedConversationIdsRef = useRef(new Set<string>());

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
    void refreshCachedFiles();
  }, [user.id]);

  // Load conversations on mount; default to existing latest or welcome screen
  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const items = await api.butlerConversations();
        if (!active) return;
        setConversations(items);
        setActiveConversationId((current) =>
          current && items.some((item) => item.id === current) ? current : items[0]?.id ?? null,
        );
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : "事件管家加载失败");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  // Load messages when conversation switches -> snap instantaneously (no downward slide jump!)
  useEffect(() => {
    let active = true;
    scrollBehaviorRef.current = "instant";
    if (!activeConversationId) {
      setMessages([]);
      setLoading(false);
      return () => {
        active = false;
      };
    }
    if (newlyCreatedConversationIdsRef.current.delete(activeConversationId)) {
      setLoading(false);
      return () => {
        active = false;
      };
    }
    setLoading(true);
    void api
      .butlerMessages(activeConversationId)
      .then((items) => {
        if (active) {
          scrollBehaviorRef.current = "instant";
          setMessages(items);
        }
      })
      .catch((error) => {
        if (active) setMessage(error instanceof Error ? error.message : "对话记录加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeConversationId]);

  // Synchronously position container before paint on load/switch; smooth scroll ONLY when user sends/receives
  useLayoutEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    if (!messages.length && !sending) {
      container.scrollTop = 0;
      return;
    }
    if (scrollBehaviorRef.current === "smooth") {
      container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
    } else {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, sending]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      pendingAttachments.forEach((att) => {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      });
    };
  }, []);

  const startConversation = async (resetToEmpty = true) => {
    if (creating) return null;
    setCreating(true);
    setMessage(null);
    try {
      const created = await api.createButlerConversation();
      newlyCreatedConversationIdsRef.current.add(created.id);
      setConversations((current) => [created, ...current]);
      setActiveConversationId(created.id);
      if (resetToEmpty) {
        scrollBehaviorRef.current = "instant";
        setMessages([]);
      }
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
    const incoming = Array.from(fileList).slice(0, 6);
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
    if ((!text && !attachedFiles.length) || sending) return;
    if (!canChat) {
      setMessage("请先在「设置 → AI 模型配置」中配置可用模型");
      return;
    }

    setSending(true);
    setMessage(null);
    scrollBehaviorRef.current = "smooth";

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

    let conversationId = activeConversationId;
    if (!conversationId) {
      const created = await startConversation(false);
      conversationId = created?.id ?? null;
    }
    if (!conversationId) {
      setSending(false);
      return;
    }

    const displayContent =
      text
      || (attachedFiles.length > 1
        ? `发送了 ${attachedFiles.length} 个附件，请识别并帮我创建相关事件`
        : `发送了附件「${localPreviews[0]?.name ?? "图片"}」，请识别并帮我创建相关事件`);

    const temporaryId = `pending-${Date.now()}`;
    const temporaryMessage: ButlerMessage = {
      id: temporaryId,
      conversation_id: conversationId,
      role: "user",
      content: displayContent,
      model_profile_id: defaultModel?.id ?? null,
      created_at: new Date().toISOString(),
      files: [],
      attachments: localPreviews,
    };
    setMessages((current) => [...current, temporaryMessage]);

    try {
      const result = attachedFiles.length
        ? await api.sendButlerMessageWithFiles(conversationId, text, attachedFiles, defaultModel?.id)
        : await api.sendButlerMessage(conversationId, text, defaultModel?.id);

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

      scrollBehaviorRef.current = "smooth";
      setMessages((current) => [
        ...current.filter((item) => item.id !== temporaryId),
        hydratedUserMessage,
        result.assistant_message,
      ]);
      setConversations((current) => [
        result.conversation,
        ...current.filter((item) => item.id !== result.conversation.id),
      ]);

      const created = result.created_events ?? result.assistant_message.created_events ?? [];
      if (created.length > 0) {
        onEventsCreated(created);
      }
      if (result.warnings.length) {
        setMessage(result.warnings.join("；"));
      }
    } catch (error) {
      setMessages((current) => current.filter((item) => item.id !== temporaryId));
      setMessage(error instanceof Error ? error.message : "事件管家暂时无法回答");
      if (options?.textOverride === undefined) setInput(text);
    } finally {
      setSending(false);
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
    if (!isNativeApp || deletingFileId || !window.confirm(`确认删除本地文件「${file.name}」？`)) return;
    setDeletingFileId(file.id);
    setMessage(null);
    try {
      await nativeBridge.deleteButlerFile({ userId: user.id, fileId: file.id });
      setCachedFiles((current) => current.filter((item) => item.id !== file.id));
      if (previewFile?.file.id === file.id) setPreviewFile(null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "本地文件删除失败");
    } finally {
      setDeletingFileId(null);
    }
  };

  const deleteConversation = async (conversation: ButlerConversation) => {
    if (deletingId || !window.confirm(`确认删除对话「${conversation.title}」？`)) return;
    setDeletingId(conversation.id);
    setMessage(null);
    try {
      await api.deleteButlerConversation(conversation.id);
      const remaining = conversations.filter((item) => item.id !== conversation.id);
      setConversations(remaining);
      if (activeConversationId === conversation.id) {
        scrollBehaviorRef.current = "instant";
        setActiveConversationId(remaining[0]?.id ?? null);
        setMessages([]);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "删除对话失败");
    } finally {
      setDeletingId(null);
    }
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
      subtitle: "拍通知/海报，对话自动建事件",
      tone: "orange",
      icon: Camera,
      disabled: sending || !canChat,
      onClick: () => triggerCameraCapture(true),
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

  return (
    <section className="apple-butler-shell">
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
      <div className="apple-butler-messages" ref={messagesContainerRef}>
        {!messages.length && !loading && !sending && (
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
                          <button
                            type="button"
                            key={ev.id}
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
                        );
                      })}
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

        {loading && !sending && (
          <div className="butler-messages-loading">
            <Loader2 className="spin" size={17} />
            <span>正在加载会话…</span>
          </div>
        )}

        {sending && (
          <article className="apple-chat-row assistant">
            <span className="apple-chat-avatar">
              <ButlerAvatarOrb size={28} />
            </span>
            <div className="apple-chat-bubble assistant pending">
              <Loader2 className="spin" size={16} />
              <span>事件管家正在思考与处理…</span>
            </div>
          </article>
        )}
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
            placeholder={
              pendingAttachments.length
                ? "补充说明，或直接点发送让管家识别…"
                : "发消息、粘贴截图，或直接说创建待办…"
            }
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
                          : "butler-conversation"
                      }
                      onClick={() => {
                        scrollBehaviorRef.current = "instant";
                        setActiveConversationId(conversation.id);
                        setHistoryOpen(false);
                      }}
                    >
                      <span>{conversation.title}</span>
                      <small>{formatButlerConversationTime(conversation.updated_at)}</small>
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
    </section>
  );
}
