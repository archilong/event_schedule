import { Check, ChevronsUpDown, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

export interface ApplePickerOption {
  value: string;
  label: string;
  color?: string;
  sublabel?: string;
}

const APP_BACK_EVENT_NAME = "event-schedule-app-back";

export function AppleSelect({
  value,
  options,
  onChange,
  title = "请选择",
  placeholder = "请选择",
  ariaLabel,
  compact = false,
  className = "",
  disabled = false,
}: {
  value: string;
  options: ApplePickerOption[];
  onChange: (value: string) => void;
  title?: string;
  placeholder?: string;
  ariaLabel?: string;
  compact?: boolean;
  className?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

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

  return (
    <>
      <button
        type="button"
        className={[
          "apple-select-trigger",
          compact ? "is-compact" : "",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
        aria-label={ariaLabel ?? title}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <span className="apple-select-value">
          {selected?.color && (
            <span
              className="apple-select-dot"
              style={{ background: selected.color }}
            />
          )}
          <span className={selected ? "" : "is-placeholder"}>
            {selected?.label ?? placeholder}
          </span>
        </span>
        <ChevronsUpDown size={compact ? 15 : 17} className="apple-select-chevron" />
      </button>

      {open &&
        createPortal(
          <div
            className="apple-sheet-backdrop"
            role="presentation"
            onClick={() => setOpen(false)}
          >
            <div
              className="apple-picker-sheet"
              role="dialog"
              aria-modal="true"
              aria-label={title}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="apple-sheet-handle" aria-hidden="true" />
              <div className="apple-sheet-header">
                <h3>{title}</h3>
                <button
                  type="button"
                  className="apple-sheet-close"
                  aria-label="关闭选择"
                  onClick={() => setOpen(false)}
                >
                  <X size={18} />
                </button>
              </div>
              <div className="apple-sheet-options" role="listbox" aria-label={title}>
                {options.map((option) => {
                  const isSelected = option.value === value;
                  return (
                    <button
                      key={option.value || "__empty__"}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={
                        isSelected
                          ? "apple-sheet-option is-selected"
                          : "apple-sheet-option"
                      }
                      onClick={() => {
                        onChange(option.value);
                        setOpen(false);
                      }}
                    >
                      <span className="apple-sheet-option-main">
                        {option.color && (
                          <span
                            className="apple-select-dot large"
                            style={{ background: option.color }}
                          />
                        )}
                        <span className="apple-sheet-option-text">
                          <strong>{option.label}</strong>
                          {option.sublabel && <small>{option.sublabel}</small>}
                        </span>
                      </span>
                      {isSelected && (
                        <span className="apple-sheet-check">
                          <Check size={20} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

export function AppleSegmentSelect<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: Array<{ value: T; label: string; tone?: "default" | "warn" | "danger" | "ok" }>;
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="apple-form-segments" role="radiogroup" aria-label={ariaLabel}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={[
              "apple-form-segment-btn",
              active ? "active" : "",
              active && option.tone ? `tone-${option.tone}` : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
