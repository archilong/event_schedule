import type { AnniversaryItem } from "./utils/anniversaries";
import type { BirthdayItem } from "./utils/birthdays";
import type { HolidayItem } from "./utils/holidays";

export type EventStatus = "pending" | "in_progress" | "done" | "archived" | "trashed";
export type Priority = "low" | "normal" | "high" | "urgent";

export interface Tag {
  id: string;
  name: string;
  color: string;
  parent_id: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface EventItem {
  id: string;
  title: string;
  issued_at: string;
  deadline_at: string;
  start_at: string | null;
  reminder_enabled?: boolean;
  reminder_at?: string | null;
  status: EventStatus;
  priority: Priority;
  tag_id: string | null;
  source_id: string | null;
  source_type: "text" | "image" | "document" | "audio" | "manual" | null;
  confidence: number;
  extraction_method: string;
  location: string | null;
  participants: string[];
  source_quote: string | null;
  warnings: string[];
  notes: string | null;
  note_images?: string[];
  timezone: string;
  created_at: string;
  updated_at: string;
  remaining_seconds: number;
  urgency_level: string;
  urgency_score: number;
}

export interface Source {
  id: string;
  type: "text" | "image" | "document" | "audio" | "manual";
  original_name: string;
  content_text: string;
  file_path: string | null;
  transcript: string | null;
  parser_version: string;
  model_profile_id: string | null;
  imported_at: string;
}

export interface ModelProfile {
  id: string;
  name: string;
  provider: string;
  base_url: string;
  model_id: string;
  api_key_configured: boolean;
  is_system: boolean;
  system_model_id: string | null;
  supports_text: boolean;
  supports_vision: boolean;
  supports_audio: boolean;
  supports_json: boolean;
  use_ocr: boolean;
  use_asr: boolean;
  is_default: boolean;
  timeout_seconds: number;
  temperature: number;
  created_at: string;
  updated_at: string;
}

export interface ButlerConversation {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ButlerGeneratedFile {
  id: string;
  name: string;
  mime_type: string;
  size: number;
  modified_at: string;
  download_url: string;
}

export interface ButlerAttachment {
  name: string;
  kind: "image" | "document" | string;
  source_id?: string | null;
  preview_url?: string;
}

export interface ButlerMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  model_profile_id: string | null;
  created_at: string;
  files: ButlerGeneratedFile[];
  attachments?: ButlerAttachment[];
  created_events?: EventItem[];
  updated_events?: EventItem[];
  created_birthdays?: BirthdayItem[];
  created_notes?: NoteItem[];
  updated_notes?: NoteItem[];
  knowledge_sources?: Array<{ note_id: string; note_title: string; heading_path?: string; snippet?: string }>;
  warnings?: string[];
  turn_id?: string | null;
  turn_created_at?: string | null;
}

export type ButlerTurnStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface ButlerTurn {
  id: string;
  conversation_id: string;
  user_message_id: string;
  assistant_message_id: string | null;
  status: ButlerTurnStatus;
  error: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
}

export interface ButlerChatResponse {
  conversation: ButlerConversation;
  user_message: ButlerMessage;
  assistant_message: ButlerMessage | null;
  turn: ButlerTurn;
  warnings: string[];
  referenced_event_count: number;
  created_events?: EventItem[];
  updated_events?: EventItem[];
  created_birthdays?: BirthdayItem[];
  created_notes?: NoteItem[];
  updated_notes?: NoteItem[];
}

export interface ButlerSyncResponse {
  cursor: number;
  conversations: ButlerConversation[];
  messages: ButlerMessage[];
  turns: ButlerTurn[];
  deleted_conversation_ids: string[];
  has_more: boolean;
}

export interface PageAssistantTask {
  task_id: string;
  skill: string;
  title: string;
  label: string;
  expires_in_seconds: number;
  revision: number;
  status: "idle" | "running" | "completed" | "error";
  running_turn_id: string | null;
  turns: PageAssistantTurn[];
}

export interface PageAssistantStep {
  id: number;
  kind: "working" | "success" | "error";
  text: string;
}

export interface PageAssistantResourceUpdate {
  event_id: string;
  type: "resource.updated";
  resource_type: "note" | "event" | "birthday" | "anniversary" | "holiday";
  action: "created" | "updated";
  summary: string;
  resource: NoteItem | EventItem | BirthdayItem | AnniversaryItem | import("./utils/holidays").HolidayItem;
}

export interface PageAssistantTurn {
  id: string;
  content: string;
  status: "running" | "completed" | "error";
  steps: PageAssistantStep[];
  resources: PageAssistantResourceUpdate[];
  attachments?: ButlerAttachment[];
  result: string;
  error: string;
  created_at: number;
  updated_at: number;
}

export type PageAssistantStreamEvent =
  | {
      type: "task.started";
      task_id: string;
      skill: string;
      label: string;
    }
  | {
      type: "status";
      tool?: string;
      level?: "error";
      message: string;
    }
  | {
      type: "resource.updated";
      resource_type: "note" | "event";
      action: "created" | "updated";
      summary: string;
      resource: NoteItem | EventItem;
    }
  | {
      type: "task.completed";
      message: string;
      tools?: string[];
    }
  | {
      type: "task.error";
      message: string;
    };

export interface NoteGroup {
  id: string;
  name: string;
  color: string;
  sort_order: number;
  note_count?: number;
  created_at: string;
  updated_at: string;
}

export interface NoteItem {
  id: string;
  title: string;
  content_html: string;
  plain_text: string;
  tags: string[];
  group_id?: string | null;
  linked_event_id: string | null;
  pinned: boolean;
  knowledge_enabled: boolean;
  knowledge_status: "pending" | "fallback" | "ready" | "disabled" | string;
  knowledge_summary: string;
  created_at: string;
  updated_at: string;
}

export interface NoteRevision {
  id: string;
  note_id: string;
  title: string;
  content_html: string;
  plain_text: string;
  source: string;
  created_at: string;
}

export interface NoteAsset {
  id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  url: string;
}

export interface KnowledgeCard {
  id: string;
  note_id: string;
  note_title: string;
  summary: string;
  topics: string[];
  keywords: string[];
  status: string;
  updated_at: string;
}

export interface KnowledgeOverview {
  note_count: number;
  chunk_count: number;
  topic_count: number;
  topics: Array<{ name: string; count: number }>;
  cards: KnowledgeCard[];
}

export interface AIUsageTotals {
  calls: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  points: number;
  cache_hit_tokens: number;
  estimated_calls: number;
  missing_calls: number;
}

export interface AIUsageQuota {
  period_key: string;
  period_start: string;
  period_end: string;
  monthly_points: number;
  tokens_per_point: number;
  limit_tokens: number;
  used_tokens: number;
  reserved_tokens: number;
  remaining_tokens: number;
  used_points: number;
  remaining_points: number;
  exhausted: boolean;
}

export interface AIUsageFeature extends AIUsageTotals {
  feature: string;
}

export interface AIUsageRecent {
  id: string;
  operation_id: string;
  feature: string;
  model: string;
  provider: string;
  request_index: number;
  status: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  points: number;
  cache_hit_tokens: number;
  reasoning_tokens: number;
  usage_source: "provider" | "estimated" | "missing" | string;
  latency_ms: number;
  tool_call_count: number;
  created_at: string;
}

export interface AIUsageSummary {
  quota: AIUsageQuota;
  period: AIUsageTotals;
  today: AIUsageTotals;
  by_feature: AIUsageFeature[];
  recent: AIUsageRecent[];
}

export interface KnowledgeSearchHit {
  note_id: string;
  note_title: string;
  heading_path: string;
  snippet: string;
  score: number;
  updated_at: string;
}

export interface KnowledgeSearchResult {
  query: string;
  hits: KnowledgeSearchHit[];
}

export interface Draft {
  title: string;
  issued_at: string | null;
  deadline_at: string | null;
  start_at: string | null;
  reminder_enabled?: boolean;
  reminder_at?: string | null;
  tag_suggestion: { parent?: string | null; child?: string | null } | null;
  priority: Priority;
  location: string | null;
  participants: string[];
  notes: string | null;
  confidence: Record<string, number>;
  evidence: Array<Record<string, unknown>>;
  warnings: string[];
  can_create: boolean;
  matched_tag_id: string | null;
}

export interface ExtractResponse {
  source: Source;
  method: string;
  drafts: Draft[];
  created_events: EventItem[];
  raw_output: string | null;
  fallback_used: boolean;
  warnings: string[];
}

export interface Stats {
  total: number;
  pending: number;
  done: number;
  overdue: number;
  due_today: number;
  due_soon: number;
  low_confidence: number;
}

export interface AuthUser {
  id: string;
  username: string;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export interface AppUpdateInfo {
  current_version: string;
  current_version_code: number;
  latest_version: string;
  latest_version_code: number;
  has_update: boolean;
  required: boolean;
  apk_url: string;
  notes: string;
}

export interface SyncSnapshot {
  events: EventItem[];
  tags: Tag[];
  note_groups?: NoteGroup[];
  birthdays: import("./utils/birthdays").BirthdayItem[];
  anniversaries: AnniversaryItem[];
  holidays: HolidayItem[];
  notes: NoteItem[];
  preferences?: {
    knowledge_auto_refine?: boolean;
    holiday_reminder_enabled?: boolean;
    holiday_calendar_enabled?: boolean;
    timezone?: string;
  };
}
