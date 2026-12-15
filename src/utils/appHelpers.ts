import type { EventItem, ModelProfile, Tag } from "../types";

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

export function hydrateEventsReminders(events: EventItem[]): EventItem[] {
  return events.map(hydrateEventReminder);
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

export function countMissingRequiredPermissions(status: {
  notifications: boolean;
  exactAlarm: boolean;
  fullScreenIntent: boolean;
  overlay: boolean;
  batteryUnrestricted: boolean;
} | null): number {
  if (!status) return 0;
  return [
    status.notifications,
    status.exactAlarm,
    status.fullScreenIntent,
    status.overlay,
    status.batteryUnrestricted,
  ].filter((ok) => !ok).length;
}

export function buildTagLabel(tag: Tag, tagMap: Map<string, Tag>): string {
  if (!tag.parent_id) return tag.name;
  const parent = tagMap.get(tag.parent_id);
  return parent ? `${parent.name} · ${tag.name}` : tag.name;
}

export function getActiveImageEvents(events: EventItem[]): EventItem[] {
  return events.filter((item) => item.source_type === "image" && item.status !== "trashed");
}
