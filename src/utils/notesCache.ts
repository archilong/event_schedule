import type {
  KnowledgeOverview,
  KnowledgeSearchHit,
  NoteGroup,
  NoteItem,
} from "../types";
import type { BirthdayItem } from "./birthdays";
import type { AnniversaryItem } from "./anniversaries";
import type { HolidayItem } from "./holidays";

const NOTES_CACHE_DB_NAME = "event_schedule_notes_cache";
const NOTES_CACHE_STORE = "cache";
const NOTES_CACHE_DB_VERSION = 1;
const NOTES_CACHE_WRITE_DEBOUNCE_MS = 180;

let cacheDbPromise: Promise<IDBDatabase | null> | null = null;
const pendingWrites = new Map<string, NotesLocalCache>();
const writeTimers = new Map<string, ReturnType<typeof setTimeout>>();

export interface NotesLocalCache {
  version: 1;
  updatedAt: number;
  notes: NoteItem[];
  noteGroups?: NoteGroup[];
  birthdays: BirthdayItem[];
  anniversaries: AnniversaryItem[];
  holidays: HolidayItem[];
  selectedNoteId: string | null;
  mode: "notes" | "knowledge" | "birthdays" | "anniversaries" | "holidays";
  knowledgeOverview: KnowledgeOverview | null;
  knowledgeQuery: string;
  knowledgeHits: KnowledgeSearchHit[];
}

export function createEmptyNotesCache(): NotesLocalCache {
  return {
    version: 1,
    updatedAt: Date.now(),
    notes: [],
    noteGroups: [],
    birthdays: [],
    anniversaries: [],
    holidays: [],
    selectedNoteId: null,
    mode: "notes",
    knowledgeOverview: null,
    knowledgeQuery: "",
    knowledgeHits: [],
  };
}

function openNotesCacheDb() {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  if (cacheDbPromise) return cacheDbPromise;
  cacheDbPromise = new Promise((resolve) => {
    const request = window.indexedDB.open(NOTES_CACHE_DB_NAME, NOTES_CACHE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(NOTES_CACHE_STORE)) {
        db.createObjectStore(NOTES_CACHE_STORE, { keyPath: "userId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return cacheDbPromise;
}

function normalizeNote(value: unknown): NoteItem | null {
  if (!value || typeof value !== "object") return null;
  const note = value as Partial<NoteItem>;
  if (typeof note.id !== "string" || !note.id) return null;
  return {
    id: note.id,
    title: typeof note.title === "string" ? note.title : "未命名笔记",
    content_html: typeof note.content_html === "string" ? note.content_html : "",
    group_id: typeof note.group_id === "string" && note.group_id ? note.group_id : null,
    plain_text: typeof note.plain_text === "string" ? note.plain_text : "",
    tags: Array.isArray(note.tags)
      ? note.tags.filter((item): item is string => typeof item === "string")
      : [],
    linked_event_id: typeof note.linked_event_id === "string" ? note.linked_event_id : null,
    pinned: Boolean(note.pinned),
    knowledge_enabled: note.knowledge_enabled !== false,
    knowledge_status: typeof note.knowledge_status === "string"
      ? note.knowledge_status
      : "pending",
    knowledge_summary: typeof note.knowledge_summary === "string"
      ? note.knowledge_summary
      : "",
    created_at: typeof note.created_at === "string" ? note.created_at : "",
    updated_at: typeof note.updated_at === "string" ? note.updated_at : "",
  };
}

function normalizeKnowledgeOverview(value: unknown): KnowledgeOverview | null {
  if (!value || typeof value !== "object") return null;
  const overview = value as Partial<KnowledgeOverview>;
  if (!Array.isArray(overview.cards) || !Array.isArray(overview.topics)) return null;
  return {
    note_count: Number.isFinite(overview.note_count) ? Number(overview.note_count) : 0,
    chunk_count: Number.isFinite(overview.chunk_count) ? Number(overview.chunk_count) : 0,
    topic_count: Number.isFinite(overview.topic_count) ? Number(overview.topic_count) : 0,
    topics: overview.topics.filter(
      (topic) => topic && typeof topic.name === "string" && Number.isFinite(topic.count),
    ),
    cards: overview.cards.filter(
      (card) => card && typeof card.id === "string" && typeof card.note_id === "string",
    ),
  };
}

function normalizeKnowledgeHit(value: unknown): KnowledgeSearchHit | null {
  if (!value || typeof value !== "object") return null;
  const hit = value as Partial<KnowledgeSearchHit>;
  if (
    typeof hit.note_id !== "string"
    || typeof hit.note_title !== "string"
    || typeof hit.snippet !== "string"
  ) {
    return null;
  }
  return {
    note_id: hit.note_id,
    note_title: hit.note_title,
    heading_path: typeof hit.heading_path === "string" ? hit.heading_path : "",
    snippet: hit.snippet,
    score: Number.isFinite(hit.score) ? Number(hit.score) : 0,
    updated_at: typeof hit.updated_at === "string" ? hit.updated_at : "",
  };
}

function normalizeBirthday(value: unknown): BirthdayItem | null {
  if (!value || typeof value !== "object") return null;
  const birthday = value as Partial<BirthdayItem>;
  if (
    typeof birthday.id !== "string"
    || !birthday.id
    || typeof birthday.name !== "string"
    || (birthday.calendar_type !== "solar" && birthday.calendar_type !== "lunar")
    || !Number.isFinite(birthday.birth_month)
    || !Number.isFinite(birthday.birth_day)
  ) {
    return null;
  }
  return {
    id: birthday.id,
    name: birthday.name,
    calendar_type: birthday.calendar_type,
    birth_month: Number(birthday.birth_month),
    birth_day: Number(birthday.birth_day),
    birth_year: Number.isFinite(birthday.birth_year) ? Number(birthday.birth_year) : null,
    is_leap_month: Boolean(birthday.is_leap_month),
    reminder_enabled: birthday.reminder_enabled !== false,
    reminder_time: typeof birthday.reminder_time === "string" && birthday.reminder_time
      ? birthday.reminder_time
      : "10:00",
    notes: typeof birthday.notes === "string" ? birthday.notes : "",
    created_at: typeof birthday.created_at === "string" ? birthday.created_at : "",
    updated_at: typeof birthday.updated_at === "string" ? birthday.updated_at : "",
  };
}

function normalizeAnniversary(value: unknown): AnniversaryItem | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<AnniversaryItem>;
  if (
    typeof item.id !== "string"
    || !item.id
    || typeof item.name !== "string"
    || (item.calendar_type !== "solar" && item.calendar_type !== "lunar")
    || !Number.isFinite(item.anniversary_month)
    || !Number.isFinite(item.anniversary_day)
  ) {
    return null;
  }
  return {
    id: item.id,
    name: item.name,
    calendar_type: item.calendar_type,
    anniversary_month: Number(item.anniversary_month),
    anniversary_day: Number(item.anniversary_day),
    anniversary_year: Number.isFinite(item.anniversary_year) ? Number(item.anniversary_year) : null,
    is_leap_month: Boolean(item.is_leap_month),
    reminder_enabled: item.reminder_enabled !== false,
    reminder_time: typeof item.reminder_time === "string" && item.reminder_time ? item.reminder_time : "10:00",
    notes: typeof item.notes === "string" ? item.notes : "",
    created_at: typeof item.created_at === "string" ? item.created_at : "",
    updated_at: typeof item.updated_at === "string" ? item.updated_at : "",
  };
}

function normalizeHoliday(value: unknown): HolidayItem | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<HolidayItem>;
  if (
    typeof item.id !== "string"
    || !item.id
    || typeof item.name !== "string"
    || (item.calendar_type !== "solar" && item.calendar_type !== "lunar")
    || !Number.isFinite(item.month)
    || !Number.isFinite(item.day)
  ) {
    return null;
  }
  return {
    id: item.id,
    name: item.name,
    calendar_type: item.calendar_type,
    month: Number(item.month),
    day: Number(item.day),
    is_leap_month: Boolean(item.is_leap_month),
    builtin_key: typeof item.builtin_key === "string" ? item.builtin_key : null,
    reminder_enabled: item.reminder_enabled !== false,
    reminder_time: typeof item.reminder_time === "string" && item.reminder_time ? item.reminder_time : "10:00",
    show_on_calendar: item.show_on_calendar !== false,
    notes: typeof item.notes === "string" ? item.notes : "",
    deleted_at: typeof item.deleted_at === "string" ? item.deleted_at : null,
    created_at: typeof item.created_at === "string" ? item.created_at : "",
    updated_at: typeof item.updated_at === "string" ? item.updated_at : "",
  };
}

function normalizeNotesCache(
  parsed: Partial<NotesLocalCache> | null | undefined,
): NotesLocalCache | null {
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.notes)) return null;
  return {
    version: 1,
    updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
    notes: parsed.notes
      .map(normalizeNote)
      .filter((note): note is NoteItem => Boolean(note)),
    noteGroups: Array.isArray(parsed.noteGroups)
      ? parsed.noteGroups.filter((item): item is NoteGroup => Boolean(item && typeof item.id === "string" && typeof item.name === "string"))
      : [],
    birthdays: Array.isArray(parsed.birthdays)
      ? parsed.birthdays
          .map(normalizeBirthday)
          .filter((birthday): birthday is BirthdayItem => Boolean(birthday))
      : [],
    anniversaries: Array.isArray(parsed.anniversaries)
      ? parsed.anniversaries.map(normalizeAnniversary).filter((item): item is AnniversaryItem => Boolean(item))
      : [],
    holidays: Array.isArray(parsed.holidays)
      ? parsed.holidays.map(normalizeHoliday).filter((item): item is HolidayItem => Boolean(item))
      : [],
    selectedNoteId: typeof parsed.selectedNoteId === "string"
      ? parsed.selectedNoteId
      : null,
    mode: parsed.mode === "knowledge"
      ? "knowledge"
      : parsed.mode === "birthdays"
        ? "birthdays"
        : parsed.mode === "anniversaries"
          ? "anniversaries"
          : parsed.mode === "holidays"
            ? "holidays"
          : "notes",
    knowledgeOverview: normalizeKnowledgeOverview(parsed.knowledgeOverview),
    knowledgeQuery: typeof parsed.knowledgeQuery === "string" ? parsed.knowledgeQuery : "",
    knowledgeHits: Array.isArray(parsed.knowledgeHits)
      ? parsed.knowledgeHits
          .map(normalizeKnowledgeHit)
          .filter((hit): hit is KnowledgeSearchHit => Boolean(hit))
      : [],
  };
}

function readIndexedNotesCache(userId: string): Promise<NotesLocalCache | null> {
  return openNotesCacheDb().then((db) => {
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const request = db
          .transaction(NOTES_CACHE_STORE, "readonly")
          .objectStore(NOTES_CACHE_STORE)
          .get(userId);
        request.onsuccess = () => {
          const record = request.result as { cache?: Partial<NotesLocalCache> } | undefined;
          resolve(normalizeNotesCache(record?.cache));
        };
        request.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  });
}

async function writeIndexedNotesCache(
  userId: string,
  cache: NotesLocalCache,
): Promise<boolean> {
  const db = await openNotesCacheDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const transaction = db.transaction(NOTES_CACHE_STORE, "readwrite");
      transaction.objectStore(NOTES_CACHE_STORE).put({ userId, cache });
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => resolve(false);
      transaction.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function flushNotesCacheWrite(userId: string) {
  const cache = pendingWrites.get(userId);
  pendingWrites.delete(userId);
  if (!cache) return;
  await writeIndexedNotesCache(userId, cache);
}

export async function loadNotesCache(userId: string): Promise<NotesLocalCache | null> {
  if (!userId || typeof window === "undefined") return null;
  return readIndexedNotesCache(userId).catch(() => null);
}

export function writeNotesCache(userId: string, cache: NotesLocalCache): void {
  if (!userId || typeof window === "undefined") return;
  pendingWrites.set(userId, cache);
  const existingTimer = writeTimers.get(userId);
  if (existingTimer) clearTimeout(existingTimer);
  const timer = setTimeout(() => {
    writeTimers.delete(userId);
    void flushNotesCacheWrite(userId);
  }, NOTES_CACHE_WRITE_DEBOUNCE_MS);
  writeTimers.set(userId, timer);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    for (const [userId, timer] of writeTimers) {
      clearTimeout(timer);
      void flushNotesCacheWrite(userId);
    }
    writeTimers.clear();
  });
}

function queryTerms(query: string): string[] {
  const normalized = query.toLocaleLowerCase();
  const terms: string[] = [];
  for (const run of normalized.match(/[\u4e00-\u9fff]+/g) ?? []) {
    if (run.length <= 2) {
      terms.push(run);
    } else {
      for (let index = 0; index < run.length - 1; index += 1) {
        terms.push(run.slice(index, index + 2));
      }
    }
  }
  for (const word of normalized.match(/[a-z0-9][a-z0-9_-]{1,}/g) ?? []) {
    terms.push(word);
  }
  return Array.from(new Set(terms.filter(Boolean))).slice(0, 24);
}

export function searchCachedNotes(
  notes: NoteItem[],
  query: string,
  limit = 12,
): KnowledgeSearchHit[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [];
  const terms = queryTerms(normalized);
  const hits: KnowledgeSearchHit[] = [];
  for (const note of notes) {
    if (!note.knowledge_enabled) continue;
    const haystack = `${note.title} ${note.plain_text} ${note.tags.join(" ")}`.toLocaleLowerCase();
    let score = haystack.includes(normalized) ? 8 : 0;
    for (const term of terms) {
      let position = haystack.indexOf(term);
      let count = 0;
      while (position >= 0) {
        count += 1;
        position = haystack.indexOf(term, position + term.length);
      }
      if (count > 0) score += 1 + Math.log1p(count);
    }
    if (score <= 0) continue;
    const lowerText = note.plain_text.toLocaleLowerCase();
    const positions = terms
      .map((term) => lowerText.indexOf(term))
      .filter((position) => position >= 0);
    const center = positions.length ? Math.min(...positions) : 0;
    const start = Math.max(0, center - 70);
    const snippet = (note.plain_text || note.title).slice(start, start + 240);
    hits.push({
      note_id: note.id,
      note_title: note.title,
      heading_path: "本地缓存",
      snippet,
      score: Number(score.toFixed(6)),
      updated_at: note.updated_at,
    });
  }
  return hits
    .sort(
      (left, right) => right.score - left.score
        || Date.parse(right.updated_at) - Date.parse(left.updated_at),
    )
    .slice(0, Math.max(1, limit));
}
