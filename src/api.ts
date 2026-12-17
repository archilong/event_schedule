import type { AppUpdateInfo, AuthResponse, AuthUser, ButlerChatResponse, ButlerConversation, ButlerMessage, Draft, EventItem, ExtractResponse, KnowledgeOverview, KnowledgeSearchResult, ModelProfile, NoteAsset, NoteItem, NoteRevision, PageAssistantStreamEvent, PageAssistantTask, Source, Stats, Tag } from "./types";

const rawApiBase = import.meta.env.VITE_API_BASE || (import.meta.env.DEV ? "http://127.0.0.1:8000" : window.location.origin);
export const API_BASE = rawApiBase.replace(/\/+$/, "");
const DEFAULT_TIMEOUT_MS = 12_000;
const UPLOAD_TIMEOUT_MS = 120_000;
export const API_REQUEST_ACTIVITY_EVENT = "event-schedule-api-request-activity";

let requestSequence = 0;

let authToken = window.localStorage.getItem("event_schedule_token") ?? "";
const authUserKey = "event_schedule_auth_user";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function hasApiToken() {
  return Boolean(authToken);
}

export function getApiToken() {
  return authToken;
}

export function getStoredAuthUser(): AuthUser | null {
  try {
    const raw = window.localStorage.getItem(authUserKey);
    if (!raw) return null;
    const user = JSON.parse(raw) as AuthUser;
    return user.id && user.username ? user : null;
  } catch {
    return null;
  }
}

export function setStoredAuthUser(user: AuthUser) {
  window.localStorage.setItem(authUserKey, JSON.stringify(user));
}

export function isAuthError(error: unknown) {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}

export function setApiToken(token: string, user?: AuthUser | null) {
  authToken = token;
  if (token) {
    window.localStorage.setItem("event_schedule_token", token);
    if (user) {
      setStoredAuthUser(user);
    }
  } else {
    window.localStorage.removeItem("event_schedule_token");
    window.localStorage.removeItem(authUserKey);
  }
}

type RequestOptions = RequestInit & {
  timeoutMs?: number;
  retries?: number;
};

async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, retries, ...requestInit } = init ?? {};
  const retryLimit = retries ?? (isRetryableMethod(requestInit.method) ? 1 : 0);
  const requestId = nextRequestId();
  let lastError: unknown;
  notifyRequestActivity(requestId, true);
  try {
    for (let attempt = 0; attempt <= retryLimit; attempt += 1) {
      try {
        return await requestOnce<T>(path, requestInit, timeoutMs);
      } catch (error) {
        lastError = error;
        if (error instanceof ApiError && error.status > 0) throw error;
        if (attempt >= retryLimit) break;
        await wait(350 * (attempt + 1));
      }
    }
    throw lastError instanceof Error ? lastError : new ApiError(0, "网络请求失败");
  } finally {
    notifyRequestActivity(requestId, false);
  }
}

async function requestOnce<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch (error) {
    throw new ApiError(0, error instanceof DOMException && error.name === "AbortError" ? "请求超时，请稍后重试" : "无法连接服务器，请检查网络");
  } finally {
    window.clearTimeout(timer);
  }
  if (!response.ok) {
    const body = await response.text();
    throw new ApiError(response.status, parseApiErrorMessage(body, response.statusText));
  }
  return response.json() as Promise<T>;
}

function parseApiErrorMessage(body: string, fallback: string) {
  if (!body) return fallback;
  try {
    const payload = JSON.parse(body) as { detail?: unknown; message?: unknown };
    if (typeof payload.detail === "string" && payload.detail.trim()) return payload.detail;
    if (typeof payload.message === "string" && payload.message.trim()) return payload.message;
  } catch {
    // Non-JSON server and proxy errors are already suitable for display.
  }
  return body;
}

async function fetchWithTimeout(path: string, init: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS, retries?: number): Promise<Response> {
  const retryLimit = retries ?? (isRetryableMethod(init.method) ? 1 : 0);
  const requestId = nextRequestId();
  let lastError: unknown;
  notifyRequestActivity(requestId, true);
  try {
    for (let attempt = 0; attempt <= retryLimit; attempt += 1) {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await fetch(`${API_BASE}${path}`, {
          ...init,
          signal: controller.signal,
        });
      } catch (error) {
        lastError = error;
        if (attempt >= retryLimit) break;
        await wait(350 * (attempt + 1));
      } finally {
        window.clearTimeout(timer);
      }
    }
    throw new ApiError(0, lastError instanceof DOMException && lastError.name === "AbortError" ? "请求超时，请稍后重试" : "无法连接服务器，请检查网络");
  } finally {
    notifyRequestActivity(requestId, false);
  }
}

function wait(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}

function isRetryableMethod(method?: string) {
  const normalized = (method ?? "GET").toUpperCase();
  return normalized === "GET" || normalized === "HEAD" || normalized === "OPTIONS";
}

function nextRequestId() {
  requestSequence += 1;
  return requestSequence;
}

function notifyRequestActivity(id: number, active: boolean) {
  window.dispatchEvent(new CustomEvent(API_REQUEST_ACTIVITY_EVENT, { detail: { id, active } }));
}

export const api = {
  login: (payload: { username: string; password: string }) =>
    request<AuthResponse>("/auth/login", { method: "POST", body: JSON.stringify(payload) }),
  register: (payload: { username: string; password: string }) =>
    request<AuthResponse>("/auth/register", { method: "POST", body: JSON.stringify(payload) }),
  me: () => request<AuthUser>("/auth/me"),
  bootstrap: () => request<{ events: EventItem[]; tags: Tag[]; models: ModelProfile[]; stats: Stats }>("/bootstrap"),
  logout: () => request<{ status: string }>("/auth/logout", { method: "POST" }),
  changePassword: (payload: { current_password: string; new_password: string }) =>
    request<{ status: string }>("/auth/password", { method: "POST", body: JSON.stringify(payload) }),
  preferences: () => request<{ knowledge_auto_refine: boolean }>("/settings/preferences"),
  updatePreferences: (payload: { knowledge_auto_refine: boolean }) =>
    request<{ knowledge_auto_refine: boolean }>("/settings/preferences", { method: "PATCH", body: JSON.stringify(payload) }),
  appUpdate: (currentVersion: string, currentVersionCode: number) =>
    request<AppUpdateInfo>(`/app/update?current_version=${encodeURIComponent(currentVersion)}&current_version_code=${currentVersionCode}`),
  tags: () => request<Tag[]>("/tags"),
  createTag: (payload: { name: string; color: string; parent_id?: string | null }) =>
    request<Tag>("/tags", { method: "POST", body: JSON.stringify(payload) }),
  updateTag: (id: string, payload: Partial<{ name: string; color: string; parent_id: string | null }>) =>
    request<Tag>(`/tags/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteTag: (id: string) => request<{ status: string }>(`/tags/${id}`, { method: "DELETE" }),

  events: (params = "") => request<EventItem[]>(`/events${params}`),
  createEvent: (payload: Record<string, unknown>) =>
    request<EventItem>("/events", { method: "POST", body: JSON.stringify(payload) }),
  createEventsFromDrafts: (payload: { source_id?: string | null; drafts: Draft[] }) =>
    request<EventItem[]>("/events/from-drafts", { method: "POST", body: JSON.stringify(payload) }),
  updateEvent: (id: string, payload: Record<string, unknown>) =>
    request<EventItem>(`/events/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteEvent: (id: string) => request<{ status: string }>(`/events/${id}`, { method: "DELETE" }),
  restoreEvent: (id: string) => request<EventItem>(`/events/${id}/restore`, { method: "POST" }),
  permanentlyDeleteEvent: (id: string) => request<{ status: string }>(`/events/${id}/permanent`, { method: "DELETE" }),
  stats: () => request<Stats>("/stats"),
  createPageAssistantTask: (payload: {
    view: string;
    page_kind?: string | null;
    resource_id?: string | null;
    page_label?: string;
    visible_event_ids?: string[];
    scope_to_visible_events?: boolean;
  }) => request<PageAssistantTask>("/page-assistant/tasks", {
    method: "POST",
    body: JSON.stringify(payload),
  }),
  deletePageAssistantTask: (taskId: string) => request<{ status: string }>(
    `/page-assistant/tasks/${encodeURIComponent(taskId)}`,
    { method: "DELETE" },
  ),
  streamPageAssistantMessage: async (
    taskId: string,
    content: string,
    modelProfileId: string | undefined,
    onEvent: (event: PageAssistantStreamEvent) => void,
    signal?: AbortSignal,
  ) => {
    const response = await fetch(
      `${API_BASE}/page-assistant/tasks/${encodeURIComponent(taskId)}/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          content,
          model_profile_id: modelProfileId || null,
        }),
        signal,
      },
    );
    if (!response.ok) {
      const body = await response.text();
      throw new ApiError(response.status, parseApiErrorMessage(body, response.statusText));
    }
    if (!response.body) {
      throw new ApiError(0, "服务器未返回可读取的任务流");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const emitLines = (flush = false) => {
      const lines = buffer.split("\n");
      buffer = flush ? "" : lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          onEvent(JSON.parse(trimmed) as PageAssistantStreamEvent);
        } catch {
          throw new ApiError(0, "页面助手返回了无法解析的任务状态");
        }
      }
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      emitLines();
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      buffer += "\n";
      emitLines(true);
    }
  },
  butlerSuggestions: () => request<{ questions: string[] }>("/event-butler/suggestions"),
  butlerConversations: () => request<ButlerConversation[]>("/event-butler/conversations"),
  createButlerConversation: (title = "新对话") => request<ButlerConversation>("/event-butler/conversations", {
    method: "POST",
    body: JSON.stringify({ title }),
  }),
  butlerMessages: (conversationId: string) => request<ButlerMessage[]>(`/event-butler/conversations/${encodeURIComponent(conversationId)}/messages`),
  sendButlerMessage: (
    conversationId: string,
    content: string,
    modelProfileId?: string,
    pageContext?: Record<string, unknown>,
    activeNoteId?: string | null,
  ) => request<ButlerChatResponse>(
    `/event-butler/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        content,
        model_profile_id: modelProfileId || null,
        page_context: pageContext || null,
        active_note_id: activeNoteId || null,
      }),
      timeoutMs: 120_000,
    },
  ),
  sendButlerMessageWithFiles: async (
    conversationId: string,
    content: string,
    files: File[],
    modelProfileId?: string,
    pageContext?: Record<string, unknown>,
  ): Promise<ButlerChatResponse> => {
    const form = new FormData();
    form.append("content", content);
    if (modelProfileId) form.append("model_profile_id", modelProfileId);
    if (pageContext) form.append("page_context", JSON.stringify(pageContext));
    for (const file of files) {
      form.append("files", file);
    }
    const response = await fetchWithTimeout(
      `/event-butler/conversations/${encodeURIComponent(conversationId)}/messages/upload`,
      {
        method: "POST",
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        body: form,
      },
      UPLOAD_TIMEOUT_MS,
      0,
    );
    if (!response.ok) {
      const body = await response.text();
      throw new ApiError(response.status, parseApiErrorMessage(body, response.statusText));
    }
    return response.json() as Promise<ButlerChatResponse>;
  },
  deleteButlerConversation: (conversationId: string) => request<{ status: string }>(`/event-butler/conversations/${encodeURIComponent(conversationId)}`, { method: "DELETE" }),
  notes: (q = "") => request<NoteItem[]>(`/notes${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  createNote: (payload: Partial<Pick<NoteItem, "title" | "content_html" | "plain_text" | "tags" | "linked_event_id" | "pinned" | "knowledge_enabled">>) =>
    request<NoteItem>("/notes", { method: "POST", body: JSON.stringify(payload) }),
  updateNote: (id: string, payload: Partial<Pick<NoteItem, "title" | "content_html" | "plain_text" | "tags" | "linked_event_id" | "pinned" | "knowledge_enabled">> & { source?: string }) =>
    request<NoteItem>(`/notes/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(payload), timeoutMs: 30_000 }),
  deleteNote: (id: string) => request<{ status: string }>(`/notes/${encodeURIComponent(id)}`, { method: "DELETE" }),
  noteRevisions: (id: string) => request<NoteRevision[]>(`/notes/${encodeURIComponent(id)}/revisions`),
  restoreNoteRevision: (noteId: string, revisionId: string) =>
    request<NoteItem>(`/notes/${encodeURIComponent(noteId)}/revisions/${encodeURIComponent(revisionId)}/restore`, { method: "POST" }),
  uploadNoteAsset: async (file: File): Promise<NoteAsset> => {
    const form = new FormData();
    form.append("file", file);
    const response = await fetchWithTimeout(
      "/notes/assets",
      {
        method: "POST",
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        body: form,
      },
      UPLOAD_TIMEOUT_MS,
      0,
    );
    if (!response.ok) {
      throw new ApiError(response.status, parseApiErrorMessage(await response.text(), response.statusText));
    }
    return response.json() as Promise<NoteAsset>;
  },
  knowledgeOverview: () => request<KnowledgeOverview>("/knowledge/overview"),
  searchKnowledge: (q: string, limit = 12) =>
    request<KnowledgeSearchResult>(`/knowledge/search?q=${encodeURIComponent(q)}&limit=${limit}`),
  rebuildNoteKnowledge: (id: string) =>
    request<NoteItem>(`/notes/${encodeURIComponent(id)}/knowledge/rebuild`, { method: "POST", timeoutMs: 30_000 }),
  source: (id: string) => request<Source>(`/sources/${id}`),
  sourceFile: async (id: string) => {
    const response = await fetchWithTimeout(`/sources/${id}/file`, {
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
    }, DEFAULT_TIMEOUT_MS, 1);
    if (!response.ok) {
      throw new ApiError(response.status, await response.text() || response.statusText);
    }
    return response.blob();
  },

  models: () => request<ModelProfile[]>("/models"),
  updateModel: (id: string, payload: Record<string, unknown>) =>
    request<ModelProfile>(`/models/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  createModel: (payload: Record<string, unknown>) =>
    request<ModelProfile>("/models", { method: "POST", body: JSON.stringify(payload) }),
  testModel: (id: string) => request<{ ok: boolean; drafts: unknown[]; warnings: string[] }>(`/models/${id}/test`, { method: "POST" }),

  extractText: (payload: Record<string, unknown>) =>
    request<ExtractResponse>("/extract/text", { method: "POST", body: JSON.stringify(payload) }),
  extractDocument: async (file: File, createEvents = false, modelProfileId?: string) => {
    const form = new FormData();
    form.append("file", file);
    const params = new URLSearchParams();
    params.set("create_events", String(createEvents));
    if (modelProfileId) params.set("model_profile_id", modelProfileId);
    const response = await fetchWithTimeout(`/extract/document?${params.toString()}`, {
      method: "POST",
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      body: form,
    }, UPLOAD_TIMEOUT_MS, 0);
    if (!response.ok) {
      throw new ApiError(response.status, await response.text() || response.statusText);
    }
    return response.json() as Promise<ExtractResponse>;
  },
  extractImage: async (file: File, createEvents = false, modelProfileId?: string) => {
    const form = new FormData();
    form.append("file", file);
    const params = new URLSearchParams();
    params.set("create_events", String(createEvents));
    if (modelProfileId) params.set("model_profile_id", modelProfileId);
    const response = await fetchWithTimeout(`/extract/image?${params.toString()}`, {
      method: "POST",
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      body: form,
    }, UPLOAD_TIMEOUT_MS, 0);
    if (!response.ok) {
      throw new ApiError(response.status, await response.text() || response.statusText);
    }
    return response.json() as Promise<ExtractResponse>;
  },
  transcribeAudio: async (file: File, modelProfileId?: string) => {
    const form = new FormData();
    form.append("file", file);
    const params = new URLSearchParams();
    if (modelProfileId) params.set("model_profile_id", modelProfileId);
    const response = await fetchWithTimeout(`/extract/audio/transcribe?${params.toString()}`, {
      method: "POST",
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      body: form,
    }, UPLOAD_TIMEOUT_MS, 0);
    if (!response.ok) {
      throw new ApiError(response.status, await response.text() || response.statusText);
    }
    return response.json() as Promise<{ transcript: string; warnings: string[] }>;
  },
};
