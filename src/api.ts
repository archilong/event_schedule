import type { AuthResponse, AuthUser, Draft, EventItem, ExtractResponse, ModelProfile, Stats, Tag } from "./types";

const rawApiBase = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";
export const API_BASE = rawApiBase.replace(/\/+$/, "");

let authToken = window.localStorage.getItem("event_schedule_token") ?? "";

export function setApiToken(token: string) {
  authToken = token;
  if (token) {
    window.localStorage.setItem("event_schedule_token", token);
  } else {
    window.localStorage.removeItem("event_schedule_token");
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || response.statusText);
  }
  return response.json() as Promise<T>;
}

export const api = {
  login: (payload: { username: string; password: string }) =>
    request<AuthResponse>("/auth/login", { method: "POST", body: JSON.stringify(payload) }),
  register: (payload: { username: string; password: string }) =>
    request<AuthResponse>("/auth/register", { method: "POST", body: JSON.stringify(payload) }),
  me: () => request<AuthUser>("/auth/me"),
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
    const response = await fetch(`${API_BASE}/extract/document?${params.toString()}`, {
      method: "POST",
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      body: form,
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    return response.json() as Promise<ExtractResponse>;
  },
  extractImage: async (file: File, createEvents = false, modelProfileId?: string) => {
    const form = new FormData();
    form.append("file", file);
    const params = new URLSearchParams();
    params.set("create_events", String(createEvents));
    if (modelProfileId) params.set("model_profile_id", modelProfileId);
    const response = await fetch(`${API_BASE}/extract/image?${params.toString()}`, {
      method: "POST",
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      body: form,
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    return response.json() as Promise<ExtractResponse>;
  },
  transcribeAudio: async (file: File, modelProfileId?: string) => {
    const form = new FormData();
    form.append("file", file);
    const params = new URLSearchParams();
    if (modelProfileId) params.set("model_profile_id", modelProfileId);
    const response = await fetch(`${API_BASE}/extract/audio/transcribe?${params.toString()}`, {
      method: "POST",
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      body: form,
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    return response.json() as Promise<{ transcript: string; warnings: string[] }>;
  },
};
