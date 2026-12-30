import {
  ArchiveRestore,
  ArrowLeft,
  AlignCenter,
  AlignLeft,
  AlignRight,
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
  FolderInput,
  FolderPlus,
  FolderCog,
  Heading2,
  Heart,
  ImagePlus,
  Italic,
  Keyboard,
  Link2,
  List,
  ListOrdered,
  Loader2,
  PartyPopper,
  Pin,
  Quote,
  Redo2,
  RefreshCw,
  RemoveFormatting,
  SeparatorHorizontal,
  Search,
  Save,
  SlidersHorizontal,
  Sparkles,
  SquareCheckBig,
  Strikethrough,
  Trash2,
  Underline,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import type { CSSProperties, ClipboardEvent as ReactClipboardEvent, FormEvent as ReactFormEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { API_BASE, api } from "../api";
import { AppDialog, type AppDialogRequest } from "./AppDialog";
import { AppleSegmentSelect } from "./ApplePicker";
import { WheelDatePicker } from "./WheelDatePicker";
import { getActiveTimeZone, getZonedParts, zonedDayKey } from "../utils/timezone";
import { BlessingCardModal, type BlessingCardTarget } from "./BlessingCardModal";
import { getCachedLocalSyncMeta, getCachedLocalWorkspace, subscribeLocalSync } from "../offlineSync";
import type {
  KnowledgeCard,
  KnowledgeOverview,
  KnowledgeSearchHit,
  NoteGroup,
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
  applyImagePresentation,
  applyMarkdownShortcutOnSpace,
  escapeHtml,
  getCurrentBlock,
  getEditorFormatState,
  handleEditorEnter,
  placeCaretAtEnd,
  prepareEditorDisplayHtml,
  serializeEditorHtml,
  syncCheckboxStates,
  toggleEditorListType,
  type EditorFormatState,
} from "../utils/noteEditor";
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
  deleteLabel = "删除",
  onMove,
  onView,
  className,
  children,
}: {
  id: string;
  openId: string | null;
  onOpenChange: (id: string | null) => void;
  onEdit: () => void;
  onDelete: () => void;
  deleteLabel?: string;
  onMove?: () => void;
  onView: () => void;
  className: string;
  children: ReactNode;
}) {
  const open = openId === id;
  const ACTION_WIDTH = onMove ? 186 : 126;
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
      <div className={`swipe-action-buttons${onMove ? " has-move" : ""}`} aria-hidden={!open}>
        {onMove && <button type="button" className="swipe-move-button" disabled={!open} onClick={() => { onOpenChange(null); onMove(); }}>移动</button>}
        <button type="button" className="swipe-edit-button" disabled={!open} onClick={() => { onOpenChange(null); onEdit(); }}>编辑</button>
        <button type="button" className="swipe-delete-button" disabled={!open} onClick={() => { onOpenChange(null); onDelete(); }}>{deleteLabel}</button>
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
  initialModeRequest?: { id: number; mode: "notes" | "knowledge" | "birthdays" | "anniversaries" | "holidays" } | null;
  onInitialModeHandled?: (id: number) => void;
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
  const tz = getActiveTimeZone();
  const sameDay = zonedDayKey(date, tz) === zonedDayKey(new Date(), tz);
  return date.toLocaleString("zh-CN", { ...(sameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }), timeZone: tz });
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
  initialModeRequest = null,
  onInitialModeHandled,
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
  const initialModeRef = useRef(initialModeRequest?.mode ?? initialMode);
  const [mode, setMode] = useState<"notes" | "knowledge" | "birthdays" | "anniversaries" | "holidays">(() => initialModeRequest?.mode ?? initialMode);
  const [modeDirection, setModeDirection] = useState(1);
  const [editorOpen, setEditorOpen] = useState(false);
  const editorReturnModeRef = useRef<"notes" | "knowledge">("notes");
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [noteGroups, setNoteGroups] = useState<NoteGroup[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [groupManageOpen, setGroupManageOpen] = useState(false);
  const [groupNameDraft, setGroupNameDraft] = useState("");
  const [groupColorDraft, setGroupColorDraft] = useState("#3b82f6");
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupSubmitting, setGroupSubmitting] = useState(false);
  const [moveTargetNote, setMoveTargetNote] = useState<NoteItem | null>(null);
  const [moveNewGroupName, setMoveNewGroupName] = useState("");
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
  const [holidayAdvanceDays, setHolidayAdvanceDays] = useState(0);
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
  const [birthdayAdvanceDays, setBirthdayAdvanceDays] = useState(0);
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
  const [anniversaryAdvanceDays, setAnniversaryAdvanceDays] = useState(0);
  const [anniversaryNotes, setAnniversaryNotes] = useState("");
  const [anniversarySaving, setAnniversarySaving] = useState(false);
  const anniversaryNameInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [contentHtml, setContentHtml] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [pinned, setPinned] = useState(false);
  const [editorGroupId, setEditorGroupId] = useState<string | null>(null);
  const [knowledgeEnabled, setKnowledgeEnabled] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [formatState, setFormatState] = useState<EditorFormatState>({
    bold: false,
    italic: false,
    underline: false,
    strikeThrough: false,
    blockType: "p",
    listType: null,
    blockquote: false,
    align: "left",
  });
  const [imageMenu, setImageMenu] = useState<{ src: string; alt: string; width: number; align: "left" | "center" | "right" } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const [selectionMenu, setSelectionMenu] = useState<{ x: number; y: number } | null>(null);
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
  const [blessingTarget, setBlessingTarget] = useState<BlessingCardTarget | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const pendingEditorHtmlRef = useRef<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const selectedImageRef = useRef<HTMLImageElement | null>(null);
  const linkRangeRef = useRef<Range | null>(null);
  const composingRef = useRef(false);
  const toolbarFormatRef = useRef<EditorFormatState | null>(null);
  const historyRef = useRef<{ stack: string[]; index: number }>({ stack: [], index: -1 });
  const historyTimerRef = useRef<number | null>(null);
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
    groupId: null as string | null,
    pinned: false,
    knowledgeEnabled: true,
  });
  activeRef.current = {
    id: selectedId,
    title,
    contentHtml,
    tagsText,
    groupId: editorGroupId,
    pinned,
    knowledgeEnabled,
  };
  dirtyRef.current = dirty;

  const selectedNote = useMemo(
    () => notes.find((note) => note.id === selectedId) ?? null,
    [notes, selectedId],
  );
  const groupMap = useMemo(() => new Map(noteGroups.map((group) => [group.id, group])), [noteGroups]);
  const ungroupedNotesCount = useMemo(
    () => notes.filter((note) => !note.group_id || !groupMap.has(note.group_id)).length,
    [notes, groupMap],
  );
  const visibleNotes = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const inGroup = notes.filter((note) => {
      if (selectedGroupId === null) return true;
      if (selectedGroupId === "ungrouped") return !note.group_id || !groupMap.has(note.group_id);
      return note.group_id === selectedGroupId;
    });
    if (!query) return inGroup;
    return inGroup.filter((note) =>
      `${note.title} ${note.plain_text} ${note.tags.join(" ")}`.toLowerCase().includes(query));
  }, [notes, searchQuery, selectedGroupId, groupMap]);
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
    setBirthdayAdvanceDays(0);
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
    setBirthdayAdvanceDays(Math.max(0, Number(item.reminder_days_before) || 0));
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
      reminder_days_before: birthdayAdvanceDays,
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
    setAnniversaryAdvanceDays(0);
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
    setAnniversaryAdvanceDays(Math.max(0, Number(item.reminder_days_before) || 0));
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
      reminder_days_before: anniversaryAdvanceDays,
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
    const queueMutations = (getCachedLocalSyncMeta(accountId)?.queue ?? []).map((entry) => entry.mutation);
    const queuedHolidayIds = new Set(
      queueMutations
        .filter((mutation): mutation is Extract<typeof mutation, { kind: "holiday.create" | "holiday.update" | "holiday.delete" | "holiday.restore" }> =>
          mutation.kind === "holiday.create"
          || mutation.kind === "holiday.update"
          || mutation.kind === "holiday.delete"
          || mutation.kind === "holiday.restore")
        .map((mutation) => mutation.kind === "holiday.create" ? mutation.entity.id : mutation.id),
    );
    const pendingReminderSwitch = queueMutations.some(
      (mutation) => mutation.kind === "preference.update" && "holiday_reminder_enabled" in mutation.patch,
    );
    const pendingCalendarSwitch = queueMutations.some(
      (mutation) => mutation.kind === "preference.update" && "holiday_calendar_enabled" in mutation.patch,
    );
    const localById = new Map(localItemsNow.map((item) => [item.id, item]));
    const merged = remoteItems.map((remote) => {
      if (queuedHolidayIds.has(remote.id)) return localById.get(remote.id) ?? remote;
      const local = localById.get(remote.id);
      if (!local || remote.deleted_at || (!pendingReminderSwitch && !pendingCalendarSwitch)) return remote;
      return {
        ...remote,
        reminder_enabled: pendingReminderSwitch ? local.reminder_enabled : remote.reminder_enabled,
        show_on_calendar: pendingCalendarSwitch ? local.show_on_calendar : remote.show_on_calendar,
      };
    });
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
    setHolidayAdvanceDays(0);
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
    setHolidayAdvanceDays(Math.max(0, Number(item.reminder_days_before) || 0));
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
      reminder_days_before: holidayAdvanceDays,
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
    if (blessingTarget) return undefined;
    if (!birthdayEditorOpen && !anniversaryEditorOpen && !holidayEditorOpen && !birthdayDetail && !anniversaryDetail && !holidayDetail) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !birthdaySaving && !anniversarySaving && !holidaySaving) {
        if (birthdayDetail) setBirthdayDetail(null);
        if (anniversaryDetail) setAnniversaryDetail(null);
        if (holidayDetail) setHolidayDetail(null);
        if (birthdayEditorOpen) closeBirthdayEditor();
        if (anniversaryEditorOpen) closeAnniversaryEditor();
        if (holidayEditorOpen) closeHolidayEditor();
      }
    };
    const onBack = (event: Event) => {
      if (editorOpen || birthdaySaving || anniversarySaving || holidaySaving) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (birthdayDetail) { setBirthdayDetail(null); return; }
      if (anniversaryDetail) { setAnniversaryDetail(null); return; }
      if (holidayDetail) { setHolidayDetail(null); return; }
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
  }, [anniversaryDetail, anniversaryEditorOpen, anniversarySaving, backEventName, birthdayDetail, birthdayEditorOpen, birthdaySaving, blessingTarget, editorOpen, holidayDetail, holidayEditorOpen, holidaySaving]);

  const applyNoteToEditor = (note: NoteItem | null) => {
    setSelectedId(note?.id ?? null);
    setTitle(note?.title ?? "");
    setContentHtml(note?.content_html ?? "");
    setTagsText(note?.tags?.join("，") ?? "");
    setEditorGroupId(note?.group_id ?? null);
    setPinned(Boolean(note?.pinned));
    setKnowledgeEnabled(note?.knowledge_enabled ?? true);
    setDirty(false);
    setEditorRevision((value) => value + 1);
    const nextHtml = prepareEditorDisplayHtml(toDisplayAssetUrls(note?.content_html ?? ""));
    const resetEditor = editorRef.current;
    if (resetEditor) {
      resetEditor.classList.remove("is-placeholder-active");
      resetEditor.innerHTML = nextHtml;
      syncCheckboxStates(resetEditor);
      updatePlaceholderClass(resetEditor);
    }
    resetHistory(nextHtml);
    // Persist automatic structural repair (e.g. checklist saved inside <ol>) on next save/back.
    const template = document.createElement("template");
    template.innerHTML = nextHtml;
    syncCheckboxStates(template.content);
    const repairedStoredHtml = toStoredAssetUrls(template.innerHTML);
    const originalStored = note?.content_html ?? "";
    const originalTemplate = document.createElement("template");
    originalTemplate.innerHTML = originalStored;
    const hadBrokenChecklist = Array.from(originalTemplate.content.querySelectorAll('input[type="checkbox"]')).some((input) => {
      if (input.closest("ol")) return true;
      const list = input.closest("ul");
      return !list || !list.classList.contains("note-checklist");
    });
    if (note && repairedStoredHtml !== originalStored && hadBrokenChecklist) {
      setContentHtml(repairedStoredHtml);
      activeRef.current.contentHtml = repairedStoredHtml;
      dirtyRef.current = true;
      setDirty(true);
    }
    setImageMenu(null);
    setSettingsOpen(false);
    setAiMenuOpen(false);
    setSelectionMenu(null);
    if (editorRef.current) {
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
      if (editorRef.current) syncCheckboxStates(editorRef.current);
      const editorHtml = editorRef.current ? serializeEditorHtml(editorRef.current) : undefined;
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
        group_id: snapshot.groupId,
        pinned: snapshot.pinned,
        knowledge_enabled: snapshot.knowledgeEnabled,
      });
      setNotes((current) => current.map((note) => note.id === saved.id ? saved : note));
      if (
        activeRef.current.id === snapshot.id
        && activeRef.current.title === snapshot.title
        && activeRef.current.tagsText === snapshot.tagsText
        && activeRef.current.groupId === snapshot.groupId
        && activeRef.current.pinned === snapshot.pinned
        && activeRef.current.knowledgeEnabled === snapshot.knowledgeEnabled
        && (editorRef.current ? toStoredAssetUrls(serializeEditorHtml(editorRef.current)) : snapshot.contentHtml) === snapshot.contentHtml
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
      const [result, serverGroups] = await Promise.all([
        api.notes(),
        api.noteGroups().catch(() => null),
      ]);
      await api.mergeNotesToLocal(result);
      if (serverGroups) {
        await api.mergeNoteGroupsToLocal(serverGroups);
        setNoteGroups(getCachedLocalWorkspace(accountId)?.noteGroups ?? serverGroups);
      }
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
      const [result, serverGroups] = await Promise.all([
        api.notes(),
        api.noteGroups().catch(() => null),
      ]);
      await api.mergeNotesToLocal(result);
      if (serverGroups) {
        await api.mergeNoteGroupsToLocal(serverGroups);
        setNoteGroups(getCachedLocalWorkspace(accountId)?.noteGroups ?? serverGroups);
      }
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
        setNoteGroups(cached.noteGroups ?? []);
        setBirthdays(cached.birthdays);
        setAnniversaries(cached.anniversaries);
        setHolidays(cached.holidays);
        onBirthdaysChanged?.(cached.birthdays);
        onAnniversariesChanged?.(cached.anniversaries);
        onHolidaysChanged?.(cached.holidays);
        if (!knowledgeOnly) setMode(initialModeRequest?.mode ?? initialModeRef.current);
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
    persistCache({ notes, noteGroups });
  }, [cacheReady, notes, noteGroups, persistCache]);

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
    const syncNoteGroups = () => {
      const localGroups = getCachedLocalWorkspace(accountId)?.noteGroups;
      if (localGroups) setNoteGroups(localGroups);
    };
    syncNoteGroups();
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
      syncNoteGroups();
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

  useEffect(() => {
    if (!initialModeRequest || knowledgeOnly) return;
    setEditorOpen(false);
    setModeDirection(initialModeRequest.mode === "knowledge" ? 1 : -1);
    setMode(initialModeRequest.mode);
    onInitialModeHandled?.(initialModeRequest.id);
  }, [initialModeRequest, knowledgeOnly, onInitialModeHandled]);

  useEffect(() => {
    if (!editorOpen || !dirty || !selectedId || aiBusy) return undefined;
    const timer = window.setTimeout(() => {
      if (dirtyRef.current && !savingRef.current) {
        void saveCurrent(true);
      }
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [aiBusy, contentHtml, dirty, editorGroupId, editorOpen, knowledgeEnabled, pinned, selectedId, tagsText, title]);

  useEffect(() => {
    const flushPending = () => {
      if (document.visibilityState === "hidden" && dirtyRef.current && !savingRef.current) {
        void saveCurrent(true);
      }
    };
    const handlePageHide = () => {
      if (dirtyRef.current && !savingRef.current) {
        void saveCurrent(true);
      }
    };
    document.addEventListener("visibilitychange", flushPending);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      document.removeEventListener("visibilitychange", flushPending);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, []);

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
        group_id: snapshot.groupId,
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
    editorRef.current.innerHTML = pendingEditorHtmlRef.current ?? prepareEditorDisplayHtml(toDisplayAssetUrls(contentHtml || ""));
    pendingEditorHtmlRef.current = null;
    syncCheckboxStates(editorRef.current);
    updatePlaceholderClass(editorRef.current);
  }, [editorRevision]);

  function updatePlaceholderClass(element: HTMLElement) {
    element.classList.toggle("is-placeholder-active", element.innerText.trim().length === 0 && !element.querySelector("img, hr"));
  }

  function resetHistory(initialHtml: string) {
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
    historyRef.current = { stack: [initialHtml], index: 0 };
    setFormatState({
      bold: false,
      italic: false,
      underline: false,
      strikeThrough: false,
      blockType: "p",
      listType: null,
      blockquote: false,
      align: "left",
    });
  }

  const pushHistorySnapshot = useCallback(() => {
    if (!editorRef.current) return;
    const html = serializeEditorHtml(editorRef.current);
    const history = historyRef.current;
    if (history.stack[history.index] === html) return;
    const nextStack = [...history.stack.slice(0, history.index + 1), html].slice(-80);
    historyRef.current = { stack: nextStack, index: nextStack.length - 1 };
  }, []);

  const scheduleHistorySnapshot = useCallback(() => {
    if (historyTimerRef.current !== null) window.clearTimeout(historyTimerRef.current);
    historyTimerRef.current = window.setTimeout(pushHistorySnapshot, 450);
  }, [pushHistorySnapshot]);

  useEffect(() => {
    if (!initialModeRequest || knowledgeOnly) return;
    setEditorOpen(false);
    setModeDirection(initialModeRequest.mode === "knowledge" ? 1 : -1);
    setMode(initialModeRequest.mode);
    onInitialModeHandled?.(initialModeRequest.id);
  }, [initialModeRequest, knowledgeOnly, onInitialModeHandled]);

  useEffect(() => {
    if (!editorOpen || !dirty || !selectedId || aiBusy) return undefined;
    const timer = window.setTimeout(() => {
      if (dirtyRef.current && !savingRef.current) {
        void saveCurrent(true);
      }
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [aiBusy, contentHtml, dirty, editorGroupId, editorOpen, knowledgeEnabled, pinned, selectedId, tagsText, title]);

  useEffect(() => {
    const flushPending = () => {
      if (document.visibilityState === "hidden" && dirtyRef.current && !savingRef.current) {
        void saveCurrent(true);
      }
    };
    const handlePageHide = () => {
      if (dirtyRef.current && !savingRef.current) {
        void saveCurrent(true);
      }
    };
    document.addEventListener("visibilitychange", flushPending);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      document.removeEventListener("visibilitychange", flushPending);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, []);

  useEffect(() => () => {
    if (historyTimerRef.current !== null) window.clearTimeout(historyTimerRef.current);
  }, []);

  useEffect(() => {
    if (!editorOpen) return undefined;
    const updateKeyboardInset = () => {
      const viewport = window.visualViewport;
      if (!viewport) return;
      const hiddenBottom = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      setKeyboardInset(hiddenBottom > 120 ? hiddenBottom : 0);
    };
    updateKeyboardInset();
    window.visualViewport?.addEventListener("resize", updateKeyboardInset);
    window.visualViewport?.addEventListener("scroll", updateKeyboardInset);
    return () => {
      window.visualViewport?.removeEventListener("resize", updateKeyboardInset);
      window.visualViewport?.removeEventListener("scroll", updateKeyboardInset);
    };
  }, [editorOpen]);

  useEffect(() => {
    if (!editorOpen || (!imageMenu && !selectionMenu && !settingsOpen)) return undefined;
    const handleOverlayBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (imageMenu) setImageMenu(null);
      else if (selectionMenu) setSelectionMenu(null);
      else if (settingsOpen) setSettingsOpen(false);
    };
    window.addEventListener("event-schedule-app-back", handleOverlayBack, true);
    return () => window.removeEventListener("event-schedule-app-back", handleOverlayBack, true);
  }, [dialog, editorOpen, imageMenu, selectionMenu, settingsOpen]);

  useEffect(() => {
    if (!editorOpen) return undefined;
    let frame = 0;
    const onSelectionChange = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const editor = editorRef.current;
        const selection = window.getSelection();
        if (!editor || !selection?.rangeCount || !editor.contains(selection.anchorNode)) {
          return;
        }
        const next = getEditorFormatState(editor);
        toolbarFormatRef.current = next;
        setFormatState(next);
        if (selection.isCollapsed || editor.querySelector("img.note-img-selected")) {
          setSelectionMenu(null);
          return;
        }
        const anchorElement = selection.anchorNode instanceof Element
          ? selection.anchorNode
          : selection.anchorNode?.parentElement;
        if (anchorElement?.closest("input")) return;
        const rect = selection.getRangeAt(0).getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          setSelectionMenu(null);
          return;
        }
        setSelectionMenu({
          x: Math.max(150, Math.min(window.innerWidth - 150, rect.left + rect.width / 2)),
          y: Math.max(62, rect.top - 8),
        });
      });
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, [editorOpen]);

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
    showMessage("已保存");
  };

  const createNewNote = async () => {
    if (dirty) await saveCurrent(true);
    try {
      const targetGroupId = selectedGroupId && selectedGroupId !== "ungrouped" ? selectedGroupId : null;
      const created = await api.createNote({
        title: "未命名笔记",
        content_html: "<p><br></p>",
        group_id: targetGroupId,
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
        setEditorOpen(false);
        setMode(editorReturnModeRef.current);
        applyNoteToEditor(remaining[0] ?? null);
        onNotesChanged?.();
        showMessage("笔记已删除");
      },
    });
  };

  const syncEditorHtml = () => {
    if (!editorRef.current) return;
    syncCheckboxStates(editorRef.current);
    const html = serializeEditorHtml(editorRef.current);
    updatePlaceholderClass(editorRef.current);
    setContentHtml(toStoredAssetUrls(html));
    setFormatState(getEditorFormatState(editorRef.current));
    markDirty();
    scheduleHistorySnapshot();
  };

  const refreshFormatState = () => {
    if (editorRef.current && editorRef.current.contains(window.getSelection()?.anchorNode ?? null)) {
      const next = getEditorFormatState(editorRef.current);
      toolbarFormatRef.current = next;
      setFormatState(next);
    }
  };

  const restoreSelectionRange = () => {
    const editor = editorRef.current;
    editor?.focus({ preventScroll: true });
    if (linkRangeRef.current && editor?.contains(linkRangeRef.current.commonAncestorContainer)) {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(linkRangeRef.current);
    }
    linkRangeRef.current = null;
  };

  const rememberSelection = () => {
    const selection = window.getSelection();
    if (!selection?.rangeCount || !editorRef.current?.contains(selection.anchorNode)) return;
    linkRangeRef.current = selection.getRangeAt(0).cloneRange();
  };

  const runEditorCommand = (command: string, value?: string) => {
    setSelectionMenu(null);
    restoreSelectionRange();
    editorRef.current?.focus({ preventScroll: true });
    pushHistorySnapshot();
    if (command === "formatBlock") {
      const block = getCurrentBlock(editorRef.current!);
      const normalized = (value ?? "p").toLowerCase();
      if (normalized === "blockquote") {
        const inQuote = Boolean(block?.closest("blockquote"));
        document.execCommand("formatBlock", false, inQuote ? "p" : "blockquote");
      } else {
        document.execCommand("formatBlock", false, `<${normalized}>`);
      }
    } else {
      document.execCommand(command, false, value);
    }
    const selection = window.getSelection();
    if (selection && editorRef.current && !editorRef.current.contains(selection.anchorNode)) {
      placeCaretAtEnd(editorRef.current);
    }
    syncEditorHtml();
    pushHistorySnapshot();
  };

  const toggleListType = (kind: "ul" | "ol" | "check") => {
    setSelectionMenu(null);
    editorRef.current?.focus({ preventScroll: true });
    pushHistorySnapshot();
    toggleEditorListType(editorRef.current!, kind);
    syncEditorHtml();
    pushHistorySnapshot();
  };

  const handleUndoRedo = (direction: "undo" | "redo") => {
    const editor = editorRef.current;
    if (!editor) return;
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
      if (direction === "undo") pushHistorySnapshot();
    }
    const history = historyRef.current;
    const targetIndex = direction === "undo" ? history.index - 1 : history.index + 1;
    if (targetIndex < 0 || targetIndex >= history.stack.length) {
      showMessage(direction === "undo" ? "没有可撤销的操作" : "没有可重做的操作");
      return;
    }
    history.index = targetIndex;
    const html = history.stack[targetIndex];
    editor.innerHTML = prepareEditorDisplayHtml(html);
    syncCheckboxStates(editor);
    placeCaretAtEnd(editor);
    setContentHtml(toStoredAssetUrls(serializeEditorHtml(editor)));
    updatePlaceholderClass(editor);
    markDirty();
  };

  const insertHorizontalRule = () => {
    editorRef.current?.focus({ preventScroll: true });
    pushHistorySnapshot();
    document.execCommand("insertHorizontalRule");
    syncEditorHtml();
    pushHistorySnapshot();
  };

  const handleToolbarPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    rememberSelection();
  };

  const handleEditorKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      if (selectionMenu) setSelectionMenu(null);
      return;
    }
    if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const editor = editorRef.current;
    if (!editor) return;

    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        handleUndoRedo(event.shiftKey ? "redo" : "undo");
        return;
      }
      if (key === "y") {
        event.preventDefault();
        handleUndoRedo("redo");
        return;
      }
      if (key === "s") {
        event.preventDefault();
        void saveCurrent(false);
        return;
      }
    }

    if (event.key === "Enter" && !event.shiftKey) {
      if (handleEditorEnter(editor)) {
        event.preventDefault();
        syncEditorHtml();
        pushHistorySnapshot();
        return;
      }
    }

    if (event.key === " ") {
      window.setTimeout(() => {
        if (!editorRef.current) return;
        if (applyMarkdownShortcutOnSpace(editorRef.current)) {
          syncEditorHtml();
          pushHistorySnapshot();
        }
      }, 0);
    }
  };

  const handleEditorInput = (event: ReactFormEvent<HTMLDivElement>) => {
    void event;
    if (editorRef.current?.querySelector('ol input[type="checkbox"]')) {
      syncCheckboxStates(editorRef.current);
    }
    if (!composingRef.current) {
      const editor = editorRef.current;
      if (editor && applyMarkdownShortcutOnSpace(editor)) {
        syncEditorHtml();
        return;
      }
    }
    syncEditorHtml();
  };

  const handleEditorClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const editor = editorRef.current;
    if (!editor) return;
    const target = event.target as HTMLElement;
    if (target instanceof HTMLInputElement && target.type === "checkbox") {
      // In contentEditable Chromium/WebView already toggled target.checked on activation.
      // Sync only the persisted attribute/class here without toggling a second time.
      if (!editor.contains(target)) return;
      syncCheckboxStates(editor);
      syncEditorHtml();
      pushHistorySnapshot();
      return;
    }
    if (target instanceof HTMLImageElement) {
      setSelectionMenu(null);
      openImageMenu(target);
      return;
    }
    selectedImageRef.current = null;
    setImageMenu(null);
    setAiMenuOpen(false);
    window.setTimeout(refreshFormatState, 0);
  };

  const handleEditorPaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(event.clipboardData?.items ?? []);
    const imageItem = items.find((item) => item.type.startsWith("image/"));
    if (imageItem) {
      event.preventDefault();
      rememberSelection();
      void uploadImage(imageItem.getAsFile() ?? undefined);
      return;
    }
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, text);
    syncEditorHtml();
  };

  const insertLink = () => {
    rememberSelection();
    setSelectionMenu(null);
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

  const openImageMenu = (image: HTMLImageElement) => {
    selectedImageRef.current = image;
    editorRef.current?.querySelectorAll(".note-img-selected").forEach((node) => node.classList.remove("note-img-selected"));
    image.classList.add("note-img-selected");
    const styleMatch = /width:\s*(\d{1,3})%/.exec(image.getAttribute("style") ?? "");
    const width = styleMatch ? Math.min(100, Number(styleMatch[1])) : 100;
    const dataAlign = image.getAttribute("data-align");
    const align = dataAlign === "left" || dataAlign === "right" || dataAlign === "center" ? dataAlign : "center";
    setImageMenu({ src: image.currentSrc || image.src, alt: image.alt || "笔记图片", width, align });
  };

  const applyImageSettings = (width: number, align: "left" | "center" | "right") => {
    const image = selectedImageRef.current;
    if (!image || !editorRef.current?.contains(image)) return;
    applyImagePresentation(image, width, align);
    setImageMenu((current) => (current ? { ...current, width, align } : null));
    syncEditorHtml();
    pushHistorySnapshot();
  };

  const deleteSelectedImage = () => {
    const image = selectedImageRef.current;
    if (!image || !editorRef.current?.contains(image)) {
      setImageMenu(null);
      return;
    }
    setDialog({
      title: "删除图片",
      message: "确认从当前笔记中移除这张图片吗？",
      confirmLabel: "删除",
      tone: "danger",
      onConfirm: async () => {
        pushHistorySnapshot();
        image.remove();
        selectedImageRef.current = null;
        setImageMenu(null);
        syncEditorHtml();
        pushHistorySnapshot();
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
      } else if (editorRef.current && !editorRef.current.contains(selection?.anchorNode ?? null)) {
        placeCaretAtEnd(editorRef.current);
      }
      savedRangeRef.current = null;
      pushHistorySnapshot();
      const alt = escapeHtml(asset.file_name || "图片");
      const safeUrl = escapeHtml(displayUrl);
      const htmlSnippet = `<img src="${safeUrl}" alt="${alt}" style="width:100%;max-width:100%;" data-align="center">`;
      const inserted = document.execCommand("insertHTML", false, htmlSnippet);
      if (!inserted && editorRef.current) editorRef.current.insertAdjacentHTML("beforeend", `${htmlSnippet}<p><br></p>`);
      const selectionNow = window.getSelection();
      if (selectionNow?.rangeCount && editorRef.current) {
        const afterCaret = document.createRange();
        afterCaret.selectNodeContents(editorRef.current);
        const caretPos = selectionNow.getRangeAt(0).cloneRange();
        caretPos.collapse(false);
        afterCaret.setStart(caretPos.startContainer, caretPos.startOffset);
        const trailingText = afterCaret.toString().trim();
        if (!trailingText) {
          const paragraph = document.createElement("p");
          paragraph.innerHTML = "<br>";
          afterCaret.insertNode(paragraph);
          placeCaretAtEnd(paragraph);
        }
      }
      syncEditorHtml();
      pushHistorySnapshot();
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
    rememberSelection();
    const selection = window.getSelection();
    if (selection?.rangeCount && editorRef.current?.contains(selection.anchorNode)) {
      savedRangeRef.current = selection.getRangeAt(0).cloneRange();
    } else {
      savedRangeRef.current = null;
    }
    setSelectionMenu(null);
    setAiMenuOpen(false);
    imageInputRef.current?.click();
  };

  const loadGroupsOnly = async () => {
    try {
      const groups = await api.noteGroups();
      await api.mergeNoteGroupsToLocal(groups);
      setNoteGroups(getCachedLocalWorkspace(accountId)?.noteGroups ?? groups);
    } catch {
      // Keep cached/local groups.
    }
  };

  const refreshLocalNotesAfterGroupChange = () => {
    const localNotes = getCachedLocalWorkspace(accountId)?.notes;
    if (localNotes) setNotes(localNotes);
    const localGroups = getCachedLocalWorkspace(accountId)?.noteGroups;
    if (localGroups) setNoteGroups(localGroups);
    onNotesChanged?.();
  };

  const submitGroupDraft = async () => {
    const name = groupNameDraft.trim();
    if (!name) {
      showMessage("请填写分组名称");
      return;
    }
    setGroupSubmitting(true);
    try {
      if (editingGroupId) {
        await api.updateNoteGroup(editingGroupId, { name, color: groupColorDraft });
        setNoteGroups((current) => current.map((group) => group.id === editingGroupId ? { ...group, name, color: groupColorDraft } : group));
        showMessage("分组已更新");
      } else {
        const created = await api.createNoteGroup({ name, color: groupColorDraft });
        setNoteGroups((current) => current.some((item) => item.id === created.id) ? current : [...current, created]);
        showMessage("分组已创建");
      }
      setGroupNameDraft("");
      setGroupColorDraft("#3b82f6");
      setEditingGroupId(null);
      await loadGroupsOnly();
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "分组保存失败");
    } finally {
      setGroupSubmitting(false);
    }
  };

  const removeGroup = (group: NoteGroup) => {
    setGroupManageOpen(false);
    setEditingGroupId(null);
    setDialog({
      title: "删除分组",
      message: `确定删除分组「${group.name}」吗？分组内的笔记不会被删除，会自动移回未分组。`,
      confirmLabel: "删除分组",
      tone: "danger",
      onConfirm: async () => {
        await api.deleteNoteGroup(group.id);
        const nextGroups = noteGroups.filter((item) => item.id !== group.id);
        setNoteGroups(nextGroups);
        setNotes((current) => current.map((note) => note.group_id === group.id ? { ...note, group_id: null } : note));
        if (selectedGroupId === group.id) setSelectedGroupId("ungrouped");
        refreshLocalNotesAfterGroupChange();
        await loadGroupsOnly();
        showMessage("分组已删除，组内笔记已移回未分组");
      },
    });
  };

  const moveNoteToGroup = async (note: NoteItem, targetGroupId: string | null, knownGroup?: NoteGroup) => {
    const targetGroup = knownGroup ?? (targetGroupId ? groupMap.get(targetGroupId) : undefined);
    const resolvedGroup = targetGroupId && targetGroup ? targetGroupId : null;
    const optimistic = { ...note, group_id: resolvedGroup, updated_at: new Date().toISOString() };
    setNotes((current) => current.map((item) => item.id === note.id ? optimistic : item));
    if (activeRef.current.id === note.id) {
      setEditorGroupId(resolvedGroup);
      activeRef.current.groupId = resolvedGroup;
    }
    setMoveTargetNote(null);
    try {
      const saved = await api.updateNote(note.id, { group_id: resolvedGroup });
      setNotes((current) => current.map((item) => item.id === note.id ? { ...item, ...saved } : item));
      await loadGroupsOnly();
      onNotesChanged?.();
      showMessage(resolvedGroup ? `已移动到「${targetGroup?.name ?? "分组"}」` : "已移回未分组");
    } catch (error) {
      setNotes((current) => current.map((item) => item.id === note.id ? note : item));
      showMessage(error instanceof Error ? error.message : "移动分组失败");
    }
  };

  const moveNoteToNewGroup = async () => {
    const note = moveTargetNote;
    const name = moveNewGroupName.trim();
    if (!note || !name) return;
    try {
      const created = await api.createNoteGroup({ name, color: "#3b82f6" });
      setMoveNewGroupName("");
      setNoteGroups((current) => (
        current.some((item) => item.id === created.id) ? current : [...current, created]
      ));
      await loadGroupsOnly();
      await moveNoteToGroup(note, created.id, created);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "新建并移动失败");
    }
  };

  useEffect(() => {
    if (!moveTargetNote && !groupManageOpen) return undefined;
    const onBack = (event: Event) => {
      if (dialog) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (moveTargetNote) setMoveTargetNote(null);
      else setGroupManageOpen(false);
    };
    window.addEventListener("event-schedule-app-back", onBack, true);
    return () => window.removeEventListener("event-schedule-app-back", onBack, true);
  }, [dialog, groupManageOpen, moveTargetNote]);

  const activePrompt = () => {
    if (!selectedId) return "";
    return `请基于当前笔记《${title || "未命名笔记"}》（note_id: ${selectedId}）`;
  };

  return (
    <section className="notes-workspace">
      {(mode === "notes" || mode === "knowledge") && editorOpen && selectedId ? (
        <main
          className={`note-editor-panel note-editor-panel-fullscreen note-editor-modern ${aiBusy ? "is-ai-busy" : ""}`}
          style={{
            ...(keyboardInset > 0 ? { bottom: `${keyboardInset}px`, height: `calc(100dvh - ${keyboardInset}px)` } : {}),
            "--keyboard-offset": `${keyboardInset}px`,
          } as CSSProperties}
        >
          <div className="note-editor-header modern-header">
            <button className="note-editor-back" onClick={() => void closeNoteEditor()} aria-label="返回记录列表">
              <ArrowLeft size={19} /> <span>返回</span>
            </button>
            <div className="note-editor-status" aria-live="polite">
              {aiBusy ? <><Loader2 className="spin" size={13} /> AI 修改中</> : saving ? <><Loader2 className="spin" size={13} /> 保存中</> : dirty ? "未保存" : "已保存"}
            </div>
            <div className="note-header-undo-group" role="group" aria-label="撤销与重做">
              <button
                type="button"
                className="note-header-icon-button"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => handleUndoRedo("undo")}
                title="撤销"
                aria-label="撤销"
              >
                <Undo2 size={18} />
              </button>
              <button
                type="button"
                className="note-header-icon-button"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => handleUndoRedo("redo")}
                title="重做 / 反撤销"
                aria-label="重做"
              >
                <Redo2 size={18} />
              </button>
            </div>
            <button className="note-save-header-button" onClick={() => void saveAndReturn()} disabled={saving || aiBusy}>
              保存
            </button>
            <button
              className={`note-header-icon-button ${settingsOpen ? "active" : ""}`}
              onClick={() => { setSettingsOpen(true); setAiMenuOpen(false); }}
              aria-label="笔记设置与工具"
              title="笔记设置与工具"
            >
              <SlidersHorizontal size={18} />
            </button>
          </div>

          <div className="note-editor-scroll">
            <div className="note-document-meta">
              <input
                className="note-title-input modern-title"
                value={title}
                disabled={aiBusy}
                onChange={(event) => {
                  setTitle(event.target.value);
                  markDirty();
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    const editor = editorRef.current;
                    if (editor) {
                      editor.focus();
                      placeCaretAtEnd(editor);
                    }
                  }
                }}
                placeholder="笔记标题"
              />
              <div className="note-date-caption">
                {selectedNote ? formatNoteTime(selectedNote.updated_at) : "刚刚创建"}
                {tagsText.trim() ? ` · ${tagsText.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean).slice(0, 3).join(" / ")}` : ""}
              </div>
            </div>

            <div
              ref={editorRef}
              className={`note-rich-editor modern-rich-editor ${aiBusy ? "is-ai-busy" : ""}`}
              contentEditable={!aiBusy}
              role="textbox"
              aria-multiline="true"
              aria-label="笔记正文"
              suppressContentEditableWarning
              onInput={handleEditorInput}
              onKeyDown={handleEditorKeyDown}
              onClick={handleEditorClick}
              onPaste={handleEditorPaste}
              onKeyUp={() => window.setTimeout(refreshFormatState, 0)}
              onMouseUp={() => window.setTimeout(refreshFormatState, 0)}
              onCompositionStart={() => { composingRef.current = true; }}
              onCompositionEnd={() => {
                composingRef.current = false;
                syncEditorHtml();
              }}
              data-placeholder="开始记录…  输入 1. 空格自动编号，[] 空格创建待办清单"
            />
          </div>

          {aiMenuOpen && (
            <div className="note-ai-popover" role="dialog" aria-label="AI 笔记助手">
              <button disabled={aiBusy} onClick={() => { setAiMenuOpen(false); askAi(`${activePrompt()}，润色语言并保持原意，直接更新这篇笔记。`); }}><Bot size={16} /> 润色全文</button>
              <button disabled={aiBusy} onClick={() => { setAiMenuOpen(false); askAi(`${activePrompt()}，总结核心要点并直接追加到这篇笔记。`); }}><Sparkles size={16} /> 总结并追加</button>
              <button disabled={aiBusy} onClick={() => { setAiMenuOpen(false); askAi(`${activePrompt()}，提取其中的待办事项并创建事件。`); }}><SquareCheckBig size={16} /> 提取待办</button>
              <button disabled={aiBusy} onClick={() => { setAiMenuOpen(false); askAi(`${activePrompt()}，在现有正文基础上继续扩写补充细节。`); }}><Edit3 size={16} /> 续写扩写</button>
            </div>
          )}

          <div className="note-keyboard-toolbar" role="toolbar" aria-label="富文本工具栏">
            <div className="note-format-scroll">
              <button
                type="button"
                className={`note-toolbar-action ${aiMenuOpen ? "is-active" : ""}`}
                onPointerDown={handleToolbarPointerDown}
                onClick={() => { setAiMenuOpen((value) => !value); setSelectionMenu(null); }}
                title="AI 助手"
                aria-label="AI 助手"
              >
                <Sparkles size={19} /><span>AI</span>
              </button>
              <span className="note-toolbar-divider" aria-hidden="true" />
              <button
                type="button"
                className={`note-toolbar-icon ${formatState.listType === "check" ? "is-active" : ""}`}
                onPointerDown={handleToolbarPointerDown}
                onClick={() => toggleListType("check")}
                title="待办清单"
                aria-label="待办清单"
              >
                <SquareCheckBig size={20} />
              </button>
              <button
                type="button"
                className={`note-toolbar-icon ${formatState.listType === "ul" ? "is-active" : ""}`}
                onPointerDown={handleToolbarPointerDown}
                onClick={() => toggleListType("ul")}
                title="项目符号"
                aria-label="无序列表"
              >
                <List size={20} />
              </button>
              <button
                type="button"
                className={`note-toolbar-icon ${formatState.listType === "ol" ? "is-active" : ""}`}
                onPointerDown={handleToolbarPointerDown}
                onClick={() => toggleListType("ol")}
                title="编号列表"
                aria-label="有序列表"
              >
                <ListOrdered size={20} />
              </button>
              <button
                type="button"
                className={`note-toolbar-icon ${formatState.blockType === "h2" ? "is-active" : ""}`}
                onPointerDown={handleToolbarPointerDown}
                onClick={() => runEditorCommand("formatBlock", formatState.blockType === "h2" ? "p" : "h2")}
                title="小标题"
                aria-label="标题样式"
              >
                <Heading2 size={20} />
              </button>
              <button
                type="button"
                className={`note-toolbar-icon ${formatState.blockquote ? "is-active" : ""}`}
                onPointerDown={handleToolbarPointerDown}
                onClick={() => runEditorCommand("formatBlock", "blockquote")}
                title="引用"
                aria-label="引用"
              >
                <Quote size={19} />
              </button>
              <span className="note-toolbar-divider" aria-hidden="true" />
              <button type="button" className={`note-toolbar-icon ${formatState.bold ? "is-active" : ""}`} onPointerDown={handleToolbarPointerDown} onClick={() => runEditorCommand("bold")} title="加粗" aria-label="加粗"><Bold size={19} /></button>
              <button type="button" className={`note-toolbar-icon ${formatState.italic ? "is-active" : ""}`} onPointerDown={handleToolbarPointerDown} onClick={() => runEditorCommand("italic")} title="斜体" aria-label="斜体"><Italic size={19} /></button>
              <button type="button" className={`note-toolbar-icon ${formatState.underline ? "is-active" : ""}`} onPointerDown={handleToolbarPointerDown} onClick={() => runEditorCommand("underline")} title="下划线" aria-label="下划线"><Underline size={19} /></button>
              <button type="button" className={`note-toolbar-icon ${formatState.strikeThrough ? "is-active" : ""}`} onPointerDown={handleToolbarPointerDown} onClick={() => runEditorCommand("strikeThrough")} title="删除线" aria-label="删除线"><Strikethrough size={19} /></button>
              <span className="note-toolbar-divider" aria-hidden="true" />
              <button type="button" className="note-toolbar-icon" onPointerDown={handleToolbarPointerDown} onClick={openImagePicker} disabled={aiBusy || uploadingImage} title="插入图片" aria-label="插入图片">
                {uploadingImage ? <Loader2 className="spin" size={19} /> : <ImagePlus size={20} />}
              </button>
              <button type="button" className="note-toolbar-icon" onPointerDown={handleToolbarPointerDown} onClick={insertLink} title="插入链接" aria-label="插入链接"><Link2 size={19} /></button>
              <button type="button" className="note-toolbar-icon" onPointerDown={handleToolbarPointerDown} onClick={insertHorizontalRule} title="分割线" aria-label="分割线"><SeparatorHorizontal size={20} /></button>
              <button type="button" className={`note-toolbar-icon ${formatState.blockType === "pre" ? "is-active" : ""}`} onPointerDown={handleToolbarPointerDown} onClick={() => runEditorCommand("formatBlock", formatState.blockType === "pre" ? "p" : "pre")} title="代码块" aria-label="代码块"><Code2 size={19} /></button>
              <button type="button" className="note-toolbar-icon" onPointerDown={handleToolbarPointerDown} onClick={() => runEditorCommand("justifyLeft")} title="左对齐" aria-label="左对齐"><AlignLeft size={19} /></button>
              <button type="button" className="note-toolbar-icon" onPointerDown={handleToolbarPointerDown} onClick={() => runEditorCommand("justifyCenter")} title="居中对齐" aria-label="居中对齐"><AlignCenter size={19} /></button>
              <button type="button" className="note-toolbar-icon" onPointerDown={handleToolbarPointerDown} onClick={() => runEditorCommand("removeFormat")} title="清除格式" aria-label="清除格式"><RemoveFormatting size={19} /></button>

            </div>
            <button
              type="button"
              className="note-keyboard-dismiss"
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                editorRef.current?.blur();
                (document.activeElement as HTMLElement | null)?.blur?.();
                setKeyboardInset(0);
              }}
              title="收起键盘"
              aria-label="收起键盘"
            >
              <Keyboard size={20} />
            </button>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []).slice(0, 6);
                void (async () => {
                  for (const file of files) await uploadImage(file);
                })();
              }}
            />
          </div>

          {selectionMenu && (
            <div
              className="note-selection-bubble"
              role="toolbar"
              aria-label="选中文字操作"
              style={{ left: `${selectionMenu.x}px`, top: `${selectionMenu.y}px` }}
              onPointerDown={(event) => { event.preventDefault(); rememberSelection(); }}
            >
              <button className={formatState.bold ? "active" : ""} onClick={() => runEditorCommand("bold")}><Bold size={16} /></button>
              <button className={formatState.italic ? "active" : ""} onClick={() => runEditorCommand("italic")}><Italic size={16} /></button>
              <button className={formatState.underline ? "active" : ""} onClick={() => runEditorCommand("underline")}><Underline size={16} /></button>
              <button onClick={insertLink}><Link2 size={16} /></button>
              <button onClick={() => { runEditorCommand("hiliteColor", "#fde68a"); }}>标记</button>
            </div>
          )}

          {imageMenu && !dialog && createPortal(
            <div className="note-image-modal-layer" role="presentation" onClick={() => setImageMenu(null)}>
              <section
                className="note-image-modal"
                role="dialog"
                aria-modal="true"
                aria-label="图片查看与设置"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="note-image-modal-head">
                  <strong>图片</strong>
                  <button type="button" className="note-icon-close" onClick={() => setImageMenu(null)} aria-label="关闭图片窗口"><X size={18} /></button>
                </div>
                <div className="note-image-preview-stage">
                  <img src={imageMenu.src} alt={imageMenu.alt} style={{ width: `${Math.min(imageMenu.width, 100)}%`, maxWidth: "100%" }} />
                </div>
                <div className="note-image-setting-group">
                  <div className="note-image-setting-row">
                    <span>显示大小</span>
                    <div className="note-image-size-presets">
                      {[35, 50, 75, 100].map((preset) => (
                        <button
                          type="button"
                          key={preset}
                          className={imageMenu.width === preset ? "active" : ""}
                          onClick={() => applyImageSettings(preset, imageMenu.align)}
                        >
                          {preset === 100 ? "原宽" : `${preset}%`}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="note-image-slider-row">
                    <span>精细调整</span>
                    <input
                      type="range"
                      min={25}
                      max={100}
                      step={5}
                      value={imageMenu.width}
                      onChange={(event) => applyImageSettings(Number(event.target.value), imageMenu.align)}
                    />
                    <strong>{imageMenu.width}%</strong>
                  </label>
                  <div className="note-image-setting-row">
                    <span>对齐方式</span>
                    <div className="note-image-align-group">
                      <button type="button" className={imageMenu.align === "left" ? "active" : ""} onClick={() => applyImageSettings(imageMenu.width, "left")} aria-label="图片左对齐"><AlignLeft size={17} /></button>
                      <button type="button" className={imageMenu.align === "center" ? "active" : ""} onClick={() => applyImageSettings(imageMenu.width, "center")} aria-label="图片居中"><AlignCenter size={17} /></button>
                      <button type="button" className={imageMenu.align === "right" ? "active" : ""} onClick={() => applyImageSettings(imageMenu.width, "right")} aria-label="图片右对齐"><AlignRight size={17} /></button>
                    </div>
                  </div>
                </div>
                <div className="note-image-modal-actions">
                  <button type="button" className="note-image-delete-button" onClick={deleteSelectedImage}><Trash2 size={16} /> 删除图片</button>
                  <button type="button" className="note-image-done-button" onClick={() => setImageMenu(null)}>完成</button>
                </div>
              </section>
            </div>,
            document.body,
          )}

          {settingsOpen && !dialog && createPortal(
            <div className="note-settings-modal-layer" role="presentation" onClick={() => setSettingsOpen(false)}>
              <section className="note-settings-sheet" role="dialog" aria-modal="true" aria-label="笔记设置" onClick={(event) => event.stopPropagation()}>
                <div className="note-settings-sheet-header">
                  <strong>笔记设置</strong>
                  <button type="button" className="note-icon-close" onClick={() => setSettingsOpen(false)} aria-label="关闭笔记设置"><X size={18} /></button>
                </div>
                <div className="note-settings-group">
                  <label className="note-settings-field">
                    <span>所属分组</span>
                    <select
                      value={editorGroupId ?? ""}
                      disabled={aiBusy}
                      onChange={(event) => {
                        setEditorGroupId(event.target.value || null);
                        markDirty();
                      }}
                    >
                      <option value="">未分组</option>
                      {noteGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                    </select>
                  </label>
                  <label className="note-settings-field">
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
                    type="button"
                    className="note-settings-toggle-row"
                    onClick={() => { setPinned((value) => !value); markDirty(); }}
                  >
                    <span><Pin size={17} /> 置顶记录</span>
                    <span className={`apple-switch ${pinned ? "on" : ""}`} aria-hidden="true"><span /></span>
                  </button>
                  <button
                    type="button"
                    className="note-settings-toggle-row"
                    onClick={() => { setKnowledgeEnabled((value) => !value); markDirty(); }}
                  >
                    <span><BookOpen size={17} /> 加入个人知识库</span>
                    <span className={`apple-switch ${knowledgeEnabled ? "on" : ""}`} aria-hidden="true"><span /></span>
                  </button>
                </div>
                <div className="note-settings-group">
                  {knowledgeEnabled && (
                    <button type="button" className="note-settings-action-row" onClick={() => { setSettingsOpen(false); void rebuildKnowledge(); }}>
                      <RefreshCw size={16} /> 重新索引并提炼知识
                    </button>
                  )}
                  <button type="button" className="note-settings-action-row" onClick={() => { setSettingsOpen(false); void openRevisions(); }}>
                    <ArchiveRestore size={16} /> 历史版本
                  </button>
                </div>
                <div className="note-settings-group">
                  <button
                    type="button"
                    className="note-settings-action-row danger"
                    disabled={aiBusy}
                    onClick={() => { setSettingsOpen(false); void deleteSelected(); }}
                  >
                    <Trash2 size={16} /> 删除这篇记录
                  </button>
                </div>
              </section>
            </div>,
            document.body,
          )}
        </main>
      ) : (
        <>
      <div className="notes-topbar">
        {knowledgeOnly || mode === "knowledge" ? (
          <div className="notes-page-title">
            {!knowledgeOnly && (
              <button
                type="button"
                className="note-editor-back"
                onClick={() => switchMode("notes")}
                aria-label="返回记录"
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <BookOpen size={18} /> 知识库
          </div>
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
            <Sparkles size={16} /> <span>AI</span>
          </button>
          <button
            className="notes-new-button"
            hidden={knowledgeOnly || mode === "knowledge"}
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
            <FilePlus2 size={16} /> <span>{mode === "birthdays" ? "新建生日" : mode === "anniversaries" ? "新建纪念日" : mode === "holidays" ? "新建节日" : "新建记录"}</span>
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
            <div className="notes-group-bar" role="group" aria-label="笔记分组">
              <div className="notes-group-chips">
                <button
                  type="button"
                  className={selectedGroupId === null ? "notes-group-chip active" : "notes-group-chip"}
                  onClick={() => setSelectedGroupId(null)}
                >
                  全部 <span>{notes.length}</span>
                </button>
                <button
                  type="button"
                  className={selectedGroupId === "ungrouped" ? "notes-group-chip active" : "notes-group-chip"}
                  onClick={() => setSelectedGroupId("ungrouped")}
                >
                  未分组 <span>{ungroupedNotesCount}</span>
                </button>
                {noteGroups.map((group) => {
                  const count = notes.filter((note) => note.group_id === group.id).length;
                  return (
                    <button
                      type="button"
                      key={group.id}
                      className={selectedGroupId === group.id ? "notes-group-chip active" : "notes-group-chip"}
                      onClick={() => setSelectedGroupId(group.id)}
                    >
                      <i style={{ backgroundColor: group.color }} /> {group.name} <span>{count}</span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="notes-group-manage-button"
                onClick={() => {
                  setGroupManageOpen(true);
                  setEditingGroupId(null);
                  setGroupNameDraft("");
                  void loadGroupsOnly();
                }}
                aria-label="新建和管理分组"
                title="分组管理"
              >
                <FolderCog size={17} />
              </button>
            </div>
            <div className="notes-card-grid">
              {loading ? (
                <div className="notes-empty"><Loader2 className="spin" size={18} /> 正在加载记录</div>
              ) : visibleNotes.length === 0 ? (
                <div className="notes-empty">
                  <FileText size={24} />
                  <span>{searchQuery ? "当前分组没有匹配的记录" : "还没有记录，点击右上角新建"}</span>
                  {searchQuery && selectedGroupId !== null && (
                    <button
                      type="button"
                      className="apple-pill-button"
                      style={{ marginTop: 8 }}
                      onClick={() => setSelectedGroupId(null)}
                    >
                      在全部分组中搜索
                    </button>
                  )}
                </div>
              ) : visibleNotes.map((note) => (
                <SwipeActionCard
                  key={note.id}
                  id={note.id}
                  openId={openSwipeId}
                  onOpenChange={setOpenSwipeId}
                  onEdit={() => void openNoteEditor(note)}
                  onMove={() => { setMoveTargetNote(note); setMoveNewGroupName(""); }}
                  onDelete={() => {
                    setOpenSwipeId(null);
                    setDialog({
                      title: "删除笔记",
                      message: `确认删除《${note.title || "未命名笔记"}》吗？`,
                      confirmLabel: "删除",
                      tone: "danger",
                      onConfirm: async () => {
                        await api.deleteNote(note.id);
                        let nextActive: NoteItem | null = null;
                        setNotes((current) => {
                          const remaining = current.filter((item) => item.id !== note.id);
                          nextActive = remaining[0] ?? null;
                          return remaining;
                        });
                        if (activeRef.current.id === note.id) applyNoteToEditor(nextActive);
                        onNotesChanged?.();
                        showMessage("笔记已删除");
                      },
                    });
                  }}
                  onView={() => void openNoteEditor(note)}
                  className="notes-record-card"
                >
                  <div className="notes-record-card-head">
                    {note.pinned && <Pin size={13} />}
                    <strong>{note.title || "未命名笔记"}</strong>
                    {note.group_id && groupMap.get(note.group_id) ? (
                      <span className="notes-card-group-tag">
                        <i style={{ backgroundColor: groupMap.get(note.group_id)!.color }} />
                        {groupMap.get(note.group_id)!.name}
                      </span>
                    ) : null}
                  </div>
                  <p>{note.plain_text.slice(0, 90) || "空白记录"}</p>
                </SwipeActionCard>
              ))}
            </div>
          </section>
        </div>
      ) : mode === "knowledge" ? (
        <div className="knowledge-panel knowledge-panel-standalone">
          <div className="knowledge-stats">
            <div><strong>{knowledgeOverview?.note_count ?? 0}</strong><span>已收录笔记</span></div>
            <div><strong>{knowledgeOverview?.chunk_count ?? 0}</strong><span>知识块</span></div>
            <div><strong>{knowledgeOverview?.topic_count ?? 0}</strong><span>主题</span></div>
          </div>

          {!knowledgeQuery.trim() && (
            <div className="knowledge-starter-suggestions" aria-label="推荐提问">
              <span>试试这样问：</span>
              {(knowledgeOverview?.topics ?? []).slice(0, 2).map((topic) => (
                <button
                  type="button"
                  key={topic.name}
                  onClick={() => askAi(`请基于我的个人知识库，总结「${topic.name}」相关的重点和待跟进事项`, false)}
                >
                  {topic.name}的重点是什么？
                </button>
              ))}
              {notes.slice(0, 1).map((note) => (
                <button
                  type="button"
                  key={note.id}
                  onClick={() => askAi(`请阅读并分析我的笔记《${note.title}》，提炼核心要点`, false)}
                >
                  分析《{note.title}》
                </button>
              ))}
              {(!(knowledgeOverview?.topics?.length) && !notes.length) && (
                <button type="button" onClick={() => askAi("请基于我的个人知识库介绍当前已收录的内容", false)}>
                  我的知识库目前有哪些内容？
                </button>
              )}
            </div>
          )}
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
                    setDialog({
                      title: "删除笔记",
                      message: `确认删除《${note.title || "未命名笔记"}》吗？`,
                      confirmLabel: "删除",
                      tone: "danger",
                      onConfirm: async () => {
                        await api.deleteNote(note.id);
                        let nextActive: NoteItem | null = null;
                        setNotes((current) => {
                          const remaining = current.filter((item) => item.id !== note.id);
                          nextActive = remaining[0] ?? null;
                          return remaining;
                        });
                        if (activeRef.current.id === note.id) applyNoteToEditor(nextActive);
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
                    <p>
                      {days === 0 ? "今天生日" : days === 1 ? "明天生日" : days !== null ? `${days} 天后` : "日期待确认"}
                      {item.birth_year && new Date().getFullYear() >= item.birth_year ? ` · ${new Date().getFullYear() - item.birth_year} 岁` : ""}
                      {" · "}
                      {item.reminder_enabled ? item.reminder_time : "不提醒"}
                      {item.notes ? ` · ${item.notes}` : ""}
                    </p>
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
                    <p>
                      {days === 0 ? "就是今天" : days === 1 ? "明天" : days !== null ? `${days} 天后` : "日期待确认"}
                      {elapsedDays !== null ? ` · 已过 ${elapsedDays} 天` : ""}
                      {" · "}
                      {item.reminder_enabled ? item.reminder_time : "不提醒"}
                      {item.notes ? ` · ${item.notes}` : ""}
                    </p>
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
                      deleteLabel="归档"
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
                          className={`holiday-mini-toggle${!holidayReminderEnabled ? " is-muted" : ""}`}
                          title={holidayReminderEnabled ? "单独控制此节日提醒" : "需先开启上方「节日提醒」总开关"}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={item.reminder_enabled}
                            disabled={!holidayReminderEnabled}
                            onChange={(event) => void updateHolidayFlags(item, { reminder_enabled: event.target.checked })}
                          />
                          <span>提醒</span>
                        </label>
                        <label
                          className={`holiday-mini-toggle${!holidayCalendarEnabled ? " is-muted" : ""}`}
                          title={holidayCalendarEnabled ? "单独控制是否在日历显示" : "需先开启上方「在日历显示」总开关"}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={item.show_on_calendar}
                            disabled={!holidayCalendarEnabled}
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
                    maxYear={new Date().getFullYear()}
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
                <div className="birthday-field">
                  <span>提前准备提醒</span>
                  <AppleSegmentSelect<string>
                    value={String(birthdayAdvanceDays)}
                    ariaLabel="提前准备提醒"
                    options={[
                      { value: "0", label: "不提前" },
                      { value: "1", label: "提前1天" },
                      { value: "3", label: "提前3天" },
                      { value: "7", label: "提前7天" },
                    ]}
                    onChange={(value) => setBirthdayAdvanceDays(Number(value))}
                  />
                </div>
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
                <div className="birthday-field">
                  <span>提前准备提醒</span>
                  <AppleSegmentSelect<string>
                    value={String(anniversaryAdvanceDays)}
                    ariaLabel="纪念日提前准备提醒"
                    options={[
                      { value: "0", label: "不提前" },
                      { value: "1", label: "提前1天" },
                      { value: "3", label: "提前3天" },
                      { value: "7", label: "提前7天" },
                    ]}
                    onChange={(value) => setAnniversaryAdvanceDays(Number(value))}
                  />
                </div>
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
                <div className="birthday-field">
                  <span>提前准备提醒</span>
                  <AppleSegmentSelect<string>
                    value={String(holidayAdvanceDays)}
                    ariaLabel="节日提前准备提醒"
                    options={[
                      { value: "0", label: "不提前" },
                      { value: "1", label: "提前1天" },
                      { value: "3", label: "提前3天" },
                      { value: "7", label: "提前7天" },
                    ]}
                    onChange={(value) => setHolidayAdvanceDays(Number(value))}
                  />
                </div>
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
            <div className="card-detail-blessing-wrap">
              <button
                type="button"
                className="card-detail-blessing-btn birthday"
                onClick={() => {
                  setBlessingTarget({
                    kind: "birthday",
                    recordId: birthdayDetail.id,
                    name: birthdayDetail.name,
                    dateLabel: birthdayDateLabel(birthdayDetail),
                    notes: birthdayDetail.notes,
                    age: birthdayDetail.birth_year ? getZonedParts(new Date(), getActiveTimeZone()).year - birthdayDetail.birth_year : null,
                    defaultRecipient: birthdayDetail.name,
                  });
                }}
              >
                <Sparkles size={16} /> 祝福语
              </button>
            </div>
            <div className="app-dialog-actions">
              <button
                type="button"
                className="app-dialog-secondary danger"
                onClick={() => {
                  const item = birthdayDetail;
                  setBirthdayDetail(null);
                  void removeBirthday(item);
                }}
              >
                删除
              </button>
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
                <p>{anniversaryDateLabel(anniversaryDetail)}{anniversaryElapsedDays(anniversaryDetail) !== null ? ` · 已过 ${anniversaryElapsedDays(anniversaryDetail)} 天` : ""}</p>
              </div>
              <button type="button" className="app-dialog-close" aria-label="关闭" onClick={() => setAnniversaryDetail(null)}><X size={18} /></button>
            </div>
            <div className="card-detail-body">
              <p className="card-detail-text">{anniversaryDetail.reminder_enabled ? `每年提醒 · ${anniversaryDetail.reminder_time}` : "不提醒"}</p>
              {anniversaryDetail.notes && <p className="card-detail-text">{anniversaryDetail.notes}</p>}
            </div>
            <div className="card-detail-blessing-wrap">
              <button
                type="button"
                className="card-detail-blessing-btn anniversary"
                onClick={() => {
                  setBlessingTarget({
                    kind: "anniversary",
                    recordId: anniversaryDetail.id,
                    name: anniversaryDetail.name,
                    dateLabel: anniversaryDateLabel(anniversaryDetail),
                    notes: anniversaryDetail.notes,
                    elapsedDays: anniversaryElapsedDays(anniversaryDetail),
                    years: anniversaryDetail.anniversary_year ? getZonedParts(new Date(), getActiveTimeZone()).year - anniversaryDetail.anniversary_year : null,
                    defaultRecipient: anniversaryDetail.name,
                  });
                }}
              >
                <Sparkles size={16} /> 祝福语
              </button>
            </div>
            <div className="app-dialog-actions">
              <button
                type="button"
                className="app-dialog-secondary danger"
                onClick={() => {
                  const item = anniversaryDetail;
                  setAnniversaryDetail(null);
                  void removeAnniversary(item);
                }}
              >
                删除
              </button>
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
            <div className="card-detail-blessing-wrap">
              <button
                type="button"
                className="card-detail-blessing-btn holiday"
                onClick={() => {
                  setBlessingTarget({
                    kind: "holiday",
                    recordId: holidayDetail.id,
                    name: holidayDetail.name,
                    dateLabel: holidayDateLabelForItem(holidayDetail),
                    notes: holidayDetail.notes,
                  });
                }}
              >
                <Sparkles size={16} /> 祝福语
              </button>
            </div>
            <div className="app-dialog-actions">
              <button
                type="button"
                className="app-dialog-secondary danger"
                onClick={() => {
                  const item = holidayDetail;
                  setHolidayDetail(null);
                  void archiveHoliday(item);
                }}
              >
                归档
              </button>
              <button type="button" className="app-dialog-secondary" onClick={() => setHolidayDetail(null)}>关闭</button>
              <button type="button" className="app-dialog-primary" onClick={() => { const item = holidayDetail; setHolidayDetail(null); editHoliday(item); }}>编辑</button>
            </div>
          </section>
        </div>,
        document.body,
      )}

      <BlessingCardModal
        accountId={accountId}
        target={blessingTarget}
        onClose={() => setBlessingTarget(null)}
      />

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
      {groupManageOpen && createPortal(
        <div className="app-dialog-layer note-group-modal-layer" role="presentation" onClick={() => { if (!groupSubmitting) setGroupManageOpen(false); }}>
          <section className="note-group-sheet" role="dialog" aria-modal="true" aria-label="分组管理" onClick={(event) => event.stopPropagation()}>
            <div className="note-group-sheet-head">
              <div>
                <strong><FolderCog size={18} /> 分组管理</strong>
                <span>分组内的笔记删除分组后会自动回到未分组</span>
              </div>
              <button type="button" className="note-icon-close" onClick={() => setGroupManageOpen(false)} aria-label="关闭分组管理"><X size={18} /></button>
            </div>

            <div className="note-group-create-box">
              <input
                value={groupNameDraft}
                onChange={(event) => setGroupNameDraft(event.target.value)}
                placeholder={editingGroupId ? "修改分组名称" : "输入新分组名称"}
                maxLength={60}
                onKeyDown={(event) => { if (event.key === "Enter") void submitGroupDraft(); }}
              />
              <div className="note-group-color-row" aria-label="分组颜色">
                {["#3b82f6", "#8b5cf6", "#ec4899", "#f59e0b", "#10b981", "#06b6d4"].map((color) => (
                  <button
                    type="button"
                    key={color}
                    className={groupColorDraft === color ? "active" : ""}
                    style={{ backgroundColor: color }}
                    onClick={() => setGroupColorDraft(color)}
                    aria-label={`选择颜色 ${color}`}
                  />
                ))}
              </div>
              <div className="note-group-create-actions">
                {editingGroupId && <button type="button" className="app-dialog-secondary" onClick={() => { setEditingGroupId(null); setGroupNameDraft(""); }}>取消修改</button>}
                <button type="button" className="app-dialog-primary" disabled={groupSubmitting || !groupNameDraft.trim()} onClick={() => void submitGroupDraft()}>
                  {editingGroupId ? "保存修改" : "新建分组"}
                </button>
              </div>
            </div>

            <div className="note-group-list">
              {noteGroups.length === 0 ? (
                <div className="note-group-empty">还没有分组，新建一个分组来整理记录吧</div>
              ) : noteGroups.map((group) => {
                const count = notes.filter((note) => note.group_id === group.id).length;
                return (
                  <div className="note-group-item" key={group.id}>
                    <span className="note-group-item-dot" style={{ backgroundColor: group.color }} />
                    <div className="note-group-item-text">
                      <strong>{group.name}</strong>
                      <span>{count} 篇记录</span>
                    </div>
                    <button type="button" className="note-group-item-btn" onClick={() => { setEditingGroupId(group.id); setGroupNameDraft(group.name); setGroupColorDraft(group.color || "#3b82f6"); }}>编辑</button>
                    <button type="button" className="note-group-item-btn danger" onClick={() => removeGroup(group)}>删除</button>
                  </div>
                );
              })}
            </div>
          </section>
        </div>,
        document.body,
      )}

      {moveTargetNote && createPortal(
        <div className="app-dialog-layer note-group-modal-layer" role="presentation" onClick={() => setMoveTargetNote(null)}>
          <section className="note-group-sheet note-move-sheet" role="dialog" aria-modal="true" aria-label="移动到分组" onClick={(event) => event.stopPropagation()}>
            <div className="note-group-sheet-head">
              <div>
                <strong><FolderInput size={18} /> 移动到分组</strong>
                <span>当前笔记：{moveTargetNote.title || "未命名笔记"}</span>
              </div>
              <button type="button" className="note-icon-close" onClick={() => setMoveTargetNote(null)} aria-label="关闭移动窗口"><X size={18} /></button>
            </div>
            <div className="note-move-options">
              <button
                type="button"
                className={`note-move-option ${!moveTargetNote.group_id ? "active" : ""}`}
                onClick={() => void moveNoteToGroup(moveTargetNote, null)}
              >
                <span>未分组</span>
                {!moveTargetNote.group_id && <Check size={16} />}
              </button>
              {noteGroups.map((group) => (
                <button
                  type="button"
                  key={group.id}
                  className={`note-move-option ${moveTargetNote.group_id === group.id ? "active" : ""}`}
                  onClick={() => void moveNoteToGroup(moveTargetNote, group.id)}
                >
                  <span><i style={{ backgroundColor: group.color }} /> {group.name}</span>
                  {moveTargetNote.group_id === group.id && <Check size={16} />}
                </button>
              ))}
            </div>
            <div className="note-move-create-row">
              <input
                value={moveNewGroupName}
                onChange={(event) => setMoveNewGroupName(event.target.value)}
                placeholder="新建分组并移入…"
                onKeyDown={(event) => { if (event.key === "Enter") void moveNoteToNewGroup(); }}
              />
              <button type="button" className="app-dialog-primary" disabled={!moveNewGroupName.trim()} onClick={() => void moveNoteToNewGroup()}>
                移入
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}

      <AppDialog request={dialog} onClose={() => setDialog(null)} />
    </section>
  );
}
