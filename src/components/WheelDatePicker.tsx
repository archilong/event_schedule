import { useEffect, useMemo, useRef } from "react";

interface WheelColumnOption {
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

function WheelColumn({ label, options, value, onChange, width }: WheelColumnProps) {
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
    () => Array.from({ length: 12 }, (_, index) => ({ value: index + 1, label: `${index + 1} 月` })),
    [],
  );
  const maxDay = daysInMonth(calendar, year, month);
  const dayOptions = useMemo<WheelColumnOption[]>(
    () => Array.from({ length: maxDay }, (_, index) => ({ value: index + 1, label: `${index + 1} 日` })),
    [maxDay],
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
    <div className="wheel-date-picker">
      <WheelColumn label={yearLabel} options={yearOptions} value={year} onChange={updateYear} width="34%" />
      <WheelColumn label="月份" options={monthOptions} value={month} onChange={updateMonth} width="30%" />
      <WheelColumn
        label="日期"
        options={dayOptions}
        value={Math.min(day, maxDay)}
        onChange={(nextDay) => {
          if (nextDay !== null) onChange({ year, month, day: nextDay });
        }}
        width="30%"
      />
      <span className="wheel-selection-band" aria-hidden="true" />
    </div>
  );
}
