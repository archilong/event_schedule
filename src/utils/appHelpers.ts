import type { EventItem, ModelProfile, Tag } from "../types";
import type { AnniversaryItem } from "./anniversaries";
import type { BirthdayItem } from "./birthdays";
import type { HolidayItem } from "./holidays";

export type EventDisplayMode = "flat" | "stack";

const DISPLAY_MODE_KEY = "event_schedule_display_mode";
const PERMISSION_DISMISS_DATE_KEY = "event_schedule_permission_prompt_dismissed_date";
const LOCAL_EVENT_REMINDERS_KEY = "event_schedule_event_reminders_v1";

export type LocalEventReminder = {
  enabled: boolean;
  at: string | null;
};

function readLocalEventReminderMap(): Record<string, LocalEventReminder> {
  try {
    const raw = window.localStorage.getItem(LOCAL_EVENT_REMINDERS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, LocalEventReminder>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLocalEventReminder(eventId: string, enabled: boolean, at: string | null) {
  try {
    const map = readLocalEventReminderMap();
    map[eventId] = { enabled, at: enabled ? at : null };
    window.localStorage.setItem(LOCAL_EVENT_REMINDERS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage write errors in private contexts
  }
}

export function hydrateEventReminder(event: EventItem): EventItem {
  if (typeof event.reminder_enabled === "boolean") {
    return {
      ...event,
      reminder_enabled: event.reminder_enabled,
      reminder_at: event.reminder_enabled ? event.reminder_at ?? null : null,
    };
  }
  const local = readLocalEventReminderMap()[event.id];
  if (local) {
    return {
      ...event,
      reminder_enabled: Boolean(local.enabled),
      reminder_at: local.enabled ? local.at ?? null : null,
    };
  }
  return {
    ...event,
    reminder_enabled: false,
    reminder_at: null,
  };
}

export function parseServerDateTime(value: string): Date {
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value.trim())
    ? `${value.trim()}Z`
    : value;
  return new Date(normalized);
}

function validIsoDate(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = parseServerDateTime(value);
  return Number.isFinite(parsed.getTime()) ? value : null;
}

export function normalizeEventItem(raw: EventItem): EventItem {
  const now = new Date().toISOString();
  const issuedAt = validIsoDate(raw.issued_at) ?? now;
  const deadlineAt = validIsoDate(raw.deadline_at) ?? issuedAt;
  const startAt = validIsoDate(raw.start_at) ?? issuedAt;
  const reminderAt = validIsoDate(raw.reminder_at);
  const hydrated = hydrateEventReminder({
    ...raw,
    id: String(raw.id || `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`),
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title : "未命名事件",
    issued_at: issuedAt,
    deadline_at: deadlineAt,
    start_at: startAt,
    reminder_at: reminderAt,
    status: raw.status || "pending",
    priority: raw.priority || "normal",
    tag_id: raw.tag_id ?? null,
    source_id: raw.source_id ?? null,
    source_type: raw.source_type ?? null,
    confidence: Number.isFinite(raw.confidence) ? raw.confidence : 1,
    extraction_method: raw.extraction_method || "manual",
    location: raw.location ?? null,
    participants: Array.isArray(raw.participants) ? raw.participants : [],
    source_quote: raw.source_quote ?? null,
    warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
    notes: raw.notes ?? null,
    note_images: Array.isArray(raw.note_images) ? raw.note_images.filter((item): item is string => typeof item === "string") : [],
    timezone: raw.timezone || "Asia/Shanghai",
    created_at: validIsoDate(raw.created_at) ?? issuedAt,
    updated_at: validIsoDate(raw.updated_at) ?? issuedAt,
    remaining_seconds: Number.isFinite(raw.remaining_seconds) ? raw.remaining_seconds : 0,
    urgency_level: typeof raw.urgency_level === "string" && raw.urgency_level.trim() ? raw.urgency_level : "普通",
    urgency_score: Number.isFinite(raw.urgency_score) ? raw.urgency_score : 0,
  });
  return {
    ...hydrated,
    reminder_enabled: Boolean(hydrated.reminder_enabled),
    reminder_at: hydrated.reminder_enabled ? hydrated.reminder_at ?? null : null,
  };
}

export function hydrateEventsReminders(events: EventItem[]): EventItem[] {
  return events.map(normalizeEventItem);
}

export function resolveEventReminderDate(event: EventItem): Date | null {
  if (!event.reminder_enabled) return null;
  const raw = event.reminder_at || event.deadline_at;
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function resolveDefaultModel(models: ModelProfile[]): ModelProfile | undefined {
  return (
    models.find((model) => model.is_default && (model.api_key_configured || model.is_system))
    ?? models.find((model) => model.is_default)
    ?? models.find((model) => model.api_key_configured || model.is_system)
    ?? models[0]
  );
}

export function hydrateLocalEvent(raw: EventItem): EventItem {
  return normalizeEventItem(raw);
}

export function createLocalEvent(payload: Record<string, unknown>, id: string, now = new Date().toISOString()): EventItem {
  return hydrateLocalEvent({
    id,
    title: String(payload.title || "未命名事件"),
    issued_at: now,
    deadline_at: String(payload.deadline_at || now),
    start_at: typeof payload.start_at === "string" ? payload.start_at : now,
    reminder_enabled: Boolean(payload.reminder_enabled),
    reminder_at: typeof payload.reminder_at === "string" ? payload.reminder_at : null,
    status: (payload.status as EventItem["status"]) || "pending",
    priority: (payload.priority as EventItem["priority"]) || "normal",
    tag_id: typeof payload.tag_id === "string" ? payload.tag_id : null,
    source_id: null,
    source_type: "manual",
    confidence: 1,
    extraction_method: "manual",
    location: typeof payload.location === "string" ? payload.location : null,
    participants: [],
    source_quote: null,
    warnings: [],
    notes: typeof payload.notes === "string" ? payload.notes : null,
    note_images: Array.isArray(payload.note_images) ? payload.note_images.filter((item): item is string => typeof item === "string") : [],
    timezone: "Asia/Shanghai",
    created_at: now,
    updated_at: now,
    remaining_seconds: 0,
    urgency_level: "普通",
    urgency_score: 0,
  });
}

export function createLocalNote(
  payload: Partial<Pick<import("../types").NoteItem, "title" | "content_html" | "plain_text" | "tags" | "group_id" | "linked_event_id" | "pinned" | "knowledge_enabled">>,
  id: string,
  now = new Date().toISOString(),
): import("../types").NoteItem {
  const html = String(payload.content_html || "<p><br></p>");
  return {
    id,
    title: String(payload.title || "未命名笔记"),
    content_html: html,
    plain_text: String(payload.plain_text || ""),
    tags: Array.isArray(payload.tags) ? payload.tags : [],
    group_id: payload.group_id ?? null,
    linked_event_id: payload.linked_event_id ?? null,
    pinned: Boolean(payload.pinned),
    knowledge_enabled: payload.knowledge_enabled !== false,
    knowledge_status: payload.knowledge_enabled === false ? "disabled" : "pending",
    knowledge_summary: "",
    created_at: now,
    updated_at: now,
  };
}

export function createLocalBirthday(
  payload: Omit<BirthdayItem, "id" | "created_at" | "updated_at">,
  id: string,
  now = new Date().toISOString(),
): BirthdayItem {
  return {
    ...payload,
    id,
    created_at: now,
    updated_at: now,
  };
}

export function createLocalAnniversary(
  payload: Omit<AnniversaryItem, "id" | "created_at" | "updated_at">,
  id: string,
  now = new Date().toISOString(),
): AnniversaryItem {
  return {
    ...payload,
    id,
    created_at: now,
    updated_at: now,
  };
}

export function createLocalHoliday(
  payload: Omit<HolidayItem, "id" | "created_at" | "updated_at">,
  id: string,
  now = new Date().toISOString(),
): HolidayItem {
  return {
    ...payload,
    id,
    created_at: now,
    updated_at: now,
  };
}

export function readStoredEventDisplayMode(): EventDisplayMode {
  try {
    const raw = window.localStorage.getItem(DISPLAY_MODE_KEY);
    return raw === "stack" ? "stack" : "flat";
  } catch {
    return "flat";
  }
}

export function writeStoredEventDisplayMode(mode: EventDisplayMode) {
  try {
    window.localStorage.setItem(DISPLAY_MODE_KEY, mode);
  } catch {
    // Ignore storage write errors in private contexts
  }
}

function todayDateStamp() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function isPermissionPromptDismissedToday(): boolean {
  try {
    return window.localStorage.getItem(PERMISSION_DISMISS_DATE_KEY) === todayDateStamp();
  } catch {
    return false;
  }
}

export function dismissPermissionPromptForToday() {
  try {
    window.localStorage.setItem(PERMISSION_DISMISS_DATE_KEY, todayDateStamp());
  } catch {
    // Ignore storage write errors
  }
}

export function countMissingRequiredPermissions(
  status: {
    notifications: boolean;
    exactAlarm: boolean;
    fullScreenIntent: boolean;
    overlay: boolean;
    batteryUnrestricted: boolean;
  } | null,
  strongAlarmEnabled = false,
): number {
  if (!status) return 0;
  const required = strongAlarmEnabled
    ? [
        status.notifications,
        status.exactAlarm,
        status.fullScreenIntent,
        status.overlay,
        status.batteryUnrestricted,
      ]
    : [status.notifications, status.batteryUnrestricted];
  return required.filter((ok) => !ok).length;
}

export function buildTagLabel(tag: Tag, tagMap: Map<string, Tag>): string {
  if (!tag.parent_id) return tag.name;
  const parent = tagMap.get(tag.parent_id);
  return parent ? `${parent.name} · ${tag.name}` : tag.name;
}

export function getActiveImageEvents(events: EventItem[]): EventItem[] {
  return events.filter((item) => item.source_type === "image" && item.status !== "trashed");
}
