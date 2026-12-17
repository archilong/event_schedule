import {
  ArrowUpRight,
  Clock3,
  FileText,
  History,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Paperclip,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "../api";
import type {
  AuthUser,
  ButlerConversation,
  ButlerMessage,
  EventItem,
  ModelProfile,
  NoteItem,
} from "../types";
import { resolveDefaultModel } from "../utils/appHelpers";
import { ButlerAvatarOrb } from "./ButlerIcon";
import type { ActiveNoteContext } from "./NotesModule";

export interface AssistantContext {
  view: string;
  label: string;
  note?: ActiveNoteContext | null;
  eventTitle?: string | null;
}

export interface AssistantOpenRequest {
  id: number;
  prompt?: string;
  autoSend?: boolean;
}

interface FloatingAssistantProps {
  user: AuthUser;
  models: ModelProfile[];
  context: AssistantContext;
  openRequest: AssistantOpenRequest | null;
  onEventsCreated: (events: EventItem[]) => void;
  onNotesChanged: () => void;
  onOpenNote: (noteId: string) => void;
  onOpenFull: () => void;
}

const ORB_POSITION_KEY = "event_schedule_floating_ai_orb";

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

function formatMessageTime(value: string) {
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

export function FloatingAssistant({
  user,
  models,
  context,
  openRequest,
  onEventsCreated,
  onNotesChanged,
  onOpenNote,
  onOpenFull,
}: FloatingAssistantProps) {
  const [open, setOpen] = useState(false);
  const [conversations, setConversations] = useState<ButlerConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ButlerMessage[]>([]);
  const [input, setInput] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState(orbInitialPosition);
  const activeConversationRef = useRef<string | null>(null);
  const conversationsRef = useRef<ButlerConversation[]>([]);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragStateRef = useRef<{ startX: number; startY: number; originX: number; originY: number; moved: boolean } | null>(null);
  const dragMovedRef = useRef(false);
  activeConversationRef.current = activeConversationId;
  conversationsRef.current = conversations;
  const defaultModel = useMemo(() => resolveDefaultModel(models), [models]);

  const scrollToBottom = () => {
    window.requestAnimationFrame(() => messagesEndRef.current?.scrollIntoView({ block: "end" }));
  };

  useEffect(() => {
    let cancelled = false;
    void api.butlerConversations().then((items) => {
      if (cancelled) return;
      setConversations(items);
      if (items[0]) {
        setActiveConversationId(items[0].id);
        activeConversationRef.current = items[0].id;
      }
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user.id]);

  useEffect(() => {
    if (!open || !activeConversationId) return;
    setLoadingMessages(true);
    void api.butlerMessages(activeConversationId).then((items) => {
      setMessages(items);
      scrollToBottom();
    }).catch((reason) => {
      setError(reason instanceof Error ? reason.message : "加载对话失败");
    }).finally(() => setLoadingMessages(false));
  }, [open, activeConversationId]);

  const ensureConversation = async (seed = "新对话") => {
    if (activeConversationRef.current) return activeConversationRef.current;
    const created = await api.createButlerConversation(seed.slice(0, 40) || "新对话");
    activeConversationRef.current = created.id;
    setActiveConversationId(created.id);
    setConversations((current) => [created, ...current]);
    setMessages([]);
    return created.id;
  };

  const sendMessage = async (overrideText?: string, overrideFiles?: File[]) => {
    const text = (overrideText ?? input).trim();
    const outgoingFiles = overrideFiles ?? files;
    if ((!text && outgoingFiles.length === 0) || sending) return;
    setSending(true);
    setError(null);
    try {
      const conversationId = await ensureConversation(text || outgoingFiles[0]?.name || "新对话");
      const pageContext = {
        view: context.view,
        page_label: context.label,
        active_note_id: context.note?.id ?? null,
        active_note_title: context.note?.title ?? null,
        active_note_excerpt: context.note?.plainText?.slice(0, 4000) ?? null,
        selected_event_title: context.eventTitle ?? null,
      };
      const response = outgoingFiles.length
        ? await api.sendButlerMessageWithFiles(conversationId, text, outgoingFiles, defaultModel?.id, pageContext)
        : await api.sendButlerMessage(conversationId, text, defaultModel?.id, pageContext, context.note?.id);
      setMessages((current) => [...current, response.user_message, response.assistant_message]);
      setConversations((current) => [
        response.conversation,
        ...current.filter((item) => item.id !== response.conversation.id),
      ]);
      if (response.created_events?.length) onEventsCreated(response.created_events);
      if (response.created_notes?.length || response.updated_notes?.length) onNotesChanged();
      if (overrideText === undefined) setInput("");
      if (overrideFiles === undefined) setFiles([]);
      scrollToBottom();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "发送失败，请稍后重试");
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    if (!openRequest) return;
    setOpen(true);
    setError(null);
    if (openRequest.prompt) {
      setInput(openRequest.prompt);
      if (openRequest.autoSend) void sendMessage(openRequest.prompt, []);
    }
  }, [openRequest?.id]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !sending) setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, sending]);

  const startNewConversation = () => {
    activeConversationRef.current = null;
    setActiveConversationId(null);
    setMessages([]);
    setInput("");
    setFiles([]);
    setHistoryOpen(false);
    setError(null);
  };

  const openConversation = (conversation: ButlerConversation) => {
    setActiveConversationId(conversation.id);
    activeConversationRef.current = conversation.id;
    setHistoryOpen(false);
  };

  const deleteConversation = async (conversation: ButlerConversation) => {
    try {
      await api.deleteButlerConversation(conversation.id);
      setConversations((current) => current.filter((item) => item.id !== conversation.id));
      if (activeConversationRef.current === conversation.id) startNewConversation();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "删除对话失败");
    }
  };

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

  const suggestions = context.note
    ? ["总结这篇笔记的核心观点", "润色并优化这篇笔记", "从这篇笔记提取待办"]
    : ["今天最紧急的事是什么？", "帮我规划今天", "总结我的个人知识库"];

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
          setOpen((value) => !value);
        }}
        aria-label="唤起 AI 助手"
        title="AI 助手（可拖动）"
      >
        <ButlerAvatarOrb size={52} />
        <span className="floating-ai-orb-halo" />
      </button>

      {open && createPortal(
        <div
          className="floating-ai-layer"
          role="dialog"
          aria-modal="true"
          aria-label="AI 助手"
          onClick={() => {
            if (!sending) setOpen(false);
          }}
        >
          <section className="floating-ai-panel" onClick={(event) => event.stopPropagation()}>
            <div className="floating-ai-border" aria-hidden="true" />
            <header className="floating-ai-header">
              <div className="floating-ai-identity">
                <ButlerAvatarOrb size={34} />
                <div>
                  <strong>事件管家 AI</strong>
                  <span>随时可问，也能直接修改笔记</span>
                </div>
              </div>
              <div className="floating-ai-context">
                <Sparkles size={13} />
                {context.note ? `当前笔记：${context.note.title}` : context.label}
              </div>
              <div className="floating-ai-header-actions">
                <button title="历史会话" onClick={() => setHistoryOpen((value) => !value)}><History size={18} /></button>
                <button title="新建对话" onClick={startNewConversation}><MessageSquarePlus size={18} /></button>
                <button title="完整模式" onClick={() => {
                  setOpen(false);
                  onOpenFull();
                }}><Maximize2 size={18} /></button>
                <button title="关闭" onClick={() => !sending && setOpen(false)}><X size={19} /></button>
              </div>
            </header>

            <div className="floating-ai-body">
              {historyOpen && (
                <aside className="floating-ai-history">
                  <div className="floating-ai-history-head">
                    <strong>历史会话</strong>
                    <span>{conversations.length} 个</span>
                  </div>
                  {conversations.map((conversation) => (
                    <div
                      key={conversation.id}
                      className={conversation.id === activeConversationId ? "active" : ""}
                    >
                      <button onClick={() => openConversation(conversation)}>
                        <strong>{conversation.title}</strong>
                        <span>{formatMessageTime(conversation.updated_at)}</span>
                      </button>
                      <button className="delete" title="删除会话" onClick={() => void deleteConversation(conversation)}><X size={14} /></button>
                    </div>
                  ))}
                  {conversations.length === 0 && <p>还没有历史会话</p>}
                </aside>
              )}

              <div className="floating-ai-conversation">
                <div className="floating-ai-messages">
                  {loadingMessages ? (
                    <div className="floating-ai-loading"><Loader2 className="spin" size={18} /> 正在加载对话</div>
                  ) : messages.length === 0 ? (
                    <div className="floating-ai-welcome">
                      <ButlerAvatarOrb size={64} />
                      <h3>有什么可以帮你？</h3>
                      <p>{context.note ? `我正在读取《${context.note.title}》的上下文。` : "可以聊待办、笔记和个人知识库。"}</p>
                      <div className="floating-ai-suggestions">
                        {suggestions.map((suggestion) => (
                          <button key={suggestion} onClick={() => setInput(suggestion)}>{suggestion}</button>
                        ))}
                      </div>
                    </div>
                  ) : messages.map((message) => (
                    <article key={message.id} className={`floating-ai-message ${message.role}`}>
                      <div className="floating-ai-bubble">
                        {message.role === "assistant" ? (
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
                        ) : <p>{message.content}</p>}
                        {message.attachments?.map((attachment) => (
                          <span className="floating-ai-attachment" key={`${message.id}-${attachment.name}`}>
                            <Paperclip size={13} /> {attachment.name}
                          </span>
                        ))}
                        {[...(message.created_notes ?? []), ...(message.updated_notes ?? [])].map((note: NoteItem) => (
                          <button className="floating-ai-note-card" key={`${message.id}-${note.id}`} onClick={() => {
                            setOpen(false);
                            onOpenNote(note.id);
                          }}>
                            <FileText size={16} />
                            <span>
                              <strong>{note.title}</strong>
                              <small>{message.created_notes?.some((item) => item.id === note.id) ? "AI 已创建" : "AI 已修改"} · 点击打开</small>
                            </span>
                            <ArrowUpRight size={15} />
                          </button>
                        ))}
                      </div>
                      <time><Clock3 size={11} /> {formatMessageTime(message.created_at)}</time>
                    </article>
                  ))}
                  {sending && (
                    <article className="floating-ai-message assistant">
                      <div className="floating-ai-bubble typing"><span /><span /><span /></div>
                    </article>
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {error && <div className="floating-ai-error">{error}</div>}
                <div className="floating-ai-composer">
                  {files.length > 0 && (
                    <div className="floating-ai-file-list">
                      {files.map((file, index) => (
                        <span key={`${file.name}-${index}`}>
                          <Paperclip size={13} /> {file.name}
                          <button onClick={() => setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))}><X size={12} /></button>
                        </span>
                      ))}
                    </div>
                  )}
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
                    placeholder={context.note ? `问问关于《${context.note.title}》的内容…` : "问我任何事，或让我创建待办和笔记…"}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    hidden
                    accept="image/*,.pdf,.doc,.docx,.txt,.md"
                    onChange={(event) => {
                      const selected = Array.from(event.target.files ?? []).slice(0, 6);
                      setFiles(selected);
                      if (fileInputRef.current) fileInputRef.current.value = "";
                    }}
                  />
                  <button className="floating-ai-attach" title="添加图片或文件" onClick={() => fileInputRef.current?.click()}>
                    <Paperclip size={18} />
                  </button>
                  <button className="floating-ai-send" title="发送" disabled={sending || (!input.trim() && files.length === 0)} onClick={() => void sendMessage()}>
                    {sending ? <Loader2 className="spin" size={18} /> : <Send size={18} />}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
