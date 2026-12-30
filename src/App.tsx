import {
  AlertCircle,
  ArrowLeft,
  BrainCircuit,
  Cake,
  CalendarDays,
  ChartNoAxesGantt,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock3,
  Expand,
  Database,
  Eye,
  EyeOff,
  FileText,
  Gauge,
  Heart,
  Image as ImageIcon,
  ImagePlus,
  KeyRound,
  ListChecks,
  Loader2,
  Mic,
  PartyPopper,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Volume2,
} from "lucide-react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor, registerPlugin } from "@capacitor/core";
import type { ComponentType, CSSProperties, PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent, WheelEvent as ReactWheelEvent } from "react";
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { API_BASE, API_REQUEST_ACTIVITY_EVENT, api, getApiToken, getStoredAuthUser, hasApiToken, isAuthError, prepareSyncSnapshotForUpload, setApiToken, SYNC_FAILURE_EVENT } from "./api";
import { fetchRemoteSnapshot, flushOfflineMutations, mergeRemoteRecordsIntoLocal, setActiveSyncUser } from "./api";
import {
  createEmptyWorkspace,
  getCachedLocalWorkspaceForInitial,
  isSnapshotEmpty,
  isRemoteSubsetOfWorkspace,
  isLegacySnapshotFingerprint,
  isWorkspaceEmpty,
  isWorkspaceSubsetOfRemote,
  loadLocalWorkspace,
  loadLocalSyncMeta,
  localSnapshotContentFingerprint,
  localSnapshotFingerprint,
  mergeServerWorkspaceData,
  replaceLocalWorkspace,
  saveLocalSyncMeta,
  toSyncSnapshot,
  subscribeLocalSync,
  updateLocalSyncMeta,
  workspaceDiffSummary,
  workspaceFromRemote,
  workspacesEqual,
  type WorkspaceDiffBucket,
} from "./offlineSync";
import { AppleSegmentSelect, AppleSelect, type ApplePickerOption } from "./components/ApplePicker";
import { AppleDateTimePicker } from "./components/AppleDateTimePicker";
import { ButlerIcon } from "./components/ButlerIcon";
import { compareTags, sortTags } from "./utils/tags";
import { ButlerModule as ButlerModuleComponent } from "./components/ButlerModule";
import { buildAssistantContextKey, FloatingAssistant, type AssistantContext, type AssistantOpenRequest } from "./components/FloatingAssistant";
import { AppDialog, type AppDialogRequest } from "./components/AppDialog";
import { BlessingCardModal, type BlessingCardTarget } from "./components/BlessingCardModal";
import {
  birthdayDateLabel,
  birthdayOccurrencesInYear,
  upcomingBirthdayOccurrences,
  type BirthdayItem,
  type BirthdayOccurrence,
} from "./utils/birthdays";
import {
  anniversaryDateLabel,
  anniversaryElapsedDays,
  anniversaryOccurrencesInYear,
  upcomingAnniversaryOccurrences,
  type AnniversaryItem,
  type AnniversaryOccurrence,
} from "./utils/anniversaries";
import {
  holidayOccurrenceDateLabel,
  holidayOccurrencesInYear,
  upcomingHolidayOccurrences,
  type HolidayItem,
  type HolidayOccurrence,
} from "./utils/holidays";
import type { NotesPageAiBridge } from "./components/NotesModule";
import type { ActiveNoteContext } from "./components/NotesModule";
import type { EventsPageAiBridge } from "./components/EventsModule";
import type { SettingsSection } from "./components/SettingsModule";
import { loadSourceImageBlob } from "./sourceImageCache";
import {
  DEFAULT_FALLBACK_TIMEZONE,
  formatInTimeZone,
  getActiveTimeZone,
  getZonedParts,
  isValidTimeZone,
  nowInTimeZoneDate,
  setActiveTimeZone,
  toZonedInputValue,
  zonedDayKey,
  zonedInputToIso,
  zonedLocalDateAtMidday,
} from "./utils/timezone";
import type { AppUpdateInfo, AuthUser, EventItem, ModelProfile, NoteItem, Priority, Source, Stats, Tag, SyncSnapshot } from "./types";
import {
  dismissPermissionPromptForToday,
  hydrateEventReminder,
  hydrateEventsReminders,
  isPermissionPromptDismissedToday,
  normalizeEventItem,
  resolveDefaultModel,
  resolveEventReminderDate,
  saveLocalEventReminder,
} from "./utils/appHelpers";

const ButlerModule = memo(ButlerModuleComponent);
const loadEventsModule = () => import("./components/EventsModule");
const loadSettingsModule = () => import("./components/SettingsModule");
const loadNotesModule = () => import("./components/NotesModule");
const EventsModule = lazy(() => loadEventsModule().then((module) => ({ default: module.EventsModule })));
const SettingsModule = lazy(() => loadSettingsModule().then((module) => ({ default: module.SettingsModule })));
const NotesModule = lazy(() => loadNotesModule().then((module) => ({ default: module.NotesModule })));

const MAX_EVENT_NOTE_IMAGES = 4;
const MAX_EVENT_NOTE_IMAGE_BYTES = 10 * 1024 * 1024;

function eventNoteImageUrl(value: string) {
  if (!value) return "";
  if (/^(?:data:|blob:|https?:)/i.test(value)) return value;
  return `${API_BASE.replace(/\/+$/, "")}${value.startsWith("/") ? value : `/${value}`}`;
}

function EventNoteImageEditor({
  images,
  onChange,
  disabled = false,
}: {
  images: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const chooseImages = async (fileList: FileList | null) => {
    const files = Array.from(fileList ?? []);
    if (!files.length) return;
    if (images.length + files.length > MAX_EVENT_NOTE_IMAGES) {
      setMessage(`备注最多添加 ${MAX_EVENT_NOTE_IMAGES} 张图片`);
      return;
    }
    const invalid = files.find((file) => !file.type.startsWith("image/") || file.size > MAX_EVENT_NOTE_IMAGE_BYTES);
    if (invalid) {
      setMessage("仅支持图片，单张图片不能超过 10MB");
      return;
    }
    try {
      const next = await Promise.all(files.map((file) => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("图片读取失败"));
        reader.onerror = () => reject(new Error("图片读取失败"));
        reader.readAsDataURL(file);
      })));
      onChange([...images, ...next]);
      setMessage(null);
    } catch {
      setMessage("图片读取失败，请重试");
    }
  };

  return (
    <div className="event-note-image-editor">
      <div className="event-note-image-head">
        <span>备注图片（{images.length}/{MAX_EVENT_NOTE_IMAGES}）</span>
        <button
          type="button"
          className={disabled ? "event-note-image-add is-disabled" : "event-note-image-add"}
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
        >
          <ImagePlus size={15} />
          添加图片
        </button>
        <input
          ref={fileInputRef}
          className="event-note-image-input"
          type="file"
          accept="image/*"
          multiple
          disabled={disabled}
          onChange={(change) => {
            void chooseImages(change.target.files);
            change.target.value = "";
          }}
        />
      </div>
      {images.length > 0 && (
        <div className="event-note-image-grid">
          {images.map((image, index) => (
            <div className="event-note-image-item" key={`${image.slice(0, 48)}-${index}`}>
              <button type="button" onClick={() => setPreviewUrl(eventNoteImageUrl(image))} title="查看图片">
                <img src={eventNoteImageUrl(image)} alt={`备注图片 ${index + 1}`} />
              </button>
              <button
                type="button"
                className="event-note-image-remove"
                aria-label="移除图片"
                onClick={() => onChange(images.filter((_, itemIndex) => itemIndex !== index))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {message && <small className="event-note-image-message">{message}</small>}
      {previewUrl && createPortal(
        <ImagePreviewModal imageUrl={previewUrl} title="备注图片" onClose={() => setPreviewUrl(null)} />,
        document.body,
      )}
    </div>
  );
}

type View = "butler" | "notes" | "events" | "calendar" | "gantt" | "settings";
type ThemeMode = "light" | "deep";
type StatusFilter = "all" | "active" | "done" | "overdue";
type EventQuickFilter = StatusFilter;
type EventSortMode = "urgency" | "deadline" | "remaining" | "created";
type ReminderRuleKey = "overdueDaily" | "todayAgendaDaily";
type ScheduledReminderKind = "eventReminder" | "birthday" | "anniversary" | "holiday" | "birthdayAdvance" | "anniversaryAdvance" | "holidayAdvance" | ReminderRuleKey;
type ReminderRule = { enabled: boolean; days: number; time: string };
type AlarmSettings = { enabled: boolean; sound: boolean; vibration: boolean };
type ReminderSettings = Record<ReminderRuleKey, ReminderRule> & { alarm: AlarmSettings };
type BootstrapCache = { events: EventItem[]; tags: Tag[]; models: ModelProfile[]; stats: Stats | null; birthdays?: BirthdayItem[]; anniversaries?: AnniversaryItem[]; holidays?: HolidayItem[]; cachedAt: string };
type EventNameModalState = { title: string; events: EventItem[] };
type AlarmOverlayState = { title: string; body: string; eventTitles: string[] };
type NativePermissionStatus = {
  microphone: boolean;
  camera: boolean;
  notifications: boolean;
  exactAlarm: boolean;
  fullScreenIntent: boolean;
  overlay: boolean;
  batteryUnrestricted: boolean;
  installPackages: boolean;
  miui: boolean;
  miuiManualPermissions: boolean;
  manufacturer: string;
  sdk: number;
};

type PrimaryView = Exclude<View, "settings" | "gantt">;
type FeatureVisibility = Record<PrimaryView, boolean>;
type NavItem = { id: View; label: string; icon: ComponentType<{ size?: number }> };

const navItems: NavItem[] = [
  { id: "butler", label: "事件管家", icon: ButlerIcon },
  { id: "notes", label: "记录", icon: FileText },
  { id: "events", label: "事件总览", icon: ListChecks },
  { id: "calendar", label: "事件日历", icon: CalendarDays },
  { id: "settings", label: "设置", icon: Settings },
];

const featureItems: Array<NavItem & { id: PrimaryView }> = [
  { id: "butler", label: "事件管家", icon: ButlerIcon },
  { id: "notes", label: "记录", icon: FileText },
  { id: "events", label: "事件总览", icon: ListChecks },
  { id: "calendar", label: "事件日历", icon: CalendarDays },
];

const primaryViews: PrimaryView[] = ["butler", "notes", "events", "calendar"];
const defaultFeatureVisibility: FeatureVisibility = {
  butler: true,
  notes: true,
  events: true,
  calendar: true,
};

const defaultReminderSettings: ReminderSettings = {
  overdueDaily: { enabled: false, days: 1, time: "09:00" },
  todayAgendaDaily: { enabled: false, days: 0, time: "08:30" },
  alarm: { enabled: false, sound: true, vibration: true },
};

function AppIcon() {
  return <img className="app-icon-svg" src="/app-icon.png" alt="" aria-hidden="true" />;
}

const priorityLabel: Record<string, string> = {
  low: "低",
  normal: "普通",
  high: "高",
  urgent: "紧急",
};

const prioritySegmentOptions: Array<{ value: Priority; label: string; tone?: "default" | "warn" | "danger" | "ok" }> = [
  { value: "low", label: "低" },
  { value: "normal", label: "普通" },
  { value: "high", label: "高", tone: "warn" },
  { value: "urgent", label: "紧急", tone: "danger" },
];

const editableStatusSegmentOptions: Array<{ value: EventItem["status"]; label: string; tone?: "default" | "warn" | "danger" | "ok" }> = [
  { value: "pending", label: "待处理" },
  { value: "in_progress", label: "进行中" },
  { value: "done", label: "已完成", tone: "ok" },
];

const filterStatusPickerOptions: ApplePickerOption[] = [
  { value: "all", label: "全部状态" },
  { value: "active", label: "进行中" },
  { value: "done", label: "已完成" },
  { value: "overdue", label: "已逾期" },
];

function buildTagPickerOptions(tags: Tag[], tagMap: Map<string, Tag>, emptyLabel = "未分类"): ApplePickerOption[] {
  return [
    { value: "", label: emptyLabel, color: "#8e8e93" },
    ...buildTagOptions(tags, tagMap).map((tag) => ({
      value: tag.id,
      label: formatTagName(tag, tagMap),
      color: tag.color || "#8e8e93",
    })),
  ];
}

const statusLabel: Record<string, string> = {
  pending: "待处理",
  in_progress: "进行中",
  done: "已完成",
  archived: "已完成",
  trashed: "回收站",
};

function readStoredTheme(): ThemeMode {
  const stored = window.localStorage.getItem("event_schedule_theme");
  return stored === "deep" ? stored : "light";
}

function readStoredFeatureVisibility(): FeatureVisibility {
  try {
    const stored = JSON.parse(window.localStorage.getItem("event_schedule_features") ?? "{}") as Partial<FeatureVisibility>;
    const next: FeatureVisibility = {
      butler: typeof stored.butler === "boolean" ? stored.butler : defaultFeatureVisibility.butler,
      notes: typeof stored.notes === "boolean" ? stored.notes : defaultFeatureVisibility.notes,
      events: typeof stored.events === "boolean" ? stored.events : defaultFeatureVisibility.events,
      calendar: typeof stored.calendar === "boolean" ? stored.calendar : defaultFeatureVisibility.calendar,
    };
    if (!next.butler && !next.notes && !next.events && !next.calendar) {
      return defaultFeatureVisibility;
    }
    return next;
  } catch {
    return defaultFeatureVisibility;
  }
}

function readStoredReminderSettings(): ReminderSettings {
  try {
    const stored = JSON.parse(window.localStorage.getItem("event_schedule_reminders") ?? "{}") as Partial<ReminderSettings>;
    return {
      overdueDaily: { ...defaultReminderSettings.overdueDaily, ...stored.overdueDaily },
      todayAgendaDaily: { ...defaultReminderSettings.todayAgendaDaily, ...stored.todayAgendaDaily },
      alarm: { ...defaultReminderSettings.alarm, ...stored.alarm },
    };
  } catch {
    return defaultReminderSettings;
  }
}

function bootstrapCacheKey(userId: string) {
  return `event_schedule_bootstrap_cache_${userId}`;
}

function readBootstrapCache(userId: string | undefined): BootstrapCache | null {
  if (!userId) return null;
  try {
    const raw = window.localStorage.getItem(bootstrapCacheKey(userId));
    if (!raw) return null;
    const cache = JSON.parse(raw) as BootstrapCache;
    if (!Array.isArray(cache.events) || !Array.isArray(cache.tags) || !Array.isArray(cache.models)) return null;
    return cache;
  } catch {
    return null;
  }
}

function writeBootstrapCache(userId: string, cache: Omit<BootstrapCache, "cachedAt">) {
  try {
    window.localStorage.setItem(bootstrapCacheKey(userId), JSON.stringify({ ...cache, cachedAt: new Date().toISOString() }));
  } catch {
    // A full localStorage cache should never block app startup or refresh.
  }
}

function requiredNativePermissionsReady(status: NativePermissionStatus, strongAlarmEnabled = false) {
  if (!strongAlarmEnabled) {
    return status.notifications && status.batteryUnrestricted;
  }
  return status.notifications
    && status.exactAlarm
    && status.fullScreenIntent
    && status.overlay
    && status.batteryUnrestricted;
}

type ConfirmAction = {
  title: string;
  body: string;
  confirmText: string;
  tone?: "danger" | "normal";
  onConfirm: () => Promise<void>;
  onCancel?: () => void;
};

type VoiceSession = {
  stop: () => Promise<string>;
  cancel?: () => Promise<void>;
};

type AudioRecorderSession = VoiceSession & {
  mode: "audio-recorder";
};

type NativeRecorderSession = VoiceSession & {
  mode: "native-recorder";
};

type VoicePhase = "idle" | "recording" | "transcribing";

type EventScheduleNativePlugin = {
  startRecording: () => Promise<void>;
  stopRecording: () => Promise<{ base64: string; mimeType: string; fileName: string }>;
  cancelRecording: () => Promise<void>;
  lockLandscape: () => Promise<void>;
  lockPortrait: () => Promise<void>;
  scheduleSystemAlarms: (payload: { alarms: SystemAlarmPayload[] }) => Promise<{ scheduled: number; exactAllowed: boolean; fullScreenAllowed: boolean }>;
  cancelSystemAlarms: () => Promise<void>;
  startAlarmVibration: () => Promise<void>;
  stopAlarmVibration: () => Promise<void>;
  testAlarmVibration: () => Promise<void>;
  stopBandSyncTest?: () => Promise<void>;
  stopAllActiveAlarms?: () => Promise<void>;
  ensureReminderNotificationChannel: () => Promise<void>;
  syncPersistentNotification: (payload: {
    todayCount: number;
    pendingCount: number;
    overdueCount: number;
    items: Array<{ id?: string; title: string; time: string; at?: number; completed?: boolean; overdue?: boolean }>;
  }) => Promise<{ shown: boolean }>;
  clearPersistentNotification: () => Promise<void>;
  syncHomeWidget: (payload: {
    pendingCount: number;
    items: Array<{ id?: string; title: string; time: string; at?: number; overdue?: boolean }>;
    authToken?: string;
    apiBase?: string;
  }) => Promise<{ updated: boolean }>;
  clearHomeWidget: () => Promise<void>;
  consumePendingAction: () => Promise<{ detail: string | null }>;
  getPermissionStatus: () => Promise<NativePermissionStatus>;
  requestStartupPermissions: () => Promise<NativePermissionStatus>;
  openSystemAlarmSettings: () => Promise<void>;
  openAppNotificationSettings: () => Promise<void>;
  openOverlayPermissionSettings: () => Promise<void>;
  openBatteryOptimizationSettings: () => Promise<void>;
  openMiuiPermissionEditor: () => Promise<void>;
  openMiuiAutoStartSettings: () => Promise<void>;
  openMiuiPowerSettings: () => Promise<void>;
  openInstallPermissionSettings: () => Promise<void>;
  downloadAndInstallApk: (payload: { url: string }) => Promise<{ installerOpened: boolean }>;
  downloadButlerFile: (payload: {
    url: string;
    token: string;
    userId: string;
    fileId: string;
    name: string;
    mimeType: string;
    modifiedAt: string;
  }) => Promise<CachedButlerFile>;
  listButlerFiles: (payload: { userId: string }) => Promise<{ files: CachedButlerFile[] }>;
  readButlerMarkdown: (payload: { userId: string; fileId: string }) => Promise<{ content: string; file: CachedButlerFile }>;
  openButlerFile: (payload: { userId: string; fileId: string }) => Promise<void>;
  deleteButlerFile: (payload: { userId: string; fileId: string }) => Promise<{ deleted: boolean }>;
  addListener: (
    eventName: "apkDownloadProgress",
    listener: (progress: ApkDownloadProgress) => void,
  ) => Promise<{ remove: () => Promise<void> }>;
};

type CachedButlerFile = {
  id: string;
  userId: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedAt: string;
  localFileName: string;
};

type ApkDownloadProgress = {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
};

type UpdateDownloadState = ApkDownloadProgress & {
  status: "downloading" | "installing" | "error";
  error?: string;
};

type SystemAlarmPayload = {
  id: number;
  title: string;
  body: string;
  at: number;
  eventTitles: string[];
  sound: boolean;
  vibration: boolean;
  repeatsDaily?: boolean;
};

const EventScheduleNative = registerPlugin<EventScheduleNativePlugin>("EventScheduleNative");
const appBackEventName = "event-schedule-back";
const appVersion = __APP_VERSION__;
const appVersionCode = __APP_VERSION_CODE__;
const isAndroidBuild = import.meta.env.MODE === "android";

function formatWorkspaceDiffLine(label: string, unit: string, bucket: WorkspaceDiffBucket) {
  const details: string[] = [];
  if (bucket.localOnly > 0) details.push(`仅本地 ${bucket.localOnly} ${unit}`);
  if (bucket.remoteOnly > 0) details.push(`仅云端 ${bucket.remoteOnly} ${unit}`);
  if (bucket.changed > 0) details.push(`内容不同 ${bucket.changed} ${unit}`);
  const detailText = details.length > 0 ? `（${details.join("、")}）` : "（一致）";
  return `${label}：本地 ${bucket.local} ${unit}，云端 ${bucket.remote} ${unit}${detailText}`;
}

function formatDownloadBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function useAsyncButtonFeedback() {
  useEffect(() => {
    type RequestActivity = { id: number; active: boolean };
    let candidate: { button: HTMLButtonElement; expiresAt: number } | null = null;
    const requestButtons = new Map<number, HTMLButtonElement>();
    const buttonRequestCounts = new Map<HTMLButtonElement, number>();
    const removalTimers = new Map<HTMLButtonElement, number>();

    const markPending = (button: HTMLButtonElement) => {
      const timer = removalTimers.get(button);
      if (timer) window.clearTimeout(timer);
      removalTimers.delete(button);
      button.classList.add("async-button-pending");
      button.setAttribute("aria-busy", "true");
    };

    const schedulePendingRemoval = (button: HTMLButtonElement) => {
      const timer = window.setTimeout(() => {
        button.classList.remove("async-button-pending");
        button.removeAttribute("aria-busy");
        removalTimers.delete(button);
      }, 120);
      removalTimers.set(button, timer);
    };

    const onClick = (event: MouseEvent) => {
      const target = event.target;
      const button = target instanceof Element ? target.closest("button") : null;
      if (!(button instanceof HTMLButtonElement) || button.disabled) return;
      if (
        button.matches(".nav-item, [role='tab'], [data-no-async-feedback]")
        || button.closest(".sidebar, .notes-mode-switch, .floating-ai-header-actions, .calendar-panel")
      ) {
        candidate = null;
        return;
      }
      candidate = { button, expiresAt: Date.now() + 300 };
    };

    const onActivity = (event: Event) => {
      const { id, active } = (event as CustomEvent<RequestActivity>).detail;
      if (active) {
        if (!candidate || candidate.expiresAt < Date.now() || !candidate.button.isConnected) return;
        const button = candidate.button;
        requestButtons.set(id, button);
        buttonRequestCounts.set(button, (buttonRequestCounts.get(button) ?? 0) + 1);
        candidate.expiresAt = Number.POSITIVE_INFINITY;
        markPending(button);
        return;
      }

      const button = requestButtons.get(id);
      if (!button) return;
      requestButtons.delete(id);
      const nextCount = Math.max(0, (buttonRequestCounts.get(button) ?? 1) - 1);
      if (nextCount > 0) {
        buttonRequestCounts.set(button, nextCount);
        return;
      }
      buttonRequestCounts.delete(button);
      if (candidate?.button === button) candidate.expiresAt = Date.now() + 350;
      schedulePendingRemoval(button);
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener(API_REQUEST_ACTIVITY_EVENT, onActivity);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(API_REQUEST_ACTIVITY_EVENT, onActivity);
      removalTimers.forEach((timer) => window.clearTimeout(timer));
      buttonRequestCounts.forEach((_count, button) => {
        button.classList.remove("async-button-pending");
        button.removeAttribute("aria-busy");
      });
    };
  }, []);
}

function App() {
  useAsyncButtonFeedback();
  const [, startNavigation] = useTransition();
  const [authUser, setAuthUser] = useState<AuthUser | null>(() => getStoredAuthUser());
  const [authChecking, setAuthChecking] = useState(() => hasApiToken() && !getStoredAuthUser());
  const [bootstrapCacheUserId, setBootstrapCacheUserId] = useState(() => getStoredAuthUser()?.id ?? "");
  const initialBootstrapCache = useMemo(() => readBootstrapCache(bootstrapCacheUserId), [bootstrapCacheUserId]);
  const initialLocalWorkspace = useMemo(() => {
    const userId = getStoredAuthUser()?.id ?? "";
    return userId ? getCachedLocalWorkspaceForInitial(userId) : null;
  }, []);
  const [view, setView] = useState<View>(() => {
    const stored = readStoredFeatureVisibility();
    return stored.events ? "events" : (primaryViews.find((id) => stored[id]) ?? "events");
  });
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(null);
  const [focusPermissionsToken, setFocusPermissionsToken] = useState(0);
  const [events, setEvents] = useState<EventItem[]>(() => hydrateEventsReminders(initialLocalWorkspace?.events ?? initialBootstrapCache?.events ?? []));
  const [tags, setTags] = useState<Tag[]>(() => sortTags(initialLocalWorkspace?.tags ?? initialBootstrapCache?.tags ?? []));
  const [models, setModels] = useState<ModelProfile[]>(() => initialLocalWorkspace?.models ?? initialBootstrapCache?.models ?? []);
  const [birthdays, setBirthdays] = useState<BirthdayItem[]>(() => initialLocalWorkspace?.birthdays ?? initialBootstrapCache?.birthdays ?? []);
  const [anniversaries, setAnniversaries] = useState<AnniversaryItem[]>(() => initialLocalWorkspace?.anniversaries ?? initialBootstrapCache?.anniversaries ?? []);
  const [holidays, setHolidays] = useState<HolidayItem[]>(() => initialLocalWorkspace?.holidays ?? initialBootstrapCache?.holidays ?? []);
  const [holidayReminderEnabled, setHolidayReminderEnabled] = useState(() => initialLocalWorkspace?.preferences?.holiday_reminder_enabled !== false);
  const [holidayCalendarEnabled, setHolidayCalendarEnabled] = useState(() => initialLocalWorkspace?.preferences?.holiday_calendar_enabled !== false);
  const [stats, setStats] = useState<Stats | null>(() => initialLocalWorkspace?.stats ?? initialBootstrapCache?.stats ?? null);
  const [selectedEvent, setSelectedEvent] = useState<EventItem | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [appDialog, setAppDialog] = useState<AppDialogRequest | null>(null);
  const [launchUpdatePrompt, setLaunchUpdatePrompt] = useState<AppUpdateInfo | null>(null);
  const [eventNameModal, setEventNameModal] = useState<EventNameModalState | null>(null);
  const [alarmOverlay, setAlarmOverlay] = useState<AlarmOverlayState | null>(null);
  const [permissionStatus, setPermissionStatus] = useState<NativePermissionStatus | null>(null);
  const [showPermissionPrompt, setShowPermissionPrompt] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readStoredTheme());
  const [appTimezone, setAppTimezone] = useState<string>(() => getActiveTimeZone());
  const [featureVisibility, setFeatureVisibility] = useState<FeatureVisibility>(() => readStoredFeatureVisibility());
  const [reminderSettings, setReminderSettings] = useState<ReminderSettings>(() => readStoredReminderSettings());
  const [notesRefreshToken, setNotesRefreshToken] = useState(0);
  const [initialNoteId, setInitialNoteId] = useState<string | null>(null);
  const [initialNotesMode, setInitialNotesMode] = useState<{ id: number; mode: "notes" | "knowledge" | "birthdays" | "anniversaries" | "holidays" } | null>(null);
  const [activeNoteContext, setActiveNoteContext] = useState<ActiveNoteContext | null>(null);
  const [assistantRequest, setAssistantRequest] = useState<AssistantOpenRequest | null>(null);
  const [eventCreateRequest, setEventCreateRequest] = useState<{ id: number } | null>(null);
  const [eventQuickFilterRequest, setEventQuickFilterRequest] = useState<{ id: number; filter: EventQuickFilter } | null>(null);
  const [butlerDraftPrompt, setButlerDraftPrompt] = useState<{ id: number; prompt: string; autoSend?: boolean } | null>(null);
  const [trashUndoEvent, setTrashUndoEvent] = useState<EventItem | null>(null);
  const trashUndoTimerRef = useRef<number | null>(null);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  const [assistantBusyKeys, setAssistantBusyKeys] = useState<Set<string>>(() => new Set());
  const [updatePrompt, setUpdatePrompt] = useState<AppUpdateInfo | null>(null);
  const [updateDownload, setUpdateDownload] = useState<UpdateDownloadState | null>(null);
  const [syncDialog, setSyncDialog] = useState<AppDialogRequest | null>(null);
  const [syncReady, setSyncReady] = useState(false);
  const syncDialogOpenRef = useRef(false);
  const notesAiBridgeRef = useRef<NotesPageAiBridge | null>(null);
  const eventsAiBridgeRef = useRef<EventsPageAiBridge | null>(null);
  const [knowledgeAutoRefine, setKnowledgeAutoRefine] = useState(true);
  const eventsRef = useRef(events);
  const tagsRef = useRef(tags);
  const modelsRef = useRef(models);
  const birthdaysRef = useRef(birthdays);
  const anniversariesRef = useRef(anniversaries);
  const holidaysRef = useRef(holidays);
  const statsRef = useRef(stats);
  const refreshRetryTimerRef = useRef<number | null>(null);
  const refreshRetryDelayRef = useRef(8_000);
  const refreshInFlightRef = useRef(false);
  const lastRefreshAttemptAtRef = useRef(0);
  const visibleRefreshTimerRef = useRef<number | null>(null);
  const reminderSettingsRef = useRef(reminderSettings);
  const reminderScheduleKeyRef = useRef("");
  const loadedLocalUserIdRef = useRef("");
  const syncingWorkspaceRef = useRef(false);
  const lastNativeActionRef = useRef<{ key: string; at: number } | null>(null);

  eventsRef.current = events;
  tagsRef.current = tags;
  modelsRef.current = models;
  birthdaysRef.current = birthdays;
  anniversariesRef.current = anniversaries;
  holidaysRef.current = holidays;
  statsRef.current = stats;

  const activeUpdatePrompt = updatePrompt ?? launchUpdatePrompt;

  useEffect(() => {
    setUpdateDownload(null);
  }, [activeUpdatePrompt?.latest_version_code]);

  useEffect(() => {
    if (!isAndroidBuild || !Capacitor.isNativePlatform()) return undefined;
    let cancelled = false;
    const check = () => {
      void api.appUpdate(appVersion, appVersionCode)
        .then((update) => {
          if (cancelled || !update.has_update) return;
          const dismissed = window.localStorage.getItem("event_schedule_update_dismissed_version");
          if (dismissed === `${update.latest_version_code}`) return;
          if (authUser) setUpdatePrompt(update);
          else setLaunchUpdatePrompt(update);
        })
        .catch(() => undefined);
    };
    const timer = window.setTimeout(check, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authUser?.id]);

  useEffect(() => {
    if (authUser && launchUpdatePrompt) {
      setUpdatePrompt(launchUpdatePrompt);
      setLaunchUpdatePrompt(null);
    }
  }, [authUser, launchUpdatePrompt]);

  const refreshNativePermissions = async () => {
    if (!isAndroidBuild || !Capacitor.isNativePlatform()) return null;
    try {
      const status = await EventScheduleNative.getPermissionStatus();
      setPermissionStatus(status);
      return status;
    } catch {
      return null;
    }
  };

  const clearRefreshRetry = () => {
    if (refreshRetryTimerRef.current === null) return;
    window.clearTimeout(refreshRetryTimerRef.current);
    refreshRetryTimerRef.current = null;
  };

  const scheduleRefreshRetry = () => {
    if (refreshRetryTimerRef.current !== null) return;
    const delay = refreshRetryDelayRef.current;
    refreshRetryTimerRef.current = window.setTimeout(() => {
      refreshRetryTimerRef.current = null;
      void refresh();
    }, delay);
    refreshRetryDelayRef.current = Math.min(delay * 2, 60_000);
  };

  const applyWorkspaceToUi = useCallback((workspace: {
    events: EventItem[];
    tags: Tag[];
    birthdays: BirthdayItem[];
    anniversaries: AnniversaryItem[];
    holidays: HolidayItem[];
    models: ModelProfile[];
    stats: Stats | null;
    preferences?: Record<string, unknown>;
  }) => {
    const hydratedEvents = hydrateEventsReminders(workspace.events);
    setEvents(hydratedEvents);
    setTags(sortTags(workspace.tags));
    setBirthdays(workspace.birthdays);
    setAnniversaries(workspace.anniversaries);
    setHolidays(workspace.holidays ?? []);
    if (workspace.preferences?.holiday_reminder_enabled !== undefined) {
      setHolidayReminderEnabled(workspace.preferences.holiday_reminder_enabled !== false);
    }
    if (workspace.preferences?.holiday_calendar_enabled !== undefined) {
      setHolidayCalendarEnabled(workspace.preferences.holiday_calendar_enabled !== false);
    }
    if (typeof workspace.preferences?.timezone === "string" && workspace.preferences.timezone) {
      setActiveTimeZone(workspace.preferences.timezone);
      setAppTimezone(workspace.preferences.timezone);
    }
    setModels(workspace.models);
    setStats(workspace.stats);
    setSelectedEvent((current) => current ? hydratedEvents.find((event) => event.id === current.id) ?? null : null);
  }, []);

  const applyRemoteSnapshotInBackground = useCallback(async (
    userId: string,
    local: NonNullable<Awaited<ReturnType<typeof loadLocalWorkspace>>>,
    remote: SyncSnapshot,
  ) => {
    const next = workspaceFromRemote(remote, local);
    await replaceLocalWorkspace(userId, next);
    await updateLocalSyncMeta(userId, {
      lastSyncedAt: Date.now(),
      serverFingerprint: localSnapshotFingerprint(remote),
    });
    applyWorkspaceToUi(next);
    setKnowledgeAutoRefine(remote.preferences?.knowledge_auto_refine !== false);
    setHolidayReminderEnabled(remote.preferences?.holiday_reminder_enabled !== false);
    setHolidayCalendarEnabled(remote.preferences?.holiday_calendar_enabled !== false);
  }, [applyWorkspaceToUi]);

  const applyLocalSnapshotInBackground = useCallback(async (
    userId: string,
    local: NonNullable<Awaited<ReturnType<typeof loadLocalWorkspace>>>,
  ) => {
    const uploadSnapshot = await prepareSyncSnapshotForUpload(toSyncSnapshot(local));
    await api.putSyncSnapshot(uploadSnapshot);
    const syncedRemote = await fetchRemoteSnapshot();
    const syncedLocal = workspaceFromRemote(syncedRemote, local);
    await replaceLocalWorkspace(userId, syncedLocal);
    await updateLocalSyncMeta(userId, {
      lastSyncedAt: Date.now(),
      serverFingerprint: localSnapshotFingerprint(syncedRemote),
      queue: [],
    });
    applyWorkspaceToUi(syncedLocal);
    setKnowledgeAutoRefine(syncedRemote.preferences?.knowledge_auto_refine !== false);
    setHolidayReminderEnabled(syncedRemote.preferences?.holiday_reminder_enabled !== false);
    setHolidayCalendarEnabled(syncedRemote.preferences?.holiday_calendar_enabled !== false);
  }, [applyWorkspaceToUi]);

  const resolveLoginConflict = useCallback(async (userId: string, local: Awaited<ReturnType<typeof loadLocalWorkspace>>, remote: SyncSnapshot) => {
    const localWorkspace = local ?? createEmptyWorkspace();
    const changes = workspaceDiffSummary(localWorkspace, remote);
    const diffLines = [
      formatWorkspaceDiffLine("事件", "条", changes.events),
      formatWorkspaceDiffLine("笔记", "篇", changes.notes),
      formatWorkspaceDiffLine("标签", "个", changes.tags),
      formatWorkspaceDiffLine("生日", "条", changes.birthdays),
      formatWorkspaceDiffLine("纪念日", "条", changes.anniversaries),
      formatWorkspaceDiffLine("节日", "条", changes.holidays),
      formatWorkspaceDiffLine("笔记分组", "个", changes.noteGroups),
    ].join("\n");
    const remotePreference = remote.preferences?.knowledge_auto_refine !== false;
    const localPreference = localWorkspace.preferences?.knowledge_auto_refine !== false;
    const remoteHolidayReminder = remote.preferences?.holiday_reminder_enabled !== false;
    const localHolidayReminder = localWorkspace.preferences?.holiday_reminder_enabled !== false;
    const remoteHolidayCalendar = remote.preferences?.holiday_calendar_enabled !== false;
    const localHolidayCalendar = localWorkspace.preferences?.holiday_calendar_enabled !== false;
    const preferenceDiffs: string[] = [];
    if (localPreference !== remotePreference) {
      preferenceDiffs.push(`“知识库自动提炼”：本地${localPreference ? "开启" : "关闭"} / 云端${remotePreference ? "开启" : "关闭"}`);
    }
    if (localHolidayReminder !== remoteHolidayReminder) {
      preferenceDiffs.push(`“节日提醒”：本地${localHolidayReminder ? "开启" : "关闭"} / 云端${remoteHolidayReminder ? "开启" : "关闭"}`);
    }
    if (localHolidayCalendar !== remoteHolidayCalendar) {
      preferenceDiffs.push(`“节日日历显示”：本地${localHolidayCalendar ? "开启" : "关闭"} / 云端${remoteHolidayCalendar ? "开启" : "关闭"}`);
    }
    const localTzValue = String(localWorkspace.preferences?.timezone || "Asia/Shanghai");
    const remoteTzValue = String(remote.preferences?.timezone || "Asia/Shanghai");
    if (localTzValue !== remoteTzValue) {
      preferenceDiffs.push(`“时区”：本地 ${localTzValue} / 云端 ${remoteTzValue}`);
    }
    const preferenceNote = preferenceDiffs.length
      ? `\n\n以下偏好设置不一致，将随本次选择一并生效：\n- ${preferenceDiffs.join("\n- ")}`
      : "";
    syncDialogOpenRef.current = true;
    const mergeByUpdatedAt = <T extends { id: string; updated_at?: string | null }>(localList: T[], remoteList: T[]): T[] => {
      const merged = new Map<string, T>();
      for (const item of remoteList) merged.set(item.id, item);
      for (const item of localList) {
        const existing = merged.get(item.id);
        if (!existing) {
          merged.set(item.id, item);
          continue;
        }
        const localTime = item.updated_at ? Date.parse(item.updated_at) : 0;
        const remoteTime = existing.updated_at ? Date.parse(existing.updated_at) : 0;
        if (localTime >= remoteTime) merged.set(item.id, item);
      }
      return Array.from(merged.values());
    };
    setSyncDialog({
      title: "发现本地与云端数据不一致",
      message: `本地与云端的数据存在差异：\n${diffLines}${preferenceNote}\n\n推荐「智能合并」：自动保留双方新增内容，同一条目保留最新修改；也可以选择「仅用云端」直接覆盖本地。`,
      requireChoice: true,
      hideCancel: true,
      confirmLabel: "智能合并（推荐）",
      secondaryLabel: "仅用云端数据",
      onConfirm: async () => {
        const remoteWorkspace = workspaceFromRemote(remote, localWorkspace);
        const mergedWorkspace = {
          ...remoteWorkspace,
          events: mergeByUpdatedAt(localWorkspace.events, remoteWorkspace.events),
          tags: mergeByUpdatedAt(localWorkspace.tags, remoteWorkspace.tags),
          notes: mergeByUpdatedAt(localWorkspace.notes, remoteWorkspace.notes),
          noteGroups: mergeByUpdatedAt(localWorkspace.noteGroups ?? [], remoteWorkspace.noteGroups ?? []),
          birthdays: mergeByUpdatedAt(localWorkspace.birthdays, remoteWorkspace.birthdays),
          anniversaries: mergeByUpdatedAt(localWorkspace.anniversaries, remoteWorkspace.anniversaries),
          holidays: mergeByUpdatedAt(localWorkspace.holidays, remoteWorkspace.holidays),
          models: mergeByUpdatedAt(localWorkspace.models, remoteWorkspace.models),
          preferences: {
            ...remoteWorkspace.preferences,
            ...localWorkspace.preferences,
          },
        };
        const uploadSnapshot = await prepareSyncSnapshotForUpload(toSyncSnapshot(mergedWorkspace));
        await api.putSyncSnapshot(uploadSnapshot);
        let syncedRemote: SyncSnapshot;
        try {
          syncedRemote = await fetchRemoteSnapshot();
        } catch {
          // The upload already succeeded; retry once before surfacing an error.
          await new Promise((resolve) => window.setTimeout(resolve, 800));
          syncedRemote = await fetchRemoteSnapshot();
        }
        const syncedLocal = workspaceFromRemote(syncedRemote, mergedWorkspace);
        await replaceLocalWorkspace(userId, syncedLocal);
        await updateLocalSyncMeta(userId, { queue: [] });
        await saveLocalSyncMeta(userId, {
          userId,
          lastSyncedAt: Date.now(),
          localRevision: 0,
          serverRevision: Date.now(),
          serverFingerprint: localSnapshotFingerprint(syncedRemote),
          queue: [],
        });
        applyWorkspaceToUi(syncedLocal);
        setKnowledgeAutoRefine(localPreference);
        setHolidayReminderEnabled(localHolidayReminder);
        setHolidayCalendarEnabled(localHolidayCalendar);
        syncDialogOpenRef.current = false;
      },
      onSecondary: async () => {
        const next = workspaceFromRemote(remote, localWorkspace);
        await replaceLocalWorkspace(userId, next);
        await updateLocalSyncMeta(userId, { queue: [] });
        await saveLocalSyncMeta(userId, {
          userId,
          lastSyncedAt: Date.now(),
          localRevision: 0,
          serverRevision: Date.now(),
          serverFingerprint: localSnapshotFingerprint(remote),
          queue: [],
        });
        applyWorkspaceToUi(next);
        setKnowledgeAutoRefine(remotePreference);
        setHolidayReminderEnabled(remoteHolidayReminder);
        setHolidayCalendarEnabled(remoteHolidayCalendar);
        syncDialogOpenRef.current = false;
      },
      onCancel: () => {
        syncDialogOpenRef.current = false;
      },
    });
  }, [applyWorkspaceToUi]);

  useEffect(() => {
    if (!syncDialog) return;
    syncDialogOpenRef.current = true;
    return () => {
      syncDialogOpenRef.current = false;
    };
  }, [syncDialog]);

  const refresh = async () => {
    if (!authUser) return;
    if (refreshInFlightRef.current || syncDialogOpenRef.current) return;
    const clearAuthState = () => {
      if (isAndroidBuild && Capacitor.isNativePlatform()) {
        void EventScheduleNative.clearPersistentNotification().catch(() => undefined);
        void EventScheduleNative.clearHomeWidget().catch(() => undefined);
      }
      setApiToken("");
      setActiveSyncUser("");
      setAuthUser(null);
      setEvents([]);
      setTags([]);
      setModels([]);
      setBirthdays([]);
      setAnniversaries([]);
      setHolidays([]);
      setStats(null);
      setSelectedEvent(null);
      setEventNameModal(null);
      setAlarmOverlay(null);
    };
    refreshInFlightRef.current = true;
    try {
      const [noteGroupsResult, notesResult] = await Promise.allSettled([api.noteGroups(), api.notes()]);
      try {
        const bootstrap = await api.bootstrap();
        const hydratedEvents = hydrateEventsReminders(bootstrap.events);
        if (bootstrap.events.length > 0) {
          await mergeServerWorkspaceData(authUser.id, { events: hydratedEvents });
        }
        await mergeServerWorkspaceData(authUser.id, {
          tags: bootstrap.tags,
          birthdays: bootstrap.birthdays,
          anniversaries: bootstrap.anniversaries ?? [],
          holidays: bootstrap.holidays ?? [],
          models: bootstrap.models,
          noteGroups: noteGroupsResult.status === "fulfilled" ? noteGroupsResult.value : (bootstrap as { note_groups?: import("./types").NoteGroup[] }).note_groups,
          notes: notesResult.status === "fulfilled" ? notesResult.value : undefined,
        });
        writeBootstrapCache(authUser.id, { ...bootstrap, events: hydratedEvents });
        clearRefreshRetry();
        refreshRetryDelayRef.current = 4_000;
        return;
      } catch (err) {
        if (isAuthError(err)) {
          clearAuthState();
          return;
        }
      }
      const [eventResult, tagResult, statResult, modelResult, birthdayResult, anniversaryResult, holidayResult] = await Promise.allSettled([
        api.events("?sort=urgency"),
        api.tags(),
        api.stats(),
        api.models(),
        api.birthdays(),
        api.anniversaries(),
        api.holidays(),
      ]);
      const authFailure = [eventResult, tagResult, statResult, modelResult, birthdayResult, anniversaryResult, holidayResult]
        .some((result) => result.status === "rejected" && isAuthError(result.reason));
      if (authFailure) {
        clearAuthState();
        return;
      }
      const eventData = eventResult.status === "fulfilled"
        ? hydrateEventsReminders(eventResult.value)
        : null;
      const hadCriticalSuccess = eventResult.status === "fulfilled" || tagResult.status === "fulfilled" || statResult.status === "fulfilled";
      if (hadCriticalSuccess) {
        const nextEvents = eventData ?? eventsRef.current;
        const nextTags = tagResult.status === "fulfilled" ? tagResult.value : tagsRef.current;
        const nextStats = statResult.status === "fulfilled" ? statResult.value : statsRef.current;
        const nextModels = modelResult.status === "fulfilled" ? modelResult.value : modelsRef.current;
        const nextBirthdays = birthdayResult.status === "fulfilled" ? birthdayResult.value : birthdaysRef.current;
        const nextAnniversaries = anniversaryResult.status === "fulfilled" ? anniversaryResult.value : anniversariesRef.current;
        const nextHolidays = holidayResult.status === "fulfilled" ? holidayResult.value : holidaysRef.current;
        if (eventResult.status === "fulfilled") {
          await mergeServerWorkspaceData(authUser.id, { events: nextEvents });
        }
        await mergeServerWorkspaceData(authUser.id, {
          tags: tagResult.status === "fulfilled" ? tagResult.value : undefined,
          birthdays: birthdayResult.status === "fulfilled" ? birthdayResult.value : undefined,
          anniversaries: anniversaryResult.status === "fulfilled" ? anniversaryResult.value : undefined,
          holidays: holidayResult.status === "fulfilled" ? holidayResult.value : undefined,
          models: nextModels,
          noteGroups: noteGroupsResult.status === "fulfilled" ? noteGroupsResult.value : undefined,
          notes: notesResult.status === "fulfilled" ? notesResult.value : undefined,
        });
        writeBootstrapCache(authUser.id, { events: nextEvents, tags: nextTags, models: nextModels, stats: nextStats, birthdays: nextBirthdays, anniversaries: nextAnniversaries, holidays: nextHolidays });
        clearRefreshRetry();
        refreshRetryDelayRef.current = 4_000;
      } else {
        scheduleRefreshRetry();
      }
    } catch {
      scheduleRefreshRetry();
    } finally {
      refreshInFlightRef.current = false;
      lastRefreshAttemptAtRef.current = Date.now();
    }
  };

  const upsertEvents = useCallback((updatedEvents: EventItem[]) => {
    if (!updatedEvents.length) return;
    const hydrated = hydrateEventsReminders(updatedEvents);
    if (authUser?.id) {
      void api.mergeEventsToLocal(hydrated);
    }
    setEvents((current) => {
      const updatedIds = new Set(hydrated.map((event) => event.id));
      return [...hydrated, ...current.filter((event) => !updatedIds.has(event.id))];
    });
    setSelectedEvent((current) => hydrated.find((event) => event.id === current?.id) ?? current);
  }, [authUser?.id]);

  const upsertEvent = useCallback((updatedEvent: EventItem) => upsertEvents([updatedEvent]), [upsertEvents]);

  const selectLatestEvent = useCallback((event: EventItem) => {
    const latest = eventsRef.current.find((item) => item.id === event.id);
    setSelectedEvent(latest ?? event);
  }, []);

  const removeEventLocally = useCallback((eventId: string) => {
    setEvents((current) => current.filter((event) => event.id !== eventId));
    setSelectedEvent((current) => current?.id === eventId ? null : current);
  }, []);

  useEffect(() => {
    const handleLocalTrash = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (id) removeEventLocally(id);
    };
    window.addEventListener("event-schedule-local-event-trashed", handleLocalTrash);
    return () => window.removeEventListener("event-schedule-local-event-trashed", handleLocalTrash);
  }, [removeEventLocally]);

  const trashEventLocally = useCallback((eventId: string) => {
    const target = eventsRef.current.find((event) => event.id === eventId) ?? null;
    setEvents((current) => current.map((event) => (
      event.id === eventId
        ? { ...event, status: "trashed", updated_at: new Date().toISOString() }
        : event
    )));
    setSelectedEvent((current) => current?.id === eventId ? null : current);
    if (target) {
      if (trashUndoTimerRef.current !== null) window.clearTimeout(trashUndoTimerRef.current);
      setTrashUndoEvent(target);
      trashUndoTimerRef.current = window.setTimeout(() => {
        setTrashUndoEvent(null);
        trashUndoTimerRef.current = null;
      }, 4500);
    }
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (trashUndoTimerRef.current !== null) window.clearTimeout(trashUndoTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!hasApiToken()) {
      setAuthChecking(false);
      return;
    }
    void api.me()
      .then((user) => {
        setAuthUser(user);
        setApiToken(window.localStorage.getItem("event_schedule_token") ?? "", user);
      })
      .catch((err) => {
        if (isAuthError(err)) {
          if (isAndroidBuild && Capacitor.isNativePlatform()) {
            void EventScheduleNative.clearPersistentNotification().catch(() => undefined);
            void EventScheduleNative.clearHomeWidget().catch(() => undefined);
          }
          setApiToken("");
          setAuthUser(null);
        }
      })
      .finally(() => setAuthChecking(false));
  }, []);

  useEffect(() => {
    if (!authUser) {
      loadedLocalUserIdRef.current = "";
      setSyncReady(false);
      return undefined;
    }
    const userId = authUser.id;
    let cancelled = false;
    if (loadedLocalUserIdRef.current !== userId) {
      loadedLocalUserIdRef.current = userId;
      void (async () => {
        let local = await loadLocalWorkspace(userId);
        if (cancelled) return;
        if (local) {
          setEvents(hydrateEventsReminders(local.events));
          setTags(sortTags(local.tags));
          setModels(local.models);
          setBirthdays(local.birthdays);
          setAnniversaries(local.anniversaries);
          setHolidays(local.holidays);
          if (local.preferences?.holiday_reminder_enabled !== undefined) {
            setHolidayReminderEnabled(local.preferences.holiday_reminder_enabled !== false);
          }
          if (local.preferences?.holiday_calendar_enabled !== undefined) {
            setHolidayCalendarEnabled(local.preferences.holiday_calendar_enabled !== false);
          }
          setStats(local.stats);
        }
        try {
          const pendingMeta = await loadLocalSyncMeta(userId);
          if (pendingMeta.queue.length > 0) {
            await flushOfflineMutations(userId).catch(() => undefined);
            local = await loadLocalWorkspace(userId);
            if (cancelled) return;
            if (local) applyWorkspaceToUi(local);
          }
          const metaAfterFlush = await loadLocalSyncMeta(userId);
          if (metaAfterFlush.queue.length > 0) {
            // Still offline or retrying: keep local data and let background sync finish later.
            if (!cancelled) setSyncReady(true);
            return;
          }
          const remote = await fetchRemoteSnapshot();
          if (cancelled) return;
          const current = local ?? createEmptyWorkspace();
          if (isWorkspaceEmpty(current) && isSnapshotEmpty(remote)) {
            await updateLocalSyncMeta(userId, {
              lastSyncedAt: Date.now(),
              serverFingerprint: localSnapshotFingerprint(remote),
              queue: [],
            });
          } else if (isWorkspaceEmpty(current)) {
            const next = workspaceFromRemote(remote, current);
            await replaceLocalWorkspace(userId, next);
            await saveLocalSyncMeta(userId, {
              userId,
              lastSyncedAt: Date.now(),
              localRevision: 0,
              serverRevision: Date.now(),
              serverFingerprint: localSnapshotFingerprint(remote),
              queue: [],
            });
            applyWorkspaceToUi(next);
            void mergeRemoteRecordsIntoLocal(userId, {
              events: next.events,
              tags: next.tags,
              birthdays: next.birthdays,
              anniversaries: next.anniversaries,
              holidays: next.holidays,
              notes: next.notes,
              models: next.models,
              preferences: next.preferences,
            });
            setKnowledgeAutoRefine(remote.preferences?.knowledge_auto_refine !== false);
            setHolidayReminderEnabled(remote.preferences?.holiday_reminder_enabled !== false);
            setHolidayCalendarEnabled(remote.preferences?.holiday_calendar_enabled !== false);
          } else if (isSnapshotEmpty(remote) || !workspacesEqual(current, remote)) {
            // Never prompt for trivial preference-only differences (e.g. timezone sync): apply remote prefs silently.
            const localDataOnly = { ...toSyncSnapshot(current), preferences: remote.preferences };
            if (localSnapshotFingerprint(localDataOnly) === localSnapshotFingerprint(remote)) {
              await applyRemoteSnapshotInBackground(userId, current, remote);
              if (!cancelled) setSyncReady(true);
              return;
            }
            const baseline = metaAfterFlush.serverFingerprint;
            const legacyBaseline = isLegacySnapshotFingerprint(baseline);
            const remoteFingerprint = legacyBaseline
              ? localSnapshotContentFingerprint(remote, baseline)
              : localSnapshotFingerprint(remote);
            const localFingerprint = legacyBaseline
              ? localSnapshotContentFingerprint(toSyncSnapshot(current), baseline)
              : localSnapshotFingerprint(toSyncSnapshot(current));
            const localMatchesBaseline = Boolean(baseline) && localFingerprint === baseline;
            const remoteMatchesBaseline = Boolean(baseline) && remoteFingerprint === baseline;
            const remoteHasData = !isSnapshotEmpty(remote);
            const remoteOnlyChanged = remoteHasData && localMatchesBaseline && !remoteMatchesBaseline;
            const localOnlyChanged = remoteHasData && remoteMatchesBaseline && !localMatchesBaseline;
            const hasBaseline = Boolean(baseline);
            const localIsSubset = hasBaseline && remoteHasData && isWorkspaceSubsetOfRemote(current, remote);
            const remoteIsSubset = hasBaseline && remoteHasData && isRemoteSubsetOfWorkspace(current, remote);
            if (legacyBaseline && localMatchesBaseline && remoteMatchesBaseline) {
              // 0.0.19 及更早版本的指纹不包含设置项；升级后先以云端设置补齐，避免误报冲突。
              await applyRemoteSnapshotInBackground(userId, current, remote);
            } else if (remoteOnlyChanged || (!localOnlyChanged && localIsSubset)) {
              // 本地没有未同步改动，云端已更新（AI / 网页 / 其他设备）：后台自动拉取。
              await applyRemoteSnapshotInBackground(userId, current, remote);
            } else if (localOnlyChanged || (!remoteOnlyChanged && remoteIsSubset)) {
              // 云端自上次同步后没有变化，本地领先：后台补传，避免无意义的冲突提示。
              await applyLocalSnapshotInBackground(userId, current);
            } else {
              await resolveLoginConflict(userId, local, remote);
            }
          } else {
            applyWorkspaceToUi(current);
            await updateLocalSyncMeta(userId, {
              lastSyncedAt: Date.now(),
              serverFingerprint: localSnapshotFingerprint(remote),
              queue: [],
            });
          }
          if (!cancelled) setSyncReady(true);
        } catch {
          // Keep local data visible and retry when the network returns.
          if (!cancelled) setSyncReady(true);
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [applyLocalSnapshotInBackground, applyRemoteSnapshotInBackground, applyWorkspaceToUi, authUser?.id, resolveLoginConflict]);

  useEffect(() => {
    if (!authUser || !syncReady) return undefined;
    const sync = () => {
      if (syncDialogOpenRef.current || syncingWorkspaceRef.current) return;
      syncingWorkspaceRef.current = true;
      void (async () => {
        try {
          await flushOfflineMutations(authUser.id);
          const meta = await loadLocalSyncMeta(authUser.id);
          if (meta.queue.length > 0) return;
          const local = await loadLocalWorkspace(authUser.id);
          if (!local) return;
          const remote = await fetchRemoteSnapshot();
          if (!workspacesEqual(local, remote)) {
            if (isSnapshotEmpty(remote)) return;
            // 会话期间的云端变化（AI 操作、网页端或其他设备）直接后台同步到本地，不弹冲突框。
            await applyRemoteSnapshotInBackground(authUser.id, local, remote);
            return;
          }
          await updateLocalSyncMeta(authUser.id, {
            lastSyncedAt: Date.now(),
            serverFingerprint: localSnapshotFingerprint(remote),
          });
        } catch {
          // Queue remains persisted locally and will be retried on the next resume or network event.
        } finally {
          syncingWorkspaceRef.current = false;
        }
      })();
    };
    const timer = window.setInterval(sync, 15_000);
    window.addEventListener("online", sync);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", sync);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [applyRemoteSnapshotInBackground, authUser?.id, syncReady]);

  useEffect(() => {
    if (!authUser || !syncReady) return undefined;
    const unsubscribe = subscribeLocalSync(() => {
      void (async () => {
        const workspace = await loadLocalWorkspace(authUser.id);
        if (!workspace || syncDialogOpenRef.current) return;
        applyWorkspaceToUi(workspace);
      })();
    });
    return () => {
      unsubscribe();
    };
  }, [applyWorkspaceToUi, authUser?.id, syncReady]);

  useEffect(() => {
    const onSyncFailure = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail ?? {};
      const reason = detail.message || "云端拒绝了这次修改";
      setAppDialog({
        title: "有本地修改未同步",
        message: `一项本地修改未能同步到云端，已恢复为云端数据。\n原因：${reason}`,
        confirmLabel: "知道了",
        tone: "warning",
        onConfirm: () => undefined,
      });
    };
    window.addEventListener(SYNC_FAILURE_EVENT, onSyncFailure);
    return () => window.removeEventListener(SYNC_FAILURE_EVENT, onSyncFailure);
  }, []);

  useEffect(() => {
    if (!authUser || !syncReady || syncDialog) return undefined;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 180_000);
    const refreshWhenVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastRefreshAttemptAtRef.current < 15_000) return;
      if (visibleRefreshTimerRef.current !== null) window.clearTimeout(visibleRefreshTimerRef.current);
      visibleRefreshTimerRef.current = window.setTimeout(() => {
        visibleRefreshTimerRef.current = null;
        void refresh();
      }, 400);
    };
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      if (visibleRefreshTimerRef.current !== null) window.clearTimeout(visibleRefreshTimerRef.current);
      visibleRefreshTimerRef.current = null;
      clearRefreshRetry();
    };
  }, [authUser, syncDialog, syncReady]);

  useEffect(() => {
    if (!authUser) {
      setBootstrapCacheUserId("");
      return;
    }
    setBootstrapCacheUserId(authUser.id);
  }, [authUser?.id]);

  useEffect(() => {
    document.documentElement.dataset.theme = themeMode;
    window.localStorage.setItem("event_schedule_theme", themeMode);
  }, [themeMode]);

  useEffect(() => {
    window.localStorage.setItem("event_schedule_features", JSON.stringify(featureVisibility));
    if (
      view !== "settings"
      && view !== "gantt"
      && !featureVisibility[view]
    ) {
      setView(featureVisibility.events
        ? "events"
        : (primaryViews.find((id) => featureVisibility[id]) ?? "settings"));
    }
    if (view === "gantt" && !featureVisibility.calendar) {
      setView(featureVisibility.events
        ? "events"
        : (primaryViews.find((id) => featureVisibility[id]) ?? "settings"));
    }
  }, [featureVisibility, view]);

  useEffect(() => {
    if (!isAndroidBuild) return;
    window.localStorage.setItem("event_schedule_reminders", JSON.stringify(reminderSettings));
    reminderSettingsRef.current = reminderSettings;
    const scheduleKey = JSON.stringify({
      settings: reminderSettings,
      events: events.map((event) => [
        event.id,
        event.status,
        event.start_at,
        event.deadline_at,
        event.reminder_enabled ?? false,
        event.reminder_at ?? null,
        event.title,
      ]),
      birthdays: birthdays.map((item) => [
        item.id,
        item.name,
        item.calendar_type,
        item.birth_month,
        item.birth_day,
        item.is_leap_month,
        item.reminder_enabled,
        item.reminder_time,
      ]),
      anniversaries: anniversaries.map((item) => [
        item.id,
        item.name,
        item.calendar_type,
        item.anniversary_month,
        item.anniversary_day,
        item.is_leap_month,
        item.reminder_enabled,
        item.reminder_time,
      ]),
      holidays: holidays.map((item) => [
        item.id,
        item.name,
        item.calendar_type,
        item.month,
        item.day,
        item.is_leap_month,
        item.reminder_enabled,
        item.reminder_time,
        item.deleted_at,
      ]),
      holidayReminderEnabled,
      appTimezone,
    });
    if (reminderScheduleKeyRef.current === scheduleKey) return;
    reminderScheduleKeyRef.current = scheduleKey;
    void scheduleEventReminders(events, reminderSettings, birthdays, anniversaries, holidays, holidayReminderEnabled);
  }, [anniversaries, appTimezone, birthdays, events, holidayReminderEnabled, holidays, reminderSettings]);

  useEffect(() => {
    if (!isAndroidBuild || !Capacitor.isNativePlatform()) return undefined;
    let active = true;
    const updateStatus = (status: NativePermissionStatus | null) => {
      if (!active || !status) return;
      setPermissionStatus(status);
      if (requiredNativePermissionsReady(status, reminderSettingsRef.current.alarm.enabled)) {
        setShowPermissionPrompt(false);
      } else if (!isPermissionPromptDismissedToday()) {
        setShowPermissionPrompt(true);
      }
    };
    void refreshNativePermissions().then(updateStatus);
    void EventScheduleNative.requestStartupPermissions()
      .then(updateStatus)
      .catch(() => undefined);
    const refreshOnResume = () => {
      if (document.visibilityState === "visible") {
        void refreshNativePermissions().then(updateStatus);
      }
    };
    window.addEventListener("focus", refreshOnResume);
    document.addEventListener("visibilitychange", refreshOnResume);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshOnResume);
      document.removeEventListener("visibilitychange", refreshOnResume);
    };
  }, []);

  useEffect(() => {
    reminderSettingsRef.current = reminderSettings;
  }, [reminderSettings]);

  useEffect(() => {
    if (!isAndroidBuild || !Capacitor.isNativePlatform()) return undefined;
    const onBandAlarmStopped = () => {
      setAlarmOverlay(null);
      void EventScheduleNative.stopAlarmVibration().catch(() => undefined);
    };
    window.addEventListener("event-schedule-alarm-stopped", onBandAlarmStopped);
    return () => window.removeEventListener("event-schedule-alarm-stopped", onBandAlarmStopped);
  }, []);

  useEffect(() => {
    if (!isAndroidBuild || !Capacitor.isNativePlatform()) return undefined;
    let active = true;
    let removeReceived: (() => void) | undefined;
    let removeAction: (() => void) | undefined;
    const showAlarmFromNotification = (notification: { title?: string; body?: string; extra?: Record<string, unknown> }) => {
      const alarm = reminderSettingsRef.current.alarm;
      if (!alarm.enabled) return;
      setAlarmOverlay({
        title: notification.title || "事件提醒",
        body: notification.body || "",
        eventTitles: notificationEventTitles(notification.extra),
      });
    };

    void import("@capacitor/local-notifications").then(({ LocalNotifications }) => {
      if (!active) return;
      void LocalNotifications.addListener("localNotificationReceived", showAlarmFromNotification).then((handle) => {
        if (!active) {
          void handle.remove();
          return;
        }
        removeReceived = () => void handle.remove();
      });
      void LocalNotifications.addListener("localNotificationActionPerformed", (action) => showAlarmFromNotification(action.notification)).then((handle) => {
        if (!active) {
          void handle.remove();
          return;
        }
        removeAction = () => void handle.remove();
      });
    }).catch(() => undefined);

    return () => {
      active = false;
      removeReceived?.();
      removeAction?.();
    };
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let active = true;
    let removeListener: (() => void) | undefined;
    void CapacitorApp.addListener("backButton", () => {
      const notPrevented = window.dispatchEvent(new CustomEvent(appBackEventName, { cancelable: true }));
      if (!notPrevented) return;
      if (syncDialogOpenRef.current || appDialog) return;
      if (confirmAction) {
        setConfirmAction(null);
        return;
      }
      if (selectedEvent) {
        setSelectedEvent(null);
        return;
      }
      if (view === "settings" && settingsSection) {
        setSettingsSection(null);
        return;
      }
      const fallbackView = featureVisibility.events
        ? "events"
        : (primaryViews.find((id) => featureVisibility[id]) ?? "settings");
      if (view !== fallbackView) {
        setView(fallbackView);
        return;
      }
      void CapacitorApp.exitApp();
    }).then((handle) => {
      if (!active) {
        void handle.remove();
        return;
      }
      removeListener = () => void handle.remove();
    });
    return () => {
      active = false;
      removeListener?.();
    };
  }, [appDialog, confirmAction, featureVisibility, selectedEvent, settingsSection, view]);

  const tagMap = useMemo(() => new Map(tags.map((tag) => [tag.id, tag])), [tags]);
  const activeTags = useMemo(() => tags.filter((tag) => !tag.deleted_at), [tags]);
  const defaultModel = useMemo(() => resolveDefaultModel(models), [models]);
  const displayedStats = useMemo(() => buildLocalStats(events), [events]);
  const showStats = view === "butler" || view === "events";
  const visibleNavItems = useMemo(
    () => navItems.filter((item) => item.id === "settings" || (item.id !== "gantt" && featureVisibility[item.id])),
    [featureVisibility],
  );

  useEffect(() => {
    if (view !== "notes") {
      setActiveNoteContext(null);
      setInitialNoteId(null);
    }
  }, [view]);

  useEffect(() => {
    if (!authUser) return undefined;
    let cancelled = false;
    const preload = () => {
      if (cancelled) return;
      void loadEventsModule();
      void loadSettingsModule();
      void loadNotesModule();
    };
    const idleWindow = window as typeof window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (typeof idleWindow.requestIdleCallback === "function") {
      const handle = idleWindow.requestIdleCallback(preload, { timeout: 1200 });
      return () => {
        cancelled = true;
        idleWindow.cancelIdleCallback?.(handle);
      };
    }
    const timer = window.setTimeout(preload, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authUser?.id]);

  useEffect(() => {
    if (!authUser) return;
    let cancelled = false;
    void loadLocalWorkspace(authUser.id).then(async (local) => {
      if (!cancelled && local?.preferences?.knowledge_auto_refine !== undefined) {
        setKnowledgeAutoRefine(local.preferences.knowledge_auto_refine !== false);
      }
      if (!cancelled && local?.preferences?.holiday_reminder_enabled !== undefined) {
        setHolidayReminderEnabled(local.preferences.holiday_reminder_enabled !== false);
      }
      if (!cancelled && local?.preferences?.holiday_calendar_enabled !== undefined) {
        setHolidayCalendarEnabled(local.preferences.holiday_calendar_enabled !== false);
      }
      try {
        const preferences = await api.preferences();
        if (cancelled) return;
        const workspace = await loadLocalWorkspace(authUser.id);
        if (workspace && !isWorkspaceEmpty(workspace)) {
          const missingPreferences: Record<string, unknown> = {};
          if (workspace.preferences?.knowledge_auto_refine === undefined) {
            missingPreferences.knowledge_auto_refine = preferences.knowledge_auto_refine;
          }
          if (workspace.preferences?.holiday_reminder_enabled === undefined) {
            missingPreferences.holiday_reminder_enabled = preferences.holiday_reminder_enabled;
          }
          if (workspace.preferences?.holiday_calendar_enabled === undefined) {
            missingPreferences.holiday_calendar_enabled = preferences.holiday_calendar_enabled;
          }
          if (Object.keys(missingPreferences).length > 0) {
            await mergeServerWorkspaceData(authUser.id, { preferences: missingPreferences });
          }
        }
        if (local?.preferences?.knowledge_auto_refine === undefined) {
          setKnowledgeAutoRefine(preferences.knowledge_auto_refine);
        }
        if (local?.preferences?.holiday_reminder_enabled === undefined) {
          setHolidayReminderEnabled(preferences.holiday_reminder_enabled);
        }
        if (local?.preferences?.holiday_calendar_enabled === undefined) {
          setHolidayCalendarEnabled(preferences.holiday_calendar_enabled);
        }
        const serverTz = typeof preferences.timezone === "string" ? preferences.timezone : "";
        const localTz = typeof local?.preferences?.timezone === "string" ? local.preferences.timezone : "";
        const chosenTz = serverTz || (isValidTimeZone(localTz) ? localTz : "") || DEFAULT_FALLBACK_TIMEZONE;
        if (isValidTimeZone(chosenTz)) {
          setActiveTimeZone(chosenTz);
          setAppTimezone(chosenTz);
        }
        if (!serverTz) {
          try {
            await api.updatePreferences({ timezone: chosenTz });
          } catch {
            // Offline; local queue already persisted it.
          }
        }
      } catch {
        // Keep the locally stored preference when the network is unavailable.
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authUser?.id]);

  useEffect(() => {
    if (!isAndroidBuild || !Capacitor.isNativePlatform() || !authUser) return undefined;
    const timer = window.setTimeout(() => {
      const now = new Date();
      const nowMs = now.getTime();
      const tz = getActiveTimeZone();
      const dateKeyFormatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      const timeFormatter = new Intl.DateTimeFormat("zh-CN", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      const monthDayFormatter = new Intl.DateTimeFormat("zh-CN", {
        timeZone: tz,
        month: "numeric",
        day: "numeric",
      });
      const todayKey = dateKeyFormatter.format(now);
      const tomorrowKey = dateKeyFormatter.format(new Date(nowMs + 24 * 60 * 60 * 1000));
      const formatWidgetTime = (value: string) => {
        const deadline = new Date(value);
        if (!Number.isFinite(deadline.getTime())) return "";
        const time = timeFormatter.format(deadline);
        const key = dateKeyFormatter.format(deadline);
        if (key === todayKey) return `今天 ${time}`;
        if (key === tomorrowKey) return `明天 ${time}`;
        return `${monthDayFormatter.format(deadline)} ${time}`;
      };
      const todayEvents = events
        .filter((event) => (
          eventNeedsAction(event)
          && Number.isFinite(new Date(event.deadline_at).getTime())
          && dateKeyFormatter.format(new Date(event.deadline_at)) === todayKey
        ))
        .sort((left, right) => new Date(left.deadline_at).getTime() - new Date(right.deadline_at).getTime());
      const pendingEvents = events
        .filter(eventNeedsAction)
        .filter((event) => Number.isFinite(new Date(event.deadline_at).getTime()));
      const upcomingWidgetEvents = pendingEvents
        .filter((event) => new Date(event.deadline_at).getTime() >= nowMs)
        .sort((left, right) => new Date(left.deadline_at).getTime() - new Date(right.deadline_at).getTime());
      const overdueWidgetEvents = pendingEvents
        .filter((event) => new Date(event.deadline_at).getTime() < nowMs)
        .sort((left, right) => new Date(left.deadline_at).getTime() - new Date(right.deadline_at).getTime());
      const widgetEvents = [...overdueWidgetEvents, ...upcomingWidgetEvents]
        .map((event) => ({
          id: event.id,
          title: event.title,
          time: formatWidgetTime(event.deadline_at),
          at: new Date(event.deadline_at).getTime(),
          overdue: new Date(event.deadline_at).getTime() < nowMs,
        }));
      const includedOverdue = overdueWidgetEvents.slice(0, 6);
      const includedOverdueIds = new Set(includedOverdue.map((item) => item.id));
      const statusItems = [
        ...includedOverdue.map((event) => ({
          id: event.id,
          title: event.title,
          time: formatWidgetTime(event.deadline_at),
          at: new Date(event.deadline_at).getTime(),
          completed: false,
          overdue: true,
        })),
        ...todayEvents
          .filter((event) => !includedOverdueIds.has(event.id))
          .map((event) => {
            const deadlineMs = new Date(event.deadline_at).getTime();
            return {
              id: event.id,
              title: event.title,
              time: timeFormatter.format(new Date(event.deadline_at)),
              at: deadlineMs,
              completed: false,
              overdue: deadlineMs < nowMs,
            };
          }),
      ].sort((left, right) => left.at - right.at);
      void EventScheduleNative.syncPersistentNotification({
        todayCount: todayEvents.length,
        pendingCount: displayedStats.pending,
        overdueCount: displayedStats.overdue,
        items: statusItems,
      }).catch(() => undefined);
      void EventScheduleNative.syncHomeWidget({
        pendingCount: displayedStats.pending,
        items: widgetEvents,
        authToken: getApiToken(),
        apiBase: API_BASE,
      }).catch(() => undefined);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [authUser?.id, events, displayedStats.pending, displayedStats.overdue]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    const handleNotificationAction = (event: Event) => {
      const detail = (event as CustomEvent<{
        openView?: string;
        openEventId?: string;
        openAssistant?: boolean;
        openNotes?: boolean;
        openCreateEvent?: boolean;
        assistantPrompt?: string;
        assistantAutoSend?: boolean;
      }>).detail ?? {};
      const detailKey = JSON.stringify(detail);
      const handledAt = Date.now();
      const lastHandled = lastNativeActionRef.current;
      if (lastHandled && lastHandled.key === detailKey && handledAt - lastHandled.at < 1500) return;
      lastNativeActionRef.current = { key: detailKey, at: handledAt };
      if (
        detail.openView === "events"
        || detail.openView === "notes"
        || detail.openView === "butler"
      ) {
        setView(detail.openView as View);
      }
      if (detail.openNotes) setView("notes");
      if (detail.openEventId) {
        const target = eventsRef.current.find((item) => item.id === detail.openEventId);
        if (target) setSelectedEvent(target);
      }
      if (detail.openCreateEvent) {
        setEventCreateRequest({ id: Date.now() });
      }
      if (detail.openAssistant) {
        setAssistantRequest({
          id: Date.now(),
          prompt: detail.assistantPrompt,
          autoSend: Boolean(detail.assistantAutoSend),
        });
      }
      void EventScheduleNative.consumePendingAction().catch(() => undefined);
    };
    window.addEventListener("event-schedule-notification-action", handleNotificationAction);
    const pendingAction = (window as typeof window & {
      __eventSchedulePendingAction?: CustomEvent["detail"];
    }).__eventSchedulePendingAction;
    if (pendingAction) {
      handleNotificationAction(new CustomEvent("event-schedule-notification-action", { detail: pendingAction }));
      delete (window as typeof window & { __eventSchedulePendingAction?: unknown }).__eventSchedulePendingAction;
    }
    void EventScheduleNative.consumePendingAction()
      .then((result) => {
        if (!result?.detail) return;
        try {
          handleNotificationAction(new CustomEvent("event-schedule-notification-action", {
            detail: JSON.parse(result.detail),
          }));
        } catch {
          // Ignore malformed native action payloads.
        }
      })
      .catch(() => undefined);
    return () => window.removeEventListener("event-schedule-notification-action", handleNotificationAction);
  }, []);

  const assistantContext = useMemo<AssistantContext>(() => {
    const labels: Record<View, string> = {
      butler: "事件管家",
      notes: "记录",
      events: "事件总览",
      calendar: "事件日历",
      gantt: "时间轴",
      settings: "设置",
    };
    return {
      view,
      pageKind: view === "notes" ? activeNoteContext?.mode ?? "notes" : undefined,
      label: selectedEvent
        ? `事件：${selectedEvent.title}`
        : view === "notes" && activeNoteContext?.mode === "knowledge"
          ? "个人知识库"
          : view === "notes" && activeNoteContext?.mode === "birthdays"
            ? "生日"
            : view === "notes" && activeNoteContext?.mode === "anniversaries"
              ? "纪念日"
            : view === "notes" && activeNoteContext?.mode === "holidays"
              ? "节日"
          : labels[view],
      note: view === "notes" && activeNoteContext?.mode === "notes"
        ? activeNoteContext
        : null,
      eventId: selectedEvent?.id ?? null,
      eventTitle: selectedEvent?.title ?? null,
    };
  }, [activeNoteContext, selectedEvent, view]);
  const assistantContextKey = useMemo(
    () => buildAssistantContextKey(assistantContext),
    [assistantContext],
  );

  const openAssistant = useCallback((prompt?: string, autoSend = Boolean(prompt)) => {
    if (view === "butler") return;
    setAssistantRequest((current) => ({
      id: (current?.id ?? 0) + 1,
      prompt,
      autoSend,
    }));
  }, [view]);

  useEffect(() => {
    if (view === "butler") {
      setAssistantRequest(null);
    }
  }, [view]);

  const preparePageAssistantTask = useCallback(async () => {
    if (view === "notes" && activeNoteContext?.mode === "notes") {
      const bridge = notesAiBridgeRef.current;
      const saved = bridge ? await bridge.flush() : true;
      if (!saved) {
        throw new Error("当前笔记尚未保存成功，请稍后再试。");
      }
      return {
        view,
        page_kind: activeNoteContext.mode,
        resource_id: activeNoteContext.id,
        page_label: activeNoteContext.title,
        visible_event_ids: [] as string[],
      };
    }
    if (view === "notes" && activeNoteContext?.mode === "knowledge") {
      return {
        view,
        page_kind: "knowledge",
        resource_id: null,
        page_label: "个人知识库",
        visible_event_ids: [] as string[],
      };
    }
    if (view === "notes" && activeNoteContext?.mode === "birthdays") {
      return {
        view,
        page_kind: "birthdays",
        resource_id: null,
        page_label: "生日",
        visible_event_ids: [] as string[],
      };
    }
    if (view === "notes" && activeNoteContext?.mode === "anniversaries") {
      return {
        view,
        page_kind: "anniversaries",
        resource_id: null,
        page_label: "纪念日",
        visible_event_ids: [] as string[],
      };
    }
    if (view === "notes" && activeNoteContext?.mode === "holidays") {
      return {
        view,
        page_kind: "holidays",
        resource_id: null,
        page_label: "节日",
        visible_event_ids: [] as string[],
      };
    }
    if (view === "events" || view === "calendar" || view === "gantt") {
      const visibleEventIds = view === "events"
        ? eventsAiBridgeRef.current?.getVisibleEventIds() ?? events
          .filter((event) => event.status !== "trashed")
          .slice(0, 200)
          .map((event) => event.id)
        : events
          .filter((event) => event.status !== "trashed")
          .slice(0, 200)
          .map((event) => event.id);
      return {
        view,
        page_kind: null,
        resource_id: selectedEvent?.id ?? null,
        page_label: selectedEvent ? `事件：${selectedEvent.title}` : assistantContext.label,
        visible_event_ids: visibleEventIds,
        scope_to_visible_events: true,
      };
    }
    return {
      view,
      page_kind: assistantContext.pageKind ?? null,
      resource_id: null,
      page_label: assistantContext.label,
      visible_event_ids: [] as string[],
    };
  }, [activeNoteContext, assistantContext, events, selectedEvent, view]);

  const handleNotesChanged = useCallback(() => {
    setNotesRefreshToken((token) => token + 1);
  }, []);

  const handleAssistantNoteUpdated = useCallback((note: NoteItem) => {
    if (authUser?.id) {
      void mergeRemoteRecordsIntoLocal(authUser.id, { notes: [note] });
    }
    notesAiBridgeRef.current?.applyNote(note);
  }, [authUser?.id]);

  const handleAssistantNoteCreated = useCallback((note: NoteItem) => {
    if (authUser?.id) {
      void mergeRemoteRecordsIntoLocal(authUser.id, { notes: [note] });
    }
    setNotesRefreshToken((token) => token + 1);
  }, [authUser?.id]);

  const handleAssistantBirthdayUpdated = useCallback((birthday: BirthdayItem) => {
    if (authUser?.id) {
      void mergeRemoteRecordsIntoLocal(authUser.id, { birthdays: [birthday] });
    }
    setBirthdays((current) => (
      current.some((item) => item.id === birthday.id)
        ? current.map((item) => item.id === birthday.id ? birthday : item)
        : [birthday, ...current]
    ));
  }, [authUser?.id]);

  const handleAssistantAnniversaryUpdated = useCallback((anniversary: AnniversaryItem) => {
    if (authUser?.id) {
      void mergeRemoteRecordsIntoLocal(authUser.id, { anniversaries: [anniversary] });
    }
    setAnniversaries((current) => (
      current.some((item) => item.id === anniversary.id)
        ? current.map((item) => item.id === anniversary.id ? anniversary : item)
        : [anniversary, ...current]
    ));
  }, [authUser?.id]);

  const handleAssistantHolidayUpdated = useCallback((holiday: HolidayItem) => {
    if (authUser?.id) {
      void mergeRemoteRecordsIntoLocal(authUser.id, { holidays: [holiday] });
    }
    setHolidays((current) => (
      current.some((item) => item.id === holiday.id)
        ? current.map((item) => item.id === holiday.id ? holiday : item)
        : [holiday, ...current]
    ));
  }, [authUser?.id]);

  const handleAssistantTaskBusyChange = useCallback((contextKey: string, busy: boolean) => {
    setAssistantBusyKeys((current) => {
      const hasKey = current.has(contextKey);
      if (busy === hasKey) return current;
      const next = new Set(current);
      if (busy) next.add(contextKey);
      else next.delete(contextKey);
      return next;
    });
  }, []);

  const openView = useCallback((nextView: View) => {
    startNavigation(() => setView(nextView));
  }, [startNavigation]);
  const openStatsEventList = (title: string, filteredEvents: EventItem[]) => {
    setEventNameModal({ title, events: filteredEvents });
  };
  const renderButlerCreateModal = useCallback(({ onClose, onCreated }: {
    onClose: () => void;
    onCreated: (event: EventItem) => void;
  }) => (
    <CreateEventModal
      tags={activeTags}
      onClose={onClose}
      onCreated={async (createdEvent) => {
        onCreated(createdEvent);
      }}
    />
  ), [activeTags]);

  const logout = async () => {
    try {
      await flushOfflineMutations(authUser?.id).catch(() => undefined);
      await api.logout();
    } catch {
      // Local logout should still work if the network is unavailable.
    }
    clearRefreshRetry();
    if (isAndroidBuild && Capacitor.isNativePlatform()) {
      void EventScheduleNative.clearPersistentNotification().catch(() => undefined);
      void EventScheduleNative.clearHomeWidget().catch(() => undefined);
    }
    setApiToken("");
    setAuthUser(null);
    setEvents([]);
    setTags([]);
    setModels([]);
    setBirthdays([]);
    setAnniversaries([]);
    setHolidays([]);
    setStats(null);
    setSelectedEvent(null);
  };

  const downloadUpdateInApp = async (url: string) => {
    setUpdateDownload({
      downloadedBytes: 0,
      totalBytes: -1,
      percent: 0,
      status: "downloading",
    });
    const handle = await EventScheduleNative.addListener("apkDownloadProgress", (progress) => {
      setUpdateDownload({
        downloadedBytes: progress.downloadedBytes,
        totalBytes: progress.totalBytes,
        percent: progress.percent,
        status: progress.percent >= 100 ? "installing" : "downloading",
      });
    });
    try {
      const result = await EventScheduleNative.downloadAndInstallApk({ url });
      setUpdateDownload((current) => current ? {
        ...current,
        percent: 100,
        status: "installing",
      } : current);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "下载更新失败";
      setUpdateDownload((current) => current ? {
        ...current,
        status: "error",
        error: message,
      } : current);
      throw error;
    } finally {
      await handle.remove().catch(() => undefined);
    }
  };

  const updateDialog = activeUpdatePrompt ? (
    <AppDialog
      request={{
        title: `发现新版本 v${activeUpdatePrompt.latest_version}`,
        message: `${activeUpdatePrompt.notes || "有新版本可供更新。"} 你可以立即下载，也可以取消后稍后在设置中手动更新。`,
        confirmLabel: "立即更新",
        cancelLabel: "取消",
        tone: "normal",
        progress: updateDownload ? {
          label: updateDownload.status === "error"
            ? "下载失败"
            : updateDownload.status === "installing"
              ? "下载完成，正在打开安装界面"
              : "正在下载安装包",
          percent: updateDownload.percent,
          detail: updateDownload.status === "error"
            ? updateDownload.error
            : `${formatDownloadBytes(updateDownload.downloadedBytes)}${updateDownload.totalBytes > 0
              ? ` / ${formatDownloadBytes(updateDownload.totalBytes)}`
              : ""}`,
        } : undefined,
        onConfirm: async () => {
          if (!activeUpdatePrompt.apk_url) {
            setView("settings");
            setSettingsSection("updates");
            setUpdatePrompt(null);
            return;
          }
          if (!isAndroidBuild || !Capacitor.isNativePlatform()) {
            window.open(activeUpdatePrompt.apk_url, "_blank", "noopener,noreferrer");
            setUpdatePrompt(null);
            return;
          }
          const status = await refreshNativePermissions().catch(() => null);
          if (!status?.installPackages) {
            await EventScheduleNative.openInstallPermissionSettings().catch(() => undefined);
            setView("settings");
            setSettingsSection("updates");
            setUpdatePrompt(null);
            return;
          }
          await downloadUpdateInApp(activeUpdatePrompt.apk_url);
        },
        onCancel: () => {
          window.localStorage.setItem(
            "event_schedule_update_dismissed_version",
            String(activeUpdatePrompt.latest_version_code),
          );
          setUpdateDownload(null);
          setUpdatePrompt(null);
          setLaunchUpdatePrompt(null);
        },
      }}
      onClose={() => {
        setUpdateDownload(null);
        setUpdatePrompt(null);
        setLaunchUpdatePrompt(null);
      }}
      backEventName={appBackEventName}
    />
  ) : null;

  if (authChecking) {
    return (
      <>
        <div className="auth-shell"><div className="auth-card glass"><Loader2 className="spin" size={22} /> 正在进入事件管家</div></div>
        {updateDialog}
      </>
    );
  }

  if (!authUser) {
    return (
      <>
        <LoginView onLoggedIn={(user) => setAuthUser(user)} />
        {updateDialog}
      </>
    );
  }

  const appShellClassName = isAndroidBuild ? "app-shell" : "app-shell web-app-shell";

  return (
    <div className={appShellClassName}>
      <aside className="sidebar glass">
        <div className="brand">
          <div className="brand-mark">
            <AppIcon />
          </div>
          <div>
            <strong>事件管家</strong>
            <span>AI Event & Notes</span>
          </div>
        </div>
        <nav className="nav-list">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={view === item.id ? "nav-item active" : "nav-item"}
                data-no-async-feedback
                onClick={() => {
                  setSelectedEvent(null);
                  openView(item.id);
                }}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="model-chip">
          <KeyRound size={16} />
          <div>
            <span>{authUser.username}</span>
            <strong>{defaultModel?.name ?? "未配置"}</strong>
          </div>
        </div>
      </aside>

      <main className={showStats ? "workspace" : "workspace workspace-no-stats"}>
        {!isOnline && (
          <div className="offline-status-banner" role="status" aria-live="polite">
            当前处于离线模式，新建、编辑、完成与删除已暂存本地，联网后将自动同步。
          </div>
        )}
        {displayedStats && showStats && (
          <StatsStrip
            stats={displayedStats}
            events={events}
            onOpenEvents={() => {
              setView("events");
              setEventQuickFilterRequest({ id: Date.now(), filter: "all" });
            }}
            onOpenList={openStatsEventList}
          />
        )}

        <Suspense fallback={<div className="module-loading"><Loader2 className="spin" size={20} /> 正在加载模块</div>}>
          <ButlerModule
            key={authUser.id}
            isActive={view === "butler"}
            models={models}
            user={authUser}
            tags={activeTags}
            tagMap={tagMap}
            onEventsCreated={upsertEvents}
            onEventsUpdated={upsertEvents}
            onBirthdaysCreated={(items) => {
              setBirthdays((current) => {
                const byId = new Map(current.map((item) => [item.id, item]));
                for (const item of items) byId.set(item.id, item);
                return Array.from(byId.values());
              });
              if (authUser?.id) {
                void mergeRemoteRecordsIntoLocal(authUser.id, { birthdays: items });
              }
            }}
            onSelectEvent={selectLatestEvent}
            onOpenBirthdays={() => {
              setInitialNotesMode({ id: Date.now(), mode: "birthdays" });
              openView("notes");
            }}
            draftPromptRequest={butlerDraftPrompt}
            onDraftPromptHandled={(id) => {
              setButlerDraftPrompt((current) => current?.id === id ? null : current);
            }}
            renderCreateModal={renderButlerCreateModal}
            nativeBridge={EventScheduleNative}
            formatDateTime={formatDateTime}
            formatTagName={formatTagName}
            onNotesChanged={handleNotesChanged}
            onOpenNote={(noteId) => {
              setInitialNoteId(noteId);
              openView("notes");
            }}
          />
          {view === "notes" && (
            <NotesModule
              accountId={authUser.id}
              refreshToken={notesRefreshToken}
              backEventName={appBackEventName}
              initialNoteId={initialNoteId}
              initialModeRequest={initialNotesMode}
              onInitialModeHandled={(id) => {
                setInitialNotesMode((current) => current?.id === id ? null : current);
              }}
              aiBridgeRef={notesAiBridgeRef}
              aiBusy={view === "notes" && assistantBusyKeys.has(assistantContextKey)}
              onActiveNoteChange={setActiveNoteContext}
              onOpenAi={(prompt, autoSend = Boolean(prompt)) => openAssistant(prompt, autoSend)}
              onNotesChanged={handleNotesChanged}
              onNotesSynced={(notes) => {
                if (!authUser?.id) return;
                void mergeRemoteRecordsIntoLocal(authUser.id, { notes });
              }}
              onBirthdaysChanged={setBirthdays}
              onAnniversariesChanged={setAnniversaries}
              onHolidaysChanged={setHolidays}
              holidayReminderEnabled={holidayReminderEnabled}
              holidayCalendarEnabled={holidayCalendarEnabled}
              onHolidayReminderEnabledChange={async (enabled) => {
                const previous = holidayReminderEnabled;
                setHolidayReminderEnabled(enabled);
                try {
                  const saved = await api.updatePreferences({ holiday_reminder_enabled: enabled });
                  setHolidayReminderEnabled(saved.holiday_reminder_enabled);
                } catch (error) {
                  setHolidayReminderEnabled(previous);
                  throw error;
                }
              }}
              onHolidayCalendarEnabledChange={async (enabled) => {
                const previous = holidayCalendarEnabled;
                setHolidayCalendarEnabled(enabled);
                try {
                  const saved = await api.updatePreferences({ holiday_calendar_enabled: enabled });
                  setHolidayCalendarEnabled(saved.holiday_calendar_enabled);
                } catch (error) {
                  setHolidayCalendarEnabled(previous);
                  throw error;
                }
              }}
            />
          )}
          {view === "events" && (
            <EventsModule
              events={events}
              aiBridgeRef={eventsAiBridgeRef}
              openCreateRequest={eventCreateRequest}
              onOpenCreateRequestHandled={(id) => {
                setEventCreateRequest((current) => current?.id === id ? null : current);
              }}
              quickFilterRequest={eventQuickFilterRequest}
              onQuickFilterRequestHandled={(id) => {
                setEventQuickFilterRequest((current) => current?.id === id ? null : current);
              }}
              tags={activeTags}
              tagMap={tagMap}
              onEventCreated={upsertEvent}
              onEventChanged={upsertEvent}
              onEventRemoved={trashEventLocally}
              onSelect={setSelectedEvent}
              onAiCreate={() => {
                if (featureVisibility.butler) {
                  setView("butler");
                } else {
                  openAssistant("帮我创建一个事件", false);
                }
              }}
              requestConfirm={setConfirmAction}
              renderCreateModal={({ onClose, onCreated }) => (
                <CreateEventModal
                  tags={activeTags}
                  onClose={onClose}
                  onCreated={async (createdEvent) => {
                    onCreated(createdEvent);
                  }}
                />
              )}
              buildTagOptions={buildTagOptions}
              formatTagName={formatTagName}
              matchesQuickFilter={matchesQuickFilter}
              compareEvents={compareEvents}
              formatDateRange={formatDateRange}
              formatDateTime={formatDateTime}
              formatRemaining={formatRemaining}
              remainingSeconds={remainingSeconds}
              priorityLabel={priorityLabel}
              statusLabel={statusLabel}
            />
          )}
          {view === "calendar" && (
            <CalendarView
              accountId={authUser?.id ?? ""}
              events={events}
              birthdays={birthdays}
              anniversaries={anniversaries}
              holidays={holidays}
              holidayCalendarEnabled={holidayCalendarEnabled}
              tags={activeTags}
              tagMap={tagMap}
              onSelect={setSelectedEvent}
              onEventCreated={upsertEvent}
              onOpenGantt={() => setView("gantt")}
              onOpenLifeRecords={(mode) => {
                setInitialNotesMode({ id: Date.now(), mode });
                openView("notes");
              }}
            />
          )}
          {view === "gantt" && <GanttView events={events} tags={activeTags} tagMap={tagMap} onSelect={setSelectedEvent} onEventChanged={upsertEvent} onBackToCalendar={() => setView("calendar")} />}
          {view === "settings" && (
            <SettingsModule
              onOpenKnowledge={() => {
                setInitialNotesMode({ id: Date.now(), mode: "knowledge" });
                openView("notes");
              }}            activeSection={settingsSection}
            onSectionChange={setSettingsSection}
            focusPermissionsToken={focusPermissionsToken}
            isAndroidBuild={isAndroidBuild}
            appBackEventName={appBackEventName}
            user={authUser}
            stats={displayedStats}
            themeMode={themeMode}
            onThemeModeChange={setThemeMode}
            timezone={appTimezone}
            onTimezoneChange={async (next) => {
              const previous = appTimezone;
              setActiveTimeZone(next);
              setAppTimezone(next);
              try {
                await api.updatePreferences({ timezone: next });
              } catch (error) {
                setActiveTimeZone(previous);
                setAppTimezone(previous);
                throw error;
              }
            }}
            featureItems={featureItems}
            featureVisibility={featureVisibility}
            onFeatureVisibilityChange={setFeatureVisibility}
            reminderSettings={reminderSettings}
            onReminderSettingsChange={setReminderSettings}
            knowledgeAutoRefine={knowledgeAutoRefine}
            onKnowledgeAutoRefineChange={async (enabled) => {
              const previous = knowledgeAutoRefine;
              setKnowledgeAutoRefine(enabled);
              try {
                const saved = await api.updatePreferences({ knowledge_auto_refine: enabled });
                setKnowledgeAutoRefine(saved.knowledge_auto_refine);
              } catch {
                setKnowledgeAutoRefine(previous);
              }
            }}
            onTestVibration={async () => {
              if (isAndroidBuild && Capacitor.isNativePlatform()) {
                await EventScheduleNative.testAlarmVibration().catch(() => undefined);
                return;
              }
              navigator.vibrate?.([420, 180, 420, 180, 720]);
            }}
            permissionStatus={permissionStatus}
            refreshNativePermissions={refreshNativePermissions}
            openNativePermission={async (method) => {
              if (!isAndroidBuild || !Capacitor.isNativePlatform()) return;
              const fn = EventScheduleNative[method as keyof EventScheduleNativePlugin];
              if (typeof fn === "function") {
                await (fn as () => Promise<void>)().catch(() => undefined);
              }
            }}
            requestNativeStartupPermissions={async () => {
              if (!isAndroidBuild || !Capacitor.isNativePlatform()) return;
              await EventScheduleNative.requestStartupPermissions().catch(() => undefined);
              await refreshNativePermissions();
            }}
            downloadAndInstallApk={async (url, onProgress) => {
              const handle = await EventScheduleNative.addListener("apkDownloadProgress", onProgress);
              try {
                return await EventScheduleNative.downloadAndInstallApk({ url });
              } finally {
                await handle.remove().catch(() => undefined);
              }
            }}
            events={events}
            tags={activeTags}
            tagMap={tagMap}
            models={models}
            refresh={refresh}
            onSelectEvent={selectLatestEvent}
            requestConfirm={setConfirmAction}
            logout={logout}
            renderModelsView={() => (
              <ModelsView models={models} refresh={refresh} requestConfirm={setConfirmAction} embedded />
            )}
            renderImageGallery={(imgEvents) => (
              <ImageEventGallery events={imgEvents} tagMap={tagMap} onSelect={setSelectedEvent} />
            )}
            renderArchiveView={() => (
              <CompletedRecycleView
                events={events}
                tags={activeTags}
                tagMap={tagMap}
                onSelect={setSelectedEvent}
                onEventChanged={upsertEvent}
                onEventRemoved={removeEventLocally}
                requestConfirm={setConfirmAction}
              />
            )}
            renderTagEventCard={(event) => (
              <EventOverviewCard
                key={event.id}
                event={event}
                tagMap={tagMap}
                onSelect={setSelectedEvent}
                readOnly
              />
            )}
            renderPermissionChecklist={(compact) => (
              <NativePermissionChecklist
                status={permissionStatus}
                onRefresh={refreshNativePermissions}
                compact={compact}
              />
            )}
            compareEventsByDeadline={(left, right) => compareEvents(left, right, "deadline")}
            />
          )}
        </Suspense>
      </main>

      {selectedEvent && (
        <div
          className="drawer-layer"
          role="dialog"
          aria-modal="true"
          aria-label="事件详情"
          onClick={(clickEvent) => {
            if (clickEvent.target === clickEvent.currentTarget) setSelectedEvent(null);
          }}
        >
          <EventDrawer
            event={selectedEvent}
            tags={activeTags}
            tagMap={tagMap}
            onClose={() => setSelectedEvent(null)}
            onEventChanged={upsertEvent}
            onEventRemoved={trashEventLocally}
            onAskAi={view !== "butler" ? () => {
              const targetTitle = selectedEvent.title;
              openAssistant(`帮我处理事件「${targetTitle}」`, false);
            } : undefined}
          />
        </div>
      )}
      {confirmAction && (
        <ConfirmDialog
          action={confirmAction}
          onClose={() => setConfirmAction(null)}
        />
      )}
      {eventNameModal && (
        <EventNameModal
          title={eventNameModal.title}
          events={eventNameModal.events}
          tagMap={tagMap}
          onSelect={(event) => {
            setEventNameModal(null);
            selectLatestEvent(event);
          }}
          onAskButler={featureVisibility.butler && eventNameModal.events.length > 0 ? () => {
            const summaryTitle = eventNameModal.title;
            const listPreview = eventNameModal.events.slice(0, 8).map((item) => item.title).join("、");
            setEventNameModal(null);
            setButlerDraftPrompt({
              id: Date.now(),
              prompt: `帮我梳理一下这些${summaryTitle}的优先级和执行安排：${listPreview}`,
              autoSend: true,
            });
            setView("butler");
          } : undefined}
          onClose={() => setEventNameModal(null)}
        />
      )}
      {trashUndoEvent && createPortal(
        <div className="trash-undo-snackbar" role="status" aria-live="polite">
          <span>已将「{trashUndoEvent.title}」移入回收站</span>
          <button
            type="button"
            onClick={async () => {
              const restoredTarget = trashUndoEvent;
              setTrashUndoEvent(null);
              if (trashUndoTimerRef.current !== null) {
                window.clearTimeout(trashUndoTimerRef.current);
                trashUndoTimerRef.current = null;
              }
              try {
                const restored = await api.restoreEvent(restoredTarget.id);
                upsertEvent({ ...restoredTarget, ...restored, status: "pending" });
              } catch {
                // Keep state consistent on failure.
              }
            }}
          >
            撤销
          </button>
        </div>,
        document.body,
      )}
      {alarmOverlay && (
        <AlarmOverlay
          overlay={alarmOverlay}
          settings={reminderSettings.alarm}
          onClose={() => {
            setAlarmOverlay(null);
            void EventScheduleNative.stopAlarmVibration?.().catch(() => undefined);
            void EventScheduleNative.stopAllActiveAlarms?.().catch(() => undefined);
          }}
        />
      )}
      {showPermissionPrompt && permissionStatus && (
        <NativePermissionPrompt
          status={permissionStatus}
          onRefresh={refreshNativePermissions}
          onClose={() => {
            dismissPermissionPromptForToday();
            setShowPermissionPrompt(false);
          }}
          onOpenReminders={() => {
            setView("settings");
            setSettingsSection("reminders");
            setFocusPermissionsToken((token) => token + 1);
            setShowPermissionPrompt(false);
          }}
        />
      )}
      <FloatingAssistant
        accountId={authUser?.id ?? ""}
        models={models}
        context={assistantContext}
        openRequest={assistantRequest}
        onOpenRequestHandled={(id) => {
          setAssistantRequest((current) => current?.id === id ? null : current);
        }}
        showOrb={view !== "notes"}
        backEventName={appBackEventName}
        onPrepareTask={preparePageAssistantTask}
        onNoteUpdated={handleAssistantNoteUpdated}
        onNoteCreated={handleAssistantNoteCreated}
        onEventUpdated={upsertEvent}
        onBirthdayUpdated={handleAssistantBirthdayUpdated}
        onAnniversaryUpdated={handleAssistantAnniversaryUpdated}
          onHolidayUpdated={handleAssistantHolidayUpdated}
        onTaskBusyChange={handleAssistantTaskBusyChange}
      />
      <AppDialog
        request={appDialog}
        onClose={() => setAppDialog(null)}
        backEventName={appBackEventName}
      />
      <AppDialog
        request={syncDialog}
        onClose={() => {
          syncDialogOpenRef.current = false;
          setSyncDialog(null);
        }}
        backEventName={appBackEventName}
      />
      {updateDialog}
    </div>
  );
}

function StatsStrip({
  stats,
  events,
  onOpenEvents,
  onOpenList,
}: {
  stats: Stats;
  events: EventItem[];
  onOpenEvents: () => void;
  onOpenList: (title: string, events: EventItem[]) => void;
}) {
  const items = [
    { label: "全部事件", value: stats.total, Icon: Database, onClick: onOpenEvents },
    { label: "待处理", value: stats.pending, Icon: Clock3, onClick: () => onOpenList("待处理事件", getStatEvents(events, "pending")) },
    { label: "已逾期", value: stats.overdue, Icon: AlertCircle, onClick: () => onOpenList("已逾期事件", getStatEvents(events, "overdue")) },
    { label: "3 天内", value: stats.due_soon, Icon: Gauge, onClick: () => onOpenList("三天内到期事件", getStatEvents(events, "dueSoon")) },
  ] as const;
  return (
    <section className="stats-grid">
      {items.map(({ label, value, Icon, onClick }) => (
        <button className="stat glass" key={label} onClick={onClick}>
          <Icon size={18} />
          <span>{label}</span>
          <strong>{value}</strong>
        </button>
      ))}
    </section>
  );
}

function LoginView({ onLoggedIn }: { onLoggedIn: (user: AuthUser) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const passwordMismatch = mode === "register" && confirmPassword.length > 0 && password !== confirmPassword;
  const submitDisabled = loading || !username.trim() || !password || (mode === "register" && (!confirmPassword || passwordMismatch));

  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (mode === "register" && password !== confirmPassword) {
      setMessage("两次输入的密码不一致，请重新确认。");
      return;
    }
    setLoading(true);
    setMessage(null);
    try {
      const response = mode === "login"
        ? await api.login({ username, password })
        : await api.register({ username, password });
      setApiToken(response.token, response.user);
      onLoggedIn(response.user);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : mode === "login" ? "登录失败" : "注册失败");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="auth-shell">
      <form className="auth-card glass" onSubmit={(event) => void submit(event)}>
        <div className="brand auth-brand">
          <div className="brand-mark">
            <AppIcon />
          </div>
          <div>
            <strong>事件管家</strong>
            <span>AI Event OS</span>
          </div>
        </div>
        <div className="auth-heading">
          <p className="eyebrow">Account</p>
          <h1>{mode === "login" ? "登录事件管家" : "创建新账户"}</h1>
          <span>{mode === "login" ? "欢迎回来，请登录后继续。" : "请设置账户信息完成注册。"}</span>
        </div>
        <div className="auth-mode-switch" role="tablist" aria-label="账户操作">
          <button
            type="button"
            className={mode === "login" ? "active" : ""}
            onClick={() => {
              setMode("login");
              setPassword("");
              setConfirmPassword("");
              setMessage(null);
            }}
          >
            登录
          </button>
          <button
            type="button"
            className={mode === "register" ? "active" : ""}
            onClick={() => {
              setMode("register");
              setPassword("");
              setConfirmPassword("");
              setMessage(null);
            }}
          >
            注册
          </button>
        </div>
        <label>
          用户名
          <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
        </label>
        <label>
          密码
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
          />
        </label>
        {mode === "register" && (
          <label>
            确认密码
            <input
              type="password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              autoComplete="new-password"
              aria-invalid={passwordMismatch}
            />
          </label>
        )}
        {passwordMismatch && <p className="warning-line">两次输入的密码不一致</p>}
        {message && <p className="warning-line">{message}</p>}
        <button className="primary-button auth-submit" disabled={submitDisabled}>
          {loading ? <Loader2 className="spin" size={18} /> : <KeyRound size={18} />}
          {mode === "login" ? "登录" : "注册并进入"}
        </button>
      </form>
    </main>
  );
}

function ImageEventGallery({
  events,
  tagMap,
  onSelect,
}: {
  events: EventItem[];
  tagMap: Map<string, Tag>;
  onSelect: (event: EventItem) => void;
}) {
  return (
    <div className="image-event-gallery">
      {events.map((event) => (
        <ImageEventCard key={event.id} event={event} tag={event.tag_id ? tagMap.get(event.tag_id) ?? null : null} onSelect={onSelect} />
      ))}
      {!events.length && (
        <div className="empty-state image-event-empty">
          <ImageIcon size={34} />
          <strong>暂无图片事件</strong>
          <span>通过截图或图片创建的事件会出现在这里。</span>
        </div>
      )}
    </div>
  );
}

function ImageEventCard({
  event,
  tag,
  onSelect,
}: {
  event: EventItem;
  tag: Tag | null;
  onSelect: (event: EventItem) => void;
}) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    if (!event.source_id) return undefined;
    const loadImage = async () => {
      try {
        const blob = await loadSourceImageBlob(event.source_id as string);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setImageUrl(objectUrl);
      } catch {
        if (!cancelled) setImageUrl(null);
      }
    };
    void loadImage();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [event.source_id]);

  return (
    <article className="image-event-card">
      <button className="image-event-thumb" type="button" onClick={() => imageUrl && setPreviewOpen(true)} disabled={!imageUrl}>
        {imageUrl ? <img src={imageUrl} alt={event.title} /> : <Loader2 className="spin" size={22} />}
      </button>
      <div className="image-event-info">
        <div>
          <strong><ImageSourceBadge event={event} />{event.title}</strong>
          <span>{formatDateRange(event)}</span>
        </div>
        <div className="image-event-actions">
          <span className="tag-pill" style={{ borderColor: tag?.color ?? "#8f98a8" }}>
            <span className="tag-dot" style={{ background: tag?.color ?? "#8f98a8" }} />
            {tag?.name ?? "未分类"}
          </span>
          <button className="secondary-button" onClick={() => onSelect(event)}>查看事件</button>
        </div>
      </div>
      {imageUrl && previewOpen && createPortal(
        <ImagePreviewModal imageUrl={imageUrl} title={event.title} onClose={() => setPreviewOpen(false)} />,
        document.body,
      )}
    </article>
  );
}

function NativePermissionChecklist({
  status,
  onRefresh,
  compact = false,
}: {
  status: NativePermissionStatus | null;
  onRefresh: () => Promise<NativePermissionStatus | null>;
  compact?: boolean;
}) {
  type PermissionSettingsMethod = keyof Pick<
    EventScheduleNativePlugin,
    | "openSystemAlarmSettings"
    | "openAppNotificationSettings"
    | "openOverlayPermissionSettings"
    | "openBatteryOptimizationSettings"
    | "openMiuiPermissionEditor"
    | "openMiuiAutoStartSettings"
    | "openMiuiPowerSettings"
    | "openInstallPermissionSettings"
  >;
  const openNativeSettings = async (method: PermissionSettingsMethod) => {
    if (!isAndroidBuild || !Capacitor.isNativePlatform()) return;
    await EventScheduleNative[method]().catch(() => undefined);
    window.setTimeout(() => void onRefresh(), 900);
  };
  const requestRuntimePermissions = async () => {
    if (!isAndroidBuild || !Capacitor.isNativePlatform()) return;
    await EventScheduleNative.requestStartupPermissions().catch(() => undefined);
    await onRefresh();
  };
  const rows = buildNativePermissionRows(status);

  return (
    <article className={compact ? "native-permission-card compact" : "native-permission-card"}>
      <div className="native-permission-head">
        <div>
          <strong>权限状态</strong>
          <span>{status ? `${status.manufacturer || "Android"} · Android ${status.sdk}` : "正在读取系统权限"}</span>
        </div>
        <button className="secondary-button" onClick={() => void onRefresh()}>刷新</button>
      </div>
      <div className="native-permission-list">
        {rows.map((row) => {
          const method = row.method;
          return (
            <div className="native-permission-row" key={row.key}>
              <span className={row.ok ? "permission-dot ok" : row.manual ? "permission-dot manual" : "permission-dot warn"} />
              <div>
                <strong>{row.title}</strong>
                <span>{row.description}</span>
              </div>
              {method ? (
                <button className="permission-action-button" onClick={() => void openNativeSettings(method)}>
                  {row.ok ? "查看" : row.manual ? "去确认" : "去开启"}
                </button>
              ) : (
                <button
                  type="button"
                  className="permission-action-button"
                  onClick={() => void requestRuntimePermissions()}
                >
                  {row.ok ? "已开启" : "去授权"}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="native-permission-actions">
        <button className="secondary-button" onClick={() => void requestRuntimePermissions()}>请求基础权限</button>
        {status?.miui && <button className="secondary-button" onClick={() => void openNativeSettings("openMiuiPermissionEditor")}>小米权限页</button>}
        {status?.miui && <button className="secondary-button" onClick={() => void openNativeSettings("openMiuiAutoStartSettings")}>小米自启动</button>}
        {status?.miui && <button className="secondary-button" onClick={() => void openNativeSettings("openMiuiPowerSettings")}>小米省电策略</button>}
      </div>
    </article>
  );
}

function NativePermissionPrompt({
  status,
  onRefresh,
  onClose,
  onOpenReminders,
}: {
  status: NativePermissionStatus;
  onRefresh: () => Promise<NativePermissionStatus | null>;
  onClose: () => void;
  onOpenReminders: () => void;
}) {
  return createPortal(
    <div className="soft-modal-layer app-modal-sheet-layer" role="dialog" aria-modal="true" onClick={onClose}>
      <section className="permission-modal app-modal-sheet" onClick={(event) => event.stopPropagation()}>
        <div className="permission-modal-head">
          <div>
            <span>系统提醒权限</span>
            <strong>开启后闹钟才能在后台和锁屏生效</strong>
          </div>
          <button className="drawer-close" onClick={onClose}>×</button>
        </div>
        <NativePermissionChecklist status={status} onRefresh={onRefresh} compact />
        <div className="permission-modal-actions">
          <button className="secondary-button" onClick={onClose}>稍后</button>
          <button className="primary-button" onClick={onOpenReminders}>去开启</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

function buildNativePermissionRows(status: NativePermissionStatus | null) {
  type PermissionRow = {
    key: string;
    title: string;
    description: string;
    ok: boolean;
    method?: keyof Pick<
      EventScheduleNativePlugin,
      | "openSystemAlarmSettings"
      | "openAppNotificationSettings"
      | "openOverlayPermissionSettings"
      | "openBatteryOptimizationSettings"
      | "openMiuiPermissionEditor"
      | "openMiuiAutoStartSettings"
      | "openMiuiPowerSettings"
      | "openInstallPermissionSettings"
    >;
    manual?: boolean;
  };
  const value = status ?? {
    microphone: false,
    camera: false,
    notifications: false,
    exactAlarm: false,
    fullScreenIntent: false,
    overlay: false,
    batteryUnrestricted: false,
    installPackages: false,
    miui: false,
    miuiManualPermissions: false,
    manufacturer: "",
    sdk: 0,
  };
  const rows: PermissionRow[] = [
    { key: "notifications", title: "通知权限", description: "用于普通提醒和系统闹钟通知。", ok: value.notifications, method: "openAppNotificationSettings" },
    { key: "exactAlarm", title: "系统闹钟权限", description: "用于准时触发后台闹钟。", ok: value.exactAlarm, method: "openSystemAlarmSettings" },
    { key: "fullScreenIntent", title: "全屏通知权限", description: "用于锁屏时弹出闹钟界面。", ok: value.fullScreenIntent, method: "openSystemAlarmSettings" },
    { key: "overlay", title: "显示在其他应用上层", description: "用于小米等系统允许后台弹出界面。", ok: value.overlay, method: "openOverlayPermissionSettings" },
    { key: "battery", title: "忽略电池优化", description: "避免省电策略拦截闹钟恢复。", ok: value.batteryUnrestricted, method: "openBatteryOptimizationSettings" },
    { key: "install", title: "安装应用权限", description: "用于在 App 内下载更新后打开系统安装界面。", ok: value.installPackages, method: "openInstallPermissionSettings" },
    { key: "camera", title: "相机权限", description: "用于拍照获取。", ok: value.camera },
    { key: "microphone", title: "麦克风权限", description: "保留语音能力。", ok: value.microphone },
  ];
  if (value.miui) {
    rows.splice(6, 0,
      {
        key: "miui-popup",
        title: "小米后台弹出界面",
        description: "在 MIUI 权限页中允许后台弹出和锁屏显示。",
        ok: value.miuiManualPermissions,
        method: "openMiuiPermissionEditor",
        manual: true,
      },
      {
        key: "miui-autostart",
        title: "小米自启动",
        description: "允许开机和后台恢复闹钟任务。",
        ok: value.miuiManualPermissions,
        method: "openMiuiAutoStartSettings",
        manual: true,
      },
      {
        key: "miui-power",
        title: "小米无限制省电",
        description: "在省电策略里选择无限制或不限制后台运行。",
        ok: value.miuiManualPermissions,
        method: "openMiuiPowerSettings",
        manual: true,
      },
    );
  }
  return rows;
}

function CompletedRecycleView({
  events,
  tags,
  tagMap,
  onSelect,
  onEventChanged,
  onEventRemoved,
  requestConfirm,
}: {
  events: EventItem[];
  tags: Tag[];
  tagMap: Map<string, Tag>;
  onSelect: (event: EventItem) => void;
  onEventChanged: (event: EventItem) => void;
  onEventRemoved: (eventId: string) => void;
  requestConfirm: (action: ConfirmAction) => void;
}) {
  const [status, setStatus] = useState<Extract<EventItem["status"], "done" | "trashed">>("done");
  const statusTabs: Array<{ id: typeof status; label: string }> = [
    { id: "done", label: "已完成" },
    { id: "trashed", label: "回收站" },
  ];
  const counts = {
    done: events.filter((event) => event.status === "done" || event.status === "archived").length,
    trashed: events.filter((event) => event.status === "trashed").length,
  };
  const visibleEvents = events
    .filter((event) => status === "done" ? event.status === "done" || event.status === "archived" : event.status === status)
    .sort((left, right) => compareEvents(left, right, "deadline"));

  const setEventStatus = async (event: EventItem, nextStatus: EventItem["status"]) => {
    const updatedEvent = await api.updateEvent(event.id, { status: nextStatus });
    onEventChanged(updatedEvent);
  };

  const moveToTrash = (event: EventItem) => {
    requestConfirm({
      title: "删除事件",
      body: `确认删除「${event.title}」吗？事件会进入回收站。`,
      confirmText: "移入回收站",
      tone: "danger",
      onConfirm: async () => {
        await api.deleteEvent(event.id);
        onEventChanged({ ...event, status: "trashed", updated_at: new Date().toISOString() });
      },
    });
  };

  const permanentDelete = (event: EventItem) => {
    requestConfirm({
      title: "永久删除",
      body: `确认永久删除「${event.title}」吗？该操作无法撤销。`,
      confirmText: "永久删除",
      tone: "danger",
      onConfirm: async () => {
        await api.permanentlyDeleteEvent(event.id);
        onEventRemoved(event.id);
      },
    });
  };

  const restore = async (event: EventItem) => {
    const updatedEvent = await api.restoreEvent(event.id);
    onEventChanged(updatedEvent);
  };

  return (
    <section className="archive-panel embedded-panel">
      <div className="archive-tabs" role="tablist" aria-label="已完成和回收">
        {statusTabs.map((tab) => (
          <button
            key={tab.id}
            className={status === tab.id ? "archive-tab active" : "archive-tab"}
            onClick={() => setStatus(tab.id)}
          >
            <span>{tab.label}</span>
            <strong>{counts[tab.id]}</strong>
          </button>
        ))}
      </div>
      <div className="archive-list">
        {visibleEvents.map((event) => {
          const tag = event.tag_id ? tagMap.get(event.tag_id) : null;
          return (
            <article className="archive-event" key={event.id} onClick={() => onSelect(event)}>
              <span className="tag-dot" style={{ background: tag?.color ?? "#8f98a8" }} />
              <div className="archive-event-main">
                <strong>{event.title}</strong>
                <span>{tag ? formatTagName(tag, tagMap) : "未分类"} · {formatDateTime(event.deadline_at)}</span>
              </div>
              <div className="archive-event-actions" onClick={(click) => click.stopPropagation()}>
                {status === "done" && (
                  <>
                    <button className="mini-button event-cancel-button" title="取消完成" onClick={() => void setEventStatus(event, "in_progress")}>
                      <RotateCcw size={15} />
                    </button>
                    <button className="mini-button danger" title="删除" onClick={() => moveToTrash(event)}>
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
                {status === "trashed" && (
                  <>
                    <button className="mini-button" title="恢复" onClick={() => void restore(event)}>
                      <RotateCcw size={15} />
                    </button>
                    <button className="mini-button danger" title="永久删除" onClick={() => permanentDelete(event)}>
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
              </div>
            </article>
          );
        })}
        {!visibleEvents.length && (
          <div className="empty-state archive-empty">
            <Check size={34} />
            <span>暂无{statusTabs.find((tab) => tab.id === status)?.label}事件</span>
          </div>
        )}
      </div>
    </section>
  );
}

function EventOverviewCard({
  event,
  tagMap,
  onSelect,
  onMarkDone,
  onTrash,
  actionBusy = false,
  readOnly = false,
}: {
  event: EventItem;
  tagMap: Map<string, Tag>;
  onSelect: (event: EventItem) => void;
  onMarkDone?: (event: EventItem) => Promise<void>;
  onTrash?: (event: EventItem) => void;
  actionBusy?: boolean;
  readOnly?: boolean;
}) {
  const tag = event.tag_id ? tagMap.get(event.tag_id) : null;
  const overdue = remainingSeconds(event) < 0 && event.status !== "done";
  return (
    <article
      className={[
        "event-card",
        readOnly ? "read-only" : "",
        event.status === "trashed" ? "trashed" : "",
        overdue ? "overdue" : "",
        event.status === "done" ? "done" : "",
      ].filter(Boolean).join(" ")}
      onClick={() => onSelect(event)}
    >
      <div className="event-card-topline">
        <span className={statusToneClass(event.status)}>{statusLabel[event.status]}</span>
        <span className={priorityToneClass(event.priority)}>{priorityLabel[event.priority]}</span>
      </div>
      <div className="event-card-main">
        <span className="tag-dot" style={{ background: tag?.color ?? "#8f98a8" }} />
        <h3>
          <ImageSourceBadge event={event} />
          {event.title}
        </h3>
      </div>
      <div className="event-card-meta">
        <span className="tag-pill card-tag" style={{ borderColor: tag?.color ?? "#d8d6d1" }}>
          <span className="tag-dot" style={{ background: tag?.color ?? "#8f98a8" }} />
          {tag ? formatTagName(tag, tagMap) : "未分类"}
        </span>
      </div>
      <div className="event-card-deadline">
        <span>时间</span>
        <strong>{formatDateRange(event)}</strong>
      </div>
      <div className="event-card-footer">
        <div className={overdue ? "event-card-remaining danger-text" : "event-card-remaining"}>
          {formatRemaining(event)}
        </div>
      </div>
      <div className="event-card-hover">
        <span>状态：{statusLabel[event.status]}</span>
        <span>标签：{tag ? formatTagName(tag, tagMap) : "未分类"}</span>
        <span>下发：{formatDateTime(event.issued_at)}</span>
        <span>截止：{formatDateTime(event.deadline_at)}</span>
        <span>紧急：{event.urgency_level}</span>
        <span>优先级：{priorityLabel[event.priority]}</span>
        {event.location && <span>地点：{event.location}</span>}
        {event.notes && <span>备注：{event.notes}</span>}
        {Boolean(event.note_images?.length) && <span>备注图片：{event.note_images?.length} 张</span>}
      </div>
      {!readOnly && onMarkDone && onTrash && (
        <div className="event-card-actions" onClick={(click) => click.stopPropagation()}>
          <button
            className={event.status === "done" || event.status === "archived" ? "mini-button event-cancel-button" : "mini-button"}
            title={event.status === "done" || event.status === "archived" ? "取消完成" : "完成"}
            onClick={() => void onMarkDone(event)}
            disabled={actionBusy}
          >
            {actionBusy ? <Loader2 className="spin" size={15} /> : event.status === "done" || event.status === "archived" ? <RotateCcw size={15} /> : <Check size={15} />}
          </button>
          <button className="mini-button danger" title="删除" onClick={() => onTrash(event)} disabled={actionBusy}>
            <Trash2 size={15} />
          </button>
        </div>
      )}
    </article>
  );
}

function CreateEventModal({
  tags,
  onClose,
  onCreated,
  initialDate,
}: {
  tags: Tag[];
  onClose: () => void;
  onCreated: (event: EventItem) => Promise<void>;
  initialDate?: Date | null;
}) {
  const activeTz = getActiveTimeZone();
  const buildZonedDeadlineIso = (baseYear: number, baseMonth: number, baseDay: number, hour: number, minute = 0) => {
    const pad2 = (n: number) => String(n).padStart(2, "0");
    return zonedInputToIso(
      `${baseYear}-${pad2(baseMonth)}-${pad2(baseDay)}T${pad2(hour)}:${pad2(minute)}`,
      activeTz,
    );
  };
  const initialDeadlineIso = (() => {
    if (initialDate) {
      return buildZonedDeadlineIso(initialDate.getFullYear(), initialDate.getMonth() + 1, initialDate.getDate(), 18, 0);
    }
    const now = new Date();
    const parts = getZonedParts(now, activeTz);
    if (parts.hour >= 18) {
      const nextHour = new Date(now.getTime() + 60 * 60 * 1000);
      const nextParts = getZonedParts(nextHour, activeTz);
      return buildZonedDeadlineIso(nextParts.year, nextParts.month, nextParts.day, nextParts.hour, 0);
    }
    return buildZonedDeadlineIso(parts.year, parts.month, parts.day, 18, 0);
  })();

  const [title, setTitle] = useState("");
  const [deadlineAt, setDeadlineAt] = useState(initialDeadlineIso);
  const [tagId, setTagId] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [noteImages, setNoteImages] = useState<string[]>([]);
  const [reminderEnabled, setReminderEnabled] = useState(false);
  const [reminderAt, setReminderAt] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessageState] = useState<string | null>(null);
  const messageTimerRef = useRef<number | null>(null);
  const setMessage = (next: string | null) => {
    if (messageTimerRef.current !== null) {
      window.clearTimeout(messageTimerRef.current);
      messageTimerRef.current = null;
    }
    setMessageState(next);
    if (next) {
      messageTimerRef.current = window.setTimeout(() => {
        messageTimerRef.current = null;
        setMessageState(null);
      }, 2000);
    }
  };
  useEffect(() => () => {
    if (messageTimerRef.current !== null) window.clearTimeout(messageTimerRef.current);
  }, []);
  const tagMap = useMemo(() => new Map(tags.map((tag) => [tag.id, tag])), [tags]);
  const tagPickerOptions = useMemo(() => buildTagPickerOptions(tags, tagMap, "未分类"), [tags, tagMap]);

  useEffect(() => {
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener(appBackEventName, onBack, true);
    return () => window.removeEventListener(appBackEventName, onBack, true);
  }, [onClose]);

  const applyQuickDeadline = (daysFromToday: number, hour = 18) => {
    const base = nowInTimeZoneDate(getActiveTimeZone());
    base.setDate(base.getDate() + daysFromToday);
    const pad2 = (n: number) => String(n).padStart(2, "0");
    const iso = zonedInputToIso(
      `${base.getFullYear()}-${pad2(base.getMonth() + 1)}-${pad2(base.getDate())}T${pad2(hour)}:00`,
      getActiveTimeZone(),
    );
    if (iso) setDeadlineAt(iso);
  };

  const reminderIsPast = useMemo(() => {
    if (!reminderEnabled) return false;
    const target = reminderAt.trim() ? new Date(reminderAt) : new Date(deadlineAt);
    return Number.isFinite(target.getTime()) && target.getTime() <= Date.now();
  }, [deadlineAt, reminderAt, reminderEnabled]);

  const create = async () => {
    if (!title.trim()) {
      setMessage("请填写事件名称");
      return;
    }
    const deadline = new Date(deadlineAt);
    if (Number.isNaN(deadline.getTime())) {
      setMessage("请填写有效的截止时间");
      return;
    }
    let reminderIso: string | null = null;
    if (reminderEnabled && reminderAt.trim()) {
      const reminderDate = new Date(reminderAt);
      if (Number.isNaN(reminderDate.getTime())) {
        setMessage("请填写有效的提醒时间");
        return;
      }
      if (reminderDate.getTime() > deadline.getTime()) {
        setMessage("提醒时间不能晚于事件截止时间");
        return;
      }
      reminderIso = reminderDate.toISOString();
    }

    setSaving(true);
    setMessage(null);
    try {
      const createdEvent = await api.createEvent({
        title: title.trim(),
        deadline_at: deadline.toISOString(),
        start_at: deadline.toISOString(),
        reminder_enabled: reminderEnabled,
        reminder_at: reminderEnabled ? reminderIso : null,
        tag_id: tagId || null,
        priority,
        location: location.trim() || null,
        notes: notes.trim() || null,
        note_images: noteImages,
        confidence: 1,
        extraction_method: "manual",
        participants: [],
        warnings: [],
      });
      saveLocalEventReminder(createdEvent.id, reminderEnabled, reminderEnabled ? reminderIso : null);
      await onCreated(
        hydrateEventReminder({
          ...createdEvent,
          status: createdEvent.status as EventItem["status"],
          priority: createdEvent.priority as EventItem["priority"],
          reminder_enabled: reminderEnabled,
          reminder_at: reminderEnabled ? reminderIso : null,
        }),
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "创建失败");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="modal-layer app-modal-sheet-layer" role="presentation">
      <section className="create-modal glass app-modal-sheet" role="dialog" aria-modal="true" aria-labelledby="create-event-title">
        <button className="drawer-close" onClick={onClose}>×</button>
        <div className="panel-heading">
          <div>
            <p className="eyebrow">普通创建</p>
            <h2 id="create-event-title">创建日历事件</h2>
          </div>
          <span className="status-chip ok">手动录入</span>
        </div>
        <div className="create-modal-body">
          <div className="create-form">
            <label className="wide">
              事件名称
              <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：提交报名表" autoFocus />
            </label>
            <div className="wide apple-form-field">
              <span className="apple-form-field-label">事件截止时间</span>
              <AppleDateTimePicker
                value={deadlineAt}
                onChange={setDeadlineAt}
                title="选择事件截止时间"
                ariaLabel="事件截止时间"
              />
              <div className="apple-quick-time-row">
                <button type="button" className="apple-quick-time-chip" onClick={() => applyQuickDeadline(0, 18)}>今天 18:00</button>
                <button type="button" className="apple-quick-time-chip" onClick={() => applyQuickDeadline(1, 18)}>明天 18:00</button>
                <button type="button" className="apple-quick-time-chip" onClick={() => applyQuickDeadline(3, 18)}>3天后</button>
                <button type="button" className="apple-quick-time-chip" onClick={() => applyQuickDeadline(7, 18)}>一周后</button>
              </div>
            </div>
            <div className="apple-form-field">
              <span className="apple-form-field-label">标签</span>
              <AppleSelect
                value={tagId}
                options={tagPickerOptions}
                onChange={setTagId}
                title="选择标签"
                ariaLabel="选择标签"
              />
            </div>
            <div className="apple-form-field">
              <span className="apple-form-field-label">优先级</span>
              <AppleSegmentSelect
                value={priority}
                options={prioritySegmentOptions}
                onChange={setPriority}
                ariaLabel="选择优先级"
              />
            </div>
            <label className="wide">
              地点
              <input value={location} onChange={(event) => setLocation(event.target.value)} placeholder="可选" />
            </label>
            <div className="apple-event-reminder-box wide">
              <div className="apple-event-reminder-head">
                <div>
                  <strong>事件提醒</strong>
                  <small>
                    {reminderEnabled
                      ? (reminderAt ? "将在你设定的提醒时间触发提醒" : "留空则默认在事件截止时间提醒")
                      : "未开启提醒，该事件不会发送提醒"}
                  </small>
                </div>
                <label className="apple-switch">
                  <input
                    type="checkbox"
                    checked={reminderEnabled}
                    onChange={(event) => {
                      const enabled = event.target.checked;
                      setReminderEnabled(enabled);
                      if (!enabled) {
                        setReminderAt("");
                      }
                    }}
                  />
                  <span />
                </label>
              </div>
              {reminderEnabled && (
                <div className="apple-event-reminder-time">
                  <div className="apple-reminder-picker-field">
                    <span>提醒时间（可选）</span>
                    <AppleDateTimePicker
                      value={reminderAt}
                      onChange={setReminderAt}
                      fallbackValue={deadlineAt}
                      title="选择提醒时间"
                      ariaLabel="提醒时间（可选）"
                      placeholder="按截止时间"
                    />
                  </div>
                  {reminderAt && (
                    <button
                      type="button"
                      className="apple-reminder-clear-btn"
                      onClick={() => setReminderAt("")}
                    >
                      恢复截止时间
                    </button>
                  )}
                </div>
              )}
              {reminderEnabled && reminderIsPast && (
                <p className="apple-reminder-past-warn">当前提醒时间已早于现在，将不会触发响铃，请调整为未来时间。</p>
              )}
              {reminderEnabled && !isAndroidBuild && (
                <p className="apple-reminder-platform-hint">提醒将同步至你的 Android 事件管家 App 触发。</p>
              )}
            </div>
            <div className="wide event-note-field">
              <label>
                备注
                <textarea className="small-textarea" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="可补充来源、要求或提醒信息" />
              </label>
              <EventNoteImageEditor images={noteImages} onChange={setNoteImages} disabled={saving} />
            </div>
          </div>
          {message && createPortal(
            <div className="create-event-top-toast" role="status" aria-live="assertive">
              {message}
            </div>,
            document.body,
          )}
        </div>
        <div className="modal-actions">
          <button className="secondary-button" onClick={onClose}>取消</button>
          <button className="primary-button" onClick={() => void create()} disabled={saving}>
            {saving ? <Loader2 className="spin" size={18} /> : <Plus size={18} />}
            创建事件
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

function ConfirmDialog({ action, onClose }: { action: ConfirmAction; onClose: () => void }) {
  return (
    <AppDialog
      request={{
        title: action.title,
        message: action.body,
        confirmLabel: action.confirmText,
        cancelLabel: "取消",
        tone: action.tone === "danger" ? "danger" : "normal",
        onConfirm: action.onConfirm,
        onCancel: action.onCancel,
      }}
      onClose={onClose}
      backEventName={appBackEventName}
    />
  );
}

function CalendarView({
  accountId,
  events,
  birthdays,
  anniversaries,
  holidays,
  holidayCalendarEnabled,
  tags,
  tagMap,
  onSelect,
  onEventCreated,
  onOpenGantt,
  onOpenLifeRecords,
}: {
  accountId: string;
  events: EventItem[];
  birthdays: BirthdayItem[];
  anniversaries: AnniversaryItem[];
  holidays: HolidayItem[];
  holidayCalendarEnabled: boolean;
  tags: Tag[];
  tagMap: Map<string, Tag>;
  onSelect: (event: EventItem) => void;
  onEventCreated: (event: EventItem) => void;
  onOpenGantt: () => void;
  onOpenLifeRecords: (mode: "birthdays" | "anniversaries" | "holidays") => void;
}) {
  const [query, setQuery] = useState("");
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [createDate, setCreateDate] = useState<Date | null>(null);
  const [selectedDate, setSelectedDate] = useState(() => {
    const today = nowInTimeZoneDate();
    today.setHours(0, 0, 0, 0);
    return today;
  });
  const [anchorDate, setAnchorDate] = useState(() => {
    const date = nowInTimeZoneDate();
    date.setDate(1);
    date.setHours(0, 0, 0, 0);
    return date;
  });
  const [calendarFilterOpen, setCalendarFilterOpen] = useState(false);
  const [draftCalendarQuery, setDraftCalendarQuery] = useState("");
  const [draftCalendarTag, setDraftCalendarTag] = useState<string[]>([]);
  const [draftCalendarStatus, setDraftCalendarStatus] = useState<StatusFilter>("active");
  const [calendarBlessingTarget, setCalendarBlessingTarget] = useState<BlessingCardTarget | null>(null);
  const calendarSwipeClickRef = useRef(false);
  const [calendarTrackX, setCalendarTrackX] = useState(-100 / 3);
  const [calendarSliding, setCalendarSliding] = useState(false);
  const calendarDragRef = useRef<{ startX: number; startY: number; pointerId: number; horizontal: boolean | null; lastX: number } | null>(null);
  const calendarTransitionTimerRef = useRef<number | null>(null);
  const [calendarCollapsed, setCalendarCollapsed] = useState(false);
  const agendaTouchRef = useRef<{
    startX: number;
    startY: number;
    scrollTop: number;
    startProgress: number;
    currentProgress: number;
    lastY: number;
    axis: "vertical" | "horizontal" | null;
    dragging: boolean;
  } | null>(null);
  const [calendarCollapseDragging, setCalendarCollapseDragging] = useState(false);
  const agendaListRef = useRef<HTMLDivElement | null>(null);
  const agendaContainerRef = useRef<HTMLDivElement | null>(null);
  const calendarCollapseBodyRef = useRef<HTMLDivElement | null>(null);
  const calendarGridRef = useRef<HTMLDivElement | null>(null);
  const isWebCalendar = import.meta.env.MODE !== "android";

  useEffect(() => () => {
    if (calendarTransitionTimerRef.current !== null) {
      window.clearTimeout(calendarTransitionTimerRef.current);
    }
  }, []);

  useEffect(() => {
    const element = agendaContainerRef.current;
    if (!element) return undefined;
    const preventAgendaScroll = (event: TouchEvent) => {
      const gesture = agendaTouchRef.current;
      if (!gesture) return;
      const touch = event.touches[0];
      if (!touch) return;
      const deltaX = touch.clientX - gesture.startX;
      const deltaY = touch.clientY - gesture.startY;
      if (gesture.axis === null) {
        if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 8) return;
        gesture.axis = Math.abs(deltaY) >= Math.abs(deltaX) ? "vertical" : "horizontal";
      }
      if (gesture.axis !== "vertical") return;
      const canRestore = calendarCollapsed && gesture.scrollTop <= 0 && deltaY > 0;
      const canCollapse = !calendarCollapsed && gesture.scrollTop <= 0 && deltaY < 0;
      if ((canRestore || canCollapse) && event.cancelable) event.preventDefault();
    };
    element.addEventListener("touchmove", preventAgendaScroll, { passive: false });
    return () => element.removeEventListener("touchmove", preventAgendaScroll);
  }, [calendarCollapsed]);

  useEffect(() => {
    if (!calendarFilterOpen) return undefined;
    const handleBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      setCalendarFilterOpen(false);
    };
    window.addEventListener(appBackEventName, handleBack, true);
    return () => window.removeEventListener(appBackEventName, handleBack, true);
  }, [calendarFilterOpen]);

  const filtered = events.filter((event) => {
    const normalizedQuery = query.trim().toLowerCase();
    const matchesQuery = !normalizedQuery || event.title.toLowerCase().includes(normalizedQuery) || event.notes?.toLowerCase().includes(normalizedQuery);
    const matchesTag = !tagFilter.length || (event.tag_id ? tagFilter.includes(event.tag_id) : false);
    return matchesQuery && matchesTag && matchesStatusFilter(event, statusFilter);
  });
  const calendarMonths = useMemo(
    () => [-1, 0, 1].map((offset) => {
      const date = new Date(anchorDate);
      date.setDate(1);
      date.setMonth(date.getMonth() + offset);
      date.setHours(0, 0, 0, 0);
      return { offset, date };
    }),
    [anchorDate],
  );
  const days = useMemo(
    () => buildCurrentMonthCalendarDays(anchorDate),
    [anchorDate],
  );
  const eventsByDate = useMemo(() => groupEventsByDeadlineDate(filtered), [filtered]);
  const visibleCalendarYears = useMemo(() => {
    const years = new Set<number>([anchorDate.getFullYear()]);
    for (const month of calendarMonths) {
      years.add(month.date.getFullYear());
    }
    for (const day of days) {
      if (day) years.add(day.getFullYear());
    }
    return Array.from(years);
  }, [anchorDate, calendarMonths, days]);
  const birthdayOccurrences = useMemo(
    () => visibleCalendarYears
      .flatMap((year) => birthdayOccurrencesInYear(birthdays, year))
      .sort((left, right) => left.date.getTime() - right.date.getTime()),
    [birthdays, visibleCalendarYears],
  );
  const birthdaysByDate = useMemo(() => {
    const groups = new Map<string, BirthdayOccurrence[]>();
    for (const occurrence of birthdayOccurrences) {
      groups.set(occurrence.dateKey, [...(groups.get(occurrence.dateKey) ?? []), occurrence]);
    }
    return groups;
  }, [birthdayOccurrences]);
  const anniversaryOccurrences = useMemo(
    () => visibleCalendarYears
      .flatMap((year) => anniversaryOccurrencesInYear(anniversaries, year))
      .sort((left, right) => left.date.getTime() - right.date.getTime()),
    [anniversaries, visibleCalendarYears],
  );
  const anniversariesByDate = useMemo(() => {
    const groups = new Map<string, AnniversaryOccurrence[]>();
    for (const occurrence of anniversaryOccurrences) {
      groups.set(occurrence.dateKey, [...(groups.get(occurrence.dateKey) ?? []), occurrence]);
    }
    return groups;
  }, [anniversaryOccurrences]);
  const visibleHolidays = useMemo(
    () => holidays.filter((holiday) => !holiday.deleted_at && holiday.show_on_calendar),
    [holidays],
  );
  const holidayOccurrences = useMemo(
    () => {
      if (!holidayCalendarEnabled) return [];
      return visibleCalendarYears
        .flatMap((year) => holidayOccurrencesInYear(visibleHolidays, year))
        .sort((left, right) => left.date.getTime() - right.date.getTime());
    },
    [holidayCalendarEnabled, visibleCalendarYears, visibleHolidays],
  );
  const holidaysByDate = useMemo(() => {
    const groups = new Map<string, HolidayOccurrence[]>();
    for (const occurrence of holidayOccurrences) {
      groups.set(occurrence.dateKey, [...(groups.get(occurrence.dateKey) ?? []), occurrence]);
    }
    return groups;
  }, [holidayOccurrences]);
  const selectedEvents = eventsByDate.get(dateKey(selectedDate)) ?? [];
  const selectedBirthdays = birthdaysByDate.get(dateKey(selectedDate)) ?? [];
  const selectedAnniversaries = anniversariesByDate.get(dateKey(selectedDate)) ?? [];
  const selectedHolidays = holidaysByDate.get(dateKey(selectedDate)) ?? [];
  const selectedWeekDays = useMemo(
    () => {
      const weekStart = new Date(selectedDate);
      weekStart.setDate(weekStart.getDate() - weekStart.getDay());
      weekStart.setHours(0, 0, 0, 0);
      return Array.from({ length: 7 }, (_, index) => {
        const day = new Date(weekStart);
        day.setDate(weekStart.getDate() + index);
        return day;
      });
    },
    [selectedDate],
  );
  const monthTitle = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" }).format(anchorDate);

  const moveMonth = (offset: number) => {
    const next = new Date(anchorDate);
    next.setDate(1);
    next.setMonth(next.getMonth() + offset);
    const selectedDay = selectedDate.getDate();
    const daysInNextMonth = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    const nextSelected = new Date(next);
    nextSelected.setDate(Math.min(selectedDay, daysInNextMonth));
    nextSelected.setHours(0, 0, 0, 0);
    setAnchorDate(next);
    setSelectedDate(nextSelected);
  };

  const animateCalendarMonth = (offset: number) => {
    if (calendarSliding) return;
    setCalendarSliding(true);
    setCalendarTrackX((-100 + (offset > 0 ? 100 : -100)) / 3);
    if (calendarTransitionTimerRef.current !== null) {
      window.clearTimeout(calendarTransitionTimerRef.current);
    }
    calendarTransitionTimerRef.current = window.setTimeout(() => {
      moveMonth(offset);
      setCalendarTrackX(-100 / 3);
      setCalendarSliding(false);
      calendarTransitionTimerRef.current = null;
    }, 300);
  };

  const handleCalendarPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (calendarSliding || calendarCollapsed) return;
    if (isWebCalendar) {
      calendarSwipeClickRef.current = false;
      return;
    }
    calendarSwipeClickRef.current = false;
    calendarDragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      pointerId: event.pointerId,
      horizontal: null,
      lastX: event.clientX,
    };
  };

  const handleCalendarPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (isWebCalendar) return;
    const drag = calendarDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    drag.lastX = event.clientX;
    if (drag.horizontal === null) {
      if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 8) return;
      drag.horizontal = Math.abs(deltaX) > Math.abs(deltaY);
      if (!drag.horizontal) {
        calendarDragRef.current = null;
        return;
      }
      // Capture only once an actual horizontal swipe is underway; plain taps keep native click targeting.
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    if (!drag.horizontal) return;
    const width = Math.max(1, event.currentTarget.clientWidth);
    const resistance = deltaX < 0 ? 1 : 0.9;
    const clampedRatio = Math.max(-1, Math.min(1, (deltaX / width) * resistance));
    setCalendarTrackX(-100 / 3 + clampedRatio * 100 / 3);
  };

  const finishCalendarSwipe = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    if (isWebCalendar) return;
    const drag = calendarDragRef.current;
    calendarDragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!drag || drag.pointerId !== event.pointerId || !drag.horizontal) {
      return;
    }
    const width = Math.max(1, event.currentTarget.clientWidth);
    const ratio = (drag.lastX - drag.startX) / width;
    if (cancelled || Math.abs(ratio) < 0.16) {
      setCalendarSliding(true);
      setCalendarTrackX(-100 / 3);
      window.setTimeout(() => setCalendarSliding(false), 300);
      return;
    }
    calendarSwipeClickRef.current = true;
    const direction = ratio < 0 ? 1 : -1;
    setCalendarSliding(true);
    setCalendarTrackX(ratio < 0 ? -200 / 3 : 0);
    if (calendarTransitionTimerRef.current !== null) {
      window.clearTimeout(calendarTransitionTimerRef.current);
    }
    calendarTransitionTimerRef.current = window.setTimeout(() => {
      moveMonth(direction);
      setCalendarTrackX(-100 / 3);
      setCalendarSliding(false);
      calendarTransitionTimerRef.current = null;
    }, 300);
  };

  const goToday = () => {
    const selected = new Date();
    selected.setHours(0, 0, 0, 0);
    const anchor = new Date(selected);
    anchor.setDate(1);
    anchor.setHours(0, 0, 0, 0);
    setAnchorDate(anchor);
    setSelectedDate(selected);
  };

  const applyCalendarCollapseProgress = (progress: number) => {
    const value = String(progress);
    calendarCollapseBodyRef.current?.style.setProperty("--calendar-collapse-progress", value);
    calendarGridRef.current?.style.setProperty("--calendar-collapse-progress", value);
  };

  const finishCalendarCollapse = (collapsed: boolean) => {
    setCalendarCollapseDragging(false);
    setCalendarCollapsed(collapsed);
    window.requestAnimationFrame(() => {
      applyCalendarCollapseProgress(collapsed ? 1 : 0);
    });
  };

  const collapseCalendar = () => finishCalendarCollapse(true);

  const restoreCalendar = () => finishCalendarCollapse(false);

  const handleAgendaWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!calendarCollapsed && event.deltaY > 12) collapseCalendar();
    if (calendarCollapsed && event.deltaY < -12) restoreCalendar();
  };

  const handleAgendaTouchStart = (event: ReactTouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    agendaTouchRef.current = touch
      ? {
          startX: touch.clientX,
          startY: touch.clientY,
          scrollTop: agendaListRef.current?.scrollTop ?? 0,
          startProgress: calendarCollapsed ? 1 : 0,
          currentProgress: calendarCollapsed ? 1 : 0,
          lastY: touch.clientY,
          axis: null,
          dragging: false,
        }
      : null;
    applyCalendarCollapseProgress(calendarCollapsed ? 1 : 0);
  };

  const handleAgendaTouchMove = (event: ReactTouchEvent<HTMLDivElement>) => {
    const gesture = agendaTouchRef.current;
    const touch = event.touches[0];
    if (!gesture || !touch) return;
    const deltaX = touch.clientX - gesture.startX;
    const deltaY = touch.clientY - gesture.startY;
    if (gesture.axis === null) {
      if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 8) return;
      gesture.axis = Math.abs(deltaY) >= Math.abs(deltaX) ? "vertical" : "horizontal";
    }
    if (gesture.axis !== "vertical") return;
    if (!gesture.dragging) {
      const canRestore = calendarCollapsed && gesture.scrollTop <= 0 && deltaY > 0;
      const canCollapse = !calendarCollapsed && gesture.scrollTop <= 0 && deltaY < 0;
      if (!canRestore && !canCollapse) return;
    }
    if (event.cancelable) event.preventDefault();
    const range = Math.max(90, Math.min(150, window.innerHeight * 0.18));
    const rawProgress = calendarCollapsed ? 1 - deltaY / range : -deltaY / range;
    const nextProgress = Math.max(0, Math.min(1, rawProgress));
    gesture.currentProgress = nextProgress;
    gesture.lastY = touch.clientY;
    applyCalendarCollapseProgress(nextProgress);
    if (!gesture.dragging) {
      gesture.dragging = true;
      setCalendarCollapseDragging(true);
    }
  };

  const handleAgendaTouchEnd = (event: ReactTouchEvent<HTMLDivElement>) => {
    const gesture = agendaTouchRef.current;
    agendaTouchRef.current = null;
    const touch = event.changedTouches[0];
    if (!gesture) return;
    if (!touch) {
      setCalendarCollapseDragging(false);
      applyCalendarCollapseProgress(calendarCollapsed ? 1 : 0);
      return;
    }
    if (gesture.axis !== "vertical") {
      setCalendarCollapseDragging(false);
      applyCalendarCollapseProgress(calendarCollapsed ? 1 : 0);
      return;
    }
    const deltaY = touch.clientY - gesture.startY;
    const shouldCollapse = !calendarCollapsed && gesture.dragging
      && (gesture.currentProgress >= 0.35 || deltaY < -42);
    const shouldRestore = calendarCollapsed && gesture.dragging
      && (gesture.currentProgress <= 0.65 || deltaY > 42);
    finishCalendarCollapse(shouldCollapse ? true : shouldRestore ? false : calendarCollapsed);
  };

  const showWeekStrip = calendarCollapsed;

  return (
    <section className={`calendar-panel glass${calendarCollapsed ? " calendar-collapsed" : ""}`}>
      <div className="calendar-appbar calendar-appbar-compact">
        {isWebCalendar ? (
          <div className="calendar-mobile-month-nav calendar-web-month-nav">
            <button className="icon-button calendar-arrow" title="上月" onClick={() => animateCalendarMonth(-1)}>‹</button>
            <h2 onClick={goToday} title="回到今天">{monthTitle}</h2>
            <button className="icon-button calendar-arrow" title="下月" onClick={() => animateCalendarMonth(1)}>›</button>
          </div>
        ) : (
          <div className="calendar-mobile-month-nav">
            <button className="icon-button calendar-arrow" title="上月" onClick={() => animateCalendarMonth(-1)}>‹</button>
            <h2 onClick={goToday} title="回到今天">{monthTitle}</h2>
            <button className="icon-button calendar-arrow" title="下月" onClick={() => animateCalendarMonth(1)}>›</button>
          </div>
        )}
        <div className="calendar-app-actions">
          <button className="icon-button" title="回到今天" onClick={goToday}><CalendarDays size={19} /></button>
          <button className="icon-button" title="打开甘特图" onClick={onOpenGantt}><ChartNoAxesGantt size={19} /></button>
          <button
            type="button"
            className={`icon-button calendar-filter-trigger${(query || tagFilter.length > 0 || statusFilter !== "active") ? " is-active" : ""}`}
            title="筛选和搜索"
            aria-label="筛选和搜索"
            onClick={() => {
              setDraftCalendarQuery(query);
              setDraftCalendarTag(tagFilter);
              setDraftCalendarStatus(statusFilter);
              setCalendarFilterOpen(true);
            }}
          >
            <SlidersHorizontal size={18} />
          </button>
          <button
            className="icon-button calendar-collapse-toggle"
            title={calendarCollapsed ? "展开日历" : "收起日历"}
            aria-label={calendarCollapsed ? "展开日历" : "收起日历"}
            onClick={calendarCollapsed ? restoreCalendar : collapseCalendar}
          >
            {calendarCollapsed ? <ChevronDown size={19} /> : <ChevronUp size={19} />}
          </button>
        </div>
      </div>
      {(query || tagFilter.length > 0 || statusFilter !== "active") && (
        <div className="calendar-active-filters" aria-label="当前筛选条件">
          {query && (
            <button type="button" className="apple-tag-pill active" onClick={() => setQuery("")}>
              <span>搜索：{query}</span><span aria-hidden="true">×</span>
            </button>
          )}
          {tagFilter.map((tagId) => {
            const tag = tagMap.get(tagId);
            return (
              <button type="button" key={tagId} className="apple-tag-pill active" onClick={() => setTagFilter((current) => current.filter((id) => id !== tagId))}>
                <span className="event-tag-color" style={{ background: tag?.color || "#8e8e93" }} />
                <span>{tag ? formatTagName(tag, tagMap) : "已选"}</span><span aria-hidden="true">×</span>
              </button>
            );
          })}
          {statusFilter !== "active" && (
            <button type="button" className="apple-tag-pill active" onClick={() => setStatusFilter("active")}>
              <span>状态：{{ all: "全部", done: "已完成", overdue: "已逾期" }[statusFilter]}</span><span aria-hidden="true">×</span>
            </button>
          )}
          <button
            type="button"
            className="calendar-clear-filters"
            onClick={() => { setQuery(""); setTagFilter([]); setStatusFilter("active"); }}
          >
            清除筛选
          </button>
        </div>
      )}
      <div
        ref={calendarCollapseBodyRef}
        className={`calendar-collapse-body${calendarCollapseDragging ? " is-collapse-dragging" : ""}`}
      >
        <div
          ref={calendarGridRef}
          className={`wechat-calendar-grid${calendarSliding ? " is-calendar-sliding" : ""}${showWeekStrip ? " is-calendar-collapsed" : ""}${calendarCollapseDragging ? " is-collapse-dragging" : ""}`}
          style={{ "--calendar-track-x": `${calendarTrackX}%` } as CSSProperties}
          onPointerDown={handleCalendarPointerDown}
          onPointerMove={handleCalendarPointerMove}
          onPointerUp={(event) => finishCalendarSwipe(event)}
          onPointerCancel={(event) => finishCalendarSwipe(event, true)}
          onClickCapture={(event) => {
            if (!calendarSwipeClickRef.current) return;
            calendarSwipeClickRef.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {["日", "一", "二", "三", "四", "五", "六"].map((day) => (
            <div className="wechat-weekday" key={day}>{day}</div>
          ))}
          <div className="calendar-months-viewport" aria-hidden={showWeekStrip}>
              <div className="calendar-months-track">
                {calendarMonths.map((month) => {
                  const monthDays = buildCurrentMonthCalendarDays(month.date);
                  return (
                    <div
                      className="calendar-month-page"
                      key={`${month.date.getFullYear()}-${month.date.getMonth()}`}
                      aria-hidden={showWeekStrip || month.offset !== 0}
                    >
                      {Array.from({ length: 6 }, (_, weekIndex) => (
                        <div className="calendar-month-week" key={weekIndex}>
                          {Array.from({ length: 7 }, (_, weekday) => {
                            const index = weekIndex * 7 + weekday;
                            const day = monthDays[index];
                            if (!day) return <span className="wechat-calendar-empty" key={`blank-${index}`} />;
                            const dayEvents = eventsByDate.get(dateKey(day)) ?? [];
                            const dayBirthdays = birthdaysByDate.get(dateKey(day)) ?? [];
                            const dayAnniversaries = anniversariesByDate.get(dateKey(day)) ?? [];
                            const dayHolidays = holidaysByDate.get(dateKey(day)) ?? [];
                            const today = isSameDay(day, nowInTimeZoneDate());
                            const selected = isSameDay(day, selectedDate);
                            const outsideMonth = day.getMonth() !== month.date.getMonth() || day.getFullYear() !== month.date.getFullYear();
                            return (
                              <button
                                className={["wechat-calendar-day", outsideMonth ? "muted-day" : "", today ? "today" : "", selected ? "selected" : ""].filter(Boolean).join(" ")}
                                key={day.toISOString()}
                                tabIndex={!showWeekStrip && month.offset === 0 ? 0 : -1}
                                onClick={() => {
                                  if (showWeekStrip || month.offset !== 0) return;
                                  const nextSelected = new Date(day);
                                  nextSelected.setHours(0, 0, 0, 0);
                                  setSelectedDate(nextSelected);
                                }}
                              >
                                <span className="wechat-day-number">{day.getDate()}</span>
                                {dayEvents.length > 0 && <span className="deadline-dot" aria-label={`${dayEvents.length} 个截止事件`} />}
                                {dayBirthdays.length > 0 && <span className="birthday-dot" aria-label={`${dayBirthdays.length} 个生日`} />}
                                {dayAnniversaries.length > 0 && <span className="anniversary-dot" aria-label={`${dayAnniversaries.length} 个纪念日`} />}
                                {dayHolidays.length > 0 && <span className="holiday-dot" aria-label={`${dayHolidays.length} 个节日`} />}
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
          </div>
          <div className="calendar-week-strip" role="group" aria-label="选中日期所在的一周" aria-hidden={!showWeekStrip}>
            {selectedWeekDays.map((day) => {
              const dayEvents = eventsByDate.get(dateKey(day)) ?? [];
              const dayBirthdays = birthdaysByDate.get(dateKey(day)) ?? [];
              const dayAnniversaries = anniversariesByDate.get(dateKey(day)) ?? [];
              const dayHolidays = holidaysByDate.get(dateKey(day)) ?? [];
              const today = isSameDay(day, nowInTimeZoneDate());
              const selected = isSameDay(day, selectedDate);
              return (
                <button
                  className={["wechat-calendar-day", today ? "today" : "", selected ? "selected" : ""].filter(Boolean).join(" ")}
                  key={day.toISOString()}
                  tabIndex={showWeekStrip ? 0 : -1}
                  onClick={() => {
                    if (!showWeekStrip) return;
                    const nextSelected = new Date(day);
                    nextSelected.setHours(0, 0, 0, 0);
                    setSelectedDate(nextSelected);
                  }}
                >
                  <span className="wechat-day-number">{day.getDate()}</span>
                  {dayEvents.length > 0 && <span className="deadline-dot" aria-label={`${dayEvents.length} 个截止事件`} />}
                  {dayBirthdays.length > 0 && <span className="birthday-dot" aria-label={`${dayBirthdays.length} 个生日`} />}
                  {dayAnniversaries.length > 0 && <span className="anniversary-dot" aria-label={`${dayAnniversaries.length} 个纪念日`} />}
                  {dayHolidays.length > 0 && <span className="holiday-dot" aria-label={`${dayHolidays.length} 个节日`} />}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div
        ref={agendaContainerRef}
        className="calendar-day-agenda"
        onWheel={handleAgendaWheel}
        onTouchStart={handleAgendaTouchStart}
        onTouchMove={handleAgendaTouchMove}
        onTouchEnd={handleAgendaTouchEnd}
        onTouchCancel={handleAgendaTouchEnd}
      >
        <div className="calendar-agenda-head">
          <h3 title={formatAgendaDate(selectedDate)}>{formatAgendaDate(selectedDate)}</h3>
          <div className="calendar-agenda-actions">
            {calendarCollapsed && (
              <button className="secondary-button calendar-restore-button" onClick={restoreCalendar}>
                <ChevronDown size={16} />
                展开日历
              </button>
            )}
            <button className="secondary-button" onClick={() => setCreateDate(new Date(selectedDate))}>
              <Plus size={16} />
              创建
            </button>
          </div>
        </div>
        <div className="calendar-agenda-list" ref={agendaListRef}>
          {selectedBirthdays.map((occurrence) => (
            <button
              className="agenda-event birthday-agenda-event"
              key={`birthday-${occurrence.birthday.id}`}
              onClick={() => {
                setCalendarBlessingTarget({
                  kind: "birthday",
                  recordId: occurrence.birthday.id,
                  name: occurrence.birthday.name,
                  dateLabel: birthdayDateLabel(occurrence.birthday),
                  notes: occurrence.birthday.notes,
                  age: occurrence.age,
                  defaultRecipient: occurrence.birthday.name,
                });
              }}
            >
              <span className="birthday-agenda-icon"><Cake size={17} /></span>
              <div>
                <strong>{occurrence.birthday.name} 的生日</strong>
                <span>{birthdayDateLabel(occurrence.birthday)}{occurrence.age ? ` · ${occurrence.age} 岁` : ""}{occurrence.leapFallback ? " · 无闰月按普通月" : ""} · 点击查看祝福</span>
              </div>
            </button>
          ))}
          {selectedAnniversaries.map((occurrence) => (
            <button
              className="agenda-event anniversary-agenda-event"
              key={`anniversary-${occurrence.anniversary.id}`}
              onClick={() => {
                setCalendarBlessingTarget({
                  kind: "anniversary",
                  recordId: occurrence.anniversary.id,
                  name: occurrence.anniversary.name,
                  dateLabel: anniversaryDateLabel(occurrence.anniversary),
                  notes: occurrence.anniversary.notes,
                  elapsedDays: anniversaryElapsedDays(occurrence.anniversary),
                  years: occurrence.years,
                  defaultRecipient: occurrence.anniversary.name,
                });
              }}
            >
              <span className="anniversary-agenda-icon"><Heart size={17} /></span>
              <div>
                <strong>{occurrence.anniversary.name}</strong>
                <span>{anniversaryDateLabel(occurrence.anniversary)}{anniversaryElapsedDays(occurrence.anniversary) !== null ? ` · 已过 ${anniversaryElapsedDays(occurrence.anniversary)} 天` : ""}{occurrence.leapFallback ? " · 无闰月按普通月" : ""} · 点击查看祝福</span>
              </div>
            </button>
          ))}
          {selectedHolidays.map((occurrence) => (
            <button
              className="agenda-event holiday-agenda-event"
              key={`holiday-${occurrence.holiday.id}`}
              onClick={() => {
                setCalendarBlessingTarget({
                  kind: "holiday",
                  recordId: occurrence.holiday.id,
                  name: occurrence.holiday.name,
                  dateLabel: holidayOccurrenceDateLabel(occurrence),
                  notes: occurrence.holiday.notes,
                });
              }}
            >
              <span className="holiday-agenda-icon"><PartyPopper size={17} /></span>
              <div>
                <strong>{occurrence.holiday.name}</strong>
                <span>{holidayOccurrenceDateLabel(occurrence)}{occurrence.leapFallback ? " · 无闰月按普通月" : ""} · 点击查看祝福</span>
              </div>
            </button>
          ))}
          {selectedEvents.map((event) => {
            const tag = event.tag_id ? tagMap.get(event.tag_id) : null;
            const hasNoteImage = Boolean(event.note_images?.[0]);
            return (
              <button
                className={[
                  "agenda-event",
                  isEventOverdue(event) ? "overdue" : "",
                  hasNoteImage ? "agenda-event-with-image" : "",
                ].filter(Boolean).join(" ")}
                key={event.id}
                onClick={() => onSelect(event)}
              >
                <span className="tag-dot" style={{ background: tag?.color ?? "#8f98a8" }} />
                {hasNoteImage && event.note_images?.[0] && (
                  <img className="agenda-event-note-thumb" src={eventNoteImageUrl(event.note_images[0])} alt="" />
                )}
                <div>
                  <strong><ImageSourceBadge event={event} /><span className="agenda-event-title">{event.title}</span></strong>
                  <span>截止 {formatTime(event.deadline_at)} · {tag ? formatTagName(tag, tagMap) : "未分类"}</span>
                </div>
              </button>
            );
          })}
          {!selectedEvents.length && !selectedBirthdays.length && !selectedAnniversaries.length && !selectedHolidays.length && (
            <div className="agenda-empty">
              <span>当日没有相关事件</span>
              <small>点击创建可添加这一天的待办。</small>
            </div>
          )}
        </div>
      </div>
      {createDate && (
        <CreateEventModal
          tags={tags}
          initialDate={createDate}
          onClose={() => setCreateDate(null)}
          onCreated={async (createdEvent) => {
            onEventCreated(createdEvent);
            setCreateDate(null);
          }}
        />
      )}
      {calendarFilterOpen && createPortal(
        <div className="app-dialog-layer" role="presentation" onClick={() => setCalendarFilterOpen(false)}>
          <section
            className="app-dialog-card event-filter-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="筛选日历事件"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="event-filter-head">
              <strong>筛选日历事件</strong>
              <button type="button" className="app-dialog-close" aria-label="关闭" onClick={() => setCalendarFilterOpen(false)}>×</button>
            </div>
            <div className="event-filter-body">
              <label className="event-filter-field">
                <span>搜索事件</span>
                <input
                  className="event-filter-input"
                  placeholder="输入标题或备注关键词"
                  value={draftCalendarQuery}
                  onChange={(event) => setDraftCalendarQuery(event.target.value)}
                />
              </label>
              <div className="event-filter-field">
                <div className="event-filter-label-row">
                  <span>标签（可多选）</span>
                  {draftCalendarTag.length > 0 && (
                    <button type="button" className="calendar-clear-filters" onClick={() => setDraftCalendarTag([])}>清空已选 ({draftCalendarTag.length})</button>
                  )}
                </div>
                {(() => {
                  const calTagOpts = buildTagOptions(tags, tagMap);
                  return calTagOpts.length ? (
                    <div className="filter-chip-cloud" role="group" aria-label="标签多选">
                      {calTagOpts.map((tag) => {
                        const selected = draftCalendarTag.includes(tag.id);
                        return (
                          <button
                            key={tag.id}
                            type="button"
                            aria-pressed={selected}
                            className={`filter-tag-chip${selected ? " active" : ""}`}
                            onClick={() => setDraftCalendarTag((current) => current.includes(tag.id) ? current.filter((id) => id !== tag.id) : [...current, tag.id])}
                          >
                            <i style={{ background: tag.color || "#8e8e93" }} />
                            <span>{formatTagName(tag, tagMap)}</span>
                            {selected && <span className="filter-chip-check" aria-hidden="true">✓</span>}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="event-filter-empty-hint">还没有标签</p>
                  );
                })()}
              </div>
              <div className="event-filter-field">
                <span>状态</span>
                <div className="filter-chip-row" role="radiogroup" aria-label="按状态筛选">
                  {filterStatusPickerOptions.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={draftCalendarStatus === opt.value}
                      className={`filter-chip${draftCalendarStatus === opt.value ? " active" : ""}`}
                      onClick={() => setDraftCalendarStatus(opt.value as StatusFilter)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="app-dialog-actions">
              <button
                type="button"
                className="app-dialog-secondary"
                onClick={() => { setDraftCalendarQuery(""); setDraftCalendarTag([]); setDraftCalendarStatus("active"); }}
              >
                重置
              </button>
              <button
                type="button"
                className="app-dialog-primary"
                onClick={() => {
                  setQuery(draftCalendarQuery);
                  setTagFilter(draftCalendarTag);
                  setStatusFilter(draftCalendarStatus);
                  setCalendarFilterOpen(false);
                }}
              >
                应用
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
      <BlessingCardModal
        accountId={accountId}
        target={calendarBlessingTarget}
        onClose={() => setCalendarBlessingTarget(null)}
      />
    </section>
  );
}

function GanttView({
  events,
  tags,
  tagMap,
  onSelect,
  onEventChanged,
  onBackToCalendar,
}: {
  events: EventItem[];
  tags: Tag[];
  tagMap: Map<string, Tag>;
  onSelect: (event: EventItem) => void;
  onEventChanged: (event: EventItem) => void;
  onBackToCalendar: () => void;
}) {
  const [tagFilter, setTagFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenEvent, setFullscreenEvent] = useState<EventItem | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const filtered = useMemo(() => events.filter((event) => {
    const matchesTag = !tagFilter || event.tag_id === tagFilter;
    return matchesTag && matchesStatusFilter(event, statusFilter);
  }), [events, tagFilter, statusFilter]);
  const range = useMemo(() => buildTimelineRange(filtered), [filtered]);

  useEffect(() => {
    const scrollContainer = timelineScrollRef.current;
    if (!scrollContainer || range.todayIndex < 0) return;

    const rootStyles = getComputedStyle(document.documentElement);
    const dayWidth = Number.parseFloat(rootStyles.getPropertyValue("--day-width")) || 92;
    const targetLeft = Math.max(0, range.todayIndex * dayWidth);
    const frame = window.requestAnimationFrame(() => {
      scrollContainer.scrollLeft = targetLeft;
    });

    return () => window.cancelAnimationFrame(frame);
  }, [range.days.length, range.start, range.todayIndex]);

  useEffect(() => {
    document.body.classList.toggle("gantt-fullscreen-active", fullscreen);
    document.documentElement.classList.toggle("gantt-fullscreen-active", fullscreen);
    if (!fullscreen) {
      setFullscreenEvent(null);
    }
    return () => {
      document.body.classList.remove("gantt-fullscreen-active");
      document.documentElement.classList.remove("gantt-fullscreen-active");
    };
  }, [fullscreen]);

  useEffect(() => {
    if (!fullscreenEvent) return;
    setFullscreenEvent(events.find((event) => event.id === fullscreenEvent.id) ?? null);
  }, [events, fullscreenEvent?.id]);

  useEffect(() => {
    const onFullscreenChange = () => {
      const active = document.fullscreenElement === panelRef.current;
      setFullscreen(active);
      if (!active) {
        setFullscreenEvent(null);
        void unlockOrientation();
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const toggleFullscreen = async () => {
    const panel = panelRef.current;
    if (!panel) return;
    try {
      if (Capacitor.isNativePlatform()) {
        if (fullscreen) {
          await unlockOrientation();
          setFullscreen(false);
        } else {
          await lockLandscapeOrientation();
          setFullscreen(true);
        }
        return;
      }
      if (document.fullscreenElement === panel) {
        await document.exitFullscreen();
        await unlockOrientation();
      } else {
        await panel.requestFullscreen();
        await lockLandscapeOrientation();
      }
    } catch {
      setFullscreen((current) => !current);
    }
  };

  const openEvent = (event: EventItem) => {
    if (fullscreen) {
      setFullscreenEvent(event);
      return;
    }
    onSelect(event);
  };

  const closeFullscreenEditor = () => {
    setFullscreenEvent(null);
  };

  return (
    <section className={fullscreen ? "timeline-panel glass gantt-fullscreen" : "timeline-panel glass"} ref={panelRef}>
      <div className="toolbar gantt-toolbar">
        <div className="toolbar-title">
          <button className="icon-button" title="返回事件日历" onClick={onBackToCalendar}>
            <ArrowLeft size={18} />
          </button>
          <ChartNoAxesGantt size={18} />
          <span>按标签和状态查看事件跨度</span>
        </div>
        <div className="gantt-controls">
          <AppleSelect
            value={tagFilter}
            options={buildTagPickerOptions(tags, tagMap, "全部标签")}
            onChange={setTagFilter}
            title="按标签筛选"
            ariaLabel="按标签筛选"
            compact
          />
          <AppleSelect
            value={statusFilter}
            options={filterStatusPickerOptions}
            onChange={(next) => setStatusFilter(next as StatusFilter)}
            title="按状态筛选"
            ariaLabel="按状态筛选"
            compact
          />
        </div>
        <button className="secondary-button gantt-fullscreen-button" onClick={() => void toggleFullscreen()}>
          <Expand size={18} />
          {fullscreen ? "退出全屏" : "全屏横屏"}
        </button>
      </div>
      <div className={fullscreenEvent ? "gantt-fullscreen-layout has-editor" : "gantt-fullscreen-layout"}>
        <div className="timeline-scroll" ref={timelineScrollRef}>
          <div className="timeline-grid" style={{ "--days": range.days.length, "--rows": filtered.length } as React.CSSProperties}>
            <div className="timeline-head sticky-left">事件</div>
            {range.days.map((day, dayIndex) => {
              const isToday = isSameDay(day, range.today);
              return (
                <div
                  className={`timeline-head day${isToday ? " is-today" : ""}`}
                  key={day.toISOString()}
                  style={{ gridColumn: dayIndex + 2, gridRow: 1 }}
                >
                  {isToday ? (
                    <span className="timeline-today-label">
                      <strong>今天</strong>
                      <span>{formatTimelineDay(day)}</span>
                    </span>
                  ) : formatTimelineDay(day)}
                </div>
              );
            })}
            {filtered.flatMap((event, index) => {
              const tag = event.tag_id ? tagMap.get(event.tag_id) : null;
              const position = eventPosition(event, range.start, range.days.length);
              const row = index + 2;
              const selected = fullscreenEvent?.id === event.id;
              const cells = range.days.map((day, dayIndex) => (
                <div
                  className={`timeline-cell${isSameDay(day, range.today) ? " is-today" : ""}`}
                  key={`${event.id}-${day.toISOString()}`}
                  style={{ gridColumn: dayIndex + 2, gridRow: row }}
                />
              ));
              const bar = position ? (
                <button
                  key={`${event.id}-bar`}
                  className={selected ? "timeline-bar selected" : "timeline-bar"}
                  style={{
                    gridColumn: `${position.start + 2} / span ${position.span}`,
                    gridRow: row,
                    background: tag?.color ?? "#6E7BFF",
                  }}
                  onClick={() => openEvent(event)}
                  title={event.title}
                >
                  <span className="timeline-event-title">
                    <ImageSourceBadge event={event} />
                    <span className="timeline-event-text">{event.title}</span>
                  </span>
                  <small>{formatRemaining(event)}</small>
                </button>
              ) : null;
              return [
                <button
                  className={selected ? "timeline-row-label selected" : "timeline-row-label"}
                  key={`${event.id}-label`}
                  style={{ gridColumn: 1, gridRow: row }}
                  onClick={() => openEvent(event)}
                >
                  <span className="tag-dot" style={{ background: tag?.color ?? "#8f98a8" }} />
                  <span className="timeline-event-title">
                    <ImageSourceBadge event={event} />
                    <span className="timeline-event-text">{event.title}</span>
                  </span>
                  <small>{tag ? formatTagName(tag, tagMap) : "未分类"}</small>
                </button>,
                ...cells,
                bar,
              ];
            })}
            {!filtered.length && (
              <div
                className="empty-state timeline-empty"
                style={{ gridColumn: `1 / span ${Math.max(2, range.days.length + 1)}`, gridRow: 2 }}
              >
                <CalendarDays size={36} />
                <p>暂无事件，创建事件后会在这里显示跨度。</p>
              </div>
            )}
          </div>
        </div>
        {fullscreen && fullscreenEvent && (
          <EventDrawer
            event={fullscreenEvent}
            tags={tags}
            tagMap={tagMap}
            onClose={closeFullscreenEditor}
            onEventChanged={(updatedEvent) => {
              onEventChanged(updatedEvent);
              setFullscreenEvent(updatedEvent);
            }}
            variant="gantt-fullscreen"
          />
        )}
      </div>
    </section>
  );
}

function ModelsView({
  models,
  refresh,
  requestConfirm,
  embedded = false,
}: {
  models: ModelProfile[];
  refresh: () => Promise<void>;
  requestConfirm?: (action: ConfirmAction) => void;
  embedded?: boolean;
}) {
  const defaultModel = useMemo(() => resolveDefaultModel(models), [models]);
  const [draft, setDraft] = useState<ModelDraft>(() => modelDraftFromPreset(MODEL_PRESETS[0]));
  const [editingModel, setEditingModel] = useState<ModelProfile | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const deleteModel = (model: ModelProfile) => {
    if (model.is_system) return;
    const execute = async () => {
      try {
        await api.deleteModel(model.id);
        setEditorOpen(false);
        setEditingModel(null);
        setMessage(`已删除模型「${model.name}」`);
        await refresh();
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "删除模型失败");
        throw err;
      }
    };
    if (requestConfirm) {
      requestConfirm({
        title: "删除自定义模型",
        body: `确认删除模型「${model.name}」吗？删除后无法恢复。`,
        confirmText: "删除模型",
        tone: "danger",
        onConfirm: execute,
      });
    } else {
      void execute();
    }
  };

  const openCreate = () => {
    setDraft(modelDraftFromPreset(MODEL_PRESETS[0]));
    setEditingModel(null);
    setMessage(null);
    setEditorOpen(true);
  };

  const openEdit = (model: ModelProfile) => {
    if (model.is_system) return;
    setDraft(modelDraftFromProfile(model));
    setEditingModel(model);
    setMessage(null);
    setEditorOpen(true);
  };

  const saveModel = async () => {
    setMessage(null);
    setSaving(true);
    const isDefault = Boolean(editingModel?.is_default || !models.length || draft.isDefault);
    const payload: Record<string, unknown> = {
      name: draft.name.trim(),
      provider: draft.provider.trim(),
      base_url: draft.baseUrl.trim(),
      model_id: draft.modelId.trim(),
      supports_text: true,
      supports_vision: draft.supportsVision,
      supports_audio: draft.supportsAudio,
      supports_json: draft.supportsJson,
      use_ocr: draft.useOcr,
      use_asr: draft.useAsr,
      is_default: isDefault,
      timeout_seconds: draft.timeoutSeconds,
      temperature: draft.temperature,
    };
    if (!editingModel || draft.apiKey.trim()) {
      payload.api_key = draft.apiKey.trim();
    }
    try {
      if (editingModel) {
        await api.updateModel(editingModel.id, payload);
      } else {
        await api.createModel(payload);
      }
      await refresh();
      setEditorOpen(false);
      setDraft((current) => ({ ...current, apiKey: "" }));
      setMessage(editingModel ? `${draft.name} 配置已更新` : `${draft.name} 已添加`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "模型保存失败");
    } finally {
      setSaving(false);
    }
  };

  const setDefault = async (model: ModelProfile) => {
    setMessage(null);
    try {
      await api.updateModel(model.id, { is_default: true });
      await refresh();
      setMessage(`${model.name} 已设为默认模型`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "默认模型设置失败");
    }
  };

  const test = async (model = defaultModel) => {
    if (!model) return;
    setTesting(true);
    setTestingId(model.id);
    setMessage(null);
    try {
      const response = await api.testModel(model.id);
      setMessage(response.warnings.length ? response.warnings.join("；") : `${model.name} 连接测试完成`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "测试失败");
    } finally {
      setTesting(false);
      setTestingId(null);
    }
  };

  return (
    <section className={embedded ? "models-panel embedded-panel" : "models-panel glass"}>
      <div className="model-toolbar">
        {!embedded ? (
          <div>
            <p className="eyebrow">Model Providers</p>
            <h2>模型配置</h2>
          </div>
        ) : (
          <div className="apple-model-embedded-lead">
            <span>当前默认：{defaultModel?.name ?? "未配置"}</span>
          </div>
        )}
        <div className="model-toolbar-actions">
          <button className="secondary-button" onClick={() => void test()} disabled={testing || !defaultModel}>
            {testing && testingId === defaultModel?.id ? <Loader2 className="spin" size={18} /> : <BrainCircuit size={18} />}
            测试默认
          </button>
          <button className="model-add-button" title="新建模型" onClick={openCreate}>
            <Plus size={20} />
          </button>
        </div>
      </div>

      {message && !editorOpen && <p className="inline-message model-message">{message}</p>}

      <div className="model-provider-list">
        {models.length === 0 && (
          <div className="empty-state model-empty">
            <BrainCircuit size={34} />
            <strong>还没有模型配置</strong>
            <span>点击右上角加号添加 DeepSeek 或自定义兼容模型。</span>
          </div>
        )}
        {models.map((model) => (
          <article
            className={[
              "model-provider-card",
              model.is_default ? "active" : "",
              model.is_system ? "system-model-card" : "",
            ].filter(Boolean).join(" ")}
            key={model.id}
            onClick={() => openEdit(model)}
          >
            <span
              className="provider-avatar"
              style={{ "--provider-color": providerColor(model.provider) } as React.CSSProperties}
            >
              {providerInitial(model)}
            </span>
            <div className="provider-main">
              <div className="provider-title-line">
                <strong>{model.name}</strong>
                {model.is_system && <span className="status-chip ok">限时免费</span>}
                {model.is_default && <span className="status-chip ok">默认</span>}
                {!model.api_key_configured && !model.is_system && <span className="status-chip warn">未配置 Key</span>}
              </div>
              <span className="provider-url">{model.base_url}</span>
              <span className="provider-model-id">{model.model_id}</span>
              <div className="model-flags">
                <span className={model.supports_vision ? "status-chip ok" : "status-chip"}>
                  {model.supports_vision ? "支持图片" : "文本模型"}
                </span>
                <span className={model.use_ocr ? "status-chip warn" : "status-chip ok"}>
                  {model.use_ocr ? "OCR 脚本" : "模型直读图片"}
                </span>
                <span className={model.supports_audio ? "status-chip ok" : "status-chip"}>
                  {model.supports_audio ? "支持音频" : "无原生音频"}
                </span>
                <span className={model.use_asr ? "status-chip warn" : "status-chip ok"}>
                  {model.use_asr ? "ASR 脚本" : "模型直读音频"}
                </span>
                <span className={model.supports_json ? "status-chip ok" : "status-chip warn"}>
                  {model.supports_json ? "JSON" : "JSON 修复"}
                </span>
              </div>
            </div>
            <div className="provider-actions">
              {model.is_system ? (
                <span className="status-chip system-chip">系统提供</span>
              ) : (
                <>
                  <button
                    className="mini-button"
                    title="编辑模型"
                    onClick={(event) => {
                      event.stopPropagation();
                      openEdit(model);
                    }}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    className="mini-button danger"
                    title="删除模型"
                    onClick={(event) => {
                      event.stopPropagation();
                      deleteModel(model);
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </>
              )}
              {!model.is_default && (
                <button
                  className="secondary-button"
                  onClick={(event) => {
                    event.stopPropagation();
                    void setDefault(model);
                  }}
                >
                  设为默认
                </button>
              )}
              <button
                className="secondary-button"
                onClick={(event) => {
                  event.stopPropagation();
                  void test(model);
                }}
                disabled={testing}
              >
                {testing && testingId === model.id ? <Loader2 className="spin" size={16} /> : <BrainCircuit size={16} />}
                测试
              </button>
            </div>
          </article>
        ))}
      </div>

      {editorOpen && (
        <ModelEditorModal
          draft={draft}
          editingModel={editingModel}
          modelsCount={models.length}
          saving={saving}
          testing={testing}
          testingId={testingId}
          message={message}
          onDraftChange={setDraft}
          onClose={() => setEditorOpen(false)}
          onSave={() => void saveModel()}
          onTest={() => editingModel && void test(editingModel)}
          onDelete={editingModel && !editingModel.is_system ? () => deleteModel(editingModel) : undefined}
        />
      )}
    </section>
  );
}

function ModelEditorModal({
  draft,
  editingModel,
  modelsCount,
  saving,
  testing,
  testingId,
  message,
  onDraftChange,
  onClose,
  onSave,
  onTest,
  onDelete,
}: {
  draft: ModelDraft;
  editingModel: ModelProfile | null;
  modelsCount: number;
  saving: boolean;
  testing: boolean;
  testingId: string | null;
  message: string | null;
  onDraftChange: (draft: ModelDraft) => void;
  onClose: () => void;
  onSave: () => void;
  onTest: () => void;
  onDelete?: () => void;
}) {
  const isEditing = Boolean(editingModel);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const defaultLocked = Boolean(editingModel?.is_default || (!isEditing && modelsCount === 0));
  const canSave = Boolean(draft.name.trim() && draft.provider.trim() && draft.baseUrl.trim() && draft.modelId.trim());

  useEffect(() => {
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener(appBackEventName, onBack, true);
    return () => window.removeEventListener(appBackEventName, onBack, true);
  }, [onClose]);

  return createPortal(
    <div className="modal-layer app-modal-sheet-layer" onMouseDown={onClose}>
      <div className="create-modal model-editor-modal app-modal-sheet" onMouseDown={(event) => event.stopPropagation()}>
        <button className="drawer-close" onClick={onClose}>×</button>
        <div className="panel-heading model-editor-heading">
          <div>
            <p className="eyebrow">{isEditing ? "Edit Provider" : "New Provider"}</p>
            <h2>{isEditing ? "编辑模型配置" : "新建模型"}</h2>
          </div>
          <span className="status-chip ok">OpenAI-compatible</span>
        </div>

        <div className="model-editor-body">
          <div className="preset-grid model-preset-grid">
            {MODEL_PRESETS.map((preset) => (
              <button
                key={preset.provider}
                className={draft.provider === preset.provider ? "preset-card active" : "preset-card"}
                onClick={() => onDraftChange({ ...modelDraftFromPreset(preset), isDefault: draft.isDefault })}
              >
                <strong>{preset.name}</strong>
                <span>{preset.modelId}</span>
              </button>
            ))}
          </div>
          <div className="settings-grid model-settings-grid">
            <label>
              模型显示名称
              <input value={draft.name} onChange={(event) => onDraftChange({ ...draft, name: event.target.value })} />
            </label>
            <label>
              Model ID
              <input value={draft.modelId} onChange={(event) => onDraftChange({ ...draft, modelId: event.target.value })} />
            </label>
            <label className="wide">
              API Key
              <input
                type="password"
                placeholder={isEditing ? "留空则保持原密钥" : "sk-..."}
                value={draft.apiKey}
                onChange={(event) => onDraftChange({ ...draft, apiKey: event.target.value })}
              />
            </label>
            <label className="model-default-check wide">
              <input
                type="checkbox"
                checked={defaultLocked || draft.isDefault}
                disabled={defaultLocked}
                onChange={(event) => onDraftChange({ ...draft, isDefault: event.target.checked })}
              />
              <span>设为默认模型</span>
            </label>
          </div>
          <button
            type="button"
            className="secondary-button"
            style={{ width: "100%", justifyContent: "space-between", marginTop: 8 }}
            onClick={() => setShowAdvanced((value) => !value)}
          >
            <span>高级参数与能力开关（Base URL / 超时 / OCR·ASR）</span>
            <span>{showAdvanced ? "收起" : "展开"}</span>
          </button>
          {showAdvanced && (
            <>
              <div className="settings-grid model-settings-grid" style={{ marginTop: 10 }}>
                <label>
                  Provider ID
                  <input value={draft.provider} onChange={(event) => onDraftChange({ ...draft, provider: event.target.value })} />
                </label>
                <label>
                  超时秒数
                  <input type="number" min={5} max={180} value={draft.timeoutSeconds} onChange={(event) => onDraftChange({ ...draft, timeoutSeconds: Number(event.target.value) })} />
                </label>
                <label className="wide">
                  Base URL
                  <input value={draft.baseUrl} onChange={(event) => onDraftChange({ ...draft, baseUrl: event.target.value })} />
                </label>
                <label>
                  Temperature
                  <input type="number" min={0} max={2} step={0.1} value={draft.temperature} onChange={(event) => onDraftChange({ ...draft, temperature: Number(event.target.value) })} />
                </label>
              </div>
              <div className="capability-matrix">
                <CapabilityToggle
                  icon={Eye}
                  label="原生图片能力"
                  enabled={draft.supportsVision}
                  fallback="关闭时自动使用 OCR 提取文字"
                  onClick={() => onDraftChange({ ...draft, supportsVision: !draft.supportsVision, useOcr: draft.supportsVision ? true : draft.useOcr })}
                />
                <CapabilityToggle
                  icon={FileText}
                  label="OCR 脚本"
                  enabled={draft.useOcr}
                  enabledText="服务端先提取图片文字"
                  fallback="原图直接发送给模型"
                  disabled={!draft.supportsVision}
                  onClick={() => onDraftChange({ ...draft, useOcr: !draft.useOcr })}
                />
                <CapabilityToggle
                  icon={Volume2}
                  label="原生音频能力"
                  enabled={draft.supportsAudio}
                  fallback="关闭时自动使用 ASR 转写语音"
                  onClick={() => onDraftChange({ ...draft, supportsAudio: !draft.supportsAudio, useAsr: draft.supportsAudio ? true : draft.useAsr })}
                />
                <CapabilityToggle
                  icon={Mic}
                  label="ASR 脚本"
                  enabled={draft.useAsr}
                  enabledText="服务端先转写语音"
                  fallback="音频直接发送给模型"
                  disabled={!draft.supportsAudio}
                  onClick={() => onDraftChange({ ...draft, useAsr: !draft.useAsr })}
                />
                <CapabilityToggle icon={FileText} label="JSON Output" enabled={draft.supportsJson} fallback="关闭后使用本地 JSON 修复器" onClick={() => onDraftChange({ ...draft, supportsJson: !draft.supportsJson })} />
              </div>
            </>
          )}
          {message && <p className="inline-message model-editor-message">{message}</p>}
        </div>

        <div className="modal-actions">
          {onDelete && (
            <button className="secondary-button danger" onClick={onDelete} disabled={saving || testing}>
              <Trash2 size={16} />
              删除
            </button>
          )}
          {isEditing && (
            <button className="secondary-button" onClick={onTest} disabled={testing}>
              {testing && testingId === editingModel?.id ? <Loader2 className="spin" size={18} /> : <BrainCircuit size={18} />}
              测试连接
            </button>
          )}
          <button className="secondary-button" onClick={onClose}>
            取消
          </button>
          <button className="primary-button" onClick={onSave} disabled={!canSave || saving}>
            {saving ? <Loader2 className="spin" size={18} /> : <KeyRound size={18} />}
            {isEditing ? "保存配置" : "添加模型"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

type ModelDraft = {
  name: string;
  provider: string;
  baseUrl: string;
  modelId: string;
  apiKey: string;
  supportsVision: boolean;
  supportsAudio: boolean;
  supportsJson: boolean;
  useOcr: boolean;
  useAsr: boolean;
  isDefault: boolean;
  timeoutSeconds: number;
  temperature: number;
};

const MODEL_PRESETS = [
  { name: "DeepSeek", provider: "deepseek", baseUrl: "https://api.deepseek.com", modelId: "deepseek-v4-flash", supportsVision: true, supportsAudio: false },
  { name: "Kimi", provider: "moonshot", baseUrl: "https://api.moonshot.cn/v1", modelId: "kimi-k2.6", supportsVision: false, supportsAudio: false },
  { name: "自定义", provider: "custom", baseUrl: "https://example.com/v1", modelId: "your-model-id", supportsVision: false, supportsAudio: false },
] as const;

function modelDraftFromPreset(preset: (typeof MODEL_PRESETS)[number]): ModelDraft {
  return {
    name: preset.name,
    provider: preset.provider,
    baseUrl: preset.baseUrl,
    modelId: preset.modelId,
    apiKey: "",
    supportsVision: preset.supportsVision,
    supportsAudio: preset.supportsAudio,
    supportsJson: true,
    useOcr: !preset.supportsVision,
    useAsr: true,
    isDefault: true,
    timeoutSeconds: 60,
    temperature: 0.1,
  };
}

function modelDraftFromProfile(model: ModelProfile): ModelDraft {
  return {
    name: model.name,
    provider: model.provider,
    baseUrl: model.base_url,
    modelId: model.model_id,
    apiKey: "",
    supportsVision: model.supports_vision,
    supportsAudio: model.supports_audio,
    supportsJson: model.supports_json,
    useOcr: model.use_ocr,
    useAsr: model.use_asr,
    isDefault: model.is_default,
    timeoutSeconds: model.timeout_seconds,
    temperature: model.temperature,
  };
}

function providerInitial(model: ModelProfile) {
  const source = (model.name || model.provider || "AI").trim();
  return source.slice(0, 2).toUpperCase();
}

function providerColor(provider: string) {
  const colors: Record<string, string> = {
    deepseek: "#4f6df5",
    openai: "#111827",
    openrouter: "#2f80ed",
    siliconflow: "#0f8f78",
    moonshot: "#7c5cff",
    custom: "#d97706",
  };
  return colors[provider.toLowerCase()] ?? "#6f6f6f";
}

function CapabilityToggle({
  icon: Icon,
  label,
  enabled,
  enabledText = "调用模型原生能力",
  fallback,
  disabled = false,
  onClick,
}: {
  icon: ComponentType<{ size?: number }>;
  label: string;
  enabled: boolean;
  enabledText?: string;
  fallback: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button className={enabled ? "capability-toggle enabled" : "capability-toggle"} onClick={onClick} disabled={disabled}>
      <Icon size={18} />
      <span>{label}</span>
      <small>{enabled ? enabledText : fallback}</small>
      {enabled ? <Check size={16} /> : <EyeOff size={16} />}
    </button>
  );
}

function EventDrawer({
  event: incomingEvent,
  tags,
  tagMap,
  onClose,
  onEventChanged,
  onEventRemoved,
  onAskAi,
  variant = "drawer",
}: {
  event: EventItem;
  tags: Tag[];
  tagMap: Map<string, Tag>;
  onClose: () => void;
  onEventChanged: (event: EventItem) => void;
  onEventRemoved?: (eventId: string) => void;
  onAskAi?: () => void;
  variant?: "drawer" | "gantt-fullscreen";
}) {
  const event = useMemo(() => normalizeEventItem(incomingEvent), [incomingEvent]);
  const [title, setTitle] = useState(event.title);
  const [deadline, setDeadline] = useState(event.deadline_at);
  const [location, setLocation] = useState(event.location ?? "");
  const currentTag = event.tag_id ? tagMap.get(event.tag_id) : null;
  const currentTagIsSelectable = Boolean(currentTag && !currentTag.deleted_at);
  const [tagId, setTagId] = useState(currentTagIsSelectable ? event.tag_id ?? "" : "");
  const [tagTouched, setTagTouched] = useState(false);
  const [status, setStatus] = useState<EventItem["status"]>(event.status);
  const [priority, setPriority] = useState<EventItem["priority"]>(event.priority);
  const [reminderEnabled, setReminderEnabled] = useState(Boolean(event.reminder_enabled));
  const [reminderAt, setReminderAt] = useState(event.reminder_at ?? "");
  const [notes, setNotes] = useState(event.notes ?? "");
  const [noteImages, setNoteImages] = useState<string[]>(event.note_images ?? []);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [source, setSource] = useState<Source | null>(null);
  const [sourceImageUrl, setSourceImageUrl] = useState<string | null>(null);
  const [imagePreviewOpen, setImagePreviewOpen] = useState(false);
  const [dialog, setDialog] = useState<AppDialogRequest | null>(null);
  const [drawerAction, setDrawerAction] = useState<"complete" | "delete" | null>(null);
  const [editing, setEditing] = useState(variant === "gantt-fullscreen");
  const selectedTag = tagId ? tagMap.get(tagId) : null;

  useEffect(() => {
    setEditing(variant === "gantt-fullscreen");
  }, [event.id, variant]);

  useEffect(() => {
    const nextTag = event.tag_id ? tagMap.get(event.tag_id) : null;
    setTitle(event.title);
    setDeadline(event.deadline_at);
    setLocation(event.location ?? "");
    setTagId(nextTag && !nextTag.deleted_at ? event.tag_id ?? "" : "");
    setTagTouched(false);
    setStatus(event.status);
    setPriority(event.priority);
    setReminderEnabled(Boolean(event.reminder_enabled));
    setReminderAt(event.reminder_at ?? "");
    setNotes(event.notes ?? "");
    setNoteImages(event.note_images ?? []);
    setMessage(null);
  }, [event.id, event.title, event.deadline_at, event.location, event.issued_at, event.tag_id, event.status, event.priority, event.reminder_enabled, event.reminder_at, event.notes, event.note_images, tagMap]);

  const reminderIsPast = useMemo(() => {
    if (!reminderEnabled) return false;
    const target = reminderAt.trim() ? new Date(reminderAt) : new Date(deadline);
    return Number.isFinite(target.getTime()) && target.getTime() <= Date.now();
  }, [deadline, reminderAt, reminderEnabled]);

  useEffect(() => {
    const onBack = (backEvent: Event) => {
      if (imagePreviewOpen) {
        backEvent.preventDefault();
        backEvent.stopImmediatePropagation();
        setImagePreviewOpen(false);
        return;
      }
      if (editing && variant !== "gantt-fullscreen") {
        backEvent.preventDefault();
        backEvent.stopImmediatePropagation();
        setTitle(event.title);
        setDeadline(event.deadline_at);
        setLocation(event.location ?? "");
        setStatus(event.status);
        setPriority(event.priority);
        setReminderEnabled(Boolean(event.reminder_enabled));
        setReminderAt(event.reminder_at ?? "");
        setNotes(event.notes ?? "");
        setNoteImages(event.note_images ?? []);
        setEditing(false);
        return;
      }
      backEvent.preventDefault();
      backEvent.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener(appBackEventName, onBack, true);
    return () => window.removeEventListener(appBackEventName, onBack, true);
  }, [onClose, editing, variant, imagePreviewOpen, event]);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setSource(null);
    setSourceImageUrl(null);
    setImagePreviewOpen(false);
    if (!event.source_id) return undefined;

    const loadSource = async () => {
      try {
        const nextSource = await api.source(event.source_id as string);
        if (cancelled) return;
        setSource(nextSource);
        if (nextSource.type === "image") {
          const blob = await loadSourceImageBlob(nextSource.id);
          if (cancelled) return;
          objectUrl = URL.createObjectURL(blob);
          setSourceImageUrl(objectUrl);
        }
      } catch {
        if (!cancelled) {
          setSource(null);
          setSourceImageUrl(null);
        }
      }
    };

    void loadSource();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [event.source_id]);

  const save = async () => {
    if (saving || drawerAction) return;
    if (!title.trim()) {
      setMessage("请填写事件名称");
      return;
    }
    const deadlineDate = new Date(deadline);
    if (!Number.isFinite(deadlineDate.getTime())) {
      setMessage("请填写有效的截止时间");
      return;
    }
    let reminderIso: string | null = null;
    if (reminderEnabled && reminderAt.trim()) {
      const reminderDate = new Date(reminderAt);
      if (!Number.isFinite(reminderDate.getTime())) {
        setMessage("请填写有效的提醒时间");
        return;
      }
      if (reminderDate.getTime() > deadlineDate.getTime()) {
        setMessage("提醒时间不能晚于事件截止时间");
        return;
      }
      reminderIso = reminderDate.toISOString();
    }
    const payload: Record<string, unknown> = {
      title: title.trim(),
      deadline_at: deadlineDate.toISOString(),
      start_at: deadlineDate.toISOString(),
      location: location.trim() || null,
      reminder_enabled: reminderEnabled,
      reminder_at: reminderEnabled ? reminderIso : null,
      status,
      priority,
      notes,
      note_images: noteImages,
    };
    if (tagTouched) {
      payload.tag_id = tagId || null;
    }
    setSaving(true);
    setMessage(null);
    try {
      const updatedEvent = await api.updateEvent(event.id, payload);
      saveLocalEventReminder(event.id, reminderEnabled, reminderEnabled ? reminderIso : null);
      onEventChanged(
        hydrateEventReminder({
          ...updatedEvent,
          reminder_enabled: reminderEnabled,
          reminder_at: reminderEnabled ? reminderIso : null,
        }),
      );
      if (variant === "gantt-fullscreen") onClose();
      else setEditing(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  const removeEvent = () => {
    setDialog({
      title: "删除事件",
      message: `确认删除「${event.title}」吗？事件会进入回收站。`,
      confirmLabel: "移入回收站",
      tone: "danger",
      onConfirm: async () => {
        setDrawerAction("delete");
        setMessage(null);
        try {
          await Promise.all([
            api.deleteEventConfirmed(event.id),
            new Promise((resolve) => window.setTimeout(resolve, 300)),
          ]);
          if (onEventRemoved) onEventRemoved(event.id);
          else onEventChanged({ ...event, status: "trashed", updated_at: new Date().toISOString() });
          onClose();
        } catch (error) {
          setMessage(error instanceof Error ? error.message : "事件删除失败");
          throw error;
        } finally {
          setDrawerAction(null);
        }
      },
    });
  };

  const toggleCompleted = async () => {
    if (drawerAction || saving) return;
    const completedNow = status === "done" || status === "archived";
    const nextStatus: EventItem["status"] = completedNow ? "in_progress" : "done";
    setDrawerAction("complete");
    setMessage(null);
    try {
      const [updated] = await Promise.all([
        api.updateEventConfirmed(event.id, { status: nextStatus }),
        new Promise((resolve) => window.setTimeout(resolve, 300)),
      ]);
      onEventChanged(hydrateEventReminder({
        ...updated,
        status: nextStatus,
        reminder_enabled: Boolean(event.reminder_enabled),
        reminder_at: event.reminder_at ?? null,
      }));
      setStatus(nextStatus);
      onClose();
    } catch (error) {
      setStatus(event.status);
      setMessage(error instanceof Error ? error.message : "更新事件状态失败");
    } finally {
      setDrawerAction(null);
    }
  };

  const isDone = status === "done" || status === "archived";
  const statusText = statusLabel[event.status] ?? statusLabel[isDone ? "done" : "in_progress"] ?? event.status;
  const reminderText = reminderEnabled
    ? (reminderAt.trim() ? formatDateTime(reminderAt) : "按截止时间提醒")
    : "已关闭提醒";
  const priorityText: Record<string, string> = { normal: "普通", high: "高", urgent: "紧急", low: "低" };

  return (
    <aside className={variant === "gantt-fullscreen" ? "drawer glass gantt-fullscreen-editor" : "drawer glass event-drawer-sheet"} onClick={(clickEvent) => clickEvent.stopPropagation()}>
      <div className="drawer-header event-drawer-compact-header">
        <button className="drawer-close" onClick={onClose} aria-label="关闭详情">×</button>
        <p className="eyebrow">{editing ? "编辑事件" : "事件详情"}</p>
        <h2><ImageSourceBadge event={event} />{event.title}</h2>
        <div className="event-drawer-meta-badges">
          <UrgencyBadge level={event.urgency_level} />
          <span className={`apple-mini-pill ${isDone ? "ok" : ""}`}>{statusText}</span>
        </div>
      </div>

      {!editing ? (
        <>
          <div className="drawer-body event-readonly-body">
            {message && <p className="warning-line">{message}</p>}
            <div className="event-summary-list">
              <div className="event-summary-row">
                <span>截止时间</span>
                <strong>{formatDateTime(deadline || event.deadline_at)}</strong>
              </div>
              <div className="event-summary-row">
                <span>提醒</span>
                <strong className={reminderEnabled ? "is-reminder-on" : ""}>{reminderText}</strong>
              </div>
              <div className="event-summary-row">
                <span>标签</span>
                <strong>
                  <i className="tag-dot" style={{ background: selectedTag?.color ?? "#8e8e93" }} />
                  {selectedTag ? formatTagName(selectedTag, tagMap) : "未分类"}
                </strong>
              </div>
              {location.trim() && (
                <div className="event-summary-row">
                  <span>地点</span>
                  <strong>{location}</strong>
                </div>
              )}
              <div className="event-summary-row">
                <span>优先级</span>
                <strong>{priorityText[priority] ?? "普通"}</strong>
              </div>
            </div>

            {(notes.trim() || noteImages.length > 0) && (
              <div className="event-summary-notes">
                <span>备注</span>
                {notes.trim() && <p>{notes}</p>}
                {noteImages.length > 0 && (
                  <div className="event-summary-images">
                    {noteImages.map((img, idx) => (
                      <img key={`${img}-${idx}`} src={img.startsWith("http") || img.startsWith("data:") ? img : `${API_BASE}${img}`} alt="备注图片" />
                    ))}
                  </div>
                )}
              </div>
            )}

            {onAskAi && (
              <button type="button" className="event-ask-ai-link" onClick={onAskAi}>
                <Sparkles size={14} /> 让 AI 帮我处理这件事
              </button>
            )}

            {(event.source_quote || source?.content_text || sourceImageUrl) && (
              <details className="source-box event-source-collapsible">
                <summary>来源证据</summary>
                {sourceImageUrl && (
                  <button className="source-image-button" type="button" onClick={() => setImagePreviewOpen(true)} title="放大查看来源图片">
                    <img className="source-image-preview" src={sourceImageUrl} alt="来源图片" />
                  </button>
                )}
                <p>{event.source_quote || source?.content_text || "暂无证据片段"}</p>
              </details>
            )}
          </div>
          <div className="drawer-footer event-readonly-footer">
            <button
              className="drawer-text-danger-btn"
              disabled={Boolean(drawerAction)}
              onClick={() => void removeEvent()}
              aria-label="删除事件"
            >
              {drawerAction === "delete" ? <Loader2 className="spin" size={16} /> : <Trash2 size={16} />}
              <span>删除</span>
            </button>
            <button type="button" className="secondary-button" onClick={() => setEditing(true)}>
              <Pencil size={15} /> 编辑
            </button>
            <button
              className={`primary-button drawer-complete-button${drawerAction === "complete" ? " is-optimistic-checked" : ""}`}
              disabled={Boolean(drawerAction)}
              onClick={() => void toggleCompleted()}
            >
              {drawerAction === "complete" ? <Check size={17} className="apple-optimistic-check" /> : <Check size={17} />}
              {drawerAction === "complete" ? "已完成" : isDone ? "取消完成" : "标记完成"}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="drawer-body">
            <label>
              事件名称
              <input value={title} onChange={(change) => setTitle(change.target.value)} />
            </label>
            {message && <p className="warning-line">{message}</p>}
            <div className="apple-form-field">
              <span className="apple-form-field-label">截止时间</span>
              <AppleDateTimePicker
                value={deadline}
                onChange={setDeadline}
                title="选择截止时间"
                ariaLabel="截止时间"
              />
            </div>
            <label>
              地点
              <input value={location} onChange={(change) => setLocation(change.target.value)} placeholder="可选" />
            </label>
            <div className="apple-form-field">
              <span className="apple-form-field-label">标签</span>
              <AppleSelect
                value={tagId}
                options={buildTagPickerOptions(tags, tagMap, "未分类")}
                onChange={(next) => {
                  setTagTouched(true);
                  setTagId(next);
                }}
                title="选择标签"
                ariaLabel="选择标签"
              />
            </div>
            <div className="apple-form-field">
              <span className="apple-form-field-label">状态</span>
              <AppleSegmentSelect
                value={status === "archived" ? "done" : status}
                options={editableStatusSegmentOptions}
                onChange={(next) => setStatus(next)}
                ariaLabel="选择状态"
              />
            </div>
            <div className="apple-form-field">
              <span className="apple-form-field-label">优先级</span>
              <AppleSegmentSelect
                value={priority}
                options={prioritySegmentOptions}
                onChange={(next) => setPriority(next)}
                ariaLabel="选择优先级"
              />
            </div>
            <div className="apple-event-reminder-box">
              <div className="apple-event-reminder-head">
                <div>
                  <strong>事件提醒</strong>
                  <small>{reminderEnabled ? "未指定时间则按截止时间提醒" : "已关闭，不会提醒"}</small>
                </div>
                <label className="apple-switch">
                  <input
                    type="checkbox"
                    checked={reminderEnabled}
                    onChange={(change) => {
                      const enabled = change.target.checked;
                      setReminderEnabled(enabled);
                      if (!enabled) setReminderAt("");
                    }}
                  />
                  <span />
                </label>
              </div>
              {reminderEnabled && (
                <div className="apple-event-reminder-time">
                  <div className="apple-reminder-picker-field">
                    <span>提醒时间（可选）</span>
                    <AppleDateTimePicker
                      value={reminderAt}
                      onChange={setReminderAt}
                      fallbackValue={deadline}
                      title="选择提醒时间"
                      ariaLabel="提醒时间（可选）"
                      placeholder="按截止时间"
                    />
                  </div>
                  {reminderAt && (
                    <button type="button" className="apple-reminder-clear-btn" onClick={() => setReminderAt("")}>
                      按截止时间
                    </button>
                  )}
                </div>
              )}
              {reminderEnabled && reminderIsPast && (
                <p className="apple-reminder-past-warn">当前提醒时间已早于现在，将不会触发响铃，请调整为未来时间。</p>
              )}
            </div>
            <div className="event-note-field">
              <label>
                备注
                <textarea className="small-textarea drawer-notes" value={notes} onChange={(change) => setNotes(change.target.value)} />
              </label>
              <EventNoteImageEditor images={noteImages} onChange={setNoteImages} />
            </div>
          </div>
          <div className="drawer-footer">
            {variant !== "gantt-fullscreen" && (
              <button
                type="button"
                className="secondary-button"
                disabled={saving}
                onClick={() => {
                  setTitle(event.title);
                  setDeadline(event.deadline_at);
                  setLocation(event.location ?? "");
                  setStatus(event.status);
                  setPriority(event.priority);
                  setReminderEnabled(Boolean(event.reminder_enabled));
                  setReminderAt(event.reminder_at ?? "");
                  setNotes(event.notes ?? "");
                  setNoteImages(event.note_images ?? []);
                  setEditing(false);
                }}
              >
                取消
              </button>
            )}
            <button className="primary-button" disabled={saving || Boolean(drawerAction)} onClick={() => void save()}>
              {saving ? <Loader2 className="spin" size={18} /> : <Check size={18} />}
              保存
            </button>
          </div>
        </>
      )}
      {sourceImageUrl && imagePreviewOpen && createPortal(
        <ImagePreviewModal imageUrl={sourceImageUrl} title={source?.original_name ?? event.title} onClose={() => setImagePreviewOpen(false)} />,
        document.body,
      )}
      <AppDialog request={dialog} onClose={() => setDialog(null)} backEventName={appBackEventName} />
    </aside>
  );
}

function ImagePreviewModal({ imageUrl, title, onClose }: { imageUrl: string; title: string; onClose: () => void }) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ distance: number; scale: number } | null>(null);
  const panRef = useRef<{ pointerId: number; startX: number; startY: number; offsetX: number; offsetY: number } | null>(null);
  const MIN_SCALE = 0.5;
  const MAX_SCALE = 5;

  const clampScale = (value: number) => Math.max(MIN_SCALE, Math.min(MAX_SCALE, value));
  const setZoom = (value: number) => {
    const next = clampScale(value);
    setScale(next);
    if (next <= 1) setOffset({ x: 0, y: 0 });
  };
  const resetView = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  useEffect(() => {
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener(appBackEventName, onBack, true);
    return () => window.removeEventListener(appBackEventName, onBack, true);
  }, [onClose]);

  useEffect(() => {
    resetView();
  }, [imageUrl]);

  const pointerDistance = () => {
    const values = Array.from(pointersRef.current.values());
    if (values.length < 2) return 0;
    return Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y);
  };

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (pointersRef.current.size === 2) {
      pinchRef.current = { distance: Math.max(1, pointerDistance()), scale };
      panRef.current = null;
      return;
    }
    if (pointersRef.current.size === 1 && scale > 1) {
      panRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        offsetX: offset.x,
        offsetY: offset.y,
      };
    }
  };

  const handleStagePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size >= 2 && pinchRef.current) {
      const distance = pointerDistance();
      if (distance > 0) setZoom(pinchRef.current.scale * (distance / pinchRef.current.distance));
      return;
    }
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId || scale <= 1) return;
    setOffset({
      x: pan.offsetX + event.clientX - pan.startX,
      y: pan.offsetY + event.clientY - pan.startY,
    });
  };

  const finishStagePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (panRef.current?.pointerId === event.pointerId) panRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleStageWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    setZoom(scale * (event.deltaY < 0 ? 1.16 : 1 / 1.16));
  };

  return (
    <div className="image-preview-layer" role="dialog" aria-modal="true">
      <button type="button" className="image-preview-backdrop" aria-label="关闭图片预览" onClick={onClose} />
      <div className="image-preview-shell" onClick={(event) => event.stopPropagation()}>
        <div className="image-preview-header">
          <strong>{title}</strong>
          <button className="drawer-close image-preview-close" onClick={onClose} aria-label="关闭图片预览">×</button>
        </div>
        <div
          className="image-preview-stage"
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={finishStagePointer}
          onPointerCancel={finishStagePointer}
          onWheel={handleStageWheel}
          onDoubleClick={() => (scale > 1 ? resetView() : setZoom(2))}
        >
          <img
            src={imageUrl}
            alt={title}
            draggable={false}
            style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})` }}
          />
          <button type="button" className="image-preview-stage-backdrop" aria-label="关闭图片预览" onClick={onClose} />
        </div>
        <div className="image-preview-toolbar" aria-label="图片缩放控制">
          <button type="button" disabled={scale <= MIN_SCALE} onClick={() => setZoom(scale / 1.25)} aria-label="缩小图片">−</button>
          <button type="button" className="image-preview-scale" disabled={scale === 1 && offset.x === 0 && offset.y === 0} onClick={resetView} title="恢复原始大小">
            {Math.round(scale * 100)}%
          </button>
          <button type="button" disabled={scale >= MAX_SCALE} onClick={() => setZoom(scale * 1.25)} aria-label="放大图片">+</button>
        </div>
      </div>
    </div>
  );
}

function EventNameModal({
  title,
  events,
  tagMap,
  onSelect,
  onAskButler,
  onClose,
}: {
  title: string;
  events: EventItem[];
  tagMap: Map<string, Tag>;
  onSelect: (event: EventItem) => void;
  onAskButler?: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener(appBackEventName, onBack, true);
    return () => window.removeEventListener(appBackEventName, onBack, true);
  }, [onClose]);

  return createPortal(
    <div className="soft-modal-layer app-modal-sheet-layer" role="dialog" aria-modal="true" onClick={onClose}>
      <section className="event-name-modal app-modal-sheet" onClick={(event) => event.stopPropagation()}>
        <div className="event-name-modal-head">
          <div>
            <span>{events.length} 个事件</span>
            <strong>{title}</strong>
          </div>
          <button className="drawer-close" onClick={onClose}>×</button>
        </div>
        <div className="event-name-list">
          {events.map((event) => {
            const tag = event.tag_id ? tagMap.get(event.tag_id) ?? null : null;
            const overdue = isEventOverdue(event);
            return (
              <button
                type="button"
                className="event-name-row is-clickable"
                key={event.id}
                onClick={() => onSelect(event)}
              >
                <span className="event-name-row-main">
                  <strong>{event.title}</strong>
                  <small className={overdue ? "is-overdue" : undefined}>
                    截止 {formatDateTime(event.deadline_at)} · {formatRemaining(event)}
                    {tag ? ` · ${formatTagName(tag, tagMap)}` : ""}
                  </small>
                </span>
                <ChevronRight size={16} />
              </button>
            );
          })}
          {!events.length && (
            <div className="empty-state compact-empty">
              <ListChecks size={28} />
              <p>暂无对应事件。</p>
            </div>
          )}
        </div>
        {onAskButler && events.length > 0 && (
          <div className="event-name-modal-foot">
            <button type="button" className="primary-button" style={{ width: "100%" }} onClick={onAskButler}>
              <Sparkles size={16} />
              <span>让事件管家帮我梳理安排</span>
            </button>
          </div>
        )}
      </section>
    </div>,
    document.body,
  );
}

function AlarmOverlay({
  overlay,
  settings,
  onClose,
}: {
  overlay: AlarmOverlayState;
  settings: AlarmSettings;
  onClose: () => void;
}) {
  useEffect(() => {
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener(appBackEventName, onBack, true);
    return () => window.removeEventListener(appBackEventName, onBack, true);
  }, [onClose]);

  useEffect(() => {
    if (!settings.vibration) return undefined;
    if (isAndroidBuild && Capacitor.isNativePlatform()) {
      void EventScheduleNative.startAlarmVibration().catch(() => undefined);
      const stopTimer = window.setTimeout(() => {
        void EventScheduleNative.stopAlarmVibration().catch(() => undefined);
      }, 60_000);
      return () => {
        window.clearTimeout(stopTimer);
        void EventScheduleNative.stopAlarmVibration().catch(() => undefined);
      };
    }
    if ("vibrate" in navigator) {
      const vibrate = navigator.vibrate as (pattern: number | number[]) => boolean;
      vibrate([420, 180, 420, 180, 720]);
      const stopTimer = window.setTimeout(() => {
        vibrate(0);
      }, 60_000);
      return () => {
        window.clearTimeout(stopTimer);
        vibrate(0);
      };
    }
    return undefined;
  }, [settings.vibration]);

  useEffect(() => {
    if (!settings.sound) return undefined;
    let cancelled = false;
    let audioContext: AudioContext | null = null;
    let timer: number | null = null;
    const stopTimer = window.setTimeout(() => {
      cancelled = true;
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
      void audioContext?.close();
    }, 60_000);
    const playTone = () => {
      if (cancelled) return;
      try {
        audioContext ??= new AudioContext();
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.22, audioContext.currentTime + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + 0.8);
        oscillator.connect(gain);
        gain.connect(audioContext.destination);
        oscillator.start();
        oscillator.stop(audioContext.currentTime + 0.85);
      } catch {
        // Some Android WebViews require user interaction before Web Audio can start.
      }
    };
    playTone();
    timer = window.setInterval(playTone, 1800);
    return () => {
      cancelled = true;
      window.clearTimeout(stopTimer);
      if (timer !== null) window.clearInterval(timer);
      void audioContext?.close();
    };
  }, [settings.sound]);

  return createPortal(
    <div className="alarm-layer" role="alertdialog" aria-modal="true" onClick={onClose}>
      <section className="alarm-modal" onClick={(event) => event.stopPropagation()}>
        <div className="alarm-badge">
          <Volume2 size={24} />
        </div>
        <div className="alarm-heading">
          <span>强提醒</span>
          <strong>{overlay.title}</strong>
          {overlay.body && <p>{overlay.body}</p>}
        </div>
        <div className="alarm-event-list">
          {overlay.eventTitles.map((title, index) => (
            <div className="alarm-event-row" key={`${title}-${index}`}>
              <Clock3 size={16} />
              <span>{title}</span>
            </div>
          ))}
          {!overlay.eventTitles.length && <div className="alarm-event-row"><Clock3 size={16} /><span>查看系统通知中的事件详情</span></div>}
        </div>
        <button className="primary-button alarm-close" onClick={onClose}>知道了</button>
      </section>
    </div>,
    document.body,
  );
}

function ImageSourceBadge({ event }: { event: EventItem }) {
  if (event.source_type !== "image") return null;
  return <span className="image-source-badge" title="图片来源事件">图</span>;
}

function UrgencyBadge({ level }: { level: string }) {
  const safeLevel = typeof level === "string" && level.trim() ? level : "普通";
  const danger = safeLevel.includes("逾期") || safeLevel.includes("小时") || safeLevel.includes("今日");
  return <span className={danger ? "urgency danger" : "urgency"}>{safeLevel}</span>;
}

function isOverviewEvent(event: EventItem) {
  return event.status === "pending" || event.status === "in_progress";
}

async function scheduleEventReminders(
  events: EventItem[],
  settings: ReminderSettings,
  birthdays: BirthdayItem[],
  anniversaries: AnniversaryItem[],
  holidays: HolidayItem[],
  holidayReminderEnabled: boolean,
) {
  if (!isAndroidBuild) return;
  if (!Capacitor.isNativePlatform()) return;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const permission = await LocalNotifications.checkPermissions();
    let notificationsAllowed = permission.display === "granted";
    if (permission.display !== "granted") {
      const requested = await LocalNotifications.requestPermissions();
      notificationsAllowed = requested.display === "granted";
    }

    const pending = await LocalNotifications.getPending();
    const eventReminderIds = pending.notifications
      .map((notification) => notification.id)
      .filter((id) => (id >= 100000 && id < 900000) || (id >= 900000 && id < 910000));
    if (eventReminderIds.length) {
      await LocalNotifications.cancel({ notifications: eventReminderIds.map((id) => ({ id })) });
    }

    if (settings.alarm.enabled) {
      const allPlans = buildReminderPlans(events, settings, birthdays, anniversaries, holidays, holidayReminderEnabled);
      const alarmPlans = allPlans.filter((plan) => (
        plan.rule === "eventReminder" || plan.rule === "overdueDaily" || plan.rule === "todayAgendaDaily"
      ));
      const gentlePlans = allPlans.filter((plan) => (
        plan.rule === "birthday" || plan.rule === "anniversary" || plan.rule === "holiday"
        || plan.rule === "birthdayAdvance" || plan.rule === "anniversaryAdvance" || plan.rule === "holidayAdvance"
      ));
      const alarms = alarmPlans.map((plan) => ({
        id: plan.id,
        title: plan.title,
        body: plan.body,
        at: plan.at.getTime(),
        eventTitles: plan.eventTitles,
        sound: settings.alarm.sound,
        vibration: settings.alarm.vibration,
        repeatsDaily: plan.repeatsDaily,
      })).slice(0, 64);
      if (alarms.length) {
        await EventScheduleNative.scheduleSystemAlarms({ alarms }).catch(() => undefined);
      } else {
        await EventScheduleNative.cancelSystemAlarms().catch(() => undefined);
      }
      if (notificationsAllowed && gentlePlans.length) {
        await EventScheduleNative.ensureReminderNotificationChannel().catch(() => undefined);
        const notifications = gentlePlans.map((plan) => ({
          id: plan.id,
          channelId: "event_butler_reminder_v1",
          title: plan.title,
          body: plan.body,
          schedule: {
            at: plan.at,
            repeats: plan.repeatsDaily,
            every: plan.repeatsDaily ? "day" as const : undefined,
          },
          extra: buildReminderExtra(plan.eventTitles, {
            ...(plan.eventId ? { eventId: plan.eventId } : {}),
            rule: plan.rule,
            alarm: false,
          }),
        })).slice(0, 64);
        if (notifications.length) {
          await LocalNotifications.schedule({ notifications });
        }
      }
      return;
    }

    await EventScheduleNative.cancelSystemAlarms().catch(() => undefined);
    if (!notificationsAllowed) return;
    await EventScheduleNative.ensureReminderNotificationChannel().catch(() => undefined);
    const notifications = buildReminderNotifications(events, settings, birthdays, anniversaries, holidays, holidayReminderEnabled);
    if (notifications.length) {
      await LocalNotifications.schedule({ notifications });
    }
  } catch {
    // Notification permission or scheduling can fail on web previews and restricted Android builds.
  }
}

type ReminderPlan = {
  id: number;
  title: string;
  body: string;
  at: Date;
  repeatsDaily?: boolean;
  rule: ScheduledReminderKind;
  eventId?: string;
  eventTitles: string[];
};

function buildReminderNotifications(
  events: EventItem[],
  settings: ReminderSettings,
  birthdays: BirthdayItem[],
  anniversaries: AnniversaryItem[],
  holidays: HolidayItem[],
  holidayReminderEnabled: boolean,
) {
  return buildReminderPlans(events, settings, birthdays, anniversaries, holidays, holidayReminderEnabled).map((plan) => ({
    id: plan.id,
    channelId: "event_butler_reminder_v1",
    title: plan.title,
    body: plan.body,
    schedule: {
      at: plan.at,
      repeats: plan.repeatsDaily,
      every: plan.repeatsDaily ? "day" as const : undefined,
    },
    extra: buildReminderExtra(plan.eventTitles, {
      ...(plan.eventId ? { eventId: plan.eventId } : {}),
      rule: plan.rule,
      alarm: false,
    }),
  })).slice(0, 64);
}

function buildReminderPlans(
  events: EventItem[],
  settings: ReminderSettings,
  birthdays: BirthdayItem[] = [],
  anniversaries: AnniversaryItem[] = [],
  holidays: HolidayItem[] = [],
  holidayReminderEnabled = true,
) {
  const now = Date.now();
  const priorityPlans: ReminderPlan[] = [];
  const recurringPlans: ReminderPlan[] = [];
  for (const birthday of birthdays) {
    if (!birthday.reminder_enabled) continue;
    for (const occurrence of upcomingBirthdayOccurrences(birthday, 1, new Date(now))) {
      const timeOfDay = birthday.reminder_time || "10:00";
      const at = reminderDateOnDay(occurrence.date, timeOfDay);
      if (at.getTime() > now) {
        recurringPlans.push({
          id: reminderNotificationId(`${birthday.id}:${occurrence.dateKey}`, "birthday"),
          title: `生日提醒：${birthday.name}`,
          body: `${birthday.name} 今天生日，别忘了送上祝福。`,
          at,
          rule: "birthday",
          eventTitles: [`${birthday.name} 的生日`],
        });
      }
      const advanceDays = Math.min(30, Math.max(0, Number(birthday.reminder_days_before) || 0));
      if (advanceDays > 0) {
        const advanceDate = new Date(occurrence.date);
        advanceDate.setDate(advanceDate.getDate() - advanceDays);
        const advanceAt = reminderDateOnDay(advanceDate, timeOfDay);
        if (advanceAt.getTime() > now) {
          recurringPlans.push({
            id: reminderNotificationId(`${birthday.id}:${occurrence.dateKey}`, "birthdayAdvance"),
            title: `生日预告：${birthday.name}（${advanceDays} 天后）`,
            body: `距离${birthday.name}的生日还有 ${advanceDays} 天，可以提前准备礼物或祝福了。`,
            at: advanceAt,
            rule: "birthdayAdvance",
            eventTitles: [`${birthday.name} 的生日（提前准备）`],
          });
        }
      }
    }
  }
  for (const anniversary of anniversaries) {
    if (!anniversary.reminder_enabled) continue;
    for (const occurrence of upcomingAnniversaryOccurrences(anniversary, 1, new Date(now))) {
      const timeOfDay = anniversary.reminder_time || "10:00";
      const at = reminderDateOnDay(occurrence.date, timeOfDay);
      if (at.getTime() > now) {
        recurringPlans.push({
          id: reminderNotificationId(`${anniversary.id}:${occurrence.dateKey}`, "anniversary"),
          title: `纪念日提醒：${anniversary.name}`,
          body: `${anniversary.name} 今天${occurrence.years ? `是 ${occurrence.years} 周年` : "到了"}，别忘记记录。`,
          at,
          rule: "anniversary",
          eventTitles: [anniversary.name],
        });
      }
      const advanceDays = Math.min(30, Math.max(0, Number(anniversary.reminder_days_before) || 0));
      if (advanceDays > 0) {
        const advanceDate = new Date(occurrence.date);
        advanceDate.setDate(advanceDate.getDate() - advanceDays);
        const advanceAt = reminderDateOnDay(advanceDate, timeOfDay);
        if (advanceAt.getTime() > now) {
          recurringPlans.push({
            id: reminderNotificationId(`${anniversary.id}:${occurrence.dateKey}`, "anniversaryAdvance"),
            title: `纪念日预告：${anniversary.name}（${advanceDays} 天后）`,
            body: `距离${anniversary.name}还有 ${advanceDays} 天，可以提前安排庆祝或准备心意。`,
            at: advanceAt,
            rule: "anniversaryAdvance",
            eventTitles: [`${anniversary.name}（提前准备）`],
          });
        }
      }
    }
  }
  if (holidayReminderEnabled) {
    for (const holiday of holidays) {
      if (holiday.deleted_at || !holiday.reminder_enabled) continue;
      for (const occurrence of upcomingHolidayOccurrences(holiday, 1, new Date(now))) {
        const timeOfDay = holiday.reminder_time || "10:00";
        const at = reminderDateOnDay(occurrence.date, timeOfDay);
        if (at.getTime() > now) {
          recurringPlans.push({
            id: reminderNotificationId(`${holiday.id}:${occurrence.dateKey}`, "holiday"),
            title: `节日提醒：${holiday.name}`,
            body: `今天是${holiday.name}（${holidayOccurrenceDateLabel(occurrence)}）。`,
            at,
            rule: "holiday",
            eventTitles: [holiday.name],
          });
        }
        const advanceDays = Math.min(30, Math.max(0, Number(holiday.reminder_days_before) || 0));
        if (advanceDays > 0) {
          const advanceDate = new Date(occurrence.date);
          advanceDate.setDate(advanceDate.getDate() - advanceDays);
          const advanceAt = reminderDateOnDay(advanceDate, timeOfDay);
          if (advanceAt.getTime() > now) {
            recurringPlans.push({
              id: reminderNotificationId(`${holiday.id}:${occurrence.dateKey}`, "holidayAdvance"),
              title: `节日预告：${holiday.name}（${advanceDays} 天后）`,
              body: `距离${holiday.name}还有 ${advanceDays} 天，可以提前准备祝福或安排庆祝。`,
              at: advanceAt,
              rule: "holidayAdvance",
              eventTitles: [`${holiday.name}（提前准备）`],
            });
          }
        }
        break;
      }
    }
  }
  const agendaRule = settings.todayAgendaDaily;
  if (agendaRule.enabled) {
    for (let offset = 0; offset < 14; offset += 1) {
      const day = new Date(now);
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() + offset);
      const at = reminderDateOnDay(day, agendaRule.time);
      if (at.getTime() <= now) continue;
      const agendaEvents = events
        .filter((event) => eventNeedsAction(event) && Boolean(event.reminder_enabled) && eventOccursOnDay(event, day))
        .sort((left, right) => eventTime(left.deadline_at) - eventTime(right.deadline_at));
      if (!agendaEvents.length) continue;
      const titles = agendaEvents.map((event) => event.title);
      const preview = titles.slice(0, 4).join("、");
      const more = titles.length > 4 ? ` 等 ${titles.length} 个` : "";
      priorityPlans.push({
        id: 900001 + offset,
        title: `${offset === 0 ? "今日" : `${day.getMonth() + 1}月${day.getDate()}日`}任务提醒：${agendaEvents.length} 个事件`,
        body: `${preview}${more}`,
        at,
        rule: "todayAgendaDaily",
        eventTitles: titles,
      });
    }
  }

  for (const event of events) {
    if (event.status === "done" || event.status === "trashed" || event.status === "archived") continue;
    if (!event.reminder_enabled) continue;
    const deadline = new Date(event.deadline_at);
    if (!isValidDate(deadline)) continue;

    const targetAt = resolveEventReminderDate(event);
    if (targetAt && targetAt.getTime() > now) {
      priorityPlans.push({
        id: reminderNotificationId(event.id, "eventReminder"),
        title: `事件提醒：${event.title}`,
        body: event.reminder_at
          ? `已到达设定提醒时间，截止时间 ${formatDateTime(event.deadline_at)}`
          : `事件即将截止：${formatDateTime(event.deadline_at)}`,
        at: targetAt,
        rule: "eventReminder",
        eventId: event.id,
        eventTitles: [event.title],
      });
    }

    const overdueRule = settings.overdueDaily;
    if (overdueRule.enabled) {
      const firstOverdueAt = reminderDateAfterDeadline(deadline, overdueRule.days, overdueRule.time);
      const nextOverdueAt = nextDailyReminderDate(firstOverdueAt, overdueRule.time, now);
      priorityPlans.push({
        id: reminderNotificationId(event.id, "overdueDaily"),
        title: `逾期提醒：${event.title}`,
        body: `事件已逾期，请完成或删除。截止时间 ${formatDateTime(event.deadline_at)}`,
        at: nextOverdueAt,
        repeatsDaily: true,
        rule: "overdueDaily",
        eventId: event.id,
        eventTitles: [event.title],
      });
    }
  }

  priorityPlans.sort((left, right) => left.at.getTime() - right.at.getTime());
  recurringPlans.sort((left, right) => left.at.getTime() - right.at.getTime());
  const remainingSlots = Math.max(0, 64 - Math.min(priorityPlans.length, 48));
  return [
    ...priorityPlans.slice(0, 48),
    ...recurringPlans.slice(0, remainingSlots),
  ].sort((left, right) => left.at.getTime() - right.at.getTime());
}

function buildReminderExtra(titles: string[], extra: Record<string, string | boolean>) {
  return {
    ...extra,
    eventTitles: JSON.stringify(titles),
  };
}

function reminderDateAfterDeadline(deadline: Date, daysAfter: number, time: string) {
  const date = new Date(deadline);
  date.setDate(date.getDate() + daysAfter);
  applyReminderTime(date, time);
  return date;
}

function nextDailyReminderDate(firstAt: Date, time: string, now: number) {
  const next = new Date(firstAt);
  while (next.getTime() <= now) {
    next.setDate(next.getDate() + 1);
    applyReminderTime(next, time);
  }
  return next;
}

function reminderDateOnDay(day: Date, time: string) {
  const date = new Date(day);
  applyReminderTime(date, time);
  return date;
}

function applyReminderTime(date: Date, time: string) {
  const [hour, minute] = time.split(":").map((value) => Number(value));
  date.setHours(Number.isFinite(hour) ? hour : 9, Number.isFinite(minute) ? minute : 0, 0, 0);
}

function reminderNotificationId(eventId: string, rule: ScheduledReminderKind) {
  const ruleOffsets: Record<ScheduledReminderKind, number> = {
    eventReminder: 1,
    birthday: 2,
    anniversary: 3,
    holiday: 4,
    overdueDaily: 5,
    todayAgendaDaily: 6,
    birthdayAdvance: 7,
    anniversaryAdvance: 8,
    holidayAdvance: 9,
  };
  let hash = 0;
  for (let index = 0; index < eventId.length; index += 1) {
    hash = (hash * 31 + eventId.charCodeAt(index)) % 80000;
  }
  return 100000 + hash * 10 + ruleOffsets[rule];
}

function notificationEventTitles(extra: Record<string, unknown> | undefined) {
  const raw = extra?.eventTitles;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === "string");
    } catch {
      return raw ? [raw] : [];
    }
  }
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === "string");
  }
  return [];
}

function eventNeedsAction(event: EventItem) {
  return event.status !== "done" && event.status !== "archived" && event.status !== "trashed";
}

function eventOccursOnDay(event: EventItem, day: Date) {
  const deadline = new Date(event.deadline_at);
  if (!isValidDate(deadline)) return false;
  return isSameDay(deadline, day);
}

function getStatEvents(events: EventItem[], kind: "pending" | "overdue" | "dueSoon") {
  const now = Date.now();
  const threeDays = now + 3 * 24 * 3600 * 1000;
  return events
    .filter((event) => {
      if (kind === "pending") return event.status === "pending" || event.status === "in_progress";
      if (kind === "overdue") return eventNeedsAction(event) && eventTime(event.deadline_at) < now;
      const deadline = eventTime(event.deadline_at);
      return eventNeedsAction(event) && deadline >= now && deadline <= threeDays;
    })
    .sort((left, right) => compareEvents(left, right, "deadline"));
}

function buildLocalStats(events: EventItem[]): Stats {
  const now = new Date();
  const actionable = (event: EventItem) => !["done", "archived", "trashed"].includes(event.status);
  const localDayKey = (date: Date) => dateKey(date);
  const todayKey = zonedDayKey(now, getActiveTimeZone());
  return {
    total: events.filter((event) => event.status !== "trashed").length,
    pending: events.filter((event) => event.status === "pending" || event.status === "in_progress").length,
    done: events.filter((event) => event.status === "done" || event.status === "archived").length,
    overdue: events.filter((event) => actionable(event) && new Date(event.deadline_at).getTime() < now.getTime()).length,
    due_today: events.filter((event) => actionable(event) && zonedDayKey(event.deadline_at, getActiveTimeZone()) === todayKey).length,
    due_soon: events.filter((event) => {
      const remaining = new Date(event.deadline_at).getTime() - now.getTime();
      return actionable(event) && remaining >= 0 && remaining <= 3 * 24 * 60 * 60 * 1000;
    }).length,
    low_confidence: events.filter((event) => event.confidence < 0.7).length,
  };
}

function matchesStatusFilter(event: EventItem, statusFilter: StatusFilter) {
  if (event.status === "trashed") return false;
  if (statusFilter === "all") return true;
  if (statusFilter === "active") return event.status === "pending" || event.status === "in_progress";
  if (statusFilter === "done") return event.status === "done" || event.status === "archived";
  return isEventOverdue(event);
}

function matchesQuickFilter(event: EventItem, quickFilter: EventQuickFilter) {
  if (event.status === "trashed") return false;
  if (quickFilter === "all") return true;
  if (quickFilter === "active") return event.status === "pending" || event.status === "in_progress";
  if (quickFilter === "done") return event.status === "done" || event.status === "archived";
  return isEventOverdue(event);
}

function buildTagOptions(tags: Tag[], tagMap: Map<string, Tag>) {
  const topLevelTags = tags
    .filter((tag) => !tag.parent_id)
    .sort(compareTags);
  const childrenByParent = new Map<string, Tag[]>();
  for (const tag of tags.filter((item) => item.parent_id)) {
    const parentId = tag.parent_id!;
    childrenByParent.set(parentId, [...(childrenByParent.get(parentId) ?? []), tag]);
  }

  const options: Tag[] = [];
  const included = new Set<string>();
  for (const parent of topLevelTags) {
    options.push(parent);
    included.add(parent.id);
    for (const child of (childrenByParent.get(parent.id) ?? []).sort(compareTags)) {
      options.push(child);
      included.add(child.id);
    }
  }

  const orphanChildren = tags
    .filter((tag) => tag.parent_id && !included.has(tag.id) && !tagMap.get(tag.parent_id))
    .sort((left, right) => formatTagName(left, tagMap).localeCompare(formatTagName(right, tagMap), "zh-CN"));
  return [...options, ...orphanChildren];
}

function formatTagName(tag: Tag, tagMap: Map<string, Tag>) {
  const parent = tag.parent_id ? tagMap.get(tag.parent_id) : null;
  return parent ? `${parent.name}：${tag.name}` : tag.name;
}

function compareEvents(left: EventItem, right: EventItem, sortMode: EventSortMode) {
  if (sortMode === "created") {
    return eventTime(right.created_at) - eventTime(left.created_at);
  }
  const leftDone = left.status === "done" || left.status === "archived";
  const rightDone = right.status === "done" || right.status === "archived";
  if (leftDone !== rightDone) return leftDone ? 1 : -1;
  if (sortMode === "urgency") {
    const priorityRank: Record<EventItem["priority"], number> = { urgent: 4, high: 3, normal: 2, low: 1 };
    const leftOverdue = isEventOverdue(left) ? 1 : 0;
    const rightOverdue = isEventOverdue(right) ? 1 : 0;
    if (leftOverdue !== rightOverdue) return rightOverdue - leftOverdue;
    const priorityDiff = (priorityRank[right.priority] ?? 2) - (priorityRank[left.priority] ?? 2);
    if (priorityDiff !== 0) return priorityDiff;
    return eventTime(left.deadline_at) - eventTime(right.deadline_at);
  }
  return eventTime(left.deadline_at) - eventTime(right.deadline_at);
}

function eventTime(value: string | null) {
  if (!value) return Number.MAX_SAFE_INTEGER;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER;
}

function isValidDate(value: Date) {
  return Number.isFinite(value.getTime());
}

function statusToneClass(status: EventItem["status"]) {
  if (status === "done") return "event-status-pill ok";
  if (status === "trashed" || status === "archived") return "event-status-pill muted";
  if (status === "in_progress") return "event-status-pill active";
  return "event-status-pill";
}

function priorityToneClass(priority: EventItem["priority"]) {
  if (priority === "urgent") return "event-priority-pill danger";
  if (priority === "high") return "event-priority-pill warn";
  if (priority === "low") return "event-priority-pill muted";
  return "event-priority-pill";
}

async function startNativeRecorderSession(modelProfileId?: string): Promise<NativeRecorderSession> {
  await EventScheduleNative.startRecording();
  return {
    mode: "native-recorder",
    stop: async () => {
      const recording = await EventScheduleNative.stopRecording();
      const bytes = base64ToBytes(recording.base64);
      const file = new File([bytes], recording.fileName || `voice-${Date.now()}.m4a`, {
        type: recording.mimeType || "audio/mp4",
      });
      const response = await api.transcribeAudio(file, modelProfileId);
      if (response.warnings.length && !response.transcript.trim()) {
        throw new Error(response.warnings.join("；"));
      }
      return response.transcript;
    },
    cancel: () => EventScheduleNative.cancelRecording(),
  };
}

async function startAudioRecorderSession(modelProfileId?: string): Promise<AudioRecorderSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("当前 WebView 不支持应用内录音");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  const AudioContextConstructor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextConstructor) {
    stopMediaStream(stream);
    throw new Error("当前 WebView 不支持音频采集");
  }
  const audioContext = new AudioContextConstructor();
  const source = audioContext.createMediaStreamSource(stream);
  const processor = audioContext.createScriptProcessor(4096, 1, 1);
  const silentOutput = audioContext.createGain();
  const chunks: Float32Array[] = [];
  let stopped = false;
  silentOutput.gain.value = 0;
  processor.onaudioprocess = (event) => {
    if (stopped) return;
    chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
  };
  source.connect(processor);
  processor.connect(silentOutput);
  silentOutput.connect(audioContext.destination);

  const cleanup = async () => {
    if (stopped) return;
    stopped = true;
    processor.disconnect();
    source.disconnect();
    silentOutput.disconnect();
    stopMediaStream(stream);
    await audioContext.close().catch(() => undefined);
  };

  return {
    mode: "audio-recorder",
    stop: async () => {
      await cleanup();
      if (!chunks.length) return "";
      const wavBlob = encodeWav(chunks, audioContext.sampleRate);
      const file = new File([wavBlob], `voice-${Date.now()}.wav`, { type: "audio/wav" });
      const response = await api.transcribeAudio(file, modelProfileId);
      if (response.warnings.length && !response.transcript.trim()) {
        throw new Error(response.warnings.join("；"));
      }
      return response.transcript;
    },
    cancel: cleanup,
  };
}

function isAudioRecorderSession(session: VoiceSession): session is AudioRecorderSession {
  return (session as Partial<AudioRecorderSession>).mode === "audio-recorder";
}

function isNativeRecorderSession(session: VoiceSession): session is NativeRecorderSession {
  return (session as Partial<NativeRecorderSession>).mode === "native-recorder";
}

function base64ToBytes(base64: string) {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function stopMediaStream(stream: MediaStream) {
  stream.getTracks().forEach((track) => track.stop());
}

function encodeWav(chunks: Float32Array[], sampleRate: number): Blob {
  const sampleCount = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const buffer = new ArrayBuffer(44 + sampleCount * 2);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + sampleCount * 2, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, sampleCount * 2, true);
  let offset = 44;
  for (const chunk of chunks) {
    for (let index = 0; index < chunk.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, chunk[index]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([view], { type: "audio/wav" });
}

function writeAscii(view: DataView, offset: number, value: string) {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}

function readErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return "未知错误";
  }
}

function formatVoiceError(error: unknown, fallback: string) {
  const detail = readErrorMessage(error);
  if (!detail || detail === "未知错误") return fallback;
  return `${fallback}：${detail}`;
}

function startWebSpeechVoiceSession(onTranscript: (text: string) => void): VoiceSession {
  type SpeechRecognitionConstructor = new () => {
    lang: string;
    interimResults: boolean;
    continuous: boolean;
    maxAlternatives: number;
    onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
    onerror: ((event: { error: string }) => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
    abort: () => void;
  };
  const speechWindow = window as Window & {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  const SpeechRecognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
  if (!SpeechRecognition) throw new Error("当前浏览器不支持语音识别");

  const recognition = new SpeechRecognition();
  let stoppedByUser = false;
  let latestText = "";
  let restartTimer = 0;
  const finalParts: string[] = [];

  recognition.lang = "zh-CN";
  recognition.interimResults = true;
  recognition.continuous = true;
  recognition.maxAlternatives = 3;
  recognition.onresult = (event) => {
    let interimText = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const transcript = result?.[0]?.transcript?.trim();
      if (!transcript) continue;
      if (result.isFinal) {
        finalParts.push(transcript);
      } else {
        interimText = transcript;
      }
    }
    latestText = [...finalParts, interimText].filter(Boolean).join("\n");
    onTranscript(latestText);
  };
  recognition.onerror = (event) => {
    if (event.error === "no-speech" || event.error === "aborted") return;
    if (!stoppedByUser) {
      window.clearTimeout(restartTimer);
      restartTimer = window.setTimeout(() => {
        try {
          recognition.start();
        } catch {
          // Some browsers reject restarts while the previous session is still closing.
        }
      }, 300);
    }
  };
  recognition.onend = () => {
    if (stoppedByUser) return;
    window.clearTimeout(restartTimer);
    restartTimer = window.setTimeout(() => {
      try {
        recognition.start();
      } catch {
        // Browser engines can briefly reject immediate restarts; the next onend loop retries.
      }
    }, 250);
  };
  recognition.start();

  return {
    stop: async () => {
      stoppedByUser = true;
      window.clearTimeout(restartTimer);
      recognition.onend = null;
      recognition.stop();
      return latestText;
    },
  };
}

function formatDateTime(value: string | null) {
  if (!value) return "未识别";
  const formatted = formatInTimeZone(value, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return formatted || "未识别";
}

function formatTime(value: string | null) {
  if (!value) return "";
  return formatInTimeZone(value, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatDateRange(event: EventItem) {
  return formatDateTime(event.deadline_at);
}

function formatTimelineDay(value: Date) {
  const weekday = ["日", "一", "二", "三", "四", "五", "六"][value.getDay()];
  return `${value.getMonth() + 1}/${value.getDate()} 周${weekday}`;
}

function formatShortWeekday(value: Date) {
  return ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][value.getDay()];
}

function formatAgendaDate(value: Date) {
  const today = new Date();
  const suffix = isSameDay(value, today) ? "（今天）" : "";
  return `${value.getMonth() + 1}月${value.getDate()}日 ${formatShortWeekday(value)}${suffix}`;
}

function formatRemaining(event: EventItem) {
  if (event.status === "done" || event.status === "archived") return "已完成";
  const seconds = remainingSeconds(event);
  const abs = Math.abs(seconds);
  const days = Math.floor(abs / 86400);
  const hours = Math.floor((abs % 86400) / 3600);
  const minutes = Math.floor((abs % 3600) / 60);
  const text =
    days > 0
      ? `${days}天${hours > 0 ? `${hours}小时` : ""}`
      : hours > 0
        ? `${hours}小时${minutes > 0 ? `${minutes}分钟` : ""}`
        : `${Math.max(1, minutes)}分钟`;
  return seconds < 0 ? `逾期 ${text}` : `剩余 ${text}`;
}

function remainingSeconds(event: EventItem) {
  const deadlineTime = new Date(event.deadline_at).getTime();
  if (Number.isFinite(deadlineTime)) {
    return Math.floor((deadlineTime - Date.now()) / 1000);
  }
  return Number.isFinite(event.remaining_seconds)
    ? event.remaining_seconds
    : 0;
}

function isEventOverdue(event: EventItem) {
  return eventNeedsAction(event) && remainingSeconds(event) < 0;
}

function buildCalendarDays(anchorDate: Date) {
  const start = new Date(anchorDate);
  start.setDate(1);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
}

function buildCurrentMonthCalendarDays(anchorDate: Date) {
  const firstDay = new Date(anchorDate);
  firstDay.setDate(1);
  firstDay.setHours(0, 0, 0, 0);
  const gridStart = new Date(firstDay);
  gridStart.setDate(1 - firstDay.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(gridStart);
    day.setDate(gridStart.getDate() + index);
    return day;
  });
}

function dateKey(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function groupEventsByDeadlineDate(events: EventItem[]) {
  const groups = new Map<string, EventItem[]>();
  const tz = getActiveTimeZone();
  for (const event of events) {
    const key = zonedDayKey(event.deadline_at, tz);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), event]);
  }
  for (const group of groups.values()) {
    group.sort(
      (left, right) =>
        eventTime(left.deadline_at) - eventTime(right.deadline_at)
        || eventTime(left.start_at ?? left.issued_at) - eventTime(right.start_at ?? right.issued_at),
    );
  }
  return groups;
}

function isSameDay(left: Date, right: Date) {
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
}

async function lockLandscapeOrientation() {
  if (Capacitor.isNativePlatform()) {
    await EventScheduleNative.lockLandscape().catch(() => undefined);
    return;
  }
  const orientation = screen.orientation as ScreenOrientation & { lock?: (orientation: "landscape") => Promise<void> };
  if (orientation.lock) {
    await orientation.lock("landscape").catch(() => undefined);
  }
}

async function unlockOrientation() {
  if (Capacitor.isNativePlatform()) {
    await EventScheduleNative.lockPortrait().catch(() => undefined);
    return;
  }
  const orientation = screen.orientation as ScreenOrientation & { unlock?: () => void };
  if (orientation.unlock) {
    orientation.unlock();
  }
}

function buildTimelineRange(events: EventItem[]) {
  const today = nowInTimeZoneDate();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(today.getDate() - 30);
  const end = new Date(today);
  end.setDate(today.getDate() + 93);
  const maxEnd = new Date(today);
  maxEnd.setDate(today.getDate() + 365);
  const minStart = new Date(today);
  minStart.setDate(today.getDate() - 180);

  for (const event of events) {
    const deadline = new Date(event.deadline_at);
    if (!isValidDate(deadline)) continue;
    deadline.setHours(0, 0, 0, 0);
    if (deadline < start && deadline >= minStart) {
      start.setTime(deadline.getTime() - 3 * 86400000);
    }
    if (deadline > end && deadline <= maxEnd) {
      end.setTime(deadline.getTime() + 7 * 86400000);
    }
  }

  const days: Date[] = [];
  const cursor = new Date(start);
  while (cursor <= end && days.length < 560) {
    days.push(new Date(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  const todayIndex = Math.max(0, Math.floor((today.getTime() - start.getTime()) / 86400000));
  return { start, days, today, todayIndex };
}

function eventPosition(event: EventItem, start: Date, totalDays: number) {
  const deadline = new Date(event.deadline_at);
  if (!isValidDate(deadline)) return null;
  deadline.setHours(0, 0, 0, 0);
  const deadlineIndex = Math.floor((deadline.getTime() - start.getTime()) / 86400000);
  if (deadlineIndex < 0) {
    return event.status === "pending" || event.status === "in_progress" ? { start: 0, span: 1 } : null;
  }
  if (deadlineIndex >= totalDays) return null;
  return { start: deadlineIndex, span: 1 };
}

function toLocalInput(value: string) {
  const date = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value.trim())
    ? new Date(`${value.trim()}Z`)
    : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const offset = date.getTimezoneOffset();
  const local = new Date(date.getTime() - offset * 60000);
  return local.toISOString().slice(0, 16);
}

export { App };
