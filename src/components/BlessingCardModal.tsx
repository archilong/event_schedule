import {
  Check,
  Copy,
  Loader2,
  Pencil,
  RefreshCw,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { AppleSelect } from "./ApplePicker";
import {
  BLESSING_LENGTHS,
  BLESSING_STYLES,
  buildLocalBlessingText,
  getCustomRequestSuggestions,
  getRecipientSuggestions,
  resolveBlessingVisual,
  type BlessingKind,
  type BlessingLength,
  type BlessingPayload,
  type BlessingStyle,
} from "../utils/blessings";

const APP_BACK_EVENT_NAME = "event-schedule-back";
const STORAGE_KEY_PREFIX = "event_schedule_blessing_custom:";
const BLESSING_CACHE_KEY_PREFIX = "event_schedule_blessing_cache:v4:";

type CachedBlessingEntry = {
  text: string;
  source: "ai" | "template";
  updatedAt: number;
};

type StoredCustomization = Pick<BlessingPayload, "recipient" | "custom_request"> & {
  style?: BlessingStyle;
  length?: BlessingLength;
  emoji?: boolean;
};

export interface BlessingCardTarget {
  kind: BlessingKind;
  recordId?: string;
  name: string;
  dateLabel: string;
  notes?: string;
  age?: number | null;
  years?: number | null;
  elapsedDays?: number | null;
  defaultRecipient?: string;
}

function buildStorageKey(accountId: string, target: BlessingCardTarget | null): string {
  if (!target) return "";
  const identity = target.recordId ? `id:${target.recordId}` : `${target.name}:${target.dateLabel}`;
  return `${accountId || "local"}:${target.kind}:${identity}`;
}

function buildBlessingParamKey(
  base: BlessingCardTarget,
  overrides: Partial<BlessingPayload>,
) {
  return [
    overrides.style || "warm",
    overrides.length || "medium",
    (overrides.emoji ?? true) ? "1" : "0",
    (overrides.recipient || "").trim(),
    (overrides.custom_request || "").trim(),
    (base.notes || "").trim(),
    base.age ?? "",
    base.elapsedDays ?? "",
    base.years ?? "",
  ].map((part) => String(part).replace(/\s+/g, " ")).join("|");
}

function readBlessingCache(storageKey: string): Record<string, CachedBlessingEntry> {
  try {
    const raw = window.localStorage.getItem(BLESSING_CACHE_KEY_PREFIX + storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedBlessingEntry>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeBlessingCacheEntry(storageKey: string, paramKey: string, entry: CachedBlessingEntry) {
  if (!storageKey || !paramKey || !entry.text.trim()) return;
  const existing = readBlessingCache(storageKey);
  const next = { ...existing, [paramKey]: entry };
  const keys = Object.keys(next);
  if (keys.length > 40) {
    const keep = new Set(
      keys.sort((a, b) => (next[b]?.updatedAt || 0) - (next[a]?.updatedAt || 0)).slice(0, 40),
    );
    keys.forEach((key) => {
      if (!keep.has(key)) delete next[key];
    });
  }
  try {
    window.localStorage.setItem(BLESSING_CACHE_KEY_PREFIX + storageKey, JSON.stringify(next));
  } catch {
    // Cache is best-effort.
  }
}

function readStoredCustomization(key: string): StoredCustomization | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_PREFIX + key);
    return raw ? (JSON.parse(raw) as StoredCustomization) : null;
  } catch {
    return null;
  }
}

function writeStoredCustomization(key: string, value: StoredCustomization) {
  try {
    window.localStorage.setItem(STORAGE_KEY_PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage is optional.
  }
}

async function copyBlessingText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to textarea copy.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function BlessingCardModal({
  accountId = "",
  target,
  onClose,
}: {
  accountId?: string;
  target: BlessingCardTarget | null;
  onClose: () => void;
}) {
  const storageKey = buildStorageKey(accountId, target);
  const [style, setStyle] = useState<BlessingStyle>("warm");
  const [length, setLength] = useState<BlessingLength>("medium");
  const [emoji, setEmoji] = useState(true);
  const [recipient, setRecipient] = useState("");
  const [customRequest, setCustomRequest] = useState("");
  const [appliedRecipient, setAppliedRecipient] = useState("");
  const [appliedCustomRequest, setAppliedCustomRequest] = useState("");
  const [appliedStyle, setAppliedStyle] = useState<BlessingStyle>("warm");
  const [appliedLength, setAppliedLength] = useState<BlessingLength>("medium");
  const [appliedEmoji, setAppliedEmoji] = useState(true);
  const [customOpen, setCustomOpen] = useState(false);

  const [text, setText] = useState("");
  const [source, setSource] = useState<"ai" | "template">("template");
  const [editing, setEditing] = useState(false);

  const [angle, setAngle] = useState(0);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState("");

  const requestSeqRef = useRef(0);
  const busyRef = useRef(false);
  const timersRef = useRef<number[]>([]);
  const copyTimerRef = useRef<number | null>(null);
  const textRef = useRef(text);
  textRef.current = text;
  const angleRef = useRef(0);
  const activeParamKeyRef = useRef("");
  const customPanelRef = useRef<HTMLDivElement | null>(null);
  const editTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const modalRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    modalRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [customOpen]);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const runGenerate = useCallback((
    base: BlessingCardTarget,
    overrides: Partial<BlessingPayload>,
    options?: {
      forceNew?: boolean;
      persistCustomization?: StoredCustomization;
      minDelayMs?: number;
    },
  ) => {
    const seq = ++requestSeqRef.current;
    const key = buildStorageKey(accountId, base);
    const payload: BlessingPayload = {
      kind: base.kind,
      name: base.name,
      date_label: base.dateLabel,
      notes: base.notes || "",
      age: base.age ?? null,
      years: base.years ?? null,
      elapsed_days: base.elapsedDays ?? null,
      recipient: (overrides.recipient ?? "").trim(),
      custom_request: (overrides.custom_request ?? "").trim(),
      style: overrides.style ?? "warm",
      length: overrides.length ?? "medium",
      emoji: overrides.emoji ?? true,
    };
    const paramKey = buildBlessingParamKey(base, payload);

    setAppliedRecipient(payload.recipient);
    setAppliedCustomRequest(payload.custom_request);
    setAppliedStyle(payload.style);
    setAppliedLength(payload.length);
    setAppliedEmoji(payload.emoji);
    setEditing(false);
    setCopied(false);

    if (options?.persistCustomization && key) {
      writeStoredCustomization(key, options.persistCustomization);
    }

    if (!options?.forceNew) {
      const cached = readBlessingCache(key)[paramKey];
      if (cached && cached.text.trim()) {
        clearTimers();
        busyRef.current = false;
        setBusy(false);
        setFeedback("");
        setText(cached.text);
        setSource(cached.source);
        textRef.current = cached.text;
        activeParamKeyRef.current = paramKey;
        return;
      }
    }

    payload.previous_text = options?.forceNew ? textRef.current : "";
    const minDelay = options?.minDelayMs ?? 480;
    const startedAt = Date.now();

    busyRef.current = true;
    setBusy(true);
    setFeedback("");
    clearTimers();

    const backAngle = Math.floor(angleRef.current / 360) * 360 - 180;
    angleRef.current = backAngle;
    setAngle(backAngle);

    const finish = (nextText: string, nextSource: "ai" | "template") => {
      if (seq !== requestSeqRef.current) return;
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, minDelay - elapsed);
      timersRef.current.push(window.setTimeout(() => {
        if (seq !== requestSeqRef.current) return;
        textRef.current = nextText;
        setText(nextText);
        setSource(nextSource);
        activeParamKeyRef.current = paramKey;
        writeBlessingCacheEntry(key, paramKey, {
          text: nextText,
          source: nextSource,
          updatedAt: Date.now(),
        });
        const nextFront = angleRef.current - 180;
        angleRef.current = nextFront;
        setAngle(nextFront);
        busyRef.current = false;
        setBusy(false);
      }, remaining));
    };

    api.generateBlessing(payload)
      .then((res) => finish(res.text, res.source))
      .catch(() => finish(buildLocalBlessingText(payload), "template"));
  }, [accountId, clearTimers]);

  useEffect(() => {
    if (!target) return undefined;
    const key = buildStorageKey(accountId, target);
    const stored = readStoredCustomization(key);
    const nextRecipient = stored?.recipient ?? "";
    const nextCustomRequest = stored?.custom_request ?? "";
    const nextStyle = stored?.style ?? "warm";
    const nextLength = stored?.length ?? "medium";
    const nextEmoji = stored?.emoji ?? true;

    const currentParamKey = buildBlessingParamKey(target, {
      recipient: nextRecipient,
      custom_request: nextCustomRequest,
      style: nextStyle,
      length: nextLength,
      emoji: nextEmoji,
    });
    const cachedEntry = readBlessingCache(key)[currentParamKey];

    setRecipient(nextRecipient);
    setCustomRequest(nextCustomRequest);
    setAppliedRecipient(nextRecipient);
    setAppliedCustomRequest(nextCustomRequest);
    setStyle(nextStyle);
    setLength(nextLength);
    setEmoji(nextEmoji);
    setAppliedStyle(nextStyle);
    setAppliedLength(nextLength);
    setAppliedEmoji(nextEmoji);
    setCustomOpen(false);
    setEditing(false);
    setCopied(false);
    setFeedback("");
    angleRef.current = 0;
    setAngle(0);

    if (cachedEntry && cachedEntry.text.trim()) {
      activeParamKeyRef.current = currentParamKey;
      textRef.current = cachedEntry.text;
      setText(cachedEntry.text);
      setSource(cachedEntry.source);
      busyRef.current = false;
      setBusy(false);
    } else {
      activeParamKeyRef.current = "";
      textRef.current = "";
      setText("");
      setSource("template");
      runGenerate(target, {
        recipient: nextRecipient,
        custom_request: nextCustomRequest,
        style: nextStyle,
        length: nextLength,
        emoji: nextEmoji,
      }, { minDelayMs: 520 });
    }

    return () => {
      requestSeqRef.current += 1;
      busyRef.current = false;
      clearTimers();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, target?.kind, target?.recordId, target?.name, target?.dateLabel]);

  useEffect(() => {
    if (!target) return undefined;
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (editing) setEditing(false);
      else if (customOpen) setCustomOpen(false);
      else onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (editing) setEditing(false);
      else if (customOpen) setCustomOpen(false);
      else onClose();
    };
    window.addEventListener(APP_BACK_EVENT_NAME, onBack, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener(APP_BACK_EVENT_NAME, onBack, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [target, customOpen, editing, onClose]);

  useEffect(() => {
    if (editing && editTextareaRef.current) {
      editTextareaRef.current.focus();
      const len = editTextareaRef.current.value.length;
      editTextareaRef.current.setSelectionRange(len, len);
    }
  }, [editing]);

  const visual = useMemo(
    () => (target ? resolveBlessingVisual(target.kind, target.name) : null),
    [target],
  );
  const recipientSuggestions = useMemo(
    () => (target ? getRecipientSuggestions(target.kind, target.defaultRecipient) : []),
    [target],
  );
  const requestSuggestions = useMemo(
    () => (target ? getCustomRequestSuggestions(target.kind) : []),
    [target],
  );

  if (!target || !visual) return null;

  const buildSnapshot = (): StoredCustomization => ({
    recipient: recipient.trim(),
    custom_request: customRequest.trim(),
    style,
    length,
    emoji,
  });

  const persistDraftOptions = (next: StoredCustomization) => {
    if (storageKey) writeStoredCustomization(storageKey, next);
  };

  const handleAnother = () => {
    if (busyRef.current) return;
    const snapshot: StoredCustomization = {
      recipient: appliedRecipient.trim(),
      custom_request: appliedCustomRequest.trim(),
      style: appliedStyle,
      length: appliedLength,
      emoji: appliedEmoji,
    };
    setRecipient(snapshot.recipient || "");
    setCustomRequest(snapshot.custom_request || "");
    setStyle(snapshot.style || "warm");
    setLength(snapshot.length || "medium");
    setEmoji(snapshot.emoji ?? true);
    runGenerate(target, snapshot, { forceNew: true, persistCustomization: snapshot });
  };

  const handleApplyCustom = () => {
    if (busyRef.current) return;
    const snapshot = buildSnapshot();
    setCustomOpen(false);
    runGenerate(target, snapshot, {
      forceNew: false,
      persistCustomization: snapshot,
    });
  };

  const handleClearCustom = () => {
    if (busyRef.current) return;
    setRecipient("");
    setCustomRequest("");
    const snapshot: StoredCustomization = {
      recipient: "",
      custom_request: "",
      style,
      length,
      emoji,
    };
    persistDraftOptions(snapshot);
  };

  const handleToggleRequestChip = (chip: string) => {
    setCustomRequest((prev) => {
      const parts = prev
        .split(/[；;\n]+/)
        .map((item) => item.trim())
        .filter(Boolean);
      const exists = parts.includes(chip);
      const next = exists ? parts.filter((item) => item !== chip) : [...parts, chip];
      return next.join("；");
    });
  };

  const handleEditTextChange = (nextVal: string) => {
    setText(nextVal);
    textRef.current = nextVal;
    setCopied(false);
    if (storageKey && activeParamKeyRef.current && nextVal.trim()) {
      writeBlessingCacheEntry(storageKey, activeParamKeyRef.current, {
        text: nextVal,
        source,
        updatedAt: Date.now(),
      });
    }
  };

  const handleCopy = async () => {
    const value = (text || textRef.current).trim();
    if (!value) return;
    const ok = await copyBlessingText(value);
    if (ok) {
      setCopied(true);
      setFeedback("已复制，直接粘贴就能发送");
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        setFeedback("");
        copyTimerRef.current = null;
      }, 2000);
    } else {
      setFeedback("复制受限，可点右上角铅笔手动选择复制");
    }
  };

  const activeChipSet = new Set(
    customRequest
      .split(/[；;\n]+/)
      .map((item) => item.trim())
      .filter(Boolean),
  );
  const showTemplateCustomNotice = !busy && source === "template" && Boolean(appliedCustomRequest.trim());
  const charCount = text.trim().length;
  const hasDraftChanges =
    style !== appliedStyle
    || length !== appliedLength
    || emoji !== appliedEmoji
    || recipient.trim() !== appliedRecipient.trim()
    || customRequest.trim() !== appliedCustomRequest.trim();

  return createPortal(
    <div
      className="blessing-modal-layer"
      role="presentation"
      onClick={() => { if (customOpen) setCustomOpen(false); else onClose(); }}
    >
      <section
        ref={modalRef}
        className="blessing-modal blessing-modal-compact"
        role="dialog"
        aria-modal="true"
        aria-label={`${target.name}祝福语`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="blessing-modal-head">
          <div className="blessing-modal-title">
            <span className="blessing-modal-icon" style={{ background: visual.sealBg }}>{visual.symbol}</span>
            <div>
              <strong>{target.name}</strong>
              <p>{target.dateLabel}</p>
            </div>
          </div>
          <div className="blessing-modal-head-actions">
            {!busy && charCount > 0 && (
              <button
                type="button"
                className={`app-dialog-close blessing-edit-toggle ${editing ? "is-active" : ""}`}
                aria-label={editing ? "完成文字微调" : "微调文案"}
                title={editing ? "完成微调" : "微调文案"}
                onClick={() => setEditing((prev) => !prev)}
              >
                {editing ? <Check size={17} /> : <Pencil size={16} />}
              </button>
            )}
            <button type="button" className="app-dialog-close" aria-label="关闭祝福语" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="blessing-card-stage">
          <div
            className={`blessing-card-3d ${busy ? "is-loading" : "is-settled"}`}
            style={{ transform: `rotateY(${angle}deg)` }}
            aria-busy={busy}
          >
            <div
              className="blessing-card-face blessing-card-front"
              style={{
                background: visual.gradient,
                color: visual.ink,
                boxShadow: `0 16px 36px -18px ${visual.accent}40, 0 4px 14px rgba(15, 23, 42, 0.06)`,
              }}
            >
              <div className="blessing-card-pattern" style={{ backgroundImage: visual.pattern }} aria-hidden="true" />
              <div className="blessing-card-border" style={{ borderColor: `${visual.accent}26` }} aria-hidden="true" />
              <div className="blessing-card-body">
                <span className="blessing-card-symbol" aria-hidden="true">{visual.symbol}</span>
                <h3 style={{ color: visual.ink }}>{visual.heading}</h3>
                {target.kind !== "holiday" && (
                  <p className="blessing-card-subtitle" style={{ color: visual.softInk }}>
                    {target.name}
                    {target.kind === "birthday" && target.age ? ` · ${target.age} 岁` : ""}
                    {target.kind === "anniversary" && target.elapsedDays ? ` · 已过 ${target.elapsedDays} 天` : ""}
                  </p>
                )}
                <div className="blessing-card-divider" style={{ background: `${visual.accent}2e` }} aria-hidden="true" />
                {editing ? (
                  <textarea
                    ref={editTextareaRef}
                    className={`blessing-card-editor length-${length}`}
                    style={{ color: visual.ink, borderColor: `${visual.accent}44` }}
                    value={text}
                    rows={length === "long" ? 6 : length === "medium" ? 4 : 3}
                    maxLength={480}
                    onChange={(event) => handleEditTextChange(event.target.value)}
                  />
                ) : (
                  <p
                    className={`blessing-card-text length-${length} ${busy ? "is-switching" : "is-ready"}`}
                    style={{ color: visual.ink }}
                  >
                    {text}
                  </p>
                )}
              </div>
            </div>

            <div
              className="blessing-card-face blessing-card-back"
              style={{
                background: visual.gradient,
                color: visual.ink,
                boxShadow: `0 16px 36px -18px ${visual.accent}40`,
              }}
            >
              <div className="blessing-card-pattern" style={{ backgroundImage: visual.pattern }} aria-hidden="true" />
              <div className="blessing-back-seal" style={{ background: visual.sealBg }}>
                <Wand2 size={22} />
              </div>
              <strong style={{ color: visual.ink }}>正在为你写祝福</strong>
              <p style={{ color: visual.softInk }}>结合你的要求，组织一段自然好发的话…</p>
            </div>
          </div>
        </div>

        {showTemplateCustomNotice && (
          <div className="blessing-fallback-notice" role="status">
            当前未调用 AI，已给出模板文案，可点右上角铅笔直接修改
          </div>
        )}
        {feedback && <div className="blessing-feedback" role="status">{feedback}</div>}

        {customOpen && (
          <div className="blessing-custom-panel" ref={customPanelRef}>
            <div className="blessing-custom-head">
              <strong><Sparkles size={14} /> 定制与偏好</strong>
              <small>{hasDraftChanges ? "有未应用的修改" : "设置已记住"}</small>
            </div>

            <div className="blessing-custom-field">
              <span>称呼（选填，不填则生成通用祝福）</span>
              <input
                value={recipient}
                maxLength={40}
                placeholder="例如：王老师、老妈、阿杰"
                onChange={(event) => setRecipient(event.target.value)}
              />
              {recipientSuggestions.length > 0 && (
                <div className="blessing-chip-cloud compact">
                  {recipientSuggestions.map((item) => (
                    <button
                      key={item}
                      type="button"
                      className={recipient.trim() === item ? "active" : ""}
                      onClick={() => setRecipient((prev) => (prev.trim() === item ? "" : item))}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="blessing-custom-field">
              <span>定制需求（选填）</span>
              <textarea
                value={customRequest}
                maxLength={400}
                rows={2}
                placeholder="例如：感谢老师改论文；提到师母；用排比句写。"
                onChange={(event) => setCustomRequest(event.target.value)}
              />
              <div className="blessing-chip-cloud compact blessing-requirement-chips">
                {requestSuggestions.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={activeChipSet.has(item) ? "active" : ""}
                    onClick={() => handleToggleRequestChip(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>

            <div className="blessing-custom-prefs-grid">
              <label className="blessing-pref-select">
                <span>风格</span>
                <AppleSelect
                  compact
                  value={style}
                  title="祝福语风格"
                  options={BLESSING_STYLES.map((item) => ({ value: item.value, label: item.label }))}
                  onChange={(value) => {
                    const nextStyle = value as BlessingStyle;
                    setStyle(nextStyle);
                    persistDraftOptions({ ...buildSnapshot(), style: nextStyle });
                  }}
                />
              </label>
              <div className="blessing-pref-select">
                <span>字数</span>
                <div className="blessing-mini-segments" role="radiogroup" aria-label="祝福语字数">
                  {BLESSING_LENGTHS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      role="radio"
                      aria-checked={length === item.value}
                      className={length === item.value ? "active" : ""}
                      onClick={() => {
                        setLength(item.value);
                        persistDraftOptions({ ...buildSnapshot(), length: item.value });
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="blessing-pref-emoji">
                <span>表情符号</span>
                <button
                  type="button"
                  className={`apple-pill-button ${emoji ? "is-on" : ""}`}
                  aria-pressed={emoji}
                  onClick={() => {
                    setEmoji(!emoji);
                    persistDraftOptions({ ...buildSnapshot(), emoji: !emoji });
                  }}
                >
                  {emoji ? "😊 带表情" : "纯文字"}
                </button>
              </label>
            </div>

            <div className="blessing-custom-actions">
              <button type="button" className="app-dialog-secondary" onClick={handleClearCustom}>清空定制</button>
              <button type="button" className="app-dialog-primary" disabled={busy} onClick={handleApplyCustom}>
                <Sparkles size={14} /> 生成祝福
              </button>
            </div>
            <p className="blessing-points-hint">只有点击「生成祝福」或底部「换一条」才调用 AI；相同设置优先读取本地缓存。</p>
          </div>
        )}

        <div className="blessing-primary-actions">
          <button
            type="button"
            className="blessing-action-btn another"
            disabled={busy}
            onClick={handleAnother}
          >
            {busy ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
            <span>{busy ? "生成中" : "换一条"}</span>
          </button>
          <button
            type="button"
            className={`blessing-action-btn customize ${customOpen ? "active" : ""}`}
            onClick={() => setCustomOpen((prev) => !prev)}
          >
            <Sparkles size={15} />
            <span>{customOpen ? "收起定制" : "定制"}</span>
          </button>
          <button
            type="button"
            className={`blessing-action-btn copy ${copied ? "is-copied" : ""}`}
            disabled={busy || !charCount}
            onClick={() => void handleCopy()}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
            <span>{copied ? "已复制" : "复制祝福"}</span>
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
