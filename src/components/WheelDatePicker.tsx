import { useEffect, useMemo, useRef } from "react";

export interface WheelColumnOption {
  value: number | null;
  label: string;
}

interface WheelColumnProps {
  label: string;
  options: WheelColumnOption[];
  value: number | null;
  onChange: (value: number | null) => void;
  width?: string;
}

const ITEM_HEIGHT = 44;
const VISIBLE_ITEMS = 5;
const PADDING_ITEMS = Math.floor(VISIBLE_ITEMS / 2);

export function WheelColumn({ label, options, value, onChange, width }: WheelColumnProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const target = selectedIndex * ITEM_HEIGHT;
    if (Math.abs(container.scrollTop - target) > 2) {
      container.scrollTop = target;
    }
  }, [selectedIndex]);

  useEffect(() => () => {
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
  }, []);

  const commitScroll = () => {
    const container = containerRef.current;
    if (!container) return;
    const nextIndex = Math.max(0, Math.min(options.length - 1, Math.round(container.scrollTop / ITEM_HEIGHT)));
    const next = options[nextIndex]?.value ?? null;
    if (next !== value) onChange(next);
  };

  return (
    <div className="wheel-column" style={{ width }}>
      <div
        ref={containerRef}
        className="wheel-column-scroll"
        role="listbox"
        aria-label={label}
        tabIndex={0}
        onScroll={() => {
          if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
          timeoutRef.current = window.setTimeout(commitScroll, 90);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          const nextIndex = Math.max(
            0,
            Math.min(options.length - 1, selectedIndex + (event.key === "ArrowDown" ? 1 : -1)),
          );
          onChange(options[nextIndex]?.value ?? null);
        }}
      >
        <div className="wheel-column-padding" aria-hidden="true" />
        {options.map((option) => (
          <div
            key={option.value === null ? "empty" : option.value}
            className={`wheel-option ${option.value === value ? "selected" : ""}`}
            role="option"
            aria-selected={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </div>
        ))}
        <div className="wheel-column-padding" aria-hidden="true" />
      </div>
    </div>
  );
}

interface WheelDatePickerProps {
  calendar: "solar" | "lunar";
  year: number | null;
  month: number;
  day: number;
  onChange: (next: { year: number | null; month: number; day: number }) => void;
  yearLabel?: string;
  hideYear?: boolean;
}

function daysInMonth(calendar: "solar" | "lunar", year: number | null, month: number) {
  if (calendar === "lunar") return 30;
  if (month === 2 && year === null) return 29;
  const resolvedYear = year ?? new Date().getFullYear();
  return new Date(resolvedYear, month, 0).getDate();
}

export function WheelDatePicker({
  calendar,
  year,
  month,
  day,
  onChange,
  yearLabel = "年份",
  hideYear = false,
}: WheelDatePickerProps) {
  const currentYear = new Date().getFullYear();
  const yearOptions = useMemo<WheelColumnOption[]>(() => [
    { value: null, label: "不填" },
    ...Array.from({ length: currentYear + 20 - 1900 + 1 }, (_, index) => {
      const value = 1900 + index;
      return { value, label: `${value}` };
    }),
  ], [currentYear]);
  const monthOptions = useMemo<WheelColumnOption[]>(
    () => {
      if (calendar === "lunar") {
        const names = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月"];
        return Array.from({ length: 12 }, (_, index) => ({ value: index + 1, label: names[index] }));
      }
      return Array.from({ length: 12 }, (_, index) => ({ value: index + 1, label: `${index + 1} 月` }));
    },
    [calendar],
  );
  const maxDay = daysInMonth(calendar, year, month);
  const dayOptions = useMemo<WheelColumnOption[]>(
    () => {
      if (calendar === "lunar") {
        const names = [
          "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
          "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
          "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
        ];
        return Array.from({ length: maxDay }, (_, index) => ({ value: index + 1, label: names[index] }));
      }
      return Array.from({ length: maxDay }, (_, index) => ({ value: index + 1, label: `${index + 1} 日` }));
    },
    [calendar, maxDay],
  );

  const updateMonth = (nextMonth: number | null) => {
    if (nextMonth === null) return;
    const nextMaxDay = daysInMonth(calendar, year, nextMonth);
    onChange({ year, month: nextMonth, day: Math.min(day, nextMaxDay) });
  };

  const updateYear = (nextYear: number | null) => {
    const nextMaxDay = daysInMonth(calendar, nextYear, month);
    onChange({ year: nextYear, month, day: Math.min(day, nextMaxDay) });
  };

  return (
    <div className={`wheel-date-picker${hideYear ? " is-month-day-only" : ""}`}>
      {!hideYear && (
        <WheelColumn label={yearLabel} options={yearOptions} value={year} onChange={updateYear} width="34%" />
      )}
      <WheelColumn label="月份" options={monthOptions} value={month} onChange={updateMonth} width={hideYear ? "48%" : "30%"} />
      <WheelColumn
        label="日期"
        options={dayOptions}
        value={Math.min(day, maxDay)}
        onChange={(nextDay) => {
          if (nextDay !== null) onChange({ year, month, day: nextDay });
        }}
        width={hideYear ? "48%" : "30%"}
      />
      <span className="wheel-selection-band" aria-hidden="true" />
    </div>
  );
}
