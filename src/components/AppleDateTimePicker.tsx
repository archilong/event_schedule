import { CalendarClock, ChevronDown, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { WheelColumn, type WheelColumnOption } from "./WheelDatePicker";
import { getActiveTimeZone, getZonedParts, toZonedInputValue, zonedInputToIso } from "../utils/timezone";

const APP_BACK_EVENT_NAME = "event-schedule-back";
const WEEKDAY_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

type DateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function parseLocalDateTime(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
    || date.getHours() !== hour
    || date.getMinutes() !== minute
  ) {
    return null;
  }
  return date;
}

function parseParts(value: string, fallbackValue?: string): DateTimeParts {
  const tz = getActiveTimeZone();
  if (value) {
    const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim());
    const wall = toZonedInputValue(hasZone ? value : zonedInputToIso(value, tz), tz);
    const d = parseLocalDateTime(wall) || new Date();
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes() };
  }
  const fb = fallbackValue ? new Date(fallbackValue) : null;
  if (fb && Number.isFinite(fb.getTime())) {
    const p = getZonedParts(fb, tz);
    return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute };
  }
  const p = getZonedParts(new Date(), tz);
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute };
}

function formatValue(parts: DateTimeParts) {
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

function formatDisplay(value: string) {
  if (!value) return "";
  const tz = getActiveTimeZone();
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim());
  const localStr = toZonedInputValue(hasZone ? value : zonedInputToIso(value, tz), tz);
  const date = localStr ? parseLocalDateTime(localStr) : null;
  if (!date) return "";
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

export function AppleDateTimePicker({
  value,
  onChange,
  title = "选择日期和时间",
  placeholder = "选择日期和时间",
  ariaLabel,
  fallbackValue,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  title?: string;
  placeholder?: string;
  ariaLabel?: string;
  fallbackValue?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateTimeParts>(() => parseParts(value, fallbackValue));

  const currentYear = getZonedParts(new Date(), getActiveTimeZone()).year;
  const minYear = Math.min(currentYear - 10, draft.year);
  const maxYear = Math.max(currentYear + 15, draft.year);
  const yearOptions = useMemo<WheelColumnOption[]>(
    () => Array.from({ length: maxYear - minYear + 1 }, (_, index) => {
      const year = minYear + index;
      return { value: year, label: String(year) };
    }),
    [maxYear, minYear],
  );
  const monthOptions = useMemo<WheelColumnOption[]>(
    () => Array.from({ length: 12 }, (_, index) => ({
      value: index + 1,
      label: `${index + 1}月`,
    })),
    [],
  );
  const maxDay = daysInMonth(draft.year, draft.month);
  const dayOptions = useMemo<WheelColumnOption[]>(
    () => Array.from({ length: maxDay }, (_, index) => {
      const dayNum = index + 1;
      const weekday = WEEKDAY_NAMES[new Date(draft.year, draft.month - 1, dayNum).getDay()];
      return {
        value: dayNum,
        label: `${dayNum}日 ${weekday}`,
      };
    }),
    [draft.month, draft.year, maxDay],
  );
  const hourOptions = useMemo<WheelColumnOption[]>(
    () => Array.from({ length: 24 }, (_, index) => ({
      value: index,
      label: pad(index),
    })),
    [],
  );
  const minuteOptions = useMemo<WheelColumnOption[]>(
    () => Array.from({ length: 60 }, (_, index) => ({
      value: index,
      label: pad(index),
    })),
    [],
  );

  useEffect(() => {
    if (!open) setDraft(parseParts(value, fallbackValue));
  }, [fallbackValue, open, value]);

  useEffect(() => {
    if (!open) return undefined;
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener(APP_BACK_EVENT_NAME, onBack, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener(APP_BACK_EVENT_NAME, onBack, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const openPicker = () => {
    if (disabled) return;
    setDraft(parseParts(value, fallbackValue));
    setOpen(true);
  };

  const updateYear = (nextYear: number | null) => {
    if (nextYear === null) return;
    setDraft((current) => ({
      ...current,
      year: nextYear,
      day: Math.min(current.day, daysInMonth(nextYear, current.month)),
    }));
  };

  const updateMonth = (nextMonth: number | null) => {
    if (nextMonth === null) return;
    setDraft((current) => ({
      ...current,
      month: nextMonth,
      day: Math.min(current.day, daysInMonth(current.year, nextMonth)),
    }));
  };

  const updateDay = (nextDay: number | null) => {
    if (nextDay !== null) {
      setDraft((current) => ({
        ...current,
        day: Math.min(nextDay, daysInMonth(current.year, current.month)),
      }));
    }
  };

  const updateHour = (nextHour: number | null) => {
    if (nextHour !== null) setDraft((current) => ({ ...current, hour: nextHour }));
  };

  const updateMinute = (nextMinute: number | null) => {
    if (nextMinute !== null) setDraft((current) => ({ ...current, minute: nextMinute }));
  };

  const displayValue = value ? formatDisplay(value) : "";

  return (
    <>
      <button
        type="button"
        className="apple-select-trigger apple-datetime-trigger"
        aria-label={ariaLabel ?? title}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={openPicker}
      >
        <span className="apple-select-value">
          <CalendarClock size={17} className="apple-datetime-icon" />
          <span className={displayValue ? "" : "is-placeholder"}>
            {displayValue || placeholder}
          </span>
        </span>
        <ChevronDown size={17} className="apple-select-chevron" />
      </button>

      {open && createPortal(
        <div
          className="apple-sheet-backdrop"
          role="presentation"
          onClick={() => setOpen(false)}
        >
          <div
            className="apple-picker-sheet apple-datetime-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="apple-sheet-handle" aria-hidden="true" />
            <div className="apple-sheet-header">
              <h3>{title}</h3>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  className="apple-nav-text-btn"
                  onClick={() => { const p = getZonedParts(new Date(), getActiveTimeZone()); setDraft({ year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute }); }}
                >
                  回到现在
                </button>
                <button
                  type="button"
                  className="apple-sheet-close"
                  aria-label="关闭日期时间选择"
                  onClick={() => setOpen(false)}
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="apple-datetime-body">
              <div className="wheel-datetime-picker">
                <div className="wheel-datetime-labels" aria-hidden="true">
                  <span style={{ width: "21%" }}>年</span>
                  <span style={{ width: "16%" }}>月</span>
                  <span style={{ width: "29%" }}>日</span>
                  <span style={{ width: "17%" }}>时</span>
                  <span style={{ width: "17%" }}>分</span>
                </div>
                <div className="wheel-datetime-columns">
                  <WheelColumn label="年份" options={yearOptions} value={draft.year} onChange={updateYear} width="21%" />
                  <WheelColumn label="月份" options={monthOptions} value={draft.month} onChange={updateMonth} width="16%" loop />
                  <WheelColumn label="日期" options={dayOptions} value={Math.min(draft.day, maxDay)} onChange={updateDay} width="29%" loop />
                  <WheelColumn label="小时" options={hourOptions} value={draft.hour} onChange={updateHour} width="17%" loop />
                  <WheelColumn label="分钟" options={minuteOptions} value={draft.minute} onChange={updateMinute} width="17%" loop />
                  <span className="wheel-selection-band" aria-hidden="true" />
                </div>
              </div>
            </div>
            <div className="apple-datetime-actions">
              <button type="button" className="apple-datetime-cancel" onClick={() => setOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="apple-datetime-confirm"
                onClick={() => {
                  onChange(zonedInputToIso(formatValue(draft), getActiveTimeZone()));
                  setOpen(false);
                }}
              >
                设置
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
