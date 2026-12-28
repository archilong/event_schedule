import type { AIUsageSummary, AppUpdateInfo, AuthResponse, AuthUser, ButlerChatResponse, ButlerConversation, ButlerMessage, ButlerSyncResponse, Draft, EventItem, ExtractResponse, KnowledgeOverview, KnowledgeSearchResult, ModelProfile, NoteAsset, NoteGroup, NoteItem, NoteRevision, PageAssistantTask, Source, Stats, Tag, SyncSnapshot } from "./types";
import type { BirthdayItem } from "./utils/birthdays";
import type { AnniversaryItem } from "./utils/anniversaries";
import type { HolidayItem } from "./utils/holidays";
import type { BlessingPayload, BlessingResponse } from "./utils/blessings";
import {
  applyLocalMutation,
  commitServerEventAction,
  createEmptyWorkspace,
  loadLocalWorkspace,
  loadLocalSyncMeta,
  localSnapshotFingerprint,
  mergeServerWorkspaceData,
  restoreFromRemoteSnapshot,
  setActiveSyncUser as setActiveSyncUserInternal,
  updateLocalSyncMeta,
  type LocalMutation,
  type LocalWorkspace,
} from "./offlineSync";
import { createLocalAnniversary, createLocalBirthday, createLocalEvent, createLocalHoliday, createLocalNote, hydrateEventReminder, hydrateLocalEvent } from "./utils/appHelpers";

const rawApiBase = import.meta.env.VITE_API_BASE || (import.meta.env.DEV ? "http://127.0.0.1:8000" : window.location.origin);
export const API_BASE = rawApiBase.replace(/\/+$/, "");
const DEFAULT_TIMEOUT_MS = 12_000;
const UPLOAD_TIMEOUT_MS = 120_000;
export const API_REQUEST_ACTIVITY_EVENT = "event-schedule-api-request-activity";
export const SYNC_FAILURE_EVENT = "event-schedule-sync-failure";

function dataUrlToFile(dataUrl: string, index: number): File {
  const match = /^data:([^;,]+);base64,(.*)$/i.exec(dataUrl);
  const mimeType = match?.[1] || "image/jpeg";
  const binary = match?.[2] || "";
  let decoded: string;
  try {
    decoded = atob(binary);
  } catch {
    throw new Error("备注图片格式无效");
  }
  const bytes = new Uint8Array(decoded.length);
  for (let offset = 0; offset < decoded.length; offset += 1) bytes[offset] = decoded.charCodeAt(offset);
  const extension = mimeType.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
  return new File([bytes], `event-note-${Date.now()}-${index}.${extension}`, { type: mimeType });
}

async function uploadNoteAssetFile(file: File): Promise<NoteAsset> {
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
}

async function materializeEventNoteImages(
  images: string[] | undefined,
  uploaded?: Map<string, string>,
): Promise<string[] | undefined> {
  if (!images) return undefined;
  if (images.length > 4) throw new Error("事件备注最多添加 4 张图片");
  const materialized: string[] = [];
  for (let index = 0; index < images.length; index += 1) {
    const image = images[index];
    if (!image) continue;
    if (image.startsWith("data:image/")) {
      const existing = uploaded?.get(image);
      if (existing) {
        materialized.push(existing);
        continue;
      }
      try {
        const asset = await uploadNoteAssetFile(dataUrlToFile(image, index));
        uploaded?.set(image, asset.url);
        materialized.push(asset.url);
      } catch {
        // One failed image upload must not block syncing all other data.
        continue;
      }
    } else {
      materialized.push(image);
    }
  }
  return materialized;
}

export async function prepareSyncSnapshotForUpload(snapshot: SyncSnapshot): Promise<SyncSnapshot> {
  const uploaded = new Map<string, string>();
  const events: SyncSnapshot["events"] = [];
  for (const event of snapshot.events) {
    events.push({
      ...event,
      note_images: await materializeEventNoteImages(event.note_images, uploaded) ?? [],
    });
  }
  return { ...snapshot, events };
}

let requestSequence = 0;

let authToken = window.localStorage.getItem("event_schedule_token") ?? "";
const authUserKey = "event_schedule_auth_user";
let activeLocalUserId = getStoredAuthUser()?.id ?? "";
let offlineFlushPromise: Promise<void> | null = null;
let offlineFlushRequested = false;
setActiveSyncUser(activeLocalUserId);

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
      setActiveSyncUser(user.id);
    }
  } else {
    window.localStorage.removeItem("event_schedule_token");
    window.localStorage.removeItem(authUserKey);
    setActiveSyncUser("");
  }
}

export function setActiveSyncUser(userId: string) {
  activeLocalUserId = userId;
  setActiveSyncUserInternal(userId);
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

async function persistMutation(mutation: LocalMutation) {
  if (!activeLocalUserId) return;
  await applyLocalMutation(activeLocalUserId, mutation);
}

export async function mergeRemoteRecordsIntoLocal(
  userId: string,
  records: {
    events?: EventItem[];
    tags?: Tag[];
    notes?: NoteItem[];
    birthdays?: BirthdayItem[];
    anniversaries?: AnniversaryItem[];
    holidays?: HolidayItem[];
    models?: ModelProfile[];
    preferences?: Record<string, unknown>;
  },
) {
  if (!userId) return;
  await mergeServerWorkspaceData(userId, records);
}

async function syncQueuedMutations(userId: string) {
  if (!userId) return;
  for (;;) {
    const meta = await loadLocalSyncMeta(userId);
    const entry = meta.queue[0];
    if (!entry) return;
    try {
      const response = await pushMutation(entry.mutation);
      const latest = await loadLocalSyncMeta(userId);
      await updateLocalSyncMeta(userId, {
        queue: latest.queue.filter((item) => item.id !== entry.id),
      });
      const patch = mutationResultPatch(entry.mutation, response);
      if (patch) await mergeServerWorkspaceData(userId, patch);
    } catch (error) {
      const latest = await loadLocalSyncMeta(userId);
      if (isPermanentSyncError(error)) {
        await updateLocalSyncMeta(userId, {
          queue: latest.queue.filter((item) => item.id !== entry.id),
        });
        try {
          const remote = await fetchRemoteSnapshot();
          await restoreFromRemoteSnapshot(userId, remote);
        } catch {
          // Keep local data if the snapshot cannot be fetched right now.
        }
        window.dispatchEvent(new CustomEvent(SYNC_FAILURE_EVENT, {
          detail: {
            message: error instanceof Error ? error.message : "本地修改未能同步到云端",
          },
        }));
        continue;
      }
      const nextQueue = latest.queue.map((item) => item.id === entry.id
        ? {
            ...item,
            attempts: item.attempts + 1,
            lastError: error instanceof Error ? error.message : "同步失败",
          }
        : item);
      await updateLocalSyncMeta(userId, { queue: nextQueue });
      return;
    }
  }
}

function isPermanentSyncError(error: unknown) {
  return error instanceof ApiError
    && error.status >= 400
    && error.status < 500
    && ![401, 403, 408, 429].includes(error.status);
}

function mutationResultPatch(
  mutation: LocalMutation,
  response: unknown,
): Parameters<typeof mergeServerWorkspaceData>[1] | null {
  if (!response || typeof response !== "object") return null;
  switch (mutation.kind) {
    case "event.create":
    case "event.update":
    case "event.restore":
      return { events: [hydrateEventReminder(response as EventItem)] };
    case "note.create":
    case "note.update":
      return { notes: [response as NoteItem] };
    case "noteGroup.create":
    case "noteGroup.update":
      return { noteGroups: [response as NoteGroup] };
    case "birthday.create":
    case "birthday.update":
      return { birthdays: [response as BirthdayItem] };
    case "anniversary.create":
    case "anniversary.update":
      return { anniversaries: [response as AnniversaryItem] };
    case "holiday.create":
    case "holiday.update":
    case "holiday.restore":
      return { holidays: [response as HolidayItem] };
    case "tag.create":
    case "tag.update":
      return { tags: [response as Tag] };
    case "model.create":
    case "model.update":
      return { models: [response as ModelProfile] };
    case "preference.update":
      return { preferences: response as Record<string, unknown> };
    default:
      return null;
  }
}

async function pushMutation(mutation: LocalMutation): Promise<unknown> {
  switch (mutation.kind) {
    case "event.create":
      return request<EventItem>("/events", {
        method: "POST",
        body: JSON.stringify({
          ...mutation.entity,
          id: mutation.entity.id,
          note_images: await materializeEventNoteImages(mutation.entity.note_images) ?? [],
        }),
      });
    case "event.update": {
      const noteImages = await materializeEventNoteImages(mutation.patch.note_images);
      return request<EventItem>(`/events/${encodeURIComponent(mutation.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          ...mutation.patch,
          ...(noteImages !== undefined ? { note_images: noteImages } : {}),
        }),
      });
    }
    case "event.delete":
      return request(`/events/${encodeURIComponent(mutation.id)}`, { method: "DELETE" });
    case "event.permanentDelete":
      return request(`/events/${encodeURIComponent(mutation.id)}/permanent`, { method: "DELETE" });
    case "event.restore":
      return request(`/events/${encodeURIComponent(mutation.id)}/restore`, { method: "POST" });
    case "note.create":
      return request<NoteItem>("/notes", {
        method: "POST",
        body: JSON.stringify({
          id: mutation.entity.id,
          title: mutation.entity.title,
          content_html: mutation.entity.content_html,
          plain_text: mutation.entity.plain_text,
          tags: mutation.entity.tags,
          group_id: mutation.entity.group_id ?? null,
          pinned: mutation.entity.pinned,
          knowledge_enabled: mutation.entity.knowledge_enabled,
        }),
      });
    case "note.update": {
      const patch = { ...mutation.patch };
      if (patch.group_id && patch.group_id.startsWith("local-")) {
        const workspace = await loadLocalWorkspace(activeLocalUserId);
        const group = workspace?.noteGroups?.find((item) => item.id === patch.group_id);
        if (group) {
          await request<NoteGroup>("/note-groups", {
            method: "POST",
            body: JSON.stringify({ id: group.id, name: group.name, color: group.color }),
          });
        } else {
          patch.group_id = null;
        }
      }
      return request<NoteItem>(`/notes/${encodeURIComponent(mutation.id)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
        timeoutMs: 30_000,
      });
    }
    case "note.delete":
      return request(`/notes/${encodeURIComponent(mutation.id)}`, { method: "DELETE" });
    case "noteGroup.create":
      return request<NoteGroup>("/note-groups", {
        method: "POST",
        body: JSON.stringify({
          id: mutation.entity.id,
          name: mutation.entity.name,
          color: mutation.entity.color,
        }),
      });
    case "noteGroup.update":
      return request<NoteGroup>(`/note-groups/${encodeURIComponent(mutation.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          ...(mutation.patch.name !== undefined ? { name: mutation.patch.name } : {}),
          ...(mutation.patch.color !== undefined ? { color: mutation.patch.color } : {}),
          ...(mutation.patch.sort_order !== undefined ? { sort_order: mutation.patch.sort_order } : {}),
        }),
      });
    case "noteGroup.delete":
      return request(`/note-groups/${encodeURIComponent(mutation.id)}`, { method: "DELETE" });
    case "birthday.create":
      return request<BirthdayItem>("/birthdays", {
        method: "POST",
        body: JSON.stringify({ ...mutation.entity, id: mutation.entity.id }),
      });
    case "birthday.update":
      return request<BirthdayItem>(`/birthdays/${encodeURIComponent(mutation.id)}`, {
        method: "PATCH",
        body: JSON.stringify(mutation.patch),
      });
    case "birthday.delete":
      return request(`/birthdays/${encodeURIComponent(mutation.id)}`, { method: "DELETE" });
    case "anniversary.create":
      return request<AnniversaryItem>("/anniversaries", {
        method: "POST",
        body: JSON.stringify({ ...mutation.entity, id: mutation.entity.id }),
      });
    case "anniversary.update":
      return request<AnniversaryItem>(`/anniversaries/${encodeURIComponent(mutation.id)}`, {
        method: "PATCH",
        body: JSON.stringify(mutation.patch),
      });
    case "anniversary.delete":
      return request(`/anniversaries/${encodeURIComponent(mutation.id)}`, { method: "DELETE" });
    case "holiday.create":
      return request<HolidayItem>("/holidays", {
        method: "POST",
        body: JSON.stringify({ ...mutation.entity, id: mutation.entity.id }),
      });
    case "holiday.update":
      return request<HolidayItem>(`/holidays/${encodeURIComponent(mutation.id)}`, {
        method: "PATCH",
        body: JSON.stringify(mutation.patch),
      });
    case "holiday.delete":
      return request(`/holidays/${encodeURIComponent(mutation.id)}`, { method: "DELETE" });
    case "holiday.restore":
      return request<HolidayItem>(`/holidays/${encodeURIComponent(mutation.id)}/restore`, { method: "POST" });
    case "tag.create":
      return request<Tag>("/tags", {
        method: "POST",
        body: JSON.stringify({ ...mutation.entity, id: mutation.entity.id }),
      });
    case "tag.update":
      return request<Tag>(`/tags/${encodeURIComponent(mutation.id)}`, {
        method: "PATCH",
        body: JSON.stringify(mutation.patch),
      });
    case "tag.delete":
      return request(`/tags/${encodeURIComponent(mutation.id)}`, { method: "DELETE" });
    case "model.create": {
      const payload = { ...mutation.entity, ...(mutation.apiKey ? { api_key: mutation.apiKey } : {}) };
      delete (payload as Partial<ModelProfile>).api_key_configured;
      return request<ModelProfile>("/models", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }
    case "model.update": {
      const payload = { ...mutation.patch, ...(mutation.apiKey ? { api_key: mutation.apiKey } : {}) };
      return request<ModelProfile>(`/models/${encodeURIComponent(mutation.id)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    }
    case "preference.update":
      return request("/settings/preferences", {
        method: "PATCH",
        body: JSON.stringify(mutation.patch),
      });
  }
}

export async function flushOfflineMutations(userId = activeLocalUserId) {
  if (!userId || !authToken) return;
  if (offlineFlushPromise) {
    offlineFlushRequested = true;
    return offlineFlushPromise;
  }
  offlineFlushPromise = (async () => {
    do {
      offlineFlushRequested = false;
      await syncQueuedMutations(userId);
    } while (offlineFlushRequested);
  })().finally(() => {
    offlineFlushPromise = null;
  });
  return offlineFlushPromise;
}

export async function getLocalWorkspaceForUser(userId: string) {
  return loadLocalWorkspace(userId) ?? createEmptyWorkspace();
}

export async function fetchRemoteSnapshot() {
  return request<SyncSnapshot>("/sync/snapshot", { timeoutMs: 30_000 });
}

export const api = {
  login: (payload: { username: string; password: string }) =>
    request<AuthResponse>("/auth/login", { method: "POST", body: JSON.stringify(payload) }),
  register: (payload: { username: string; password: string }) =>
    request<AuthResponse>("/auth/register", { method: "POST", body: JSON.stringify(payload) }),
  me: () => request<AuthUser>("/auth/me"),
  bootstrap: () => request<{ events: EventItem[]; tags: Tag[]; models: ModelProfile[]; birthdays: BirthdayItem[]; anniversaries: AnniversaryItem[]; holidays: HolidayItem[]; stats: Stats }>("/bootstrap"),
  syncSnapshot: () => request<SyncSnapshot>("/sync/snapshot"),
  putSyncSnapshot: async (payload: SyncSnapshot) => {
    const prepared = await prepareSyncSnapshotForUpload(payload);
    return request<{ status: string; events: number; tags: number; birthdays: number; anniversaries: number; holidays: number; notes: number }>("/sync/snapshot", {
      method: "PUT",
      body: JSON.stringify(prepared),
      timeoutMs: 60_000,
    });
  },
  logout: () => request<{ status: string }>("/auth/logout", { method: "POST" }),
  changePassword: (payload: { current_password: string; new_password: string }) =>
    request<{ status: string }>("/auth/password", { method: "POST", body: JSON.stringify(payload) }),
  preferences: () => request<{ knowledge_auto_refine: boolean; holiday_reminder_enabled: boolean; holiday_calendar_enabled: boolean; timezone?: string }>("/settings/preferences"),
  updatePreferences: (payload: { knowledge_auto_refine?: boolean; holiday_reminder_enabled?: boolean; holiday_calendar_enabled?: boolean; timezone?: string }) =>
    (async () => {
      await persistMutation({ kind: "preference.update", patch: payload });
      void flushOfflineMutations();
      const current = await loadLocalWorkspace(activeLocalUserId);
      return {
        knowledge_auto_refine: current?.preferences?.knowledge_auto_refine !== false,
        holiday_reminder_enabled: current?.preferences?.holiday_reminder_enabled !== false,
        holiday_calendar_enabled: current?.preferences?.holiday_calendar_enabled !== false,
        timezone: typeof current?.preferences?.timezone === "string" && current.preferences.timezone ? current.preferences.timezone : "",
      };
    })(),
  aiUsageSummary: (days = 30, recentLimit = 30) =>
    request<AIUsageSummary>(`/ai-usage/summary?days=${days}&recent_limit=${recentLimit}`, { timeoutMs: 20_000 }),
  clearAiUsageLogs: () =>
    request<{ status: string; deleted: number }>("/ai-usage/logs", { method: "DELETE" }),
  appUpdate: (currentVersion: string, currentVersionCode: number) =>
    request<AppUpdateInfo>(`/app/update?current_version=${encodeURIComponent(currentVersion)}&current_version_code=${currentVersionCode}`),
  tags: () => request<Tag[]>("/tags"),
  createTag: async (payload: { name: string; color: string; parent_id?: string | null }) => {
    const now = new Date().toISOString();
    const entity: Tag = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      name: payload.name,
      color: payload.color,
      parent_id: payload.parent_id ?? null,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    await persistMutation({ kind: "tag.create", entity });
    void flushOfflineMutations();
    return entity;
  },
  updateTag: async (id: string, payload: Partial<{ name: string; color: string; parent_id: string | null }>) => {
    await persistMutation({ kind: "tag.update", id, patch: payload });
    void flushOfflineMutations();
    const current = (await loadLocalWorkspace(activeLocalUserId))?.tags.find((item) => item.id === id);
    return { ...(current ?? {
      id, name: "", color: "#4A90E2", parent_id: null, deleted_at: null,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }), ...payload };
  },
  deleteTag: async (id: string) => {
    await persistMutation({ kind: "tag.delete", id });
    void flushOfflineMutations();
    return { status: "deleted" };
  },

  events: (params = "") => request<EventItem[]>(`/events${params}`),
  mergeEventsToLocal: async (events: EventItem[]) => {
    if (!activeLocalUserId || !events.length) return;
    await mergeServerWorkspaceData(activeLocalUserId, {
      events: events.map(hydrateLocalEvent),
    });
  },
  mergeTagsToLocal: async (tags: Tag[]) => {
    if (!activeLocalUserId || !tags.length) return;
    await mergeServerWorkspaceData(activeLocalUserId, { tags });
  },
  mergeBirthdaysToLocal: async (birthdays: BirthdayItem[]) => {
    if (!activeLocalUserId || !birthdays.length) return;
    await mergeServerWorkspaceData(activeLocalUserId, { birthdays });
  },
  mergeAnniversariesToLocal: async (anniversaries: AnniversaryItem[]) => {
    if (!activeLocalUserId || !anniversaries.length) return;
    await mergeServerWorkspaceData(activeLocalUserId, { anniversaries });
  },
  mergeHolidaysToLocal: async (holidays: HolidayItem[]) => {
    if (!activeLocalUserId || !holidays.length) return;
    await mergeServerWorkspaceData(activeLocalUserId, { holidays });
  },
  createEvent: async (payload: Record<string, unknown>) => {
    const entity = createLocalEvent(payload, `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    await persistMutation({ kind: "event.create", entity });
    void flushOfflineMutations();
    return entity;
  },
  createEventsFromDrafts: (payload: { source_id?: string | null; drafts: Draft[] }) =>
    request<EventItem[]>("/events/from-drafts", { method: "POST", body: JSON.stringify(payload) }),
  updateEvent: async (id: string, payload: Record<string, unknown>) => {
    await persistMutation({ kind: "event.update", id, patch: payload as Partial<EventItem> });
    void flushOfflineMutations();
    const current = (await loadLocalWorkspace(activeLocalUserId))?.events.find((item) => item.id === id);
    return { ...(current as EventItem), ...(payload as Partial<EventItem>), updated_at: new Date().toISOString() };
  },
  deleteEvent: async (id: string) => {
    await persistMutation({ kind: "event.delete", id });
    void flushOfflineMutations();
    return { status: "trashed" };
  },
  updateEventConfirmed: async (id: string, payload: Partial<EventItem>) => {
    const fallbackOffline = async () => {
      await persistMutation({ kind: "event.update", id, patch: payload });
      void flushOfflineMutations();
      const current = (await loadLocalWorkspace(activeLocalUserId))?.events.find((item) => item.id === id);
      return { ...(current as EventItem), ...(payload as Partial<EventItem>), updated_at: new Date().toISOString() };
    };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return fallbackOffline();
    }
    try {
      if (activeLocalUserId) await flushOfflineMutations(activeLocalUserId);
      const updated = await request<EventItem>(`/events/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
        retries: 0,
      });
      if (activeLocalUserId) {
        await commitServerEventAction(activeLocalUserId, id, updated);
      }
      return updated;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) {
        return fallbackOffline();
      }
      throw error;
    }
  },
  deleteEventConfirmed: async (id: string) => {
    const fallbackOffline = async () => {
      await persistMutation({ kind: "event.delete", id });
      void flushOfflineMutations();
      return { status: "trashed" };
    };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return fallbackOffline();
    }
    try {
      if (activeLocalUserId) await flushOfflineMutations(activeLocalUserId);
      const result = await request<{ status: string }>(`/events/${encodeURIComponent(id)}`, {
        method: "DELETE",
        retries: 0,
      });
      if (activeLocalUserId) {
        await commitServerEventAction(activeLocalUserId, id, null);
      }
      return result;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) {
        return fallbackOffline();
      }
      throw error;
    }
  },
  restoreEvent: async (id: string) => {
    await persistMutation({ kind: "event.restore", id });
    void flushOfflineMutations();
    const current = (await loadLocalWorkspace(activeLocalUserId))?.events.find((item) => item.id === id) as EventItem;
    return { ...current, status: "pending" as EventItem["status"], updated_at: new Date().toISOString() };
  },
  permanentlyDeleteEvent: async (id: string) => {
    await persistMutation({ kind: "event.permanentDelete", id });
    void flushOfflineMutations();
    return { status: "deleted" };
  },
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
  getPageAssistantTask: (taskId: string) => request<PageAssistantTask>(
    `/page-assistant/tasks/${encodeURIComponent(taskId)}`,
  ),
  sendPageAssistantMessage: (
    taskId: string,
    content: string,
    modelProfileId: string | undefined,
    clientTurnId?: string,
    timezone?: string,
  ) => request<PageAssistantTask>(
    `/page-assistant/tasks/${encodeURIComponent(taskId)}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        content,
        model_profile_id: modelProfileId || null,
        client_turn_id: clientTurnId || null,
        timezone: timezone || null,
      }),
      timeoutMs: 30_000,
    },
  ),
  sendPageAssistantMessageWithFiles: async (
    taskId: string,
    content: string,
    files: File[],
    modelProfileId?: string,
    clientTurnId?: string,
    timezone?: string,
  ): Promise<PageAssistantTask> => {
    const form = new FormData();
    form.append("content", content);
    if (modelProfileId) form.append("model_profile_id", modelProfileId);
    if (clientTurnId) form.append("client_turn_id", clientTurnId);
    if (timezone) form.append("timezone", timezone);
    for (const file of files) {
      form.append("files", file);
    }
    const response = await fetchWithTimeout(
      `/page-assistant/tasks/${encodeURIComponent(taskId)}/messages/upload`,
      {
        method: "POST",
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        body: form,
      },
      UPLOAD_TIMEOUT_MS,
      clientTurnId ? 1 : 0,
    );
    if (!response.ok) {
      throw new ApiError(
        response.status,
        parseApiErrorMessage(await response.text(), response.statusText),
      );
    }
    return response.json() as Promise<PageAssistantTask>;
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
    clientTurnId?: string,
  ) => request<ButlerChatResponse>(
    `/event-butler/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        content,
        model_profile_id: modelProfileId || null,
        page_context: pageContext || null,
        active_note_id: activeNoteId || null,
        client_turn_id: clientTurnId || null,
      }),
      timeoutMs: 120_000,
      retries: clientTurnId ? 1 : 0,
    },
  ),
  sendButlerMessageWithFiles: async (
    conversationId: string,
    content: string,
    files: File[],
    modelProfileId?: string,
    pageContext?: Record<string, unknown>,
    clientTurnId?: string,
  ): Promise<ButlerChatResponse> => {
    const form = new FormData();
    form.append("content", content);
    if (modelProfileId) form.append("model_profile_id", modelProfileId);
    if (pageContext) form.append("page_context", JSON.stringify(pageContext));
    if (clientTurnId) form.append("client_turn_id", clientTurnId);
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
      clientTurnId ? 1 : 0,
    );
    if (!response.ok) {
      const body = await response.text();
      throw new ApiError(response.status, parseApiErrorMessage(body, response.statusText));
    }
    return response.json() as Promise<ButlerChatResponse>;
  },
  butlerSync: (cursor = 0) =>
    request<ButlerSyncResponse>(`/event-butler/sync?cursor=${Math.max(0, Math.floor(cursor))}`),
  retryButlerTurn: (conversationId: string, turnId: string) =>
    request<ButlerChatResponse>(
      `/event-butler/conversations/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(turnId)}/retry`,
      { method: "POST" },
    ),
  deleteButlerConversation: (conversationId: string) => request<{ status: string }>(`/event-butler/conversations/${encodeURIComponent(conversationId)}`, { method: "DELETE" }),
  notes: (q = "") => request<NoteItem[]>(`/notes${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  mergeNotesToLocal: async (notes: NoteItem[]) => {
    if (!activeLocalUserId || !notes.length) return;
    await mergeServerWorkspaceData(activeLocalUserId, { notes });
  },
  birthdays: () => request<BirthdayItem[]>("/birthdays"),
  createBirthday: async (payload: Omit<BirthdayItem, "id" | "created_at" | "updated_at">) => {
    const entity = createLocalBirthday(payload, `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    await persistMutation({ kind: "birthday.create", entity });
    void flushOfflineMutations();
    return entity;
  },
  updateBirthday: async (id: string, payload: Partial<Omit<BirthdayItem, "id" | "created_at" | "updated_at">>) => {
    await persistMutation({ kind: "birthday.update", id, patch: payload });
    void flushOfflineMutations();
    const current = (await loadLocalWorkspace(activeLocalUserId))?.birthdays.find((item) => item.id === id);
    return { ...(current as BirthdayItem), ...payload, updated_at: new Date().toISOString() };
  },
  deleteBirthday: async (id: string) => {
    await persistMutation({ kind: "birthday.delete", id });
    void flushOfflineMutations();
    return { status: "deleted" };
  },
  anniversaries: () => request<AnniversaryItem[]>("/anniversaries"),
  createAnniversary: async (payload: Omit<AnniversaryItem, "id" | "created_at" | "updated_at">) => {
    const entity = createLocalAnniversary(payload, `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    await persistMutation({ kind: "anniversary.create", entity });
    void flushOfflineMutations();
    return entity;
  },
  updateAnniversary: async (id: string, payload: Partial<Omit<AnniversaryItem, "id" | "created_at" | "updated_at">>) => {
    await persistMutation({ kind: "anniversary.update", id, patch: payload });
    void flushOfflineMutations();
    const current = (await loadLocalWorkspace(activeLocalUserId))?.anniversaries.find((item) => item.id === id);
    return { ...(current as AnniversaryItem), ...payload, updated_at: new Date().toISOString() };
  },
  deleteAnniversary: async (id: string) => {
    await persistMutation({ kind: "anniversary.delete", id });
    void flushOfflineMutations();
    return { status: "deleted" };
  },
  holidays: () => request<HolidayItem[]>("/holidays"),
  createHoliday: async (payload: Omit<HolidayItem, "id" | "created_at" | "updated_at">) => {
    const entity = createLocalHoliday(payload, `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    await persistMutation({ kind: "holiday.create", entity });
    void flushOfflineMutations();
    return entity;
  },
  updateHoliday: async (id: string, payload: Partial<Omit<HolidayItem, "id" | "created_at" | "updated_at">>) => {
    await persistMutation({ kind: "holiday.update", id, patch: payload });
    void flushOfflineMutations();
    const current = (await loadLocalWorkspace(activeLocalUserId))?.holidays.find((item) => item.id === id);
    return { ...(current as HolidayItem), ...payload, updated_at: new Date().toISOString() };
  },
  deleteHoliday: async (id: string) => {
    await persistMutation({ kind: "holiday.delete", id });
    void flushOfflineMutations();
    return { status: "archived" };
  },
  restoreHoliday: async (id: string) => {
    await persistMutation({ kind: "holiday.restore", id });
    void flushOfflineMutations();
    const current = (await loadLocalWorkspace(activeLocalUserId))?.holidays.find((item) => item.id === id);
    return { ...(current as HolidayItem), deleted_at: null, updated_at: new Date().toISOString() };
  },
  noteGroups: () => request<NoteGroup[]>("/note-groups"),
  mergeNoteGroupsToLocal: async (groups: NoteGroup[]) => {
    if (!activeLocalUserId) return;
    await mergeServerWorkspaceData(activeLocalUserId, { noteGroups: groups });
  },
  createNoteGroup: async (payload: { name: string; color?: string }) => {
    const now = new Date().toISOString();
    const uuid = typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
          const r = Math.random() * 16 | 0;
          return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
        });
    const entity: NoteGroup = {
      id: uuid,
      name: payload.name,
      color: payload.color || "#3b82f6",
      sort_order: Date.now() % 1000000,
      created_at: now,
      updated_at: now,
    };
    await persistMutation({ kind: "noteGroup.create", entity });
    void flushOfflineMutations();
    const current = (await loadLocalWorkspace(activeLocalUserId))?.noteGroups?.find((item) => item.id === entity.id);
    return current ?? entity;
  },
  updateNoteGroup: async (id: string, payload: Partial<Pick<NoteGroup, "name" | "color" | "sort_order">>) => {
    await persistMutation({ kind: "noteGroup.update", id, patch: payload });
    void flushOfflineMutations();
    const current = (await loadLocalWorkspace(activeLocalUserId))?.noteGroups?.find((item) => item.id === id);
    return { ...(current as NoteGroup), ...payload, updated_at: new Date().toISOString() };
  },
  deleteNoteGroup: async (id: string) => {
    await persistMutation({ kind: "noteGroup.delete", id });
    void flushOfflineMutations();
    return { status: "deleted" };
  },
  createNote: async (payload: Partial<Pick<NoteItem, "title" | "content_html" | "plain_text" | "tags" | "group_id" | "linked_event_id" | "pinned" | "knowledge_enabled">>) => {
    const entity = createLocalNote(payload, `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    await persistMutation({ kind: "note.create", entity });
    void flushOfflineMutations();
    return entity;
  },
  updateNote: async (id: string, payload: Partial<Pick<NoteItem, "title" | "content_html" | "plain_text" | "tags" | "group_id" | "linked_event_id" | "pinned" | "knowledge_enabled">> & { source?: string }) => {
    await persistMutation({ kind: "note.update", id, patch: payload });
    void flushOfflineMutations();
    const current = (await loadLocalWorkspace(activeLocalUserId))?.notes.find((item) => item.id === id);
    return { ...(current as NoteItem), ...payload, updated_at: new Date().toISOString() };
  },
  deleteNote: async (id: string) => {
    await persistMutation({ kind: "note.delete", id });
    void flushOfflineMutations();
    return { status: "deleted" };
  },
  noteRevisions: (id: string) => request<NoteRevision[]>(`/notes/${encodeURIComponent(id)}/revisions`),
  restoreNoteRevision: (noteId: string, revisionId: string) =>
    request<NoteItem>(`/notes/${encodeURIComponent(noteId)}/revisions/${encodeURIComponent(revisionId)}/restore`, { method: "POST" }),
  uploadNoteAsset: async (file: File): Promise<NoteAsset> => {
    return uploadNoteAssetFile(file);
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
  generateBlessing: (payload: BlessingPayload & { model_profile_id?: string | null }) =>
    request<BlessingResponse>("/blessings/generate", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: 35_000,
      retries: 0,
    }),
  updateModel: async (id: string, payload: Record<string, unknown>) => {
    const { api_key: apiKey, ...profilePatch } = payload;
    await persistMutation({
      kind: "model.update",
      id,
      patch: profilePatch as Partial<ModelProfile>,
      apiKey: typeof apiKey === "string" && apiKey ? apiKey : undefined,
    });
    void flushOfflineMutations();
    const current = (await loadLocalWorkspace(activeLocalUserId))?.models.find((item) => item.id === id);
    return { ...(current as ModelProfile), ...(profilePatch as Partial<ModelProfile>), updated_at: new Date().toISOString() };
  },
  createModel: async (payload: Record<string, unknown>) => {
    const now = new Date().toISOString();
    const apiKey = typeof payload.api_key === "string" ? payload.api_key : "";
    const entity: ModelProfile = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      name: String(payload.name || "AI 模型"),
      provider: String(payload.provider || "deepseek"),
      base_url: String(payload.base_url || "https://api.deepseek.com"),
      model_id: String(payload.model_id || "deepseek-v4-flash"),
      api_key_configured: Boolean(apiKey),
      is_system: false,
      system_model_id: null,
      supports_text: payload.supports_text !== false,
      supports_vision: Boolean(payload.supports_vision),
      supports_audio: Boolean(payload.supports_audio),
      supports_json: payload.supports_json !== false,
      use_ocr: payload.use_ocr !== false,
      use_asr: payload.use_asr !== false,
      is_default: Boolean(payload.is_default),
      timeout_seconds: Number(payload.timeout_seconds || 60),
      temperature: Number(payload.temperature ?? 0.1),
      created_at: now,
      updated_at: now,
    };
    await persistMutation({ kind: "model.create", entity, apiKey: apiKey || undefined });
    void flushOfflineMutations();
    return entity;
  },
  testModel: (id: string) => request<{ ok: boolean; drafts: unknown[]; warnings: string[] }>(`/models/${id}/test`, { method: "POST" }),
  deleteModel: async (id: string) => {
    const result = await request<{ ok: boolean; id: string }>(`/models/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (activeLocalUserId) {
      const existing = await loadLocalWorkspace(activeLocalUserId);
      if (existing) {
        await mergeServerWorkspaceData(activeLocalUserId, {
          models: existing.models.filter((item) => item.id !== id),
        });
      }
    }
    return result;
  },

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
