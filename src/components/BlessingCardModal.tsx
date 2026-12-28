import {
  Check,
  Copy,
  Loader2,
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
import {
  BLESSING_LENGTHS,
  BLESSING_STYLES,
  HOBBY_SUGGESTIONS,
  RECIPIENT_ROLE_PRESETS,
  TRAIT_SUGGESTIONS,
  buildLocalBlessingText,
  resolveBlessingVisual,
  type BlessingKind,
  type BlessingLength,
  type BlessingPayload,
  type BlessingStyle,
} from "../utils/blessings";

const APP_BACK_EVENT_NAME = "event-schedule-back";
const STORAGE_KEY_PREFIX = "event_schedule_blessing_custom:";
const BLESSING_CACHE_KEY_PREFIX = "event_schedule_blessing_cache:v2:";

type CachedBlessingEntry = {
  text: string;
  source: "ai" | "template";
  updatedAt: number;
};

type StoredCustomization = Pick<BlessingPayload, "recipient" | "recipient_role" | "traits" | "hobbies" | "memories"> & {
  style?: BlessingStyle;
  length?: BlessingLength;
  emoji?: boolean;
  activeKey?: string;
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

function buildBlessingParamKey(
  base: BlessingCardTarget,
  overrides: Partial<BlessingPayload>,
) {
  return [
    overrides.style || "warm",
    overrides.length || "medium",
    (overrides.emoji ?? true) ? "1" : "0",
    (overrides.recipient || "").trim(),
    (overrides.recipient_role || "").trim(),
    (overrides.traits || "").trim(),
    (overrides.hobbies || "").trim(),
    (overrides.memories || "").trim(),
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
  pruneCachedRecord(next);
  try {
    window.localStorage.setItem(BLESSING_CACHE_KEY_PREFIX + storageKey, JSON.stringify(next));
  } catch {
    // Cache is best-effort; generation still works when storage is full.
  }
}

function pruneCachedRecord(map: Record<string, CachedBlessingEntry>) {
  const keys = Object.keys(map);
  if (keys.length <= 40) return;
  const keep = keys.sort((a, b) => (map[b]?.updatedAt || 0) - (map[a]?.updatedAt || 0)).slice(0, 40);
  Object.keys(map).forEach((key) => {
    if (!keep.includes(key)) delete map[key];
  });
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
  const storageKey = target ? `${accountId || "local"}:${target.kind}:${target.name}:${target.dateLabel}` : "";
  const [style, setStyle] = useState<BlessingStyle>("warm");
  const [length, setLength] = useState<BlessingLength>("medium");
  const [emoji, setEmoji] = useState(true);
  const [recipient, setRecipient] = useState("");
  const [recipientRole, setRecipientRole] = useState("");
  const [traits, setTraits] = useState("");
  const [hobbies, setHobbies] = useState("");
  const [memories, setMemories] = useState("");
  const [customOpen, setCustomOpen] = useState(false);
  const [traitDraft, setTraitDraft] = useState("");
  const [hobbyDraft, setHobbyDraft] = useState("");

  const [text, setText] = useState("");
  const [source, setSource] = useState<"ai" | "template">("template");
  const [angle, setAngle] = useState(0);
  const [flipped, setFlipped] = useState(true);
  const [busy, setBusy] = useState(true);
  const [feedback, setFeedback] = useState("");

  const requestSeqRef = useRef(0);
  const busyRef = useRef(false);
  const timersRef = useRef<number[]>([]);
  const latestTextRef = useRef("");
  const textRef = useRef(text);
  textRef.current = text;
  const angleRef = useRef(0);
  const activeParamKeyRef = useRef("");

  const rotateTo = useCallback((nextAngle: number) => {
    angleRef.current = nextAngle;
    setAngle(nextAngle);
  }, []);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const revealInitialCache = useCallback((entry: CachedBlessingEntry) => {
    busyRef.current = true;
    setBusy(true);
    setFlipped(false);
    angleRef.current = 0;
    setAngle(0);
    timersRef.current.push(window.setTimeout(() => {
      setAngle(-180);
    }, 120));
    timersRef.current.push(window.setTimeout(() => {
      setText(entry.text);
      setSource(entry.source);
      textRef.current = entry.text;
      latestTextRef.current = entry.text;
      setFlipped(true);
      angleRef.current = -360;
      setAngle(-360);
      busyRef.current = false;
      setBusy(false);
    }, 560));
  }, []);

  const runGenerate = useCallback((
    base: BlessingCardTarget,
    overrides: Partial<BlessingPayload>,
    options?: {
      forceNew?: boolean;
      persistCustomization?: StoredCustomization | null;
      minDelayMs?: number;
      fastReveal?: boolean;
    },
  ) => {
    const seq = ++requestSeqRef.current;
    const basePayload: BlessingPayload = {
      kind: base.kind,
      name: base.name,
      date_label: base.dateLabel,
      notes: base.notes || "",
      age: base.age ?? null,
      years: base.years ?? null,
      elapsed_days: base.elapsedDays ?? null,
      recipient: "",
      recipient_role: "",
      traits: "",
      hobbies: "",
      memories: "",
      style: "warm",
      length: "medium",
      emoji: true,
    };
    const payload: BlessingPayload = {
      ...basePayload,
      ...overrides,
    };
    const paramKey = buildBlessingParamKey(base, overrides);

    const persistCustomizationWithKey = (key: string) => {
      if (options?.persistCustomization !== undefined && storageKey) {
        if (options.persistCustomization) {
          writeStoredCustomization(storageKey, { ...options.persistCustomization, activeKey: key });
        } else {
          writeStoredCustomization(storageKey, { recipient: "", recipient_role: "", traits: "", hobbies: "", memories: "", activeKey: key });
        }
      } else if (storageKey) {
        const prev = readStoredCustomization(storageKey);
        if (prev) writeStoredCustomization(storageKey, { ...prev, activeKey: key });
      }
    };

    const revealCached = (entry: CachedBlessingEntry) => {
      const duration = options?.fastReveal ? 520 : 780;
      busyRef.current = true;
      setBusy(true);
      setFeedback("");
      clearTimers();
      setFlipped(false);
      setSource(entry.source);
      textRef.current = entry.text;
      latestTextRef.current = entry.text;
      rotateTo(angleRef.current - 180);
      timersRef.current.push(window.setTimeout(() => {
        if (seq !== requestSeqRef.current) return;
        setText(entry.text);
        setFlipped(true);
        const currentBack = angleRef.current;
        const nextFront = (Math.floor(currentBack / 360) - 1) * 360;
        rotateTo(nextFront);
        busyRef.current = false;
        setBusy(false);
      }, duration));
    };

    if (!options?.forceNew) {
      const cached = readBlessingCache(storageKey)[paramKey];
      if (cached && cached.text.trim()) {
        persistCustomizationWithKey(paramKey);
        revealCached(cached);
        return;
      }
      if (activeParamKeyRef.current === paramKey && textRef.current.trim()) {
        persistCustomizationWithKey(paramKey);
        revealCached({
          text: textRef.current,
          source,
          updatedAt: Date.now(),
        });
        return;
      }
    }

    payload.previous_text = options?.forceNew ? textRef.current : "";
    const minDelay = options?.minDelayMs ?? (options?.fastReveal ? 760 : 980);
    const startedAt = Date.now();

    busyRef.current = true;
    setBusy(true);
    setFeedback("");
    clearTimers();
    setFlipped(false);
    rotateTo(angleRef.current - 180);

    const finish = (nextText: string, nextSource: "ai" | "template") => {
      if (seq !== requestSeqRef.current) return;
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, minDelay - elapsed);
      timersRef.current.push(window.setTimeout(() => {
        if (seq !== requestSeqRef.current) return;
        latestTextRef.current = nextText;
        textRef.current = nextText;
        setText(nextText);
        setSource(nextSource);
        activeParamKeyRef.current = paramKey;
        persistCustomizationWithKey(paramKey);
        writeBlessingCacheEntry(storageKey, paramKey, {
          text: nextText,
          source: nextSource,
          updatedAt: Date.now(),
        });
        setFlipped(true);
        const currentBack = angleRef.current;
        const nextFront = (Math.floor(currentBack / 360) - 1) * 360;
        rotateTo(nextFront);
        busyRef.current = false;
        setBusy(false);
      }, remaining));
    };

    api.generateBlessing(payload)
      .then((res) => finish(res.text, res.source))
      .catch(() => finish(buildLocalBlessingText(payload), "template"));
  }, [clearTimers, rotateTo, source, storageKey]);

  useEffect(() => {
    if (!target) return undefined;
    const key = `${accountId || "local"}:${target.kind}:${target.name}:${target.dateLabel}`;
    const stored = readStoredCustomization(key);
    const currentParamKey = buildBlessingParamKey(target, {
      recipient: stored?.recipient ?? "",
      recipient_role: stored?.recipient_role ?? "",
      traits: stored?.traits ?? "",
      hobbies: stored?.hobbies ?? "",
      memories: stored?.memories ?? "",
      style: stored?.style ?? "warm",
      length: stored?.length ?? "medium",
      emoji: stored?.emoji ?? true,
    });
    const targetKey = stored?.activeKey || currentParamKey;
    const cachedEntry = targetKey ? readBlessingCache(key)[targetKey] : undefined;
    activeParamKeyRef.current = cachedEntry ? targetKey : "";
    const nextRecipient = stored?.recipient ?? "";
    const nextRole = stored?.recipient_role ?? "";
    const nextTraits = stored?.traits ?? "";
    const nextHobbies = stored?.hobbies ?? "";
    const nextMemories = stored?.memories ?? "";
    const nextStyle = stored?.style ?? "warm";
    const nextLength = stored?.length ?? "medium";
    const nextEmoji = stored?.emoji ?? true;

    setRecipient(nextRecipient);
    setRecipientRole(nextRole);
    setTraits(nextTraits);
    setHobbies(nextHobbies);
    setMemories(nextMemories);
    setStyle(nextStyle);
    setLength(nextLength);
    setEmoji(nextEmoji);
    setCustomOpen(false);
    setFeedback("");
    setText(cachedEntry?.text || "");
    setSource(cachedEntry?.source || "template");
    textRef.current = cachedEntry?.text || "";
    angleRef.current = 0;
    setAngle(0);
    setFlipped(false);

    if (cachedEntry && cachedEntry.text.trim()) {
      revealInitialCache(cachedEntry);
    } else {
      runGenerate(target, {
        recipient: nextRecipient,
        recipient_role: nextRole,
        traits: nextTraits,
        hobbies: nextHobbies,
        memories: nextMemories,
        style: nextStyle,
        length: nextLength,
        emoji: nextEmoji,
      }, { fastReveal: true, minDelayMs: 1050 });
    }

    return () => {
      requestSeqRef.current += 1;
      busyRef.current = false;
      clearTimers();
    };
    // Re-initialize only when the target identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.kind, target?.recordId, target?.name, target?.dateLabel]);

  useEffect(() => {
    if (!target) return undefined;
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (customOpen) setCustomOpen(false);
      else onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (customOpen) setCustomOpen(false);
      else onClose();
    };
    window.addEventListener(APP_BACK_EVENT_NAME, onBack, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener(APP_BACK_EVENT_NAME, onBack, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [target, customOpen, onClose]);

  const visual = useMemo(
    () => (target ? resolveBlessingVisual(target.kind, target.name) : null),
    [target],
  );

  if (!target || !visual) return null;

  const hasCustom = Boolean(recipient.trim() || recipientRole.trim() || traits.trim() || hobbies.trim() || memories.trim());
  const persistSnapshot = (): StoredCustomization => ({
    recipient: recipient.trim(),
    recipient_role: recipientRole.trim(),
    traits: traits.trim(),
    hobbies: hobbies.trim(),
    memories: memories.trim(),
    style,
    length,
    emoji,
  });

  const handleAnother = () => {
    if (busyRef.current) return;
    runGenerate(target, persistSnapshot(), { forceNew: true, persistCustomization: persistSnapshot() });
  };

  const handleOptionChange = (patch: Partial<Pick<BlessingPayload, "style" | "length" | "emoji">>) => {
    const nextStyle = patch.style ?? style;
    const nextLength = patch.length ?? length;
    const nextEmoji = patch.emoji ?? emoji;
    if (patch.style !== undefined) setStyle(patch.style);
    if (patch.length !== undefined) setLength(patch.length);
    if (patch.emoji !== undefined) setEmoji(patch.emoji);
    const snapshot: StoredCustomization = {
      recipient: recipient.trim(),
      recipient_role: recipientRole.trim(),
      traits: traits.trim(),
      hobbies: hobbies.trim(),
      memories: memories.trim(),
      style: nextStyle,
      length: nextLength,
      emoji: nextEmoji,
    };
    runGenerate(target, snapshot, { persistCustomization: snapshot });
  };

  const toggleTag = (field: "traits" | "hobbies", tag: string) => {
    const current = field === "traits" ? traits : hobbies;
    const parts = current.split(/[、,，\s]+/).map((item) => item.trim()).filter(Boolean);
    const nextParts = parts.includes(tag) ? parts.filter((item) => item !== tag) : [...parts, tag];
    const joined = nextParts.join("、");
    if (field === "traits") setTraits(joined);
    else setHobbies(joined);
  };

  const hasTag = (field: "traits" | "hobbies", tag: string) => {
    const current = field === "traits" ? traits : hobbies;
    return current.split(/[、,，\s]+/).includes(tag);
  };

  const applyTagsDraft = () => {
    if (traitDraft.trim()) {
      const merged = [traits.trim(), traitDraft.trim()].filter(Boolean).join("、");
      setTraits(merged);
      setTraitDraft("");
    }
    if (hobbyDraft.trim()) {
      const merged = [hobbies.trim(), hobbyDraft.trim()].filter(Boolean).join("、");
      setHobbies(merged);
      setHobbyDraft("");
    }
  };

  const handleApplyCustom = () => {
    const mergedTraits = [traits.trim(), traitDraft.trim()].filter(Boolean).join("、");
    const mergedHobbies = [hobbies.trim(), hobbyDraft.trim()].filter(Boolean).join("、");
    setTraits(mergedTraits);
    setHobbies(mergedHobbies);
    setTraitDraft("");
    setHobbyDraft("");
    setCustomOpen(false);
    const snapshot: StoredCustomization = {
      recipient: recipient.trim(),
      recipient_role: recipientRole.trim(),
      traits: mergedTraits,
      hobbies: mergedHobbies,
      memories: memories.trim(),
      style,
      length,
      emoji,
    };
    runGenerate(target, snapshot, { persistCustomization: snapshot });
  };

  const handleClearCustom = () => {
    setRecipient("");
    setRecipientRole("");
    setTraits("");
    setHobbies("");
    setMemories("");
    setTraitDraft("");
    setHobbyDraft("");
    setCustomOpen(false);
    runGenerate(target, {
      recipient: "",
      recipient_role: "",
      traits: "",
      hobbies: "",
      memories: "",
      style,
      length,
      emoji,
    });
  };

  const handleCopy = async () => {
    const value = text || latestTextRef.current;
    if (!value) return;
    const ok = await copyBlessingText(value);
    setFeedback(ok ? "祝福语已复制，可以直接粘贴发送啦" : "复制受限，请长按卡片文字手动复制");
    if (ok) {
      timersRef.current.push(window.setTimeout(() => setFeedback(""), 2400));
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
          <button type="button" className="app-dialog-close" aria-label="关闭祝福语" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="blessing-card-stage">
          <div
            className={`blessing-card-3d ${busy ? "is-loading" : "is-settled"}`}
            style={{ transform: `rotateY(${angle}deg) rotateZ(${flipped ? 0 : -6}deg)` }}
            aria-busy={busy}
          >
            <div
              className="blessing-card-face blessing-card-front"
              style={{
                background: visual.gradient,
                color: visual.ink,
                boxShadow: `0 22px 48px -18px ${visual.accent}55, 0 6px 16px rgba(15, 23, 42, 0.08)`,
              }}
            >
              <div className="blessing-card-pattern" style={{ backgroundImage: visual.pattern }} aria-hidden="true" />
              <div className="blessing-card-border" style={{ borderColor: `${visual.accent}2e` }} aria-hidden="true" />
              <div className="blessing-card-topline">
                <span className="blessing-card-kicker" style={{ color: visual.accent }}>{visual.kicker}</span>
                <span
                  className={`blessing-source-pill ${source === "ai" ? "is-ai" : ""}`}
                  style={{ color: visual.accent, borderColor: `${visual.accent}33` }}
                >
                  {busy && !textRef.current ? "生成中" : source === "ai" ? "AI 定制" : "主题精选"}
                </span>
              </div>

              <div className="blessing-card-body">
                <span className="blessing-card-symbol" aria-hidden="true">{visual.symbol}</span>
                <h3 style={{ color: visual.ink }}>{visual.heading}</h3>
                {target.kind !== "holiday" && (
                  <p className="blessing-card-subtitle" style={{ color: visual.softInk }}>
                    {target.name}{target.age ? ` · ${target.age} 岁` : ""}{target.elapsedDays ? ` · 已相伴 ${target.elapsedDays} 天` : target.years ? ` · 第 ${target.years} 周年` : ""}
                  </p>
                )}
                <div className="blessing-card-divider" style={{ background: `${visual.accent}33` }} aria-hidden="true" />
                <p
                  className={`blessing-card-text length-${length} ${busy ? "is-switching" : "is-ready"}`}
                  style={{ color: visual.ink }}
                >
                  {text}
                </p>
              </div>

              <div className="blessing-card-footer" style={{ color: visual.softInk }}>
                <span>{target.dateLabel}</span>
                <span className="blessing-card-seal" style={{ background: visual.sealBg }}>福</span>
              </div>
            </div>

            <div
              className="blessing-card-face blessing-card-back"
              style={{
                background: visual.gradient,
                color: visual.ink,
                boxShadow: `0 22px 48px -18px ${visual.accent}55, 0 6px 16px rgba(15, 23, 42, 0.08)`,
              }}
            >
              <div className="blessing-card-pattern" style={{ backgroundImage: visual.pattern }} aria-hidden="true" />
              <div className="blessing-card-border" style={{ borderColor: `${visual.accent}2e` }} aria-hidden="true" />
              <div className="blessing-back-seal" style={{ background: visual.sealBg }}>
                <Wand2 size={26} />
              </div>
              <strong style={{ color: visual.ink }}>正在挑选心意祝福</strong>
              <p style={{ color: visual.softInk }}>
                {hasCustom ? `结合「${target.name}」主题与收卡人的专属信息…` : `正在准备「${target.name}」主题通用祝福…`}
              </p>
              <div className="blessing-back-dots" aria-hidden="true"><i /><i /><i /></div>
            </div>
          </div>
        </div>

        {feedback && <div className="blessing-feedback" role="status">{feedback}</div>}

        <div className="blessing-controls-panel">
          <div className="blessing-control-row">
            <span className="blessing-control-label">风格</span>
            <AppleSelect
              compact
              value={style}
              title="祝福语风格"
              options={BLESSING_STYLES.map((item) => ({ value: item.value, label: item.label }))}
              onChange={(value) => handleOptionChange({ style: value as BlessingStyle })}
            />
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

          <div className="blessing-control-row">
            <span className="blessing-control-label">表情</span>
            <button
              type="button"
              className={`blessing-emoji-toggle ${emoji ? "is-on" : ""}`}
              aria-pressed={emoji}
              onClick={() => handleOptionChange({ emoji: !emoji })}
            >
              <span>{emoji ? "✨ 添加表情" : "纯文字"}</span>
              <i className="blessing-switch-track"><b /></i>
            </button>
          </div>
        </div>

        {customOpen && (
          <div className="blessing-custom-panel">
            <div className="blessing-custom-head">
              <strong><UserRound size={15} /> 人物专属定制</strong>
              <small>填写的信息越多，祝福越贴心</small>
            </div>

            <div className="blessing-custom-field">
              <span>收祝福的人（名字 / 称呼 / 群体）</span>
              <input
                value={recipient}
                maxLength={40}
                placeholder="例如：王老师、妈妈、课题组全体同学"
                onChange={(event) => setRecipient(event.target.value)}
              />
            </div>

            <div className="blessing-custom-field">
              <span>与我的关系 / 对方身份</span>
              <div className="blessing-chip-cloud">
                {RECIPIENT_ROLE_PRESETS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className={recipientRole === item.label ? "active" : ""}
                    onClick={() => {
                      const next = recipientRole === item.label ? "" : item.label;
                      setRecipientRole(next);
                      if (next && item.style) setStyle(item.style);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="blessing-custom-field">
              <span>性格特点</span>
              <div className="blessing-chip-cloud compact">
                {TRAIT_SUGGESTIONS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={hasTag("traits", tag) ? "active" : ""}
                    onClick={() => toggleTag("traits", tag)}
                  >
                    {tag}
                  </button>
                ))}
              </div>
              <input
                className="blessing-inline-extra"
                value={traitDraft}
                maxLength={40}
                placeholder="补充性格（回车添加）"
                onChange={(event) => setTraitDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); applyTagsDraft(); } }}
              />
            </div>

            <div className="blessing-custom-field">
              <span>兴趣爱好</span>
              <div className="blessing-chip-cloud compact">
                {HOBBY_SUGGESTIONS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={hasTag("hobbies", tag) ? "active" : ""}
                    onClick={() => toggleTag("hobbies", tag)}
                  >
                    {tag}
                  </button>
                ))}
              </div>
              <input
                className="blessing-inline-extra"
                value={hobbyDraft}
                maxLength={40}
                placeholder="补充爱好（回车添加）"
                onChange={(event) => setHobbyDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); applyTagsDraft(); } }}
              />
            </div>

            <div className="blessing-custom-field">
              <span>共同回忆 / 特别想说的话</span>
              <textarea
                value={memories}
                maxLength={160}
                rows={2}
                placeholder="例如：一起备考的那个冬天、第一次见面时你帮我解围…"
                onChange={(event) => setMemories(event.target.value)}
              />
            </div>

            <div className="blessing-custom-actions">
              <button type="button" className="app-dialog-secondary" onClick={handleClearCustom}>清空定制</button>
              <button type="button" className="app-dialog-primary" onClick={handleApplyCustom}>
                <Sparkles size={15} /> 生成专属祝福
              </button>
            </div>
          </div>
        )}

        <div className="blessing-primary-actions">
          <button
            type="button"
            className="blessing-action-btn another"
            disabled={busy}
            onClick={handleAnother}
          >
            {busy ? <Loader2 size={17} className="spin" /> : <RefreshCw size={17} />}
            <span>{busy ? "生成中" : "换一个"}</span>
          </button>
          <button
            type="button"
            className={`blessing-action-btn customize ${customOpen || hasCustom ? "active" : ""}`}
            onClick={() => setCustomOpen((prev) => !prev)}
          >
            <UserRound size={17} />
            <span>{customOpen ? "收起定制" : "人物定制"}</span>
          </button>
          <button type="button" className="blessing-action-btn copy" onClick={() => void handleCopy()}>
            <Copy size={17} />
            <span>复制</span>
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
