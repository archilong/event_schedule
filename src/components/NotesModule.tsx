import {
  ArchiveRestore,
  Bold,
  BookOpen,
  Bot,
  Check,
  Clock3,
  Code2,
  FilePlus2,
  FileText,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Pin,
  PinOff,
  Quote,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { API_BASE, api } from "../api";
import type {
  KnowledgeCard,
  KnowledgeOverview,
  KnowledgeSearchHit,
  NoteItem,
  NoteRevision,
} from "../types";
import {
  createEmptyNotesCache,
  loadNotesCache,
  searchCachedNotes,
  writeNotesCache,
  type NotesLocalCache,
} from "../utils/notesCache";

export interface ActiveNoteContext {
  id: string;
  title: string;
  plainText: string;
  mode: "notes" | "knowledge";
}

export interface NotesPageAiBridge {
  flush: () => Promise<boolean>;
  applyNote: (note: NoteItem) => void;
}

interface NotesModuleProps {
  accountId: string;
  refreshToken: number;
  initialNoteId?: string | null;
  aiBridgeRef?: MutableRefObject<NotesPageAiBridge | null>;
  aiBusy?: boolean;
  onActiveNoteChange?: (note: ActiveNoteContext | null) => void;
  onOpenAi?: (prompt?: string, autoSend?: boolean) => void;
  onNotesChanged?: () => void;
}

function formatNoteTime(value: string) {
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return date.toLocaleString("zh-CN", sameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function knowledgeStatusLabel(status: string) {
  if (status === "ready") return "AI 已提炼";
  if (status === "fallback") return "本地已索引";
  if (status === "disabled") return "未收录";
  return "正在整理";
}

function toDisplayAssetUrls(html: string) {
  const base = API_BASE.replace(/\/+$/, "");
  return html
    .replaceAll('src="/notes/assets/', `src="${base}/notes/assets/`)
    .replaceAll("src='/notes/assets/", `src='${base}/notes/assets/`);
}

function toStoredAssetUrls(html: string) {
  const base = API_BASE.replace(/\/+$/, "");
  return html
    .replaceAll(`src="${base}/notes/assets/`, 'src="/notes/assets/')
    .replaceAll(`src='${base}/notes/assets/`, "src='/notes/assets/");
}

export function NotesModule({
  accountId,
  refreshToken,
  initialNoteId = null,
  aiBridgeRef,
  aiBusy = false,
  onActiveNoteChange,
  onOpenAi,
  onNotesChanged,
}: NotesModuleProps) {
  const [mode, setMode] = useState<"notes" | "knowledge">("notes");
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [contentHtml, setContentHtml] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [pinned, setPinned] = useState(false);
  const [knowledgeEnabled, setKnowledgeEnabled] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const [revisions, setRevisions] = useState<NoteRevision[]>([]);
  const [knowledgeOverview, setKnowledgeOverview] = useState<KnowledgeOverview | null>(null);
  const [knowledgeQuery, setKnowledgeQuery] = useState("");
  const [knowledgeHits, setKnowledgeHits] = useState<KnowledgeSearchHit[]>([]);
  const [knowledgeSearching, setKnowledgeSearching] = useState(false);
  const [editorRevision, setEditorRevision] = useState(0);
  const [cacheReady, setCacheReady] = useState(false);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const savingRef = useRef(false);
  const saveWaitersRef = useRef<Array<() => void>>([]);
  const savedRangeRef = useRef<Range | null>(null);
  const dirtyRef = useRef(false);
  const cacheRef = useRef<NotesLocalCache | null>(null);
  const cacheReadyRef = useRef(false);
  const handledInitialNoteRef = useRef<string | null>(null);
  const activeRef = useRef({
    id: null as string | null,
    title: "",
    contentHtml: "",
    tagsText: "",
    pinned: false,
    knowledgeEnabled: true,
  });
  activeRef.current = {
    id: selectedId,
    title,
    contentHtml,
    tagsText,
    pinned,
    knowledgeEnabled,
  };
  dirtyRef.current = dirty;

  const selectedNote = useMemo(
    () => notes.find((note) => note.id === selectedId) ?? null,
    [notes, selectedId],
  );
  const visibleNotes = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return notes;
    return notes.filter((note) =>
      `${note.title} ${note.plain_text} ${note.tags.join(" ")}`.toLowerCase().includes(query));
  }, [notes, searchQuery]);

  const showMessage = (value: string) => {
    setMessage(value);
    window.setTimeout(() => setMessage((current) => current === value ? null : current), 2600);
  };

  const persistCache = useCallback((patch: Partial<NotesLocalCache>) => {
    if (!cacheReadyRef.current) return;
    const base = cacheRef.current ?? createEmptyNotesCache();
    const next: NotesLocalCache = {
      ...base,
      ...patch,
      version: 1,
      updatedAt: Date.now(),
    };
    cacheRef.current = next;
    writeNotesCache(accountId, next);
  }, [accountId]);

  const applyNoteToEditor = (note: NoteItem | null) => {
    setSelectedId(note?.id ?? null);
    setTitle(note?.title ?? "");
    setContentHtml(note?.content_html ?? "");
    setTagsText(note?.tags.join("，") ?? "");
    setPinned(Boolean(note?.pinned));
    setKnowledgeEnabled(note?.knowledge_enabled ?? true);
    setDirty(false);
    setEditorRevision((value) => value + 1);
    if (editorRef.current) {
      editorRef.current.innerHTML = toDisplayAssetUrls(note?.content_html ?? "");
    }
  };

  const saveCurrent = async (silent = false): Promise<boolean> => {
    while (savingRef.current) {
      await new Promise<void>((resolve) => {
        saveWaitersRef.current.push(resolve);
      });
    }
    const snapshot = activeRef.current;
    if (!snapshot.id) return true;
    savingRef.current = true;
    setSaving(true);
    try {
      const tags = snapshot.tagsText
        .split(/[,，]/)
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 12);
      const saved = await api.updateNote(snapshot.id, {
        title: snapshot.title.trim() || "未命名笔记",
        content_html: snapshot.contentHtml,
        tags,
        pinned: snapshot.pinned,
        knowledge_enabled: snapshot.knowledgeEnabled,
      });
      setNotes((current) => current.map((note) => note.id === saved.id ? saved : note));
      const latest = activeRef.current;
      if (
        latest.id === snapshot.id
        && latest.title === snapshot.title
        && latest.contentHtml === snapshot.contentHtml
        && latest.tagsText === snapshot.tagsText
        && latest.pinned === snapshot.pinned
        && latest.knowledgeEnabled === snapshot.knowledgeEnabled
      ) {
        setDirty(false);
      }
      if (!silent) showMessage("笔记已保存");
      onNotesChanged?.();
      if (saved.knowledge_enabled) {
        window.setTimeout(() => void refreshListOnly(), 2200);
      }
      if (mode === "knowledge") void loadKnowledgeOverview();
      return true;
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "保存失败，请稍后重试");
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
      const waiters = saveWaitersRef.current.splice(0);
      waiters.forEach((resolve) => resolve());
    }
  };
  const saveCurrentRef = useRef(saveCurrent);
  saveCurrentRef.current = saveCurrent;
  const applyNoteToEditorRef = useRef(applyNoteToEditor);
  applyNoteToEditorRef.current = applyNoteToEditor;

  const loadNotes = async (preferredId?: string | null, background = false) => {
    if (!background) setLoading(true);
    try {
      const result = await api.notes();
      setNotes(result);
      const wanted = preferredId || initialNoteId || activeRef.current.id;
      const next = result.find((note) => note.id === wanted) ?? result[0] ?? null;
      if (!dirtyRef.current || activeRef.current.id !== next?.id) {
        applyNoteToEditor(next);
      }
    } catch (error) {
      if (background && cacheRef.current) {
        showMessage("网络不可用，已显示本地缓存");
      } else {
        showMessage(error instanceof Error ? error.message : "加载笔记失败");
      }
    } finally {
      setLoading(false);
    }
  };

  const loadKnowledgeOverview = async () => {
    try {
      setKnowledgeOverview(await api.knowledgeOverview());
    } catch (error) {
      if (cacheRef.current?.knowledgeOverview) {
        showMessage("网络不可用，已显示缓存知识库");
      } else {
        showMessage(error instanceof Error ? error.message : "加载知识库失败");
      }
    }
  };

  const refreshListOnly = async () => {
    try {
      setNotes(await api.notes());
    } catch {
      // Keep the current list if a background refresh is temporarily unavailable.
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const cached = await loadNotesCache(accountId);
      if (cancelled) return;
      const initialCache = cached ?? createEmptyNotesCache();
      cacheRef.current = initialCache;
      cacheReadyRef.current = true;
      if (cached) {
        setNotes(cached.notes);
        setMode(cached.mode);
        setKnowledgeOverview(cached.knowledgeOverview);
        setKnowledgeQuery(cached.knowledgeQuery);
        setKnowledgeHits(cached.knowledgeHits);
        const wanted = initialNoteId || cached.selectedNoteId;
        const next = cached.notes.find((note) => note.id === wanted)
          ?? cached.notes[0]
          ?? null;
        applyNoteToEditor(next);
        setLoading(false);
      }
      setCacheReady(true);
      await loadNotes(initialNoteId || cached?.selectedNoteId || null, Boolean(cached));
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  useEffect(() => {
    if (!cacheReady) return;
    persistCache({ notes });
  }, [cacheReady, notes, persistCache]);

  useEffect(() => {
    if (!cacheReady) return;
    persistCache({ selectedNoteId: selectedId, mode });
  }, [cacheReady, mode, persistCache, selectedId]);

  useEffect(() => {
    if (!cacheReady) return;
    persistCache({ knowledgeOverview });
  }, [cacheReady, knowledgeOverview, persistCache]);

  useEffect(() => {
    if (refreshToken > 0) {
      void (async () => {
        if (dirty) await saveCurrent(true);
        await loadNotes(activeRef.current.id ?? initialNoteId);
        if (mode === "knowledge") await loadKnowledgeOverview();
      })();
    }
  }, [refreshToken]);

  useEffect(() => () => {
    void (async () => {
      while (savingRef.current) {
        await new Promise<void>((resolve) => {
          saveWaitersRef.current.push(resolve);
        });
      }
      const snapshot = activeRef.current;
      if (!snapshot.id || !dirtyRef.current) return;
      const tags = snapshot.tagsText
        .split(/[,，]/)
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 12);
      await api.updateNote(snapshot.id, {
        title: snapshot.title.trim() || "未命名笔记",
        content_html: snapshot.contentHtml,
        tags,
        pinned: snapshot.pinned,
        knowledge_enabled: snapshot.knowledgeEnabled,
      }).catch(() => undefined);
    })();
  }, []);

  useEffect(() => {
    if (!initialNoteId || handledInitialNoteRef.current === initialNoteId) return;
    const target = notes.find((note) => note.id === initialNoteId);
    if (!target) return;
    handledInitialNoteRef.current = initialNoteId;
    if (selectedId !== initialNoteId) void selectNote(target);
  }, [initialNoteId, notes]);

  useEffect(() => {
    if (!dirty || !selectedId) return undefined;
    const timer = window.setTimeout(() => void saveCurrent(true), 1400);
    return () => window.clearTimeout(timer);
  }, [dirty, selectedId, title, contentHtml, tagsText, pinned, knowledgeEnabled]);

  useEffect(() => {
    if (!editorRef.current) return;
    editorRef.current.innerHTML = toDisplayAssetUrls(contentHtml || "");
  }, [editorRevision]);

  useEffect(() => {
    if (!selectedId) {
      onActiveNoteChange?.(mode === "knowledge"
        ? {
            id: "",
            title: "个人知识库",
            plainText: "",
            mode: "knowledge",
          }
        : null);
      return;
    }
    onActiveNoteChange?.({
      id: selectedId,
      title: title || "未命名笔记",
      plainText: (editorRef.current?.innerText ?? selectedNote?.plain_text ?? "").slice(0, 8000),
      mode,
    });
  }, [selectedId, title, contentHtml, mode]);

  useEffect(() => {
    if (!aiBridgeRef) return undefined;
    const bridge: NotesPageAiBridge = {
      flush: async () => {
        if (!activeRef.current.id || !dirtyRef.current) return true;
        return saveCurrentRef.current(true);
      },
      applyNote: (note) => {
        setNotes((current) => current.map((item) => item.id === note.id ? note : item));
        if (activeRef.current.id === note.id) {
          applyNoteToEditorRef.current(note);
        }
      },
    };
    aiBridgeRef.current = bridge;
    return () => {
      if (aiBridgeRef.current === bridge) aiBridgeRef.current = null;
    };
  }, [aiBridgeRef]);

  useEffect(() => {
    if (mode === "knowledge") void loadKnowledgeOverview();
  }, [mode]);

  const selectNote = async (note: NoteItem) => {
    if (dirty) await saveCurrent(true);
    applyNoteToEditor(note);
    setRevisionsOpen(false);
    setMode("notes");
  };

  const createNewNote = async () => {
    if (dirty) await saveCurrent(true);
    try {
      const created = await api.createNote({
        title: "未命名笔记",
        content_html: "<p><br></p>",
        knowledge_enabled: true,
      });
      setNotes((current) => [created, ...current]);
      applyNoteToEditor(created);
      setMode("notes");
      onNotesChanged?.();
      window.setTimeout(() => editorRef.current?.focus(), 0);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "新建笔记失败");
    }
  };

  const deleteSelected = async () => {
    if (!selectedId) return;
    if (!window.confirm("确定删除这篇笔记吗？删除后知识库中的对应内容也会移除。")) return;
    try {
      await api.deleteNote(selectedId);
      const remaining = notes.filter((note) => note.id !== selectedId);
      setNotes(remaining);
      applyNoteToEditor(remaining[0] ?? null);
      onNotesChanged?.();
      showMessage("笔记已删除");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "删除失败");
    }
  };

  const syncEditorHtml = () => {
    if (!editorRef.current) return;
    setContentHtml(toStoredAssetUrls(editorRef.current.innerHTML));
    setDirty(true);
  };

  const runEditorCommand = (command: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    syncEditorHtml();
  };

  const insertLink = () => {
    const href = window.prompt("请输入链接地址（https://...）");
    if (!href) return;
    if (!/^https?:\/\//i.test(href.trim())) {
      showMessage("仅支持 http 或 https 链接");
      return;
    }
    runEditorCommand("createLink", href.trim());
  };

  const uploadImage = async (file: File | undefined) => {
    if (!file) return;
    setUploadingImage(true);
    try {
      const asset = await api.uploadNoteAsset(file);
      const displayUrl = `${API_BASE.replace(/\/+$/, "")}${asset.url}`;
      editorRef.current?.focus();
      const selection = window.getSelection();
      if (savedRangeRef.current && selection && editorRef.current?.contains(savedRangeRef.current.commonAncestorContainer)) {
        selection.removeAllRanges();
        selection.addRange(savedRangeRef.current);
      }
      savedRangeRef.current = null;
      const inserted = document.execCommand("insertImage", false, displayUrl);
      if (!inserted && editorRef.current) {
        editorRef.current.insertAdjacentHTML("beforeend", `<p><img src="${displayUrl}" alt="${asset.file_name}"></p>`);
      }
      syncEditorHtml();
      showMessage("图片已插入");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "图片上传失败");
    } finally {
      setUploadingImage(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
    }
  };

  const openRevisions = async () => {
    if (!selectedId) return;
    if (dirty) await saveCurrent(true);
    try {
      setRevisions(await api.noteRevisions(selectedId));
      setRevisionsOpen(true);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "加载历史版本失败");
    }
  };

  const restoreRevision = async (revision: NoteRevision) => {
    if (!selectedId) return;
    try {
      const restored = await api.restoreNoteRevision(selectedId, revision.id);
      setNotes((current) => current.map((note) => note.id === restored.id ? restored : note));
      applyNoteToEditor(restored);
      setRevisionsOpen(false);
      onNotesChanged?.();
      showMessage("已恢复历史版本");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "恢复失败");
    }
  };

  const rebuildKnowledge = async () => {
    if (!selectedId || !knowledgeEnabled) return;
    if (dirty) await saveCurrent(true);
    try {
      const rebuilt = await api.rebuildNoteKnowledge(selectedId);
      setNotes((current) => current.map((note) => note.id === rebuilt.id ? rebuilt : note));
      onNotesChanged?.();
      showMessage("已重新索引并提交 AI 提炼");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "重建知识索引失败");
    }
  };

  const searchKnowledgeBase = async (queryOverride?: string) => {
    const query = (queryOverride ?? knowledgeQuery).trim();
    if (!query) {
      setKnowledgeHits([]);
      persistCache({ knowledgeQuery: "", knowledgeHits: [] });
      return;
    }
    setKnowledgeSearching(true);
    try {
      const result = await api.searchKnowledge(query);
      setKnowledgeHits(result.hits);
      persistCache({ knowledgeQuery: query, knowledgeHits: result.hits });
    } catch {
      const cachedQuery = cacheRef.current?.knowledgeQuery.trim();
      const cachedHits = cachedQuery === query && cacheRef.current?.knowledgeHits.length
        ? cacheRef.current.knowledgeHits
        : searchCachedNotes(notes, query);
      setKnowledgeHits(cachedHits);
      persistCache({ knowledgeQuery: query, knowledgeHits: cachedHits });
      showMessage(cachedHits.length
        ? "网络不可用，已显示本地缓存检索结果"
        : "网络不可用，本地缓存中没有匹配内容");
    } finally {
      setKnowledgeSearching(false);
    }
  };

  const clearKnowledgeResults = () => {
    setKnowledgeHits([]);
    persistCache({ knowledgeQuery: "", knowledgeHits: [] });
  };

  const askAi = (prompt?: string, autoSend = Boolean(prompt)) => {
    onOpenAi?.(prompt, autoSend);
  };

  const openImagePicker = () => {
    const selection = window.getSelection();
    if (selection?.rangeCount && editorRef.current?.contains(selection.anchorNode)) {
      savedRangeRef.current = selection.getRangeAt(0).cloneRange();
    } else {
      savedRangeRef.current = null;
    }
    imageInputRef.current?.click();
  };

  const activePrompt = () => {
    if (!selectedId) return "";
    return `请基于当前笔记《${title || "未命名笔记"}》（note_id: ${selectedId}）`;
  };

  return (
    <section className="notes-workspace">
      <div className="notes-topbar">
        <div className="notes-mode-switch" role="tablist" aria-label="笔记与知识库">
          <button className={mode === "notes" ? "active" : ""} onClick={() => setMode("notes")}>
            <FileText size={16} /> 全部笔记
          </button>
          <button className={mode === "knowledge" ? "active" : ""} onClick={() => setMode("knowledge")}>
            <BookOpen size={16} /> 个人知识库
          </button>
        </div>
        <div className="notes-top-actions">
          {message && <span className="notes-message">{message}</span>}
          <button className="notes-ai-button" onClick={() => askAi()}>
            <Sparkles size={16} /> 问 AI
          </button>
          <button className="notes-new-button" onClick={() => void createNewNote()}>
            <FilePlus2 size={16} /> 新建笔记
          </button>
        </div>
      </div>

      {mode === "notes" ? (
        <div className="notes-layout">
          <aside className="notes-list-panel">
            <label className="notes-search">
              <Search size={15} />
              <input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="搜索笔记"
              />
            </label>
            <div className="notes-list-scroll">
              {loading ? (
                <div className="notes-empty"><Loader2 className="spin" size={18} /> 正在加载笔记</div>
              ) : visibleNotes.length === 0 ? (
                <div className="notes-empty">
                  <FileText size={24} />
                  <span>{searchQuery ? "没有匹配的笔记" : "还没有笔记，点击右上角新建"}</span>
                </div>
              ) : visibleNotes.map((note) => (
                <button
                  key={note.id}
                  className={`notes-list-item ${note.id === selectedId ? "active" : ""}`}
                  onClick={() => void selectNote(note)}
                >
                  <div className="notes-list-title">
                    {note.pinned && <Pin size={13} />}
                    <strong>{note.title || "未命名笔记"}</strong>
                  </div>
                  <p>{note.plain_text.slice(0, 72) || "空白笔记"}</p>
                  <div className="notes-list-meta">
                    <span>{formatNoteTime(note.updated_at)}</span>
                    <span className={`knowledge-dot ${note.knowledge_status}`}>
                      {knowledgeStatusLabel(note.knowledge_status)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </aside>

          <main className="note-editor-panel">
            {selectedId ? (
              <>
                <div className="note-editor-header">
                  <input
                    className="note-title-input"
                    value={title}
                    disabled={aiBusy}
                    onChange={(event) => {
                      setTitle(event.target.value);
                      setDirty(true);
                    }}
                    placeholder="笔记标题"
                  />
                  <div className="note-editor-status">
                    {aiBusy ? <><Loader2 className="spin" size={14} /> AI 正在修改</> : saving ? <><Loader2 className="spin" size={14} /> 保存中</> : dirty ? <><Clock3 size={14} /> 待保存</> : <><Check size={14} /> 已保存</>}
                  </div>
                </div>

                <div className="note-editor-tools">
                  <div className="note-format-tools" aria-label="富文本工具栏">
                    <button title="加粗" disabled={aiBusy} onClick={() => runEditorCommand("bold")}><Bold size={16} /></button>
                    <button title="斜体" disabled={aiBusy} onClick={() => runEditorCommand("italic")}><Italic size={16} /></button>
                    <button title="二级标题" disabled={aiBusy} onClick={() => runEditorCommand("formatBlock", "h2")}><Heading2 size={17} /></button>
                    <button title="无序列表" disabled={aiBusy} onClick={() => runEditorCommand("insertUnorderedList")}><List size={17} /></button>
                    <button title="有序列表" disabled={aiBusy} onClick={() => runEditorCommand("insertOrderedList")}><ListOrdered size={17} /></button>
                    <button title="引用" disabled={aiBusy} onClick={() => runEditorCommand("formatBlock", "blockquote")}><Quote size={16} /></button>
                    <button title="代码块" disabled={aiBusy} onClick={() => runEditorCommand("formatBlock", "pre")}><Code2 size={16} /></button>
                    <button title="插入链接" disabled={aiBusy} onClick={insertLink}><Link2 size={16} /></button>
                    <button title="插入图片" onClick={openImagePicker} disabled={aiBusy || uploadingImage}>
                      {uploadingImage ? <Loader2 className="spin" size={16} /> : <ImagePlus size={16} />}
                    </button>
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={(event) => void uploadImage(event.target.files?.[0])}
                    />
                  </div>
                  <div className="note-ai-tools">
                    <button disabled={aiBusy} onClick={() => askAi(`${activePrompt()}，润色语言并保持原意，直接更新这篇笔记。`)}><Bot size={15} /> 润色</button>
                    <button disabled={aiBusy} onClick={() => askAi(`${activePrompt()}，总结核心要点并直接追加到这篇笔记。`)}><Sparkles size={15} /> 总结</button>
                    <button disabled={aiBusy} onClick={() => askAi(`${activePrompt()}，提取其中的待办事项并创建事件。`)}><Check size={15} /> 提取待办</button>
                  </div>
                </div>

                <div
                  ref={editorRef}
                  className={`note-rich-editor ${aiBusy ? "is-ai-busy" : ""}`}
                  contentEditable={!aiBusy}
                  suppressContentEditableWarning
                  onInput={syncEditorHtml}
                  data-placeholder="开始记录想法、资料或会议内容…"
                />

                <div className="note-editor-footer">
                  <label className="note-tags-input">
                    <span>标签</span>
                    <input
                      value={tagsText}
                      disabled={aiBusy}
                      onChange={(event) => {
                        setTagsText(event.target.value);
                        setDirty(true);
                      }}
                      placeholder="工作，灵感，阅读（逗号分隔）"
                    />
                  </label>
                  <button
                    className={pinned ? "note-footer-toggle active" : "note-footer-toggle"}
                    disabled={aiBusy}
                    onClick={() => {
                      setPinned((value) => !value);
                      setDirty(true);
                    }}
                  >
                    {pinned ? <PinOff size={15} /> : <Pin size={15} />} {pinned ? "取消置顶" : "置顶"}
                  </button>
                  <button
                    className={knowledgeEnabled ? "note-footer-toggle active" : "note-footer-toggle"}
                    disabled={aiBusy}
                    onClick={() => {
                      setKnowledgeEnabled((value) => !value);
                      setDirty(true);
                    }}
                  >
                    <BookOpen size={15} /> {knowledgeEnabled ? "已加入知识库" : "加入知识库"}
                  </button>
                  {knowledgeEnabled && (
                    <button className="note-footer-toggle" onClick={() => void rebuildKnowledge()}>
                      <RefreshCw size={15} /> 重建知识
                    </button>
                  )}
                  <button className="note-footer-toggle" onClick={() => void openRevisions()}>
                    <ArchiveRestore size={15} /> 历史版本
                  </button>
                  <button className="note-footer-toggle danger" disabled={aiBusy} onClick={() => void deleteSelected()}>
                    <Trash2 size={15} /> 删除
                  </button>
                  <button className="note-save-button" onClick={() => void saveCurrent(false)} disabled={saving || aiBusy}>
                    {saving ? <Loader2 className="spin" size={15} /> : <Check size={15} />} 保存
                  </button>
                </div>
              </>
            ) : (
              <div className="notes-empty large">
                <FileText size={36} />
                <strong>选择或新建一篇笔记</strong>
                <span>支持富文本、图片、AI 修改和个人知识库自动收录。</span>
              </div>
            )}
          </main>
        </div>
      ) : (
        <div className="knowledge-panel">
          <div className="knowledge-stats">
            <div><strong>{knowledgeOverview?.note_count ?? 0}</strong><span>已收录笔记</span></div>
            <div><strong>{knowledgeOverview?.chunk_count ?? 0}</strong><span>知识块</span></div>
            <div><strong>{knowledgeOverview?.topic_count ?? 0}</strong><span>主题</span></div>
          </div>

          <div className="knowledge-search-row">
            <Search size={18} />
            <input
              value={knowledgeQuery}
              onChange={(event) => setKnowledgeQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void searchKnowledgeBase();
              }}
              placeholder="搜索你的知识库，例如：项目复盘的关键结论"
            />
            <button onClick={() => void searchKnowledgeBase()} disabled={knowledgeSearching}>
              {knowledgeSearching ? <Loader2 className="spin" size={16} /> : <Search size={16} />} 检索
            </button>
            <button
              className="knowledge-ask-button"
              onClick={() => {
                const query = knowledgeQuery.trim();
                askAi(query ? `请基于我的个人知识库分析：${query}` : undefined, false);
              }}
            >
              <Bot size={16} /> 基于知识库提问
            </button>
          </div>

          {knowledgeHits.length > 0 && (
            <div className="knowledge-results">
              <div className="knowledge-section-heading">
                <h3>检索结果</h3>
                <button onClick={clearKnowledgeResults}><X size={15} /> 清除</button>
              </div>
              {knowledgeHits.map((hit, index) => (
                <button
                  className="knowledge-hit"
                  key={`${hit.note_id}-${index}`}
                  onClick={() => {
                    const note = notes.find((item) => item.id === hit.note_id);
                    if (note) void selectNote(note);
                  }}
                >
                  <div><strong>{hit.note_title}</strong><span>{hit.heading_path || "正文"}</span></div>
                  <p>{hit.snippet}</p>
                </button>
              ))}
            </div>
          )}

          <div className="knowledge-topics">
            <div className="knowledge-section-heading">
              <h3>主题分布</h3>
              <button onClick={() => void loadKnowledgeOverview()}><RefreshCw size={15} /> 刷新</button>
            </div>
            <div className="knowledge-topic-cloud">
              {(knowledgeOverview?.topics ?? []).length ? knowledgeOverview?.topics.map((topic) => (
                <button key={topic.name} onClick={() => {
                  setKnowledgeQuery(topic.name);
                  void searchKnowledgeBase(topic.name);
                }}>
                  {topic.name}<span>{topic.count}</span>
                </button>
              )) : <span className="knowledge-empty-text">保存并收录笔记后，这里会自动生成主题。</span>}
            </div>
          </div>

          <div className="knowledge-cards">
            {(knowledgeOverview?.cards ?? []).map((card: KnowledgeCard) => (
              <button
                className="knowledge-card"
                key={card.id}
                onClick={() => {
                  const note = notes.find((item) => item.id === card.note_id);
                  if (note) void selectNote(note);
                }}
              >
                <div className="knowledge-card-head">
                  <strong>{card.note_title}</strong>
                  <span className={card.status}>{knowledgeStatusLabel(card.status)}</span>
                </div>
                <p>{card.summary || "等待生成摘要"}</p>
                <div className="knowledge-card-tags">
                  {card.topics.map((topic) => <span key={topic}>{topic}</span>)}
                </div>
                <small>{formatNoteTime(card.updated_at)}</small>
              </button>
            ))}
          </div>
        </div>
      )}

      {revisionsOpen && (
        <div className="note-revisions-layer" onClick={() => setRevisionsOpen(false)}>
          <aside className="note-revisions-panel" onClick={(event) => event.stopPropagation()}>
            <div className="note-revisions-head">
              <div>
                <strong>历史版本</strong>
                <span>每次手动、AI 修改或恢复前都会自动保留快照</span>
              </div>
              <button onClick={() => setRevisionsOpen(false)}><X size={18} /></button>
            </div>
            <div className="note-revisions-list">
              {revisions.length === 0 ? (
                <div className="notes-empty">还没有历史版本</div>
              ) : revisions.map((revision) => (
                <article key={revision.id}>
                  <div>
                    <strong>{revision.title || "未命名笔记"}</strong>
                    <span>{revision.source === "ai" ? "AI 修改前" : revision.source === "before_restore" ? "恢复前" : "手动修改前"} · {formatNoteTime(revision.created_at)}</span>
                  </div>
                  <p>{revision.plain_text.slice(0, 160) || "空白内容"}</p>
                  <button onClick={() => void restoreRevision(revision)}>
                    <ArchiveRestore size={15} /> 恢复此版本
                  </button>
                </article>
              ))}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
