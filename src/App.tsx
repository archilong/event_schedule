import {
  AlertCircle,
  ArrowLeft,
  BrainCircuit,
  CalendarDays,
  Camera,
  ChartNoAxesGantt,
  Check,
  Clock3,
  Expand,
  Database,
  Eye,
  EyeOff,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  Filter,
  Gauge,
  Image as ImageIcon,
  KeyRound,
  ListChecks,
  Loader2,
  Download,
  MessageCircle,
  Mic,
  MoreVertical,
  FolderOpen,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Settings,
  LogOut,
  Sparkles,
  Tag as TagIcon,
  Trash2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor, registerPlugin } from "@capacitor/core";
import type { ComponentType, PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { API_BASE, API_REQUEST_ACTIVITY_EVENT, api, getApiToken, getStoredAuthUser, hasApiToken, isAuthError, setApiToken } from "./api";
import { cacheSourceImageFile, loadSourceImageBlob } from "./sourceImageCache";
import type { AppUpdateInfo, AuthUser, ButlerConversation, ButlerGeneratedFile, ButlerMessage, Draft, EventItem, ExtractResponse, ModelProfile, Priority, Source, Stats, Tag } from "./types";

type View = "inbox" | "events" | "calendar" | "gantt" | "butler" | "settings";
type SettingsTab = "tags" | "archive" | "user" | "options" | "reminders";
type SettingsSection = SettingsTab | null;
type ThemeMode = "light" | "deep";
type StatusFilter = "all" | "active" | "done" | "overdue";
type EventQuickFilter = StatusFilter;
type EventSortMode = "urgency" | "deadline" | "remaining" | "created";
type ReminderRuleKey = "dueToday" | "beforeOneDay" | "beforeOneWeek" | "beforeCustom" | "overdueDaily" | "todayAgendaDaily";
type ReminderRule = { enabled: boolean; days: number; time: string };
type AlarmSettings = { enabled: boolean; sound: boolean; vibration: boolean };
type ReminderSettings = Record<ReminderRuleKey, ReminderRule> & { alarm: AlarmSettings };
type BootstrapCache = { events: EventItem[]; tags: Tag[]; models: ModelProfile[]; stats: Stats | null; cachedAt: string };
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
  { id: "inbox", label: "AI 收集箱", icon: Sparkles },
  { id: "events", label: "事件总览", icon: ListChecks },
  { id: "calendar", label: "事件日历", icon: CalendarDays },
  { id: "butler", label: "事件管家", icon: MessageCircle },
  { id: "settings", label: "设置", icon: Settings },
];

const featureItems: Array<NavItem & { id: PrimaryView }> = [
  { id: "inbox", label: "AI 收集箱", icon: Sparkles },
  { id: "events", label: "事件总览", icon: ListChecks },
  { id: "calendar", label: "事件日历", icon: CalendarDays },
  { id: "butler", label: "事件管家", icon: MessageCircle },
];

const primaryViews: PrimaryView[] = ["inbox", "events", "calendar", "butler"];
const defaultFeatureVisibility: FeatureVisibility = {
  inbox: true,
  events: true,
  calendar: true,
  butler: true,
};

const defaultReminderSettings: ReminderSettings = {
  dueToday: { enabled: true, days: 0, time: "09:00" },
  beforeOneDay: { enabled: true, days: 1, time: "09:00" },
  beforeOneWeek: { enabled: false, days: 7, time: "09:00" },
  beforeCustom: { enabled: false, days: 3, time: "09:00" },
  overdueDaily: { enabled: true, days: 1, time: "09:00" },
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
    return { ...defaultFeatureVisibility, ...stored };
  } catch {
    return defaultFeatureVisibility;
  }
}

function readStoredReminderSettings(): ReminderSettings {
  try {
    const stored = JSON.parse(window.localStorage.getItem("event_schedule_reminders") ?? "{}") as Partial<ReminderSettings>;
    return {
      dueToday: { ...defaultReminderSettings.dueToday, ...stored.dueToday },
      beforeOneDay: { ...defaultReminderSettings.beforeOneDay, ...stored.beforeOneDay },
      beforeOneWeek: { ...defaultReminderSettings.beforeOneWeek, ...stored.beforeOneWeek },
      beforeCustom: { ...defaultReminderSettings.beforeCustom, ...stored.beforeCustom },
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

function requiredNativePermissionsReady(status: NativePermissionStatus) {
  return status.notifications
    && status.exactAlarm
    && status.fullScreenIntent
    && status.overlay
    && status.batteryUnrestricted
    && status.camera
    && status.microphone;
}

type ConfirmAction = {
  title: string;
  body: string;
  confirmText: string;
  tone?: "danger" | "normal";
  onConfirm: () => Promise<void>;
};

type UploadedAsset = {
  id: string;
  name: string;
  kind: "image" | "document";
  status: "processing" | "done" | "error";
  previewUrl?: string;
  response?: ExtractResponse;
  error?: string;
};

type DraftEdit = Draft & {
  id: string;
  selected: boolean;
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

type ButlerFileSort = "modified_desc" | "modified_asc" | "type_asc" | "type_desc";

type ApkDownloadProgress = {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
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
const appVersion = "1.6";
const appVersionCode = 7;
const isAndroidBuild = import.meta.env.MODE === "android";

function CloudRefreshButton({ refresh, className = "" }: { refresh: () => Promise<void>; className?: string }) {
  const [refreshing, setRefreshing] = useState(false);
  const runRefresh = async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <button
      className={`icon-button cloud-refresh-button ${className}`.trim()}
      title="从云端同步事件"
      aria-label="从云端同步事件"
      onClick={() => void runRefresh()}
      disabled={refreshing}
    >
      {refreshing ? <Loader2 className="spin" size={18} /> : <RotateCcw size={18} />}
    </button>
  );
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
  const [authUser, setAuthUser] = useState<AuthUser | null>(() => getStoredAuthUser());
  const [authChecking, setAuthChecking] = useState(() => hasApiToken() && !getStoredAuthUser());
  const [bootstrapCacheUserId, setBootstrapCacheUserId] = useState(() => getStoredAuthUser()?.id ?? "");
  const initialBootstrapCache = useMemo(() => readBootstrapCache(bootstrapCacheUserId), [bootstrapCacheUserId]);
  const [view, setView] = useState<View>("inbox");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(null);
  const [events, setEvents] = useState<EventItem[]>(() => initialBootstrapCache?.events ?? []);
  const [tags, setTags] = useState<Tag[]>(() => initialBootstrapCache?.tags ?? []);
  const [models, setModels] = useState<ModelProfile[]>(() => initialBootstrapCache?.models ?? []);
  const [stats, setStats] = useState<Stats | null>(() => initialBootstrapCache?.stats ?? null);
  const [selectedEvent, setSelectedEvent] = useState<EventItem | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [eventNameModal, setEventNameModal] = useState<EventNameModalState | null>(null);
  const [alarmOverlay, setAlarmOverlay] = useState<AlarmOverlayState | null>(null);
  const [permissionStatus, setPermissionStatus] = useState<NativePermissionStatus | null>(null);
  const [showPermissionPrompt, setShowPermissionPrompt] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readStoredTheme());
  const [featureVisibility, setFeatureVisibility] = useState<FeatureVisibility>(() => readStoredFeatureVisibility());
  const [reminderSettings, setReminderSettings] = useState<ReminderSettings>(() => readStoredReminderSettings());
  const [loading, setLoading] = useState(false);
  const refreshRetryTimerRef = useRef<number | null>(null);
  const refreshRetryDelayRef = useRef(8_000);
  const refreshInFlightRef = useRef(false);
  const lastRefreshAttemptAtRef = useRef(0);
  const visibleRefreshTimerRef = useRef<number | null>(null);
  const reminderSettingsRef = useRef(reminderSettings);
  const reminderScheduleKeyRef = useRef("");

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

  const refresh = async () => {
    if (!authUser) return;
    if (refreshInFlightRef.current) return;
    const clearAuthState = () => {
      setApiToken("");
      setAuthUser(null);
      setEvents([]);
      setTags([]);
      setModels([]);
      setStats(null);
      setSelectedEvent(null);
      setEventNameModal(null);
      setAlarmOverlay(null);
    };
    refreshInFlightRef.current = true;
    try {
      try {
        const bootstrap = await api.bootstrap();
        setEvents(bootstrap.events);
        setTags(bootstrap.tags);
        setModels(bootstrap.models);
        setStats(bootstrap.stats);
        if (selectedEvent) {
          setSelectedEvent(bootstrap.events.find((event) => event.id === selectedEvent.id) ?? null);
        }
        writeBootstrapCache(authUser.id, bootstrap);
        clearRefreshRetry();
        refreshRetryDelayRef.current = 4_000;
        return;
      } catch (err) {
        if (isAuthError(err)) {
          clearAuthState();
          return;
        }
      }
      const [eventResult, tagResult, statResult, modelResult] = await Promise.allSettled([
        api.events("?sort=urgency"),
        api.tags(),
        api.stats(),
        api.models(),
      ]);
      const authFailure = [eventResult, tagResult, statResult, modelResult]
        .some((result) => result.status === "rejected" && isAuthError(result.reason));
      if (authFailure) {
        clearAuthState();
        return;
      }
      if (eventResult.status === "fulfilled") {
        const eventData = eventResult.value;
        setEvents(eventData);
        if (selectedEvent) {
          setSelectedEvent(eventData.find((event) => event.id === selectedEvent.id) ?? null);
        }
      }
      if (tagResult.status === "fulfilled") {
        setTags(tagResult.value);
      }
      if (statResult.status === "fulfilled") {
        setStats(statResult.value);
      }
      if (modelResult.status === "fulfilled") {
        setModels(modelResult.value);
      }
      const hadCriticalSuccess = eventResult.status === "fulfilled" || tagResult.status === "fulfilled" || statResult.status === "fulfilled";
      if (hadCriticalSuccess) {
        const nextEvents = eventResult.status === "fulfilled" ? eventResult.value : events;
        const nextTags = tagResult.status === "fulfilled" ? tagResult.value : tags;
        const nextStats = statResult.status === "fulfilled" ? statResult.value : stats;
        const nextModels = modelResult.status === "fulfilled" ? modelResult.value : models;
        writeBootstrapCache(authUser.id, { events: nextEvents, tags: nextTags, models: nextModels, stats: nextStats });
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

  const upsertEvents = (updatedEvents: EventItem[]) => {
    if (!updatedEvents.length) return;
    setEvents((current) => {
      const updatedIds = new Set(updatedEvents.map((event) => event.id));
      const nextEvents = [...updatedEvents, ...current.filter((event) => !updatedIds.has(event.id))];
      setStats(buildLocalStats(nextEvents));
      return nextEvents;
    });
    setSelectedEvent((current) => updatedEvents.find((event) => event.id === current?.id) ?? current);
  };

  const upsertEvent = (updatedEvent: EventItem) => upsertEvents([updatedEvent]);

  const removeEventLocally = (eventId: string) => {
    setEvents((current) => {
      const nextEvents = current.filter((event) => event.id !== eventId);
      setStats(buildLocalStats(nextEvents));
      return nextEvents;
    });
    setSelectedEvent((current) => current?.id === eventId ? null : current);
  };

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
          setApiToken("");
          setAuthUser(null);
        }
      })
      .finally(() => setAuthChecking(false));
  }, []);

  useEffect(() => {
    if (!authUser) return undefined;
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
  }, [authUser]);

  useEffect(() => {
    if (!authUser) {
      setBootstrapCacheUserId("");
      return;
    }
    setBootstrapCacheUserId(authUser.id);
    const cache = readBootstrapCache(authUser.id);
    if (!cache) return;
    setEvents((current) => current.length ? current : cache.events);
    setTags((current) => current.length ? current : cache.tags);
    setModels((current) => current.length ? current : cache.models);
    setStats((current) => current ?? cache.stats);
  }, [authUser?.id]);

  useEffect(() => {
    document.documentElement.dataset.theme = themeMode;
    window.localStorage.setItem("event_schedule_theme", themeMode);
  }, [themeMode]);

  useEffect(() => {
    window.localStorage.setItem("event_schedule_features", JSON.stringify(featureVisibility));
    if (view !== "settings" && view !== "gantt" && !featureVisibility[view]) {
      setView(primaryViews.find((id) => featureVisibility[id]) ?? "settings");
    }
    if (view === "gantt" && !featureVisibility.calendar) {
      setView(primaryViews.find((id) => featureVisibility[id]) ?? "settings");
    }
  }, [featureVisibility, view]);

  useEffect(() => {
    if (!isAndroidBuild) return;
    window.localStorage.setItem("event_schedule_reminders", JSON.stringify(reminderSettings));
    reminderSettingsRef.current = reminderSettings;
    const scheduleKey = JSON.stringify({
      settings: reminderSettings,
      events: events.map((event) => [event.id, event.status, event.start_at, event.deadline_at, event.title]),
    });
    if (reminderScheduleKeyRef.current === scheduleKey) return;
    reminderScheduleKeyRef.current = scheduleKey;
    void scheduleEventReminders(events, reminderSettings);
  }, [events, reminderSettings]);

  useEffect(() => {
    if (!isAndroidBuild || !Capacitor.isNativePlatform()) return undefined;
    let active = true;
    const updateStatus = (status: NativePermissionStatus | null) => {
      if (!active || !status) return;
      setPermissionStatus(status);
      setShowPermissionPrompt(!requiredNativePermissionsReady(status));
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
      const handled = window.dispatchEvent(new CustomEvent(appBackEventName, { cancelable: true }));
      if (!handled) return;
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
      if (view !== "inbox") {
        setView("inbox");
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
  }, [confirmAction, selectedEvent, settingsSection, view]);

  const tagMap = useMemo(() => new Map(tags.map((tag) => [tag.id, tag])), [tags]);
  const activeTags = useMemo(() => tags.filter((tag) => !tag.deleted_at), [tags]);
  const defaultModel = models.find((model) => model.is_default && model.api_key_configured)
    ?? models.find((model) => model.api_key_configured)
    ?? models.find((model) => model.is_default)
    ?? models[0];
  const showStats = view !== "calendar" && view !== "gantt" && view !== "butler" && view !== "settings";
  const visibleNavItems = useMemo(
    () => navItems.filter((item) => item.id === "settings" || (item.id !== "gantt" && featureVisibility[item.id])),
    [featureVisibility],
  );
  const openStatsEventList = (title: string, filteredEvents: EventItem[]) => {
    setEventNameModal({ title, events: filteredEvents });
  };

  const logout = async () => {
    try {
      await api.logout();
    } catch {
      // Local logout should still work if the network is unavailable.
    }
    clearRefreshRetry();
    setApiToken("");
    setAuthUser(null);
    setEvents([]);
    setTags([]);
    setModels([]);
    setStats(null);
    setSelectedEvent(null);
  };

  if (authChecking) {
    return <div className="auth-shell"><div className="auth-card glass"><Loader2 className="spin" size={22} /> 正在进入事件计划</div></div>;
  }

  if (!authUser) {
    return <LoginView onLoggedIn={(user) => setAuthUser(user)} />;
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
            <strong>事件计划</strong>
            <span>AI Event OS</span>
          </div>
        </div>
        <nav className="nav-list">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={view === item.id ? "nav-item active" : "nav-item"}
                onClick={() => {
                  setSelectedEvent(null);
                  setView(item.id);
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
        {stats && showStats && (
          <StatsStrip
            stats={stats}
            events={events}
            onOpenEvents={() => setView("events")}
            onOpenList={openStatsEventList}
          />
        )}

        {view === "inbox" && (
          <InboxView
            loading={loading}
            setLoading={setLoading}
            models={models}
            tags={activeTags}
            onEventsCreated={upsertEvents}
            onOpenEvents={() => setView("events")}
          />
        )}
        {view === "events" && (
          <EventsView
            events={events}
            tags={activeTags}
            tagMap={tagMap}
            refresh={refresh}
            onEventCreated={upsertEvent}
            onEventChanged={upsertEvent}
            onSelect={setSelectedEvent}
            onAiCreate={() => setView("inbox")}
            requestConfirm={setConfirmAction}
          />
        )}
        {view === "calendar" && <CalendarView events={events} tags={activeTags} tagMap={tagMap} onSelect={setSelectedEvent} refresh={refresh} onEventCreated={upsertEvent} onOpenGantt={() => setView("gantt")} />}
        {view === "gantt" && <GanttView events={events} tags={activeTags} tagMap={tagMap} onSelect={setSelectedEvent} refresh={refresh} onEventChanged={upsertEvent} onBackToCalendar={() => setView("calendar")} />}
        {view === "butler" && <EventButlerView models={models} user={authUser} />}
        {view === "settings" && (
          <SettingsView
            activeSection={settingsSection}
            onSectionChange={setSettingsSection}
            user={authUser}
            stats={stats}
            themeMode={themeMode}
            onThemeModeChange={setThemeMode}
            featureVisibility={featureVisibility}
            onFeatureVisibilityChange={setFeatureVisibility}
            reminderSettings={reminderSettings}
            onReminderSettingsChange={setReminderSettings}
            permissionStatus={permissionStatus}
            refreshNativePermissions={refreshNativePermissions}
            events={events}
            tags={activeTags}
            tagMap={tagMap}
            models={models}
            refresh={refresh}
            onSelect={setSelectedEvent}
            onEventChanged={upsertEvent}
            onEventRemoved={removeEventLocally}
            requestConfirm={setConfirmAction}
            logout={logout}
          />
        )}
      </main>

      {selectedEvent && (
        <div className="drawer-layer" role="presentation" onClick={() => setSelectedEvent(null)}>
          <EventDrawer
            event={selectedEvent}
            tags={activeTags}
            tagMap={tagMap}
            onClose={() => setSelectedEvent(null)}
            onEventChanged={upsertEvent}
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
          onClose={() => setEventNameModal(null)}
        />
      )}
      {alarmOverlay && (
        <AlarmOverlay
          overlay={alarmOverlay}
          settings={reminderSettings.alarm}
          onClose={() => setAlarmOverlay(null)}
        />
      )}
      {showPermissionPrompt && permissionStatus && (
        <NativePermissionPrompt
          status={permissionStatus}
          onRefresh={refreshNativePermissions}
          onClose={() => setShowPermissionPrompt(false)}
          onOpenReminders={() => {
            setView("settings");
            setSettingsSection("reminders");
            setShowPermissionPrompt(false);
          }}
        />
      )}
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
    { label: "低置信度", value: stats.low_confidence, Icon: BrainCircuit, onClick: () => onOpenList("低置信度事件", getStatEvents(events, "lowConfidence")) },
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
            <strong>事件计划</strong>
            <span>AI Event OS</span>
          </div>
        </div>
        <div className="auth-heading">
          <p className="eyebrow">Account</p>
          <h1>{mode === "login" ? "登录事件计划" : "创建新账户"}</h1>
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

function SettingsView({
  activeSection,
  onSectionChange,
  user,
  stats,
  themeMode,
  onThemeModeChange,
  featureVisibility,
  onFeatureVisibilityChange,
  reminderSettings,
  onReminderSettingsChange,
  permissionStatus,
  refreshNativePermissions,
  events,
  tags,
  tagMap,
  models,
  refresh,
  onSelect,
  onEventChanged,
  onEventRemoved,
  requestConfirm,
  logout,
}: {
  activeSection: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  user: AuthUser;
  stats: Stats | null;
  themeMode: ThemeMode;
  onThemeModeChange: (mode: ThemeMode) => void;
  featureVisibility: FeatureVisibility;
  onFeatureVisibilityChange: (visibility: FeatureVisibility) => void;
  reminderSettings: ReminderSettings;
  onReminderSettingsChange: (settings: ReminderSettings) => void;
  permissionStatus: NativePermissionStatus | null;
  refreshNativePermissions: () => Promise<NativePermissionStatus | null>;
  events: EventItem[];
  tags: Tag[];
  tagMap: Map<string, Tag>;
  models: ModelProfile[];
  refresh: () => Promise<void>;
  onSelect: (event: EventItem) => void;
  onEventChanged: (event: EventItem) => void;
  onEventRemoved: (eventId: string) => void;
  requestConfirm: (action: ConfirmAction) => void;
  logout: () => void;
}) {
  const showNativeSettings = isAndroidBuild;
  useEffect(() => {
    if (showNativeSettings) return;
    if (activeSection === "reminders") {
      onSectionChange(null);
    }
  }, [activeSection, onSectionChange, showNativeSettings]);

  const sectionTitle = activeSection === "tags"
    ? "标签管理"
    : activeSection === "archive"
        ? "已完成/回收"
        : activeSection === "user"
          ? "用户"
          : activeSection === "options"
            ? "选项"
            : activeSection === "reminders" && showNativeSettings
              ? "事件提醒"
              : "设置";

  return (
    <section className="settings-shell glass">
      {!activeSection ? (
        <div className="settings-menu">
          <button className="settings-menu-item" onClick={() => onSectionChange("user")}>
            <KeyRound size={19} />
            <span>用户</span>
          </button>
          <button className="settings-menu-item" onClick={() => onSectionChange("options")}>
            <Settings size={19} />
            <span>选项</span>
          </button>
          {showNativeSettings && (
            <button className="settings-menu-item" onClick={() => onSectionChange("reminders")}>
              <Clock3 size={19} />
              <span>事件提醒</span>
            </button>
          )}
          <button className="settings-menu-item" onClick={() => onSectionChange("tags")}>
            <TagIcon size={19} />
            <span>标签管理</span>
          </button>
          <button className="settings-menu-item" onClick={() => onSectionChange("archive")}>
            <Check size={19} />
            <span>已完成/回收</span>
          </button>
        </div>
      ) : (
        <>
          <div className="settings-subhead">
            <button className="secondary-button" onClick={() => onSectionChange(null)}>返回设置</button>
            <h2>{sectionTitle}</h2>
          </div>
          <div className="settings-content">
            {activeSection === "user" && (
              <UserSettingsView
                user={user}
                stats={stats}
                events={events}
                tagMap={tagMap}
                onSelect={onSelect}
                logout={logout}
              />
            )}
            {activeSection === "options" && (
              <OptionsSettingsView
                themeMode={themeMode}
                onThemeModeChange={onThemeModeChange}
                featureVisibility={featureVisibility}
                onFeatureVisibilityChange={onFeatureVisibilityChange}
                models={models}
                refresh={refresh}
                showAppUpdate={showNativeSettings}
              />
            )}
            {activeSection === "reminders" && showNativeSettings && (
              <ReminderSettingsView
                settings={reminderSettings}
                onSettingsChange={onReminderSettingsChange}
                permissionStatus={permissionStatus}
                refreshNativePermissions={refreshNativePermissions}
              />
            )}
            {activeSection === "tags" && <TagsView tags={tags} events={events} tagMap={tagMap} refresh={refresh} onSelect={onSelect} embedded />}
            {activeSection === "archive" && (
              <CompletedRecycleView
                events={events}
                tags={tags}
                tagMap={tagMap}
                onSelect={onSelect}
                onEventChanged={onEventChanged}
                onEventRemoved={onEventRemoved}
                requestConfirm={requestConfirm}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
}

function UserSettingsView({
  user,
  stats,
  events,
  tagMap,
  onSelect,
  logout,
}: {
  user: AuthUser;
  stats: Stats | null;
  events: EventItem[];
  tagMap: Map<string, Tag>;
  onSelect: (event: EventItem) => void;
  logout: () => void;
}) {
  const [panel, setPanel] = useState<"menu" | "overview" | "images" | "password">("menu");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const passwordMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;
  const statusCounts = events.reduce<Record<string, number>>((counts, event) => {
    counts[event.status] = (counts[event.status] ?? 0) + 1;
    return counts;
  }, {});
  const imageEvents = useMemo(
    () => events.filter((item) => item.source_type === "image" && item.status !== "trashed"),
    [events],
  );

  useEffect(() => {
    if (panel === "menu") return undefined;
    const onBack = (event: Event) => {
      event.preventDefault();
      setPanel("menu");
    };
    window.addEventListener(appBackEventName, onBack);
    return () => window.removeEventListener(appBackEventName, onBack);
  }, [panel]);

  const changePassword = async () => {
    if (newPassword !== confirmPassword) {
      setMessage("两次输入的新密码不一致");
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      await api.changePassword({ current_password: currentPassword, new_password: newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPanel("menu");
      setMessage("密码已修改");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "修改密码失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="user-settings embedded-panel">
      <div className="user-profile-card">
        <div className="user-avatar">{user.username.slice(0, 2).toUpperCase()}</div>
        <div>
          <span>当前用户</span>
          <strong>{user.username}</strong>
        </div>
      </div>
      {panel === "menu" ? (
        <div className="settings-third-menu">
          <button className="settings-menu-item" onClick={() => setPanel("overview")}>
            <Database size={19} />
            <span>事件总览</span>
          </button>
          <button className="settings-menu-item" onClick={() => setPanel("images")}>
            <ImageIcon size={19} />
            <span>图片事件</span>
          </button>
          <button className="settings-menu-item" onClick={() => setPanel("password")}>
            <KeyRound size={19} />
            <span>修改密码</span>
          </button>
            <button className="settings-menu-item danger-item" onClick={() => void logout()}>
            <LogOut size={19} />
            <span>退出登录</span>
          </button>
        </div>
      ) : (
        <div className="settings-subpage-head">
          <button className="secondary-button" onClick={() => setPanel("menu")}>返回用户</button>
          <h3>{panel === "overview" ? "事件总览" : panel === "images" ? "图片事件" : "修改密码"}</h3>
        </div>
      )}
      {message && <p className="inline-message">{message}</p>}
      {panel === "overview" && (
        <>
          <div className="user-stats-grid">
            <button type="button" onClick={() => setPanel("images")}><span>图片事件</span><strong>{imageEvents.length}</strong></button>
            <div><span>全部事件</span><strong>{stats?.total ?? events.length}</strong></div>
            <div><span>待处理</span><strong>{stats?.pending ?? statusCounts.pending ?? 0}</strong></div>
            <div><span>已完成</span><strong>{stats?.done ?? statusCounts.done ?? 0}</strong></div>
            <div><span>已逾期</span><strong>{stats?.overdue ?? 0}</strong></div>
            <div><span>3 天内</span><strong>{stats?.due_soon ?? 0}</strong></div>
            <div><span>回收站</span><strong>{statusCounts.trashed ?? 0}</strong></div>
          </div>
        </>
      )}
      {panel === "images" && <ImageEventGallery events={imageEvents} tagMap={tagMap} onSelect={onSelect} />}
      {panel === "password" && (
        <div className="password-panel">
          <label>
            当前密码
            <input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" />
          </label>
          <label>
            新密码
            <input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" />
          </label>
          <label>
            再次输入新密码
            <input
              type="password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              autoComplete="new-password"
              aria-invalid={passwordMismatch}
            />
          </label>
          {passwordMismatch && <p className="warning-line">两次输入的新密码不一致</p>}
          <button className="primary-button" disabled={saving || !currentPassword || !newPassword || !confirmPassword || passwordMismatch} onClick={() => void changePassword()}>
            {saving ? <Loader2 className="spin" size={18} /> : <KeyRound size={18} />}
            保存新密码
          </button>
        </div>
      )}
    </section>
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

function OptionsSettingsView({
  themeMode,
  onThemeModeChange,
  featureVisibility,
  onFeatureVisibilityChange,
  models,
  refresh,
  showAppUpdate,
}: {
  themeMode: ThemeMode;
  onThemeModeChange: (mode: ThemeMode) => void;
  featureVisibility: FeatureVisibility;
  onFeatureVisibilityChange: (visibility: FeatureVisibility) => void;
  models: ModelProfile[];
  refresh: () => Promise<void>;
  showAppUpdate: boolean;
}) {
  const [panel, setPanel] = useState<"menu" | "theme" | "features" | "models" | "updates">("menu");
  const themeOptions: Array<{ id: ThemeMode; label: string }> = [
    { id: "light", label: "浅色" },
    { id: "deep", label: "深色" },
  ];
  const primaryItems = featureItems;

  const toggleFeature = (id: PrimaryView) => {
    const enabledCount = primaryViews.filter((viewId) => featureVisibility[viewId]).length;
    if (featureVisibility[id] && enabledCount <= 1) return;
    onFeatureVisibilityChange({ ...featureVisibility, [id]: !featureVisibility[id] });
  };

  return (
    <section className="options-settings embedded-panel">
      {panel === "menu" ? (
        <div className="settings-third-menu">
          <button className="settings-menu-item" onClick={() => setPanel("theme")}>
            <Eye size={19} />
            <span>主题色</span>
          </button>
          <button className="settings-menu-item" onClick={() => setPanel("features")}>
            <Filter size={19} />
            <span>功能开关</span>
          </button>
          <button className="settings-menu-item" onClick={() => setPanel("models")}>
            <BrainCircuit size={19} />
            <span>模型设置</span>
          </button>
          {showAppUpdate && (
            <button className="settings-menu-item" onClick={() => setPanel("updates")}>
              <Download size={19} />
              <span>App 更新</span>
            </button>
          )}
        </div>
      ) : (
        <div className="settings-subpage-head">
          <button className="secondary-button" onClick={() => setPanel("menu")}>返回选项</button>
          <h3>{panel === "theme" ? "主题色" : panel === "features" ? "功能开关" : panel === "models" ? "模型设置" : "App 更新"}</h3>
        </div>
      )}
      {panel === "theme" && (
        <div className="theme-mode-grid">
          {themeOptions.map((option) => (
            <button
              key={option.id}
              className={themeMode === option.id ? "theme-mode-card active" : "theme-mode-card"}
              onClick={() => onThemeModeChange(option.id)}
            >
              <span className={`theme-swatch theme-${option.id}`} />
              <strong>{option.label}</strong>
            </button>
          ))}
        </div>
      )}
      {panel === "features" && (
        <div className="feature-toggle-list">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            return (
              <button className="feature-toggle-row" key={item.id} onClick={() => toggleFeature(item.id)}>
                <Icon size={19} />
                <span>{item.label}</span>
                <strong>{featureVisibility[item.id] ? "显示" : "隐藏"}</strong>
              </button>
            );
          })}
        </div>
      )}
      {panel === "models" && <ModelsView models={models} refresh={refresh} embedded />}
      {panel === "updates" && showAppUpdate && <AppUpdateSettingsView />}
    </section>
  );
}

function ReminderSettingsView({
  settings,
  onSettingsChange,
  permissionStatus,
  refreshNativePermissions,
}: {
  settings: ReminderSettings;
  onSettingsChange: (settings: ReminderSettings) => void;
  permissionStatus: NativePermissionStatus | null;
  refreshNativePermissions: () => Promise<NativePermissionStatus | null>;
}) {
  const [panel, setPanel] = useState<"menu" | "before" | "overdue" | "daily" | "alarm">("menu");

  const updateRule = (key: ReminderRuleKey, patch: Partial<ReminderSettings[ReminderRuleKey]>) => {
    onSettingsChange({ ...settings, [key]: { ...settings[key], ...patch } });
  };
  const updateAlarm = (patch: Partial<AlarmSettings>) => {
    onSettingsChange({ ...settings, alarm: { ...settings.alarm, ...patch } });
  };

  return (
    <section className="reminder-settings embedded-panel">
      {panel === "menu" ? (
        <div className="settings-third-menu">
          <button className="settings-menu-item" onClick={() => setPanel("before")}>
            <Clock3 size={19} />
            <span>截止前提醒</span>
          </button>
          <button className="settings-menu-item" onClick={() => setPanel("overdue")}>
            <AlertCircle size={19} />
            <span>逾期提醒</span>
          </button>
          <button className="settings-menu-item" onClick={() => setPanel("daily")}>
            <CalendarDays size={19} />
            <span>每日任务提醒</span>
          </button>
          <button className="settings-menu-item" onClick={() => setPanel("alarm")}>
            <Volume2 size={19} />
            <span>闹钟提醒与权限</span>
          </button>
        </div>
      ) : (
        <div className="settings-subpage-head">
          <button className="secondary-button" onClick={() => setPanel("menu")}>返回事件提醒</button>
          <h3>{panel === "before" ? "截止前提醒" : panel === "overdue" ? "逾期提醒" : panel === "daily" ? "每日任务提醒" : "闹钟提醒"}</h3>
        </div>
      )}
      {panel === "before" && (
        <div className="reminder-rule-list">
          <ReminderRuleEditor
            title="结束当天提醒"
            description="在事件截止当天指定时间提醒。"
            rule={settings.dueToday}
            fixedDays={0}
            onChange={(patch) => updateRule("dueToday", patch)}
          />
          <ReminderRuleEditor
            title="结束前一天提醒"
            description="在截止前 1 天指定时间提醒。"
            rule={settings.beforeOneDay}
            fixedDays={1}
            onChange={(patch) => updateRule("beforeOneDay", patch)}
          />
          <ReminderRuleEditor
            title="结束前一周提醒"
            description="在截止前 7 天指定时间提醒。"
            rule={settings.beforeOneWeek}
            fixedDays={7}
            onChange={(patch) => updateRule("beforeOneWeek", patch)}
          />
          <ReminderRuleEditor
            title="自定义提前提醒"
            description="自定义在截止前多少天、什么时间提醒。"
            rule={settings.beforeCustom}
            onChange={(patch) => updateRule("beforeCustom", patch)}
          />
        </div>
      )}
      {panel === "overdue" && (
        <div className="reminder-rule-list">
          <ReminderRuleEditor
            title="逾期未确认每日提醒"
            description="事件逾期后，如果没有完成或删除，从指定天数后开始每天提醒。"
            rule={settings.overdueDaily}
            overdue
            onChange={(patch) => updateRule("overdueDaily", patch)}
          />
        </div>
      )}
      {panel === "daily" && (
        <div className="reminder-rule-list">
          <ReminderRuleEditor
            title="今日任务每日提醒"
            description="每天在指定时间，把日历上今天需要执行的任务合并成一条 APP 提醒。"
            rule={settings.todayAgendaDaily}
            fixedDays={0}
            timeLabel="每日时间"
            hideDays
            onChange={(patch) => updateRule("todayAgendaDaily", patch)}
          />
        </div>
      )}
      {panel === "alarm" && (
        <div className="reminder-rule-list alarm-settings-list">
          <NativePermissionChecklist
            status={permissionStatus}
            onRefresh={refreshNativePermissions}
          />
          <article className="reminder-rule-card">
            <div className="reminder-rule-head">
              <div>
                <strong>强提醒弹窗</strong>
                <span>开启后，事件提醒触发时会在 APP 内弹出提醒，并可震动和播放提示音。</span>
              </div>
              <label className="switch-control">
                <input type="checkbox" checked={settings.alarm.enabled} onChange={(event) => updateAlarm({ enabled: event.target.checked })} />
                <span />
              </label>
            </div>
          </article>
          <article className="reminder-rule-card">
            <div className="reminder-rule-head">
              <div>
                <strong>播放音乐</strong>
                <span>强提醒弹窗出现时循环播放提示音，关闭弹窗后停止。</span>
              </div>
              <label className="switch-control">
                <input type="checkbox" checked={settings.alarm.sound} onChange={(event) => updateAlarm({ sound: event.target.checked })} />
                <span />
              </label>
            </div>
          </article>
          <article className="reminder-rule-card">
            <div className="reminder-rule-head">
              <div>
                <strong>震动</strong>
                <span>强提醒弹窗出现时触发手机震动，可单独关闭。</span>
              </div>
              <label className="switch-control">
                <input type="checkbox" checked={settings.alarm.vibration} onChange={(event) => updateAlarm({ vibration: event.target.checked })} />
                <span />
              </label>
            </div>
          </article>
        </div>
      )}
    </section>
  );
}

function AppUpdateSettingsView() {
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [update, setUpdate] = useState<AppUpdateInfo | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pendingInstallUrl, setPendingInstallUrl] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<ApkDownloadProgress | null>(null);
  const installAttemptRef = useRef(false);

  const checkUpdate = async () => {
    setChecking(true);
    setMessage(null);
    try {
      const result = await api.appUpdate(appVersion, appVersionCode);
      setUpdate(result);
      if (!result.has_update) {
        setMessage("当前已经是最新版本");
      } else if (!result.apk_url) {
        setMessage("发现新版本，但还没有配置安装包下载地址");
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "检查更新失败");
    } finally {
      setChecking(false);
    }
  };

  const runInstaller = async (url: string) => {
    if (installAttemptRef.current) return;
    installAttemptRef.current = true;
    setInstalling(true);
    setDownloadProgress({ downloadedBytes: 0, totalBytes: -1, percent: -1 });
    setMessage("正在下载安装包…");
    let progressHandle: { remove: () => Promise<void> } | null = null;
    try {
      progressHandle = await EventScheduleNative.addListener("apkDownloadProgress", setDownloadProgress);
      const result = await EventScheduleNative.downloadAndInstallApk({ url });
      setMessage(result.installerOpened ? "安装界面已打开，请确认安装" : "安装包已下载");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "下载安装失败");
    } finally {
      await progressHandle?.remove().catch(() => undefined);
      installAttemptRef.current = false;
      setInstalling(false);
    }
  };

  useEffect(() => {
    if (!pendingInstallUrl) return undefined;
    let active = true;
    const continueAfterPermission = async () => {
      if (document.visibilityState !== "visible" || installing) return;
      const status = await EventScheduleNative.getPermissionStatus().catch(() => null);
      if (!active || !status?.installPackages) return;
      const url = pendingInstallUrl;
      setPendingInstallUrl(null);
      await runInstaller(url);
    };
    window.addEventListener("focus", continueAfterPermission);
    document.addEventListener("visibilitychange", continueAfterPermission);
    return () => {
      active = false;
      window.removeEventListener("focus", continueAfterPermission);
      document.removeEventListener("visibilitychange", continueAfterPermission);
    };
  }, [installing, pendingInstallUrl]);

  const installUpdate = async () => {
    if (!update?.apk_url) return;
    if (!Capacitor.isNativePlatform()) {
      window.open(update.apk_url, "_blank", "noopener,noreferrer");
      return;
    }
    const status = await EventScheduleNative.getPermissionStatus().catch(() => null);
    if (!status?.installPackages) {
      setPendingInstallUrl(update.apk_url);
      setMessage("请允许事件计划安装应用，返回后将自动继续下载");
      await EventScheduleNative.openInstallPermissionSettings().catch(() => undefined);
      return;
    }
    await runInstaller(update.apk_url);
  };

  return (
    <section className="app-update-panel embedded-panel">
      <div className="app-version-card">
        <span>当前版本</span>
        <strong>v{appVersion}</strong>
        <small>版本号 {appVersionCode}</small>
      </div>
      <button className="primary-button app-update-check" onClick={() => void checkUpdate()} disabled={checking}>
        {checking ? <Loader2 className="spin" size={18} /> : <Download size={18} />}
        检查更新
      </button>
      {update && (
        <div className={update.has_update ? "app-update-result available" : "app-update-result"}>
          <div>
            <span>{update.has_update ? "发现新版本" : "已是最新"}</span>
            <strong>v{update.latest_version}</strong>
            <small>最新版本号 {update.latest_version_code}</small>
          </div>
          {update.notes && <p>{update.notes}</p>}
          {update.required && <p className="warning-line">此版本为必要更新，请尽快安装。</p>}
          {installing && downloadProgress && (
            <div className="app-update-progress" aria-live="polite">
              <div>
                <span>正在下载</span>
                <strong>{downloadProgress.percent >= 0 ? `${downloadProgress.percent}%` : formatDownloadBytes(downloadProgress.downloadedBytes)}</strong>
              </div>
              <progress
                max={100}
                value={downloadProgress.percent >= 0 ? downloadProgress.percent : undefined}
                aria-label="安装包下载进度"
              />
              <small>
                {formatDownloadBytes(downloadProgress.downloadedBytes)}
                {downloadProgress.totalBytes > 0 ? ` / ${formatDownloadBytes(downloadProgress.totalBytes)}` : ""}
              </small>
            </div>
          )}
          {update.has_update && (
            <button className="primary-button" onClick={() => void installUpdate()} disabled={!update.apk_url || installing}>
              {installing ? <Loader2 className="spin" size={18} /> : <Download size={18} />}
              {installing ? "正在下载…" : "下载并安装"}
            </button>
          )}
        </div>
      )}
      {message && <p className="inline-message">{message}</p>}
    </section>
  );
}

function formatDownloadBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 1 : 2)} MB`;
}

const butlerSuggestionFallback = [
  "给我事件安排的建议",
  "我的学习计划需要如何进行？",
  "帮我找出最近最紧急的事件",
  "我今天应该先做什么？",
  "帮我制定本周的执行顺序",
  "哪些事件可能会逾期？",
  "帮我平衡工作、学习和生活安排",
  "把大任务拆成今天可以开始的小步骤",
  "分析我最近的任务负担是否合理",
  "根据截止时间给我一份复习计划",
  "我有哪些已经完成的阶段性成果？",
  "如何减少拖延并按时完成这些事件？",
];

function formatButlerConversationTime(value: string) {
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function EventButlerView({ models, user }: { models: ModelProfile[]; user: AuthUser }) {
  const [conversations, setConversations] = useState<ButlerConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ButlerMessage[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>(butlerSuggestionFallback);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fileManagerOpen, setFileManagerOpen] = useState(false);
  const [cachedFiles, setCachedFiles] = useState<CachedButlerFile[]>([]);
  const [fileSort, setFileSort] = useState<ButlerFileSort>("modified_desc");
  const [filesLoading, setFilesLoading] = useState(false);
  const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);
  const [openingFileId, setOpeningFileId] = useState<string | null>(null);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ file: CachedButlerFile; content: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const newlyCreatedConversationIdsRef = useRef(new Set<string>());
  const defaultModel = models.find((model) => model.is_default && model.api_key_configured)
    ?? models.find((model) => model.api_key_configured)
    ?? models.find((model) => model.is_default)
    ?? models[0];
  const canChat = Boolean(defaultModel?.api_key_configured);
  const visibleSuggestions = useMemo(() => pickDailyButlerSuggestions(suggestions), [suggestions]);
  const isNativeApp = Capacitor.isNativePlatform();
  const sortedCachedFiles = useMemo(() => sortCachedButlerFiles(cachedFiles, fileSort), [cachedFiles, fileSort]);

  const refreshCachedFiles = async () => {
    if (!isNativeApp) {
      setCachedFiles([]);
      return;
    }
    setFilesLoading(true);
    try {
      const result = await EventScheduleNative.listButlerFiles({ userId: user.id });
      setCachedFiles(result.files);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "本地文件读取失败");
    } finally {
      setFilesLoading(false);
    }
  };

  useEffect(() => {
    void refreshCachedFiles();
  }, [user.id]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [items, suggestionResult] = await Promise.all([
          api.butlerConversations(),
          api.butlerSuggestions().catch(() => ({ questions: butlerSuggestionFallback })),
        ]);
        if (!active) return;
        setConversations(items);
        setSuggestions(suggestionResult.questions.length >= 4 ? suggestionResult.questions : butlerSuggestionFallback);
        setActiveConversationId((current) => current && items.some((item) => item.id === current) ? current : items[0]?.id ?? null);
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : "事件管家加载失败");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    if (!activeConversationId) {
      setMessages([]);
      return () => { active = false; };
    }
    if (newlyCreatedConversationIdsRef.current.delete(activeConversationId)) {
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    void api.butlerMessages(activeConversationId)
      .then((items) => { if (active) setMessages(items); })
      .catch((error) => { if (active) setMessage(error instanceof Error ? error.message : "对话记录加载失败"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [activeConversationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  const startConversation = async () => {
    if (creating) return null;
    setCreating(true);
    setMessage(null);
    try {
      const created = await api.createButlerConversation();
      newlyCreatedConversationIdsRef.current.add(created.id);
      setConversations((current) => [created, ...current]);
      setActiveConversationId(created.id);
      setMessages([]);
      setHistoryOpen(false);
      setMenuOpen(false);
      return created;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "新建对话失败");
      return null;
    } finally {
      setCreating(false);
    }
  };

  const openCachedFile = async (file: CachedButlerFile) => {
    if (!isNativeApp) return;
    if (openingFileId) return;
    setOpeningFileId(file.id);
    setMessage(null);
    try {
      if (isMarkdownFile(file.name, file.mimeType)) {
        const result = await EventScheduleNative.readButlerMarkdown({ userId: user.id, fileId: file.id });
        setPreviewFile({ file: result.file, content: result.content });
      } else {
        await EventScheduleNative.openButlerFile({ userId: user.id, fileId: file.id });
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "文件打开失败");
    } finally {
      setOpeningFileId(null);
    }
  };

  const downloadGeneratedFile = async (file: ButlerGeneratedFile) => {
    if (downloadingFileId) return;
    const cached = cachedFiles.find((item) => item.id === file.id);
    if (cached) {
      await openCachedFile(cached);
      return;
    }
    setDownloadingFileId(file.id);
    setMessage(null);
    try {
      const url = file.download_url.startsWith("http") ? file.download_url : `${API_BASE}${file.download_url}`;
      if (isNativeApp) {
        const downloaded = await EventScheduleNative.downloadButlerFile({
          url,
          token: getApiToken(),
          userId: user.id,
          fileId: file.id,
          name: file.name,
          mimeType: file.mime_type,
          modifiedAt: file.modified_at,
        });
        setCachedFiles((current) => [downloaded, ...current.filter((item) => item.id !== downloaded.id)]);
      } else {
        const response = await fetch(url, { headers: { Authorization: `Bearer ${getApiToken()}` } });
        if (!response.ok) throw new Error(`文件下载失败（${response.status}）`);
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = file.name;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "文件下载失败");
    } finally {
      setDownloadingFileId(null);
    }
  };

  const deleteCachedFile = async (file: CachedButlerFile) => {
    if (!isNativeApp || deletingFileId || !window.confirm(`确认删除本地文件「${file.name}」？`)) return;
    setDeletingFileId(file.id);
    setMessage(null);
    try {
      await EventScheduleNative.deleteButlerFile({ userId: user.id, fileId: file.id });
      setCachedFiles((current) => current.filter((item) => item.id !== file.id));
      if (previewFile?.file.id === file.id) setPreviewFile(null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "本地文件删除失败");
    } finally {
      setDeletingFileId(null);
    }
  };

  const sendQuestion = async (preset?: string) => {
    const content = (preset ?? input).trim();
    if (!content || sending) return;
    setSending(true);
    setMessage(null);
    if (!preset) setInput("");
    let conversationId = activeConversationId;
    if (!conversationId) {
      const created = await startConversation();
      conversationId = created?.id ?? null;
    }
    if (!conversationId) {
      setSending(false);
      return;
    }
    const temporaryId = `pending-${Date.now()}`;
    const temporaryMessage: ButlerMessage = {
      id: temporaryId,
      conversation_id: conversationId,
      role: "user",
      content,
      model_profile_id: defaultModel?.id ?? null,
      created_at: new Date().toISOString(),
      files: [],
    };
    setMessages((current) => [...current, temporaryMessage]);
    try {
      const result = await api.sendButlerMessage(conversationId, content, defaultModel?.id);
      setMessages((current) => [
        ...current.filter((item) => item.id !== temporaryId),
        result.user_message,
        result.assistant_message,
      ]);
      setConversations((current) => [
        result.conversation,
        ...current.filter((item) => item.id !== result.conversation.id),
      ]);
      if (result.warnings.length) setMessage(result.warnings.join("；"));
    } catch (error) {
      setMessages((current) => current.filter((item) => item.id !== temporaryId));
      setMessage(error instanceof Error ? error.message : "事件管家暂时无法回答");
      if (!preset) setInput(content);
    } finally {
      setSending(false);
    }
  };

  const deleteConversation = async (conversation: ButlerConversation) => {
    if (deletingId || !window.confirm(`确认删除对话「${conversation.title}」？`)) return;
    setDeletingId(conversation.id);
    setMessage(null);
    try {
      await api.deleteButlerConversation(conversation.id);
      const remaining = conversations.filter((item) => item.id !== conversation.id);
      setConversations(remaining);
      if (activeConversationId === conversation.id) {
        setActiveConversationId(remaining[0]?.id ?? null);
        setMessages([]);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "删除对话失败");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="butler-panel glass">
      <div className="butler-chat">
        <header className="butler-chat-head">
          <div className="butler-chat-title">
            <BrainCircuit size={20} />
            <strong>{conversations.find((item) => item.id === activeConversationId)?.title ?? "新对话"}</strong>
          </div>
          <div className="butler-chat-actions">
            <button className="icon-button" title="新建对话" onClick={() => void startConversation()} disabled={creating}>
              {creating ? <Loader2 className="spin" size={18} /> : <Plus size={18} />}
            </button>
            <div className="butler-more-wrap">
              <button className="icon-button" title="更多" onClick={() => setMenuOpen((current) => !current)}>
                <MoreVertical size={19} />
              </button>
              {menuOpen && (
                <>
                  <button className="butler-menu-backdrop" aria-label="关闭菜单" onClick={() => setMenuOpen(false)} />
                  <div className="butler-more-menu">
                    <button onClick={() => { setMenuOpen(false); setFileManagerOpen(true); void refreshCachedFiles(); }}>
                      <FolderOpen size={17} />
                      <span>文件管家</span>
                    </button>
                    <button onClick={() => { setMenuOpen(false); setHistoryOpen(true); }}>
                      <Clock3 size={17} />
                      <span>历史对话</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <div className="butler-messages">
          {!messages.length && !loading && !sending && (
            <div className="butler-welcome">
              <BrainCircuit size={34} />
              <h2>今天想先处理什么？</h2>
              <div className="butler-suggestions">
                {visibleSuggestions.map((suggestion) => (
                  <button key={suggestion} onClick={() => void sendQuestion(suggestion)} disabled={sending || !canChat}>
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}
          {(messages.length > 0 || sending) && <div className="butler-message-spacer" aria-hidden="true" />}
          {messages.map((item) => (
            <article className={`butler-message ${item.role}`} key={item.id}>
              <span>{item.role === "assistant" ? <BrainCircuit size={17} /> : "我"}</span>
              {item.role === "assistant" ? (
                <div className="butler-assistant-stack">
                  <div className="butler-message-content markdown-body">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.content}</ReactMarkdown>
                  </div>
                  {(item.files ?? []).map((file) => {
                    const cached = cachedFiles.some((cachedFile) => cachedFile.id === file.id);
                    return (
                      <button
                        className="butler-generated-file"
                        key={file.id}
                        onClick={() => void downloadGeneratedFile(file)}
                        disabled={Boolean(downloadingFileId || openingFileId)}
                      >
                        {butlerFileIcon(file.name, file.mime_type)}
                        <span>
                          <strong>{file.name}</strong>
                          <small>{formatButlerFileSize(file.size)} · {cached ? "已下载" : "点击下载"}</small>
                        </span>
                        {downloadingFileId === file.id || openingFileId === file.id ? <Loader2 className="spin" size={17} /> : cached ? <Eye size={17} /> : <Download size={17} />}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p>{item.content}</p>
              )}
            </article>
          ))}
          {loading && !sending && (
            <div className="butler-messages-loading">
              <Loader2 className="spin" size={17} />
              <span>正在加载会话…</span>
            </div>
          )}
          {sending && (
            <article className="butler-message assistant pending">
              <span><BrainCircuit size={17} /></span>
              <p><Loader2 className="spin" size={17} /> 正在分析事件和问题…</p>
            </article>
          )}
          <div ref={messagesEndRef} />
        </div>

        {message && <p className="inline-message butler-inline-message">{message}</p>}
        <form className="butler-composer" onSubmit={(event) => { event.preventDefault(); void sendQuestion(); }}>
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void sendQuestion();
              }
            }}
            placeholder="询问你的事件安排或任何通用问题"
            rows={2}
            maxLength={4000}
          />
          <button className="primary-button" type="submit" title="发送" disabled={sending || !input.trim() || !canChat}>
            {sending ? <Loader2 className="spin" size={19} /> : <Send size={19} />}
          </button>
        </form>
      </div>

      {historyOpen && createPortal(
        <div className="modal-layer butler-history-layer" onMouseDown={() => setHistoryOpen(false)}>
          <aside className="butler-history-drawer" onMouseDown={(event) => event.stopPropagation()}>
            <div className="butler-history-drawer-head">
              <div>
                <Clock3 size={19} />
                <div>
                  <strong>历史会话</strong>
                  <span>{conversations.length} 个会话</span>
                </div>
              </div>
              <button className="icon-button" title="关闭历史会话" onClick={() => setHistoryOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="butler-conversation-list">
              {conversations.map((conversation) => (
                <div className="butler-conversation-row" key={conversation.id}>
                  <button
                    className={activeConversationId === conversation.id ? "butler-conversation active" : "butler-conversation"}
                    onClick={() => {
                      setActiveConversationId(conversation.id);
                      setHistoryOpen(false);
                    }}
                  >
                    <span>{conversation.title}</span>
                    <small>{formatButlerConversationTime(conversation.updated_at)}</small>
                  </button>
                  <button
                    className="icon-button butler-conversation-delete"
                    title="删除对话"
                    onClick={() => void deleteConversation(conversation)}
                    disabled={Boolean(deletingId)}
                  >
                    {deletingId === conversation.id ? <Loader2 className="spin" size={14} /> : <Trash2 size={14} />}
                  </button>
                </div>
              ))}
              {!conversations.length && !loading && <span className="butler-history-empty">还没有历史对话</span>}
            </div>
          </aside>
        </div>,
        document.body,
      )}
      {fileManagerOpen && createPortal(
        <div className="modal-layer butler-history-layer" onMouseDown={() => setFileManagerOpen(false)}>
          <aside className="butler-history-drawer butler-file-drawer" onMouseDown={(event) => event.stopPropagation()}>
            <div className="butler-history-drawer-head">
              <div>
                <FolderOpen size={19} />
                <div>
                  <strong>文件管家</strong>
                  <span>{cachedFiles.length} 个本地文件</span>
                </div>
              </div>
              <button className="icon-button" title="关闭文件管家" onClick={() => setFileManagerOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="butler-file-toolbar">
              <select value={fileSort} onChange={(event) => setFileSort(event.target.value as ButlerFileSort)} aria-label="文件排序">
                <option value="modified_desc">修改时间：最新优先</option>
                <option value="modified_asc">修改时间：最早优先</option>
                <option value="type_asc">文件类型：升序</option>
                <option value="type_desc">文件类型：降序</option>
              </select>
            </div>
            <div className="butler-file-list">
              {sortedCachedFiles.map((file) => (
                <div className="butler-file-row" key={file.id}>
                  <button className="butler-file-open" onClick={() => void openCachedFile(file)} disabled={Boolean(openingFileId)}>
                    {openingFileId === file.id ? <Loader2 className="spin" size={19} /> : butlerFileIcon(file.name, file.mimeType)}
                    <span>
                      <strong>{file.name}</strong>
                      <small>{butlerFileTypeLabel(file.name)} · {formatButlerFileSize(file.size)} · {formatButlerFileTime(file.modifiedAt)}</small>
                    </span>
                  </button>
                  <button
                    className="icon-button"
                    title="删除本地文件"
                    onClick={() => void deleteCachedFile(file)}
                    disabled={Boolean(deletingFileId)}
                  >
                    {deletingFileId === file.id ? <Loader2 className="spin" size={15} /> : <Trash2 size={15} />}
                  </button>
                </div>
              ))}
              {filesLoading && <span className="butler-file-empty"><Loader2 className="spin" size={18} /> 正在读取本地文件…</span>}
              {!filesLoading && !cachedFiles.length && <span className="butler-file-empty">还没有下载到本机的文件</span>}
            </div>
          </aside>
        </div>,
        document.body,
      )}
      {previewFile && createPortal(
        <div className="modal-layer butler-file-preview-layer" onMouseDown={() => setPreviewFile(null)}>
          <section className="butler-file-preview" onMouseDown={(event) => event.stopPropagation()}>
            <header>
              <div>
                <FileText size={19} />
                <strong>{previewFile.file.name}</strong>
              </div>
              <button className="icon-button" title="关闭预览" onClick={() => setPreviewFile(null)}>
                <X size={18} />
              </button>
            </header>
            <div className="markdown-body">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{previewFile.content}</ReactMarkdown>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </section>
  );
}

function butlerFileExtension(name: string) {
  const match = name.toLowerCase().match(/\.([^.]+)$/);
  return match?.[1] ?? "file";
}

function butlerFileTypeLabel(name: string) {
  const extension = butlerFileExtension(name);
  const labels: Record<string, string> = {
    md: "Markdown",
    markdown: "Markdown",
    doc: "Word",
    docx: "Word",
    xls: "Excel",
    xlsx: "Excel",
    csv: "CSV",
    pdf: "PDF",
    txt: "文本",
    json: "JSON",
  };
  return labels[extension] ?? extension.toUpperCase();
}

function butlerFileIcon(name: string, mimeType: string) {
  const extension = butlerFileExtension(name);
  if (["xls", "xlsx", "csv"].includes(extension) || mimeType.includes("spreadsheet")) {
    return <FileSpreadsheet size={19} />;
  }
  if (["md", "markdown", "txt", "doc", "docx", "pdf"].includes(extension) || mimeType.startsWith("text/")) {
    return <FileText size={19} />;
  }
  return <FileIcon size={19} />;
}

function isMarkdownFile(name: string, mimeType: string) {
  return ["md", "markdown"].includes(butlerFileExtension(name)) || mimeType === "text/markdown";
}

function formatButlerFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes >= 100 * 1024 ? 0 : 1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function butlerFileTimestamp(value: string) {
  if (/^\d+$/.test(value)) return Number(value);
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`;
  const timestamp = Date.parse(normalized);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function formatButlerFileTime(value: string) {
  const timestamp = butlerFileTimestamp(value);
  if (!timestamp) return "未知时间";
  return new Date(timestamp).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function sortCachedButlerFiles(files: CachedButlerFile[], sort: ButlerFileSort) {
  return [...files].sort((left, right) => {
    if (sort === "modified_asc") return butlerFileTimestamp(left.modifiedAt) - butlerFileTimestamp(right.modifiedAt);
    if (sort === "modified_desc") return butlerFileTimestamp(right.modifiedAt) - butlerFileTimestamp(left.modifiedAt);
    const typeComparison = butlerFileExtension(left.name).localeCompare(butlerFileExtension(right.name), "zh-CN");
    if (typeComparison !== 0) return sort === "type_desc" ? -typeComparison : typeComparison;
    return left.name.localeCompare(right.name, "zh-CN");
  });
}

function pickDailyButlerSuggestions(questions: string[]) {
  const source = questions.length >= 4 ? questions : butlerSuggestionFallback;
  const fixed = source.slice(0, 2);
  const backup = source.slice(2);
  if (backup.length <= 2) return source.slice(0, 4);
  const dayIndex = Math.floor(Date.now() / 86_400_000);
  return [...fixed, backup[dayIndex % backup.length], backup[(dayIndex + 3) % backup.length]].slice(0, 4);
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
                <strong className={row.ok ? "permission-state ok" : "permission-state warn"}>{row.ok ? "已开启" : "需开启"}</strong>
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
    <div className="soft-modal-layer" role="dialog" aria-modal="true" onClick={onClose}>
      <section className="permission-modal" onClick={(event) => event.stopPropagation()}>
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

function ReminderRuleEditor({
  title,
  description,
  rule,
  fixedDays,
  overdue = false,
  hideDays = false,
  timeLabel = "提醒时间",
  onChange,
}: {
  title: string;
  description: string;
  rule: ReminderRule;
  fixedDays?: number;
  overdue?: boolean;
  hideDays?: boolean;
  timeLabel?: string;
  onChange: (patch: Partial<ReminderRule>) => void;
}) {
  return (
    <article className="reminder-rule-card">
      <div className="reminder-rule-head">
        <div>
          <strong>{title}</strong>
          <span>{description}</span>
        </div>
        <label className="switch-control">
          <input type="checkbox" checked={rule.enabled} onChange={(event) => onChange({ enabled: event.target.checked })} />
          <span />
        </label>
      </div>
      <div className="reminder-rule-controls">
        {!hideDays && (
          <label>
            {overdue ? "逾期后多少天开始" : "截止前多少天"}
            <input
              type="number"
              min={0}
              max={365}
              value={fixedDays ?? rule.days}
              disabled={fixedDays !== undefined}
              onChange={(event) => onChange({ days: Math.max(0, Number(event.target.value) || 0) })}
            />
          </label>
        )}
        <label>
          {timeLabel}
          <input type="time" value={rule.time} onChange={(event) => onChange({ time: event.target.value })} />
        </label>
      </div>
    </article>
  );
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

function InboxView({
  loading,
  setLoading,
  models,
  tags,
  onEventsCreated,
  onOpenEvents,
}: {
  loading: boolean;
  setLoading: (value: boolean) => void;
  models: ModelProfile[];
  tags: Tag[];
  onEventsCreated: (events: EventItem[]) => void;
  onOpenEvents: () => void;
}) {
  const [content, setContent] = useState("");
  const [result, setResult] = useState<ExtractResponse | null>(null);
  const [uploadedAssets, setUploadedAssets] = useState<UploadedAsset[]>([]);
  const [draftEditorOpen, setDraftEditorOpen] = useState(false);
  const [draftEdits, setDraftEdits] = useState<DraftEdit[]>([]);
  const [draftSourceId, setDraftSourceId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const defaultModel = models.find((model) => model.is_default) ?? models[0];
  const activeWarnings = result?.warnings ?? [];
  const uploadLabel = isAndroidBuild ? "多选上传文档 / 截图" : "上传文档 / 图片";
  const inputPlaceholder = isAndroidBuild
    ? "请输入事件文本、相关图片和文件。"
    : "粘贴通知文本，也可以直接粘贴截图。";

  const openDraftEditor = (response: ExtractResponse) => {
    setResult(response);
    setDraftSourceId(response.source.id);
    setDraftEdits(response.drafts.map((draft, index) => ({
      ...draft,
      id: `${response.source.id}-${index}`,
      selected: draft.can_create,
    })));
    setDraftEditorOpen(true);
  };

  const runExtract = async () => {
    setLoading(true);
    setMessage(null);
    try {
      const response = await api.extractText({
        content,
        source_name: "AI 收集箱文本",
        model_profile_id: defaultModel?.id,
        create_events: false,
      });
      openDraftEditor(response);
      setMessage(response.drafts.length ? `已解析出 ${response.drafts.length} 条事件，请确认后创建` : "没有解析到可创建事件");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "解析失败");
    } finally {
      setLoading(false);
    }
  };

  const uploadFiles = async (files: FileList | File[]) => {
    const uploadList = Array.from(files);
    if (!uploadList.length) return;
    setLoading(true);
    setMessage(null);
    const assets = uploadList.map((file, index) => ({
      id: `${Date.now()}-${index}-${file.name || "asset"}`,
      name: file.name || `粘贴截图 ${index + 1}`,
      kind: file.type.startsWith("image/") ? "image" as const : "document" as const,
      status: "processing" as const,
      previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
    }));
    setUploadedAssets((items) => [...assets, ...items].slice(0, 24));
    try {
      const responses: ExtractResponse[] = [];
      for (const [index, file] of uploadList.entries()) {
        const response = file.type.startsWith("image/")
          ? await api.extractImage(file, false, defaultModel?.id)
          : await api.extractDocument(file, false, defaultModel?.id);
        if (file.type.startsWith("image/")) {
          await cacheSourceImageFile(response.source.id, file);
        }
        responses.push(response);
        const assetId = assets[index].id;
        setUploadedAssets((items) => items.map((item) => (
          item.id === assetId ? { ...item, status: "done", response } : item
        )));
      }
      if (responses[0]) openDraftEditor(responses[0]);
      setMessage(`已接收 ${responses.length} 个文件，解析结果请在弹窗内确认`);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "文档解析失败";
      setUploadedAssets((items) => items.map((item) => (
        assets.some((asset) => asset.id === item.id) && item.status === "processing"
          ? { ...item, status: "error", error: errorMessage }
          : item
      )));
      setMessage(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
    if (!files.length) return;
    void uploadFiles(files);
  };

  const removeAsset = (assetId: string) => {
    const asset = uploadedAssets.find((item) => item.id === assetId);
    if (asset?.previewUrl) URL.revokeObjectURL(asset.previewUrl);
    const next = uploadedAssets.filter((item) => item.id !== assetId);
    setUploadedAssets(next);
    setResult(next.find((item) => item.response)?.response ?? null);
    setMessage(null);
  };

  return (
    <div className="inbox-layout">
      <section className="ai-panel glass">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">智能入口</p>
            <h2>粘贴通知，生成事件草稿</h2>
          </div>
          <span className={defaultModel?.api_key_configured ? "status-chip ok" : "status-chip warn"}>
            {defaultModel?.is_system ? `${defaultModel.name} 免费可用` : defaultModel?.api_key_configured ? `${defaultModel.name} 已配置` : "未配置 API Key，使用本地 fallback"}
          </span>
        </div>
        <textarea
          value={content}
          placeholder={inputPlaceholder}
          onPaste={handlePaste}
          onChange={(event) => setContent(event.target.value)}
          spellCheck={false}
        />
        {uploadedAssets.length > 0 && (
          <div className="asset-list" aria-label="已上传文件">
            {uploadedAssets.map((asset) => (
              <div className="asset-chip" key={asset.id}>
                {asset.previewUrl ? (
                  <img src={asset.previewUrl} alt={asset.name} />
                ) : (
                  <span className="asset-icon">
                    {asset.kind === "image" ? <ImageIcon size={16} /> : <FileText size={16} />}
                  </span>
                )}
                <div>
                  <strong>{asset.name}</strong>
                  <span>{asset.status === "processing" ? "解析中" : asset.status === "error" ? asset.error ?? "解析失败" : `${asset.response?.drafts.length ?? 0} 个候选事件`}</span>
                </div>
                <button className="asset-remove" title="删除文件" onClick={() => removeAsset(asset.id)}>
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="input-actions">
          <label className="upload-zone">
            <Upload size={18} />
            <span>{uploadLabel}</span>
            <input
              type="file"
              multiple
              accept=".pdf,.docx,.xlsx,.xlsm,.txt,.md,.csv,image/*"
              onChange={(event) => {
                const files = event.target.files;
                if (files) void uploadFiles(files);
                event.currentTarget.value = "";
              }}
            />
          </label>
          {isAndroidBuild && (
            <label className="upload-zone camera-capture-zone">
              <Camera size={18} />
              <span>拍照获取</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(event) => {
                  const files = event.target.files;
                  if (files) void uploadFiles(files);
                  event.currentTarget.value = "";
                }}
              />
            </label>
          )}
          <button className="primary-button ai-parse-button" disabled={loading || !content.trim()} onClick={() => void runExtract()}>
            {loading ? <Loader2 className="spin" size={18} /> : <Sparkles size={18} />}
            AI 解析
          </button>
        </div>
        <p className={message ? "inline-message" : "inline-message inline-message-placeholder"}>{message ?? " "}</p>
      </section>
      {draftEditorOpen && (
        <DraftConfirmModal
          drafts={draftEdits}
          sourceId={draftSourceId}
          tags={tags}
          loading={loading}
          fallbackUsed={Boolean(result?.fallback_used)}
          warnings={activeWarnings}
          onChange={setDraftEdits}
          onClose={() => setDraftEditorOpen(false)}
          onCreated={async (createdEvents) => {
            setDraftEditorOpen(false);
            setContent("");
            setDraftEdits([]);
            onEventsCreated(createdEvents);
            setMessage(`已创建 ${createdEvents.length} 个事件`);
            onOpenEvents();
          }}
        />
      )}
    </div>
  );
}

function DraftConfirmModal({
  drafts,
  sourceId,
  tags,
  loading,
  fallbackUsed,
  warnings,
  onChange,
  onClose,
  onCreated,
}: {
  drafts: DraftEdit[];
  sourceId: string | null;
  tags: Tag[];
  loading: boolean;
  fallbackUsed: boolean;
  warnings: string[];
  onChange: (drafts: DraftEdit[]) => void;
  onClose: () => void;
  onCreated: (events: EventItem[]) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const tagMap = useMemo(() => new Map(tags.map((item) => [item.id, item])), [tags]);
  const selectedDrafts = drafts.filter((draft) => draft.selected);

  const updateDraft = (id: string, patch: Partial<DraftEdit>) => {
    onChange(drafts.map((draft) => draft.id === id ? { ...draft, ...patch } : draft));
  };

  const createSelected = async () => {
    if (!selectedDrafts.length) {
      setMessage("请至少选择一条事件");
      return;
    }
    const invalid = selectedDrafts.find((draft) => !draft.title.trim() || !draft.deadline_at);
    if (invalid) {
      setMessage("请补齐已选择事件的标题和截止时间");
      return;
    }
    const invalidRange = selectedDrafts.find((draft) => {
      const start = new Date(draft.start_at ?? draft.issued_at ?? "");
      const deadline = new Date(draft.deadline_at ?? "");
      return Number.isFinite(start.getTime()) && Number.isFinite(deadline.getTime()) && deadline < start;
    });
    if (invalidRange) {
      setMessage("截止时间不能早于开始时间");
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const created = await api.createEventsFromDrafts({
        source_id: sourceId,
        drafts: selectedDrafts.map(({ id: _id, selected: _selected, ...draft }) => draft),
      });
      await onCreated(created);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "创建失败");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="modal-layer" role="presentation">
      <section className="draft-confirm-modal glass" role="dialog" aria-modal="true" aria-labelledby="draft-confirm-title">
        <button className="drawer-close" onClick={onClose}>×</button>
        <div className="panel-heading">
          <div>
            <p className="eyebrow">AI 创建确认</p>
            <h2 id="draft-confirm-title">确认每一条事件信息</h2>
          </div>
          <span className={fallbackUsed ? "status-chip warn" : "status-chip ok"}>{fallbackUsed ? "规则兜底" : "AI 解析"}</span>
        </div>
        {warnings.map((warning, index) => <p className="warning-line" key={`${warning}-${index}`}>{warning}</p>)}
        <div className="draft-edit-list">
          {drafts.map((draft, index) => {
            const tag = draft.matched_tag_id ? tagMap.get(draft.matched_tag_id) : null;
            return (
              <article className={draft.selected ? "draft-edit-card selected" : "draft-edit-card"} key={draft.id}>
                <label className="draft-select-line">
                  <input
                    type="checkbox"
                    checked={draft.selected}
                    onChange={(event) => updateDraft(draft.id, { selected: event.target.checked })}
                  />
                  <span>事件 {index + 1}</span>
                  <strong>{Math.round(averageConfidence(draft) * 100)}%</strong>
                </label>
                <div className="draft-edit-grid">
                  <label className="wide">
                    事件名称
                    <input value={draft.title} onChange={(event) => updateDraft(draft.id, { title: event.target.value })} />
                  </label>
                  <label>
                    开始时间
                    <input
                      type="datetime-local"
                      value={draft.start_at ? toLocalInput(draft.start_at) : draft.issued_at ? toLocalInput(draft.issued_at) : ""}
                      onChange={(event) => updateDraft(draft.id, { start_at: event.target.value ? new Date(event.target.value).toISOString() : null })}
                    />
                  </label>
                  <label>
                    截止时间
                    <input
                      type="datetime-local"
                      value={draft.deadline_at ? toLocalInput(draft.deadline_at) : ""}
                      onChange={(event) => updateDraft(draft.id, { deadline_at: event.target.value ? new Date(event.target.value).toISOString() : null })}
                    />
                  </label>
                  <label>
                    标签
                    <select value={draft.matched_tag_id ?? ""} onChange={(event) => updateDraft(draft.id, { matched_tag_id: event.target.value || null })}>
                      <option value="">未分类</option>
                      {buildTagOptions(tags, tagMap).map((item) => <option key={item.id} value={item.id}>{formatTagName(item, tagMap)}</option>)}
                    </select>
                  </label>
                  <label>
                    优先级
                    <select value={draft.priority} onChange={(event) => updateDraft(draft.id, { priority: event.target.value as Priority })}>
                      <option value="low">低</option>
                      <option value="normal">普通</option>
                      <option value="high">高</option>
                      <option value="urgent">紧急</option>
                    </select>
                  </label>
                  <label className="wide">
                    备注
                    <textarea className="small-textarea" value={draft.notes ?? ""} onChange={(event) => updateDraft(draft.id, { notes: event.target.value })} />
                  </label>
                </div>
                <div className="draft-edit-foot">
                  <span className="tag-pill" style={{ borderColor: tag?.color ?? "#d8d6d1" }}>
                    <span className="tag-dot" style={{ background: tag?.color ?? "#8f98a8" }} />
                    {tag ? formatTagName(tag, tagMap) : `${draft.tag_suggestion?.parent ?? "未分类"}${draft.tag_suggestion?.child ? `：${draft.tag_suggestion.child}` : ""}`}
                  </span>
                  {draft.warnings.map((warning) => (
                    <span className={warning.includes("未识别到具体日期") ? "draft-warning danger-text" : "draft-warning"} key={warning}>
                      {warning}
                    </span>
                  ))}
                </div>
              </article>
            );
          })}
          {!drafts.length && (
            <div className="empty-state">
              <FileText size={36} />
              <p>没有解析到可创建事件。</p>
            </div>
          )}
        </div>
        {message && <p className="warning-line">{message}</p>}
        <div className="modal-actions">
          <button className="secondary-button" onClick={onClose}>取消</button>
          <button className="primary-button" onClick={() => void createSelected()} disabled={loading || saving || !drafts.length}>
            {saving ? <Loader2 className="spin" size={18} /> : <Check size={18} />}
            创建选中事件
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

function EventsView({
  events,
  tags,
  tagMap,
  refresh,
  onEventCreated,
  onEventChanged,
  onSelect,
  onAiCreate,
  requestConfirm,
}: {
  events: EventItem[];
  tags: Tag[];
  tagMap: Map<string, Tag>;
  refresh: () => Promise<void>;
  onEventCreated: (event: EventItem) => void;
  onEventChanged: (event: EventItem) => void;
  onSelect: (event: EventItem) => void;
  onAiCreate: () => void;
  requestConfirm: (action: ConfirmAction) => void;
}) {
  const [query, setQuery] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [quickFilter, setQuickFilter] = useState<EventQuickFilter>("active");
  const [sortMode, setSortMode] = useState<EventSortMode>("deadline");
  const [showCreate, setShowCreate] = useState(false);
  const [pendingEventId, setPendingEventId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const eventTagOptions = useMemo(() => buildTagOptions(tags, tagMap), [tags, tagMap]);
  const searchableEvents = events.filter((event) => {
    const matchesQuery = !query || event.title.toLowerCase().includes(query.toLowerCase()) || event.notes?.toLowerCase().includes(query.toLowerCase());
    const matchesTag = !tagFilter || event.tag_id === tagFilter;
    return matchesQuery && matchesTag && event.status !== "trashed";
  });
  const visibleEvents = searchableEvents
    .filter((event) => matchesQuickFilter(event, quickFilter))
    .sort((left, right) => compareEvents(left, right, sortMode));
  const quickCounts: Record<EventQuickFilter, number> = {
    all: searchableEvents.length,
    active: searchableEvents.filter((event) => matchesQuickFilter(event, "active")).length,
    done: searchableEvents.filter((event) => matchesQuickFilter(event, "done")).length,
    overdue: searchableEvents.filter((event) => matchesQuickFilter(event, "overdue")).length,
  };
  const quickFilters: Array<{ id: EventQuickFilter; label: string }> = [
    { id: "all", label: "全部" },
    { id: "active", label: "进行中" },
    { id: "done", label: "已完成" },
    { id: "overdue", label: "已逾期" },
  ];
  const hasFilters = Boolean(query || tagFilter || quickFilter !== "all");

  const markDone = async (event: EventItem) => {
    if (pendingEventId) return;
    const completed = event.status === "done" || event.status === "archived";
    setPendingEventId(event.id);
    setActionMessage(null);
    try {
      const updatedEvent = await api.updateEvent(event.id, { status: completed ? "in_progress" : "done" });
      onEventChanged(updatedEvent);
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "事件状态更新失败");
    } finally {
      setPendingEventId(null);
    }
  };

  const moveToTrash = (event: EventItem) => {
    requestConfirm({
      title: "删除事件",
      body: `确认删除「${event.title}」吗？事件会先进入回收站，可以恢复。`,
      confirmText: "移入回收站",
      tone: "danger",
      onConfirm: async () => {
        setPendingEventId(event.id);
        setActionMessage(null);
        try {
          await api.deleteEvent(event.id);
          onEventChanged({ ...event, status: "trashed", updated_at: new Date().toISOString() });
        } catch (error) {
          setActionMessage(error instanceof Error ? error.message : "事件删除失败");
          throw error;
        } finally {
          setPendingEventId(null);
        }
      },
    });
  };

  return (
    <section className="table-panel glass">
      <div className="toolbar">
        <div className="toolbar-left event-filter-bar">
          <div className="search-box">
            <Search size={18} />
            <input placeholder="搜索事件、备注" value={query} onChange={(event) => setQuery(event.target.value)} />
          </div>
          <select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
            <option value="">类型</option>
            {eventTagOptions.map((tag) => <option key={tag.id} value={tag.id}>{formatTagName(tag, tagMap)}</option>)}
          </select>
          <select value={sortMode} onChange={(event) => setSortMode(event.target.value as EventSortMode)}>
            <option value="deadline">时间</option>
            <option value="remaining">剩余时间</option>
            <option value="created">创建时间</option>
          </select>
        </div>
        <div className="toolbar-actions events-toolbar-actions">
          <CloudRefreshButton refresh={refresh} />
          <button className="secondary-button" onClick={onAiCreate}>
            <Sparkles size={18} />
            AI 创建
          </button>
          <button className="primary-button" onClick={() => setShowCreate(true)}>
            <Plus size={18} />
            普通创建
          </button>
        </div>
      </div>
      <div className="quick-filter-row" aria-label="事件快速筛选">
        <div className="event-status-chip-group">
          {quickFilters.map((filter) => (
            <button
              key={filter.id}
              className={quickFilter === filter.id ? "quick-filter-chip active" : "quick-filter-chip"}
              onClick={() => setQuickFilter(filter.id)}
            >
              <span>{filter.label}</span>
              <strong>{quickCounts[filter.id]}</strong>
            </button>
          ))}
        </div>
        <div className="event-tag-strip" aria-label="按标签筛选事件">
          <button
            className={!tagFilter ? "event-tag-button active" : "event-tag-button"}
            onClick={() => setTagFilter("")}
            title="全部标签"
          >
            <span className="event-tag-color all" />
            <span>全部</span>
          </button>
          {eventTagOptions.map((tag) => (
            <button
              className={tagFilter === tag.id ? "event-tag-button active" : "event-tag-button"}
              key={tag.id}
              onClick={() => setTagFilter(tag.id)}
              title={formatTagName(tag, tagMap)}
            >
              <span className="event-tag-color" style={{ background: tag.color || "#8f98a8" }} />
              <span>{tag.parent_id ? formatTagName(tag, tagMap) : tag.name}</span>
            </button>
          ))}
        </div>
      </div>
      {actionMessage && <p className="inline-message warning-line event-action-message">{actionMessage}</p>}
      <div className="event-card-grid">
        {visibleEvents.map((event) => (
          <EventOverviewCard
            key={event.id}
            event={event}
            tagMap={tagMap}
            onSelect={onSelect}
            onMarkDone={markDone}
            onTrash={moveToTrash}
            actionBusy={pendingEventId === event.id}
          />
        ))}
        {!visibleEvents.length && (
          <div className="empty-state event-empty">
            <ListChecks size={36} />
            <strong>{hasFilters ? "没有符合筛选的事件" : "暂无事件"}</strong>
            <p>{hasFilters ? "调整关键词、标签或快速视图后再查看。" : "创建事件后会在这里按紧急程度排列。"}</p>
          </div>
        )}
      </div>
      {showCreate && (
        <CreateEventModal
          tags={tags}
          onClose={() => setShowCreate(false)}
          onCreated={async (createdEvent) => {
            onEventCreated(createdEvent);
            setShowCreate(false);
          }}
        />
      )}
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
        <span className="confidence-pill">置信度 {Math.round(event.confidence * 100)}%</span>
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
        <span>开始：{formatDateTime(event.start_at ?? event.issued_at)}</span>
        <span>截止：{formatDateTime(event.deadline_at)}</span>
        <span>紧急：{event.urgency_level}</span>
        <span>优先级：{priorityLabel[event.priority]}</span>
        <span>置信度：{Math.round(event.confidence * 100)}%</span>
        {event.location && <span>地点：{event.location}</span>}
        {event.notes && <span>备注：{event.notes}</span>}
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
  const now = new Date();
  const initialIssued = initialDate ? new Date(initialDate) : new Date(now);
  const initialDeadline = initialDate ? new Date(initialDate) : new Date(now);
  if (initialDate) {
    initialIssued.setHours(9, 0, 0, 0);
    initialDeadline.setHours(18, 0, 0, 0);
  } else {
    initialDeadline.setDate(initialDeadline.getDate() + 1);
    initialDeadline.setHours(18, 0, 0, 0);
  }

  const [title, setTitle] = useState("");
  const [startAt, setStartAt] = useState(toLocalInput(initialIssued.toISOString()));
  const [deadlineAt, setDeadlineAt] = useState(toLocalInput(initialDeadline.toISOString()));
  const [tagId, setTagId] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const tagMap = useMemo(() => new Map(tags.map((tag) => [tag.id, tag])), [tags]);

  const create = async () => {
    if (!title.trim()) {
      setMessage("请填写事件名称");
      return;
    }
    const start = new Date(startAt);
    const deadline = new Date(deadlineAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(deadline.getTime())) {
      setMessage("请填写有效时间");
      return;
    }
    if (deadline < start) {
      setMessage("截止时间不能早于开始时间");
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      const createdEvent = await api.createEvent({
        title: title.trim(),
        deadline_at: deadline.toISOString(),
        start_at: start.toISOString(),
        tag_id: tagId || null,
        priority,
        location: location.trim() || null,
        notes: notes.trim() || null,
        confidence: 1,
        extraction_method: "manual",
        participants: [],
        warnings: [],
      });
      await onCreated(createdEvent);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "创建失败");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="modal-layer" role="presentation">
      <section className="create-modal glass" role="dialog" aria-modal="true" aria-labelledby="create-event-title">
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
            <label>
              任务开始时间
              <input type="datetime-local" value={startAt} onChange={(event) => setStartAt(event.target.value)} />
            </label>
            <label>
              事件截止时间
              <input type="datetime-local" value={deadlineAt} onChange={(event) => setDeadlineAt(event.target.value)} />
            </label>
            <label>
              标签
              <select value={tagId} onChange={(event) => setTagId(event.target.value)}>
                <option value="">未分类</option>
                {buildTagOptions(tags, tagMap).map((tag) => <option key={tag.id} value={tag.id}>{formatTagName(tag, tagMap)}</option>)}
              </select>
            </label>
            <label>
              优先级
              <select value={priority} onChange={(event) => setPriority(event.target.value as Priority)}>
                <option value="low">低</option>
                <option value="normal">普通</option>
                <option value="high">高</option>
                <option value="urgent">紧急</option>
              </select>
            </label>
            <label className="wide">
              地点
              <input value={location} onChange={(event) => setLocation(event.target.value)} placeholder="可选" />
            </label>
            <label className="wide">
              备注
              <textarea className="small-textarea" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="可补充来源、要求或提醒信息" />
            </label>
          </div>
          {message && <p className="warning-line">{message}</p>}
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
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await action.onConfirm();
      onClose();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "操作失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="modal-layer" role="presentation">
      <section className="confirm-modal glass" role="dialog" aria-modal="true">
        <button className="drawer-close" onClick={onClose}>×</button>
        <div className={action.tone === "danger" ? "confirm-icon danger-bg" : "confirm-icon"}>
          <AlertCircle size={24} />
        </div>
        <h2>{action.title}</h2>
        <p>{action.body}</p>
        {message && <p className="warning-line">{message}</p>}
        <div className="modal-actions">
          <button className="secondary-button" onClick={onClose}>取消</button>
          <button className={action.tone === "danger" ? "danger-button" : "primary-button"} onClick={() => void run()} disabled={busy}>
            {busy ? <Loader2 className="spin" size={18} /> : <Trash2 size={18} />}
            {action.confirmText}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

function CalendarView({
  events,
  tags,
  tagMap,
  onSelect,
  refresh,
  onEventCreated,
  onOpenGantt,
}: {
  events: EventItem[];
  tags: Tag[];
  tagMap: Map<string, Tag>;
  onSelect: (event: EventItem) => void;
  refresh: () => Promise<void>;
  onEventCreated: (event: EventItem) => void;
  onOpenGantt: () => void;
}) {
  const [query, setQuery] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [createDate, setCreateDate] = useState<Date | null>(null);
  const [selectedDate, setSelectedDate] = useState(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return today;
  });
  const [anchorDate, setAnchorDate] = useState(() => {
    const date = new Date();
    date.setDate(1);
    date.setHours(0, 0, 0, 0);
    return date;
  });
  const calendarSwipeRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const calendarSwipeClickRef = useRef(false);
  const isWebCalendar = import.meta.env.MODE !== "android";
  const calendarTagOptions = useMemo(() => buildTagOptions(tags, tagMap), [tags, tagMap]);
  const filtered = events.filter((event) => {
    const normalizedQuery = query.trim().toLowerCase();
    const matchesQuery = !normalizedQuery || event.title.toLowerCase().includes(normalizedQuery) || event.notes?.toLowerCase().includes(normalizedQuery);
    const matchesTag = !tagFilter || event.tag_id === tagFilter;
    return matchesQuery && matchesTag && matchesStatusFilter(event, statusFilter);
  });
  const days = useMemo(
    () => isWebCalendar ? buildCurrentMonthCalendarDays(anchorDate) : buildCalendarDays(anchorDate),
    [anchorDate, isWebCalendar],
  );
  const eventsByDate = useMemo(() => groupEventsByDeadlineDate(filtered), [filtered]);
  const selectedEvents = eventsByDate.get(dateKey(selectedDate)) ?? [];
  const monthTitle = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" }).format(anchorDate);

  const moveMonth = (offset: number) => {
    setAnchorDate((current) => {
      const next = new Date(current);
      next.setMonth(next.getMonth() + offset);
      next.setDate(1);
      if (isWebCalendar) {
        const selectedDay = selectedDate.getDate();
        const daysInNextMonth = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
        const nextSelected = new Date(next);
        nextSelected.setDate(Math.min(selectedDay, daysInNextMonth));
        nextSelected.setHours(0, 0, 0, 0);
        setSelectedDate(nextSelected);
      }
      return next;
    });
  };

  const handleCalendarPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse") return;
    calendarSwipeClickRef.current = false;
    calendarSwipeRef.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handleCalendarPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = calendarSwipeRef.current;
    calendarSwipeRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (!start || start.pointerId !== event.pointerId) return;

    const deltaX = event.clientX - start.x;
    const deltaY = event.clientY - start.y;
    if (Math.abs(deltaX) < 48 || Math.abs(deltaX) < Math.abs(deltaY) * 1.35) return;
    calendarSwipeClickRef.current = true;
    moveMonth(deltaX < 0 ? 1 : -1);
  };

  const goToday = () => {
    const today = new Date();
    const selected = new Date();
    selected.setHours(0, 0, 0, 0);
    today.setDate(1);
    today.setHours(0, 0, 0, 0);
    setAnchorDate(today);
    setSelectedDate(selected);
  };

  return (
    <section className="calendar-panel glass">
      <div className="calendar-appbar">
        {isWebCalendar ? (
          <>
            <div className="calendar-month-controls">
              <button className="icon-button calendar-arrow" title="上月" onClick={() => moveMonth(-1)}>‹</button>
              <button className="icon-button calendar-arrow" title="下月" onClick={() => moveMonth(1)}>›</button>
            </div>
            <h2>{monthTitle}</h2>
            <button className="secondary-button calendar-gantt-entry" onClick={onOpenGantt} title="打开甘特图">
              <ChartNoAxesGantt size={17} />
              <span>甘特图</span>
            </button>
            <div className="calendar-tag-strip" aria-label="按标签筛选事件">
              <button
                className={!tagFilter ? "calendar-tag-button active" : "calendar-tag-button"}
                onClick={() => setTagFilter("")}
                title="全部标签"
              >
                <span className="calendar-tag-color all" />
                <span>全部</span>
              </button>
              {calendarTagOptions.map((tag) => (
                <button
                  className={tagFilter === tag.id ? "calendar-tag-button active" : "calendar-tag-button"}
                  key={tag.id}
                  onClick={() => setTagFilter(tag.id)}
                  title={formatTagName(tag, tagMap)}
                >
                  <span className="calendar-tag-color" style={{ background: tag.color || "#8f98a8" }} />
                  <span>{tag.parent_id ? formatTagName(tag, tagMap) : tag.name}</span>
                </button>
              ))}
            </div>
            <div className="calendar-app-actions">
              <button className="icon-button" title="今天" onClick={goToday}><CalendarDays size={20} /></button>
            </div>
          </>
        ) : (
          <>
            <div className="calendar-mobile-month-nav">
              <button className="icon-button calendar-arrow" title="上月" onClick={() => moveMonth(-1)}>‹</button>
              <h2>{monthTitle}</h2>
              <button className="icon-button calendar-arrow" title="下月" onClick={() => moveMonth(1)}>›</button>
            </div>
            <button className="secondary-button calendar-gantt-entry" onClick={onOpenGantt} title="打开甘特图">
              <ChartNoAxesGantt size={17} />
              <span>甘特图</span>
            </button>
            <div className="calendar-app-actions">
              <button className="icon-button" title="今天" onClick={goToday}><CalendarDays size={20} /></button>
            </div>
          </>
        )}
      </div>
      <div className="calendar-search-row">
        <div className="search-box calendar-search">
          <Search size={18} />
          <input placeholder="搜索事件" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
          <option value="">全部标签</option>
          {calendarTagOptions.map((tag) => <option key={tag.id} value={tag.id}>{formatTagName(tag, tagMap)}</option>)}
        </select>
        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}>
          <option value="all">全部</option>
          <option value="active">进行中</option>
          <option value="done">已完成</option>
          <option value="overdue">已逾期</option>
        </select>
      </div>
      <div
        className="wechat-calendar-grid"
        onPointerDown={handleCalendarPointerDown}
        onPointerUp={handleCalendarPointerUp}
        onPointerCancel={() => {
          calendarSwipeRef.current = null;
        }}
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
        {days.map((day, index) => {
          if (!day) {
            return <div className="wechat-calendar-empty" key={`blank-${index}`} aria-hidden="true" />;
          }
          const dayEvents = eventsByDate.get(dateKey(day)) ?? [];
          const today = isSameDay(day, new Date());
          const selected = isSameDay(day, selectedDate);
          return (
            <button
              className={[
                "wechat-calendar-day",
                today ? "today" : "",
                selected ? "selected" : "",
              ].filter(Boolean).join(" ")}
              key={day.toISOString()}
              onClick={() => {
                const nextSelected = new Date(day);
                nextSelected.setHours(0, 0, 0, 0);
                setSelectedDate(nextSelected);
              }}
            >
              <span className="wechat-day-number">{day.getDate()}</span>
              <span className="wechat-day-sub">{today ? "今天" : formatShortWeekday(day)}</span>
              {dayEvents.length > 0 && <span className="deadline-dot" aria-label={`${dayEvents.length} 个相关事件`} />}
            </button>
          );
        })}
      </div>
      <div className="calendar-day-agenda">
        <div className="calendar-agenda-head">
          <h3>{formatAgendaDate(selectedDate)}</h3>
          <div className="calendar-agenda-actions">
            <CloudRefreshButton refresh={refresh} />
            <button className="secondary-button" onClick={() => setCreateDate(new Date(selectedDate))}>
              <Plus size={16} />
              创建
            </button>
          </div>
        </div>
        <div className="calendar-agenda-list">
          {selectedEvents.map((event) => {
            const tag = event.tag_id ? tagMap.get(event.tag_id) : null;
            return (
              <button className={remainingSeconds(event) < 0 ? "agenda-event overdue" : "agenda-event"} key={event.id} onClick={() => onSelect(event)}>
                <span className="tag-dot" style={{ background: tag?.color ?? "#8f98a8" }} />
                <div>
                  <strong><ImageSourceBadge event={event} />{event.title}</strong>
                  <span>{formatDateRange(event)} · {tag ? formatTagName(tag, tagMap) : "未分类"}</span>
                </div>
              </button>
            );
          })}
          {!selectedEvents.length && (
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
    </section>
  );
}

function GanttView({
  events,
  tags,
  tagMap,
  onSelect,
  refresh,
  onEventChanged,
  onBackToCalendar,
}: {
  events: EventItem[];
  tags: Tag[];
  tagMap: Map<string, Tag>;
  onSelect: (event: EventItem) => void;
  refresh: () => Promise<void>;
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
          <select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
            <option value="">全部标签</option>
            {buildTagOptions(tags, tagMap).map((tag) => <option key={tag.id} value={tag.id}>{formatTagName(tag, tagMap)}</option>)}
          </select>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}>
            <option value="all">全部</option>
            <option value="active">进行中</option>
            <option value="done">已完成</option>
            <option value="overdue">已逾期</option>
          </select>
        </div>
        <CloudRefreshButton refresh={refresh} />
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

function TagsView({
  tags,
  events,
  tagMap,
  refresh,
  onSelect,
  embedded = false,
}: {
  tags: Tag[];
  events: EventItem[];
  tagMap: Map<string, Tag>;
  refresh: () => Promise<void>;
  onSelect: (event: EventItem) => void;
  embedded?: boolean;
}) {
  const [parentName, setParentName] = useState("");
  const [parentColor, setParentColor] = useState("#6E7BFF");
  const [activeParentId, setActiveParentId] = useState<string | null>(null);
  const [selectedParentId, setSelectedParentId] = useState<string | null>(null);
  const [childName, setChildName] = useState("");
  const [childColor, setChildColor] = useState("#6E7BFF");
  const [message, setMessage] = useState<string | null>(null);
  const parents = tags.filter((tag) => !tag.parent_id);
  const childrenByParent = new Map<string, Tag[]>();
  for (const tag of tags.filter((item) => item.parent_id)) {
    childrenByParent.set(tag.parent_id!, [...(childrenByParent.get(tag.parent_id!) ?? []), tag]);
  }
  const visibleEvents = events.filter((event) => event.status !== "trashed");
  const countByTag = new Map<string, number>();
  for (const event of visibleEvents) {
    if (!event.tag_id) continue;
    countByTag.set(event.tag_id, (countByTag.get(event.tag_id) ?? 0) + 1);
  }
  const eventsForParentTag = (parent: Tag) => {
    const childIds = new Set((childrenByParent.get(parent.id) ?? []).map((child) => child.id));
    return visibleEvents
      .filter((event) => event.tag_id === parent.id || Boolean(event.tag_id && childIds.has(event.tag_id)))
      .sort((left, right) => compareEvents(left, right, "deadline"));
  };
  const selectedParent = selectedParentId ? tags.find((tag) => tag.id === selectedParentId) ?? null : null;
  const selectedParentChildren = selectedParent ? childrenByParent.get(selectedParent.id) ?? [] : [];
  const selectedParentEvents = selectedParent ? eventsForParentTag(selectedParent) : [];

  const createParent = async () => {
    if (!parentName.trim()) {
      setMessage("请填写父标签名称");
      return;
    }
    setMessage(null);
    await api.createTag({ name: parentName.trim(), color: parentColor, parent_id: null });
    setParentName("");
    await refresh();
  };

  const createChild = async (parent: Tag) => {
    if (!childName.trim()) {
      setMessage("请填写子标签名称");
      return;
    }
    setMessage(null);
    await api.createTag({ name: childName.trim(), color: childColor || parent.color, parent_id: parent.id });
    setChildName("");
    setActiveParentId(null);
    await refresh();
  };

  const deleteTag = async (tag: Tag) => {
    setMessage(null);
    try {
      await api.deleteTag(tag.id);
      await refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "删除标签失败");
    }
  };

  const renderChildTagStrip = (parent: Tag, children: Tag[], className = "") => (
    <div className={`tag-child-strip ${className}`.trim()} aria-label={`${parent.name} 的子标签`}>
      {children.map((child) => (
        <span className="tag-child-chip" key={child.id} title={`${parent.name}：${child.name}`}>
          <span className="tag-dot" style={{ background: child.color || parent.color }} />
          <span>{child.name} · {countByTag.get(child.id) ?? 0}</span>
          <button
            className="child-tag-delete"
            title={`删除 ${parent.name}：${child.name}`}
            onClick={(event) => {
              event.stopPropagation();
              void deleteTag(child);
            }}
          >
            <Trash2 size={12} />
          </button>
        </span>
      ))}
      {!children.length && <span className="tag-child-empty">暂无子标签</span>}
    </div>
  );

  return (
    <section className={embedded ? "tag-manager embedded-panel" : "tag-manager glass"}>
      {selectedParent ? (
        <div className="tag-events-page">
          <div className="settings-subpage-head tag-events-head">
            <button className="secondary-button" onClick={() => setSelectedParentId(null)}>返回标签</button>
            <div className="tag-events-title">
              <h3>{selectedParent.name}</h3>
              <span>{selectedParentEvents.length} 个事件，包含子标签</span>
            </div>
            {renderChildTagStrip(selectedParent, selectedParentChildren, "tag-events-child-strip")}
          </div>
          <div className="event-card-grid tag-event-card-grid">
            {selectedParentEvents.map((event) => (
              <EventOverviewCard
                key={event.id}
                event={event}
                tagMap={tagMap}
                onSelect={onSelect}
                readOnly
              />
            ))}
            {!selectedParentEvents.length && (
              <div className="empty-state event-empty">
                <ListChecks size={36} />
                <strong>这个标签下暂无事件</strong>
                <p>父标签及其子标签产生的事件会汇总在这里。</p>
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="tag-create">
            <input placeholder="新建父标签，例如：运动" value={parentName} onChange={(event) => setParentName(event.target.value)} />
            <input type="color" value={parentColor} onChange={(event) => setParentColor(event.target.value)} title="父标签颜色" />
            <button className="primary-button" onClick={() => void createParent()}>
              <Plus size={18} />
              创建父标签
            </button>
          </div>
          {message && <p className="warning-line">{message}</p>}
          <div className="tag-tree">
            {parents.map((parent) => {
              const children = childrenByParent.get(parent.id) ?? [];
              const parentEvents = eventsForParentTag(parent);
              return (
                <div className={`tag-family${activeParentId === parent.id ? " is-adding" : ""}`} key={parent.id}>
                  <div className="tag-family-head">
                    <button
                      className="tag-add-tile"
                      title={`在 ${parent.name} 下新建子标签`}
                      style={{ "--tag-color": parent.color } as React.CSSProperties}
                      onClick={() => {
                        setActiveParentId(activeParentId === parent.id ? null : parent.id);
                        setChildColor(parent.color);
                      }}
                    >
                      <Plus size={20} />
                    </button>
                    <button className="tag-family-title" onClick={() => setSelectedParentId(parent.id)}>
                      <strong>{parent.name}</strong>
                      <span>{children.length} 个子标签 · {parentEvents.length} 个事件</span>
                    </button>
                    {renderChildTagStrip(parent, children, "tag-family-child-strip")}
                    <button className="mini-button danger tag-delete-button" title={`删除 ${parent.name}`} onClick={() => void deleteTag(parent)}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                  {activeParentId === parent.id && (
                    <div className="child-create-row">
                      <input placeholder={`创建 ${parent.name} 的子标签`} value={childName} onChange={(event) => setChildName(event.target.value)} />
                      <input type="color" value={childColor} onChange={(event) => setChildColor(event.target.value)} />
                      <button className="secondary-button" onClick={() => void createChild(parent)}>
                        <Plus size={16} />
                        添加
                      </button>
                    </div>
                  )}
                  <div
                    className="tag-event-preview"
                    role="button"
                    tabIndex={0}
                    aria-label={`查看 ${parent.name} 下的全部事件`}
                    onClick={() => setSelectedParentId(parent.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setSelectedParentId(parent.id);
                      }
                    }}
                  >
                    {parentEvents.map((event) => (
                      <span className="tag-event-preview-row" key={event.id}>{event.title}</span>
                    ))}
                    {!parentEvents.length && <span className="tag-event-preview-empty">暂无事件</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

function ModelsView({ models, refresh, embedded = false }: { models: ModelProfile[]; refresh: () => Promise<void>; embedded?: boolean }) {
  const defaultModel = models.find((model) => model.is_default) ?? models[0];
  const [draft, setDraft] = useState<ModelDraft>(() => modelDraftFromPreset(MODEL_PRESETS[0]));
  const [editingModel, setEditingModel] = useState<ModelProfile | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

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
        <div>
          <p className="eyebrow">Model Providers</p>
          <h2>模型配置</h2>
        </div>
        <div className="model-toolbar-actions">
          <button className="secondary-button" onClick={() => void test()} disabled={testing || !defaultModel}>
            {testing && testingId === defaultModel?.id ? <Loader2 className="spin" size={18} /> : <BrainCircuit size={18} />}
            测试默认
          </button>
          <button className="model-add-button" title="新建模型" onClick={openCreate}>
            <Plus size={24} />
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
}) {
  const isEditing = Boolean(editingModel);
  const defaultLocked = Boolean(editingModel?.is_default || (!isEditing && modelsCount === 0));
  const canSave = Boolean(draft.name.trim() && draft.provider.trim() && draft.baseUrl.trim() && draft.modelId.trim());

  return createPortal(
    <div className="modal-layer" onMouseDown={onClose}>
      <div className="create-modal model-editor-modal" onMouseDown={(event) => event.stopPropagation()}>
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
              Provider 名称
              <input value={draft.name} onChange={(event) => onDraftChange({ ...draft, name: event.target.value })} />
            </label>
            <label>
              Provider ID
              <input value={draft.provider} onChange={(event) => onDraftChange({ ...draft, provider: event.target.value })} />
            </label>
            <label className="wide">
              Base URL
              <input value={draft.baseUrl} onChange={(event) => onDraftChange({ ...draft, baseUrl: event.target.value })} />
            </label>
            <label>
              Model ID
              <input value={draft.modelId} onChange={(event) => onDraftChange({ ...draft, modelId: event.target.value })} />
            </label>
            <label>
              超时秒数
              <input type="number" min={5} max={180} value={draft.timeoutSeconds} onChange={(event) => onDraftChange({ ...draft, timeoutSeconds: Number(event.target.value) })} />
            </label>
            <label>
              Temperature
              <input type="number" min={0} max={2} step={0.1} value={draft.temperature} onChange={(event) => onDraftChange({ ...draft, temperature: Number(event.target.value) })} />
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
          <div className="capability-matrix">
            <CapabilityToggle
              icon={Eye}
              label="原生图片能力"
              enabled={draft.supportsVision}
              fallback="模型不接收图片"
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
              fallback="模型不接收音频"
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
          {message && <p className="inline-message model-editor-message">{message}</p>}
        </div>

        <div className="modal-actions">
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
  { name: "DeepSeek", provider: "deepseek", baseUrl: "https://api.deepseek.com", modelId: "deepseek-v4-flash", supportsVision: false, supportsAudio: false },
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
    useOcr: true,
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
  event,
  tags,
  tagMap,
  onClose,
  onEventChanged,
  variant = "drawer",
}: {
  event: EventItem;
  tags: Tag[];
  tagMap: Map<string, Tag>;
  onClose: () => void;
  onEventChanged: (event: EventItem) => void;
  variant?: "drawer" | "gantt-fullscreen";
}) {
  const [title, setTitle] = useState(event.title);
  const [deadline, setDeadline] = useState(toLocalInput(event.deadline_at));
  const [start, setStart] = useState(toLocalInput(event.start_at ?? event.issued_at));
  const currentTag = event.tag_id ? tagMap.get(event.tag_id) : null;
  const currentTagIsSelectable = Boolean(currentTag && !currentTag.deleted_at);
  const [tagId, setTagId] = useState(currentTagIsSelectable ? event.tag_id ?? "" : "");
  const [tagTouched, setTagTouched] = useState(false);
  const [status, setStatus] = useState<EventItem["status"]>(event.status);
  const [priority, setPriority] = useState<EventItem["priority"]>(event.priority);
  const [notes, setNotes] = useState(event.notes ?? "");
  const [message, setMessage] = useState<string | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [sourceImageUrl, setSourceImageUrl] = useState<string | null>(null);
  const [imagePreviewOpen, setImagePreviewOpen] = useState(false);
  const selectedTag = tagId ? tagMap.get(tagId) : null;

  useEffect(() => {
    const nextTag = event.tag_id ? tagMap.get(event.tag_id) : null;
    setTitle(event.title);
    setDeadline(toLocalInput(event.deadline_at));
    setStart(toLocalInput(event.start_at ?? event.issued_at));
    setTagId(nextTag && !nextTag.deleted_at ? event.tag_id ?? "" : "");
    setTagTouched(false);
    setStatus(event.status);
    setPriority(event.priority);
    setNotes(event.notes ?? "");
    setMessage(null);
  }, [event.id, event.title, event.deadline_at, event.start_at, event.issued_at, event.tag_id, event.status, event.priority, event.notes, tagMap]);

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
    const startDate = new Date(start);
    const deadlineDate = new Date(deadline);
    if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(deadlineDate.getTime())) {
      setMessage("请填写有效时间");
      return;
    }
    if (deadlineDate < startDate) {
      setMessage("截止时间不能早于开始时间");
      return;
    }
    const payload: Record<string, unknown> = {
      title,
      deadline_at: deadlineDate.toISOString(),
      start_at: startDate.toISOString(),
      status,
      priority,
      notes,
    };
    if (tagTouched) {
      payload.tag_id = tagId || null;
    }
    const updatedEvent = await api.updateEvent(event.id, payload);
    onEventChanged(updatedEvent);
    onClose();
  };

  const removeEvent = async () => {
    const confirmed = window.confirm(`确认删除「${event.title}」吗？事件会进入回收站。`);
    if (!confirmed) return;
    await api.deleteEvent(event.id);
    onEventChanged({ ...event, status: "trashed", updated_at: new Date().toISOString() });
    onClose();
  };

  return (
    <aside className={variant === "gantt-fullscreen" ? "drawer glass gantt-fullscreen-editor" : "drawer glass"} onClick={(event) => event.stopPropagation()}>
      <div className="drawer-header">
        <button className="drawer-close" onClick={onClose}>×</button>
        <p className="eyebrow">事件详情</p>
        <h2><ImageSourceBadge event={event} />{event.title}</h2>
        <UrgencyBadge level={event.urgency_level} />
      </div>
      <div className="drawer-body">
        <label>
          事件名称
          <input value={title} onChange={(change) => setTitle(change.target.value)} />
        </label>
        {message && <p className="warning-line">{message}</p>}
        <div className="drawer-static-meta">
          <span>通知下发时间</span>
          <strong>{formatDateTime(event.issued_at)}</strong>
        </div>
        <div className="drawer-time-grid">
          <label>
            开始时间
            <input type="datetime-local" value={start} onChange={(change) => setStart(change.target.value)} />
          </label>
          <label>
            截止时间
            <input type="datetime-local" value={deadline} onChange={(change) => setDeadline(change.target.value)} />
          </label>
        </div>
        <label>
          标签
          <select
            value={tagId}
            onChange={(change) => {
              setTagTouched(true);
              setTagId(change.target.value);
            }}
          >
            <option value="">未分类</option>
            {buildTagOptions(tags, tagMap).map((item) => <option key={item.id} value={item.id}>{formatTagName(item, tagMap)}</option>)}
          </select>
        </label>
        <div className="drawer-time-grid">
          <label>
            状态
            <select value={status} onChange={(change) => setStatus(change.target.value as EventItem["status"])}>
              <option value="pending">待处理</option>
              <option value="in_progress">进行中</option>
              <option value="done">已完成</option>
            </select>
          </label>
          <label>
            优先级
            <select value={priority} onChange={(change) => setPriority(change.target.value as EventItem["priority"])}>
              <option value="low">低</option>
              <option value="normal">普通</option>
              <option value="high">高</option>
              <option value="urgent">紧急</option>
            </select>
          </label>
        </div>
        <label>
          备注
          <textarea className="small-textarea drawer-notes" value={notes} onChange={(change) => setNotes(change.target.value)} />
        </label>
        <div className="source-box">
          <strong>来源证据</strong>
          {sourceImageUrl && (
            <button className="source-image-button" type="button" onClick={() => setImagePreviewOpen(true)} title="放大查看来源图片">
              <img className="source-image-preview" src={sourceImageUrl} alt="来源图片" />
            </button>
          )}
          <p>{event.source_quote || source?.content_text || "暂无证据片段"}</p>
        </div>
      </div>
      <div className="drawer-footer">
        <span className="tag-pill" style={{ borderColor: selectedTag?.color ?? "#8f98a8" }}>
          <span className="tag-dot" style={{ background: selectedTag?.color ?? "#8f98a8" }} />
          {selectedTag ? formatTagName(selectedTag, tagMap) : "未分类"}
        </span>
        <button className="secondary-button danger drawer-delete-button" onClick={() => void removeEvent()}>
          <Trash2 size={18} />
          删除
        </button>
        <button className="primary-button" onClick={() => void save()}>
          <Pencil size={18} />
          保存
        </button>
      </div>
      {sourceImageUrl && imagePreviewOpen && createPortal(
        <ImagePreviewModal imageUrl={sourceImageUrl} title={source?.original_name ?? event.title} onClose={() => setImagePreviewOpen(false)} />,
        document.body,
      )}
    </aside>
  );
}

function ImagePreviewModal({ imageUrl, title, onClose }: { imageUrl: string; title: string; onClose: () => void }) {
  useEffect(() => {
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener(appBackEventName, onBack, true);
    return () => window.removeEventListener(appBackEventName, onBack, true);
  }, [onClose]);

  return (
    <div className="image-preview-layer" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="image-preview-shell" onClick={(event) => event.stopPropagation()}>
        <div className="image-preview-header">
          <strong>{title}</strong>
          <button className="drawer-close image-preview-close" onClick={onClose}>×</button>
        </div>
        <div className="image-preview-stage">
          <img src={imageUrl} alt={title} />
        </div>
      </div>
    </div>
  );
}

function EventNameModal({ title, events, onClose }: { title: string; events: EventItem[]; onClose: () => void }) {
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
    <div className="soft-modal-layer" role="dialog" aria-modal="true" onClick={onClose}>
      <section className="event-name-modal" onClick={(event) => event.stopPropagation()}>
        <div className="event-name-modal-head">
          <div>
            <span>{events.length} 个事件</span>
            <strong>{title}</strong>
          </div>
          <button className="drawer-close" onClick={onClose}>×</button>
        </div>
        <div className="event-name-list">
          {events.map((event) => (
            <div className="event-name-row" key={event.id}>
              <span>{event.title}</span>
            </div>
          ))}
          {!events.length && (
            <div className="empty-state compact-empty">
              <ListChecks size={28} />
              <p>暂无对应事件。</p>
            </div>
          )}
        </div>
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
    if (settings.vibration && "vibrate" in navigator) {
      const vibrate = navigator.vibrate as (pattern: number | number[]) => boolean;
      vibrate([420, 180, 420, 180, 720]);
      return () => {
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
  const danger = level.includes("逾期") || level.includes("小时") || level.includes("今日");
  return <span className={danger ? "urgency danger" : "urgency"}>{level}</span>;
}

function averageConfidence(draft: Draft) {
  const values = Object.values(draft.confidence);
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function isOverviewEvent(event: EventItem) {
  return event.status === "pending" || event.status === "in_progress";
}

async function scheduleEventReminders(events: EventItem[], settings: ReminderSettings) {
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
      await EventScheduleNative.cancelSystemAlarms().catch(() => undefined);
      const alarms = buildSystemAlarmPayloads(events, settings);
      if (alarms.length) {
        await EventScheduleNative.scheduleSystemAlarms({ alarms }).catch(() => undefined);
      }
      return;
    }

    await EventScheduleNative.cancelSystemAlarms().catch(() => undefined);
    if (!notificationsAllowed) return;
    const notifications = buildReminderNotifications(events, settings);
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
  rule: ReminderRuleKey;
  eventId?: string;
  eventTitles: string[];
};

function buildReminderNotifications(events: EventItem[], settings: ReminderSettings) {
  return buildReminderPlans(events, settings).map((plan) => ({
    id: plan.id,
    title: plan.title,
    body: plan.body,
    schedule: { at: plan.at, repeats: plan.repeatsDaily, every: plan.repeatsDaily ? "day" as const : undefined },
    extra: buildReminderExtra(plan.eventTitles, {
      ...(plan.eventId ? { eventId: plan.eventId } : {}),
      rule: plan.rule,
      alarm: false,
    }),
  })).slice(0, 64);
}

function buildSystemAlarmPayloads(events: EventItem[], settings: ReminderSettings): SystemAlarmPayload[] {
  const alarm = settings.alarm;
  if (!alarm.enabled) return [];
  return buildReminderPlans(events, settings).map((plan) => ({
    id: plan.id,
    title: plan.title,
    body: plan.body,
    at: plan.at.getTime(),
    eventTitles: plan.eventTitles,
    sound: alarm.sound,
    vibration: alarm.vibration,
    repeatsDaily: plan.repeatsDaily,
  })).slice(0, 64);
}

function buildReminderPlans(events: EventItem[], settings: ReminderSettings) {
  const now = Date.now();
  const plans: ReminderPlan[] = [];
  const rules: Array<{ key: Exclude<ReminderRuleKey, "overdueDaily" | "todayAgendaDaily">; label: string }> = [
    { key: "dueToday", label: "今天截止" },
    { key: "beforeOneDay", label: "明天截止" },
    { key: "beforeOneWeek", label: "一周后截止" },
    { key: "beforeCustom", label: "即将截止" },
  ];
  const agendaRule = settings.todayAgendaDaily;
  if (agendaRule.enabled) {
    for (let offset = 0; offset < 14; offset += 1) {
      const day = new Date(now);
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() + offset);
      const at = reminderDateOnDay(day, agendaRule.time);
      if (at.getTime() <= now) continue;
      const agendaEvents = events
        .filter((event) => eventNeedsAction(event) && eventOccursOnDay(event, day))
        .sort((left, right) => eventTime(left.start_at ?? left.issued_at) - eventTime(right.start_at ?? right.issued_at));
      if (!agendaEvents.length) continue;
      const titles = agendaEvents.map((event) => event.title);
      const preview = titles.slice(0, 4).join("、");
      const more = titles.length > 4 ? ` 等 ${titles.length} 个` : "";
      plans.push({
        id: 900001 + offset,
        title: `${offset === 0 ? "今日" : `${day.getMonth() + 1}/${day.getDate()}`}任务提醒：${agendaEvents.length} 个事件`,
        body: `${preview}${more}`,
        at,
        rule: "todayAgendaDaily",
        eventTitles: titles,
      });
    }
  }

  for (const event of events) {
    if (event.status === "done" || event.status === "trashed" || event.status === "archived") continue;
    const deadline = new Date(event.deadline_at);
    if (!isValidDate(deadline)) continue;

    for (const ruleInfo of rules) {
      const rule = settings[ruleInfo.key];
      if (!rule.enabled) continue;
      const at = reminderDateBeforeDeadline(deadline, rule.days, rule.time);
      if (at.getTime() <= now) continue;
      plans.push({
        id: reminderNotificationId(event.id, ruleInfo.key),
        title: `事件提醒：${event.title}`,
        body: `${ruleInfo.label}，截止时间 ${formatDateTime(event.deadline_at)}`,
        at,
        rule: ruleInfo.key,
        eventId: event.id,
        eventTitles: [event.title],
      });
    }

    const overdueRule = settings.overdueDaily;
    if (overdueRule.enabled) {
      const firstOverdueAt = reminderDateAfterDeadline(deadline, overdueRule.days, overdueRule.time);
      const nextOverdueAt = nextDailyReminderDate(firstOverdueAt, overdueRule.time, now);
      plans.push({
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

  return plans.slice(0, 64);
}

function buildReminderExtra(titles: string[], extra: Record<string, string | boolean>) {
  return {
    ...extra,
    eventTitles: JSON.stringify(titles),
  };
}

function reminderDateBeforeDeadline(deadline: Date, daysBefore: number, time: string) {
  const date = new Date(deadline);
  date.setDate(date.getDate() - daysBefore);
  applyReminderTime(date, time);
  return date;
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

function reminderNotificationId(eventId: string, rule: ReminderRuleKey) {
  const ruleOffsets: Record<ReminderRuleKey, number> = {
    dueToday: 1,
    beforeOneDay: 2,
    beforeOneWeek: 3,
    beforeCustom: 4,
    overdueDaily: 5,
    todayAgendaDaily: 6,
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
  const start = new Date(event.start_at ?? event.issued_at);
  const deadline = new Date(event.deadline_at);
  if (!isValidDate(start) || !isValidDate(deadline)) return false;
  const dayStart = new Date(day);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  const eventStart = new Date(Math.min(start.getTime(), deadline.getTime()));
  const eventEnd = new Date(Math.max(start.getTime(), deadline.getTime()));
  return eventStart < dayEnd && eventEnd >= dayStart;
}

function getStatEvents(events: EventItem[], kind: "pending" | "overdue" | "dueSoon" | "lowConfidence") {
  const now = Date.now();
  const threeDays = now + 3 * 24 * 3600 * 1000;
  return events
    .filter((event) => {
      if (kind === "pending") return event.status === "pending" || event.status === "in_progress";
      if (kind === "overdue") return eventNeedsAction(event) && eventTime(event.deadline_at) < now;
      if (kind === "dueSoon") {
        const deadline = eventTime(event.deadline_at);
        return eventNeedsAction(event) && deadline >= now && deadline <= threeDays;
      }
      return event.confidence < 0.7;
    })
    .sort((left, right) => compareEvents(left, right, "deadline"));
}

function buildLocalStats(events: EventItem[]): Stats {
  const now = new Date();
  const actionable = (event: EventItem) => !["done", "archived", "trashed"].includes(event.status);
  const sameUtcDay = (date: Date) => (
    date.getUTCFullYear() === now.getUTCFullYear()
    && date.getUTCMonth() === now.getUTCMonth()
    && date.getUTCDate() === now.getUTCDate()
  );
  return {
    total: events.length,
    pending: events.filter((event) => event.status === "pending" || event.status === "in_progress").length,
    done: events.filter((event) => event.status === "done" || event.status === "archived").length,
    overdue: events.filter((event) => actionable(event) && new Date(event.deadline_at).getTime() < now.getTime()).length,
    due_today: events.filter((event) => actionable(event) && sameUtcDay(new Date(event.deadline_at))).length,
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

function compareTags(left: Tag, right: Tag) {
  return left.created_at.localeCompare(right.created_at) || left.name.localeCompare(right.name, "zh-CN");
}

function formatTagName(tag: Tag, tagMap: Map<string, Tag>) {
  const parent = tag.parent_id ? tagMap.get(tag.parent_id) : null;
  return parent ? `${parent.name}：${tag.name}` : tag.name;
}

function compareEvents(left: EventItem, right: EventItem, sortMode: EventSortMode) {
  if (sortMode === "deadline" || sortMode === "remaining") {
    return eventTime(left.deadline_at) - eventTime(right.deadline_at);
  }
  if (sortMode === "created") {
    return eventTime(right.created_at) - eventTime(left.created_at);
  }
  const urgency = right.urgency_score - left.urgency_score;
  return urgency || eventTime(left.deadline_at) - eventTime(right.deadline_at);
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
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatTime(value: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatDateRange(event: EventItem) {
  const start = event.start_at ?? event.issued_at;
  if (isSameDay(new Date(start), new Date(event.deadline_at))) {
    return `${formatTime(start)}-${formatTime(event.deadline_at)}`;
  }
  return `${formatDateTime(start)} 至 ${formatDateTime(event.deadline_at)}`;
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
  if (event.status === "done") return "已完成";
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
  return Number.isFinite(deadlineTime)
    ? Math.floor((deadlineTime - Date.now()) / 1000)
    : event.remaining_seconds;
}

function isEventOverdue(event: EventItem) {
  return event.status !== "done" && event.status !== "trashed" && remainingSeconds(event) < 0;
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
  const daysInMonth = new Date(firstDay.getFullYear(), firstDay.getMonth() + 1, 0).getDate();
  const currentMonthDays = Array.from({ length: daysInMonth }, (_, index) => {
    const day = new Date(firstDay);
    day.setDate(index + 1);
    return day;
  });
  const leadingBlanks = Array.from<null>({ length: firstDay.getDay() }).fill(null);
  return [...leadingBlanks, ...currentMonthDays];
}

function dateKey(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function groupEventsByDeadlineDate(events: EventItem[]) {
  const groups = new Map<string, EventItem[]>();
  for (const event of events) {
    const start = new Date(event.start_at ?? event.issued_at);
    const deadline = new Date(event.deadline_at);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(deadline.getTime())) continue;
    start.setHours(0, 0, 0, 0);
    deadline.setHours(0, 0, 0, 0);
    const cursor = new Date(start <= deadline ? start : deadline);
    const end = new Date(start <= deadline ? deadline : start);
    while (cursor <= end) {
      const key = dateKey(cursor);
      groups.set(key, [...(groups.get(key) ?? []), event]);
      cursor.setDate(cursor.getDate() + 1);
    }
  }
  for (const group of groups.values()) {
    group.sort((left, right) => eventTime(left.start_at ?? left.issued_at) - eventTime(right.start_at ?? right.issued_at)
      || eventTime(left.deadline_at) - eventTime(right.deadline_at));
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
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(today.getDate() - 62);
  const days: Date[] = [];
  const cursor = new Date(start);
  while (days.length < 156) {
    days.push(new Date(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  const todayIndex = Math.max(0, Math.floor((today.getTime() - start.getTime()) / 86400000));
  return { start, days, today, todayIndex };
}

function eventPosition(event: EventItem, start: Date, totalDays: number) {
  const issued = new Date(event.start_at ?? event.issued_at);
  const deadline = new Date(event.deadline_at);
  issued.setHours(0, 0, 0, 0);
  deadline.setHours(0, 0, 0, 0);
  const rawStartIndex = Math.floor((issued.getTime() - start.getTime()) / 86400000);
  const rawEndIndex = Math.floor((deadline.getTime() - start.getTime()) / 86400000) + 1;
  if (rawEndIndex <= 0) {
    return event.status === "pending" || event.status === "in_progress" ? { start: 0, span: 1 } : null;
  }
  if (rawStartIndex >= totalDays) return null;
  const startIndex = Math.max(0, rawStartIndex);
  const endIndex = Math.min(totalDays, Math.max(startIndex + 1, rawEndIndex));
  return { start: startIndex, span: Math.max(1, endIndex - startIndex) };
}

function toLocalInput(value: string) {
  const date = new Date(value);
  const offset = date.getTimezoneOffset();
  const local = new Date(date.getTime() - offset * 60000);
  return local.toISOString().slice(0, 16);
}

export { App };
