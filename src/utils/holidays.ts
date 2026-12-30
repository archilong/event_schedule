import solarLunarModule from "solarlunar";

type SolarLunarApi = typeof solarLunarModule & { getTerm?: (year: number, term: number) => number };

const solarLunar = (
  (solarLunarModule as unknown as { default?: SolarLunarApi }).default ?? solarLunarModule
) as SolarLunarApi;

export type HolidayCalendarType = "solar" | "lunar";

export interface HolidayItem {
  id: string;
  name: string;
  calendar_type: HolidayCalendarType;
  month: number;
  day: number;
  is_leap_month: boolean;
  builtin_key: string | null;
  reminder_enabled: boolean;
  reminder_time: string;
  reminder_days_before?: number;
  show_on_calendar: boolean;
  notes: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface HolidayOccurrence {
  holiday: HolidayItem;
  date: Date;
  dateKey: string;
  leapFallback: boolean;
}

export interface BuiltinHoliday {
  key: string;
  name: string;
  calendar_type: HolidayCalendarType;
  month: number;
  day: number;
}

export const SOLAR_TERM_HOLIDAYS: BuiltinHoliday[] = [
  { key: "solar-term-xiaohan", name: "小寒", calendar_type: "solar", month: 1, day: 5 },
  { key: "solar-term-dahan", name: "大寒", calendar_type: "solar", month: 1, day: 20 },
  { key: "solar-term-lichun", name: "立春", calendar_type: "solar", month: 2, day: 4 },
  { key: "solar-term-yushui", name: "雨水", calendar_type: "solar", month: 2, day: 18 },
  { key: "solar-term-jingzhe", name: "惊蛰", calendar_type: "solar", month: 3, day: 5 },
  { key: "solar-term-chunfen", name: "春分", calendar_type: "solar", month: 3, day: 20 },
  { key: "solar-term-qingming", name: "清明", calendar_type: "solar", month: 4, day: 5 },
  { key: "solar-term-guyu", name: "谷雨", calendar_type: "solar", month: 4, day: 20 },
  { key: "solar-term-lixia", name: "立夏", calendar_type: "solar", month: 5, day: 5 },
  { key: "solar-term-xiaoman", name: "小满", calendar_type: "solar", month: 5, day: 21 },
  { key: "solar-term-mangzhong", name: "芒种", calendar_type: "solar", month: 6, day: 5 },
  { key: "solar-term-xiazhi", name: "夏至", calendar_type: "solar", month: 6, day: 21 },
  { key: "solar-term-xiaoshu", name: "小暑", calendar_type: "solar", month: 7, day: 7 },
  { key: "solar-term-dashu", name: "大暑", calendar_type: "solar", month: 7, day: 23 },
  { key: "solar-term-liqiu", name: "立秋", calendar_type: "solar", month: 8, day: 7 },
  { key: "solar-term-chushu", name: "处暑", calendar_type: "solar", month: 8, day: 23 },
  { key: "solar-term-bailu", name: "白露", calendar_type: "solar", month: 9, day: 7 },
  { key: "solar-term-qiufen", name: "秋分", calendar_type: "solar", month: 9, day: 23 },
  { key: "solar-term-hanlu", name: "寒露", calendar_type: "solar", month: 10, day: 8 },
  { key: "solar-term-shuangjiang", name: "霜降", calendar_type: "solar", month: 10, day: 23 },
  { key: "solar-term-lidong", name: "立冬", calendar_type: "solar", month: 11, day: 7 },
  { key: "solar-term-xiaoxue", name: "小雪", calendar_type: "solar", month: 11, day: 22 },
  { key: "solar-term-daxue", name: "大雪", calendar_type: "solar", month: 12, day: 7 },
  { key: "solar-term-dongzhi", name: "冬至", calendar_type: "solar", month: 12, day: 22 },
];

export const BUILTIN_HOLIDAYS: BuiltinHoliday[] = [
  { key: "solar-new-year", name: "元旦", calendar_type: "solar", month: 1, day: 1 },
  { key: "valentine", name: "情人节", calendar_type: "solar", month: 2, day: 14 },
  { key: "womens-day", name: "妇女节", calendar_type: "solar", month: 3, day: 8 },
  { key: "tree-planting", name: "植树节", calendar_type: "solar", month: 3, day: 12 },
  { key: "april-fools", name: "愚人节", calendar_type: "solar", month: 4, day: 1 },
  { key: "labor-day", name: "劳动节", calendar_type: "solar", month: 5, day: 1 },
  { key: "youth-day", name: "青年节", calendar_type: "solar", month: 5, day: 4 },
  { key: "childrens-day", name: "儿童节", calendar_type: "solar", month: 6, day: 1 },
  { key: "party-day", name: "建党节", calendar_type: "solar", month: 7, day: 1 },
  { key: "army-day", name: "建军节", calendar_type: "solar", month: 8, day: 1 },
  { key: "teachers-day", name: "教师节", calendar_type: "solar", month: 9, day: 10 },
  { key: "national-day", name: "国庆节", calendar_type: "solar", month: 10, day: 1 },
  { key: "christmas", name: "圣诞节", calendar_type: "solar", month: 12, day: 25 },
  { key: "spring-festival", name: "春节", calendar_type: "lunar", month: 1, day: 1 },
  { key: "lantern-festival", name: "元宵节", calendar_type: "lunar", month: 1, day: 15 },
  { key: "dragon-head", name: "龙抬头", calendar_type: "lunar", month: 2, day: 2 },
  { key: "dragon-boat", name: "端午节", calendar_type: "lunar", month: 5, day: 5 },
  { key: "qixi", name: "七夕节", calendar_type: "lunar", month: 7, day: 7 },
  { key: "ghost-festival", name: "中元节", calendar_type: "lunar", month: 7, day: 15 },
  { key: "mid-autumn", name: "中秋节", calendar_type: "lunar", month: 8, day: 15 },
  { key: "double-ninth", name: "重阳节", calendar_type: "lunar", month: 9, day: 9 },
  { key: "laba", name: "腊八节", calendar_type: "lunar", month: 12, day: 8 },
  { key: "little-new-year", name: "小年", calendar_type: "lunar", month: 12, day: 23 },
  { key: "new-years-eve", name: "除夕", calendar_type: "lunar", month: 12, day: 30 },
  ...SOLAR_TERM_HOLIDAYS,
];

const LUNAR_MONTH_NAMES = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月"];
const LUNAR_DAY_NAMES = [
  "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];

function dateFromParts(year: number, month: number, day: number) {
  const date = new Date(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  return date;
}

const SOLAR_TERM_INDEX_BY_KEY = new Map(
  SOLAR_TERM_HOLIDAYS.map((item, index) => [item.key, index + 1] as const),
);

export function isSolarTermHoliday(item: { builtin_key?: string | null }) {
  return Boolean(item.builtin_key && SOLAR_TERM_INDEX_BY_KEY.has(item.builtin_key));
}

export function solarTermDate(item: { builtin_key?: string | null }, year: number) {
  const index = item.builtin_key ? SOLAR_TERM_INDEX_BY_KEY.get(item.builtin_key) : undefined;
  if (!index) return null;
  try {
    const day = solarLunar.getTerm?.(year, index) ?? -1;
    if (!Number.isFinite(day) || day < 1) return null;
    return dateFromParts(year, Math.ceil(index / 2), day);
  } catch {
    return null;
  }
}

export function holidayDateKey(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function holidayDateLabel(
  item: Pick<HolidayItem, "calendar_type" | "month" | "day" | "is_leap_month"> & { builtin_key?: string | null },
  year = new Date().getFullYear(),
) {
  if (isSolarTermHoliday(item)) {
    const date = solarTermDate(item, year);
    if (date) return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  if (item.calendar_type === "lunar") {
    return `${item.is_leap_month ? "闰" : ""}${LUNAR_MONTH_NAMES[item.month - 1] ?? `${item.month}月`}${LUNAR_DAY_NAMES[item.day - 1] ?? `${item.day}日`}`;
  }
  return `${item.month}月${item.day}日`;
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

function lunarOccurrenceDate(item: HolidayItem, year: number): { date: Date; fallback: boolean } | null {
  try {
    let isLeapMonth = item.is_leap_month && solarLunar.leapMonth(year) === item.month;
    let fallback = false;
    if (item.is_leap_month && !isLeapMonth) {
      isLeapMonth = false;
      fallback = true;
    }
    const maxDay = isLeapMonth ? solarLunar.leapDays(year) : solarLunar.monthDays(year, item.month);
    if (!maxDay) return null;
    const day = Math.min(item.day, maxDay);
    const converted = convertLunarToSolar(year, item.month, day, isLeapMonth && solarLunar.leapMonth(year) === item.month);
    if (!converted) return null;
    return { date: dateFromParts(converted.cYear, converted.cMonth, converted.cDay), fallback };
  } catch {
    return null;
  }
}

export function holidayOccurrencesInYear(holidays: HolidayItem[], year: number): HolidayOccurrence[] {
  const occurrences: HolidayOccurrence[] = [];
  for (const holiday of holidays) {
    if (holiday.deleted_at) continue;
    if (isSolarTermHoliday(holiday)) {
      const date = solarTermDate(holiday, year);
      if (date) {
        occurrences.push({
          holiday,
          date,
          dateKey: holidayDateKey(date),
          leapFallback: false,
        });
      }
      continue;
    }
    if (holiday.calendar_type === "lunar") {
      for (const lunarYear of [year - 1, year]) {
        const resolved = lunarOccurrenceDate(holiday, lunarYear);
        if (!resolved || resolved.date.getFullYear() !== year) continue;
        occurrences.push({ holiday, date: resolved.date, dateKey: holidayDateKey(resolved.date), leapFallback: resolved.fallback });
      }
      continue;
    }
    let date: Date;
    if (holiday.month === 2 && holiday.day === 29) {
      const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
      date = dateFromParts(year, 2, leap ? 29 : 28);
    } else {
      date = dateFromParts(year, holiday.month, holiday.day);
    }
    occurrences.push({ holiday, date, dateKey: holidayDateKey(date), leapFallback: false });
  }
  return occurrences.sort((left, right) => left.date.getTime() - right.date.getTime());
}

export function holidayOccurrenceDateLabel(occurrence: HolidayOccurrence) {
  if (isSolarTermHoliday(occurrence.holiday)) {
    return `${occurrence.date.getMonth() + 1}月${occurrence.date.getDate()}日`;
  }
  if (occurrence.holiday.calendar_type === "lunar") {
    try {
      const converted = solarLunar.solar2lunar(
        occurrence.date.getFullYear(),
        occurrence.date.getMonth() + 1,
        occurrence.date.getDate(),
      );
      if (converted !== -1) {
        return `${converted.isLeap ? "闰" : ""}${LUNAR_MONTH_NAMES[converted.lMonth - 1] ?? `${converted.lMonth}月`}${LUNAR_DAY_NAMES[converted.lDay - 1] ?? `${converted.lDay}日`}`;
      }
    } catch {
      // Fallback to configured date label.
    }
  }
  return holidayDateLabel(occurrence.holiday, occurrence.date.getFullYear());
}

export function holidayDateLabelForItem(item: HolidayItem, now = new Date()) {
  const occurrence = nextHolidayOccurrence(item, now);
  if (occurrence) return holidayOccurrenceDateLabel(occurrence);
  return holidayDateLabel(item, now.getFullYear());
}

export function nextHolidayOccurrence(holiday: HolidayItem, now = new Date()) {
  const today = dateFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
  for (let year = now.getFullYear(); year <= now.getFullYear() + 1; year += 1) {
    const occurrence = holidayOccurrencesInYear([holiday], year).find((entry) => entry.date.getTime() >= today.getTime());
    if (occurrence) return occurrence;
  }
  return null;
}

export function upcomingHolidayOccurrences(holiday: HolidayItem, count = 5, now = new Date()) {
  const occurrences: HolidayOccurrence[] = [];
  const today = dateFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
  for (let year = now.getFullYear(); occurrences.length < count && year <= now.getFullYear() + count; year += 1) {
    for (const occurrence of holidayOccurrencesInYear([holiday], year)) {
      if (occurrence.date.getTime() >= today.getTime()) {
        occurrences.push(occurrence);
        if (occurrences.length >= count) break;
      }
    }
  }
  return occurrences;
}

export function daysUntilHoliday(holiday: HolidayItem, now = new Date()) {
  const occurrence = nextHolidayOccurrence(holiday, now);
  if (!occurrence) return null;
  const today = dateFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
  return Math.round((occurrence.date.getTime() - today.getTime()) / 86_400_000);
}

export function defaultHolidayItem(builtin: BuiltinHoliday, id: string, now = new Date().toISOString()): HolidayItem {
  return {
    id,
    name: builtin.name,
    calendar_type: builtin.calendar_type,
    month: builtin.month,
    day: builtin.day,
    is_leap_month: false,
    builtin_key: builtin.key,
    reminder_enabled: !builtin.key.startsWith("solar-term-"),
    reminder_time: "10:00",
    show_on_calendar: true,
    notes: "",
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
}
