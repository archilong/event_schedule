import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor, registerPlugin } from "@capacitor/core";
import {
  AlertCircle,
  Bell,
  BrainCircuit,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  ListChecks,
  Loader2,
  LogOut,
  Moon,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Tag as TagIcon,
  Trash2,
  Volume2,
  Watch,
  X,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import type { AIUsageSummary, AppUpdateInfo, AuthUser, EventItem, ModelProfile, Stats, Tag } from "../types";
import {
  countMissingRequiredPermissions,
  getActiveImageEvents,
  resolveDefaultModel,
} from "../utils/appHelpers";
import { groupTags, sortTags } from "../utils/tags";
import { TIMEZONE_OPTIONS, formatInTimeZone, getActiveTimeZone, getPhoneTimeZone } from "../utils/timezone";

export type SettingsSection =
  | null
  | "password"
  | "features"
  | "models"
  | "tags"
  | "images"
  | "archive"
  | "reminders"
  | "updates"
  | "aiUsage"
  | "dataHub"
  | "aiHub";

export type ThemeMode = "light" | "deep";
export type PrimaryViewId = "butler" | "notes" | "events" | "calendar";
export type FeatureVisibility = Record<PrimaryViewId, boolean>;
export type ReminderRuleKey = "overdueDaily" | "todayAgendaDaily";
export type ReminderRule = { enabled: boolean; days: number; time: string };
export type AlarmSettings = { enabled: boolean; sound: boolean; vibration: boolean };
export type ReminderSettings = Record<ReminderRuleKey, ReminderRule> & { alarm: AlarmSettings };

export type NativePermissionStatus = {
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

export type ApkDownloadProgress = {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
};

export type SettingsConfirmAction = {
  title: string;
  body: string;
  confirmText: string;
  tone?: "normal" | "danger";
  onConfirm: () => Promise<void>;
};

export type FeatureNavDescriptor = {
  id: PrimaryViewId;
  label: string;
  icon: ComponentType<{ size?: number }>;
};

interface SettingsModuleProps {
  activeSection: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  focusPermissionsToken: number;
  isAndroidBuild: boolean;
  appBackEventName: string;
  user: AuthUser;
  stats: Stats | null;
  themeMode: ThemeMode;
  onThemeModeChange: (mode: ThemeMode) => void;
  timezone: string;
  onTimezoneChange: (next: string) => Promise<void> | void;
  featureItems: FeatureNavDescriptor[];
  featureVisibility: FeatureVisibility;
  onFeatureVisibilityChange: (visibility: FeatureVisibility) => void;
  reminderSettings: ReminderSettings;
  onReminderSettingsChange: (settings: ReminderSettings) => void;
  knowledgeAutoRefine: boolean;
  onKnowledgeAutoRefineChange: (enabled: boolean) => Promise<void> | void;
  onTestVibration?: () => Promise<void>;
  permissionStatus: NativePermissionStatus | null;
  refreshNativePermissions: () => Promise<NativePermissionStatus | null>;
  openNativePermission: (method: string) => Promise<void>;
  requestNativeStartupPermissions: () => Promise<void>;
  downloadAndInstallApk: (
    url: string,
    onProgress: (progress: ApkDownloadProgress) => void,
  ) => Promise<{ installerOpened: boolean }>;
  events: EventItem[];
  tags: Tag[];
  tagMap: Map<string, Tag>;
  models: ModelProfile[];
  refresh: () => Promise<void>;
  onSelectEvent: (event: EventItem) => void;
  requestConfirm: (action: SettingsConfirmAction) => void;
  logout: () => Promise<void>;
  renderModelsView: () => ReactNode;
  renderImageGallery: (imageEvents: EventItem[]) => ReactNode;
  renderArchiveView: () => ReactNode;
  renderTagEventCard: (event: EventItem) => ReactNode;
  renderPermissionChecklist: (compact?: boolean) => ReactNode;
  compareEventsByDeadline: (left: EventItem, right: EventItem) => number;  onOpenKnowledge?: () => void;
};

function formatDownloadBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SettingsModule({
  onOpenKnowledge,
  activeSection,
  onSectionChange,
  focusPermissionsToken,
  isAndroidBuild,
  appBackEventName,
  user,
  stats,
  themeMode,
  onThemeModeChange,
  timezone,
  onTimezoneChange,
  featureItems,
  featureVisibility,
  onFeatureVisibilityChange,
  reminderSettings,
  onReminderSettingsChange,
  knowledgeAutoRefine,
  onKnowledgeAutoRefineChange,
  onTestVibration,
  permissionStatus,
  refreshNativePermissions,
  openNativePermission,
  downloadAndInstallApk,
  events,
  tags,
  tagMap,
  models,
  refresh,
  requestConfirm,
  logout,
  renderModelsView,
  renderImageGallery,
  renderArchiveView,
  renderTagEventCard,
  renderPermissionChecklist,
  compareEventsByDeadline,
}: SettingsModuleProps) {
  const [liveVersion, setLiveVersion] = useState(__APP_VERSION__);
  const [liveVersionCode, setLiveVersionCode] = useState(__APP_VERSION_CODE__);
  const [selectedTagParentId, setSelectedTagParentId] = useState<string | null>(null);
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [timezonePickerOpen, setTimezonePickerOpen] = useState(false);
  const [timezoneQuery, setTimezoneQuery] = useState("");
  const [timezoneSaving, setTimezoneSaving] = useState(false);
  const [timezoneError, setTimezoneError] = useState("");

  useEffect(() => {
    if (!timezonePickerOpen) return undefined;
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!timezoneSaving) setTimezonePickerOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !timezoneSaving) setTimezonePickerOpen(false);
    };
    window.addEventListener(appBackEventName || "event-schedule-back", onBack, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener(appBackEventName || "event-schedule-back", onBack, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [appBackEventName, timezonePickerOpen, timezoneSaving]);

  const timezoneChoices = useMemo(() => {
    const phoneTz = getPhoneTimeZone();
    const list: Array<{ value: string; label: string; sublabel: string }> = [
      {
        value: "Asia/Shanghai",
        label: "中国标准时间（上海 / 北京）",
        sublabel: "UTC+8 · 默认时区",
      },
    ];
    if (phoneTz !== "Asia/Shanghai") {
      list.push({
        value: phoneTz,
        label: `手机当前时区（${phoneTz}）`,
        sublabel: "与这台手机系统时间一致",
      });
    }
    for (const item of TIMEZONE_OPTIONS) {
      if (item.value === "Asia/Shanghai" || item.value === phoneTz) continue;
      const cityPart = item.label.split("（")[0];
      const offsetPart = item.label.match(/（(.*?)）/)?.[1] || "";
      list.push({ value: item.value, label: cityPart, sublabel: offsetPart });
    }
    const query = timezoneQuery.trim().toLowerCase();
    if (!query) return list;
    return list.filter((entry) => `${entry.label} ${entry.sublabel} ${entry.value}`.toLowerCase().includes(query));
  }, [timezoneQuery]);

  const currentTimezoneLabel = useMemo(() => {
    if (timezone === "Asia/Shanghai") return "中国标准时间（上海 / 北京）";
    if (timezone === getPhoneTimeZone()) return `手机当前时区（${timezone}）`;
    const fromPreset = TIMEZONE_OPTIONS.find((item) => item.value === timezone)?.label;
    return fromPreset || timezone;
  }, [timezone]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    void CapacitorApp.getInfo()
      .then((info) => {
        if (!active) return;
        if (info.version) setLiveVersion(info.version);
        const parsedCode = Number(info.build);
        if (Number.isFinite(parsedCode) && parsedCode > 0) {
          setLiveVersionCode(parsedCode);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isAndroidBuild && (activeSection === "reminders" || activeSection === "updates")) {
      onSectionChange(null);
    }
    if (activeSection !== "tags") {
      setSelectedTagParentId(null);
    }
    if (activeSection !== "password") {
      setPasswordMessage(null);
    }
  }, [activeSection, isAndroidBuild, onSectionChange]);

  const defaultModel = useMemo(() => resolveDefaultModel(models), [models]);
  const imageEvents = useMemo(() => getActiveImageEvents(events), [events]);
  const enabledFeatureCount = useMemo(
    () => featureItems.filter((item) => featureVisibility[item.id]).length,
    [featureItems, featureVisibility],
  );
  const doneCount = useMemo(
    () => events.filter((event) => event.status === "done" || event.status === "archived").length,
    [events],
  );
  const trashedCount = useMemo(
    () => events.filter((event) => event.status === "trashed").length,
    [events],
  );
  const activeReminderEventCount = useMemo(
    () =>
      events.filter(
        (event) =>
          event.status !== "done"
          && event.status !== "archived"
          && event.status !== "trashed"
          && Boolean(event.reminder_enabled),
      ).length,
    [events],
  );
  const missingPermCount = useMemo(
    () => countMissingRequiredPermissions(permissionStatus, reminderSettings.alarm.enabled),
    [permissionStatus, reminderSettings.alarm.enabled],
  );

  const selectedTagParent = selectedTagParentId
    ? tags.find((tag) => tag.id === selectedTagParentId) ?? null
    : null;

  const pageTitle = (() => {
    if (activeSection === "tags" && selectedTagParent) return selectedTagParent.name;
    switch (activeSection) {
      case "password":
        return "修改密码";
      case "features":
        return "底部导航显示";
      case "models":
        return "AI 模型配置";
      case "tags":
        return "标签管理";
      case "images":
        return "图片事件";
      case "archive":
        return "已完成与回收站";
      case "reminders":
        return "提醒与权限";
      case "updates":
        return "关于与更新";
      case "aiUsage":
        return "AI 用量与积分";
      case "dataHub":
        return "数据与分类";
      case "aiHub":
        return "AI 服务";
      default:
        return "设置";
    }
  })();

  const backLabel = activeSection === "tags" && selectedTagParent ? "标签管理" : "设置";

  const [dataHubTab, setDataHubTab] = useState<"tags" | "images" | "archive">("tags");
  const [aiHubTab, setAiHubTab] = useState<"models" | "usage">("models");

  useEffect(() => {
    if (activeSection !== "dataHub") setDataHubTab("tags");
  }, [activeSection]);

  const handleHeaderBack = () => {
    if (activeSection === "tags" && selectedTagParent) {
      setSelectedTagParentId(null);
      return;
    }
    onSectionChange(null);
  };

  const confirmLogout = () => {
    requestConfirm({
      title: "退出登录",
      body: `确认退出当前账号「${user.username}」吗？退出后需要重新登录才能同步事件。`,
      confirmText: "退出登录",
      tone: "danger",
      onConfirm: async () => {
        await logout();
      },
    });
  };

  return (
    <section className="apple-settings-shell">
      {!activeSection ? (
        <div className="apple-settings-scroll">
          <header className="apple-large-header">
            <h1>设置</h1>
          </header>

          {/* Account Card */}
          <div className="apple-group-card apple-account-card">
            <div className="apple-account-top">
              <div className="apple-avatar">{user.username.slice(0, 2).toUpperCase()}</div>
              <div className="apple-account-meta">
                <strong>{user.username}</strong>
                <span>
                  待处理 {stats?.pending ?? 0} · 已逾期 {stats?.overdue ?? 0} · 共 {stats?.total ?? events.length} 条
                </span>
              </div>
            </div>
            <div className="apple-account-actions">
              <button
                type="button"
                className="apple-pill-button"
                onClick={() => onSectionChange("password")}
              >
                <KeyRound size={15} />
                <span>修改密码</span>
              </button>
              <button
                type="button"
                className="apple-pill-button danger"
                onClick={confirmLogout}
              >
                <LogOut size={15} />
                <span>退出登录</span>
              </button>
            </div>
          </div>

          {/* Group 1: 外观与偏好 */}
          <div className="apple-group-section">
            <span className="apple-group-label">外观与偏好</span>
            <div className="apple-group-card">
              <div className="apple-list-row static">
                <span className="apple-row-icon blue">
                  {themeMode === "deep" ? <Moon size={16} /> : <Sun size={16} />}
                </span>
                <span className="apple-row-title">外观主题</span>
                <div className="apple-segmented compact" role="radiogroup" aria-label="外观主题">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={themeMode === "light"}
                    className={themeMode === "light" ? "active" : ""}
                    onClick={() => onThemeModeChange("light")}
                  >
                    浅色
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={themeMode === "deep"}
                    className={themeMode === "deep" ? "active" : ""}
                    onClick={() => onThemeModeChange("deep")}
                  >
                    深色
                  </button>
                </div>
              </div>

              <button
                type="button"
                className="apple-list-row"
                onClick={() => onSectionChange("features")}
              >
                <span className="apple-row-icon indigo">
                  <LayoutGrid size={16} />
                </span>
                <span className="apple-row-title">底部导航显示</span>
                <span className="apple-row-value">
                  {enabledFeatureCount}/{featureItems.length} 项
                </span>
                <ChevronRight size={17} className="apple-chevron" />
              </button>

              <button
                type="button"
                className="apple-list-row settings-timezone-card-btn"
                onClick={() => {
                  setTimezoneQuery("");
                  setTimezoneError("");
                  setTimezonePickerOpen(true);
                }}
              >
                <span className="apple-row-icon blue">
                  <Clock3 size={16} />
                </span>
                <div className="apple-row-text">
                  <span className="apple-row-title">时区</span>
                  <small className="apple-row-sub">{currentTimezoneLabel}</small>
                </div>
                <span className="settings-timezone-card-time">
                  {formatInTimeZone(new Date(), { hour: "2-digit", minute: "2-digit" }, timezone)}
                </span>
                <ChevronRight size={17} className="apple-chevron" />
              </button>
            </div>
          </div>

          {/* Group 1.5: AI 与知识库 */}
          <div className="apple-group-section">
            <span className="apple-group-label">AI 与知识库</span>
            <div className="apple-group-card">
              {onOpenKnowledge && (
                <button
                  type="button"
                  className="apple-list-row"
                  onClick={onOpenKnowledge}
                >
                  <span className="apple-row-icon blue">
                    <Sparkles size={16} />
                  </span>
                  <span className="apple-row-title">个人知识库</span>
                  <span className="apple-row-value">查看与分析笔记</span>
                  <ChevronRight size={17} className="apple-chevron" />
                </button>
              )}
              <button
                type="button"
                className="apple-list-row"
                onClick={() => onSectionChange("aiHub")}
              >
                <span className="apple-row-icon purple">
                  <BrainCircuit size={16} />
                </span>
                <span className="apple-row-title">AI 服务</span>
                <span className="apple-row-value">
                  {defaultModel?.name ?? "未配置"} · 模型与积分
                </span>
                <ChevronRight size={17} className="apple-chevron" />
              </button>

              <div className="apple-list-row static">
                <span className="apple-row-icon blue">
                  <Sparkles size={16} />
                </span>
                <div className="apple-row-text">
                  <span className="apple-row-title">后台自动提炼知识卡片</span>
                  <small className="apple-row-sub">笔记更新后自动生成摘要与主题；关闭后仍保留本地检索</small>
                </div>
                <label className="apple-switch">
                  <input
                    type="checkbox"
                    checked={knowledgeAutoRefine}
                    onChange={(event) => void onKnowledgeAutoRefineChange(event.target.checked)}
                  />
                  <span />
                </label>
              </div>
            </div>
          </div>

          {/* Group 2: 数据与内容 */}
          <div className="apple-group-section">
            <span className="apple-group-label">数据与内容</span>
            <div className="apple-group-card">
              <button
                type="button"
                className="apple-list-row"
                onClick={() => onSectionChange("dataHub")}
              >
                <span className="apple-row-icon orange">
                  <TagIcon size={16} />
                </span>
                <span className="apple-row-title">数据与分类</span>
                <span className="apple-row-value">标签 · 图片事件 · 回收站</span>
                <ChevronRight size={17} className="apple-chevron" />
              </button>
            </div>
          </div>

          {/* Group 3: 提醒与权限 (Android) */}
          {isAndroidBuild && (
            <div className="apple-group-section">
              <span className="apple-group-label">提醒与系统</span>
              <div className="apple-group-card">
                <button
                  type="button"
                  className="apple-list-row"
                  onClick={() => onSectionChange("reminders")}
                >
                  <span className="apple-row-icon red">
                    <Bell size={16} />
                  </span>
                  <span className="apple-row-title">事件提醒与权限</span>
                  <span className="apple-row-value">
                    {missingPermCount > 0 ? (
                      <span className="apple-inline-badge warn">{missingPermCount} 项未授权</span>
                    ) : activeReminderEventCount > 0 ? (
                      `${activeReminderEventCount} 条已开提醒`
                    ) : (
                      "按事件单独设置"
                    )}
                  </span>
                  <ChevronRight size={17} className="apple-chevron" />
                </button>

                <button
                  type="button"
                  className="apple-list-row"
                  onClick={() => onSectionChange("updates")}
                >
                  <span className="apple-row-icon slate">
                    <Download size={16} />
                  </span>
                  <span className="apple-row-title">关于与更新</span>
                  <span className="apple-row-value">v{liveVersion}</span>
                  <ChevronRight size={17} className="apple-chevron" />
                </button>
              </div>
            </div>
          )}

          {!isAndroidBuild && (
            <p className="apple-settings-footnote">事件管家 v{liveVersion}</p>
          )}
        </div>
      ) : (
        <div className="apple-settings-subpage">
          <header className="apple-nav-bar">
            <button type="button" className="apple-nav-back" onClick={handleHeaderBack}>
              <ChevronLeft size={20} />
              <span>{backLabel}</span>
            </button>
            <h2 className="apple-nav-title">{pageTitle}</h2>
            <div className="apple-nav-trailing">
              {activeSection === "reminders" && (
                <button
                  type="button"
                  className="apple-nav-text-btn"
                  onClick={() => void refreshNativePermissions()}
                >
                  刷新权限
                </button>
              )}
            </div>
          </header>

          <div className="apple-subpage-body">
            {activeSection === "password" && (
              <PasswordSubpage
                message={passwordMessage}
                setMessage={setPasswordMessage}
                onSuccess={() => onSectionChange(null)}
              />
            )}

            {activeSection === "features" && (
              <FeatureSwitchesSubpage
                featureItems={featureItems}
                featureVisibility={featureVisibility}
                onChange={onFeatureVisibilityChange}
              />
            )}

            {activeSection === "models" && (
              <div className="apple-embedded-host">{renderModelsView()}</div>
            )}

            {activeSection === "tags" && (
              <AppleTagsSubpage
                tags={tags}
                events={events}
                tagMap={tagMap}
                selectedParentId={selectedTagParentId}
                onSelectParentId={setSelectedTagParentId}
                refresh={refresh}
                requestConfirm={requestConfirm}
                renderTagEventCard={renderTagEventCard}
                compareEventsByDeadline={compareEventsByDeadline}
                appBackEventName={appBackEventName}
              />
            )}

            {activeSection === "images" && (
              <div className="apple-embedded-host">{renderImageGallery(imageEvents)}</div>
            )}

            {activeSection === "archive" && (
              <div className="apple-embedded-host">{renderArchiveView()}</div>
            )}

            {activeSection === "reminders" && isAndroidBuild && (
              <AppleRemindersSubpage
                settings={reminderSettings}
                onChange={onReminderSettingsChange}
                permissionStatus={permissionStatus}
                focusPermissionsToken={focusPermissionsToken}
                renderPermissionChecklist={renderPermissionChecklist}
                onTestVibration={onTestVibration}
              />
            )}

            {activeSection === "updates" && isAndroidBuild && (
              <AppleUpdatesSubpage
                version={liveVersion}
                versionCode={liveVersionCode}
                refreshNativePermissions={refreshNativePermissions}
                openNativePermission={openNativePermission}
                downloadAndInstallApk={downloadAndInstallApk}
              />
            )}

            {activeSection === "aiUsage" && (
              <AIUsageSubpage requestConfirm={requestConfirm} />
            )}
            {activeSection === "dataHub" && (
              <div className="settings-hub">
                <div className="apple-segmented settings-hub-tabs" role="tablist" aria-label="数据分类">
                  <button type="button" role="tab" aria-selected={dataHubTab === "tags"} className={dataHubTab === "tags" ? "active" : ""} onClick={() => setDataHubTab("tags")}>
                    标签 ({tags.length})
                  </button>
                  <button type="button" role="tab" aria-selected={dataHubTab === "images"} className={dataHubTab === "images" ? "active" : ""} onClick={() => setDataHubTab("images")}>
                    图片 ({imageEvents.length})
                  </button>
                  <button type="button" role="tab" aria-selected={dataHubTab === "archive"} className={dataHubTab === "archive" ? "active" : ""} onClick={() => setDataHubTab("archive")}>
                    回收站与完成
                  </button>
                </div>
                {dataHubTab === "tags" && (
                  <AppleTagsSubpage
                    tags={tags}
                    events={events}
                    tagMap={tagMap}
                    selectedParentId={selectedTagParentId}
                    onSelectParentId={setSelectedTagParentId}
                    refresh={refresh}
                    requestConfirm={requestConfirm}
                    renderTagEventCard={renderTagEventCard}
                    compareEventsByDeadline={compareEventsByDeadline}
                    appBackEventName={appBackEventName}
                  />
                )}
                {dataHubTab === "images" && <div className="apple-embedded-host">{renderImageGallery(imageEvents)}</div>}
                {dataHubTab === "archive" && <div className="apple-embedded-host">{renderArchiveView()}</div>}
              </div>
            )}

            {activeSection === "aiHub" && (
              <div className="settings-hub">
                <div className="apple-segmented settings-hub-tabs" role="tablist" aria-label="AI 服务选项">
                  <button type="button" role="tab" aria-selected={aiHubTab === "models"} className={aiHubTab === "models" ? "active" : ""} onClick={() => setAiHubTab("models")}>
                    模型配置
                  </button>
                  <button type="button" role="tab" aria-selected={aiHubTab === "usage"} className={aiHubTab === "usage" ? "active" : ""} onClick={() => setAiHubTab("usage")}>
                    积分与用量
                  </button>
                </div>
                {aiHubTab === "models" && <div className="apple-embedded-host">{renderModelsView()}</div>}
                {aiHubTab === "usage" && <AIUsageSubpage requestConfirm={requestConfirm} />}
              </div>
            )}

          </div>
        </div>
      )}

      {timezonePickerOpen && createPortal(
        <div
          className="apple-sheet-backdrop timezone-sheet-backdrop"
          role="presentation"
          onClick={() => { if (!timezoneSaving) setTimezonePickerOpen(false); }}
        >
          <div
            className="apple-picker-sheet timezone-picker-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="选择时区"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="apple-sheet-handle" aria-hidden="true" />
            <div className="apple-sheet-header">
              <h3>选择时区</h3>
              <button
                type="button"
                className="apple-sheet-close"
                aria-label="关闭时区选择"
                disabled={timezoneSaving}
                onClick={() => setTimezonePickerOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="timezone-picker-search">
              <Search size={16} />
              <input
                value={timezoneQuery}
                placeholder="搜索城市或时区，例如：上海、东京、纽约"
                onChange={(event) => setTimezoneQuery(event.target.value)}
                autoFocus
              />
            </div>
            <div className="apple-sheet-options timezone-sheet-options" role="listbox" aria-label="时区列表">
              {timezoneChoices.length === 0 && (
                <div className="timezone-sheet-empty">没有找到匹配的时区</div>
              )}
              {timezoneChoices.map((option) => {
                const selected = option.value === timezone;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`apple-sheet-option${selected ? " is-selected" : ""}`}
                    disabled={timezoneSaving}
                    onClick={async () => {
                      if (selected) {
                        setTimezonePickerOpen(false);
                        return;
                      }
                      setTimezoneSaving(true);
                      setTimezoneError("");
                      try {
                        await onTimezoneChange(option.value);
                        setTimezonePickerOpen(false);
                      } catch (error) {
                        setTimezoneError(error instanceof Error ? error.message : "时区保存失败，请稍后重试");
                      } finally {
                        setTimezoneSaving(false);
                      }
                    }}
                  >
                    <span className="apple-sheet-option-main">
                      <span className="apple-sheet-option-text">
                        <strong>{option.label}</strong>
                        <small>{option.sublabel} · {formatInTimeZone(new Date(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }, option.value)}</small>
                      </span>
                    </span>
                    {selected && <span className="apple-sheet-check"><Check size={20} /></span>}
                  </button>
                );
              })}
            </div>
            {timezoneError && <p className="timezone-sheet-error" role="alert">{timezoneError}</p>}
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}

const AI_USAGE_FEATURE_LABELS: Record<string, string> = {
  event_butler: "事件管家",
  page_assistant: "页面助手",
  knowledge_refine: "知识库提炼",
  knowledge_embedding: "知识库向量",
  event_extract: "事件识别",
  audio_transcription: "语音转写",
};

function formatCount(value: number) {
  return new Intl.NumberFormat("zh-CN").format(Math.max(0, Math.round(value)));
}

function formatPoints(value: number) {
  if (!Number.isFinite(value)) return "0";
  return value.toFixed(2).replace(/\.?0+$/, "");
}

function AIUsageSubpage({
  requestConfirm,
}: {
  requestConfirm: (action: SettingsConfirmAction) => void;
}) {
  const [summary, setSummary] = useState<AIUsageSummary | null>(null);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  const loadUsage = async (selectedDays = days) => {
    setLoading(true);
    setMessage(null);
    try {
      setSummary(await api.aiUsageSummary(selectedDays, 40));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "AI 用量加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsage(days);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  const clearLogs = () => {
    requestConfirm({
      title: "清空 AI 用量记录",
      body: "仅清空调用明细记录，不会恢复已消耗的积分，也不会改变当月额度。",
      confirmText: "清空记录",
      tone: "danger",
      onConfirm: async () => {
        await api.clearAiUsageLogs();
        await loadUsage();
      },
    });
  };

  if (loading && !summary) {
    return (
      <div className="ai-usage-empty">
        <Loader2 size={20} className="spin" />
        <span>正在加载 AI 用量…</span>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="apple-group-card ai-usage-error">
        <AlertCircle size={20} />
        <span>{message ?? "暂时无法加载 AI 用量"}</span>
        <button type="button" onClick={() => void loadUsage()}>重试</button>
      </div>
    );
  }

  const { quota, today, period, by_feature: byFeature, recent } = summary;
  const committedPoints = Math.max(0, quota.monthly_points - quota.remaining_points);
  const committedRatio = quota.monthly_points
    ? Math.min(100, (committedPoints / quota.monthly_points) * 100)
    : 0;

  return (
    <div className="ai-usage-page">
      <div className="ai-usage-toolbar">
        <div className="apple-segmented compact" role="tablist" aria-label="统计时间范围">
          {[7, 30].map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={days === value}
              className={days === value ? "active" : ""}
              onClick={() => setDays(value)}
            >
              {value} 天
            </button>
          ))}
        </div>
        <button type="button" className="ai-usage-refresh" onClick={() => void loadUsage()}>
          <RotateCcw size={15} />
          <span>刷新</span>
        </button>
      </div>

      {message && <div className="ai-usage-inline-error">{message}</div>}

      <div className={`apple-group-card ai-usage-quota-card ${quota.exhausted ? "is-exhausted" : ""}`}>
        <div className="ai-usage-quota-head">
          <div>
            <span>本月剩余积分</span>
            <strong>{formatPoints(quota.remaining_points)}</strong>
          </div>
          <span className="ai-usage-points-total">共 {formatPoints(quota.monthly_points)} 积分</span>
        </div>
        <div className="ai-usage-progress" aria-label="本月 AI 积分使用进度">
          <span style={{ width: `${committedRatio}%` }} />
        </div>
        <div className="ai-usage-quota-meta">
          <span>已用 {formatPoints(committedPoints)} 积分</span>
          <span>{quota.period_end ? `${new Date(quota.period_end).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })} 恢复` : ""}</span>
        </div>
        {quota.exhausted && (
          <p className="ai-usage-exhausted-note">本月积分已用完，AI 功能暂时停用，下月自动恢复。</p>
        )}
        <p className="ai-usage-rule-note">
          本地记录、提醒、日历、小组件与手环联动永久免费；AI 对话、图片识别、知识库问答与祝福语按实际消耗扣积分。参考：一次普通问答约 1～3 积分，图片识别或长文分析约 2～6 积分。
        </p>
      </div>

      <div className="ai-usage-stat-grid">
        <div className="ai-usage-stat">
          <span>今日调用与消耗</span>
          <strong>{formatCount(today.calls)} 次</strong>
          <small>消耗 {formatPoints(today.points)} 积分</small>
        </div>
        <div className="ai-usage-stat">
          <span>近 {days} 天累计</span>
          <strong>{formatPoints(period.points)} 积分</strong>
          <small>共 {formatCount(period.calls)} 次模型请求</small>
        </div>
      </div>

      <div className="ai-usage-section">
        <div className="ai-usage-section-head">
          <h3>功能消耗</h3>
          <span>{days} 天</span>
        </div>
        <div className="apple-group-card ai-usage-feature-list">
          {byFeature.length === 0 ? (
            <div className="ai-usage-placeholder">暂无调用记录</div>
          ) : byFeature.map((item) => (
            <div className="ai-usage-feature-row" key={item.feature}>
              <div>
                <strong>{AI_USAGE_FEATURE_LABELS[item.feature] ?? item.feature}</strong>
                <small>{formatCount(item.calls)} 次调用</small>
              </div>
              <span>{formatPoints(item.points)} 积分</span>
            </div>
          ))}
        </div>
      </div>

      <div className="ai-usage-section">
        <div className="ai-usage-section-head">
          <h3>最近调用</h3>
          <button type="button" onClick={clearLogs} disabled={recent.length === 0}>清空记录</button>
        </div>
        <div className="apple-group-card ai-usage-recent-list">
          {recent.length === 0 ? (
            <div className="ai-usage-placeholder">最近没有模型调用</div>
          ) : recent.map((item) => (
            <div className="ai-usage-recent-row" key={item.id}>
              <div className="ai-usage-recent-main">
                <div>
                  <strong>{AI_USAGE_FEATURE_LABELS[item.feature] ?? item.feature}</strong>
                  <span className={`ai-usage-status ${item.status}`}>
                    {item.status === "completed" ? "成功" : "失败"}
                  </span>
                </div>
                <small>
                  {new Date(item.created_at).toLocaleString("zh-CN", { timeZone: getActiveTimeZone(), month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
                  {" · "}{item.model}{" · 第 "}{item.request_index}{" 轮"}
                </small>
              </div>
              <div className="ai-usage-recent-tokens">
                <strong>{formatPoints(item.points)} 积分</strong>
                <small>本次消耗</small>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PasswordSubpage({
  message,
  setMessage,
  onSuccess,
}: {
  message: string | null;
  setMessage: (msg: string | null) => void;
  onSuccess: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const mismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (mismatch) {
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
      setMessage("密码已更新");
      window.setTimeout(onSuccess, 700);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "修改密码失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="apple-subpage-stack" onSubmit={(e) => void submit(e)}>
      <div className="apple-group-section">
        <span className="apple-group-label">安全设置</span>
        <div className="apple-group-card apple-form-card">
          <label className="apple-field-row">
            <span>当前密码</span>
            <input
              type="password"
              placeholder="输入当前密码"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
            />
          </label>
          <label className="apple-field-row">
            <span>新密码</span>
            <input
              type="password"
              placeholder="输入新密码"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
            />
          </label>
          <label className="apple-field-row">
            <span>确认新密码</span>
            <input
              type="password"
              placeholder="再次输入新密码"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              aria-invalid={mismatch}
            />
          </label>
        </div>
        {mismatch && <p className="apple-field-error">两次输入的新密码不一致</p>}
        {message && <p className="apple-field-notice">{message}</p>}
      </div>

      <button
        type="submit"
        className="apple-primary-cta"
        disabled={saving || !currentPassword || !newPassword || !confirmPassword || mismatch}
      >
        {saving ? <Loader2 className="spin" size={18} /> : <KeyRound size={18} />}
        <span>保存新密码</span>
      </button>
    </form>
  );
}

function FeatureSwitchesSubpage({
  featureItems,
  featureVisibility,
  onChange,
}: {
  featureItems: FeatureNavDescriptor[];
  featureVisibility: FeatureVisibility;
  onChange: (next: FeatureVisibility) => void;
}) {
  const [hint, setHint] = useState<string | null>(null);
  const enabledCount = featureItems.filter((item) => featureVisibility[item.id]).length;

  const toggle = (id: PrimaryViewId) => {
    if (featureVisibility[id] && enabledCount <= 1) {
      setHint("至少需要保留一个主导航页面");
      return;
    }
    setHint(null);
    onChange({ ...featureVisibility, [id]: !featureVisibility[id] });
  };

  return (
    <div className="apple-subpage-stack">
      <div className="apple-group-section">
        <span className="apple-group-label">在导航栏中显示的模块</span>
        <div className="apple-group-card">
          {featureItems.map((item) => {
            const Icon = item.icon;
            const checked = featureVisibility[item.id];
            const isLastEnabled = checked && enabledCount <= 1;
            return (
              <div
                className={isLastEnabled ? "apple-list-row static is-locked" : "apple-list-row static"}
                key={item.id}
              >
                <span className="apple-row-icon blue">
                  <Icon size={16} />
                </span>
                <div className="apple-row-text">
                  <span className="apple-row-title">{item.label}</span>
                  {isLastEnabled && <small className="apple-row-sub">最后一个可见模块，无法关闭</small>}
                </div>
                <label className="apple-switch">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={isLastEnabled}
                    onChange={() => toggle(item.id)}
                  />
                  <span />
                </label>
              </div>
            );
          })}
        </div>
        <p className="apple-group-footer">
          {hint ?? "隐藏不常用的模块可以让底部导航更简洁；至少保留一个主功能页面。"}
        </p>
      </div>
    </div>
  );
}

function AppleRemindersSubpage({
  settings,
  onChange,
  permissionStatus,
  focusPermissionsToken,
  renderPermissionChecklist,
  onTestVibration,
}: {
  settings: ReminderSettings;
  onChange: (next: ReminderSettings) => void;
  permissionStatus: NativePermissionStatus | null;
  focusPermissionsToken: number;
  renderPermissionChecklist: (compact?: boolean) => ReactNode;
  onTestVibration?: () => Promise<void>;
}) {
  const missingCount = countMissingRequiredPermissions(permissionStatus, settings.alarm.enabled);
  const [permissionsExpanded, setPermissionsExpanded] = useState(
    () => missingCount > 0 || focusPermissionsToken > 0,
  );
  const permRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (focusPermissionsToken > 0) {
      setPermissionsExpanded(true);
      permRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [focusPermissionsToken]);

  const updateRule = (key: ReminderRuleKey, patch: Partial<ReminderRule>) => {
    onChange({ ...settings, [key]: { ...settings[key], ...patch } });
  };
  const updateAlarm = (patch: Partial<AlarmSettings>) => {
    onChange({ ...settings, alarm: { ...settings.alarm, ...patch } });
  };

  return (
    <div className="apple-subpage-stack">
      {/* System Permissions Section */}
      <div className="apple-group-section" ref={permRef}>
        <span className="apple-group-label">系统权限状态</span>
        <div className="apple-group-card">
          <button
            type="button"
            className="apple-list-row"
            onClick={() => setPermissionsExpanded((open) => !open)}
          >
            <span className={missingCount > 0 ? "apple-row-icon orange" : "apple-row-icon green"}>
              {missingCount > 0 ? <ShieldAlert size={16} /> : <ShieldCheck size={16} />}
            </span>
            <div className="apple-row-text">
              <span className="apple-row-title">
                {missingCount > 0 ? `有 ${missingCount} 项必要权限未开启` : "后台提醒与闹钟权限已就绪"}
              </span>
              <small className="apple-row-sub">
                {permissionsExpanded ? "点击收起权限明细" : "点击展开查看并管理各项系统权限"}
              </small>
            </div>
            <ChevronRight
              size={17}
              className={permissionsExpanded ? "apple-chevron rotated" : "apple-chevron"}
            />
          </button>
        </div>
        {permissionsExpanded && (
          <div className="apple-permission-drawer">{renderPermissionChecklist(false)}</div>
        )}
      </div>

      {/* Per-event reminder explanation */}
      <div className="apple-group-section">
        <span className="apple-group-label">事件提醒方式</span>
        <div className="apple-group-card">
          <div className="apple-list-row static">
            <span className="apple-row-icon blue">
              <Clock3 size={16} />
            </span>
            <div className="apple-row-text">
              <span className="apple-row-title">按单个事件独立设置提醒</span>
              <small className="apple-row-sub">
                在创建或编辑事件时开启提醒开关；若未指定提醒时间，将默认在事件截止时间提醒；关闭开关则不提醒。
              </small>
            </div>
          </div>
        </div>
      </div>

      {/* Overdue & Daily agenda */}
      <div className="apple-group-section">
        <span className="apple-group-label">补充提醒</span>
        <div className="apple-group-card">
          <AppleReminderRow
            icon={<AlertCircle size={16} />}
            tone="red"
            title="逾期未完成每日提醒"
            description="仅对已开启提醒且逾期未完成的事件，每天提醒一次"
            rule={settings.overdueDaily}
            daysLabel="逾期后几天开始"
            onChange={(patch) => updateRule("overdueDaily", patch)}
          />
          <AppleReminderRow
            icon={<CalendarDays size={16} />}
            tone="teal"
            title="今日任务汇总提醒"
            description="每天固定时间把今日已开启提醒的待办合并发送"
            rule={settings.todayAgendaDaily}
            hideDays
            timeLabel="每日汇总时间"
            onChange={(patch) => updateRule("todayAgendaDaily", patch)}
          />
        </div>
      </div>

      {/* Strong alarm */}
      <div className="apple-group-section">
        <span className="apple-group-label">强提醒闹钟</span>
        <div className="apple-group-card">
          <div className="apple-list-row static">
            <span className="apple-row-icon red">
              <Volume2 size={16} />
            </span>
            <div className="apple-row-text">
              <span className="apple-row-title">强提醒弹窗</span>
              <small className="apple-row-sub">触发提醒时全屏弹出强提醒界面，铃声与震动最长持续 1 分钟</small>
            </div>
            <label className="apple-switch">
              <input
                type="checkbox"
                checked={settings.alarm.enabled}
                onChange={(e) => updateAlarm({ enabled: e.target.checked })}
              />
              <span />
            </label>
          </div>

          <div className={settings.alarm.enabled ? "apple-list-row static" : "apple-list-row static is-disabled"}>
            <span className="apple-row-icon slate">
              <Volume2 size={16} />
            </span>
            <div className="apple-row-text">
              <span className="apple-row-title">循环提示音</span>
              <small className="apple-row-sub">
                {settings.alarm.enabled ? "弹窗出现时播放提示音，关闭后停止" : "需先开启强提醒弹窗"}
              </small>
            </div>
            <label className="apple-switch">
              <input
                type="checkbox"
                checked={settings.alarm.sound}
                disabled={!settings.alarm.enabled}
                onChange={(e) => updateAlarm({ sound: e.target.checked })}
              />
              <span />
            </label>
          </div>

          <div className={settings.alarm.enabled ? "apple-list-row static" : "apple-list-row static is-disabled"}>
            <span className="apple-row-icon slate">
              <Bell size={16} />
            </span>
            <div className="apple-row-text">
              <span className="apple-row-title">震动提醒</span>
              <small className="apple-row-sub">
                {settings.alarm.enabled ? "弹窗出现时同步触发手机震动" : "需先开启强提醒弹窗"}
              </small>
            </div>
            <label className="apple-switch">
              <input
                type="checkbox"
                checked={settings.alarm.vibration}
                disabled={!settings.alarm.enabled}
                onChange={(e) => updateAlarm({ vibration: e.target.checked })}
              />
              <span />
            </label>
          </div>
          <div className={settings.alarm.enabled && settings.alarm.vibration ? "apple-list-row static" : "apple-list-row static is-disabled"}>
            <span className="apple-row-icon red">
              <Bell size={16} />
            </span>
            <div className="apple-row-text">
              <span className="apple-row-title">测试提醒震动</span>
              <small className="apple-row-sub">
                {settings.alarm.enabled && settings.alarm.vibration ? "立即触发一次闹钟级震动，确认系统未拦截" : "需先开启强提醒弹窗和震动提醒"}
              </small>
            </div>
            <button
              type="button"
              className="settings-inline-action"
              disabled={!settings.alarm.enabled || !settings.alarm.vibration || !onTestVibration}
              onClick={() => void onTestVibration?.()}
            >
              测试
            </button>
          </div>
        </div>
      </div>

      <WearableSyncCard />
    </div>
  );
}

function AppleReminderRow({
  icon,
  tone = "blue",
  title,
  description,
  rule,
  hideDays = false,
  daysLabel = "天数",
  timeLabel = "提醒时间",
  onChange,
}: {
  icon: ReactNode;
  tone?: "blue" | "red" | "teal";
  title: string;
  description: string;
  rule: ReminderRule;
  hideDays?: boolean;
  daysLabel?: string;
  timeLabel?: string;
  onChange: (patch: Partial<ReminderRule>) => void;
}) {
  return (
    <div className="apple-reminder-row">
      <div className="apple-list-row static">
        <span className={`apple-row-icon ${tone}`}>{icon}</span>
        <div className="apple-row-text">
          <span className="apple-row-title">{title}</span>
          <small className="apple-row-sub">{description}</small>
        </div>
        <label className="apple-switch">
          <input
            type="checkbox"
            checked={rule.enabled}
            onChange={(e) => onChange({ enabled: e.target.checked })}
          />
          <span />
        </label>
      </div>
      {rule.enabled && (
        <div className="apple-reminder-config">
          {!hideDays && (
            <label>
              <span>{daysLabel}</span>
              <input
                type="number"
                min={0}
                max={365}
                value={rule.days}
                onChange={(e) => onChange({ days: Math.max(0, Number(e.target.value) || 0) })}
              />
            </label>
          )}
          <label>
            <span>{timeLabel}</span>
            <input
              type="time"
              value={rule.time}
              onChange={(e) => onChange({ time: e.target.value })}
            />
          </label>
        </div>
      )}
    </div>
  );
}

type TagEditorState =
  | { mode: "create-parent" }
  | { mode: "create-child"; parent: Tag }
  | { mode: "edit"; tag: Tag };

function TagEditorDialog({
  state,
  existingTags,
  onClose,
  onSaved,
  backEventName,
}: {
  state: TagEditorState;
  existingTags: Tag[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  backEventName?: string;
}) {
  const editingTag = state.mode === "edit" ? state.tag : null;
  const parentTag = state.mode === "create-child" ? state.parent : editingTag?.parent_id
    ? existingTags.find((tag) => tag.id === editingTag.parent_id) ?? null
    : null;
  const [name, setName] = useState(editingTag?.name ?? "");
  const [color, setColor] = useState(editingTag?.color || parentTag?.color || "#007AFF");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const savingRef = useRef(saving);
  const onCloseRef = useRef(onClose);
  savingRef.current = saving;
  onCloseRef.current = onClose;

  useEffect(() => {
    window.setTimeout(() => nameRef.current?.focus(), 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !savingRef.current) onCloseRef.current();
    };
    const onBack = (event: Event) => {
      if (savingRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    if (backEventName) window.addEventListener(backEventName, onBack, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (backEventName) window.removeEventListener(backEventName, onBack, true);
    };
  }, [backEventName]);

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("请输入标签名称");
      return;
    }
    const siblingParentId = parentTag?.id ?? null;
    const duplicate = existingTags.some(
      (tag) => tag.id !== editingTag?.id
        && !tag.deleted_at
        && (tag.parent_id ?? null) === siblingParentId
        && tag.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (duplicate) {
      setError("同级标签名称已存在");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (state.mode === "edit") {
        await api.updateTag(state.tag.id, { name: trimmed, color });
      } else {
        await api.createTag({
          name: trimmed,
          color,
          parent_id: state.mode === "create-child" ? state.parent.id : null,
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存标签失败");
    } finally {
      setSaving(false);
    }
  };

  const title = state.mode === "create-parent"
    ? "新建父标签"
    : state.mode === "create-child"
      ? `新建「${state.parent.name}」的子标签`
      : editingTag?.parent_id
        ? "编辑子标签"
        : "编辑父标签";
  const palette = ["#007AFF", "#34C759", "#FF9500", "#FF3B30", "#AF52DE", "#5AC8FA", "#FF2D55", "#8E8E93"];

  return createPortal(
    <div
      className="app-dialog-layer"
      role="presentation"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <section
        className="app-dialog-card tag-editor-card"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="app-dialog-close" disabled={saving} onClick={onClose} aria-label="关闭">
          <X size={16} />
        </button>
        <div className="app-dialog-icon">
          <TagIcon size={22} />
        </div>
        <h2>{title}</h2>
        {parentTag && state.mode === "create-child" && (
          <p>所属父标签：{parentTag.name}</p>
        )}
        <label className="app-dialog-input">
          <span>标签名称</span>
          <input
            ref={nameRef}
            value={name}
            placeholder={state.mode === "create-child" ? "例如：会议、阅读" : "例如：工作、学习"}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void save();
            }}
          />
        </label>
        <div className="tag-editor-color">
          <span>标签颜色</span>
          <div className="tag-editor-swatches">
            {palette.map((item) => (
              <button
                key={item}
                type="button"
                className={`tag-editor-swatch${color.toLowerCase() === item.toLowerCase() ? " active" : ""}`}
                style={{ background: item }}
                aria-label={`选择颜色 ${item}`}
                onClick={() => setColor(item)}
              />
            ))}
            <input
              type="color"
              className="apple-color-input"
              value={color}
              title="自定义颜色"
              onChange={(event) => setColor(event.target.value)}
            />
          </div>
        </div>
        {error && <p className="app-dialog-error">{error}</p>}
        <div className="app-dialog-actions">
          <button type="button" className="app-dialog-secondary" disabled={saving} onClick={onClose}>
            取消
          </button>
          <button type="button" className="app-dialog-primary" disabled={saving || !name.trim()} onClick={() => void save()}>
            {saving ? "保存中..." : "保存"}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

function AppleTagsSubpage({
  tags,
  events,
  selectedParentId,
  onSelectParentId,
  refresh,
  requestConfirm,
  renderTagEventCard,
  compareEventsByDeadline,
  appBackEventName,
}: {
  tags: Tag[];
  events: EventItem[];
  tagMap: Map<string, Tag>;
  selectedParentId: string | null;
  onSelectParentId: (id: string | null) => void;
  refresh: () => Promise<void>;
  requestConfirm: (action: SettingsConfirmAction) => void;
  renderTagEventCard: (event: EventItem) => ReactNode;
  compareEventsByDeadline: (left: EventItem, right: EventItem) => number;
  appBackEventName?: string;
}) {
  const [editor, setEditor] = useState<TagEditorState | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedParentId || editor || !appBackEventName) return undefined;
    const onBack = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      onSelectParentId(null);
    };
    window.addEventListener(appBackEventName, onBack, true);
    return () => window.removeEventListener(appBackEventName, onBack, true);
  }, [appBackEventName, editor, onSelectParentId, selectedParentId]);

  const activeTags = useMemo(
    () => sortTags(tags.filter((tag) => !tag.deleted_at)),
    [tags],
  );
  const { parents, childrenByParent, orphanChildren } = useMemo(() => groupTags(activeTags), [activeTags]);

  const visibleEvents = useMemo(
    () => events.filter((event) => event.status !== "trashed"),
    [events],
  );

  const countByTag = useMemo(() => {
    const map = new Map<string, number>();
    for (const event of visibleEvents) {
      if (!event.tag_id) continue;
      map.set(event.tag_id, (map.get(event.tag_id) ?? 0) + 1);
    }
    return map;
  }, [visibleEvents]);

  const eventsForParent = (parent: Tag) => {
    const childIds = new Set((childrenByParent.get(parent.id) ?? []).map((child) => child.id));
    return visibleEvents
      .filter((event) => event.tag_id === parent.id || Boolean(event.tag_id && childIds.has(event.tag_id)))
      .sort(compareEventsByDeadline);
  };

  const selectedParent = selectedParentId
    ? activeTags.find((tag) => tag.id === selectedParentId) ?? null
    : null;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredParents = useMemo(() => {
    if (!normalizedQuery) return parents;
    return parents.filter((parent) => {
      if (parent.name.toLowerCase().includes(normalizedQuery)) return true;
      return (childrenByParent.get(parent.id) ?? []).some((child) => child.name.toLowerCase().includes(normalizedQuery));
    });
  }, [childrenByParent, normalizedQuery, parents]);

  const filteredOrphanChildren = useMemo(() => {
    if (!normalizedQuery) return orphanChildren;
    return orphanChildren.filter((child) => child.name.toLowerCase().includes(normalizedQuery));
  }, [normalizedQuery, orphanChildren]);

  const visibleChildren = (parent: Tag) => {
    const children = childrenByParent.get(parent.id) ?? [];
    if (!normalizedQuery || parent.name.toLowerCase().includes(normalizedQuery)) return children;
    return children.filter((child) => child.name.toLowerCase().includes(normalizedQuery));
  };

  const childCount = activeTags.filter((tag) => tag.parent_id).length;
  const taggedEventCount = visibleEvents.filter((event) => Boolean(event.tag_id)).length;

  const confirmDeleteTag = (tag: Tag) => {
    const isParent = !tag.parent_id;
    const childCountForTag = isParent ? (childrenByParent.get(tag.id)?.length ?? 0) : 0;
    const affectedEvents = isParent ? eventsForParent(tag).length : (countByTag.get(tag.id) ?? 0);
    const details = [
      childCountForTag > 0 ? `包含 ${childCountForTag} 个子标签` : "",
      affectedEvents > 0 ? `关联 ${affectedEvents} 条事件（删除后事件保留为未分类）` : "",
    ]
      .filter(Boolean)
      .join("，");

    requestConfirm({
      title: `删除标签「${tag.name}」`,
      body: details ? `确认删除该标签吗？${details}。` : "确认删除该标签吗？",
      confirmText: "删除标签",
      tone: "danger",
      onConfirm: async () => {
        setMessage(null);
        await api.deleteTag(tag.id);
        if (selectedParentId === tag.id) onSelectParentId(null);
        await refresh();
      },
    });
  };

  if (selectedParent) {
    const parentEvents = eventsForParent(selectedParent);
    const children = childrenByParent.get(selectedParent.id) ?? [];
    return (
      <div className="apple-subpage-stack">
        <div className="apple-tag-detail-summary">
          <span className="apple-tag-swatch" style={{ background: selectedParent.color }} />
          <div>
            <strong>{selectedParent.name}</strong>
            <span>
              {children.length} 个子标签 · {parentEvents.length} 条事件
            </span>
          </div>
          <div className="apple-tag-detail-actions">
            <button
              type="button"
              className="apple-compact-secondary"
              onClick={() => setEditor({ mode: "create-child", parent: selectedParent })}
            >
              <Plus size={15} />
              <span>子标签</span>
            </button>
            <button
              type="button"
              className="apple-icon-btn"
              title="编辑标签"
              onClick={() => setEditor({ mode: "edit", tag: selectedParent })}
            >
              <Pencil size={15} />
            </button>
          </div>
        </div>
        {children.length > 0 && (
          <div className="apple-chip-row">
            {children.map((child) => (
              <span className="apple-chip" key={child.id}>
                <span className="tag-dot" style={{ background: child.color || selectedParent.color }} />
                <span>
                  {child.name} ({countByTag.get(child.id) ?? 0})
                </span>
              </span>
            ))}
          </div>
        )}
        <div className="apple-flat-event-list">
          {parentEvents.map((event) => renderTagEventCard(event))}
          {!parentEvents.length && (
            <div className="empty-state apple-empty">
              <ListChecks size={32} />
              <strong>这个标签下暂无事件</strong>
              <p>归属于该父标签及其子标签的事件会汇总在这里。</p>
            </div>
          )}
        </div>
        {editor && (
          <TagEditorDialog
            state={editor}
            existingTags={activeTags}
            onClose={() => setEditor(null)}
            onSaved={refresh}
            backEventName={appBackEventName}
          />
        )}
      </div>
    );
  }

  return (
    <div className="apple-subpage-stack">
      <div className="apple-tag-overview">
        <div className="apple-tag-stat">
          <strong>{activeTags.length}</strong>
          <span>全部标签</span>
        </div>
        <div className="apple-tag-stat">
          <strong>{parents.length}</strong>
          <span>父标签</span>
        </div>
        <div className="apple-tag-stat">
          <strong>{childCount}</strong>
          <span>子标签</span>
        </div>
        <div className="apple-tag-stat">
          <strong>{taggedEventCount}</strong>
          <span>已分类事件</span>
        </div>
      </div>

      <div className="apple-tag-toolbar">
        <label className="apple-search-pill apple-tag-search">
          <Search size={16} />
          <input
            value={searchQuery}
            placeholder="搜索父标签或子标签"
            onChange={(event) => setSearchQuery(event.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              className="apple-search-clear"
              aria-label="清空搜索"
              onClick={() => setSearchQuery("")}
            >
              ×
            </button>
          )}
        </label>
        <button
          type="button"
          className="apple-compact-primary apple-tag-new-btn"
          onClick={() => setEditor({ mode: "create-parent" })}
        >
          <Plus size={16} />
          <span>新建标签</span>
        </button>
      </div>

      {message && <p className="apple-field-error">{message}</p>}

      <div className="apple-group-section">
        <span className="apple-group-label">
          已有标签（{parents.length}）{normalizedQuery ? ` · 匹配 ${filteredParents.length}` : ""}
        </span>
        <div className="apple-tag-groups">
          {filteredParents.map((parent) => {
            const children = visibleChildren(parent);
            const allChildren = childrenByParent.get(parent.id) ?? [];
            const parentEvents = eventsForParent(parent);
            const queryMatchesParent = Boolean(normalizedQuery) && parent.name.toLowerCase().includes(normalizedQuery);
            const showChildren = queryMatchesParent ? allChildren : children;

            return (
              <div className="apple-group-card apple-tag-card" key={parent.id}>
                <div className="apple-tag-card-head">
                  <button
                    type="button"
                    className="apple-tag-head-main"
                    onClick={() => onSelectParentId(parent.id)}
                  >
                    <span className="apple-tag-swatch" style={{ background: parent.color }} />
                    <div className="apple-row-text">
                      <span className="apple-row-title">{parent.name}</span>
                      <small className="apple-row-sub">
                        {allChildren.length} 个子标签 · {parentEvents.length} 条事件
                      </small>
                    </div>
                  </button>
                  <div className="apple-tag-head-actions">
                    <button
                      type="button"
                      className="apple-icon-btn"
                      title="添加子标签"
                      onClick={() => setEditor({ mode: "create-child", parent })}
                    >
                      <Plus size={16} />
                    </button>
                    <button
                      type="button"
                      className="apple-icon-btn"
                      title="编辑父标签"
                      onClick={() => setEditor({ mode: "edit", tag: parent })}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="apple-icon-btn danger"
                      title="删除父标签"
                      onClick={() => confirmDeleteTag(parent)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                {showChildren.length > 0 && (
                  <div className="apple-child-tag-list">
                    {showChildren.map((child) => (
                      <div className="apple-child-chip" key={child.id}>
                        <span className="tag-dot" style={{ background: child.color || parent.color }} />
                        <span>
                          {child.name} · {countByTag.get(child.id) ?? 0}
                        </span>
                        <button
                          type="button"
                          className="apple-chip-action"
                          title="编辑子标签"
                          onClick={() => setEditor({ mode: "edit", tag: child })}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="apple-chip-action danger"
                          title="删除子标签"
                          onClick={() => confirmDeleteTag(child)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {filteredOrphanChildren.map((child) => (
            <div className="apple-group-card apple-tag-card" key={child.id}>
              <div className="apple-tag-card-head">
                <div className="apple-tag-head-main as-static">
                  <span className="apple-tag-swatch" style={{ background: child.color }} />
                  <div className="apple-row-text">
                    <span className="apple-row-title">{child.name}</span>
                    <small className="apple-row-sub">未分组子标签 · {countByTag.get(child.id) ?? 0} 条事件</small>
                  </div>
                </div>
                <div className="apple-tag-head-actions">
                  <button
                    type="button"
                    className="apple-icon-btn"
                    title="编辑标签"
                    onClick={() => setEditor({ mode: "edit", tag: child })}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    className="apple-icon-btn danger"
                    title="删除标签"
                    onClick={() => confirmDeleteTag(child)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            </div>
          ))}

          {!filteredParents.length && !filteredOrphanChildren.length && (
            <div className="empty-state apple-empty">
              <TagIcon size={30} />
              <strong>{normalizedQuery ? "没有匹配的标签" : "暂无标签"}</strong>
              <p>{normalizedQuery ? "换个关键词试试，或清空搜索查看全部标签。" : "点击“新建标签”创建第一个父标签来分类事件。"}</p>
            </div>
          )}
        </div>
      </div>

      {editor && (
        <TagEditorDialog
          state={editor}
          existingTags={activeTags}
          onClose={() => setEditor(null)}
          onSaved={refresh}
          backEventName={appBackEventName}
        />
      )}
    </div>
  );
}

function AppleUpdatesSubpage({
  version,
  versionCode,
  refreshNativePermissions,
  openNativePermission,
  downloadAndInstallApk,
}: {
  version: string;
  versionCode: number;
  refreshNativePermissions: () => Promise<NativePermissionStatus | null>;
  openNativePermission: (method: string) => Promise<void>;
  downloadAndInstallApk: (
    url: string,
    onProgress: (progress: ApkDownloadProgress) => void,
  ) => Promise<{ installerOpened: boolean }>;
}) {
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
      const result = await api.appUpdate(version, versionCode);
      setUpdate(result);
      if (!result.has_update) {
        setMessage("当前已经是最新版本");
      } else if (!result.apk_url) {
        setMessage("发现新版本，但服务端暂未配置安装包下载地址");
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
    try {
      const result = await downloadAndInstallApk(url, setDownloadProgress);
      setMessage(result.installerOpened ? "安装界面已打开，请确认安装" : "安装包已下载完成");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "下载安装失败");
    } finally {
      installAttemptRef.current = false;
      setInstalling(false);
    }
  };

  useEffect(() => {
    if (!pendingInstallUrl) return undefined;
    let active = true;
    const continueAfterPermission = async () => {
      if (document.visibilityState !== "visible" || installing) return;
      const status = await refreshNativePermissions().catch(() => null);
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
    const status = await refreshNativePermissions().catch(() => null);
    if (!status?.installPackages) {
      setPendingInstallUrl(update.apk_url);
      setMessage("请先允许事件管家安装应用，返回后将自动继续下载");
      await openNativePermission("openInstallPermissionSettings");
      return;
    }
    await runInstaller(update.apk_url);
  };

  return (
    <div className="apple-subpage-stack">
      <div className="apple-group-card apple-version-hero">
        <div className="apple-version-badge">v{version}</div>
        <strong>事件管家</strong>
        <span>内部版本号 {versionCode}</span>
      </div>

      <button
        type="button"
        className="apple-primary-cta"
        disabled={checking}
        onClick={() => void checkUpdate()}
      >
        {checking ? <Loader2 className="spin" size={18} /> : <RotateCcw size={18} />}
        <span>{checking ? "正在检查更新…" : "检查更新"}</span>
      </button>

      {update && (
        <div className="apple-group-card apple-update-card">
          <div className="apple-update-head">
            <span>{update.has_update ? "发现新版本" : "已是最新版本"}</span>
            <strong>
              v{update.latest_version} ({update.latest_version_code})
            </strong>
          </div>
          {update.notes && <p className="apple-update-notes">{update.notes}</p>}
          {update.required && <p className="apple-field-error">此版本为必要更新，建议尽快安装。</p>}
          {installing && downloadProgress && (
            <div className="app-update-progress" aria-live="polite">
              <div>
                <span>正在下载</span>
                <strong>
                  {downloadProgress.percent >= 0
                    ? `${downloadProgress.percent}%`
                    : formatDownloadBytes(downloadProgress.downloadedBytes)}
                </strong>
              </div>
              <progress
                max={100}
                value={downloadProgress.percent >= 0 ? downloadProgress.percent : undefined}
              />
              <small>
                {formatDownloadBytes(downloadProgress.downloadedBytes)}
                {downloadProgress.totalBytes > 0
                  ? ` / ${formatDownloadBytes(downloadProgress.totalBytes)}`
                  : ""}
              </small>
            </div>
          )}
          {update.has_update && (
            <button
              type="button"
              className="apple-primary-cta"
              disabled={!update.apk_url || installing}
              onClick={() => void installUpdate()}
            >
              {installing ? <Loader2 className="spin" size={18} /> : <Download size={18} />}
              <span>{installing ? "正在下载…" : "下载并安装"}</span>
            </button>
          )}
        </div>
      )}

      {message && <p className="apple-field-notice">{message}</p>}
    </div>
  );
}


type WearableNativeBridge = {
  getWearableStatus: () => Promise<{
    miFitnessInstalled: boolean;
    miFitnessGlobalInstalled: boolean;
    hasCompanionApp: boolean;
    notificationAccessGranted: boolean;
    appNotificationsEnabled: boolean;
    isMiuiOrHyperOs: boolean;
  }>;
  openWearableCompanionApp: () => Promise<void>;
  openAppNotificationSettings: () => Promise<void>;
  openNotificationListenerSettings: () => Promise<void>;
  startBandSyncTest: () => Promise<{ appNotificationsEnabled: boolean; notificationAccessGranted: boolean }>;
  stopBandSyncTest: () => Promise<void>;
};

const WearableNative = registerPlugin<WearableNativeBridge>("EventScheduleNative");

function WearableSyncCard() {
  const [companionInstalled, setCompanionInstalled] = useState<boolean | null>(null);
  const [listenerGranted, setListenerGranted] = useState<boolean | null>(null);
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean | null>(null);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const testTimerRef = useRef<number | null>(null);

  const loadStatus = async () => {
    if (!Capacitor.isNativePlatform()) return;
    try {
      const status = await WearableNative.getWearableStatus();
      setCompanionInstalled(status.hasCompanionApp);
      setListenerGranted(status.notificationAccessGranted);
      setNotificationsEnabled(status.appNotificationsEnabled);
    } catch {
      setNotice("状态读取失败，请重试。");
    }
  };

  useEffect(() => {
    void loadStatus();
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadStatus();
    };
    window.addEventListener("focus", loadStatus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", loadStatus);
      document.removeEventListener("visibilitychange", onVisible);
      if (testTimerRef.current !== null) window.clearTimeout(testTimerRef.current);
    };
  }, []);

  const openCompanion = async () => {
    if (!Capacitor.isNativePlatform()) {
      setNotice("请在安卓 APP 中配置小米运动健康。");
      return;
    }
    try {
      await WearableNative.openWearableCompanionApp();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "未安装小米运动健康，请先在应用商店下载。");
    }
  };

  const openListenerSettings = async () => {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await WearableNative.openNotificationListenerSettings();
      setNotice("通知使用权为可选增强：不开也能通过「清除通知」关闭提醒；开启后部分机型响应更直接。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开通知使用权设置失败。");
    }
  };

  const openAppNotifications = async () => {
    if (!Capacitor.isNativePlatform()) return;
    await WearableNative.openAppNotificationSettings().catch(() => undefined);
  };

  const startTest = async () => {
    if (!Capacitor.isNativePlatform()) {
      setNotice("请在安卓 APP 中测试联动。");
      return;
    }
    if (notificationsEnabled === false) {
      setNotice("请先开启事件管家的系统通知权限，否则手机和手环都收不到提醒。");
      await openAppNotifications();
      return;
    }
    setTesting(true);
    setNotice("连续震动测试已开始：手环会每隔约 3 秒震动一次。请在【手环上】清除这条通知，测试手机铃声、震动是否同步停止。");
    try {
      const res = await WearableNative.startBandSyncTest();
      if (!res.appNotificationsEnabled) {
        setTesting(false);
        setNotice("检测到事件管家系统通知被关闭，已为你打开通知设置，开启后请重新点击测试。");
        await openAppNotifications();
        return;
      } else if (!res.notificationAccessGranted) {
        setNotice("测试已发出（未开启通知使用权也能推送到手环）。如手环端清除通知后手机未自动停铃，可开启「通知使用权」作为双保险。");
      }
    } catch {
      setTesting(false);
      setNotice("测试触发失败，请检查通知权限与系统闹钟权限。");
      return;
    }
    if (testTimerRef.current !== null) window.clearTimeout(testTimerRef.current);
    testTimerRef.current = window.setTimeout(() => {
      testTimerRef.current = null;
      setTesting(false);
      void WearableNative.stopBandSyncTest().catch(() => undefined);
    }, 60_000);
  };

  const stopTest = async () => {
    setTesting(false);
    setNotice("测试提醒已停止。");
    if (testTimerRef.current !== null) {
      window.clearTimeout(testTimerRef.current);
      testTimerRef.current = null;
    }
    await WearableNative.stopBandSyncTest().catch(() => undefined);
  };

  useEffect(() => {
    const onAlarmStopped = (event: Event) => {
      const detail = (event as CustomEvent<{ alarmId?: number; isTestAlarm?: boolean; stopAll?: boolean }>).detail;
      if (!testing) return;
      if (!detail || detail.isTestAlarm || detail.stopAll) {
        if (testTimerRef.current !== null) {
          window.clearTimeout(testTimerRef.current);
          testTimerRef.current = null;
        }
        setTesting(false);
        setNotice("✓ 联动测试成功：已收到清除指令并同步停止手机与手环提醒。");
      }
    };
    window.addEventListener("event-schedule-alarm-stopped", onAlarmStopped);
    return () => window.removeEventListener("event-schedule-alarm-stopped", onAlarmStopped);
  }, [testing]);

  const statusBadge = (label: string, ok: boolean | null, optional = false) => (
    <span className={`wearable-status-badge ${ok === null ? "" : ok ? "ok" : optional ? "muted" : "warn"}`}>
      {ok === null ? label : ok ? `${label}：已开启` : optional ? `${label}：可选 · 未开启` : `${label}：未开启`}
    </span>
  );

  return (
    <div className="apple-group-section wearable-sync-section">
      <span className="apple-group-label">手环 / 手表联动（推荐小米运动健康）</span>
      <div className="apple-group-card wearable-card">
        <div className="apple-list-row static wearable-companion-row">
          <span className="apple-row-icon blue"><Watch size={16} /></span>
          <div className="apple-row-text">
            <span className="apple-row-title">小米运动健康</span>
            <small className="apple-row-sub">
              {companionInstalled === null ? "正在检测安装状态…" : companionInstalled ? "已安装，点击右侧按钮打开" : "未检测到，点击右侧去下载安装"}
            </small>
          </div>
          <button type="button" className="wearable-pill-btn" onClick={() => void openCompanion()}>
            {companionInstalled ? "打开" : "下载"}
          </button>
        </div>

        <div className="wearable-status-chips">
          {statusBadge("应用通知", notificationsEnabled, false)}
          {statusBadge("通知使用权", listenerGranted, true)}
          <button type="button" className="wearable-refresh-link" onClick={() => void loadStatus()}>刷新状态</button>
        </div>

        <div className="wearable-guide-box">
          <p className="wearable-guide-title">按以下 3 步配置一次，即可在手环/手表上同步接收并关闭强提醒：</p>
          <ol className="wearable-guide-steps">
            <li>打开<strong>小米运动健康</strong>（或其他手环配套 App）→ 设备 → <strong>消息通知</strong> → 开启<strong>「事件管家」</strong>通知转发。</li>
            <li><strong>连续震动原理</strong>：事件强提醒触发并开启震动时，App 会按约 3 秒间隔向手环发送脉冲通知（最长持续 1 分钟），让手环持续震动提醒。</li>
            <li><strong>联动关闭</strong>：在手环或手机通知栏清除该条提醒通知，手机上的提示音、震动、弹窗与手环脉冲会<strong>全部同步停止</strong>；如个别机型清除未自动停止，再开启下方「通知使用权（可选）」。</li>
          </ol>
          <div className="wearable-action-grid">
            <button type="button" className="wearable-pill-btn block" onClick={() => void openListenerSettings()}>
              通知使用权（可选）
            </button>
            <button type="button" className="wearable-pill-btn block subtle" onClick={() => void openAppNotifications()}>
              系统通知权限
            </button>
          </div>
        </div>
      </div>
      <div className="wearable-test-row">
        {testing ? (
          <button type="button" className="apple-secondary-cta wearable-stop-btn" onClick={() => void stopTest()}>
            停止本次联动测试
          </button>
        ) : (
          <button type="button" className="apple-primary-cta wearable-start-btn" onClick={() => void startTest()}>
            <Watch size={18} /> 发送测试通知
          </button>
        )}
      </div>
      {notice && (
        <p className={`apple-field-notice wearable-test-notice${notice.startsWith("✓") ? " ok" : ""}`}>
          {notice}
        </p>
      )}
    </div>
  );
}
