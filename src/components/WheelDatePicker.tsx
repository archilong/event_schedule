import { useEffect, useMemo, useRef } from "react";
import solarLunarModule from "solarlunar";

const solarLunar = (solarLunarModule as unknown as { default?: typeof solarLunarModule }).default ?? solarLunarModule;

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
  loop?: boolean;
}

const ITEM_HEIGHT = 44;
const VISIBLE_ITEMS = 5;
const PADDING_ITEMS = Math.floor(VISIBLE_ITEMS / 2);
const LOOP_COPIES_BEFORE = 3;

export function WheelColumn({ label, options, value, onChange, width, loop = false }: WheelColumnProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const correctingRef = useRef(false);
  const correctingTimerRef = useRef<number | null>(null);
  const latestRef = useRef({ options, value, onChange });
  latestRef.current = { options, value, onChange };
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const length = Math.max(1, options.length);
  const repeatCount = loop ? LOOP_COPIES_BEFORE + 5 : 1;
  const baseOffset = loop ? LOOP_COPIES_BEFORE * length : 0;

  const setCorrectingTemporarily = (ms: number) => {
    correctingRef.current = true;
    if (correctingTimerRef.current !== null) window.clearTimeout(correctingTimerRef.current);
    correctingTimerRef.current = window.setTimeout(() => {
      correctingRef.current = false;
      correctingTimerRef.current = null;
    }, ms);
  };

  // Render repeated copies when looping so native momentum scrolling stays continuous.
  const renderOptions: Array<{ option: WheelColumnOption; key: string }> = [];
  if (!options.length) {
    renderOptions.push({ option: { value: null, label: "" }, key: "empty" });
  } else {
    for (let copy = 0; copy < repeatCount; copy += 1) {
      options.forEach((option, index) => {
        renderOptions.push({ option, key: `${copy}-${index}-${String(option.value)}` });
      });
    }
  }

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !options.length) return;
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    const target = (baseOffset + selectedIndex) * ITEM_HEIGHT;
    if (Math.abs(container.scrollTop - target) > 2) {
      container.scrollTop = target;
      setCorrectingTemporarily(60);
    }
  }, [baseOffset, options.length, selectedIndex]);

  useEffect(() => () => {
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    if (correctingTimerRef.current !== null) window.clearTimeout(correctingTimerRef.current);
  }, []);

  const normalizeScrollPosition = () => {
    const container = containerRef.current;
    const latestLength = latestRef.current.options.length;
    if (!container || !loop || !latestLength) return;
    const latestBaseOffset = LOOP_COPIES_BEFORE * latestLength;
    const minOffset = latestLength * ITEM_HEIGHT;
    const maxOffset = (LOOP_COPIES_BEFORE + 3) * latestLength * ITEM_HEIGHT;
    const currentTop = container.scrollTop;
    if (currentTop < minOffset || currentTop > maxOffset) {
      const span = latestLength * ITEM_HEIGHT;
      const delta = currentTop - (latestBaseOffset * ITEM_HEIGHT);
      const normalizedDelta = ((delta % span) + span) % span;
      container.scrollTop = latestBaseOffset * ITEM_HEIGHT + normalizedDelta;
      setCorrectingTemporarily(40);
    }
  };

  const syncSnappedValue = () => {
    const container = containerRef.current;
    const { options: latestOptions, value: latestValue, onChange: latestOnChange } = latestRef.current;
    const latestLength = latestOptions.length;
    if (!container || correctingRef.current || !latestLength) return;
    const rawIndex = Math.round(container.scrollTop / ITEM_HEIGHT);
    const indexInCycle = ((rawIndex % latestLength) + latestLength) % latestLength;
    const next = latestOptions[indexInCycle]?.value ?? null;
    if (next !== latestValue) latestOnChange(next);
  };

  const commitScroll = () => {
    syncSnappedValue();
    // Snap back to the middle band silently once momentum finishes.
    normalizeScrollPosition();
  };

  const moveByKeyboard = (delta: number) => {
    if (!options.length) return;
    const nextIndex = ((selectedIndex + delta) % length + length) % length;
    onChange(options[nextIndex]?.value ?? null);
  };

  return (
    <div className="wheel-column" style={{ width }}>
      <div
        ref={containerRef}
        className={`wheel-column-scroll${loop ? " is-looping" : ""}`}
        role="listbox"
        aria-label={label}
        tabIndex={0}
        onScroll={() => {
          syncSnappedValue();
          if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
          timeoutRef.current = window.setTimeout(commitScroll, 120);
          if (loop) {
            // Seamless wrap during active scrolling once well outside the middle window.
            const container = containerRef.current;
            if (container && !correctingRef.current) {
              const minBound = length * ITEM_HEIGHT * 0.5;
              const maxBound = (LOOP_COPIES_BEFORE + 3.5) * length * ITEM_HEIGHT;
              if (container.scrollTop < minBound || container.scrollTop > maxBound) {
                normalizeScrollPosition();
              }
            }
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          if (loop) {
            moveByKeyboard(event.key === "ArrowDown" ? 1 : -1);
            return;
          }
          const nextIndex = Math.max(
            0,
            Math.min(options.length - 1, selectedIndex + (event.key === "ArrowDown" ? 1 : -1)),
          );
          onChange(options[nextIndex]?.value ?? null);
        }}
      >
        <div className="wheel-column-padding" aria-hidden="true" />
        {renderOptions.map(({ option, key }) => (
          <div
            key={key}
            className={`wheel-option ${option.value === value ? "selected" : ""}`}
            role="option"
            aria-selected={option.value === value}
            onClick={() => {
              onChange(option.value);
              if (loop && containerRef.current) {
                const itemIndex = renderOptions.findIndex((entry) => entry.key === key);
                containerRef.current.scrollTop = itemIndex * ITEM_HEIGHT;
                setCorrectingTemporarily(60);
              }
            }}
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
  maxYear?: number;
}

function daysInMonth(calendar: "solar" | "lunar", year: number | null, month: number) {
  if (calendar === "lunar") {
    if (year !== null) {
      try {
        const count = solarLunar.monthDays(year, month);
        if (count === 29 || count === 30) return count;
      } catch {
        // Fallback to 30 when out of lunar table range.
      }
    }
    return 30;
  }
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
  maxYear,
}: WheelDatePickerProps) {
  const currentYear = new Date().getFullYear();
  const resolvedMaxYear = maxYear ?? currentYear + 20;
  const yearOptions = useMemo<WheelColumnOption[]>(() => [
    { value: null, label: "不填" },
    ...Array.from({ length: Math.max(1, resolvedMaxYear - 1900 + 1) }, (_, index) => {
      const value = 1900 + index;
      return { value, label: `${value}` };
    }),
  ], [resolvedMaxYear]);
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
          if (nextDay !== null) onChange({ year, month, day: Math.min(nextDay, maxDay) });
        }}
        width={hideYear ? "48%" : "30%"}
      />
      <span className="wheel-selection-band" aria-hidden="true" />
    </div>
  );
}
