import solarLunarModule from "solarlunar";

const solarLunar = (solarLunarModule as unknown as { default?: typeof solarLunarModule }).default ?? solarLunarModule;

export type BirthdayCalendarType = "solar" | "lunar";

export interface BirthdayItem {
  id: string;
  name: string;
  calendar_type: BirthdayCalendarType;
  birth_month: number;
  birth_day: number;
  birth_year: number | null;
  is_leap_month: boolean;
  reminder_enabled: boolean;
  reminder_time: string;
  reminder_days_before?: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface BirthdayOccurrence {
  birthday: BirthdayItem;
  date: Date;
  dateKey: string;
  age: number | null;
  leapFallback: boolean;
}

const LUNAR_MONTH_NAMES = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月"];
const LUNAR_DAY_NAMES = [
  "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];

export function birthdayDateKey(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function birthdayDateLabel(birthday: BirthdayItem) {
  if (birthday.calendar_type === "lunar") {
    return `${birthday.is_leap_month ? "闰" : ""}${LUNAR_MONTH_NAMES[birthday.birth_month - 1] ?? `${birthday.birth_month}月`}${LUNAR_DAY_NAMES[birthday.birth_day - 1] ?? `${birthday.birth_day}日`}`;
  }
  return `${birthday.birth_month}月${birthday.birth_day}日`;
}

function dateFromParts(year: number, month: number, day: number) {
  const date = new Date(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  return date;
}

function convertLunarToSolar(year: number, month: number, day: number, isLeapMonth: boolean) {
  const converted = solarLunar.lunar2solar(year, month, day, isLeapMonth);
  if (converted !== -1) return converted;
  // solarlunar validates a leap month against the non-leap month length, so
  // leap months with 30 days are rejected even though leapDays() reports 30.
  if (!isLeapMonth || day !== solarLunar.leapDays(year)) return null;
  const lastValidDay = solarLunar.lunar2solar(year, month, day - 1, true);
  if (lastValidDay === -1) return null;
  const date = dateFromParts(lastValidDay.cYear, lastValidDay.cMonth, lastValidDay.cDay);
  date.setDate(date.getDate() + 1);
  const verified = solarLunar.solar2lunar(date.getFullYear(), date.getMonth() + 1, date.getDate());
  if (
    verified === -1
    || verified.lYear !== year
    || verified.lMonth !== month
    || verified.lDay !== day
    || !verified.isLeap
  ) {
    return null;
  }
  return verified;
}

function lunarOccurrenceDate(birthday: BirthdayItem, year: number): { date: Date; fallback: boolean } | null {
  try {
    let isLeapMonth = birthday.is_leap_month && solarLunar.leapMonth(year) === birthday.birth_month;
    let fallback = false;
    if (birthday.is_leap_month && !isLeapMonth) {
      isLeapMonth = false;
      fallback = birthday.is_leap_month;
    }
    const maxDay = isLeapMonth
      ? solarLunar.leapDays(year)
      : solarLunar.monthDays(year, birthday.birth_month);
    if (!maxDay) return null;
    const day = Math.min(birthday.birth_day, maxDay);
    const converted = convertLunarToSolar(
      year,
      birthday.birth_month,
      day,
      isLeapMonth && solarLunar.leapMonth(year) === birthday.birth_month,
    );
    if (!converted) return null;
    const date = dateFromParts(converted.cYear, converted.cMonth, converted.cDay);
    return { date, fallback };
  } catch {
    return null;
  }
}

export function birthdayOccurrencesInYear(birthdays: BirthdayItem[], year: number): BirthdayOccurrence[] {
  const occurrences: BirthdayOccurrence[] = [];
  for (const birthday of birthdays) {
    if (birthday.calendar_type === "lunar") {
      for (const lunarYear of [year - 1, year]) {
        const resolved = lunarOccurrenceDate(birthday, lunarYear);
        if (!resolved || resolved.date.getFullYear() !== year) continue;
        const lunarAge = birthday.birth_year ? lunarYear - birthday.birth_year : null;
        occurrences.push({
          birthday,
          date: resolved.date,
          dateKey: birthdayDateKey(resolved.date),
          age: lunarAge !== null && lunarAge >= 0 ? lunarAge : null,
          leapFallback: resolved.fallback,
        });
      }
      continue;
    }
    let date: Date;
    if (birthday.birth_month === 2 && birthday.birth_day === 29) {
      const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
      date = dateFromParts(year, 2, leap ? 29 : 28);
    } else {
      date = dateFromParts(year, birthday.birth_month, birthday.birth_day);
    }
    const age = birthday.birth_year && birthday.calendar_type === "solar"
      ? year - birthday.birth_year
      : null;
    occurrences.push({
      birthday,
      date,
      dateKey: birthdayDateKey(date),
      age: age && age >= 0 ? age : null,
      leapFallback: false,
    });
  }
  return occurrences.sort((left, right) => left.date.getTime() - right.date.getTime());
}

export function birthdayOccurrencesOnDate(birthdays: BirthdayItem[], date: Date) {
  const key = birthdayDateKey(date);
  return birthdayOccurrencesInYear(birthdays, date.getFullYear()).filter(
    (occurrence) => occurrence.dateKey === key,
  );
}

export function nextBirthdayOccurrence(birthday: BirthdayItem, now = new Date()) {
  const today = dateFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
  for (let year = now.getFullYear(); year <= now.getFullYear() + 1; year += 1) {
    const occurrence = birthdayOccurrencesInYear([birthday], year)
      .find((item) => item.date.getTime() >= today.getTime());
    if (occurrence) return occurrence;
  }
  return null;
}

export function upcomingBirthdayOccurrences(
  birthday: BirthdayItem,
  count = 5,
  now = new Date(),
) {
  const occurrences: BirthdayOccurrence[] = [];
  const today = dateFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
  for (let year = now.getFullYear(); occurrences.length < count && year <= now.getFullYear() + count; year += 1) {
    for (const occurrence of birthdayOccurrencesInYear([birthday], year)) {
      if (occurrence.date.getTime() >= today.getTime()) {
        occurrences.push(occurrence);
        if (occurrences.length >= count) break;
      }
    }
  }
  return occurrences;
}

export function daysUntilBirthday(birthday: BirthdayItem, now = new Date()) {
  const occurrence = nextBirthdayOccurrence(birthday, now);
  if (!occurrence) return null;
  const today = dateFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
  return Math.round((occurrence.date.getTime() - today.getTime()) / 86_400_000);
}
