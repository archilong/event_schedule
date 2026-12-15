import type {
  ButlerAttachment,
  ButlerConversation,
  ButlerGeneratedFile,
  ButlerMessage,
  EventItem,
} from "../types";

const BUTLER_CACHE_PREFIX = "event_schedule_butler_cache_v1:";
const MAX_CACHED_CONVERSATIONS = 30;
const MAX_CACHED_MESSAGES_PER_CONVERSATION = 200;

export interface ButlerLocalCache {
  version: 1;
  updatedAt: number;
  activeConversationId: string | null;
  conversations: ButlerConversation[];
  messagesByConversation: Record<string, ButlerMessage[]>;
}

function cacheKey(userId: string) {
  return `${BUTLER_CACHE_PREFIX}${userId}`;
}

function sanitizeAttachmentsForStorage(attachments?: ButlerAttachment[]): ButlerAttachment[] | undefined {
  if (!attachments || !attachments.length) return undefined;
  return attachments.map((att) => ({
    name: att.name,
    kind: att.kind,
    source_id: att.source_id ?? null,
    // Strip transient blob: URLs because they do not survive page reloads
    ...(att.preview_url && !att.preview_url.startsWith("blob:") ? { preview_url: att.preview_url } : {}),
  }));
}

function sanitizeMessagesForStorage(messages: ButlerMessage[]): ButlerMessage[] {
  return messages
    .filter((item) => !item.id.startsWith("pending-"))
    .slice(-MAX_CACHED_MESSAGES_PER_CONVERSATION)
    .map((item) => {
      const sanitizedAttachments = sanitizeAttachmentsForStorage(item.attachments);
      return {
        ...item,
        files: Array.isArray(item.files) ? item.files : [],
        ...(sanitizedAttachments ? { attachments: sanitizedAttachments } : {}),
      };
    });
}

function buildPrunedCache(cache: ButlerLocalCache, maxConversations: number): ButlerLocalCache {
  const allowedIds = new Set(cache.conversations.slice(0, maxConversations).map((item) => item.id));
  if (cache.activeConversationId) {
    allowedIds.add(cache.activeConversationId);
  }
  const nextMessages: Record<string, ButlerMessage[]> = {};
  for (const [convId, msgs] of Object.entries(cache.messagesByConversation)) {
    if (!allowedIds.has(convId)) continue;
    nextMessages[convId] = sanitizeMessagesForStorage(msgs);
  }
  return {
    version: 1,
    updatedAt: cache.updatedAt,
    activeConversationId: cache.activeConversationId,
    conversations: cache.conversations,
    messagesByConversation: nextMessages,
  };
}

export function readButlerCache(userId: string): ButlerLocalCache | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(cacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ButlerLocalCache>;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.conversations)) {
      return null;
    }
    const messagesByConversation: Record<string, ButlerMessage[]> = {};
    if (parsed.messagesByConversation && typeof parsed.messagesByConversation === "object") {
      for (const [convId, list] of Object.entries(parsed.messagesByConversation)) {
        if (Array.isArray(list)) {
          messagesByConversation[convId] = list;
        }
      }
    }
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
      activeConversationId: typeof parsed.activeConversationId === "string" ? parsed.activeConversationId : null,
      conversations: parsed.conversations,
      messagesByConversation,
    };
  } catch {
    return null;
  }
}

export function writeButlerCache(userId: string, cache: ButlerLocalCache): void {
  if (!userId || typeof window === "undefined") return;
  const limits = [MAX_CACHED_CONVERSATIONS, 10, 3, 1];
  for (const limit of limits) {
    try {
      const payload = buildPrunedCache(cache, limit);
      window.localStorage.setItem(cacheKey(userId), JSON.stringify(payload));
      return;
    } catch {
      // Retry with fewer cached conversations if localStorage quota is tight
    }
  }
}

function areFilesEqual(left: ButlerGeneratedFile[] | undefined, right: ButlerGeneratedFile[] | undefined): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id
      || x.name !== y.name
      || x.mime_type !== y.mime_type
      || x.size !== y.size
      || x.modified_at !== y.modified_at
      || x.download_url !== y.download_url
    ) {
      return false;
    }
  }
  return true;
}

function areAttachmentsEqual(left: ButlerAttachment[] | undefined, right: ButlerAttachment[] | undefined): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    // Intentionally ignore transient client-side preview_url
    if (x.name !== y.name || x.kind !== y.kind || (x.source_id ?? null) !== (y.source_id ?? null)) {
      return false;
    }
  }
  return true;
}

function areCreatedEventsEqual(left: EventItem[] | undefined, right: EventItem[] | undefined): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id
      || x.title !== y.title
      || x.deadline_at !== y.deadline_at
      || x.start_at !== y.start_at
      || x.status !== y.status
      || x.priority !== y.priority
      || x.tag_id !== y.tag_id
      || Boolean(x.reminder_enabled) !== Boolean(y.reminder_enabled)
      || (x.reminder_at ?? null) !== (y.reminder_at ?? null)
      || x.updated_at !== y.updated_at
    ) {
      return false;
    }
  }
  return true;
}

export function areButlerConversationsEqual(
  left: ButlerConversation[],
  right: ButlerConversation[],
): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i];
    const b = right[i];
    if (
      a.id !== b.id
      || a.title !== b.title
      || a.created_at !== b.created_at
      || a.updated_at !== b.updated_at
    ) {
      return false;
    }
  }
  return true;
}

export function areButlerMessagesEqual(
  left: ButlerMessage[],
  right: ButlerMessage[],
): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i];
    const b = right[i];
    if (
      a.id !== b.id
      || a.conversation_id !== b.conversation_id
      || a.role !== b.role
      || a.content !== b.content
      || (a.model_profile_id ?? null) !== (b.model_profile_id ?? null)
      || a.created_at !== b.created_at
      || !areFilesEqual(a.files, b.files)
      || !areAttachmentsEqual(a.attachments, b.attachments)
      || !areCreatedEventsEqual(a.created_events, b.created_events)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * When applying updated remote messages, preserve any in-memory blob preview_url
 * from existing local messages so uploaded thumbnails don't disappear mid-session.
 */
export function mergeLocalMessagePreviews(
  existing: ButlerMessage[],
  incoming: ButlerMessage[],
): ButlerMessage[] {
  if (!existing.length || !incoming.length) return incoming;
  const existingMap = new Map(existing.map((item) => [item.id, item]));
  return incoming.map((msg) => {
    if (!msg.attachments?.length) return msg;
    const prev = existingMap.get(msg.id);
    if (!prev?.attachments?.length) return msg;
    let changed = false;
    const mergedAttachments = msg.attachments.map((att, idx) => {
      if (att.preview_url) return att;
      const prevAtt =
        (att.source_id ? prev.attachments?.find((item) => item.source_id === att.source_id) : undefined)
        ?? prev.attachments?.[idx];
      if (prevAtt?.preview_url && prevAtt.name === att.name) {
        changed = true;
        return { ...att, preview_url: prevAtt.preview_url };
      }
      return att;
    });
    return changed ? { ...msg, attachments: mergedAttachments } : msg;
  });
}
