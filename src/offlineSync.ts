import type {
  EventItem,
  ModelProfile,
  NoteGroup,
  NoteItem,
  Stats,
  SyncSnapshot,
  Tag,
} from "./types";
import type { BirthdayItem } from "./utils/birthdays";
import type { AnniversaryItem } from "./utils/anniversaries";
import type { HolidayItem } from "./utils/holidays";
import { sortTags } from "./utils/tags";
import { parseServerDateTime } from "./utils/appHelpers";
import { canonicalTimeZone } from "./utils/timezone";

const DB_NAME = "event_schedule_offline_sync";
const DB_VERSION = 1;
const STATE_STORE = "state";
const META_STORE = "meta";

export interface LocalWorkspace {
  version: 1;
  updatedAt: number;
  events: EventItem[];
  tags: Tag[];
  models: ModelProfile[];
  birthdays: BirthdayItem[];
  anniversaries: AnniversaryItem[];
  holidays: HolidayItem[];
  stats: Stats | null;
  notes: NoteItem[];
  noteGroups?: NoteGroup[];
  notesLoaded: boolean;
  preferences?: Record<string, unknown>;
  butler?: Record<string, unknown>;
  ui?: Record<string, unknown>;
}

export type LocalMutation =
  | { kind: "event.create"; entity: EventItem }
  | { kind: "event.update"; id: string; patch: Partial<EventItem> }
  | { kind: "event.delete"; id: string }
  | { kind: "event.permanentDelete"; id: string }
  | { kind: "event.restore"; id: string }
  | { kind: "note.create"; entity: NoteItem }
  | { kind: "note.update"; id: string; patch: Partial<NoteItem> }
  | { kind: "note.delete"; id: string }
  | { kind: "noteGroup.create"; entity: NoteGroup }
  | { kind: "noteGroup.update"; id: string; patch: Partial<NoteGroup> }
  | { kind: "noteGroup.delete"; id: string }
  | { kind: "birthday.create"; entity: BirthdayItem }
  | { kind: "birthday.update"; id: string; patch: Partial<BirthdayItem> }
  | { kind: "birthday.delete"; id: string }
  | { kind: "anniversary.create"; entity: AnniversaryItem }
  | { kind: "anniversary.update"; id: string; patch: Partial<AnniversaryItem> }
  | { kind: "anniversary.delete"; id: string }
  | { kind: "holiday.create"; entity: HolidayItem }
  | { kind: "holiday.update"; id: string; patch: Partial<HolidayItem> }
  | { kind: "holiday.delete"; id: string }
  | { kind: "holiday.restore"; id: string }
  | { kind: "tag.create"; entity: Tag }
  | { kind: "tag.update"; id: string; patch: Partial<Tag> }
  | { kind: "tag.delete"; id: string }
  | { kind: "model.create"; entity: ModelProfile; apiKey?: string }
  | { kind: "model.update"; id: string; patch: Partial<ModelProfile>; apiKey?: string }
  | { kind: "preference.update"; patch: Record<string, unknown> };

export interface QueuedMutation {
  id: string;
  createdAt: number;
  attempts: number;
  lastError?: string;
  mutation: LocalMutation;
}

export interface LocalSyncMeta {
  userId: string;
  lastSyncedAt: number;
  localRevision: number;
  serverRevision: number;
  serverFingerprint: string;
  queue: QueuedMutation[];
}

export interface ConflictSummary {
  events: number;
  tags: number;
  birthdays: number;
  anniversaries: number;
  holidays: number;
  notes: number;
  pending: number;
}

const memoryState = new Map<string, LocalWorkspace>();
const memoryMeta = new Map<string, LocalSyncMeta>();
let dbPromise: Promise<IDBDatabase | null> | null = null;
const listeners = new Set<() => void>();
let activeUserId = "";
let localMutationChain: Promise<unknown> = Promise.resolve();

export function setActiveSyncUser(userId: string) {
  activeUserId = userId;
}

export function getActiveSyncUser() {
  return activeUserId;
}

function openDb() {
  if (typeof window === "undefined" || !("indexedDB" in window)) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STATE_STORE)) db.createObjectStore(STATE_STORE, { keyPath: "userId" });
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: "userId" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T | null> {
  return new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => resolve(null);
  });
}

async function idbGet<T>(store: string, userId: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    return await requestResult(db.transaction(store, "readonly").objectStore(store).get(userId) as IDBRequest<T>);
  } catch {
    return null;
  }
}

async function idbPut(store: string, value: unknown): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function notifyListeners() {
  listeners.forEach((listener) => listener());
}

export function createEmptyWorkspace(): LocalWorkspace {
  return {
    version: 1,
    updatedAt: Date.now(),
    events: [],
    tags: [],
    models: [],
    birthdays: [],
    anniversaries: [],
    holidays: [],
    stats: null,
    notes: [],
    noteGroups: [],
    notesLoaded: false,
    preferences: {},
    butler: {},
    ui: {},
  };
}

function normalizeWorkspace(value: Partial<LocalWorkspace> | null | undefined): LocalWorkspace | null {
  if (!value || !Array.isArray(value.events) || !Array.isArray(value.tags)) return null;
  return {
    version: 1,
    updatedAt: Number.isFinite(value.updatedAt) ? Number(value.updatedAt) : Date.now(),
    events: value.events,
    tags: sortTags(value.tags),
    models: Array.isArray(value.models) ? value.models : [],
    birthdays: Array.isArray(value.birthdays) ? value.birthdays : [],
    anniversaries: Array.isArray(value.anniversaries) ? value.anniversaries : [],
    holidays: Array.isArray(value.holidays) ? value.holidays : [],
    stats: value.stats ?? null,
    notes: Array.isArray(value.notes) ? value.notes : [],
    noteGroups: Array.isArray(value.noteGroups) ? value.noteGroups : [],
    notesLoaded: Boolean(value.notesLoaded),
    preferences: value.preferences && typeof value.preferences === "object" ? value.preferences : {},
    butler: value.butler && typeof value.butler === "object" ? value.butler : {},
    ui: value.ui && typeof value.ui === "object" ? value.ui : {},
  };
}

function normalizeMeta(value: Partial<LocalSyncMeta> | null | undefined, userId: string): LocalSyncMeta {
  return {
    userId,
    lastSyncedAt: Number.isFinite(value?.lastSyncedAt) ? Number(value?.lastSyncedAt) : 0,
    localRevision: Number.isFinite(value?.localRevision) ? Number(value?.localRevision) : 0,
    serverRevision: Number.isFinite(value?.serverRevision) ? Number(value?.serverRevision) : 0,
    serverFingerprint: typeof value?.serverFingerprint === "string" ? value.serverFingerprint : "",
    queue: Array.isArray(value?.queue) ? value!.queue : [],
  };
}

export async function loadLocalWorkspace(userId: string): Promise<LocalWorkspace | null> {
  if (!userId) return null;
  const memory = memoryState.get(userId);
  if (memory) return memory;
  const stored = await idbGet<{ workspace?: Partial<LocalWorkspace> }>(STATE_STORE, userId);
  const workspace = normalizeWorkspace(stored?.workspace);
  if (workspace) memoryState.set(userId, workspace);
  return workspace;
}

export async function saveLocalWorkspace(userId: string, workspace: LocalWorkspace): Promise<void> {
  if (!userId) return;
  memoryState.set(userId, workspace);
  await idbPut(STATE_STORE, { userId, workspace });
  notifyListeners();
}

export async function loadLocalSyncMeta(userId: string): Promise<LocalSyncMeta> {
  if (!userId) return normalizeMeta(null, "");
  const memory = memoryMeta.get(userId);
  if (memory) return memory;
  const stored = await idbGet<Partial<LocalSyncMeta>>(META_STORE, userId);
  const meta = normalizeMeta(stored, userId);
  memoryMeta.set(userId, meta);
  return meta;
}

export async function saveLocalSyncMeta(userId: string, meta: LocalSyncMeta): Promise<void> {
  if (!userId) return;
  memoryMeta.set(userId, meta);
  await idbPut(META_STORE, meta);
  notifyListeners();
}

export function subscribeLocalSync(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCachedLocalWorkspace(userId: string) {
  return memoryState.get(userId) ?? null;
}

export function getCachedLocalWorkspaceForInitial(userId: string) {
  return memoryState.get(userId) ?? null;
}

export function getCachedLocalSyncMeta(userId: string) {
  return memoryMeta.get(userId) ?? normalizeMeta(null, userId);
}

export function hasPendingLocalMutations(userId: string) {
  return (memoryMeta.get(userId)?.queue.length ?? 0) > 0;
}

function serializeLocalMutation<T>(task: () => Promise<T>): Promise<T> {
  const run = localMutationChain.then(task, task);
  localMutationChain = run.then(() => undefined, () => undefined);
  return run;
}

export function applyLocalMutation(
  userId: string,
  mutation: LocalMutation,
): Promise<{ workspace: LocalWorkspace; meta: LocalSyncMeta }> {
  return serializeLocalMutation(async () => {
    const currentWorkspace = await loadLocalWorkspace(userId) ?? createEmptyWorkspace();
    const currentMeta = await loadLocalSyncMeta(userId);
    const workspace = applyMutationToWorkspace(currentWorkspace, mutation);
    const meta = enqueueMutation(currentMeta, mutation);
    await saveLocalWorkspace(userId, workspace);
    await saveLocalSyncMeta(userId, meta);
    return { workspace, meta };
  });
}

export async function replaceLocalWorkspace(
  userId: string,
  workspace: LocalWorkspace,
): Promise<void> {
  await saveLocalWorkspace(userId, workspace);
}

export function updateLocalSyncMeta(
  userId: string,
  patch: Partial<LocalSyncMeta>,
): Promise<LocalSyncMeta> {
  return serializeLocalMutation(async () => {
    const current = await loadLocalSyncMeta(userId);
    const next = { ...current, ...patch, userId };
    await saveLocalSyncMeta(userId, next);
    return next;
  });
}

export function mergeServerWorkspaceData(
  userId: string,
  patch: {
    events?: EventItem[];
    tags?: Tag[];
    notes?: NoteItem[];
    noteGroups?: NoteGroup[];
    birthdays?: BirthdayItem[];
    anniversaries?: AnniversaryItem[];
    holidays?: HolidayItem[];
    models?: ModelProfile[];
    preferences?: Record<string, unknown>;
  },
): Promise<LocalWorkspace> {
  return serializeLocalMutation(async () => {
    const current = await loadLocalWorkspace(userId) ?? createEmptyWorkspace();
    const currentMeta = await loadLocalSyncMeta(userId);
    const pendingEventIds = new Set(
      currentMeta.queue
        .map((entry) => entry.mutation)
        .filter((mutation): mutation is Extract<LocalMutation, { kind: "event.create" | "event.update" | "event.delete" | "event.restore" | "event.permanentDelete" }> =>
          mutation.kind === "event.create"
          || mutation.kind === "event.update"
          || mutation.kind === "event.delete"
          || mutation.kind === "event.restore"
          || mutation.kind === "event.permanentDelete")
        .map((mutation) => mutation.kind === "event.create" ? mutation.entity.id : mutation.id),
    );
    const pendingNoteIds = new Set(
      currentMeta.queue
        .map((entry) => entry.mutation)
        .filter((mutation): mutation is Extract<LocalMutation, { kind: "note.create" | "note.update" | "note.delete" }> =>
          mutation.kind === "note.create"
          || mutation.kind === "note.update"
          || mutation.kind === "note.delete")
        .map((mutation) => mutation.kind === "note.create" ? mutation.entity.id : mutation.id),
    );
    const pendingNoteGroupIds = new Set(
      currentMeta.queue
        .map((entry) => entry.mutation)
        .filter((mutation): mutation is Extract<LocalMutation, { kind: "noteGroup.create" | "noteGroup.update" | "noteGroup.delete" }> =>
          mutation.kind === "noteGroup.create" || mutation.kind === "noteGroup.update" || mutation.kind === "noteGroup.delete")
        .map((mutation) => mutation.kind === "noteGroup.create" ? mutation.entity.id : mutation.id),
    );
    const pendingNoteGroupDeleteIds = new Set(
      currentMeta.queue
        .map((entry) => entry.mutation)
        .filter((mutation): mutation is Extract<LocalMutation, { kind: "noteGroup.delete" }> =>
          mutation.kind === "noteGroup.delete")
        .map((mutation) => mutation.id),
    );
    const pendingPreference = currentMeta.queue.some((entry) => entry.mutation.kind === "preference.update");
    const pendingHolidayReminderSwitch = currentMeta.queue.some(
      (entry) => entry.mutation.kind === "preference.update" && "holiday_reminder_enabled" in entry.mutation.patch,
    );
    const pendingHolidayCalendarSwitch = currentMeta.queue.some(
      (entry) => entry.mutation.kind === "preference.update" && "holiday_calendar_enabled" in entry.mutation.patch,
    );
    const pendingBirthdayIds = new Set(
      currentMeta.queue
        .map((entry) => entry.mutation)
        .filter((mutation): mutation is Extract<LocalMutation, { kind: "birthday.create" | "birthday.update" | "birthday.delete" }> =>
          mutation.kind === "birthday.create"
          || mutation.kind === "birthday.update"
          || mutation.kind === "birthday.delete")
        .map((mutation) => mutation.kind === "birthday.create" ? mutation.entity.id : mutation.id),
    );
    const pendingAnniversaryIds = new Set(
      currentMeta.queue
        .map((entry) => entry.mutation)
        .filter((mutation): mutation is Extract<LocalMutation, { kind: "anniversary.create" | "anniversary.update" | "anniversary.delete" }> =>
          mutation.kind === "anniversary.create"
          || mutation.kind === "anniversary.update"
          || mutation.kind === "anniversary.delete")
        .map((mutation) => mutation.kind === "anniversary.create" ? mutation.entity.id : mutation.id),
    );
    const pendingHolidayIds = new Set(
      currentMeta.queue
        .map((entry) => entry.mutation)
        .filter((mutation): mutation is Extract<LocalMutation, { kind: "holiday.create" | "holiday.update" | "holiday.delete" | "holiday.restore" }> =>
          mutation.kind === "holiday.create"
          || mutation.kind === "holiday.update"
          || mutation.kind === "holiday.delete"
          || mutation.kind === "holiday.restore")
        .map((mutation) => mutation.kind === "holiday.create" ? mutation.entity.id : mutation.id),
    );
    const pendingModelIds = new Set(
      currentMeta.queue
        .map((entry) => entry.mutation)
        .filter((mutation): mutation is Extract<LocalMutation, { kind: "model.create" | "model.update" }> =>
          mutation.kind === "model.create" || mutation.kind === "model.update")
        .map((mutation) => mutation.kind === "model.create" ? mutation.entity.id : mutation.id),
    );
    const pendingTagIds = new Set(
      currentMeta.queue
        .map((entry) => entry.mutation)
        .filter((mutation): mutation is Extract<LocalMutation, { kind: "tag.create" | "tag.update" | "tag.delete" }> =>
          mutation.kind === "tag.create"
          || mutation.kind === "tag.update"
          || mutation.kind === "tag.delete")
        .map((mutation) => mutation.kind === "tag.create" ? mutation.entity.id : mutation.id),
    );
    const next: LocalWorkspace = {
      ...current,
      updatedAt: Date.now(),
      events: [...current.events],
      tags: [...current.tags],
      notes: [...current.notes],
      noteGroups: [...(current.noteGroups ?? [])],
      birthdays: [...current.birthdays],
      anniversaries: [...current.anniversaries],
      holidays: [...(current.holidays ?? [])],
      models: [...current.models],
      preferences: { ...(current.preferences ?? {}) },
    };
    const upsert = <T extends { id: string }>(items: T[], incoming: T[]) => {
      const byId = new Map(incoming.map((item) => [item.id, item]));
      const merged = items.map((item) => byId.get(item.id) ?? item);
      for (const item of incoming) {
        if (!items.some((entry) => entry.id === item.id)) merged.unshift(item);
      }
      return merged;
    };
    if (patch.events?.length) {
      next.events = upsert(next.events, patch.events.filter((event) => !pendingEventIds.has(event.id)));
    }
    if (patch.tags) {
      const remoteTags = patch.tags.filter((tag) => !pendingTagIds.has(tag.id));
      next.tags = sortTags([
        ...remoteTags,
        ...current.tags.filter((tag) => !pendingTagIds.has(tag.id) && !remoteTags.some((incoming) => incoming.id === tag.id)),
      ]);
    }
    if (patch.noteGroups) {
      const remoteGroups = patch.noteGroups.filter(
        (group) => !pendingNoteGroupIds.has(group.id) && !pendingNoteGroupDeleteIds.has(group.id),
      );
      next.noteGroups = upsert(next.noteGroups ?? [], remoteGroups)
        .filter((group) => !pendingNoteGroupDeleteIds.has(group.id))
        .sort((left, right) => (left.sort_order ?? 0) - (right.sort_order ?? 0));
    }
    if (patch.notes?.length) {
      next.notes = upsert(next.notes, patch.notes.filter((note) => !pendingNoteIds.has(note.id)));
      next.notesLoaded = true;
    }
    if (patch.birthdays) {
      const remoteBirthdays = patch.birthdays.filter((item) => !pendingBirthdayIds.has(item.id));
      next.birthdays = [
        ...remoteBirthdays,
        ...current.birthdays.filter((item) => !pendingBirthdayIds.has(item.id) && !remoteBirthdays.some((incoming) => incoming.id === item.id)),
      ];
    }
    if (patch.anniversaries) {
      const remoteAnniversaries = patch.anniversaries.filter((item) => !pendingAnniversaryIds.has(item.id));
      next.anniversaries = [
        ...remoteAnniversaries,
        ...current.anniversaries.filter((item) => !pendingAnniversaryIds.has(item.id) && !remoteAnniversaries.some((incoming) => incoming.id === item.id)),
      ];
    }
    if (patch.holidays) {
      const localHolidayById = new Map((current.holidays ?? []).map((item) => [item.id, item]));
      const remoteHolidays = patch.holidays.map((item) => {
        if (pendingHolidayIds.has(item.id)) return localHolidayById.get(item.id) ?? item;
        const local = localHolidayById.get(item.id);
        if (!local || item.deleted_at) return item;
        if (!pendingHolidayReminderSwitch && !pendingHolidayCalendarSwitch) return item;
        return {
          ...item,
          reminder_enabled: pendingHolidayReminderSwitch ? local.reminder_enabled : item.reminder_enabled,
          show_on_calendar: pendingHolidayCalendarSwitch ? local.show_on_calendar : item.show_on_calendar,
        };
      });
      next.holidays = [
        ...remoteHolidays,
        ...(current.holidays ?? []).filter((item) => !pendingHolidayIds.has(item.id) && !remoteHolidays.some((incoming) => incoming.id === item.id)),
      ];
    }
    if (patch.models) {
      const remoteModels = patch.models.filter((model) => !pendingModelIds.has(model.id));
      const localOnly = current.models.filter((model) => (
        pendingModelIds.has(model.id)
        ||
        !model.is_system
        && model.provider !== "limited_free"
        && !remoteModels.some((remote) => remote.id === model.id)
      ));
      next.models = [...remoteModels, ...localOnly];
    }
    if (patch.preferences && !pendingPreference) {
      next.preferences = { ...(next.preferences ?? {}), ...patch.preferences };
    }
    next.stats = calculateStats(next.events);
    await saveLocalWorkspace(userId, next);
    return next;
  });
}

export function isWorkspaceEmpty(workspace: LocalWorkspace | null | undefined) {
  if (!workspace) return true;
  return workspace.events.length === 0
    && workspace.tags.length === 0
    && workspace.birthdays.length === 0
    && workspace.anniversaries.length === 0
    && (workspace.holidays?.length ?? 0) === 0
    && workspace.notes.length === 0
    && !workspace.models.some((model) => !model.is_system && model.provider !== "limited_free")
    && Object.keys(workspace.preferences ?? {}).length === 0;
}

export function isSnapshotEmpty(snapshot: SyncSnapshot) {
  return snapshot.events.length === 0
    && snapshot.tags.length === 0
    && (snapshot.birthdays?.length ?? 0) === 0
    && (snapshot.anniversaries?.length ?? 0) === 0
    && (snapshot.holidays?.length ?? 0) === 0
    && snapshot.notes.length === 0;
}

export function applyMutationToWorkspace(workspace: LocalWorkspace, mutation: LocalMutation): LocalWorkspace {
  const next = { ...workspace, updatedAt: Date.now(), version: 1 as const };
  const replace = <T extends { id: string }>(items: T[], id: string, patch: Partial<T>) =>
    items.map((item) => item.id === id ? { ...item, ...patch } : item);
  const upsert = <T extends { id: string }>(items: T[], entity: T) => [
    entity,
    ...items.filter((item) => item.id !== entity.id),
  ];
  switch (mutation.kind) {
    case "event.create":
      next.events = upsert(workspace.events, mutation.entity);
      break;
    case "event.update":
      next.events = replace(workspace.events, mutation.id, mutation.patch);
      break;
    case "event.delete":
      next.events = replace(workspace.events, mutation.id, { status: "trashed", updated_at: new Date().toISOString() });
      break;
    case "event.restore":
      next.events = replace(workspace.events, mutation.id, { status: "pending", updated_at: new Date().toISOString() });
      break;
    case "event.permanentDelete":
      next.events = workspace.events.filter((item) => item.id !== mutation.id);
      break;
    case "note.create":
      next.notes = upsert(workspace.notes, mutation.entity);
      next.notesLoaded = true;
      break;
    case "note.update":
      next.notes = replace(workspace.notes, mutation.id, mutation.patch);
      next.notesLoaded = true;
      break;
    case "note.delete":
      next.notes = workspace.notes.filter((item) => item.id !== mutation.id);
      next.notesLoaded = true;
      break;
    case "noteGroup.create":
      next.noteGroups = upsert(workspace.noteGroups ?? [], mutation.entity).sort((left, right) => (left.sort_order ?? 0) - (right.sort_order ?? 0));
      break;
    case "noteGroup.update":
      next.noteGroups = (workspace.noteGroups ?? []).map((item) => item.id === mutation.id ? { ...item, ...mutation.patch } : item);
      break;
    case "noteGroup.delete":
      next.noteGroups = (workspace.noteGroups ?? []).filter((item) => item.id !== mutation.id);
      next.notes = workspace.notes.map((item) => item.group_id === mutation.id ? { ...item, group_id: null } : item);
      break;
    case "birthday.create":
      next.birthdays = upsert(workspace.birthdays, mutation.entity);
      break;
    case "birthday.update":
      next.birthdays = replace(workspace.birthdays, mutation.id, mutation.patch);
      break;
    case "birthday.delete":
      next.birthdays = workspace.birthdays.filter((item) => item.id !== mutation.id);
      break;
    case "anniversary.create":
      next.anniversaries = upsert(workspace.anniversaries, mutation.entity);
      break;
    case "anniversary.update":
      next.anniversaries = replace(workspace.anniversaries, mutation.id, mutation.patch);
      break;
    case "anniversary.delete":
      next.anniversaries = workspace.anniversaries.filter((item) => item.id !== mutation.id);
      break;
    case "holiday.create":
      next.holidays = upsert(workspace.holidays ?? [], mutation.entity);
      break;
    case "holiday.update":
      next.holidays = replace(workspace.holidays ?? [], mutation.id, mutation.patch);
      break;
    case "holiday.delete":
      next.holidays = replace(workspace.holidays ?? [], mutation.id, { deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      break;
    case "holiday.restore":
      next.holidays = replace(workspace.holidays ?? [], mutation.id, { deleted_at: null, updated_at: new Date().toISOString() });
      break;
    case "tag.create":
      next.tags = sortTags(upsert(workspace.tags, mutation.entity));
      break;
    case "tag.update":
      next.tags = sortTags(replace(workspace.tags, mutation.id, mutation.patch));
      break;
    case "tag.delete":
      next.tags = replace(workspace.tags, mutation.id, { deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      break;
    case "model.create":
      next.models = mutation.entity.is_default
        ? [mutation.entity, ...workspace.models.map((model) => model.id === mutation.entity.id ? model : { ...model, is_default: false })]
        : upsert(workspace.models, mutation.entity);
      break;
    case "model.update":
      next.models = workspace.models.map((model) => {
        if (model.id === mutation.id) return { ...model, ...mutation.patch };
        return mutation.patch.is_default ? { ...model, is_default: false } : model;
      });
      break;
    case "preference.update":
      next.preferences = { ...(workspace.preferences ?? {}), ...mutation.patch };
      break;
  }
  next.stats = calculateStats(next.events);
  return next;
}

export function calculateStats(events: EventItem[]): Stats {
  const now = Date.now();
  const actionable = (event: EventItem) => !["done", "archived", "trashed"].includes(event.status);
  const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const todayKey = dayKey(new Date(now));
  return {
    total: events.filter((event) => event.status !== "trashed").length,
    pending: events.filter((event) => event.status === "pending" || event.status === "in_progress").length,
    done: events.filter((event) => event.status === "done" || event.status === "archived").length,
    overdue: events.filter((event) => actionable(event) && new Date(event.deadline_at).getTime() < now).length,
    due_today: events.filter((event) => actionable(event) && dayKey(new Date(event.deadline_at)) === todayKey).length,
    due_soon: events.filter((event) => {
      const remaining = new Date(event.deadline_at).getTime() - now;
      return actionable(event) && remaining >= 0 && remaining <= 3 * 24 * 3600 * 1000;
    }).length,
    low_confidence: events.filter((event) => event.confidence < 0.7).length,
  };
}

export function enqueueMutation(meta: LocalSyncMeta, mutation: LocalMutation): LocalSyncMeta {
  return {
    ...meta,
    localRevision: meta.localRevision + 1,
    queue: [...meta.queue, {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      createdAt: Date.now(),
      attempts: 0,
      mutation,
    }],
  };
}

export function commitServerEventAction(
  userId: string,
  eventId: string,
  serverEvent: EventItem | null,
): Promise<LocalWorkspace> {
  return serializeLocalMutation(async () => {
    const currentWorkspace = await loadLocalWorkspace(userId) ?? createEmptyWorkspace();
    const currentMeta = await loadLocalSyncMeta(userId);
    const events = serverEvent
      ? (currentWorkspace.events.some((item) => item.id === serverEvent.id)
          ? currentWorkspace.events.map((item) => (item.id === serverEvent.id ? { ...item, ...serverEvent } : item))
          : [serverEvent, ...currentWorkspace.events])
      : currentWorkspace.events.map((item) => (
          item.id === eventId ? { ...item, status: "trashed" as const, updated_at: new Date().toISOString() } : item
        ));
    const workspace: LocalWorkspace = {
      ...currentWorkspace,
      version: 1,
      updatedAt: Date.now(),
      events,
      stats: calculateStats(events),
    };
    const queue = currentMeta.queue.filter((entry) => {
      const mutation = entry.mutation;
      const sameId = ("id" in mutation && mutation.id === eventId)
        || ("entity" in mutation && mutation.entity.id === eventId);
      if (!sameId) return true;
      return mutation.kind !== "event.update"
        && mutation.kind !== "event.delete"
        && mutation.kind !== "event.restore";
    });
    await saveLocalWorkspace(userId, workspace);
    await saveLocalSyncMeta(userId, {
      ...currentMeta,
      localRevision: currentMeta.localRevision + 1,
      queue,
    });
    return workspace;
  });
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, stableValue(entry)]),
  );
}

function comparableDate(value: unknown) {
  if (!value) return null;
  const timestamp = parseServerDateTime(String(value)).getTime();
  return Number.isFinite(timestamp) ? timestamp : String(value);
}

function comparableEvent(event: EventItem) {
  const reminderEnabled = Boolean(event.reminder_enabled);
  const issuedAt = comparableDate(event.issued_at);
  const startAt = comparableDate(event.start_at);
  return {
    id: event.id,
    title: event.title || "未命名事件",
    deadline_at: comparableDate(event.deadline_at),
    start_at: startAt === issuedAt ? null : startAt,
    reminder_enabled: reminderEnabled,
    reminder_at: reminderEnabled ? comparableDate(event.reminder_at) : null,
    status: event.status || "pending",
    priority: event.priority || "normal",
    tag_id: event.tag_id ?? null,
    source_id: event.source_id ?? null,
    confidence: Math.round(Number(event.confidence ?? 0) * 100) / 100,
    extraction_method: event.extraction_method || "manual",
    location: event.location ? event.location : null,
    participants: Array.isArray(event.participants) ? [...event.participants].sort() : [],
    source_quote: event.source_quote ? event.source_quote : null,
    warnings: Array.isArray(event.warnings) ? [...event.warnings].sort() : [],
    notes: event.notes ? event.notes : null,
    note_images: Array.isArray(event.note_images) ? event.note_images.map(comparableImageUrl).filter(Boolean).sort() : [],
    timezone: canonicalTimeZone(event.timezone) || canonicalTimeZone(snapshotZoneFallback) || "Asia/Shanghai",
  };
}

let snapshotZoneFallback = "";

function comparableImageUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  const marker = "/notes/assets/";
  const idx = trimmed.indexOf(marker);
  return idx >= 0 ? trimmed.slice(idx) : trimmed;
}

function comparableTag(tag: Tag) {
  return {
    id: tag.id,
    name: tag.name,
    color: tag.color,
    parent_id: tag.parent_id ?? null,
    deleted: Boolean(tag.deleted_at),
  };
}

function comparableBirthday(item: BirthdayItem) {
  return {
    id: item.id,
    name: item.name,
    calendar_type: item.calendar_type,
    birth_month: item.birth_month,
    birth_day: item.birth_day,
    birth_year: item.birth_year ?? null,
    is_leap_month: Boolean(item.is_leap_month),
    reminder_enabled: Boolean(item.reminder_enabled),
    reminder_time: item.reminder_time || "10:00",
    reminder_days_before: Math.max(0, Math.min(30, Number(item.reminder_days_before) || 0)),
    notes: item.notes || "",
  };
}

function comparableAnniversary(item: AnniversaryItem) {
  return {
    id: item.id,
    name: item.name,
    calendar_type: item.calendar_type,
    anniversary_month: item.anniversary_month,
    anniversary_day: item.anniversary_day,
    anniversary_year: item.anniversary_year ?? null,
    is_leap_month: Boolean(item.is_leap_month),
    reminder_enabled: Boolean(item.reminder_enabled),
    reminder_time: item.reminder_time || "10:00",
    reminder_days_before: Math.max(0, Math.min(30, Number(item.reminder_days_before) || 0)),
    notes: item.notes || "",
  };
}

function comparableHoliday(item: HolidayItem) {
  return {
    id: item.id,
    name: item.name,
    calendar_type: item.calendar_type,
    month: item.month,
    day: item.day,
    is_leap_month: Boolean(item.is_leap_month),
    builtin_key: item.builtin_key ?? null,
    reminder_enabled: Boolean(item.reminder_enabled),
    reminder_time: item.reminder_time || "10:00",
    reminder_days_before: Math.max(0, Math.min(30, Number(item.reminder_days_before) || 0)),
    show_on_calendar: Boolean(item.show_on_calendar),
    notes: item.notes || "",
    deleted: Boolean(item.deleted_at),
  };
}

function comparableNote(note: NoteItem) {
  return {
    id: note.id,
    title: note.title || "未命名笔记",
    content_html: note.content_html || "",
    tags: Array.isArray(note.tags) ? note.tags.filter((t): t is string => typeof t === "string").sort() : [],
    group_id: note.group_id ?? null,
    linked_event_id: note.linked_event_id ?? null,
    pinned: Boolean(note.pinned),
    knowledge_enabled: note.knowledge_enabled !== false,
  };
}

function comparableSnapshot(snapshot: SyncSnapshot) {
  snapshotZoneFallback = snapshot.preferences?.timezone || "Asia/Shanghai";
  const sortById = <T extends { id: string }>(items: T[]) =>
    items.map(stableValue).sort((left, right) =>
      String((left as { id: string }).id).localeCompare(String((right as { id: string }).id)));
  const eventIds = new Set(snapshot.events.map((event) => event.id));
  const tagIds = new Set(snapshot.tags.map((tag) => tag.id));
  const groupIds = new Set((snapshot.note_groups ?? []).map((group) => group.id));
  return stableValue({
    events: sortById(snapshot.events.map((event) => comparableEvent({
      ...event,
      tag_id: event.tag_id && tagIds.has(event.tag_id) ? event.tag_id : null,
      source_id: event.source_id ?? null,
    }))),
    note_groups: sortById((snapshot.note_groups ?? []).map((group) => ({ id: group.id, name: group.name, color: group.color, sort_order: group.sort_order ?? 0 }))),
    tags: sortById(snapshot.tags.map(comparableTag)),
    birthdays: sortById((snapshot.birthdays ?? []).map(comparableBirthday)),
    anniversaries: sortById((snapshot.anniversaries ?? []).map(comparableAnniversary)),
    holidays: sortById((snapshot.holidays ?? []).map(comparableHoliday)),
    notes: sortById(snapshot.notes.map((note) => comparableNote({
      ...note,
      linked_event_id: note.linked_event_id && eventIds.has(note.linked_event_id) ? note.linked_event_id : null,
      group_id: note.group_id && groupIds.has(note.group_id) ? note.group_id : null,
    }))),
    preferences: {
      knowledge_auto_refine: snapshot.preferences?.knowledge_auto_refine ?? true,
      holiday_reminder_enabled: snapshot.preferences?.holiday_reminder_enabled ?? true,
      holiday_calendar_enabled: snapshot.preferences?.holiday_calendar_enabled ?? true,
      timezone: canonicalTimeZone(snapshot.preferences?.timezone) || "Asia/Shanghai",
    },
  });
}

export function toSyncSnapshot(workspace: LocalWorkspace): SyncSnapshot {
  return {
    events: workspace.events,
    tags: workspace.tags,
    note_groups: workspace.noteGroups ?? [],
    birthdays: workspace.birthdays ?? [],
    anniversaries: workspace.anniversaries ?? [],
    holidays: workspace.holidays ?? [],
    notes: workspace.notes.map((note) => {
      const groupIds = new Set((workspace.noteGroups ?? []).map((g) => g.id));
      return { ...note, group_id: note.group_id && groupIds.has(note.group_id) ? note.group_id : null };
    }),
    preferences: {
      knowledge_auto_refine: workspace.preferences?.knowledge_auto_refine !== false,
      holiday_reminder_enabled: workspace.preferences?.holiday_reminder_enabled !== false,
      holiday_calendar_enabled: workspace.preferences?.holiday_calendar_enabled !== false,
      timezone: canonicalTimeZone(typeof workspace.preferences?.timezone === "string" ? workspace.preferences.timezone : "")
        || canonicalTimeZone(typeof window !== "undefined" ? readStoredAppTimeZone() : "")
        || "Asia/Shanghai",
    },
  };
}

function readStoredAppTimeZone(): string {
  try {
    return window.localStorage.getItem("event_schedule_timezone_v1") || "";
  } catch {
    return "";
  }
}

export function localSnapshotFingerprint(snapshot: SyncSnapshot) {
  return JSON.stringify(comparableSnapshot(snapshot));
}

export function localSnapshotContentFingerprint(snapshot: SyncSnapshot, baseline = "") {
  const current = comparableSnapshot(snapshot) as unknown as Record<string, unknown>;
  let baselineShape: Record<string, unknown> | null = null;
  try {
    const parsed = baseline ? JSON.parse(baseline) as unknown : null;
    baselineShape = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    baselineShape = null;
  }
  const keys = baselineShape
    ? Object.keys(baselineShape)
    : ["events", "tags", "birthdays", "anniversaries", "note_groups", "notes", "preferences"];
  const projected: Record<string, unknown> = {};
  for (const key of keys) {
    if (key === "holidays") continue;
    if (key === "preferences") {
      const baselinePreferences = baselineShape?.preferences;
      if (baselinePreferences && typeof baselinePreferences === "object" && !Array.isArray(baselinePreferences)) {
        const preferenceKeys = Object.keys(baselinePreferences as Record<string, unknown>);
        projected.preferences = Object.fromEntries(
          preferenceKeys.map((preferenceKey) => [
            preferenceKey,
            preferenceKey === "knowledge_auto_refine"
              ? snapshot.preferences?.knowledge_auto_refine ?? true
              : preferenceKey === "timezone"
                ? snapshot.preferences?.timezone ?? ""
                : preferenceKey === "holiday_reminder_enabled"
                  ? snapshot.preferences?.holiday_reminder_enabled ?? true
                  : preferenceKey === "holiday_calendar_enabled"
                    ? snapshot.preferences?.holiday_calendar_enabled ?? true
                    : undefined,
          ]).filter(([, value]) => value !== undefined),
        );
      } else if (current.preferences) {
        projected.preferences = {
          knowledge_auto_refine: snapshot.preferences?.knowledge_auto_refine ?? true,
          holiday_reminder_enabled: snapshot.preferences?.holiday_reminder_enabled ?? true,
          holiday_calendar_enabled: snapshot.preferences?.holiday_calendar_enabled ?? true,
          timezone: snapshot.preferences?.timezone ?? "",
        };
      }
      continue;
    }
    if (key in current) projected[key] = current[key];
  }
  return JSON.stringify(stableValue(projected));
}

export function isLegacySnapshotFingerprint(value: string) {
  if (!value) return false;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object") return false;
    const record = parsed as Record<string, unknown>;
    if (!("preferences" in record)) return true;
    const preferences = record.preferences;
    return Boolean(
      preferences
      && typeof preferences === "object"
      && !("holiday_reminder_enabled" in (preferences as Record<string, unknown>))
      && !("holiday_calendar_enabled" in (preferences as Record<string, unknown>)),
    );
  } catch {
    return false;
  }
}

export function workspaceFromRemote(
  remote: SyncSnapshot,
  current: LocalWorkspace,
): LocalWorkspace {
  return {
    ...current,
    version: 1,
    updatedAt: Date.now(),
    events: remote.events,
    tags: sortTags(remote.tags),
    noteGroups: remote.note_groups ?? [],
    birthdays: remote.birthdays ?? [],
    anniversaries: remote.anniversaries ?? [],
    holidays: remote.holidays ?? [],
    notes: remote.notes,
    notesLoaded: true,
    stats: calculateStats(remote.events),
    preferences: {
      ...(current.preferences ?? {}),
      knowledge_auto_refine: remote.preferences?.knowledge_auto_refine !== false,
      holiday_reminder_enabled: remote.preferences?.holiday_reminder_enabled !== false,
      holiday_calendar_enabled: remote.preferences?.holiday_calendar_enabled !== false,
      timezone: remote.preferences?.timezone || current.preferences?.timezone || "",
    },
  };
}

export function workspacesEqual(workspace: LocalWorkspace, remote: SyncSnapshot) {
  return localSnapshotFingerprint(toSyncSnapshot(workspace)) === localSnapshotFingerprint(remote);
}

function comparableSnapshotParts(snapshot: SyncSnapshot) {
  return comparableSnapshot(snapshot) as unknown as {
    events: Array<{ id: string }>;
    tags: Array<{ id: string }>;
    birthdays: Array<{ id: string }>;
    anniversaries: Array<{ id: string }>;
    holidays: Array<{ id: string }>;
    notes: Array<{ id: string }>;
    preferences: {
      knowledge_auto_refine: boolean;
      holiday_reminder_enabled: boolean;
      holiday_calendar_enabled: boolean;
    };
  };
}

function snapshotIsSubset(left: SyncSnapshot, right: SyncSnapshot) {
  const leftParts = comparableSnapshotParts(left);
  const rightParts = comparableSnapshotParts(right);
  if (JSON.stringify(leftParts.preferences) !== JSON.stringify(rightParts.preferences)) {
    return false;
  }
  const containsAll = (leftItems: Array<{ id: string }>, rightItems: Array<{ id: string }>) => {
    const rightById = new Map(rightItems.map((item) => [item.id, JSON.stringify(item)]));
    return leftItems.every((item) => rightById.get(item.id) === JSON.stringify(item));
  };
  return containsAll(leftParts.events, rightParts.events)
    && containsAll(leftParts.tags, rightParts.tags)
    && containsAll(leftParts.birthdays, rightParts.birthdays)
    && containsAll(leftParts.anniversaries, rightParts.anniversaries)
    && containsAll(leftParts.holidays, rightParts.holidays)
    && containsAll(leftParts.notes, rightParts.notes);
}

export function isWorkspaceSubsetOfRemote(workspace: LocalWorkspace, remote: SyncSnapshot) {
  return snapshotIsSubset(toSyncSnapshot(workspace), remote);
}

export function isRemoteSubsetOfWorkspace(workspace: LocalWorkspace, remote: SyncSnapshot) {
  return snapshotIsSubset(remote, toSyncSnapshot(workspace));
}

export interface WorkspaceDiffBucket {
  local: number;
  remote: number;
  changed: number;
  localOnly: number;
  remoteOnly: number;
}

export interface WorkspaceDiffExample {
  label: string;
  detail: string;
}

export interface WorkspaceDiffSummary {
  events: WorkspaceDiffBucket;
  tags: WorkspaceDiffBucket;
  birthdays: WorkspaceDiffBucket;
  anniversaries: WorkspaceDiffBucket;
  holidays: WorkspaceDiffBucket;
  notes: WorkspaceDiffBucket;
  noteGroups: WorkspaceDiffBucket;
}

export function workspaceDiffSummary(workspace: LocalWorkspace, remote: SyncSnapshot): WorkspaceDiffSummary {
  const localComparable = comparableSnapshot(toSyncSnapshot(workspace)) as unknown as {
    events: Array<{ id: string }>;
    tags: Array<{ id: string }>;
    birthdays: Array<{ id: string }>;
    anniversaries: Array<{ id: string }>;
    holidays: Array<{ id: string }>;
    notes: Array<{ id: string }>;
    note_groups: Array<{ id: string }>;
  };
  const remoteComparable = comparableSnapshot(remote) as unknown as typeof localComparable;
  const compareBucket = (left: Array<{ id: string }>, right: Array<{ id: string }>): WorkspaceDiffBucket => {
    const leftById = new Map(left.map((item) => [item.id, JSON.stringify(item)]));
    const rightById = new Map(right.map((item) => [item.id, JSON.stringify(item)]));
    let changed = 0;
    let localOnly = 0;
    let remoteOnly = 0;
    for (const [id, leftJson] of leftById) {
      const rightJson = rightById.get(id);
      if (rightJson === undefined) localOnly += 1;
      else if (rightJson !== leftJson) changed += 1;
    }
    for (const id of rightById.keys()) {
      if (!leftById.has(id)) remoteOnly += 1;
    }
    return {
      local: left.length,
      remote: right.length,
      changed,
      localOnly,
      remoteOnly,
    };
  };
  const summary: WorkspaceDiffSummary = {
    events: compareBucket(localComparable.events, remoteComparable.events),
    tags: compareBucket(localComparable.tags, remoteComparable.tags),
    birthdays: compareBucket(localComparable.birthdays, remoteComparable.birthdays),
    anniversaries: compareBucket(localComparable.anniversaries, remoteComparable.anniversaries),
    holidays: compareBucket(localComparable.holidays, remoteComparable.holidays),
    notes: compareBucket(localComparable.notes, remoteComparable.notes),
    noteGroups: compareBucket(localComparable.note_groups, remoteComparable.note_groups),
  };
  (summary as WorkspaceDiffSummary & { examples?: WorkspaceDiffExample[] }).examples = collectWorkspaceDiffExamples(
    localComparable as unknown as Record<string, Array<Record<string, unknown>>>,
    remoteComparable as unknown as Record<string, Array<Record<string, unknown>>>,
  );
  return summary;
}

function collectWorkspaceDiffExamples(
  left: Record<string, Array<Record<string, unknown>>>,
  right: Record<string, Array<Record<string, unknown>>>,
): WorkspaceDiffExample[] {
  const buckets: Array<[string, string, Array<Record<string, unknown>>, Array<Record<string, unknown>>]> = [
    ["事件", "title", left.events ?? [], right.events ?? []],
    ["笔记", "title", left.notes ?? [], right.notes ?? []],
    ["生日", "name", left.birthdays ?? [], right.birthdays ?? []],
    ["纪念日", "name", left.anniversaries ?? [], right.anniversaries ?? []],
    ["标签", "name", left.tags ?? [], right.tags ?? []],
    ["笔记分组", "name", left.note_groups ?? [], right.note_groups ?? []],
  ];
  const result: WorkspaceDiffExample[] = [];
  for (const [label, titleKey, localItems, remoteItems] of buckets) {
    const localMap = new Map(localItems.map((item) => [String(item.id), item]));
    const remoteMap = new Map(remoteItems.map((item) => [String(item.id), item]));
    for (const [id, item] of localMap) {
      if (result.length >= 6) return result;
      const other = remoteMap.get(id);
      const name = String(item[titleKey] || "未命名");
      if (!other) {
        result.push({ label, detail: `「${name}」仅在本地` });
      } else if (JSON.stringify(item) !== JSON.stringify(other)) {
        const fields = Object.keys(item).filter((key) => JSON.stringify(item[key]) !== JSON.stringify(other[key]));
        result.push({ label, detail: `「${name}」内容不同（${fields.slice(0, 3).join("、")}）` });
      }
    }
    for (const [id, item] of remoteMap) {
      if (result.length >= 6) return result;
      if (!localMap.has(id)) {
        result.push({ label, detail: `「${String(item[titleKey] || "未命名")}」仅在云端` });
      }
    }
  }
  return result;
}

function pendingIdsFor(meta: LocalSyncMeta, kinds: LocalMutation["kind"][]) {
  const kindSet = new Set(kinds);
  const ids = new Set<string>();
  for (const entry of meta.queue) {
    const mutation = entry.mutation;
    if (!kindSet.has(mutation.kind)) continue;
    if ("id" in mutation) {
      ids.add(mutation.id);
    } else if ("entity" in mutation) {
      ids.add(mutation.entity.id);
    }
  }
  return ids;
}

export async function restoreFromRemoteSnapshot(
  userId: string,
  remote: SyncSnapshot,
): Promise<LocalWorkspace> {
  return serializeLocalMutation(async () => {
    const current = await loadLocalWorkspace(userId) ?? createEmptyWorkspace();
    const meta = await loadLocalSyncMeta(userId);
    const pendingEventIds = pendingIdsFor(meta, [
      "event.create",
      "event.update",
      "event.delete",
      "event.restore",
      "event.permanentDelete",
    ]);
    const pendingNoteIds = pendingIdsFor(meta, ["note.create", "note.update", "note.delete"]);
    const pendingNoteGroupIds = pendingIdsFor(meta, ["noteGroup.create", "noteGroup.update", "noteGroup.delete"]);
    const pendingTagIds = pendingIdsFor(meta, ["tag.create", "tag.update", "tag.delete"]);
    const pendingBirthdayIds = pendingIdsFor(meta, ["birthday.create", "birthday.update", "birthday.delete"]);
    const pendingAnniversaryIds = pendingIdsFor(meta, ["anniversary.create", "anniversary.update", "anniversary.delete"]);
    const pendingHolidayIds = pendingIdsFor(meta, ["holiday.create", "holiday.update", "holiday.delete", "holiday.restore"]);
    const pendingPreference = meta.queue.some((entry) => entry.mutation.kind === "preference.update");
    const next: LocalWorkspace = {
      ...current,
      version: 1,
      updatedAt: Date.now(),
      events: [
        ...current.events.filter((item) => pendingEventIds.has(item.id)),
        ...remote.events.filter((item) => !pendingEventIds.has(item.id)),
      ],
      tags: sortTags([
        ...current.tags.filter((item) => pendingTagIds.has(item.id)),
        ...remote.tags.filter((item) => !pendingTagIds.has(item.id)),
      ]),
      noteGroups: [
        ...(current.noteGroups ?? []).filter((item) => pendingNoteGroupIds.has(item.id)),
        ...(remote.note_groups ?? []).filter((item) => !pendingNoteGroupIds.has(item.id)),
      ],
      birthdays: [
        ...current.birthdays.filter((item) => pendingBirthdayIds.has(item.id)),
        ...(remote.birthdays ?? []).filter((item) => !pendingBirthdayIds.has(item.id)),
      ],
      anniversaries: [
        ...current.anniversaries.filter((item) => pendingAnniversaryIds.has(item.id)),
        ...(remote.anniversaries ?? []).filter((item) => !pendingAnniversaryIds.has(item.id)),
      ],
      holidays: [
        ...(current.holidays ?? []).filter((item) => pendingHolidayIds.has(item.id)),
        ...(remote.holidays ?? []).filter((item) => !pendingHolidayIds.has(item.id)),
      ],
      notes: [
        ...current.notes.filter((item) => pendingNoteIds.has(item.id)),
        ...remote.notes.filter((item) => !pendingNoteIds.has(item.id)),
      ],
      notesLoaded: true,
      preferences: pendingPreference
        ? current.preferences
        : { ...(current.preferences ?? {}), ...(remote.preferences ?? {}) },
    };
    next.stats = calculateStats(next.events);
    await saveLocalWorkspace(userId, next);
    return next;
  });
}

export function makeLocalId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
