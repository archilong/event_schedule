import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Info,
  Loader2,
  Pencil,
  RefreshCw,
  Sparkles,
  UserRound,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { AppleSelect } from "./ApplePicker";
import { renderBlessingCardPngDataUrl, saveBlessingCardImage } from "../utils/blessingCardExport";
import {
  BLESSING_LENGTHS,
  BLESSING_STYLES,
  BLESSING_SKINS,
  buildLocalBlessingText,
  getCustomRequestSuggestions,
  getRecipientSuggestions,
  resolveSkinVisual,
  type BlessingSkinId,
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
  onOpenDetail?: () => void;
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
    // Cache is best-effort; generation still works when storage is full.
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
    // Storage is optional for greeting cards.
  }
}

async function copyBlessingText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to textarea copy for Android WebView compatibility.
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
  const [skin, setSkin] = useState<BlessingSkinId>("default");
  const [savingImage, setSavingImage] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [customRequest, setCustomRequest] = useState("");
  const [appliedRecipient, setAppliedRecipient] = useState("");
  const [appliedCustomRequest, setAppliedCustomRequest] = useState("");
  const [customOpen, setCustomOpen] = useState(false);

  const [text, setText] = useState("");
  const [source, setSource] = useState<"ai" | "template">("template");
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState<Array<{ text: string; source: "ai" | "template" }>>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);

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

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const pushHistory = useCallback((entry: { text: string; source: "ai" | "template" }) => {
    const clean = entry.text.trim();
    if (!clean) return;
    setHistory((prev) => {
      const existingIdx = prev.findIndex((item) => item.text.trim() === clean);
      if (existingIdx >= 0) {
        setHistoryIndex(existingIdx);
        return prev;
      }
      const next = [...prev, { text: clean, source: entry.source }].slice(-12);
      setHistoryIndex(next.length - 1);
      return next;
    });
  }, []);

  const runGenerate = useCallback((
    base: BlessingCardTarget,
    overrides: Partial<BlessingPayload>,
    options?: {
      forceNew?: boolean;
      persistCustomization?: StoredCustomization;
      minDelayMs?: number;
      skipFlipWhenCached?: boolean;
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
        pushHistory({ text: cached.text, source: cached.source });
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

    // Flip cleanly 180deg to back face (even multiple -> odd multiple of -180).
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
        pushHistory({ text: nextText, source: nextSource });
        // Flip cleanly another 180deg back to front face (no 540deg over-spin!).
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
  }, [accountId, clearTimers, pushHistory]);

  useEffect(() => {
    if (!target) return undefined;
    const key = buildStorageKey(accountId, target);
    const stored = readStoredCustomization(key);
    const nextRecipient = stored?.recipient ?? "";
    const nextCustomRequest = stored?.custom_request ?? "";
    const nextStyle = stored?.style ?? "warm";
    const nextLength = stored?.length ?? "medium";
    const nextEmoji = stored?.emoji ?? true;
    let nextSkin: BlessingSkinId = "default";
    try {
      const savedSkin = window.localStorage.getItem(`${storageKey}:skin`) as BlessingSkinId | null;
      if (savedSkin && BLESSING_SKINS.some((item) => item.value === savedSkin)) nextSkin = savedSkin;
    } catch {
      // Ignore localStorage access errors.
    }
    setSkin(nextSkin);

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
    setCustomOpen(false);
    setEditing(false);
    setCopied(false);
    setFeedback("");
    angleRef.current = 0;
    setAngle(0);

    if (cachedEntry && cachedEntry.text.trim()) {
      // Show cached blessing immediately without an unnecessary blocking spin.
      activeParamKeyRef.current = currentParamKey;
      textRef.current = cachedEntry.text;
      setText(cachedEntry.text);
      setSource(cachedEntry.source);
      setHistory([{ text: cachedEntry.text, source: cachedEntry.source }]);
      setHistoryIndex(0);
      busyRef.current = false;
      setBusy(false);
    } else {
      activeParamKeyRef.current = "";
      textRef.current = "";
      setText("");
      setSource("template");
      setHistory([]);
      setHistoryIndex(-1);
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
    // Re-initialize only when the target identity changes.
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
    if (customOpen && customPanelRef.current) {
      window.setTimeout(() => {
        customPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 60);
    }
  }, [customOpen]);

  useEffect(() => {
    if (editing && editTextareaRef.current) {
      editTextareaRef.current.focus();
      const len = editTextareaRef.current.value.length;
      editTextareaRef.current.setSelectionRange(len, len);
    }
  }, [editing]);

  const visual = useMemo(
    () => (target ? resolveSkinVisual(target.kind, target.name, skin) : null),
    [target, skin],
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

  const hasAppliedCustom = Boolean(appliedRecipient.trim() || appliedCustomRequest.trim());
  const hasDraftCustomChanges =
    recipient.trim() !== appliedRecipient.trim()
    || customRequest.trim() !== appliedCustomRequest.trim();

  const buildAppliedSnapshot = (
    patch?: Partial<Pick<BlessingPayload, "style" | "length" | "emoji">>,
  ): StoredCustomization => ({
    recipient: appliedRecipient.trim(),
    custom_request: appliedCustomRequest.trim(),
    style: patch?.style ?? style,
    length: patch?.length ?? length,
    emoji: patch?.emoji ?? emoji,
  });

  const handleAnother = () => {
    if (busyRef.current) return;
    const snapshot = buildAppliedSnapshot();
    runGenerate(target, snapshot, { forceNew: true, persistCustomization: snapshot });
  };

  const handleOptionChange = (patch: Partial<Pick<BlessingPayload, "style" | "length" | "emoji">>) => {
    if (busyRef.current) return;
    if (patch.style !== undefined) setStyle(patch.style);
    if (patch.length !== undefined) setLength(patch.length);
    if (patch.emoji !== undefined) setEmoji(patch.emoji);
    const snapshot = buildAppliedSnapshot(patch);
    runGenerate(target, snapshot, { persistCustomization: snapshot });
  };

  const handleApplyCustom = () => {
    if (busyRef.current) return;
    const snapshot: StoredCustomization = {
      recipient: recipient.trim(),
      custom_request: customRequest.trim(),
      style,
      length,
      emoji,
    };
    setCustomOpen(false);
    runGenerate(target, snapshot, {
      forceNew: hasDraftCustomChanges,
      persistCustomization: snapshot,
    });
  };

  const handleClearCustom = () => {
    if (busyRef.current) return;
    setRecipient("");
    setCustomRequest("");
    setCustomOpen(false);
    const cleared: StoredCustomization = {
      recipient: "",
      custom_request: "",
      style,
      length,
      emoji,
    };
    runGenerate(target, cleared, { persistCustomization: cleared });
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

  const handleHistoryStep = (delta: -1 | 1) => {
    const nextIdx = historyIndex + delta;
    if (nextIdx < 0 || nextIdx >= history.length) return;
    const entry = history[nextIdx];
    setHistoryIndex(nextIdx);
    setText(entry.text);
    setSource(entry.source);
    textRef.current = entry.text;
    setEditing(false);
    setCopied(false);
    if (storageKey && activeParamKeyRef.current) {
      writeBlessingCacheEntry(storageKey, activeParamKeyRef.current, {
        text: entry.text,
        source: entry.source,
        updatedAt: Date.now(),
      });
    }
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
    if (historyIndex >= 0) {
      setHistory((prev) => prev.map((item, idx) => (idx === historyIndex ? { ...item, text: nextVal } : item)));
    }
  };

  const handleCopy = async () => {
    const value = (text || textRef.current).trim();
    if (!value) return;
    const ok = await copyBlessingText(value);
    if (ok) {
      setCopied(true);
      setFeedback("已复制，直接粘贴到微信就能发啦");
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        setFeedback("");
        copyTimerRef.current = null;
      }, 2200);
    } else {
      setFeedback("复制受限，可点「微调」全选复制");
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

  const handleSaveImage = async () => {
    if (!target || !visual || busy || savingImage || !charCount) return;
    setSavingImage(true);
    try {
      const dataUrl = renderBlessingCardPngDataUrl({
        kind: target.kind,
        name: target.name,
        dateLabel: target.dateLabel,
        text,
        charCount,
        visual,
        subtitle: target.kind !== "holiday"
          ? `${target.name}${target.kind === "birthday" && target.age ? ` · ${target.age} 岁` : ""}${target.kind === "anniversary" && target.elapsedDays ? ` · 已过 ${target.elapsedDays} 天` : ""}`
          : undefined,
      });
      const result = await saveBlessingCardImage(dataUrl, `${target.name}-祝福贺卡`);
      setFeedback(result.mode === "album" ? `已保存到${result.location || "相册"}` : "贺卡图片已开始下载");
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "保存贺卡图片失败");
    } finally {
      setSavingImage(false);
    }
  };

  const handleSkinChange = (next: BlessingSkinId) => {
    setSkin(next);
    try {
      window.localStorage.setItem(`${storageKey}:skin`, next);
    } catch {
      // Best effort.
    }
  };

  return createPortal(
    <div
      className="blessing-modal-layer"
      role="presentation"
      onClick={() => { if (customOpen) setCustomOpen(false); else onClose(); }}
    >
      <section
        className="blessing-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`${target.name}祝福语贺卡`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="blessing-modal-head">
          <div className="blessing-modal-title">
            <span className="blessing-modal-icon" style={{ background: visual.sealBg }}>{visual.symbol}</span>
            <div>
              <strong>{target.name} · 祝福贺卡</strong>
              <p>{target.dateLabel}</p>
            </div>
          </div>
          <div className="blessing-modal-head-actions">
            {target.onOpenDetail && (
              <button
                type="button"
                className="blessing-head-link"
                onClick={() => {
                  const openDetail = target.onOpenDetail;
                  onClose();
                  openDetail?.();
                }}
              >
                <Info size={14} />
                <span>详情</span>
              </button>
            )}
            <button type="button" className="app-dialog-close" aria-label="关闭祝福语" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="blessing-mode-strip">
          <span className={`blessing-mode-badge ${hasAppliedCustom ? "is-custom" : ""}`}>
            {hasAppliedCustom
              ? (appliedRecipient ? `专属定制 · 给「${appliedRecipient}」` : "专属定制 · 已附加要求")
              : "通用祝福 · 适合直接转发"}
          </span>
          {hasAppliedCustom && (
            <button
              type="button"
              className="blessing-mode-reset"
              disabled={busy}
              onClick={handleClearCustom}
            >
              切回通用
            </button>
          )}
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
                boxShadow: `0 20px 44px -18px ${visual.accent}52, 0 6px 16px rgba(15, 23, 42, 0.08)`,
              }}
            >
              <div className="blessing-card-pattern" style={{ backgroundImage: visual.pattern }} aria-hidden="true" />
              <div className="blessing-card-border" style={{ borderColor: `${visual.accent}2e` }} aria-hidden="true" />
              <div className="blessing-card-topline">
                <span className="blessing-card-kicker" style={{ color: visual.accent }}>{visual.kicker}</span>
                <div className="blessing-card-top-right">
                  {!busy && charCount > 0 && (
                    <button
                      type="button"
                      className={`blessing-edit-chip ${editing ? "is-active" : ""}`}
                      style={{ color: visual.accent, borderColor: `${visual.accent}33` }}
                      onClick={() => setEditing((prev) => !prev)}
                    >
                      {editing ? <Check size={11} /> : <Pencil size={11} />}
                      <span>{editing ? "完成" : "微调"}</span>
                    </button>
                  )}
                  <span
                    className={`blessing-source-pill ${source === "ai" ? "is-ai" : ""}`}
                    style={{ color: visual.accent, borderColor: `${visual.accent}33` }}
                  >
                    {busy && !textRef.current ? "生成中" : source === "ai" ? "AI 撰写" : "精选模板"}
                  </span>
                </div>
              </div>

              <div className="blessing-card-body">
                <span className="blessing-card-symbol" aria-hidden="true">{visual.symbol}</span>
                <h3 style={{ color: visual.ink }}>{visual.heading}</h3>
                {target.kind !== "holiday" && (
                  <p className="blessing-card-subtitle" style={{ color: visual.softInk }}>
                    {target.name}
                    {target.kind === "birthday" && target.age ? ` · ${target.age} 岁` : ""}
                    {target.kind === "anniversary" && target.elapsedDays
                      ? ` · 已过 ${target.elapsedDays} 天`
                      : target.kind === "anniversary" && target.years
                        ? ` · 第 ${target.years} 周年`
                        : ""}
                  </p>
                )}
                <div className="blessing-card-divider" style={{ background: `${visual.accent}33` }} aria-hidden="true" />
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

              <div className="blessing-card-footer" style={{ color: visual.softInk }}>
                <span>{charCount > 0 ? `${charCount} 字` : target.dateLabel}</span>
                {history.length > 1 ? (
                  <div className="blessing-history-pager">
                    <button
                      type="button"
                      aria-label="上一条祝福"
                      disabled={busy || historyIndex <= 0}
                      onClick={() => handleHistoryStep(-1)}
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <span>{historyIndex + 1}/{history.length}</span>
                    <button
                      type="button"
                      aria-label="下一条祝福"
                      disabled={busy || historyIndex >= history.length - 1}
                      onClick={() => handleHistoryStep(1)}
                    >
                      <ChevronRight size={13} />
                    </button>
                  </div>
                ) : (
                  <span className="blessing-card-seal" style={{ background: visual.sealBg }}>福</span>
                )}
              </div>
            </div>

            <div
              className="blessing-card-face blessing-card-back"
              style={{
                background: visual.gradient,
                color: visual.ink,
                boxShadow: `0 20px 44px -18px ${visual.accent}52, 0 6px 16px rgba(15, 23, 42, 0.08)`,
              }}
            >
              <div className="blessing-card-pattern" style={{ backgroundImage: visual.pattern }} aria-hidden="true" />
              <div className="blessing-card-border" style={{ borderColor: `${visual.accent}2e` }} aria-hidden="true" />
              <div className="blessing-back-seal" style={{ background: visual.sealBg }}>
                <Wand2 size={24} />
              </div>
              <strong style={{ color: visual.ink }}>正在为你写祝福</strong>
              <p style={{ color: visual.softInk }}>
                {hasAppliedCustom
                  ? `结合「${target.name}」与你的定制要求组织文案…`
                  : `正在准备「${target.name}」自然好发的通用祝福…`}
              </p>
              <div className="blessing-back-dots" aria-hidden="true"><i /><i /><i /></div>
            </div>
          </div>
        </div>

        {showTemplateCustomNotice && (
          <div className="blessing-fallback-notice" role="status">
            当前未调用 AI，已生成精选模板（定制要求未自动融入，可点右上角「微调」修改）
          </div>
        )}

        {feedback && <div className="blessing-feedback" role="status">{feedback}</div>}

        <div className="blessing-controls-panel">
          <div className="blessing-skin-row" role="radiogroup" aria-label="贺卡皮肤">
            <span className="blessing-control-label">皮肤</span>
            <div className="blessing-skin-options">
              {BLESSING_SKINS.map((item) => (
                <button
                  type="button"
                  key={item.value}
                  role="radio"
                  aria-checked={skin === item.value}
                  className={`blessing-skin-swatch skin-${item.value}${skin === item.value ? " active" : ""}`}
                  onClick={() => handleSkinChange(item.value)}
                  title={item.label}
                >
                  <i />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="blessing-control-row blessing-control-compact-row">
            <span className="blessing-control-label">风格</span>
            <AppleSelect
              compact
              value={style}
              title="祝福语风格"
              options={BLESSING_STYLES.map((item) => ({ value: item.value, label: item.label }))}
              onChange={(value) => handleOptionChange({ style: value as BlessingStyle })}
            />
            <button
              type="button"
              className={`blessing-emoji-pill ${emoji ? "is-on" : ""}`}
              aria-pressed={emoji}
              onClick={() => handleOptionChange({ emoji: !emoji })}
            >
              <span>{emoji ? "😊 表情" : "纯文字"}</span>
            </button>
          </div>

          <div className="blessing-control-row blessing-length-row">
            <span className="blessing-control-label">字数</span>
            <div className="blessing-length-segments" role="radiogroup" aria-label="祝福语字数">
              {BLESSING_LENGTHS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="radio"
                  aria-checked={length === item.value}
                  className={length === item.value ? "active" : ""}
                  onClick={() => { if (length !== item.value) handleOptionChange({ length: item.value }); }}
                >
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </button>
              ))}
            </div>
          </div>
        </div>

        {customOpen && (
          <div className="blessing-custom-panel" ref={customPanelRef}>
            <div className="blessing-custom-head">
              <strong><UserRound size={15} /> 人物专属定制</strong>
              <small>填写后自动切为专属祝福</small>
            </div>

            <div className="blessing-custom-field">
              <span>称呼（选填）</span>
              <input
                value={recipient}
                maxLength={40}
                placeholder="例如：王老师、老妈、阿杰、课题组"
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
              <span>想写进去的内容（选填）</span>
              <textarea
                value={customRequest}
                maxLength={400}
                rows={3}
                placeholder="直接说大白话，例如：感谢王老师上学期帮我改论文；结尾顺便祝师母身体健康；用排比句写。"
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

            <div className="blessing-custom-actions">
              <button type="button" className="app-dialog-secondary" onClick={handleClearCustom}>清空定制</button>
              <button type="button" className="app-dialog-primary" disabled={busy} onClick={handleApplyCustom}>
                <Sparkles size={15} /> {recipient.trim() || customRequest.trim() ? "生成专属祝福" : "生成通用祝福"}
              </button>
            </div>
            <p className="blessing-points-hint">调用 AI 重新生成约消耗 2～5 积分；本地模板与已缓存内容不消耗积分。</p>
          </div>
        )}

        <div className="blessing-save-image-row">
          <button
            type="button"
            className="blessing-save-image-btn"
            disabled={busy || savingImage || !charCount}
            onClick={() => void handleSaveImage()}
          >
            {savingImage ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
            <span>{savingImage ? "正在生成图片…" : "保存高清贺卡图片"}</span>
          </button>
        </div>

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
            className={`blessing-action-btn customize ${customOpen || hasAppliedCustom ? "active" : ""}`}
            onClick={() => setCustomOpen((prev) => !prev)}
          >
            <UserRound size={16} />
            <span>{customOpen ? "收起定制" : hasAppliedCustom ? "已定制" : "人物定制"}</span>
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
