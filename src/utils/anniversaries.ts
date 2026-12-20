import solarLunarModule from "solarlunar";

const solarLunar = (solarLunarModule as unknown as { default?: typeof solarLunarModule }).default ?? solarLunarModule;

export type AnniversaryCalendarType = "solar" | "lunar";

export interface AnniversaryItem {
  id: string;
  name: string;
  calendar_type: AnniversaryCalendarType;
  anniversary_month: number;
  anniversary_day: number;
  anniversary_year: number | null;
  is_leap_month: boolean;
  reminder_enabled: boolean;
  reminder_time: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface AnniversaryOccurrence {
  anniversary: AnniversaryItem;
  date: Date;
  dateKey: string;
  years: number | null;
  leapFallback: boolean;
}

const LUNAR_MONTH_NAMES = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月"];
const LUNAR_DAY_NAMES = [
  "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];

export function anniversaryDateKey(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function anniversaryDateLabel(item: AnniversaryItem) {
  if (item.calendar_type === "lunar") {
    return `${item.is_leap_month ? "闰" : ""}${LUNAR_MONTH_NAMES[item.anniversary_month - 1] ?? `${item.anniversary_month}月`}${LUNAR_DAY_NAMES[item.anniversary_day - 1] ?? `${item.anniversary_day}日`}`;
  }
  return `${item.anniversary_month}月${item.anniversary_day}日`;
}

export function anniversaryElapsedDays(item: AnniversaryItem, now = new Date()) {
  let start: Date | null = null;
  if (item.anniversary_year && item.calendar_type === "lunar") {
    const resolved = lunarOccurrenceDate(item, item.anniversary_year);
    start = resolved?.date ?? null;
  } else if (item.anniversary_year) {
    start = dateFromParts(item.anniversary_year, item.anniversary_month, item.anniversary_day);
  } else {
    const created = new Date(item.created_at);
    if (Number.isFinite(created.getTime())) {
      start = dateFromParts(created.getFullYear(), created.getMonth() + 1, created.getDate());
    } else {
      start = dateFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
    }
  }
  if (!start || !Number.isFinite(start.getTime())) return null;
  const today = dateFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const elapsed = Math.floor((today.getTime() - start.getTime()) / 86_400_000);
  return elapsed >= 0 ? elapsed : null;
}

function dateFromParts(year: number, month: number, day: number) {
  const date = new Date(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  return date;
}

function convertLunarToSolar(year: number, month: number, day: number, isLeapMonth: boolean) {
  const converted = solarLunar.lunar2solar(year, month, day, isLeapMonth);
  if (converted !== -1) return converted;
  if (!isLeapMonth || day !== solarLunar.leapDays(year)) return null;
  const lastValidDay = solarLunar.lunar2solar(year, month, day - 1, true);
  if (lastValidDay === -1) return null;
  const date = dateFromParts(lastValidDay.cYear, lastValidDay.cMonth, lastValidDay.cDay);
  date.setDate(date.getDate() + 1);
  const verified = solarLunar.solar2lunar(date.getFullYear(), date.getMonth() + 1, date.getDate());
  if (verified === -1 || verified.lYear !== year || verified.lMonth !== month || verified.lDay !== day || !verified.isLeap) {
    return null;
  }
  return verified;
}

function lunarOccurrenceDate(item: AnniversaryItem, year: number): { date: Date; fallback: boolean } | null {
  try {
    let isLeapMonth = item.is_leap_month && solarLunar.leapMonth(year) === item.anniversary_month;
    let fallback = false;
    if (item.is_leap_month && !isLeapMonth) {
      isLeapMonth = false;
      fallback = true;
    }
    const maxDay = isLeapMonth ? solarLunar.leapDays(year) : solarLunar.monthDays(year, item.anniversary_month);
    if (!maxDay) return null;
    const day = Math.min(item.anniversary_day, maxDay);
    const converted = convertLunarToSolar(year, item.anniversary_month, day, isLeapMonth && solarLunar.leapMonth(year) === item.anniversary_month);
    if (!converted) return null;
    return { date: dateFromParts(converted.cYear, converted.cMonth, converted.cDay), fallback };
  } catch {
    return null;
  }
}

export function anniversaryOccurrencesInYear(items: AnniversaryItem[], year: number): AnniversaryOccurrence[] {
  const occurrences: AnniversaryOccurrence[] = [];
  for (const item of items) {
    if (item.calendar_type === "lunar") {
      for (const lunarYear of [year - 1, year]) {
        const resolved = lunarOccurrenceDate(item, lunarYear);
        if (!resolved || resolved.date.getFullYear() !== year) continue;
        occurrences.push({ anniversary: item, date: resolved.date, dateKey: anniversaryDateKey(resolved.date), years: null, leapFallback: resolved.fallback });
      }
      continue;
    }
    let date: Date;
    if (item.anniversary_month === 2 && item.anniversary_day === 29) {
      const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
      date = dateFromParts(year, 2, leap ? 29 : 28);
    } else {
      date = dateFromParts(year, item.anniversary_month, item.anniversary_day);
    }
    const years = item.anniversary_year && item.calendar_type === "solar" ? year - item.anniversary_year : null;
    occurrences.push({ anniversary: item, date, dateKey: anniversaryDateKey(date), years: years && years >= 0 ? years : null, leapFallback: false });
  }
  return occurrences.sort((left, right) => left.date.getTime() - right.date.getTime());
}

export function anniversaryOccurrencesOnDate(items: AnniversaryItem[], date: Date) {
  const key = anniversaryDateKey(date);
  return anniversaryOccurrencesInYear(items, date.getFullYear()).filter((occurrence) => occurrence.dateKey === key);
}

export function nextAnniversaryOccurrence(item: AnniversaryItem, now = new Date()) {
  const today = dateFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
  for (let year = now.getFullYear(); year <= now.getFullYear() + 1; year += 1) {
    const occurrence = anniversaryOccurrencesInYear([item], year).find((entry) => entry.date.getTime() >= today.getTime());
    if (occurrence) return occurrence;
  }
  return null;
}

export function upcomingAnniversaryOccurrences(item: AnniversaryItem, count = 5, now = new Date()) {
  const occurrences: AnniversaryOccurrence[] = [];
  const today = dateFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
  for (let year = now.getFullYear(); occurrences.length < count && year <= now.getFullYear() + count; year += 1) {
    for (const occurrence of anniversaryOccurrencesInYear([item], year)) {
      if (occurrence.date.getTime() >= today.getTime()) {
        occurrences.push(occurrence);
        if (occurrences.length >= count) break;
      }
    }
  }
  return occurrences;
}

export function daysUntilAnniversary(item: AnniversaryItem, now = new Date()) {
  const occurrence = nextAnniversaryOccurrence(item, now);
  if (!occurrence) return null;
  const today = dateFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
  return Math.round((occurrence.date.getTime() - today.getTime()) / 86_400_000);
}
