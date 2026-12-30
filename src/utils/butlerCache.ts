import type {
  ButlerAttachment,
  ButlerConversation,
  ButlerGeneratedFile,
  ButlerMessage,
  ButlerTurn,
  EventItem,
} from "../types";

const BUTLER_CACHE_PREFIX = "event_schedule_butler_cache_v1:";
const BUTLER_IDB_NAME = "event_schedule_butler_cache";
const BUTLER_IDB_STORE = "cache";
const BUTLER_IDB_VERSION = 1;
const BUTLER_WRITE_DEBOUNCE_MS = 120;
const MAX_CACHED_CONVERSATIONS = 30;
const MAX_CACHED_MESSAGES_PER_CONVERSATION = 200;
let cacheDbPromise: Promise<IDBDatabase | null> | null = null;
const pendingWrites = new Map<string, ButlerLocalCache>();
const writeTimers = new Map<string, ReturnType<typeof setTimeout>>();

export interface ButlerLocalCache {
  version: 1;
  updatedAt: number;
  activeConversationId: string | null;
  conversations: ButlerConversation[];
  messagesByConversation: Record<string, ButlerMessage[]>;
  turnsByConversation?: Record<string, ButlerTurn[]>;
  syncCursor?: number;
}

function cacheKey(userId: string) {
  return `${BUTLER_CACHE_PREFIX}${userId}`;
}

function openButlerCacheDb() {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  if (cacheDbPromise) return cacheDbPromise;
  cacheDbPromise = new Promise((resolve) => {
    const request = window.indexedDB.open(BUTLER_IDB_NAME, BUTLER_IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BUTLER_IDB_STORE)) {
        db.createObjectStore(BUTLER_IDB_STORE, { keyPath: "userId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return cacheDbPromise;
}

function normalizeButlerCache(parsed: Partial<ButlerLocalCache> | null | undefined): ButlerLocalCache | null {
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.conversations)) {
    return null;
  }
  const messagesByConversation: Record<string, ButlerMessage[]> = {};
  if (parsed.messagesByConversation && typeof parsed.messagesByConversation === "object") {
    for (const [convId, list] of Object.entries(parsed.messagesByConversation)) {
      if (Array.isArray(list)) {
        messagesByConversation[convId] = list;
      }
    }
  }
  const turnsByConversation: Record<string, ButlerTurn[]> = {};
  if (parsed.turnsByConversation && typeof parsed.turnsByConversation === "object") {
    for (const [convId, list] of Object.entries(parsed.turnsByConversation)) {
      if (Array.isArray(list)) {
        turnsByConversation[convId] = list;
      }
    }
  }
  return {
    version: 1,
    updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
    activeConversationId: typeof parsed.activeConversationId === "string" ? parsed.activeConversationId : null,
    conversations: parsed.conversations,
    messagesByConversation,
    turnsByConversation,
    syncCursor:
      typeof parsed.syncCursor === "number" && Number.isFinite(parsed.syncCursor)
        ? Math.max(0, Math.floor(parsed.syncCursor))
        : 0,
  };
}

function sanitizeAttachmentsForStorage(attachments?: ButlerAttachment[]): ButlerAttachment[] | undefined {
  if (!attachments || !attachments.length) return undefined;
  return attachments.map((att) => ({
    name: att.name,
    kind: att.kind,
    source_id: att.source_id ?? null,
    // Strip transient blob: URLs because they do not survive page reloads
    ...(att.preview_url && !att.preview_url.startsWith("blob:") ? { preview_url: att.preview_url } : {}),
  }));
}

function sanitizeMessagesForStorage(messages: ButlerMessage[]): ButlerMessage[] {
  return messages
    .filter((item) => !item.id.startsWith("pending-"))
    .slice(-MAX_CACHED_MESSAGES_PER_CONVERSATION)
    .map((item) => {
      const sanitizedAttachments = sanitizeAttachmentsForStorage(item.attachments);
      return {
        ...item,
        files: Array.isArray(item.files) ? item.files : [],
        ...(sanitizedAttachments ? { attachments: sanitizedAttachments } : {}),
      };
    });
}

function buildPrunedCache(cache: ButlerLocalCache, maxConversations: number): ButlerLocalCache {
  const allowedIds = new Set(cache.conversations.slice(0, maxConversations).map((item) => item.id));
  if (cache.activeConversationId) {
    allowedIds.add(cache.activeConversationId);
  }
  const nextMessages: Record<string, ButlerMessage[]> = {};
  for (const [convId, msgs] of Object.entries(cache.messagesByConversation)) {
    if (!allowedIds.has(convId)) continue;
    nextMessages[convId] = sanitizeMessagesForStorage(msgs);
  }
  const nextTurns: Record<string, ButlerTurn[]> = {};
  for (const [convId, turns] of Object.entries(cache.turnsByConversation ?? {})) {
    if (allowedIds.has(convId)) {
      nextTurns[convId] = turns;
    }
  }
  return {
    version: 1,
    updatedAt: cache.updatedAt,
    activeConversationId: cache.activeConversationId,
    conversations: cache.conversations,
    messagesByConversation: nextMessages,
    turnsByConversation: nextTurns,
    syncCursor: cache.syncCursor ?? 0,
  };
}

export function readButlerCache(userId: string): ButlerLocalCache | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(cacheKey(userId));
    if (!raw) return null;
    return normalizeButlerCache(JSON.parse(raw) as Partial<ButlerLocalCache>);
  } catch {
    return null;
  }
}

function writeLegacyButlerCache(userId: string, cache: ButlerLocalCache): void {
  if (!userId || typeof window === "undefined") return;
  const limits = [MAX_CACHED_CONVERSATIONS, 10, 3, 1];
  for (const limit of limits) {
    try {
      const payload = buildPrunedCache(cache, limit);
      window.localStorage.setItem(cacheKey(userId), JSON.stringify(payload));
      return;
    } catch {
      // Retry with fewer cached conversations if localStorage quota is tight
    }
  }
}

async function readIndexedButlerCache(userId: string): Promise<ButlerLocalCache | null> {
  const db = await openButlerCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const request = db.transaction(BUTLER_IDB_STORE, "readonly").objectStore(BUTLER_IDB_STORE).get(userId);
      request.onsuccess = () => {
        const record = request.result as { cache?: Partial<ButlerLocalCache> } | undefined;
        resolve(normalizeButlerCache(record?.cache));
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIndexedButlerCache(userId: string, cache: ButlerLocalCache): Promise<boolean> {
  const db = await openButlerCacheDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const transaction = db.transaction(BUTLER_IDB_STORE, "readwrite");
      transaction.objectStore(BUTLER_IDB_STORE).put({ userId, cache });
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => resolve(false);
      transaction.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function flushButlerCacheWrite(userId: string) {
  const cache = pendingWrites.get(userId);
  pendingWrites.delete(userId);
  if (!cache) return;
  const saved = await writeIndexedButlerCache(userId, cache);
  if (saved) {
    try {
      window.localStorage.removeItem(cacheKey(userId));
    } catch {
      // Ignore storage cleanup failures after the IndexedDB write succeeded.
    }
    return;
  }
  writeLegacyButlerCache(userId, cache);
}

export async function loadButlerCache(userId: string): Promise<ButlerLocalCache | null> {
  if (!userId || typeof window === "undefined") return null;
  const indexed = await readIndexedButlerCache(userId);
  const legacy = readButlerCache(userId);
  if (legacy && (!indexed || legacy.updatedAt > indexed.updatedAt)) {
    writeButlerCache(userId, legacy);
    return legacy;
  }
  if (indexed) {
    try {
      window.localStorage.removeItem(cacheKey(userId));
    } catch {
      // Ignore cleanup failures when the IndexedDB cache is authoritative.
    }
  }
  return indexed;
}

export function writeButlerCache(userId: string, cache: ButlerLocalCache): void {
  if (!userId || typeof window === "undefined") return;
  pendingWrites.set(userId, cache);
  const existingTimer = writeTimers.get(userId);
  if (existingTimer) clearTimeout(existingTimer);
  const timer = setTimeout(() => {
    writeTimers.delete(userId);
    void flushButlerCacheWrite(userId);
  }, BUTLER_WRITE_DEBOUNCE_MS);
  writeTimers.set(userId, timer);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    for (const [userId, timer] of writeTimers) {
      clearTimeout(timer);
      void flushButlerCacheWrite(userId);
    }
    writeTimers.clear();
  });
}

function areFilesEqual(left: ButlerGeneratedFile[] | undefined, right: ButlerGeneratedFile[] | undefined): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id
      || x.name !== y.name
      || x.mime_type !== y.mime_type
      || x.size !== y.size
      || x.modified_at !== y.modified_at
      || x.download_url !== y.download_url
    ) {
      return false;
    }
  }
  return true;
}

function areAttachmentsEqual(left: ButlerAttachment[] | undefined, right: ButlerAttachment[] | undefined): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    // Intentionally ignore transient client-side preview_url
    if (x.name !== y.name || x.kind !== y.kind || (x.source_id ?? null) !== (y.source_id ?? null)) {
      return false;
    }
  }
  return true;
}

function areCreatedEventsEqual(left: EventItem[] | undefined, right: EventItem[] | undefined): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id
      || x.title !== y.title
      || x.deadline_at !== y.deadline_at
      || x.start_at !== y.start_at
      || x.status !== y.status
      || x.priority !== y.priority
      || x.tag_id !== y.tag_id
      || Boolean(x.reminder_enabled) !== Boolean(y.reminder_enabled)
      || (x.reminder_at ?? null) !== (y.reminder_at ?? null)
      || x.updated_at !== y.updated_at
    ) {
      return false;
    }
  }
  return true;
}

function areCreatedBirthdaysEqual(left: ButlerMessage["created_birthdays"], right: ButlerMessage["created_birthdays"]): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id
      || x.name !== y.name
      || x.calendar_type !== y.calendar_type
      || x.birth_month !== y.birth_month
      || x.birth_day !== y.birth_day
      || x.birth_year !== y.birth_year
      || Boolean(x.is_leap_month) !== Boolean(y.is_leap_month)
      || Boolean(x.reminder_enabled) !== Boolean(y.reminder_enabled)
      || x.reminder_time !== y.reminder_time
      || x.notes !== y.notes
      || x.updated_at !== y.updated_at
    ) {
      return false;
    }
  }
  return true;
}

function areStringListsEqual(left: string[] | undefined, right: string[] | undefined): boolean {
  const a = left ?? [];
  const b = right ?? [];
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function areButlerConversationsEqual(
  left: ButlerConversation[],
  right: ButlerConversation[],
): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i];
    const b = right[i];
    if (
      a.id !== b.id
      || a.title !== b.title
      || a.created_at !== b.created_at
      || a.updated_at !== b.updated_at
    ) {
      return false;
    }
  }
  return true;
}

export function areButlerMessagesEqual(
  left: ButlerMessage[],
  right: ButlerMessage[],
): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i];
    const b = right[i];
    if (
      a.id !== b.id
      || a.conversation_id !== b.conversation_id
      || a.role !== b.role
      || a.content !== b.content
      || (a.model_profile_id ?? null) !== (b.model_profile_id ?? null)
      || a.created_at !== b.created_at
      || !areFilesEqual(a.files, b.files)
      || !areAttachmentsEqual(a.attachments, b.attachments)
      || !areCreatedEventsEqual(a.created_events, b.created_events)
      || !areCreatedEventsEqual(a.updated_events, b.updated_events)
      || !areCreatedBirthdaysEqual(a.created_birthdays, b.created_birthdays)
      || JSON.stringify(a.knowledge_sources ?? []) !== JSON.stringify(b.knowledge_sources ?? [])
      || !areStringListsEqual(a.warnings, b.warnings)
      || (a.turn_id ?? null) !== (b.turn_id ?? null)
      || (a.turn_created_at ?? null) !== (b.turn_created_at ?? null)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * When applying updated remote messages, preserve any in-memory blob preview_url
 * from existing local messages so uploaded thumbnails don't disappear mid-session.
 */
export function mergeLocalMessagePreviews(
  existing: ButlerMessage[],
  incoming: ButlerMessage[],
): ButlerMessage[] {
  if (!existing.length || !incoming.length) return incoming;
  const existingMap = new Map(existing.map((item) => [item.id, item]));
  return incoming.map((msg) => {
    if (!msg.attachments?.length) return msg;
    const prev = existingMap.get(msg.id);
    if (!prev?.attachments?.length) return msg;
    let changed = false;
    const mergedAttachments = msg.attachments.map((att, idx) => {
      if (att.preview_url) return att;
      const prevAtt =
        (att.source_id ? prev.attachments?.find((item) => item.source_id === att.source_id) : undefined)
        ?? prev.attachments?.[idx];
      if (prevAtt?.preview_url && prevAtt.name === att.name) {
        changed = true;
        return { ...att, preview_url: prevAtt.preview_url };
      }
      return att;
    });
    return changed ? { ...msg, attachments: mergedAttachments } : msg;
  });
}
