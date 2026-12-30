export const DEFAULT_FALLBACK_TIMEZONE = "Asia/Shanghai";

const STORAGE_TIMEZONE_KEY = "event_schedule_timezone_v1";
const TIMEZONE_EVENT = "event-schedule-timezone-change";

export const TIMEZONE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "Asia/Shanghai", label: "中国标准时间（北京 UTC+8）" },
  { value: "Asia/Hong_Kong", label: "香港时间（UTC+8）" },
  { value: "Asia/Taipei", label: "台北时间（UTC+8）" },
  { value: "Asia/Tokyo", label: "东京时间（UTC+9）" },
  { value: "Asia/Seoul", label: "首尔时间（UTC+9）" },
  { value: "Asia/Singapore", label: "新加坡时间（UTC+8）" },
  { value: "Asia/Bangkok", label: "曼谷时间（UTC+7）" },
  { value: "Asia/Dubai", label: "迪拜时间（UTC+4）" },
  { value: "Europe/Moscow", label: "莫斯科时间（UTC+3）" },
  { value: "Europe/Berlin", label: "柏林时间（UTC+1/+2）" },
  { value: "Europe/London", label: "伦敦时间（UTC+0/+1）" },
  { value: "America/New_York", label: "纽约时间（UTC-5/-4）" },
  { value: "America/Chicago", label: "芝加哥时间（UTC-6/-5）" },
  { value: "America/Los_Angeles", label: "洛杉矶时间（UTC-8/-7）" },
  { value: "America/Sao_Paulo", label: "圣保罗时间（UTC-3）" },
  { value: "Australia/Sydney", label: "悉尼时间（UTC+10/+11）" },
  { value: "Pacific/Auckland", label: "奥克兰时间（UTC+12/+13）" },
  { value: "UTC", label: "协调世界时（UTC+0）" },
];

let activeTimeZone: string = readInitialTimeZone();

function readInitialTimeZone(): string {
  try {
    const saved = window.localStorage.getItem(STORAGE_TIMEZONE_KEY);
    if (saved && isValidTimeZone(saved)) return saved;
  } catch {
    // Ignore storage errors.
  }
  return DEFAULT_FALLBACK_TIMEZONE;
}

export function getPhoneTimeZone(): string {
  try {
    const tz = canonicalTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (tz && isValidTimeZone(tz)) return tz;
  } catch {
    // Fall through.
  }
  return DEFAULT_FALLBACK_TIMEZONE;
}

const TIMEZONE_ALIASES: Record<string, string> = {
  "Etc/GMT-8": "Asia/Shanghai",
  "GMT-8": "Asia/Shanghai",
  "Asia/Chongqing": "Asia/Shanghai",
  "Asia/Chungking": "Asia/Shanghai",
  "Asia/Harbin": "Asia/Shanghai",
  PRC: "Asia/Shanghai",
  "Asia/Hongkong": "Asia/Hong_Kong",
  "Asia/Taiwan": "Asia/Taipei",
  "Etc/UTC": "UTC",
  "Etc/GMT": "UTC",
  "Etc/GMT+0": "UTC",
  "Etc/GMT-0": "UTC",
  "Etc/GMT0": "UTC",
  GMT: "UTC",
  "GMT+0": "UTC",
  "GMT-0": "UTC",
  GMT0: "UTC",
  Zulu: "UTC",
  Universal: "UTC",
  "US/Eastern": "America/New_York",
  "US/Central": "America/Chicago",
  "US/Pacific": "America/Los_Angeles",
};

export function canonicalTimeZone(value: string | null | undefined): string {
  const raw = (value || "").trim();
  if (!raw) return "";
  return TIMEZONE_ALIASES[raw] ?? raw;
}

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function getActiveTimeZone(): string {
  return activeTimeZone || DEFAULT_FALLBACK_TIMEZONE;
}

export function setActiveTimeZone(next: string, options?: { persist?: boolean }): void {
  const canonical = canonicalTimeZone(next);
  const resolved = isValidTimeZone(canonical) ? canonical : DEFAULT_FALLBACK_TIMEZONE;
  activeTimeZone = resolved;
  if (options?.persist !== false) {
    try {
      window.localStorage.setItem(STORAGE_TIMEZONE_KEY, resolved);
    } catch {
      // Best effort.
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(TIMEZONE_EVENT, { detail: resolved }));
  }
}

export function subscribeTimeZone(listener: (tz: string) => void): () => void {
  const handler = (event: Event) => {
    listener((event as CustomEvent<string>).detail || getActiveTimeZone());
  };
  window.addEventListener(TIMEZONE_EVENT, handler);
  return () => window.removeEventListener(TIMEZONE_EVENT, handler);
}

export function parseInstant(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  const normalized = hasZone ? trimmed : `${trimmed}Z`;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? date : null;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function getDtf(timeZone: string) {
  const cached = dtfCache.get(timeZone);
  if (cached) return cached;
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  dtfCache.set(timeZone, dtf);
  return dtf;
}

export function getZonedParts(date: Date, timeZone = getActiveTimeZone()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
} {
  const parts = getDtf(timeZone).formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = Number(part.value);
  }
  const weekday = new Date(Date.UTC(map.year, (map.month || 1) - 1, map.day || 1)).getUTCDay();
  return {
    year: map.year || 1970,
    month: map.month || 1,
    day: map.day || 1,
    hour: map.hour === 24 ? 0 : (map.hour || 0),
    minute: map.minute || 0,
    second: map.second || 0,
    weekday,
  };
}

export function zonedOffsetMs(utcMs: number, timeZone: string): number {
  const date = new Date(utcMs);
  const p = getZonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Convert wall-clock YYYY-MM-DDTHH:mm in timeZone to an absolute UTC ISO string. */
export function zonedInputToIso(localInput: string, timeZone = getActiveTimeZone()): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(localInput.trim());
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let offset = zonedOffsetMs(wallAsUtc, timeZone);
  let utcMs = wallAsUtc - offset;
  // Refine once for DST transitions.
  offset = zonedOffsetMs(utcMs, timeZone);
  utcMs = wallAsUtc - offset;
  return new Date(utcMs).toISOString();
}

/** Convert any instant (UTC ISO or Date) into YYYY-MM-DDTHH:mm as seen in timeZone. */
export function toZonedInputValue(value: string | Date | null | undefined, timeZone = getActiveTimeZone()): string {
  const date = value instanceof Date ? value : parseInstant(value);
  if (!date) return "";
  const p = getZonedParts(date, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

export function zonedDayKey(value: string | Date, timeZone = getActiveTimeZone()): string {
  const date = value instanceof Date ? value : parseInstant(value);
  if (!date) return "";
  const p = getZonedParts(date, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function zonedLocalDateAtMidday(year: number, month: number, day: number, timeZone = getActiveTimeZone()): Date {
  return new Date(zonedInputToIso(`${year}-${pad(month)}-${pad(day)}T12:00`, timeZone));
}

export function formatInTimeZone(
  value: string | Date | null | undefined,
  options: Intl.DateTimeFormatOptions,
  timeZone = getActiveTimeZone(),
  locale = "zh-CN",
): string {
  const date = value instanceof Date ? value : parseInstant(value);
  if (!date) return "";
  return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(date);
}

export function nowInTimeZoneDate(timeZone = getActiveTimeZone()): Date {
  const now = new Date();
  const p = getZonedParts(now, timeZone);
  // Construct a local Date whose y/m/d/h/m match the selected timezone's wall clock,
  // so existing calendar math using getFullYear/getMonth/getDate works consistently.
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
}
