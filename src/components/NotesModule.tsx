import {
  ArchiveRestore,
  ArrowLeft,
  Bold,
  BookOpen,
  Bot,
  Cake,
  Check,
  ChevronRight,
  Clock3,
  Code2,
  Edit3,
  FilePlus2,
  FileText,
  Heading2,
  Heart,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  PartyPopper,
  Pin,
  PinOff,
  Quote,
  RefreshCw,
  Search,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { API_BASE, api } from "../api";
import { AppDialog, type AppDialogRequest } from "./AppDialog";
import { AppleSegmentSelect } from "./ApplePicker";
import { WheelDatePicker } from "./WheelDatePicker";
import { getCachedLocalSyncMeta, getCachedLocalWorkspace, subscribeLocalSync } from "../offlineSync";
import type {
  KnowledgeCard,
  KnowledgeOverview,
  KnowledgeSearchHit,
  NoteItem,
  NoteRevision,
} from "../types";
import {
  createEmptyNotesCache,
  loadNotesCache,
  searchCachedNotes,
  writeNotesCache,
  type NotesLocalCache,
} from "../utils/notesCache";
import {
  birthdayDateLabel,
  daysUntilBirthday,
  type BirthdayCalendarType,
  type BirthdayItem,
} from "../utils/birthdays";
import {
  anniversaryDateLabel,
  anniversaryElapsedDays,
  daysUntilAnniversary,
  type AnniversaryCalendarType,
  type AnniversaryItem,
} from "../utils/anniversaries";
import {
  daysUntilHoliday,
  holidayDateLabelForItem,
  type HolidayCalendarType,
  type HolidayItem,
} from "../utils/holidays";

function clampDateDay(calendar: "solar" | "lunar", year: string, month: number, day: number) {
  if (calendar === "lunar") return Math.min(day, 30);
  const resolvedYear = year ? Number(year) : new Date().getFullYear();
  return Math.min(day, new Date(resolvedYear, month, 0).getDate());
}

function SwipeActionCard({
  id,
  openId,
  onOpenChange,
  onEdit,
  onDelete,
  onView,
  className,
  children,
}: {
  id: string;
  openId: string | null;
  onOpenChange: (id: string | null) => void;
  onEdit: () => void;
  onDelete: () => void;
  onView: () => void;
  className: string;
  children: ReactNode;
}) {
  const open = openId === id;
  const ACTION_WIDTH = 126;
  const startRef = useRef<{ x: number; y: number; baseOffset: number; pointerId: number; horizontal: boolean | null } | null>(null);
  const draggingRef = useRef(false);
  const offsetRef = useRef(0);
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const visualOffset = dragOffset ?? (open ? -ACTION_WIDTH : 0);
  const isDragging = dragOffset !== null;

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    startRef.current = {
      x: event.clientX,
      y: event.clientY,
      baseOffset: open ? -ACTION_WIDTH : 0,
      pointerId: event.pointerId,
      horizontal: null,
    };
    draggingRef.current = false;
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - start.x;
    const deltaY = event.clientY - start.y;
    if (start.horizontal === null) {
      if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 7) return;
      start.horizontal = Math.abs(deltaX) > Math.abs(deltaY);
      if (!start.horizontal) {
        startRef.current = null;
        return;
      }
      draggingRef.current = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    if (!start.horizontal) return;
    const nextOffset = Math.max(-ACTION_WIDTH, Math.min(0, start.baseOffset + deltaX));
    offsetRef.current = nextOffset;
    setDragOffset(nextOffset);
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const start = startRef.current;
    startRef.current = null;
    if (!start || start.pointerId !== event.pointerId) {
      setDragOffset(null);
      return;
    }
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (start.horizontal) {
      const currentOffset = offsetRef.current;
      if (cancelled) {
        onOpenChange(open ? id : null);
      } else if (currentOffset <= -ACTION_WIDTH * 0.42 || (event.clientX - start.x) < -28 && currentOffset < -18) {
        onOpenChange(id);
      } else if (currentOffset >= -ACTION_WIDTH * 0.22 || (event.clientX - start.x) > 28) {
        onOpenChange(null);
      }
      window.setTimeout(() => {
        draggingRef.current = false;
      }, 0);
    }
    offsetRef.current = 0;
    setDragOffset(null);
  };

  return (
    <div
      className={`swipe-action-row ${open ? "is-open" : ""}`}
      style={{ "--swipe-offset": `${visualOffset}px` } as CSSProperties}
      data-dragging={isDragging ? "true" : "false"}
    >
      <div className="swipe-action-buttons" aria-hidden={!open}>
        <button type="button" className="swipe-edit-button" disabled={!open} onClick={() => { onOpenChange(null); onEdit(); }}>编辑</button>
        <button type="button" className="swipe-delete-button" disabled={!open} onClick={() => { onOpenChange(null); onDelete(); }}>删除</button>
      </div>
      <div
        className={`swipe-action-content ${className}`}
        role="button"
        tabIndex={0}
        aria-label={open ? "收起操作" : "查看详情"}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (open) onOpenChange(null);
            else onView();
          }
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => finishPointer(event)}
        onPointerCancel={(event) => finishPointer(event, true)}
        data-dragging={isDragging ? "true" : "false"}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest(".swipe-action-buttons")) return;
          if (draggingRef.current) {
            draggingRef.current = false;
            event.preventDefault();
            return;
          }
          if (open) {
            onOpenChange(null);
            return;
          }
          onView();
        }}
      >
        {children}
      </div>
    </div>
  );
}

export interface ActiveNoteContext {
  id: string;
  title: string;
  plainText: string;
  mode: "notes" | "knowledge" | "birthdays" | "anniversaries" | "holidays";
}

export interface NotesPageAiBridge {
  flush: () => Promise<boolean>;
  applyNote: (note: NoteItem) => void;
}

interface NotesModuleProps {
  accountId: string;
  refreshToken: number;
  backEventName?: string;
  initialNoteId?: string | null;
  initialMode?: "notes" | "knowledge" | "birthdays" | "anniversaries" | "holidays";
  knowledgeOnly?: boolean;
  aiBridgeRef?: MutableRefObject<NotesPageAiBridge | null>;
  aiBusy?: boolean;
  onActiveNoteChange?: (note: ActiveNoteContext | null) => void;
  onOpenAi?: (prompt?: string, autoSend?: boolean) => void;
  onNotesChanged?: () => void;
  onNotesSynced?: (notes: NoteItem[]) => void;
  onBirthdaysChanged?: (birthdays: BirthdayItem[]) => void;
  onAnniversariesChanged?: (anniversaries: AnniversaryItem[]) => void;
  onHolidaysChanged?: (holidays: HolidayItem[]) => void;
  holidayReminderEnabled?: boolean;
  holidayCalendarEnabled?: boolean;
  onHolidayReminderEnabledChange?: (enabled: boolean) => Promise<void> | void;
  onHolidayCalendarEnabledChange?: (enabled: boolean) => Promise<void> | void;
}

function formatNoteTime(value: string) {
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return date.toLocaleString("zh-CN", sameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function knowledgeStatusLabel(status: string) {
  if (status === "ready") return "AI 已提炼";
  if (status === "fallback") return "本地已索引";
  if (status === "disabled") return "未收录";
  return "正在整理";
}

function toDisplayAssetUrls(html: string) {
  const base = API_BASE.replace(/\/+$/, "");
  return html
    .replaceAll('src="/notes/assets/', `src="${base}/notes/assets/`)
    .replaceAll("src='/notes/assets/", `src='${base}/notes/assets/`);
}

function toStoredAssetUrls(html: string) {
  const base = API_BASE.replace(/\/+$/, "");
  return html
    .replaceAll(`src="${base}/notes/assets/`, 'src="/notes/assets/')
    .replaceAll(`src='${base}/notes/assets/`, "src='/notes/assets/");
}

export function NotesModule({
  accountId,
  refreshToken,
  backEventName,
  initialNoteId = null,
  initialMode = "notes",
  knowledgeOnly = false,
  aiBridgeRef,
  aiBusy = false,
  onActiveNoteChange,
  onOpenAi,
  onNotesChanged,
  onNotesSynced,
  onBirthdaysChanged,
  onAnniversariesChanged,
  onHolidaysChanged,
  holidayReminderEnabled = true,
  holidayCalendarEnabled = true,
  onHolidayReminderEnabledChange,
  onHolidayCalendarEnabledChange,
}: NotesModuleProps) {
  const [mode, setMode] = useState<"notes" | "knowledge" | "birthdays" | "anniversaries" | "holidays">(initialMode);
  const [modeDirection, setModeDirection] = useState(1);
  const [editorOpen, setEditorOpen] = useState(false);
  const editorReturnModeRef = useRef<"notes" | "knowledge">("notes");
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [birthdays, setBirthdays] = useState<BirthdayItem[]>([]);
  const [anniversaries, setAnniversaries] = useState<AnniversaryItem[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [holidaysLoading, setHolidaysLoading] = useState(false);
  const [holidayArchivedView, setHolidayArchivedView] = useState(false);
  const [holidayEditorOpen, setHolidayEditorOpen] = useState(false);
  const [holidayEditingId, setHolidayEditingId] = useState<string | null>(null);
  const [holidayName, setHolidayName] = useState("");
  const [holidayCalendar, setHolidayCalendar] = useState<HolidayCalendarType>("solar");
  const [holidayMonth, setHolidayMonth] = useState(() => new Date().getMonth() + 1);
  const [holidayDay, setHolidayDay] = useState(() => new Date().getDate());
  const [holidayLeapMonth, setHolidayLeapMonth] = useState(false);
  const [holidayReminder, setHolidayReminder] = useState(true);
  const [holidayReminderTime, setHolidayReminderTime] = useState("10:00");
  const [holidayShowOnCalendar, setHolidayShowOnCalendar] = useState(true);
  const [holidayNotes, setHolidayNotes] = useState("");
  const [holidaySaving, setHolidaySaving] = useState(false);
  const holidayNameInputRef = useRef<HTMLInputElement | null>(null);
  const [birthdaysLoading, setBirthdaysLoading] = useState(false);
  const [birthdayEditorOpen, setBirthdayEditorOpen] = useState(false);
  const [birthdayEditingId, setBirthdayEditingId] = useState<string | null>(null);
  const [birthdayName, setBirthdayName] = useState("");
  const [birthdayCalendar, setBirthdayCalendar] = useState<BirthdayCalendarType>("solar");
  const [birthdayMonth, setBirthdayMonth] = useState(() => new Date().getMonth() + 1);
  const [birthdayDay, setBirthdayDay] = useState(() => new Date().getDate());
  const [birthdayYear, setBirthdayYear] = useState("");
  const [birthdayLeapMonth, setBirthdayLeapMonth] = useState(false);
  const [birthdayReminder, setBirthdayReminder] = useState(true);
  const [birthdayReminderTime, setBirthdayReminderTime] = useState("10:00");
  const [birthdayNotes, setBirthdayNotes] = useState("");
  const [birthdaySaving, setBirthdaySaving] = useState(false);
  const birthdayNameInputRef = useRef<HTMLInputElement | null>(null);
  const [anniversaryEditorOpen, setAnniversaryEditorOpen] = useState(false);
  const [anniversaryEditingId, setAnniversaryEditingId] = useState<string | null>(null);
  const [anniversaryName, setAnniversaryName] = useState("");
  const [anniversaryCalendar, setAnniversaryCalendar] = useState<AnniversaryCalendarType>("solar");
  const [anniversaryMonth, setAnniversaryMonth] = useState(() => new Date().getMonth() + 1);
  const [anniversaryDay, setAnniversaryDay] = useState(() => new Date().getDate());
  const [anniversaryYear, setAnniversaryYear] = useState(() => String(new Date().getFullYear()));
  const [anniversaryLeapMonth, setAnniversaryLeapMonth] = useState(false);
  const [anniversaryReminder, setAnniversaryReminder] = useState(true);
  const [anniversaryReminderTime, setAnniversaryReminderTime] = useState("10:00");
  const [anniversaryNotes, setAnniversaryNotes] = useState("");
  const [anniversarySaving, setAnniversarySaving] = useState(false);
  const anniversaryNameInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [contentHtml, setContentHtml] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [pinned, setPinned] = useState(false);
  const [knowledgeEnabled, setKnowledgeEnabled] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const [revisions, setRevisions] = useState<NoteRevision[]>([]);
  const [knowledgeOverview, setKnowledgeOverview] = useState<KnowledgeOverview | null>(null);
  const [knowledgeQuery, setKnowledgeQuery] = useState("");
  const [knowledgeHits, setKnowledgeHits] = useState<KnowledgeSearchHit[]>([]);
  const [knowledgeSearching, setKnowledgeSearching] = useState(false);
  const [editorRevision, setEditorRevision] = useState(0);
  const [cacheReady, setCacheReady] = useState(false);
  const [dialog, setDialog] = useState<AppDialogRequest | null>(null);
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null);
  const [noteDetail, setNoteDetail] = useState<NoteItem | null>(null);
  const [birthdayDetail, setBirthdayDetail] = useState<BirthdayItem | null>(null);
  const [anniversaryDetail, setAnniversaryDetail] = useState<AnniversaryItem | null>(null);
  const [holidayDetail, setHolidayDetail] = useState<HolidayItem | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const pendingEditorHtmlRef = useRef<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const savingRef = useRef(false);
  const saveWaitersRef = useRef<Array<() => void>>([]);
  const savedRangeRef = useRef<Range | null>(null);
  const dirtyRef = useRef(false);
  const cacheRef = useRef<NotesLocalCache | null>(null);
  const cacheReadyRef = useRef(false);
  const handledInitialNoteRef = useRef<string | null>(null);
  const activeRef = useRef({
    id: null as string | null,
    title: "",
    contentHtml: "",
    tagsText: "",
    pinned: false,
    knowledgeEnabled: true,
  });
  activeRef.current = {
    id: selectedId,
    title,
    contentHtml,
    tagsText,
    pinned,
    knowledgeEnabled,
  };
  dirtyRef.current = dirty;

  const selectedNote = useMemo(
    () => notes.find((note) => note.id === selectedId) ?? null,
    [notes, selectedId],
  );
  const visibleNotes = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return notes;
    return notes.filter((note) =>
      `${note.title} ${note.plain_text} ${note.tags.join(" ")}`.toLowerCase().includes(query));
  }, [notes, searchQuery]);
  const sortedBirthdays = useMemo(
    () => [...birthdays].sort((left, right) => {
      const leftDays = daysUntilBirthday(left) ?? Number.MAX_SAFE_INTEGER;
      const rightDays = daysUntilBirthday(right) ?? Number.MAX_SAFE_INTEGER;
      return leftDays - rightDays || left.name.localeCompare(right.name, "zh-CN");
    }),
    [birthdays],
  );
  const sortedAnniversaries = useMemo(
    () => [...anniversaries].sort((left, right) => {
      const leftDays = daysUntilAnniversary(left) ?? Number.MAX_SAFE_INTEGER;
      const rightDays = daysUntilAnniversary(right) ?? Number.MAX_SAFE_INTEGER;
      return leftDays - rightDays || left.name.localeCompare(right.name, "zh-CN");
    }),
    [anniversaries],
  );
  const activeHolidays = useMemo(() => holidays.filter((item) => !item.deleted_at), [holidays]);
  const archivedHolidays = useMemo(
    () => holidays.filter((item) => item.deleted_at).sort((left, right) => (right.deleted_at ?? "").localeCompare(left.deleted_at ?? "")),
    [holidays],
  );
  const sortedHolidays = useMemo(
    () => [...activeHolidays].sort((left, right) => {
      const leftDays = daysUntilHoliday(left) ?? Number.MAX_SAFE_INTEGER;
      const rightDays = daysUntilHoliday(right) ?? Number.MAX_SAFE_INTEGER;
      return leftDays - rightDays || left.name.localeCompare(right.name, "zh-CN");
    }),
    [activeHolidays],
  );

  const showMessage = (value: string) => {
    setMessage(value);
    window.setTimeout(() => setMessage((current) => current === value ? null : current), 2600);
  };

  const switchMode = (next: "notes" | "knowledge" | "birthdays" | "anniversaries" | "holidays") => {
    if (next === mode) return;
    const order = ["notes", "knowledge", "birthdays", "anniversaries", "holidays"];
    setModeDirection(order.indexOf(next) >= order.indexOf(mode) ? 1 : -1);
    setMode(next);
  };

  const persistCache = useCallback((patch: Partial<NotesLocalCache>) => {
    if (!cacheReadyRef.current) return;
    const base = cacheRef.current ?? createEmptyNotesCache();
    const next: NotesLocalCache = {
      ...base,
      ...patch,
      version: 1,
      updatedAt: Date.now(),
    };
    cacheRef.current = next;
    writeNotesCache(accountId, next);
  }, [accountId]);

  const loadBirthdays = async () => {
    const localBirthdays = getCachedLocalWorkspace(accountId)?.birthdays;
    if (localBirthdays?.length) {
      setBirthdays(localBirthdays);
      onBirthdaysChanged?.(localBirthdays);
    }
    setBirthdaysLoading(true);
    try {
      const result = await api.birthdays();
      await api.mergeBirthdaysToLocal(result);
      const merged = getCachedLocalWorkspace(accountId)?.birthdays ?? result;
      setBirthdays(merged);
      onBirthdaysChanged?.(merged);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "加载生日记录失败");
    } finally {
      setBirthdaysLoading(false);
    }
  };

  const resetBirthdayForm = () => {
    const today = new Date();
    setBirthdayEditingId(null);
    setBirthdayName("");
    setBirthdayCalendar("solar");
    setBirthdayMonth(today.getMonth() + 1);
    setBirthdayDay(today.getDate());
    setBirthdayYear("");
    setBirthdayLeapMonth(false);
    setBirthdayReminder(true);
    setBirthdayReminderTime("10:00");
    setBirthdayNotes("");
  };

  const openCreateBirthday = () => {
    resetBirthdayForm();
    setBirthdayEditorOpen(true);
    window.setTimeout(() => birthdayNameInputRef.current?.focus(), 50);
  };

  const closeBirthdayEditor = () => {
    if (birthdaySaving) return;
    setBirthdayEditorOpen(false);
    resetBirthdayForm();
  };

  const editBirthday = (item: BirthdayItem) => {
    setBirthdayEditingId(item.id);
    setBirthdayName(item.name);
    setBirthdayCalendar(item.calendar_type);
    setBirthdayMonth(item.birth_month);
    setBirthdayDay(item.birth_day);
    setBirthdayYear(item.birth_year ? String(item.birth_year) : "");
    setBirthdayLeapMonth(item.is_leap_month);
    setBirthdayReminder(item.reminder_enabled);
    setBirthdayReminderTime(item.reminder_time || "10:00");
    setBirthdayNotes(item.notes);
    setBirthdayEditorOpen(true);
    window.setTimeout(() => birthdayNameInputRef.current?.focus(), 50);
  };

  const saveBirthday = async () => {
    const name = birthdayName.trim();
    if (!name) {
      showMessage("请填写朋友姓名");
      return;
    }
    const reminderTime = birthdayReminderTime.trim() || "10:00";
    if (!reminderTime.match(/^(?:[01]\d|2[0-3]):[0-5]\d$/)) {
      showMessage("提醒时间格式应为 HH:MM");
      return;
    }
    const payload = {
      name,
      calendar_type: birthdayCalendar,
      birth_month: birthdayMonth,
      birth_day: birthdayDay,
      birth_year: birthdayYear ? Number(birthdayYear) : null,
      is_leap_month: birthdayCalendar === "lunar" && birthdayLeapMonth,
      reminder_enabled: birthdayReminder,
      reminder_time: reminderTime,
      notes: birthdayNotes.trim(),
    };
    setBirthdaySaving(true);
    const editing = Boolean(birthdayEditingId);
    try {
      const saved = birthdayEditingId
        ? await api.updateBirthday(birthdayEditingId, payload)
        : await api.createBirthday(payload);
      const next = birthdayEditingId
        ? birthdays.map((item) => item.id === saved.id ? saved : item)
        : [...birthdays, saved];
      setBirthdays(next);
      onBirthdaysChanged?.(next);
      setBirthdayEditorOpen(false);
      resetBirthdayForm();
      showMessage(editing ? "生日记录已更新" : "生日记录已添加");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "保存生日记录失败");
    } finally {
      setBirthdaySaving(false);
    }
  };

  const removeBirthday = async (item: BirthdayItem) => {
    setDialog({
      title: "删除生日记录",
      message: `确认删除 ${item.name} 的生日记录吗？`,
      confirmLabel: "删除",
      tone: "danger",
      onConfirm: async () => {
        await api.deleteBirthday(item.id);
        const next = birthdays.filter((birthday) => birthday.id !== item.id);
        setBirthdays(next);
        onBirthdaysChanged?.(next);
        if (birthdayEditingId === item.id) {
          setBirthdayEditorOpen(false);
          resetBirthdayForm();
        }
        showMessage("生日记录已删除");
      },
    });
  };

  const loadAnniversaries = async () => {
    const localItems = getCachedLocalWorkspace(accountId)?.anniversaries;
    if (localItems?.length) {
      setAnniversaries(localItems);
      onAnniversariesChanged?.(localItems);
    }
    try {
      const result = await api.anniversaries();
      await api.mergeAnniversariesToLocal(result);
      const merged = getCachedLocalWorkspace(accountId)?.anniversaries ?? result;
      setAnniversaries(merged);
      onAnniversariesChanged?.(merged);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "加载纪念日失败");
    }
  };

  const resetAnniversaryForm = () => {
    const today = new Date();
    setAnniversaryEditingId(null);
    setAnniversaryName("");
    setAnniversaryCalendar("solar");
    setAnniversaryMonth(today.getMonth() + 1);
    setAnniversaryDay(today.getDate());
    setAnniversaryYear(String(today.getFullYear()));
    setAnniversaryLeapMonth(false);
    setAnniversaryReminder(true);
    setAnniversaryReminderTime("10:00");
    setAnniversaryNotes("");
  };

  const openCreateAnniversary = () => {
    resetAnniversaryForm();
    setAnniversaryEditorOpen(true);
    window.setTimeout(() => anniversaryNameInputRef.current?.focus(), 50);
  };

  const closeAnniversaryEditor = () => {
    if (anniversarySaving) return;
    setAnniversaryEditorOpen(false);
    resetAnniversaryForm();
  };

  const editAnniversary = (item: AnniversaryItem) => {
    setAnniversaryEditingId(item.id);
    setAnniversaryName(item.name);
    setAnniversaryCalendar(item.calendar_type);
    setAnniversaryMonth(item.anniversary_month);
    setAnniversaryDay(item.anniversary_day);
    setAnniversaryYear(item.anniversary_year ? String(item.anniversary_year) : "");
    setAnniversaryLeapMonth(item.is_leap_month);
    setAnniversaryReminder(item.reminder_enabled);
    setAnniversaryReminderTime(item.reminder_time || "10:00");
    setAnniversaryNotes(item.notes);
    setAnniversaryEditorOpen(true);
    window.setTimeout(() => anniversaryNameInputRef.current?.focus(), 50);
  };

  const saveAnniversary = async () => {
    const name = anniversaryName.trim();
    if (!name) {
      showMessage("请填写纪念日名称");
      return;
    }
    const reminderTime = anniversaryReminderTime.trim() || "10:00";
    if (!reminderTime.match(/^(?:[01]\d|2[0-3]):[0-5]\d$/)) {
      showMessage("提醒时间格式应为 HH:MM");
      return;
    }
    const payload = {
      name,
      calendar_type: anniversaryCalendar,
      anniversary_month: anniversaryMonth,
      anniversary_day: anniversaryDay,
      anniversary_year: anniversaryYear ? Number(anniversaryYear) : null,
      is_leap_month: anniversaryCalendar === "lunar" && anniversaryLeapMonth,
      reminder_enabled: anniversaryReminder,
      reminder_time: reminderTime,
      notes: anniversaryNotes.trim(),
    };
    setAnniversarySaving(true);
    const editing = Boolean(anniversaryEditingId);
    try {
      const saved = anniversaryEditingId
        ? await api.updateAnniversary(anniversaryEditingId, payload)
        : await api.createAnniversary(payload);
      const next = anniversaryEditingId
        ? anniversaries.map((item) => item.id === saved.id ? saved : item)
        : [...anniversaries, saved];
      setAnniversaries(next);
      onAnniversariesChanged?.(next);
      setAnniversaryEditorOpen(false);
      resetAnniversaryForm();
      showMessage(editing ? "纪念日已更新" : "纪念日已添加");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "保存纪念日失败");
    } finally {
      setAnniversarySaving(false);
    }
  };

  const removeAnniversary = async (item: AnniversaryItem) => {
    setDialog({
      title: "删除纪念日",
      message: `确认删除 ${item.name} 的纪念日记录吗？`,
      confirmLabel: "删除",
      tone: "danger",
      onConfirm: async () => {
        await api.deleteAnniversary(item.id);
        const next = anniversaries.filter((entry) => entry.id !== item.id);
        setAnniversaries(next);
        onAnniversariesChanged?.(next);
        if (anniversaryEditingId === item.id) {
          setAnniversaryEditorOpen(false);
          resetAnniversaryForm();
        }
        showMessage("纪念日已删除");
      },
    });
  };

  const mergeHolidaysWithPending = (remoteItems: HolidayItem[]) => {
    const localItemsNow = getCachedLocalWorkspace(accountId)?.holidays ?? [];
    const queuedHolidayIds = new Set(
      (getCachedLocalSyncMeta(accountId)?.queue ?? [])
        .map((entry) => entry.mutation)
        .filter((mutation): mutation is Extract<typeof mutation, { kind: "holiday.create" | "holiday.update" | "holiday.delete" | "holiday.restore" }> =>
          mutation.kind === "holiday.create"
          || mutation.kind === "holiday.update"
          || mutation.kind === "holiday.delete"
          || mutation.kind === "holiday.restore")
        .map((mutation) => mutation.kind === "holiday.create" ? mutation.entity.id : mutation.id),
    );
    const localById = new Map(localItemsNow.map((item) => [item.id, item]));
    const merged = remoteItems.map((remote) => (
      queuedHolidayIds.has(remote.id) ? (localById.get(remote.id) ?? remote) : remote
    ));
    const remoteIds = new Set(remoteItems.map((item) => item.id));
    for (const item of localItemsNow) {
      if (!remoteIds.has(item.id) && (queuedHolidayIds.has(item.id) || item.id.startsWith("local-"))) {
        merged.push(item);
      }
    }
    return merged;
  };

  const applyHolidaysUpdate = (updater: (current: HolidayItem[]) => HolidayItem[]) => {
    setHolidays((current) => {
      const next = updater(current);
      onHolidaysChanged?.(next);
      return next;
    });
  };

  const loadHolidays = async () => {
    const localItems = getCachedLocalWorkspace(accountId)?.holidays;
    if (localItems?.length) {
      setHolidays(localItems);
      onHolidaysChanged?.(localItems);
    }
    setHolidaysLoading(true);
    try {
      const result = await api.holidays();
      const merged = mergeHolidaysWithPending(result);
      if (result.length) await api.mergeHolidaysToLocal(result);
      setHolidays(merged);
      onHolidaysChanged?.(merged);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "加载节日失败");
    } finally {
      setHolidaysLoading(false);
    }
  };

  const resetHolidayForm = () => {
    const today = new Date();
    setHolidayEditingId(null);
    setHolidayName("");
    setHolidayCalendar("solar");
    setHolidayMonth(today.getMonth() + 1);
    setHolidayDay(today.getDate());
    setHolidayLeapMonth(false);
    setHolidayReminder(true);
    setHolidayReminderTime("10:00");
    setHolidayShowOnCalendar(true);
    setHolidayNotes("");
  };

  const openCreateHoliday = () => {
    resetHolidayForm();
    setHolidayEditorOpen(true);
    window.setTimeout(() => holidayNameInputRef.current?.focus(), 50);
  };

  const closeHolidayEditor = () => {
    if (holidaySaving) return;
    setHolidayEditorOpen(false);
    resetHolidayForm();
  };

  const editHoliday = (item: HolidayItem) => {
    setHolidayEditingId(item.id);
    setHolidayName(item.name);
    setHolidayCalendar(item.calendar_type);
    setHolidayMonth(item.month);
    setHolidayDay(item.day);
    setHolidayLeapMonth(item.is_leap_month);
    setHolidayReminder(item.reminder_enabled);
    setHolidayReminderTime(item.reminder_time || "10:00");
    setHolidayShowOnCalendar(item.show_on_calendar);
    setHolidayNotes(item.notes);
    setHolidayEditorOpen(true);
    window.setTimeout(() => holidayNameInputRef.current?.focus(), 50);
  };

  const saveHoliday = async () => {
    const name = holidayName.trim();
    if (!name) {
      showMessage("请填写节日名称");
      return;
    }
    const reminderTime = holidayReminderTime.trim() || "10:00";
    if (!reminderTime.match(/^(?:[01]\d|2[0-3]):[0-5]\d$/)) {
      showMessage("提醒时间格式应为 HH:MM");
      return;
    }
    const payload = {
      name,
      calendar_type: holidayCalendar,
      month: holidayMonth,
      day: holidayDay,
      is_leap_month: holidayCalendar === "lunar" && holidayLeapMonth,
      builtin_key: holidayEditingId ? holidays.find((item) => item.id === holidayEditingId)?.builtin_key ?? null : null,
      reminder_enabled: holidayReminder,
      reminder_time: reminderTime,
      show_on_calendar: holidayShowOnCalendar,
      notes: holidayNotes.trim(),
      deleted_at: null,
    };
    setHolidaySaving(true);
    const editingId = holidayEditingId;
    const editing = Boolean(editingId);
    try {
      const saved = editingId
        ? await api.updateHoliday(editingId, payload)
        : await api.createHoliday(payload);
      applyHolidaysUpdate((current) => (
        editingId
          ? current.map((item) => item.id === saved.id ? saved : item)
          : [...current, saved]
      ));
      setHolidayEditorOpen(false);
      resetHolidayForm();
      showMessage(editing ? "节日已更新" : "节日已添加");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "保存节日失败");
    } finally {
      setHolidaySaving(false);
    }
  };

  const archiveHoliday = async (item: HolidayItem) => {
    try {
      await api.deleteHoliday(item.id);
      const now = new Date().toISOString();
      applyHolidaysUpdate((current) => current.map((entry) => entry.id === item.id
        ? { ...entry, deleted_at: now, updated_at: now }
        : entry));
      showMessage("节日已移入归档");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "归档节日失败");
    }
  };

  const restoreHoliday = async (item: HolidayItem) => {
    try {
      await api.restoreHoliday(item.id);
      const now = new Date().toISOString();
      applyHolidaysUpdate((current) => current.map((entry) => entry.id === item.id
        ? { ...entry, deleted_at: null, updated_at: now }
        : entry));
      showMessage("节日已恢复");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "恢复节日失败");
    }
  };

  const restoreAllHolidays = async () => {
    try {
      const restored = await Promise.all(archivedHolidays.map((item) => api.restoreHoliday(item.id)));
      const restoredIds = new Set(restored.map((item) => item.id));
      const now = new Date().toISOString();
      applyHolidaysUpdate((current) => current.map((entry) => restoredIds.has(entry.id)
        ? { ...entry, deleted_at: null, updated_at: now }
        : entry));
      showMessage("归档节日已全部恢复");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "恢复节日失败");
    }
  };

  const updateHolidayFlags = async (item: HolidayItem, patch: Partial<Pick<HolidayItem, "reminder_enabled" | "show_on_calendar">>) => {
    const previous = holidays;
    applyHolidaysUpdate((current) => current.map((entry) => (
      entry.id === item.id ? { ...entry, ...patch, updated_at: new Date().toISOString() } : entry
    )));
    try {
      const saved = await api.updateHoliday(item.id, patch);
      applyHolidaysUpdate((current) => current.map((entry) => entry.id === item.id ? saved : entry));
    } catch (error) {
      applyHolidaysUpdate(() => previous);
      showMessage(error instanceof Error ? error.message : "更新节日设置失败");
    }
  };

  const toggleHolidayMaster = async (
    field: "reminder_enabled" | "show_on_calendar",
    enabled: boolean,
  ) => {
    const previous = holidays;
    const now = new Date().toISOString();
    applyHolidaysUpdate((current) => current.map((entry) => (
      entry.deleted_at ? entry : { ...entry, [field]: enabled, updated_at: now }
    )));
    try {
      if (field === "reminder_enabled") {
        await onHolidayReminderEnabledChange?.(enabled);
      } else {
        await onHolidayCalendarEnabledChange?.(enabled);
      }
    } catch (error) {
      applyHolidaysUpdate(() => previous);
      showMessage(error instanceof Error ? error.message : "更新节日总开关失败");
    }
  };

  useEffect(() => {
    if (!birthdayEditorOpen && !anniversaryEditorOpen && !holidayEditorOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !birthdaySaving && !anniversarySaving && !holidaySaving) {
        if (birthdayEditorOpen) closeBirthdayEditor();
        if (anniversaryEditorOpen) closeAnniversaryEditor();
        if (holidayEditorOpen) closeHolidayEditor();
      }
    };
    const onBack = (event: Event) => {
      if (editorOpen || birthdaySaving || anniversarySaving || holidaySaving) return;
      event.preventDefault();
      if (birthdayEditorOpen) closeBirthdayEditor();
      if (anniversaryEditorOpen) closeAnniversaryEditor();
      if (holidayEditorOpen) closeHolidayEditor();
    };
    window.addEventListener("keydown", onKeyDown);
    if (backEventName) window.addEventListener(backEventName, onBack, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (backEventName) window.removeEventListener(backEventName, onBack, true);
    };
  }, [anniversaryEditorOpen, anniversarySaving, backEventName, birthdayEditorOpen, birthdaySaving, editorOpen, holidayEditorOpen, holidaySaving]);

  const applyNoteToEditor = (note: NoteItem | null) => {
    setSelectedId(note?.id ?? null);
    setTitle(note?.title ?? "");
    setContentHtml(note?.content_html ?? "");
    setTagsText(note?.tags?.join("，") ?? "");
    setPinned(Boolean(note?.pinned));
    setKnowledgeEnabled(note?.knowledge_enabled ?? true);
    setDirty(false);
    setEditorRevision((value) => value + 1);
    const nextHtml = toDisplayAssetUrls(note?.content_html ?? "");
    if (editorRef.current) {
      editorRef.current.innerHTML = nextHtml;
      pendingEditorHtmlRef.current = null;
    } else {
      pendingEditorHtmlRef.current = nextHtml;
    }
  };

  const applyNotesFromLocal = (localNotes: NoteItem[], preferredId?: string | null) => {
    setNotes(localNotes);
    const wanted = preferredId || initialNoteId || activeRef.current.id;
    const next = localNotes.find((note) => note.id === wanted) ?? localNotes[0] ?? null;
    const active = activeRef.current;
    const selectionChanged = active.id !== (next?.id ?? null);
    if (!active.id || selectionChanged) {
      applyNoteToEditor(next);
    }
  };

  const markDirty = () => {
    dirtyRef.current = true;
    setDirty(true);
  };

  const saveCurrent = async (silent = false): Promise<boolean> => {
    while (savingRef.current) {
      await new Promise<void>((resolve) => {
        saveWaitersRef.current.push(resolve);
      });
    }
    const snapshot = activeRef.current;
    if (!snapshot.id || !dirtyRef.current) return true;
    savingRef.current = true;
    setSaving(true);
    try {
      const editorHtml = editorRef.current?.innerHTML;
      if (editorHtml !== undefined) {
        const storedHtml = toStoredAssetUrls(editorHtml);
        if (storedHtml !== snapshot.contentHtml) {
          snapshot.contentHtml = storedHtml;
          setContentHtml(storedHtml);
        }
      }
      const tags = snapshot.tagsText
        .split(/[,，]/)
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 12);
      const saved = await api.updateNote(snapshot.id, {
        title: snapshot.title.trim() || "未命名笔记",
        content_html: snapshot.contentHtml,
        tags,
        pinned: snapshot.pinned,
        knowledge_enabled: snapshot.knowledgeEnabled,
      });
      setNotes((current) => current.map((note) => note.id === saved.id ? saved : note));
      if (
        activeRef.current.id === snapshot.id
        && activeRef.current.title === snapshot.title
        && activeRef.current.tagsText === snapshot.tagsText
        && activeRef.current.pinned === snapshot.pinned
        && activeRef.current.knowledgeEnabled === snapshot.knowledgeEnabled
        && toStoredAssetUrls(editorRef.current?.innerHTML ?? "") === snapshot.contentHtml
      ) {
        dirtyRef.current = false;
        setDirty(false);
      }
      if (!silent) showMessage("笔记已保存");
      onNotesChanged?.();
      if (saved.knowledge_enabled) {
        window.setTimeout(() => void refreshListOnly(), 2200);
      }
      if (mode === "knowledge") void loadKnowledgeOverview();
      return true;
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "保存失败，请稍后重试");
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
      const waiters = saveWaitersRef.current.splice(0);
      waiters.forEach((resolve) => resolve());
    }
  };
  const saveCurrentRef = useRef(saveCurrent);
  saveCurrentRef.current = saveCurrent;
  const applyNoteToEditorRef = useRef(applyNoteToEditor);
  applyNoteToEditorRef.current = applyNoteToEditor;

  const loadNotes = async (preferredId?: string | null, background = false) => {
    if (dirtyRef.current) return;
    if (!background) setLoading(true);
    try {
      const result = await api.notes();
      await api.mergeNotesToLocal(result);
      const localResult = getCachedLocalWorkspace(accountId)?.notes ?? result;
      onNotesSynced?.(localResult);
      applyNotesFromLocal(localResult, preferredId);
    } catch (error) {
      if (background && cacheRef.current) {
        showMessage("网络不可用，已显示本地缓存");
      } else {
        showMessage(error instanceof Error ? error.message : "加载笔记失败");
      }
    } finally {
      setLoading(false);
    }
  };

  const loadKnowledgeOverview = async () => {
    try {
      setKnowledgeOverview(await api.knowledgeOverview());
    } catch (error) {
      if (cacheRef.current?.knowledgeOverview) {
        showMessage("网络不可用，已显示缓存知识库");
      } else {
        showMessage(error instanceof Error ? error.message : "加载知识库失败");
      }
    }
  };

  const refreshListOnly = async () => {
    if (dirtyRef.current) return;
    try {
      const result = await api.notes();
      await api.mergeNotesToLocal(result);
      const localResult = getCachedLocalWorkspace(accountId)?.notes ?? result;
      onNotesSynced?.(localResult);
      applyNotesFromLocal(localResult);
    } catch {
      // Keep the current list if a background refresh is temporarily unavailable.
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const cached = await loadNotesCache(accountId);
      if (cancelled) return;
      const initialCache = cached ?? createEmptyNotesCache();
      cacheRef.current = initialCache;
      cacheReadyRef.current = true;
      if (cached) {
        setNotes(cached.notes);
        setBirthdays(cached.birthdays);
        setAnniversaries(cached.anniversaries);
        setHolidays(cached.holidays);
        onBirthdaysChanged?.(cached.birthdays);
        onAnniversariesChanged?.(cached.anniversaries);
        onHolidaysChanged?.(cached.holidays);
        setMode(knowledgeOnly ? "knowledge" : initialMode);
        setKnowledgeOverview(cached.knowledgeOverview);
        setKnowledgeQuery(cached.knowledgeQuery);
        setKnowledgeHits(cached.knowledgeHits);
        if (initialNoteId && !knowledgeOnly) {
          const next = cached.notes.find((note) => note.id === initialNoteId) ?? null;
          if (next) {
            applyNoteToEditor(next);
            setEditorOpen(true);
          }
        }
        setLoading(false);
      }
      setCacheReady(true);
      await loadNotes(initialNoteId || null, Boolean(cached));
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId, initialMode, knowledgeOnly]);

  useEffect(() => {
    if (!cacheReady) return;
    persistCache({ notes });
  }, [cacheReady, notes, persistCache]);

  useEffect(() => {
    if (!cacheReady) return;
    persistCache({ birthdays });
  }, [birthdays, cacheReady, persistCache]);
  useEffect(() => {
    if (!cacheReady) return;
    persistCache({ anniversaries });
  }, [anniversaries, cacheReady, persistCache]);
  useEffect(() => {
    if (!cacheReady) return;
    persistCache({ holidays });
  }, [holidays, cacheReady, persistCache]);

  useEffect(() => {
    if (!cacheReady) return;
    persistCache({ selectedNoteId: selectedId, mode: mode === "knowledge" ? "notes" : mode });
  }, [cacheReady, mode, persistCache, selectedId]);

  useEffect(() => {
    if (!cacheReady) return;
    persistCache({ knowledgeOverview });
  }, [cacheReady, knowledgeOverview, persistCache]);

  useEffect(() => {
    if (!cacheReady) return undefined;
    const syncNotes = () => {
      const localNotes = getCachedLocalWorkspace(accountId)?.notes;
      if (!localNotes) return;
      if (dirtyRef.current) {
        setNotes(localNotes);
        return;
      }
      applyNotesFromLocal(localNotes, activeRef.current.id);
    };
    const syncBirthdays = () => {
      const localBirthdays = getCachedLocalWorkspace(accountId)?.birthdays;
      if (!localBirthdays) return;
      setBirthdays(localBirthdays);
      onBirthdaysChanged?.(localBirthdays);
    };
    const syncAnniversaries = () => {
      const localItems = getCachedLocalWorkspace(accountId)?.anniversaries;
      if (!localItems) return;
      setAnniversaries(localItems);
      onAnniversariesChanged?.(localItems);
    };
    const syncHolidays = () => {
      const localItems = getCachedLocalWorkspace(accountId)?.holidays;
      if (!localItems) return;
      setHolidays(localItems);
      onHolidaysChanged?.(localItems);
    };
    const unsubscribe = subscribeLocalSync(() => {
      syncNotes();
      syncBirthdays();
      syncAnniversaries();
      syncHolidays();
    });
    return () => {
      unsubscribe();
    };
  }, [accountId, cacheReady]);

  useEffect(() => {
    if (mode !== "notes" || dirty) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !dirtyRef.current) {
        void refreshListOnly();
      }
    }, 30_000);
    const refreshOnFocus = () => {
      if (!dirtyRef.current) void refreshListOnly();
    };
    window.addEventListener("focus", refreshOnFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshOnFocus);
    };
  }, [dirty, mode]);

  useEffect(() => {
    if (!editorOpen) return undefined;
    const handleBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (dirtyRef.current) {
        void saveCurrentRef.current(true).then((saved) => {
          if (saved) {
            setEditorOpen(false);
            setMode(editorReturnModeRef.current);
          }
        });
      } else {
        setEditorOpen(false);
        setMode(editorReturnModeRef.current);
      }
    };
    if (backEventName) window.addEventListener(backEventName, handleBack, true);
    return () => {
      if (backEventName) window.removeEventListener(backEventName, handleBack, true);
    };
  }, [backEventName, editorOpen]);

  useEffect(() => {
    if (refreshToken <= 0 || dirty) return;
    void (async () => {
      await loadNotes(activeRef.current.id ?? initialNoteId);
      if (knowledgeOnly || mode === "knowledge") await loadKnowledgeOverview();
    })();
  }, [refreshToken]);

  useEffect(() => () => {
    void (async () => {
      while (savingRef.current) {
        await new Promise<void>((resolve) => {
          saveWaitersRef.current.push(resolve);
        });
      }
      const snapshot = activeRef.current;
      if (!snapshot.id || !dirtyRef.current) return;
      const tags = snapshot.tagsText
        .split(/[,，]/)
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 12);
      await api.updateNote(snapshot.id, {
        title: snapshot.title.trim() || "未命名笔记",
        content_html: snapshot.contentHtml,
        tags,
        pinned: snapshot.pinned,
        knowledge_enabled: snapshot.knowledgeEnabled,
      }).catch(() => undefined);
    })();
  }, []);

  useEffect(() => {
    if (knowledgeOnly || !initialNoteId || handledInitialNoteRef.current === initialNoteId) return;
    const target = notes.find((note) => note.id === initialNoteId);
    if (!target) return;
    handledInitialNoteRef.current = initialNoteId;
    void openNoteEditorRef.current(target);
  }, [initialNoteId, knowledgeOnly, notes]);

  useEffect(() => {
    if (mode === "birthdays") {
      void loadBirthdays();
    }
    if (mode === "anniversaries") {
      void loadAnniversaries();
    }
    if (mode === "holidays") {
      void loadHolidays();
    }
  }, [accountId, mode]);

  useEffect(() => {
    void (async () => {
      try {
        const result = await api.birthdays();
        await api.mergeBirthdaysToLocal(result);
        const merged = getCachedLocalWorkspace(accountId)?.birthdays ?? result;
        setBirthdays(merged);
        onBirthdaysChanged?.(merged);
      } catch {
        // The calendar and reminder scheduler retain the last account-scoped list.
      }
    })();
  }, [accountId]);

  useEffect(() => {
    void (async () => {
      try {
        const result = await api.anniversaries();
        await api.mergeAnniversariesToLocal(result);
        const merged = getCachedLocalWorkspace(accountId)?.anniversaries ?? result;
        setAnniversaries(merged);
        onAnniversariesChanged?.(merged);
      } catch {
        // Keep the last account-scoped anniversary list.
      }
    })();
  }, [accountId]);

  useEffect(() => {
    void (async () => {
      try {
        const result = await api.holidays();
        const merged = mergeHolidaysWithPending(result);
        if (result.length) await api.mergeHolidaysToLocal(result);
        setHolidays(merged);
        onHolidaysChanged?.(merged);
      } catch {
        // Keep the last account-scoped holiday list.
      }
    })();
  }, [accountId]);

  useEffect(() => {
    if (!editorRef.current) return;
    editorRef.current.innerHTML = pendingEditorHtmlRef.current ?? toDisplayAssetUrls(contentHtml || "");
    pendingEditorHtmlRef.current = null;
  }, [editorRevision]);

  useEffect(() => {
    if (!selectedId) {
      if (mode === "knowledge") {
        onActiveNoteChange?.({
          id: "",
          title: "个人知识库",
          plainText: "",
          mode: "knowledge",
        });
      } else if (mode === "birthdays") {
        onActiveNoteChange?.({
          id: "",
          title: "生日记录",
          plainText: birthdays
            .map((item) => `${item.name} ${birthdayDateLabel(item)}${item.notes ? ` ${item.notes}` : ""}`)
            .join("\n")
            .slice(0, 8000),
          mode: "birthdays",
        });
      } else if (mode === "anniversaries") {
        onActiveNoteChange?.({
          id: "",
          title: "纪念日",
          plainText: anniversaries
            .map((item) => `${item.name} ${anniversaryDateLabel(item)}${item.notes ? ` ${item.notes}` : ""}`)
            .join("\n")
            .slice(0, 8000),
          mode: "anniversaries",
        });
      } else if (mode === "holidays") {
        onActiveNoteChange?.({
          id: "",
          title: "节日",
          plainText: activeHolidays
            .map((item) => `${item.name} ${holidayDateLabelForItem(item)}${item.notes ? ` ${item.notes}` : ""}`)
            .join("\n")
            .slice(0, 8000),
          mode: "holidays",
        });
      } else {
        onActiveNoteChange?.(null);
      }
      return;
    }
    if (mode !== "notes") {
      onActiveNoteChange?.({
        id: "",
        title: mode === "knowledge" ? "个人知识库" : mode === "birthdays" ? "生日记录" : mode === "anniversaries" ? "纪念日" : "节日",
        plainText: mode === "birthdays"
          ? birthdays
            .map((item) => `${item.name} ${birthdayDateLabel(item)}${item.notes ? ` ${item.notes}` : ""}`)
            .join("\n")
            .slice(0, 8000)
          : mode === "anniversaries"
            ? anniversaries
              .map((item) => `${item.name} ${anniversaryDateLabel(item)}${item.notes ? ` ${item.notes}` : ""}`)
              .join("\n")
              .slice(0, 8000)
            : mode === "holidays"
              ? activeHolidays
                .map((item) => `${item.name} ${holidayDateLabelForItem(item)}${item.notes ? ` ${item.notes}` : ""}`)
                .join("\n")
                .slice(0, 8000)
              : "",
        mode,
      });
      return;
    }
    onActiveNoteChange?.({
      id: selectedId,
      title: title || "未命名笔记",
      plainText: (editorRef.current?.innerText ?? selectedNote?.plain_text ?? "").slice(0, 8000),
      mode,
    });
  }, [selectedId, title, contentHtml, mode, birthdays, anniversaries, activeHolidays]);

  useEffect(() => {
    if (!aiBridgeRef) return undefined;
    const bridge: NotesPageAiBridge = {
      flush: async () => {
        if (!activeRef.current.id || !dirtyRef.current) return true;
        return saveCurrentRef.current(true);
      },
      applyNote: (note) => {
        setNotes((current) => current.map((item) => item.id === note.id ? note : item));
        if (activeRef.current.id === note.id) {
          applyNoteToEditorRef.current(note);
        }
      },
    };
    aiBridgeRef.current = bridge;
    return () => {
      if (aiBridgeRef.current === bridge) aiBridgeRef.current = null;
    };
  }, [aiBridgeRef]);

  useEffect(() => {
    if (knowledgeOnly || mode === "knowledge") void loadKnowledgeOverview();
  }, [knowledgeOnly, mode]);

  const openNoteEditor = async (note: NoteItem) => {
    if (dirty) await saveCurrent(true);
    if (mode === "notes" || mode === "knowledge") editorReturnModeRef.current = mode;
    applyNoteToEditor(note);
    setRevisionsOpen(false);
    setMode("notes");
    setEditorOpen(true);
  };
  const openNoteEditorRef = useRef<(note: NoteItem) => Promise<void>>(async () => undefined);
  openNoteEditorRef.current = openNoteEditor;

  const closeNoteEditor = async () => {
    if (dirty) {
      const saved = await saveCurrent(true);
      if (!saved) return;
    }
    setEditorOpen(false);
    setMode(editorReturnModeRef.current);
  };

  const saveAndReturn = async () => {
    const saved = await saveCurrent(false);
    if (!saved) return;
    setEditorOpen(false);
    setMode(editorReturnModeRef.current);
  };

  const createNewNote = async () => {
    if (dirty) await saveCurrent(true);
    try {
      const created = await api.createNote({
        title: "未命名笔记",
        content_html: "<p><br></p>",
        knowledge_enabled: true,
      });
      setNotes((current) => [created, ...current]);
      editorReturnModeRef.current = mode === "knowledge" ? "knowledge" : "notes";
      applyNoteToEditor(created);
      setMode("notes");
      setEditorOpen(true);
      onNotesChanged?.();
      window.setTimeout(() => editorRef.current?.focus(), 0);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "新建笔记失败");
    }
  };

  const deleteSelected = async () => {
    if (!selectedId) return;
    setDialog({
      title: "删除笔记",
      message: "确定删除这篇笔记吗？删除后知识库中的对应内容也会移除。",
      confirmLabel: "删除",
      tone: "danger",
      onConfirm: async () => {
        await api.deleteNote(selectedId);
        const remaining = notes.filter((note) => note.id !== selectedId);
        setNotes(remaining);
        applyNoteToEditor(remaining[0] ?? null);
        onNotesChanged?.();
        showMessage("笔记已删除");
      },
    });
  };

  const syncEditorHtml = () => {
    if (!editorRef.current) return;
    setContentHtml(toStoredAssetUrls(editorRef.current.innerHTML));
    markDirty();
  };

  const runEditorCommand = (command: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    syncEditorHtml();
  };

  const insertLink = () => {
    setDialog({
      title: "插入链接",
      message: "仅支持 http 或 https 链接",
      confirmLabel: "插入",
      input: {
        label: "链接地址",
        placeholder: "https://example.com",
      },
      onConfirm: async (href) => {
        const value = href.trim();
        if (!value) return;
        if (!/^https?:\/\//i.test(value)) {
          showMessage("仅支持 http 或 https 链接");
          return;
        }
        runEditorCommand("createLink", value);
      },
    });
  };

  const uploadImage = async (file: File | undefined) => {
    if (!file) return;
    setUploadingImage(true);
    try {
      const asset = await api.uploadNoteAsset(file);
      const displayUrl = `${API_BASE.replace(/\/+$/, "")}${asset.url}`;
      editorRef.current?.focus();
      const selection = window.getSelection();
      if (savedRangeRef.current && selection && editorRef.current?.contains(savedRangeRef.current.commonAncestorContainer)) {
        selection.removeAllRanges();
        selection.addRange(savedRangeRef.current);
      }
      savedRangeRef.current = null;
      const inserted = document.execCommand("insertImage", false, displayUrl);
      if (!inserted && editorRef.current) {
        editorRef.current.insertAdjacentHTML("beforeend", `<p><img src="${displayUrl}" alt="${asset.file_name}"></p>`);
      }
      syncEditorHtml();
      showMessage("图片已插入");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "图片上传失败");
    } finally {
      setUploadingImage(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
    }
  };

  const openRevisions = async () => {
    if (!selectedId) return;
    if (dirty) await saveCurrent(true);
    try {
      setRevisions(await api.noteRevisions(selectedId));
      setRevisionsOpen(true);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "加载历史版本失败");
    }
  };

  const restoreRevision = async (revision: NoteRevision) => {
    if (!selectedId) return;
    try {
      const restored = await api.restoreNoteRevision(selectedId, revision.id);
      await api.mergeNotesToLocal([restored]);
      setNotes((current) => current.map((note) => note.id === restored.id ? restored : note));
      applyNoteToEditor(restored);
      setRevisionsOpen(false);
      onNotesChanged?.();
      showMessage("已恢复历史版本");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "恢复失败");
    }
  };

  const rebuildKnowledge = async () => {
    if (!selectedId || !knowledgeEnabled) return;
    if (dirty) await saveCurrent(true);
    try {
      const rebuilt = await api.rebuildNoteKnowledge(selectedId);
      setNotes((current) => current.map((note) => note.id === rebuilt.id ? rebuilt : note));
      onNotesChanged?.();
      showMessage("已重新索引并提交 AI 提炼");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "重建知识索引失败");
    }
  };

  const searchKnowledgeBase = async (queryOverride?: string) => {
    const query = (queryOverride ?? knowledgeQuery).trim();
    if (!query) {
      setKnowledgeHits([]);
      persistCache({ knowledgeQuery: "", knowledgeHits: [] });
      return;
    }
    setKnowledgeSearching(true);
    try {
      const result = await api.searchKnowledge(query);
      setKnowledgeHits(result.hits);
      persistCache({ knowledgeQuery: query, knowledgeHits: result.hits });
    } catch {
      const cachedQuery = cacheRef.current?.knowledgeQuery.trim();
      const cachedHits = cachedQuery === query && cacheRef.current?.knowledgeHits.length
        ? cacheRef.current.knowledgeHits
        : searchCachedNotes(notes, query);
      setKnowledgeHits(cachedHits);
      persistCache({ knowledgeQuery: query, knowledgeHits: cachedHits });
      showMessage(cachedHits.length
        ? "网络不可用，已显示本地缓存检索结果"
        : "网络不可用，本地缓存中没有匹配内容");
    } finally {
      setKnowledgeSearching(false);
    }
  };

  const clearKnowledgeResults = () => {
    setKnowledgeHits([]);
    persistCache({ knowledgeQuery: "", knowledgeHits: [] });
  };

  const askAi = (prompt?: string, autoSend = Boolean(prompt)) => {
    onOpenAi?.(prompt, autoSend);
  };

  const openImagePicker = () => {
    const selection = window.getSelection();
    if (selection?.rangeCount && editorRef.current?.contains(selection.anchorNode)) {
      savedRangeRef.current = selection.getRangeAt(0).cloneRange();
    } else {
      savedRangeRef.current = null;
    }
    imageInputRef.current?.click();
  };

  const activePrompt = () => {
    if (!selectedId) return "";
    return `请基于当前笔记《${title || "未命名笔记"}》（note_id: ${selectedId}）`;
  };

  return (
    <section className="notes-workspace">
      {(mode === "notes" || mode === "knowledge") && editorOpen && selectedId ? (
        <main className="note-editor-panel note-editor-panel-fullscreen">
          <div className="note-editor-header">
            <button className="note-editor-back" onClick={() => void closeNoteEditor()} aria-label="返回记录列表">
              <ArrowLeft size={18} /> 返回
            </button>
            <input
              className="note-title-input"
              value={title}
              disabled={aiBusy}
              onChange={(event) => {
                setTitle(event.target.value);
                markDirty();
              }}
              placeholder="笔记标题"
            />
            <div className="note-editor-status">
              {aiBusy ? <><Loader2 className="spin" size={14} /> AI 正在修改</> : saving ? <><Loader2 className="spin" size={14} /> 保存中</> : dirty ? <><Clock3 size={14} /> 待保存</> : <><Check size={14} /> 已保存</>}
            </div>
          </div>

          <div className="note-editor-tools">
            <div className="note-format-tools" aria-label="富文本工具栏">
              <button title="加粗" disabled={aiBusy} onClick={() => runEditorCommand("bold")}><Bold size={16} /></button>
              <button title="斜体" disabled={aiBusy} onClick={() => runEditorCommand("italic")}><Italic size={16} /></button>
              <button title="二级标题" disabled={aiBusy} onClick={() => runEditorCommand("formatBlock", "h2")}><Heading2 size={17} /></button>
              <button title="无序列表" disabled={aiBusy} onClick={() => runEditorCommand("insertUnorderedList")}><List size={17} /></button>
              <button title="有序列表" disabled={aiBusy} onClick={() => runEditorCommand("insertOrderedList")}><ListOrdered size={17} /></button>
              <button title="引用" disabled={aiBusy} onClick={() => runEditorCommand("formatBlock", "blockquote")}><Quote size={16} /></button>
              <button title="代码块" disabled={aiBusy} onClick={() => runEditorCommand("formatBlock", "pre")}><Code2 size={16} /></button>
              <button title="插入链接" disabled={aiBusy} onClick={insertLink}><Link2 size={16} /></button>
              <button title="插入图片" onClick={openImagePicker} disabled={aiBusy || uploadingImage}>
                {uploadingImage ? <Loader2 className="spin" size={16} /> : <ImagePlus size={16} />}
              </button>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => void uploadImage(event.target.files?.[0])}
              />
            </div>
            <div className="note-ai-tools">
              <button disabled={aiBusy} onClick={() => askAi(`${activePrompt()}，润色语言并保持原意，直接更新这篇笔记。`)}><Bot size={15} /> 润色</button>
              <button disabled={aiBusy} onClick={() => askAi(`${activePrompt()}，总结核心要点并直接追加到这篇笔记。`)}><Sparkles size={15} /> 总结</button>
              <button disabled={aiBusy} onClick={() => askAi(`${activePrompt()}，提取其中的待办事项并创建事件。`)}><Check size={15} /> 提取待办</button>
            </div>
          </div>

          <div
            ref={editorRef}
            className={`note-rich-editor ${aiBusy ? "is-ai-busy" : ""}`}
            contentEditable={!aiBusy}
            suppressContentEditableWarning
            onInput={syncEditorHtml}
            data-placeholder="开始记录想法、资料或会议内容…"
          />

          <div className="note-editor-footer">
            <label className="note-tags-input">
              <span>标签</span>
              <input
                value={tagsText}
                disabled={aiBusy}
                onChange={(event) => {
                  setTagsText(event.target.value);
                  markDirty();
                }}
                placeholder="工作，灵感，阅读（逗号分隔）"
              />
            </label>
            <button
              className={pinned ? "note-footer-toggle active" : "note-footer-toggle"}
              disabled={aiBusy}
              onClick={() => {
                setPinned((value) => !value);
                markDirty();
              }}
            >
              {pinned ? <PinOff size={15} /> : <Pin size={15} />} {pinned ? "取消置顶" : "置顶"}
            </button>
            <button
              className={knowledgeEnabled ? "note-footer-toggle active" : "note-footer-toggle"}
              disabled={aiBusy}
              onClick={() => {
                setKnowledgeEnabled((value) => !value);
                markDirty();
              }}
            >
              <BookOpen size={15} /> {knowledgeEnabled ? "已加入知识库" : "加入知识库"}
            </button>
            {knowledgeEnabled && (
              <button className="note-footer-toggle" onClick={() => void rebuildKnowledge()}>
                <RefreshCw size={15} /> 重建知识
              </button>
            )}
            <button className="note-footer-toggle" onClick={() => void openRevisions()}>
              <ArchiveRestore size={15} /> 历史版本
            </button>
            <button className="note-footer-toggle danger" disabled={aiBusy} onClick={() => void deleteSelected()}>
              <Trash2 size={15} /> 删除
            </button>
            <button className="note-save-button" onClick={() => void saveAndReturn()} disabled={saving || aiBusy}>
              {saving ? <Loader2 className="spin" size={15} /> : <Check size={15} />} 保存
            </button>
          </div>
        </main>
      ) : (
        <>
      <div className="notes-topbar">
        {knowledgeOnly ? (
          <div className="notes-page-title"><BookOpen size={18} /> 知识库</div>
        ) : (
          <div className="notes-mode-switch" role="tablist" aria-label="记录、生日、纪念日与节日">
            <button className={mode === "notes" ? "active" : ""} onClick={() => switchMode("notes")}>
              <FileText size={16} /> 记录
            </button>
            <button className={mode === "birthdays" ? "active" : ""} onClick={() => switchMode("birthdays")}>
              <Cake size={16} /> 生日
            </button>
            <button className={mode === "anniversaries" ? "active" : ""} onClick={() => switchMode("anniversaries")}>
              <Heart size={16} /> 纪念日
            </button>
            <button className={mode === "holidays" ? "active" : ""} onClick={() => switchMode("holidays")}>
              <PartyPopper size={16} /> 节日
            </button>
          </div>
        )}
        <div className="notes-top-actions">
          {message && <span className="notes-message">{message}</span>}
          <button className="notes-ai-button" onClick={() => askAi()}>
            <Sparkles size={16} /> AI
          </button>
          <button
            className="notes-new-button"
            hidden={knowledgeOnly}
            onClick={() => {
              if (mode === "birthdays") {
                openCreateBirthday();
              } else if (mode === "anniversaries") {
                openCreateAnniversary();
              } else if (mode === "holidays") {
                openCreateHoliday();
              } else {
                void createNewNote();
              }
            }}
          >
            <FilePlus2 size={16} /> {mode === "birthdays" ? "新建生日" : mode === "anniversaries" ? "新建纪念日" : mode === "holidays" ? "新建节日" : "新建记录"}
          </button>
        </div>
      </div>

      <div className={`notes-mode-stage ${modeDirection > 0 ? "from-right" : "from-left"}`} key={mode}>
      {mode === "notes" ? (
        <div className="notes-layout notes-layout-cards">
          <section className="notes-list-panel">
            <button
              type="button"
              className="notes-knowledge-entry"
              onClick={() => {
                switchMode("knowledge");
                void loadKnowledgeOverview();
              }}
            >
              <span className="notes-knowledge-entry-icon"><BookOpen size={18} /></span>
              <span className="notes-knowledge-entry-text">
                <strong>知识库</strong>
                <small>查看和基于知识库分析</small>
              </span>
              <ChevronRight size={18} />
            </button>
            <label className="notes-search">
              <Search size={15} />
              <input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="搜索记录"
              />
            </label>
            <div className="notes-card-grid">
              {loading ? (
                <div className="notes-empty"><Loader2 className="spin" size={18} /> 正在加载记录</div>
              ) : visibleNotes.length === 0 ? (
                <div className="notes-empty">
                  <FileText size={24} />
                  <span>{searchQuery ? "没有匹配的记录" : "还没有记录，点击右上角新建"}</span>
                </div>
              ) : visibleNotes.map((note) => (
                <SwipeActionCard
                  key={note.id}
                  id={note.id}
                  openId={openSwipeId}
                  onOpenChange={setOpenSwipeId}
                  onEdit={() => void openNoteEditor(note)}
                  onDelete={() => {
                    setOpenSwipeId(null);
                    setSelectedId(note.id);
                    setDialog({
                      title: "删除笔记",
                      message: `确认删除《${note.title || "未命名笔记"}》吗？`,
                      confirmLabel: "删除",
                      tone: "danger",
                      onConfirm: async () => {
                        await api.deleteNote(note.id);
                        const remaining = notes.filter((item) => item.id !== note.id);
                        setNotes(remaining);
                        if (selectedId === note.id) applyNoteToEditor(remaining[0] ?? null);
                        onNotesChanged?.();
                        showMessage("笔记已删除");
                      },
                    });
                  }}
                  onView={() => void openNoteEditor(note)}
                  className={`notes-record-card ${note.id === selectedId ? "active" : ""}`}
                >
                  <div className="notes-record-card-head">
                    {note.pinned && <Pin size={13} />}
                    <strong>{note.title || "未命名笔记"}</strong>
                  </div>
                  <p>{note.plain_text.slice(0, 160) || "空白记录"}</p>
                  <div className="notes-record-card-meta">
                    <span>{formatNoteTime(note.updated_at)}</span>
                    <span className={`knowledge-dot ${note.knowledge_status}`}>
                      {knowledgeStatusLabel(note.knowledge_status)}
                    </span>
                  </div>
                </SwipeActionCard>
              ))}
            </div>
          </section>
        </div>
      ) : mode === "knowledge" ? (
        <div className="knowledge-panel knowledge-panel-standalone">
          {!knowledgeOnly && (
            <button
              type="button"
              className="knowledge-back-button"
              onClick={() => switchMode("notes")}
            >
              <ArrowLeft size={16} />
              <span>返回记录</span>
            </button>
          )}
          <div className="knowledge-stats">
            <div><strong>{knowledgeOverview?.note_count ?? 0}</strong><span>已收录笔记</span></div>
            <div><strong>{knowledgeOverview?.chunk_count ?? 0}</strong><span>知识块</span></div>
            <div><strong>{knowledgeOverview?.topic_count ?? 0}</strong><span>主题</span></div>
          </div>

          <div className="knowledge-search-row">
            <Search size={18} />
            <input
              value={knowledgeQuery}
              onChange={(event) => setKnowledgeQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void searchKnowledgeBase();
              }}
              placeholder="搜索你的知识库，例如：项目复盘的关键结论"
            />
            <button onClick={() => void searchKnowledgeBase()} disabled={knowledgeSearching}>
              {knowledgeSearching ? <Loader2 className="spin" size={16} /> : <Search size={16} />} 检索
            </button>
            <button
              className="knowledge-ask-button"
              onClick={() => {
                const query = knowledgeQuery.trim();
                askAi(
                  query
                    ? `请基于我的个人知识库分析：${query}`
                    : "请分析我的个人知识库最近的主要内容",
                  false,
                );
              }}
            >
              <Bot size={16} /> 基于知识库提问
            </button>
          </div>

          {knowledgeHits.length > 0 && (
            <div className="knowledge-results">
              <div className="knowledge-section-heading">
                <h3>检索结果</h3>
                <button onClick={clearKnowledgeResults}><X size={15} /> 清除</button>
              </div>
              {knowledgeHits.map((hit, index) => (
                <button
                  className="knowledge-hit"
                  key={`${hit.note_id}-${index}`}
                  onClick={() => {
                    const note = notes.find((item) => item.id === hit.note_id);
                    if (note) void openNoteEditor(note);
                  }}
                >
                  <div><strong>{hit.note_title}</strong><span>{hit.heading_path || "正文"}</span></div>
                  <p>{hit.snippet}</p>
                </button>
              ))}
            </div>
          )}

          <div className="knowledge-topics">
            <div className="knowledge-section-heading">
              <h3>主题分布</h3>
              <button onClick={() => void loadKnowledgeOverview()}><RefreshCw size={15} /> 刷新</button>
            </div>
            <div className="knowledge-topic-cloud">
              {(knowledgeOverview?.topics ?? []).length ? knowledgeOverview?.topics.map((topic) => (
                <button key={topic.name} onClick={() => {
                  setKnowledgeQuery(topic.name);
                  void searchKnowledgeBase(topic.name);
                }}>
                  {topic.name}<span>{topic.count}</span>
                </button>
              )) : <span className="knowledge-empty-text">保存并收录笔记后，这里会自动生成主题。</span>}
            </div>
          </div>

          <div className="knowledge-cards">
            {(knowledgeOverview?.cards ?? []).map((card: KnowledgeCard) => {
              const note = notes.find((item) => item.id === card.note_id) ?? null;
              return (
                <SwipeActionCard
                  key={card.id}
                  id={card.id}
                  openId={openSwipeId}
                  onOpenChange={setOpenSwipeId}
                  onEdit={() => { if (note) void openNoteEditor(note); }}
                  onDelete={() => {
                    setOpenSwipeId(null);
                    if (!note) return;
                    setSelectedId(note.id);
                    setDialog({
                      title: "删除笔记",
                      message: `确认删除《${note.title || "未命名笔记"}》吗？`,
                      confirmLabel: "删除",
                      tone: "danger",
                      onConfirm: async () => {
                        await api.deleteNote(note.id);
                        const remaining = notes.filter((item) => item.id !== note.id);
                        setNotes(remaining);
                        if (selectedId === note.id) applyNoteToEditor(remaining[0] ?? null);
                        onNotesChanged?.();
                        showMessage("笔记已删除");
                      },
                    });
                  }}
                  onView={() => { if (note) setNoteDetail(note); }}
                  className="knowledge-card"
                >
                  <div className="knowledge-card-head">
                    <strong>{card.note_title}</strong>
                    <span className={card.status}>{knowledgeStatusLabel(card.status)}</span>
                  </div>
                  <p>{card.summary || "等待生成摘要"}</p>
                  <div className="knowledge-card-tags">
                    {card.topics.map((topic) => <span key={topic}>{topic}</span>)}
                  </div>
                  <small>{formatNoteTime(card.updated_at)}</small>
                </SwipeActionCard>
              );
            })}
          </div>
        </div>
      ) : mode === "birthdays" ? (
        <div className="birthday-panel">
          <div className="birthday-heading">
            <div>
              <span className="birthday-kicker"><Cake size={15} /> 朋友生日</span>
              <h3>记住重要的人</h3>
            </div>
          </div>

          <section className="birthday-list-card birthday-list-card-full">
            <div className="birthday-section-title">
              <strong>生日记录 <em>{birthdays.length}</em></strong>
              <button className="birthday-refresh" onClick={() => void loadBirthdays()} disabled={birthdaysLoading}>
                <RefreshCw className={birthdaysLoading ? "spin" : ""} size={14} /> 刷新
              </button>
            </div>
            {birthdaysLoading && !sortedBirthdays.length ? (
              <div className="birthday-empty"><Loader2 className="spin" size={18} /> 正在加载生日记录</div>
            ) : !sortedBirthdays.length ? (
              <div className="birthday-empty"><Cake size={28} /><span>还没有生日记录</span><small>点击右上角“新建生日”添加后会显示在事件日历的对应日期。</small></div>
            ) : sortedBirthdays.map((item) => {
              const days = daysUntilBirthday(item);
              return (
                <SwipeActionCard
                  key={item.id}
                  id={item.id}
                  openId={openSwipeId}
                  onOpenChange={setOpenSwipeId}
                  onEdit={() => editBirthday(item)}
                  onDelete={() => { setOpenSwipeId(null); void removeBirthday(item); }}
                  onView={() => setBirthdayDetail(item)}
                  className="birthday-item"
                >
                  <div className="birthday-item-date"><strong>{item.birth_month}</strong><span>月</span></div>
                  <div className="birthday-item-main">
                    <div className="birthday-item-head">
                      <strong>{item.name}</strong>
                      <span>{birthdayDateLabel(item)}</span>
                    </div>
                    <p>{days === 0 ? "今天生日" : days === 1 ? "明天生日" : days !== null ? `${days} 天后` : "日期待确认"}{item.birth_year ? ` · ${new Date().getFullYear() - item.birth_year} 岁` : ""}{item.notes ? ` · ${item.notes}` : ""}</p>
                    <small>{item.reminder_enabled ? `每年提醒 · ${item.reminder_time}` : "不提醒"}</small>
                  </div>
                </SwipeActionCard>
              );
            })}
          </section>
        </div>
      ) : mode === "anniversaries" ? (
        <div className="birthday-panel anniversary-panel">
          <div className="birthday-heading">
            <div>
              <span className="birthday-kicker anniversary-kicker"><Heart size={15} /> 重要纪念日</span>
              <h3>记录值得记住的日子</h3>
            </div>
          </div>
          <section className="birthday-list-card birthday-list-card-full">
            <div className="birthday-section-title">
              <strong>纪念日记录 <em>{anniversaries.length}</em></strong>
              <button className="birthday-refresh" onClick={() => void loadAnniversaries()}>
                <RefreshCw size={14} /> 刷新
              </button>
            </div>
            {!sortedAnniversaries.length ? (
              <div className="birthday-empty"><Heart size={28} /><span>还没有纪念日</span><small>点击右上角“新建纪念日”添加后会显示在事件日历的对应日期。</small></div>
            ) : sortedAnniversaries.map((item) => {
              const days = daysUntilAnniversary(item);
              const elapsedDays = anniversaryElapsedDays(item);
              return (
                <SwipeActionCard
                  key={item.id}
                  id={item.id}
                  openId={openSwipeId}
                  onOpenChange={setOpenSwipeId}
                  onEdit={() => editAnniversary(item)}
                  onDelete={() => { setOpenSwipeId(null); void removeAnniversary(item); }}
                  onView={() => setAnniversaryDetail(item)}
                  className="birthday-item anniversary-item"
                >
                  <div className="birthday-item-date"><strong>{item.anniversary_month}</strong><span>月</span></div>
                  <div className="birthday-item-main">
                    <div className="birthday-item-head">
                      <strong>{item.name}</strong>
                      <span>{anniversaryDateLabel(item)}</span>
                    </div>
                    <p>{elapsedDays !== null ? `已经${item.name}了${elapsedDays}天` : days === 0 ? "就是今天" : days === 1 ? "明天" : days !== null ? `${days} 天后` : "日期待确认"}{item.notes ? ` · ${item.notes}` : ""}</p>
                    <small>{item.reminder_enabled ? `每年提醒 · ${item.reminder_time}` : "不提醒"}</small>
                  </div>
                </SwipeActionCard>
              );
            })}
          </section>
        </div>
      ) : (
        <div className="birthday-panel holiday-panel">
          <div className="birthday-heading">
            <div>
              <span className="birthday-kicker holiday-kicker"><PartyPopper size={15} /> 全年节日</span>
              <h3>记住每一个值得庆祝的日子</h3>
            </div>
          </div>

          <div className="holiday-switch-card">
            <label className="holiday-switch-row">
              <span>
                <strong>节日提醒</strong>
                <small>控制所有节日的提醒总开关</small>
              </span>
              <span className="apple-switch">
                <input
                  type="checkbox"
                  checked={holidayReminderEnabled}
                  onChange={(event) => void toggleHolidayMaster("reminder_enabled", event.target.checked)}
                />
                <span />
              </span>
            </label>
            <label className="holiday-switch-row">
              <span>
                <strong>在日历显示</strong>
                <small>控制所有节日是否显示在事件日历中</small>
              </span>
              <span className="apple-switch">
                <input
                  type="checkbox"
                  checked={holidayCalendarEnabled}
                  onChange={(event) => void toggleHolidayMaster("show_on_calendar", event.target.checked)}
                />
                <span />
              </span>
            </label>
          </div>

          <section className="birthday-list-card birthday-list-card-full">
            <div className="birthday-section-title">
              <strong>节日记录 <em>{activeHolidays.length}</em></strong>
              <div className="holiday-title-actions">
                <button
                  className={holidayArchivedView ? "birthday-refresh active" : "birthday-refresh"}
                  onClick={() => setHolidayArchivedView((value) => !value)}
                >
                  <ArchiveRestore size={14} /> 归档 {archivedHolidays.length}
                </button>
                <button className="birthday-refresh" onClick={() => void loadHolidays()} disabled={holidaysLoading}>
                  <RefreshCw className={holidaysLoading ? "spin" : ""} size={14} /> 刷新
                </button>
              </div>
            </div>
            {holidayArchivedView ? (
              archivedHolidays.length === 0 ? (
                <div className="birthday-empty"><ArchiveRestore size={28} /><span>归档里没有节日</span><small>被删除的节日会保存在这里，可以随时恢复。</small></div>
              ) : (
                <>
                  <button className="holiday-restore-all" onClick={() => void restoreAllHolidays()}>
                    <ArchiveRestore size={15} /> 恢复全部
                  </button>
                  {archivedHolidays.map((item) => (
                    <div className="birthday-item holiday-item holiday-archived-item" key={item.id}>
                      <div className="birthday-item-date"><strong>{item.month}</strong><span>月</span></div>
                      <div className="birthday-item-main">
                        <div className="birthday-item-head">
                          <strong>{item.name}</strong>
                          <span>{holidayDateLabelForItem(item)}</span>
                        </div>
                        <p>已移入归档</p>
                      </div>
                      <button className="holiday-restore-button" onClick={() => void restoreHoliday(item)}>
                        <ArchiveRestore size={15} /> 恢复
                      </button>
                    </div>
                  ))}
                </>
              )
            ) : (
              <>
                {holidaysLoading && !sortedHolidays.length ? (
                  <div className="birthday-empty"><Loader2 className="spin" size={18} /> 正在加载节日记录</div>
                ) : !sortedHolidays.length ? (
                  <div className="birthday-empty"><PartyPopper size={28} /><span>还没有节日</span><small>点击右上角“新建节日”添加后会显示在事件日历的对应日期。</small></div>
                ) : sortedHolidays.map((item) => {
                  const days = daysUntilHoliday(item);
                  return (
                    <SwipeActionCard
                      key={item.id}
                      id={item.id}
                      openId={openSwipeId}
                      onOpenChange={setOpenSwipeId}
                      onEdit={() => editHoliday(item)}
                      onDelete={() => { setOpenSwipeId(null); void archiveHoliday(item); }}
                      onView={() => setHolidayDetail(item)}
                      className="birthday-item holiday-item"
                    >
                      <div className="birthday-item-date"><strong>{item.month}</strong><span>月</span></div>
                      <div className="birthday-item-main">
                        <div className="birthday-item-head">
                          <strong>{item.name}</strong>
                          <span>{holidayDateLabelForItem(item)}</span>
                        </div>
                        <p>{days === 0 ? "就是今天" : days === 1 ? "明天" : days !== null ? `${days} 天后` : "日期待确认"}</p>
                      </div>
                      <div className="holiday-item-toggles">
                        <label
                          className="holiday-mini-toggle"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={item.reminder_enabled}
                            onChange={(event) => void updateHolidayFlags(item, { reminder_enabled: event.target.checked })}
                          />
                          <span>提醒</span>
                        </label>
                        <label
                          className="holiday-mini-toggle"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={item.show_on_calendar}
                            onChange={(event) => void updateHolidayFlags(item, { show_on_calendar: event.target.checked })}
                          />
                          <span>日历</span>
                        </label>
                      </div>
                    </SwipeActionCard>
                  );
                })}
              </>
            )}
          </section>
        </div>
      )}
      </div>
        </>
      )}

      {birthdayEditorOpen && createPortal(
        <div className="app-dialog-layer birthday-editor-layer" role="presentation" onClick={closeBirthdayEditor}>
          <section
            className="birthday-editor-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={birthdayEditingId ? "编辑生日" : "新建生日"}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="birthday-editor-head">
              <div>
                <span className="birthday-kicker"><Cake size={15} /> 朋友生日</span>
                <h2>{birthdayEditingId ? "编辑生日" : "新建生日"}</h2>
                <p>提醒未设置具体时间时默认上午 10:00</p>
              </div>
              <button
                type="button"
                className="app-dialog-close"
                aria-label="关闭"
                disabled={birthdaySaving}
                onClick={closeBirthdayEditor}
              >
                <X size={18} />
              </button>
            </div>
            <form
              className="birthday-editor-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveBirthday();
              }}
            >
              <div className="birthday-editor-body">
                <label className="birthday-field">
                  <span>朋友姓名</span>
                  <input ref={birthdayNameInputRef} value={birthdayName} onChange={(event) => setBirthdayName(event.target.value)} placeholder="例如：小林" maxLength={80} />
                </label>
                <div className="birthday-form-row birthday-form-row-single">
                  <div className="birthday-field">
                    <span>历法</span>
                    <AppleSegmentSelect<BirthdayCalendarType>
                      value={birthdayCalendar}
                      ariaLabel="生日历法"
                      options={[
                        { value: "solar", label: "阳历" },
                        { value: "lunar", label: "农历" },
                      ]}
                      onChange={(next) => {
                        setBirthdayCalendar(next);
                        setBirthdayLeapMonth(false);
                        setBirthdayDay((day) => clampDateDay(next, birthdayYear, birthdayMonth, day));
                      }}
                    />
                  </div>
                </div>
                <div className="birthday-field birthday-wheel-field">
                  <span>{birthdayCalendar === "lunar" ? "农历日期（年份可不填）" : "阳历日期（年份可不填）"}</span>
                  <WheelDatePicker
                    calendar={birthdayCalendar}
                    year={birthdayYear ? Number(birthdayYear) : null}
                    month={birthdayMonth}
                    day={birthdayDay}
                    yearLabel="出生年份"
                    onChange={(next) => {
                      setBirthdayYear(next.year ? String(next.year) : "");
                      setBirthdayMonth(next.month);
                      setBirthdayDay(next.day);
                    }}
                  />
                </div>
                <div className="birthday-form-row birthday-form-row-single">
                  <label className="birthday-field">
                    <span>提醒时间（可选）</span>
                    <input type="time" value={birthdayReminderTime} disabled={!birthdayReminder} onChange={(event) => setBirthdayReminderTime(event.target.value)} />
                  </label>
                </div>
                {birthdayCalendar === "lunar" && (
                  <label className="birthday-check">
                    <input type="checkbox" checked={birthdayLeapMonth} onChange={(event) => setBirthdayLeapMonth(event.target.checked)} />
                    <span>按闰月记录（没有闰月时按普通月份提醒）</span>
                  </label>
                )}
                <label className="birthday-check">
                  <input type="checkbox" checked={birthdayReminder} onChange={(event) => setBirthdayReminder(event.target.checked)} />
                  <span>生日当天提醒</span>
                </label>
                <label className="birthday-field">
                  <span>备注（可选）</span>
                  <textarea value={birthdayNotes} onChange={(event) => setBirthdayNotes(event.target.value)} placeholder="礼物想法、喜好或其他备注" rows={2} />
                </label>
              </div>
              <div className="app-dialog-actions birthday-editor-actions">
                <button type="button" className="app-dialog-secondary" disabled={birthdaySaving} onClick={closeBirthdayEditor}>
                  取消
                </button>
                <button type="submit" className="app-dialog-primary" disabled={birthdaySaving}>
                  {birthdaySaving ? <Loader2 className="spin" size={15} /> : <Save size={15} />}
                  {birthdayEditingId ? "保存修改" : "添加生日"}
                </button>
              </div>
            </form>
          </section>
        </div>,
        document.body,
      )}

      {anniversaryEditorOpen && createPortal(
        <div className="app-dialog-layer birthday-editor-layer" role="presentation" onClick={closeAnniversaryEditor}>
          <section
            className="birthday-editor-sheet anniversary-editor-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={anniversaryEditingId ? "编辑纪念日" : "新建纪念日"}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="birthday-editor-head">
              <div>
                <span className="birthday-kicker anniversary-kicker"><Heart size={15} /> 重要纪念日</span>
                <h2>{anniversaryEditingId ? "编辑纪念日" : "新建纪念日"}</h2>
                <p>提醒未设置具体时间时默认上午 10:00</p>
              </div>
              <button
                type="button"
                className="app-dialog-close"
                aria-label="关闭"
                disabled={anniversarySaving}
                onClick={closeAnniversaryEditor}
              >
                <X size={18} />
              </button>
            </div>
            <form
              className="birthday-editor-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveAnniversary();
              }}
            >
              <div className="birthday-editor-body">
                <label className="birthday-field">
                  <span>纪念日名称</span>
                  <input ref={anniversaryNameInputRef} value={anniversaryName} onChange={(event) => setAnniversaryName(event.target.value)} placeholder="例如：结婚纪念日" maxLength={80} />
                </label>
                <div className="birthday-form-row birthday-form-row-single">
                  <div className="birthday-field">
                    <span>历法</span>
                    <AppleSegmentSelect<AnniversaryCalendarType>
                      value={anniversaryCalendar}
                      ariaLabel="纪念日历法"
                      options={[
                        { value: "solar", label: "阳历" },
                        { value: "lunar", label: "农历" },
                      ]}
                      onChange={(next) => {
                        setAnniversaryCalendar(next);
                        setAnniversaryLeapMonth(false);
                        setAnniversaryDay((day) => clampDateDay(next, anniversaryYear, anniversaryMonth, day));
                      }}
                    />
                  </div>
                </div>
                <div className="birthday-field birthday-wheel-field">
                  <span>{anniversaryCalendar === "lunar" ? "农历日期（年份可不填）" : "阳历日期（年份可不填）"}</span>
                  <WheelDatePicker
                    calendar={anniversaryCalendar}
                    year={anniversaryYear ? Number(anniversaryYear) : null}
                    month={anniversaryMonth}
                    day={anniversaryDay}
                    yearLabel="起始年份"
                    onChange={(next) => {
                      setAnniversaryYear(next.year ? String(next.year) : "");
                      setAnniversaryMonth(next.month);
                      setAnniversaryDay(next.day);
                    }}
                  />
                </div>
                <div className="birthday-form-row birthday-form-row-single">
                  <label className="birthday-field">
                    <span>提醒时间（可选）</span>
                    <input type="time" value={anniversaryReminderTime} disabled={!anniversaryReminder} onChange={(event) => setAnniversaryReminderTime(event.target.value)} />
                  </label>
                </div>
                {anniversaryCalendar === "lunar" && (
                  <label className="birthday-check">
                    <input type="checkbox" checked={anniversaryLeapMonth} onChange={(event) => setAnniversaryLeapMonth(event.target.checked)} />
                    <span>按闰月记录（没有闰月时按普通月份提醒）</span>
                  </label>
                )}
                <label className="birthday-check">
                  <input type="checkbox" checked={anniversaryReminder} onChange={(event) => setAnniversaryReminder(event.target.checked)} />
                  <span>纪念日当天提醒</span>
                </label>
                <label className="birthday-field">
                  <span>备注（可选）</span>
                  <textarea value={anniversaryNotes} onChange={(event) => setAnniversaryNotes(event.target.value)} placeholder="记录想说的话或其他备注" rows={2} />
                </label>
              </div>
              <div className="app-dialog-actions birthday-editor-actions">
                <button type="button" className="app-dialog-secondary" disabled={anniversarySaving} onClick={closeAnniversaryEditor}>
                  取消
                </button>
                <button type="submit" className="app-dialog-primary" disabled={anniversarySaving}>
                  {anniversarySaving ? <Loader2 className="spin" size={15} /> : <Save size={15} />}
                  {anniversaryEditingId ? "保存修改" : "添加纪念日"}
                </button>
              </div>
            </form>
          </section>
        </div>,
        document.body,
      )}

      {noteDetail && createPortal(
        <div className="card-detail-layer" role="presentation" onClick={() => setNoteDetail(null)}>
          <section className="card-detail-sheet" role="dialog" aria-modal="true" aria-label={noteDetail.title || "记录详情"} onClick={(event) => event.stopPropagation()}>
            <div className="card-detail-head">
              <div>
                <span className="birthday-kicker"><FileText size={15} /> 记录</span>
                <h2>{noteDetail.title || "未命名笔记"}</h2>
                <p>{formatNoteTime(noteDetail.updated_at)} · {knowledgeStatusLabel(noteDetail.knowledge_status)}</p>
              </div>
              <button type="button" className="app-dialog-close" aria-label="关闭" onClick={() => setNoteDetail(null)}><X size={18} /></button>
            </div>
            <div className="card-detail-body">
              <p className="card-detail-text">{noteDetail.plain_text.slice(0, 1200) || "空白记录"}</p>
              {noteDetail.tags.length > 0 && <div className="knowledge-card-tags">{noteDetail.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>}
            </div>
            <div className="app-dialog-actions">
              <button type="button" className="app-dialog-secondary" onClick={() => setNoteDetail(null)}>关闭</button>
              <button type="button" className="app-dialog-primary" onClick={() => { const item = noteDetail; setNoteDetail(null); void openNoteEditor(item); }}>编辑</button>
            </div>
          </section>
        </div>,
        document.body,
      )}

      {holidayEditorOpen && createPortal(
        <div className="app-dialog-layer birthday-editor-layer" role="presentation" onClick={closeHolidayEditor}>
          <section
            className="birthday-editor-sheet holiday-editor-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={holidayEditingId ? "编辑节日" : "新建节日"}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="birthday-editor-head">
              <div>
                <span className="birthday-kicker holiday-kicker"><PartyPopper size={15} /> 全年节日</span>
                <h2>{holidayEditingId ? "编辑节日" : "新建节日"}</h2>
                <p>提醒未设置具体时间时默认上午 10:00</p>
              </div>
              <button
                type="button"
                className="app-dialog-close"
                aria-label="关闭"
                disabled={holidaySaving}
                onClick={closeHolidayEditor}
              >
                <X size={18} />
              </button>
            </div>
            <form
              className="birthday-editor-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveHoliday();
              }}
            >
              <div className="birthday-editor-body">
                <label className="birthday-field">
                  <span>节日名称</span>
                  <input ref={holidayNameInputRef} value={holidayName} onChange={(event) => setHolidayName(event.target.value)} placeholder="例如：端午节" maxLength={80} />
                </label>
                <div className="birthday-form-row birthday-form-row-single">
                  <div className="birthday-field">
                    <span>历法</span>
                    <AppleSegmentSelect<HolidayCalendarType>
                      value={holidayCalendar}
                      ariaLabel="节日历法"
                      options={[
                        { value: "solar", label: "阳历" },
                        { value: "lunar", label: "农历" },
                      ]}
                      onChange={(next) => {
                        setHolidayCalendar(next);
                        setHolidayLeapMonth(false);
                        setHolidayDay((day) => clampDateDay(next, "", holidayMonth, day));
                      }}
                    />
                  </div>
                </div>
                <div className="birthday-field birthday-wheel-field">
                  <span>{holidayCalendar === "lunar" ? "农历日期" : "阳历日期"}</span>
                  <WheelDatePicker
                    calendar={holidayCalendar}
                    year={null}
                    month={holidayMonth}
                    day={holidayDay}
                    yearLabel=""
                    hideYear
                    onChange={(next) => {
                      setHolidayMonth(next.month);
                      setHolidayDay(next.day);
                    }}
                  />
                </div>
                <div className="birthday-form-row birthday-form-row-single">
                  <label className="birthday-field">
                    <span>提醒时间（可选）</span>
                    <input type="time" value={holidayReminderTime} disabled={!holidayReminder} onChange={(event) => setHolidayReminderTime(event.target.value)} />
                  </label>
                </div>
                {holidayCalendar === "lunar" && (
                  <label className="birthday-check">
                    <input type="checkbox" checked={holidayLeapMonth} onChange={(event) => setHolidayLeapMonth(event.target.checked)} />
                    <span>按闰月记录（没有闰月时按普通月份提醒）</span>
                  </label>
                )}
                <label className="birthday-check">
                  <input type="checkbox" checked={holidayReminder} onChange={(event) => setHolidayReminder(event.target.checked)} />
                  <span>节日当天提醒</span>
                </label>
                <label className="birthday-check">
                  <input type="checkbox" checked={holidayShowOnCalendar} onChange={(event) => setHolidayShowOnCalendar(event.target.checked)} />
                  <span>显示在事件日历中</span>
                </label>
                <label className="birthday-field">
                  <span>备注（可选）</span>
                  <textarea value={holidayNotes} onChange={(event) => setHolidayNotes(event.target.value)} placeholder="节日起源、习俗或其他备注" rows={2} />
                </label>
              </div>
              <div className="app-dialog-actions birthday-editor-actions">
                <button type="button" className="app-dialog-secondary" disabled={holidaySaving} onClick={closeHolidayEditor}>
                  取消
                </button>
                <button type="submit" className="app-dialog-primary" disabled={holidaySaving}>
                  {holidaySaving ? <Loader2 className="spin" size={15} /> : <Save size={15} />}
                  {holidayEditingId ? "保存修改" : "添加节日"}
                </button>
              </div>
            </form>
          </section>
        </div>,
        document.body,
      )}

      {birthdayDetail && createPortal(
        <div className="card-detail-layer" role="presentation" onClick={() => setBirthdayDetail(null)}>
          <section className="card-detail-sheet" role="dialog" aria-modal="true" aria-label={birthdayDetail.name} onClick={(event) => event.stopPropagation()}>
            <div className="card-detail-head">
              <div>
                <span className="birthday-kicker"><Cake size={15} /> 生日</span>
                <h2>{birthdayDetail.name}</h2>
                <p>{birthdayDateLabel(birthdayDetail)}</p>
              </div>
              <button type="button" className="app-dialog-close" aria-label="关闭" onClick={() => setBirthdayDetail(null)}><X size={18} /></button>
            </div>
            <div className="card-detail-body">
              <p className="card-detail-text">{birthdayDetail.reminder_enabled ? `每年提醒 · ${birthdayDetail.reminder_time}` : "不提醒"}</p>
              {birthdayDetail.notes && <p className="card-detail-text">{birthdayDetail.notes}</p>}
            </div>
            <div className="app-dialog-actions">
              <button type="button" className="app-dialog-secondary" onClick={() => setBirthdayDetail(null)}>关闭</button>
              <button type="button" className="app-dialog-primary" onClick={() => { const item = birthdayDetail; setBirthdayDetail(null); editBirthday(item); }}>编辑</button>
            </div>
          </section>
        </div>,
        document.body,
      )}

      {anniversaryDetail && createPortal(
        <div className="card-detail-layer" role="presentation" onClick={() => setAnniversaryDetail(null)}>
          <section className="card-detail-sheet" role="dialog" aria-modal="true" aria-label={anniversaryDetail.name} onClick={(event) => event.stopPropagation()}>
            <div className="card-detail-head">
              <div>
                <span className="birthday-kicker anniversary-kicker"><Heart size={15} /> 纪念日</span>
                <h2>{anniversaryDetail.name}</h2>
                <p>{anniversaryDateLabel(anniversaryDetail)}{anniversaryElapsedDays(anniversaryDetail) !== null ? ` · 已经${anniversaryDetail.name}了${anniversaryElapsedDays(anniversaryDetail)}天` : ""}</p>
              </div>
              <button type="button" className="app-dialog-close" aria-label="关闭" onClick={() => setAnniversaryDetail(null)}><X size={18} /></button>
            </div>
            <div className="card-detail-body">
              <p className="card-detail-text">{anniversaryDetail.reminder_enabled ? `每年提醒 · ${anniversaryDetail.reminder_time}` : "不提醒"}</p>
              {anniversaryDetail.notes && <p className="card-detail-text">{anniversaryDetail.notes}</p>}
            </div>
            <div className="app-dialog-actions">
              <button type="button" className="app-dialog-secondary" onClick={() => setAnniversaryDetail(null)}>关闭</button>
              <button type="button" className="app-dialog-primary" onClick={() => { const item = anniversaryDetail; setAnniversaryDetail(null); editAnniversary(item); }}>编辑</button>
            </div>
          </section>
        </div>,
        document.body,
      )}

      {holidayDetail && createPortal(
        <div className="card-detail-layer" role="presentation" onClick={() => setHolidayDetail(null)}>
          <section className="card-detail-sheet" role="dialog" aria-modal="true" aria-label={holidayDetail.name} onClick={(event) => event.stopPropagation()}>
            <div className="card-detail-head">
              <div>
                <span className="birthday-kicker holiday-kicker"><PartyPopper size={15} /> 节日</span>
                <h2>{holidayDetail.name}</h2>
                <p>{holidayDateLabelForItem(holidayDetail)}</p>
              </div>
              <button type="button" className="app-dialog-close" aria-label="关闭" onClick={() => setHolidayDetail(null)}><X size={18} /></button>
            </div>
            <div className="card-detail-body">
              <p className="card-detail-text">
                {holidayDetail.reminder_enabled ? `每年提醒 · ${holidayDetail.reminder_time}` : "不提醒"} · {holidayDetail.show_on_calendar ? "显示在日历" : "不显示在日历"}
              </p>
              {holidayDetail.notes && <p className="card-detail-text">{holidayDetail.notes}</p>}
            </div>
            <div className="app-dialog-actions">
              <button type="button" className="app-dialog-secondary" onClick={() => setHolidayDetail(null)}>关闭</button>
              <button type="button" className="app-dialog-primary" onClick={() => { const item = holidayDetail; setHolidayDetail(null); editHoliday(item); }}>编辑</button>
            </div>
          </section>
        </div>,
        document.body,
      )}

      {revisionsOpen && (
        <div className="note-revisions-layer" onClick={() => setRevisionsOpen(false)}>
          <aside className="note-revisions-panel" onClick={(event) => event.stopPropagation()}>
            <div className="note-revisions-head">
              <div>
                <strong>历史版本</strong>
                <span>每次手动、AI 修改或恢复前都会自动保留快照</span>
              </div>
              <button onClick={() => setRevisionsOpen(false)}><X size={18} /></button>
            </div>
            <div className="note-revisions-list">
              {revisions.length === 0 ? (
                <div className="notes-empty">还没有历史版本</div>
              ) : revisions.map((revision) => (
                <article key={revision.id}>
                  <div>
                    <strong>{revision.title || "未命名笔记"}</strong>
                    <span>{revision.source === "ai" ? "AI 修改前" : revision.source === "before_restore" ? "恢复前" : "手动修改前"} · {formatNoteTime(revision.created_at)}</span>
                  </div>
                  <p>{revision.plain_text.slice(0, 160) || "空白内容"}</p>
                  <button onClick={() => void restoreRevision(revision)}>
                    <ArchiveRestore size={15} /> 恢复此版本
                  </button>
                </article>
              ))}
            </div>
          </aside>
        </div>
      )}
      <AppDialog request={dialog} onClose={() => setDialog(null)} />
    </section>
  );
}
