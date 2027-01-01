/**
 * Pure helpers for reply, forward, copy, and delete on secure chat messages.
 * No React Native imports: Jest runs this file in plain Node.
 */
import { getReachParticipantDisplayName } from './reachDisplayName';
import {
  normalizeSecureChatReceipt,
  secureChatPreview,
  type SecureChatReceiptCounts,
  type SecureChatReceiptStatus,
} from './secureChatSend';
import { parseUtcMs } from './timeFormatting';

export const MAX_FORWARD_MESSAGES = 20;
export const MAX_FORWARD_TARGETS = 5;
export const DELETE_WINDOW_MS = 15 * 60 * 1000;
export const MESSAGE_PAGE_SIZE = 50;
export const UNAVAILABLE_QUOTE_TEXT = 'Message unavailable';
export const NEAR_BOTTOM_PX = 160;

/** Locally generated ids (Date.now() based) are far above any server id. */
const MAX_SERVER_MESSAGE_ID = 1e12;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AvailableReplyTo {
  id: number;
  available: true;
  sender_id: number | null;
  sender_name: string;
  preview: string;
  attachment_name: string | null;
  attachment_count: number;
}
export interface UnavailableReplyTo {
  id: number;
  available: false;
}
/** Websocket-only form: the client has to look the original up. */
export interface UnresolvedReplyTo {
  id: number;
  available?: undefined;
}
export type ReplyTo = AvailableReplyTo | UnavailableReplyTo | UnresolvedReplyTo;

export interface SecureChatAttachment {
  file_id: number;
  name: string;
  mimeType?: string;
}

export interface SecureMessageActionFields {
  /** Chat this row was loaded from. Rows without it never get actions. */
  secure_chat_id?: number;
  message_type?: string;
  reply_to_message_id?: number | null;
  reply_to?: ReplyTo | null;
  is_forwarded?: boolean;
  can_delete?: boolean;
  is_edited?: boolean;
  is_deleted?: boolean;
}

export interface ActionableMessage extends SecureMessageActionFields {
  id: number;
  content?: string | null;
  sender?: any;
  sender_id?: number | null;
  is_own_message?: boolean;
  is_sending?: boolean;
  created_at?: string | null;
  receipt_status?: string | null;
  receipt_counts?: SecureChatReceiptCounts | null;
  attachments?: { file_id?: number; name?: string }[] | null;
}

export interface ParsedSecureMessage extends SecureMessageActionFields {
  id: number;
  content: string;
  sender: any;
  sender_id: number | null;
  is_own_message: boolean;
  created_at: string;
  receipt_status: SecureChatReceiptStatus | null;
  receipt_counts: SecureChatReceiptCounts | null;
  attachments: SecureChatAttachment[];
  secure_chat_id: number;
  message_type: string;
  reply_to_message_id: number | null;
  reply_to: ReplyTo | null;
  is_forwarded: boolean;
  is_edited: boolean;
  is_deleted: boolean;
}

export interface SecureChatCapabilities {
  reply: boolean;
  forward: boolean;
  delete: boolean;
  /** False when the backend sent no capabilities (older server). */
  supported: boolean;
}

export const NO_CAPABILITIES: SecureChatCapabilities = {
  reply: false,
  forward: false,
  delete: false,
  supported: false,
};

/** Used when a secure-chat history payload omitted the capabilities object. */
export const DEFAULT_SECURE_CAPABILITIES: SecureChatCapabilities = {
  reply: true,
  forward: true,
  delete: true,
  supported: true,
};

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

export function toPositiveId(value: unknown): number | null {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function sameUser(a: unknown, b: unknown): boolean {
  return a != null && b != null && String(a) === String(b);
}

export function parseReplyTo(raw: any, fallbackId?: unknown): ReplyTo | null {
  const id = toPositiveId(raw?.id) ?? toPositiveId(fallbackId);
  if (!id) return null;
  if (!raw || typeof raw !== 'object' || raw.available === undefined || raw.available === null) {
    return { id };
  }
  if (raw.available !== true) return { id, available: false };
  const count = Number(raw.attachment_count);
  return {
    id,
    available: true,
    sender_id: toPositiveId(raw.sender_id),
    sender_name: typeof raw.sender_name === 'string' ? raw.sender_name : '',
    preview: typeof raw.preview === 'string' ? raw.preview : '',
    attachment_name: typeof raw.attachment_name === 'string' && raw.attachment_name ? raw.attachment_name : null,
    attachment_count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0,
  };
}

export function parseSecureAttachments(raw: any): SecureChatAttachment[] {
  const list = raw?.metadata?.attachments;
  if (!Array.isArray(list)) return [];
  return list
    .map((att: any) => ({
      file_id: Number(att?.file_id),
      name: String(att?.name || att?.filename || 'Attachment'),
      mimeType: att?.mimeType || att?.mime_type || undefined,
    }))
    .filter((att) => Number.isFinite(att.file_id) && att.file_id > 0);
}

/** The one mapping from a server message dict (history, send, forward, socket) to a client row. */
export function parseSecureMessage(
  raw: any,
  opts: {
    chatId: number | string;
    currentUserId?: number | string | null;
    /** Socket payloads are shared by everyone, so per-viewer hints are ignored. */
    fromSocket?: boolean;
    /** The send response always describes the viewer's own message. */
    forceOwn?: boolean;
    fallbackContent?: string;
    fallbackAttachments?: SecureChatAttachment[];
    fallbackReplyTo?: ReplyTo | null;
  },
): ParsedSecureMessage {
  const msg = raw || {};
  const senderId = msg.sender_id != null ? msg.sender_id : null;
  const isOwn = !!opts.forceOwn || sameUser(senderId, opts.currentUserId);
  let attachments = parseSecureAttachments(msg);
  if (!attachments.length && opts.fallbackAttachments?.length) attachments = opts.fallbackAttachments;

  let replyTo = parseReplyTo(msg.reply_to, msg.reply_to_message_id);
  const fallback = opts.fallbackReplyTo;
  if (fallback && (!replyTo || (replyTo.id === fallback.id && replyTo.available === undefined))) {
    replyTo = fallback;
  }

  const parsed: ParsedSecureMessage = {
    id: msg.id,
    content: (typeof msg.content === 'string' && msg.content) || opts.fallbackContent || '',
    sender: msg.sender || null,
    sender_id: senderId ?? (opts.forceOwn ? toPositiveId(opts.currentUserId) : null),
    is_own_message: isOwn,
    created_at: msg.created_at || new Date().toISOString(),
    receipt_status: isOwn ? normalizeSecureChatReceipt(msg.receipt_status) : null,
    receipt_counts: isOwn ? msg.receipt_counts || null : null,
    attachments,
    secure_chat_id: Number(opts.chatId),
    message_type:
      typeof msg.message_type === 'string' && msg.message_type
        ? msg.message_type
        : attachments.length
          ? 'file'
          : 'text',
    reply_to_message_id: replyTo ? replyTo.id : null,
    reply_to: replyTo,
    is_forwarded: msg.is_forwarded === true,
    is_edited: msg.is_deleted === true ? false : msg.is_edited === true || msg.metadata?.is_edited === true,
    is_deleted: msg.is_deleted === true,
  };
  if (parsed.is_deleted) {
    parsed.content = '';
    parsed.attachments = [];
    parsed.reply_to = null;
    parsed.reply_to_message_id = null;
    parsed.is_forwarded = false;
  }
  if (!opts.fromSocket && isOwn && typeof msg.can_delete === 'boolean') {
    parsed.can_delete = msg.can_delete;
  }
  return parsed;
}

/** Combine two copies of one message without losing a resolved quote or a delete hint. */
export function mergeSecureMessage<T extends ActionableMessage>(existing: T, incoming: T): T {
  if (existing.is_deleted || incoming.is_deleted) {
    return tombstoneDeletedMessage({ ...existing, ...incoming, is_deleted: true });
  }
  const merged: T = { ...existing, ...incoming };
  const prevQuote = existing.reply_to;
  const nextQuote = incoming.reply_to;
  if (prevQuote && (!nextQuote || (nextQuote.id === prevQuote.id && nextQuote.available === undefined))) {
    merged.reply_to = prevQuote;
    merged.reply_to_message_id = prevQuote.id;
  }
  if (incoming.can_delete === undefined && existing.can_delete !== undefined) {
    merged.can_delete = existing.can_delete;
  }
  if (!incoming.attachments?.length && existing.attachments?.length) {
    merged.attachments = existing.attachments;
  }
  return merged;
}

export function parseCapabilities(raw: any): SecureChatCapabilities {
  if (!raw || typeof raw !== 'object') return NO_CAPABILITIES;
  return {
    reply: raw.reply === true,
    forward: raw.forward === true,
    delete: raw.delete === true,
    supported: true,
  };
}

/**
 * History responses from older or mobile endpoints may omit `capabilities`.
 * A successful secure-chat message list still supports reply, forward, and delete.
 */
export function capabilitiesFromHistory(response: any): SecureChatCapabilities {
  if (response?.capabilities && typeof response.capabilities === 'object') {
    return parseCapabilities(response.capabilities);
  }
  if (response?.success && Array.isArray(response?.messages)) {
    return DEFAULT_SECURE_CAPABILITIES;
  }
  return NO_CAPABILITIES;
}

export function parseHasMore(response: any): boolean {
  return response?.pagination?.has_more === true;
}

export function parseDeletedEvent(data: any): { chatId: number; messageId: number; actorId: number | null } | null {
  const chatId = toPositiveId(data?.chat_id);
  const messageId = toPositiveId(data?.message_id);
  if (!chatId || !messageId || data?.deleted === false) return null;
  return { chatId, messageId, actorId: toPositiveId(data?.actor_user_id) };
}

// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------

export function chatSupportsMessageActions(
  chat: { id?: number | string | null; type?: string | null; source?: string | null; raw_type?: string | null } | null | undefined,
): boolean {
  if (!chat || !toPositiveId(chat.id) || chat.source === 'llm') return false;
  const type = chat.raw_type || chat.type;
  return type === 'direct' || type === 'user_direct' || type === 'workspace';
}

export function isHistoryMessage(msg: ActionableMessage | null | undefined): boolean {
  if (!msg || msg.is_sending) return false;
  const id = toPositiveId(msg.id);
  return id != null && id < MAX_SERVER_MESSAGE_ID;
}

export function isConfirmedMessage(msg: ActionableMessage | null | undefined): boolean {
  return isHistoryMessage(msg) && !msg?.is_deleted;
}

export function isActionableMessage(msg: ActionableMessage | null | undefined, chatId: number | null): boolean {
  if (!msg || !chatId || !isConfirmedMessage(msg)) return false;
  if (msg.secure_chat_id !== chatId) return false;
  const type = msg.message_type || 'text';
  return type === 'text' || type === 'file';
}

export function isOwnSecureMessage(msg: ActionableMessage, currentUserId?: number | string | null): boolean {
  const senderId = msg.sender_id ?? msg.sender?.id;
  if (currentUserId != null && senderId != null) return sameUser(senderId, currentUserId);
  return !!msg.is_own_message;
}

export function messageTimeMs(msg: { created_at?: string | null }): number {
  const t = parseUtcMs(msg.created_at);
  return Number.isFinite(t) ? t : 0;
}

export function compareMessages(a: ActionableMessage, b: ActionableMessage): number {
  return messageTimeMs(a) - messageTimeMs(b) || Number(a.id) - Number(b.id);
}

export function latestMessage<T extends ActionableMessage>(messages: T[]): T | null {
  let best: T | null = null;
  for (const m of messages) {
    if (isConfirmedMessage(m) && !m.is_deleted && (!best || compareMessages(m, best) > 0)) best = m;
  }
  return best;
}

export function oldestMessage<T extends ActionableMessage>(messages: T[]): T | null {
  let best: T | null = null;
  for (const m of messages) {
    if (isHistoryMessage(m) && (!best || compareMessages(m, best) < 0)) best = m;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Quotes
// ---------------------------------------------------------------------------

export function messageText(msg: { content?: string | null }): string {
  return typeof msg.content === 'string' ? msg.content.trim() : '';
}

export function senderDisplayName(msg: ActionableMessage): string {
  return getReachParticipantDisplayName(msg.sender) || '';
}

export function buildReplyTo(msg: ActionableMessage): AvailableReplyTo {
  const attachments = msg.attachments || [];
  return {
    id: Number(msg.id),
    available: true,
    sender_id: toPositiveId(msg.sender_id ?? msg.sender?.id),
    sender_name: senderDisplayName(msg),
    preview: messageText(msg).slice(0, 200),
    attachment_name: attachments.length ? attachments[0].name || 'Attachment' : null,
    attachment_count: attachments.length,
  };
}

export function isUnresolvedReply(reply: ReplyTo | null | undefined): reply is UnresolvedReplyTo {
  return !!reply && reply.available === undefined;
}

export function isAvailableReply(reply: ReplyTo | null | undefined): reply is AvailableReplyTo {
  return !!reply && reply.available === true;
}

/** Fill unresolved quotes from loaded messages or previously fetched ones. */
export function resolveReplies<T extends ActionableMessage>(
  messages: T[],
  known?: Map<number, ReplyTo>,
): T[] {
  if (!messages.some((m) => isUnresolvedReply(m.reply_to))) return messages;
  const byId = new Map<number, T>(messages.map((m) => [Number(m.id), m]));
  let changed = false;
  const next = messages.map((m) => {
    if (!isUnresolvedReply(m.reply_to)) return m;
    const loaded = byId.get(m.reply_to.id);
    const resolved = loaded
      ? loaded.is_deleted
        ? { id: Number(loaded.id), available: false as const }
        : buildReplyTo(loaded)
      : known?.get(m.reply_to.id);
    if (!resolved) return m;
    changed = true;
    return { ...m, reply_to: resolved };
  });
  return changed ? next : messages;
}

export function unresolvedReplyIds(messages: ActionableMessage[]): number[] {
  const loaded = new Set(messages.map((m) => Number(m.id)));
  const ids = new Set<number>();
  for (const m of messages) {
    if (isUnresolvedReply(m.reply_to) && !loaded.has(m.reply_to.id)) ids.add(m.reply_to.id);
  }
  return Array.from(ids);
}

/** Pick one message out of a `?message_id=` response. */
export function findFetchedMessage(response: any, messageId: number): any | null {
  const list = Array.isArray(response?.messages) ? response.messages : [];
  return list.find((m: any) => Number(m?.id) === messageId) || null;
}

export function replyFromFetched(raw: any | null, messageId: number): ReplyTo {
  if (!raw || raw.is_deleted === true) return { id: messageId, available: false };
  return buildReplyTo(parseSecureMessage(raw, { chatId: raw.chat_id || 0 }));
}

export interface QuoteDisplay {
  state: 'available' | 'unavailable' | 'loading';
  sender: string;
  text: string;
  isAttachment: boolean;
}

export function quoteDisplay(reply: ReplyTo, currentUserId?: number | string | null): QuoteDisplay {
  if (reply.available === undefined) return { state: 'loading', sender: '', text: 'Loading…', isAttachment: false };
  if (reply.available === false) {
    return { state: 'unavailable', sender: '', text: UNAVAILABLE_QUOTE_TEXT, isAttachment: false };
  }
  const sender = sameUser(reply.sender_id, currentUserId) ? 'You' : reply.sender_name.trim() || 'Unknown';
  const preview = reply.preview.trim();
  if (preview) return { state: 'available', sender, text: preview, isAttachment: false };
  if (reply.attachment_count > 0 || reply.attachment_name) {
    const name = reply.attachment_name || 'Attachment';
    const extra = reply.attachment_count > 1 ? ` +${reply.attachment_count - 1}` : '';
    return { state: 'available', sender, text: `${name}${extra}`, isAttachment: true };
  }
  return { state: 'available', sender, text: '', isAttachment: false };
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

export function hasCopyableText(messages: ActionableMessage[]): boolean {
  return messages.some((m) => !!messageText(m));
}

export function formatCopyTime(createdAt: string | null | undefined, now: Date = new Date()): string {
  const t = parseUtcMs(createdAt);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  const date = d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  return `${date} ${time}`;
}

/**
 * One message copies as plain text. Several copy as "[time] Sender: text" lines
 * in time order, skipping messages without text.
 */
export function buildCopyText(
  messages: ActionableMessage[],
  opts: { currentUserId?: number | string | null; formatTime?: (createdAt: string | null | undefined) => string } = {},
): string {
  if (messages.length === 1) return messageText(messages[0]);
  const formatTime = opts.formatTime || ((v) => formatCopyTime(v));
  return [...messages]
    .sort(compareMessages)
    .filter((m) => !!messageText(m))
    .map((m) => {
      const sender =
        senderDisplayName(m) || (isOwnSecureMessage(m, opts.currentUserId) ? 'You' : 'Unknown');
      return `[${formatTime(m.created_at)}] ${sender}: ${messageText(m)}`;
    })
    .join('\n');
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

export function deleteWindowRemainingMs(msg: { created_at?: string | null }, now: number = Date.now()): number {
  const t = parseUtcMs(msg.created_at);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, t + DELETE_WINDOW_MS - now);
}

function hasBeenRead(msg: ActionableMessage): boolean {
  return msg.receipt_status === 'read' || (msg.receipt_counts?.read ?? 0) > 0;
}

/** The latest message when it could still be deletable, ignoring the server hint. */
export function deleteCandidate<T extends ActionableMessage>(
  messages: T[],
  opts: { currentUserId?: number | string | null; now?: number; hasPendingSend?: boolean },
): T | null {
  if (opts.hasPendingSend) return null;
  const latest = latestMessage(messages);
  if (!latest || !isOwnSecureMessage(latest, opts.currentUserId)) return null;
  if (hasBeenRead(latest) || deleteWindowRemainingMs(latest, opts.now) <= 0) return null;
  return latest;
}

export function canDeleteMessage(
  msg: ActionableMessage,
  messages: ActionableMessage[],
  opts: {
    capabilities: SecureChatCapabilities;
    currentUserId?: number | string | null;
    now?: number;
    hasPendingSend?: boolean;
  },
): boolean {
  if (!opts.capabilities.delete || msg.can_delete !== true) return false;
  const candidate = deleteCandidate(messages, opts);
  return !!candidate && Number(candidate.id) === Number(msg.id);
}

export function applyCanDelete<T extends ActionableMessage>(messages: T[], messageId: number, canDelete: boolean): T[] {
  let changed = false;
  const next = messages.map((m) => {
    if (Number(m.id) !== messageId || m.can_delete === canDelete) return m;
    changed = true;
    return { ...m, can_delete: canDelete };
  });
  return changed ? next : messages;
}

export function tombstoneDeletedMessage<T extends ActionableMessage>(message: T): T {
  if (message.is_deleted && !message.content && !(message.attachments && message.attachments.length)) {
    return message;
  }
  return {
    ...message,
    is_deleted: true,
    is_edited: false,
    content: '',
    attachments: [],
    reply_to: null,
    reply_to_message_id: null,
    is_forwarded: false,
    can_delete: false,
  };
}

/** Keep a deleted row as a tombstone and blank out quotes that point at it. */
export function removeDeletedMessage<T extends ActionableMessage>(messages: T[], messageId: number): T[] {
  let changed = false;
  const next: T[] = [];
  for (const m of messages) {
    if (Number(m.id) === messageId) {
      const tombstone = tombstoneDeletedMessage(m);
      if (tombstone !== m) changed = true;
      next.push(tombstone);
      continue;
    }
    const target = m.reply_to?.id ?? m.reply_to_message_id;
    if (target != null && Number(target) === messageId && m.reply_to?.available !== false) {
      changed = true;
      next.push({ ...m, reply_to: { id: messageId, available: false } });
      continue;
    }
    next.push(m);
  }
  return changed ? next : messages;
}

export function applyDeletions<T extends ActionableMessage>(messages: T[], deletedIds: Iterable<number>): T[] {
  let next = messages;
  for (const id of deletedIds) next = removeDeletedMessage(next, id);
  return next;
}

export const DELETE_ERROR_FALLBACK = "Couldn't delete this message.";

const DELETE_ERRORS: Record<string, string> = {
  MESSAGE_ALREADY_READ: 'Someone has already read this message.',
  MESSAGE_NOT_LATEST: 'Only the latest message can be deleted.',
  DELETE_WINDOW_EXPIRED: 'Messages can only be deleted within 15 minutes.',
};

export function deleteErrorMessage(code: string | null | undefined): string {
  return (code && DELETE_ERRORS[code]) || DELETE_ERROR_FALLBACK;
}

export const REPLY_UNAVAILABLE_SEND_TEXT = 'The message you replied to is no longer available.';

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

export type SecureMessageActionId = 'reply' | 'copy' | 'forward' | 'select' | 'create_task' | 'info' | 'edit' | 'delete';

export const ACTION_LABELS: Record<SecureMessageActionId, string> = {
  reply: 'Reply',
  copy: 'Copy',
  forward: 'Forward',
  select: 'Select',
  create_task: 'Create task',
  info: 'Message info',
  edit: 'Edit',
  delete: 'Delete',
};

export const EDIT_ERROR_FALLBACK = "Couldn't edit this message.";

const EDIT_ERRORS: Record<string, string> = {
  MESSAGE_ALREADY_READ: 'Someone has already read this message.',
  EDIT_WINDOW_EXPIRED: 'Messages can only be edited within 15 minutes.',
  EDIT_BLOCKED_BY_REPLY: 'Someone has already replied.',
  EDIT_FORWARDED_MESSAGE: 'Forwarded messages cannot be edited.',
};

export function editErrorMessage(code: string | null | undefined): string {
  return (code && EDIT_ERRORS[code]) || EDIT_ERROR_FALLBACK;
}

export function canEditMessage(
  msg: ActionableMessage,
  messages: ActionableMessage[],
  opts: { currentUserId?: number | string | null; now?: number },
): boolean {
  if (!isOwnSecureMessage(msg, opts.currentUserId) || msg.is_deleted || msg.is_forwarded) return false;
  if (!isConfirmedMessage(msg) || !messageText(msg)) return false;
  if (hasBeenRead(msg) || deleteWindowRemainingMs(msg, opts.now) <= 0) return false;
  for (const other of messages) {
    if (!isConfirmedMessage(other) || compareMessages(other, msg) <= 0) continue;
    if (!isOwnSecureMessage(other, opts.currentUserId)) return false;
  }
  return true;
}

export function availableActions(
  msg: ActionableMessage,
  opts: {
    chatId: number | null;
    capabilities: SecureChatCapabilities;
    currentUserId?: number | string | null;
    canReply?: boolean;
    canCreateTask?: boolean;
    canShowInfo?: boolean;
    canDelete?: boolean;
    canEdit?: boolean;
  },
): SecureMessageActionId[] {
  if (!isActionableMessage(msg, opts.chatId)) return [];
  const actions: SecureMessageActionId[] = [];
  const hasText = !!messageText(msg);
  if (opts.capabilities.reply && opts.canReply !== false) actions.push('reply');
  if (hasText) actions.push('copy');
  if (opts.capabilities.forward) actions.push('forward');
  if (opts.capabilities.forward || hasText) actions.push('select');
  if (opts.canCreateTask && hasText) actions.push('create_task');
  if (opts.canShowInfo && isOwnSecureMessage(msg, opts.currentUserId)) actions.push('info');
  if (opts.canEdit) actions.push('edit');
  if (opts.canDelete && opts.capabilities.delete) actions.push('delete');
  return actions;
}

export function taskTitleFromMessage(msg: { content?: string | null }): string {
  return messageText(msg).replace(/\s+/g, ' ').slice(0, 80);
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

export function toggleSelection(
  selected: number[],
  id: number,
  max: number = MAX_FORWARD_MESSAGES,
): { selected: number[]; limitReached: boolean } {
  if (selected.includes(id)) return { selected: selected.filter((s) => s !== id), limitReached: false };
  if (selected.length >= max) return { selected, limitReached: true };
  return { selected: [...selected, id], limitReached: false };
}

// ---------------------------------------------------------------------------
// Paging and scrolling
// ---------------------------------------------------------------------------

export function prependOlderMessages<T extends ActionableMessage>(current: T[], older: T[]): T[] {
  const ids = new Set(current.map((m) => Number(m.id)));
  const fresh = older.filter((m) => {
    const id = Number(m.id);
    if (ids.has(id)) return false;
    ids.add(id);
    return true;
  });
  return fresh.length ? [...fresh, ...current] : current;
}

/**
 * Keep older pages the user already loaded when the newest page is refetched.
 * Returns null when there is nothing older to keep or the pages do not connect.
 */
export function retainOlderMessages<T extends ActionableMessage>(previous: T[], fresh: T[]): T[] | null {
  const first = oldestMessage(fresh);
  if (!first) return null;
  const freshIds = new Set(fresh.map((m) => Number(m.id)));
  if (!previous.some((m) => freshIds.has(Number(m.id)))) return null;
  const older = previous.filter((m) => !freshIds.has(Number(m.id)) && compareMessages(m, first) < 0);
  return older.length ? [...older, ...fresh] : null;
}

export function isNearBottom(offsetY: number, viewportHeight: number, contentHeight: number): boolean {
  return contentHeight - (offsetY + viewportHeight) <= NEAR_BOTTOM_PX;
}

export function findSectionLocation(
  sections: { data: readonly { id: number }[] }[],
  messageId: number,
): { sectionIndex: number; itemIndex: number } | null {
  for (let s = 0; s < sections.length; s++) {
    const i = sections[s].data.findIndex((m) => Number(m.id) === messageId);
    if (i !== -1) return { sectionIndex: s, itemIndex: i };
  }
  return null;
}

/** Chat list preview fields after the newest message changed. */
export function previewPatch(latest: any | null, currentUserId?: number | string | null) {
  if (!latest) {
    return {
      last_message: 'No messages yet',
      last_message_sender_id: null as number | null,
      last_message_receipt_status: null as SecureChatReceiptStatus | null,
    };
  }
  const senderId = toPositiveId(latest.sender_id ?? latest.sender?.id);
  return {
    last_message: secureChatPreview(latest).substring(0, 50) || 'No messages yet',
    last_message_sender_id: senderId,
    last_message_receipt_status: sameUser(senderId, currentUserId)
      ? normalizeSecureChatReceipt(latest.receipt_status)
      : null,
    ...(latest.created_at ? { updated_at: String(latest.created_at) } : {}),
  };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export interface BlockedForwardFile {
  message_id: number;
  file_id: number | null;
  file_name: string;
  chat_id: number | null;
  reason: string;
}

export interface SecureChatApiError extends Error {
  error_code?: string;
  status?: number;
  blocked?: BlockedForwardFile[];
  responseData?: Record<string, unknown>;
}

/** Build an Error that keeps the server's error_code, status, and body. */
export function toSecureChatApiError(source: any, message: string): SecureChatApiError {
  const body = source?.response ? source.response.data : source?.error_code ? source : undefined;
  const error: SecureChatApiError = new Error(message);
  const status = source?.response?.status;
  if (typeof status === 'number') error.status = status;
  if (body && typeof body === 'object') {
    error.responseData = body;
    if (typeof body.error_code === 'string') error.error_code = body.error_code;
    if (Array.isArray(body.blocked)) error.blocked = parseBlockedFiles(body.blocked);
  }
  return error;
}

export function errorCodeOf(error: any): string | null {
  const code = error?.error_code ?? error?.response?.data?.error_code ?? error?.responseData?.error_code;
  return typeof code === 'string' ? code : null;
}

export function serverErrorText(error: any, fallback: string): string {
  const body = error?.response?.data;
  const text = body?.error || body?.message || (typeof error?.message === 'string' ? error.message : '');
  if (typeof text !== 'string' || !text.trim() || /request failed with status code/i.test(text)) return fallback;
  return text;
}

// ---------------------------------------------------------------------------
// Forwarding
// ---------------------------------------------------------------------------

export interface ForwardTarget {
  id: number;
  type: 'direct' | 'workspace';
  display_name: string;
  workspace_id: number | null;
  other_user_id: number | null;
  participant_count: number;
}

export interface ForwardTargetsPage {
  targets: ForwardTarget[];
  canStartNew: boolean;
  maxTargets: number;
  maxMessages: number;
}

function boundedLimit(value: unknown, cap: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, cap) : cap;
}

export function parseForwardTargets(response: any, sourceChatId?: number | null): ForwardTargetsPage {
  const list = Array.isArray(response?.targets) ? response.targets : [];
  const targets: ForwardTarget[] = [];
  for (const t of list) {
    const id = toPositiveId(t?.id);
    if (!id || id === sourceChatId) continue;
    if (t.type !== 'direct' && t.type !== 'workspace') continue;
    targets.push({
      id,
      type: t.type,
      display_name: String(t.display_name || 'Chat'),
      workspace_id: toPositiveId(t.workspace_id),
      other_user_id: toPositiveId(t.other_user_id),
      participant_count: Number(t.participant_count) || 0,
    });
  }
  return {
    targets,
    canStartNew: response?.can_start_new === true,
    maxTargets: boundedLimit(response?.max_targets, MAX_FORWARD_TARGETS),
    maxMessages: boundedLimit(response?.max_messages, MAX_FORWARD_MESSAGES),
  };
}

export interface ForwardDestination {
  key: string;
  kind: 'chat' | 'user' | 'workspace';
  /** Chat id, user id, or workspace id depending on kind. */
  id: number;
  chatType: 'direct' | 'workspace';
  name: string;
  subtitle?: string;
  workspaceId?: number | null;
  userId?: number | null;
}

export function destinationFromTarget(t: ForwardTarget): ForwardDestination {
  return {
    key: `chat:${t.id}`,
    kind: 'chat',
    id: t.id,
    chatType: t.type,
    name: t.display_name,
    subtitle:
      t.type === 'workspace'
        ? t.participant_count > 0
          ? `${t.participant_count} ${t.participant_count === 1 ? 'member' : 'members'}`
          : 'Workspace'
        : undefined,
    workspaceId: t.workspace_id,
    userId: t.other_user_id,
  };
}

/** People and workspaces from /search-users that have no chat in `targets` yet. */
export function newDestinationsFromSearch(
  response: any,
  targets: ForwardTarget[],
  opts: {
    currentUserId?: number | string | null;
    excludeUserId?: number | null;
    excludeWorkspaceId?: number | null;
  } = {},
): ForwardDestination[] {
  const users = new Set<number>();
  const workspaces = new Set<number>();
  for (const t of targets) {
    if (t.other_user_id) users.add(t.other_user_id);
    if (t.workspace_id) workspaces.add(t.workspace_id);
  }
  if (opts.excludeUserId) users.add(opts.excludeUserId);
  if (opts.excludeWorkspaceId) workspaces.add(opts.excludeWorkspaceId);

  const out: ForwardDestination[] = [];
  for (const u of Array.isArray(response?.users) ? response.users : []) {
    const id = toPositiveId(u?.id);
    if (!id || users.has(id) || sameUser(id, opts.currentUserId)) continue;
    users.add(id);
    out.push({
      key: `user:${id}`,
      kind: 'user',
      id,
      chatType: 'direct',
      name: getReachParticipantDisplayName(u) || 'User',
      subtitle: u.email || undefined,
      userId: id,
    });
  }
  for (const w of Array.isArray(response?.workspaces) ? response.workspaces : []) {
    const id = toPositiveId(w?.id);
    if (!id || workspaces.has(id)) continue;
    workspaces.add(id);
    out.push({
      key: `workspace:${id}`,
      kind: 'workspace',
      id,
      chatType: 'workspace',
      name: String(w.name || 'Workspace'),
      subtitle: 'Workspace',
      workspaceId: id,
    });
  }
  return out;
}

/** Who the source chat is with, so the picker does not offer it as a new destination. */
export function sourceChatExclusions(
  chat: { type?: string | null; participants?: any[] | null; workspace?: { id?: number } | null; workspace_id?: number | null } | null | undefined,
  currentUserId?: number | string | null,
): { sourceUserId: number | null; sourceWorkspaceId: number | null } {
  if (!chat) return { sourceUserId: null, sourceWorkspaceId: null };
  if (chat.type === 'workspace') {
    return { sourceUserId: null, sourceWorkspaceId: toPositiveId(chat.workspace?.id ?? chat.workspace_id) };
  }
  let sourceUserId: number | null = null;
  if (currentUserId != null) {
    for (const p of chat.participants || []) {
      const id = toPositiveId(p?.user?.id ?? p?.user_id ?? p?.id);
      if (id && !sameUser(id, currentUserId)) {
        sourceUserId = id;
        break;
      }
    }
  }
  return { sourceUserId, sourceWorkspaceId: null };
}

export function toggleDestination(
  selected: ForwardDestination[],
  dest: ForwardDestination,
  max: number = MAX_FORWARD_TARGETS,
): { selected: ForwardDestination[]; limitReached: boolean } {
  if (selected.some((d) => d.key === dest.key)) {
    return { selected: selected.filter((d) => d.key !== dest.key), limitReached: false };
  }
  if (selected.length >= max) return { selected, limitReached: true };
  return { selected: [...selected, dest], limitReached: false };
}

export function generateRequestId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  try {
    const uuid = g.crypto?.randomUUID?.();
    if (uuid && /^[A-Za-z0-9_-]{8,64}$/.test(uuid)) return uuid;
  } catch {
    /* fall through */
  }
  const rand = () => Math.random().toString(36).slice(2, 12).padEnd(10, '0');
  return `fwd-${Date.now().toString(36)}-${rand()}${rand()}`;
}

function sortedUnique(ids: number[]): number[] {
  return Array.from(new Set(ids.map(Number))).sort((a, b) => a - b);
}

export function forwardSelectionKey(sourceChatId: number, messageIds: number[], targetChatIds: number[]): string {
  return `${sourceChatId}|${sortedUnique(messageIds).join(',')}|${sortedUnique(targetChatIds).join(',')}`;
}

export function parseBlockedFiles(raw: unknown): BlockedForwardFile[] {
  if (!Array.isArray(raw)) return [];
  const out: BlockedForwardFile[] = [];
  for (const b of raw) {
    const messageId = toPositiveId(b?.message_id);
    if (!messageId) continue;
    out.push({
      message_id: messageId,
      file_id: toPositiveId(b.file_id),
      file_name: String(b.file_name || 'Attachment'),
      chat_id: toPositiveId(b.chat_id),
      reason: String(b.reason || ''),
    });
  }
  return out;
}

const BLOCKED_REASONS: Record<string, string> = {
  file_unavailable: 'This file is no longer available.',
  file_unsafe: "This file can't be shared for security reasons.",
  recipients_lack_access: "Some recipients don't have access to this file.",
  recipient_outside_company: "This file can't be shared outside your company.",
  share_blocked: 'Sharing for this file is blocked for a recipient.',
  no_share_workspace: 'There is no workspace available to share this file.',
};

export function blockedReasonText(reason: string): string {
  return BLOCKED_REASONS[reason] || "This file can't be forwarded.";
}

/** One row per file and message, even when several chats block it. */
export function uniqueBlockedFiles(blocked: BlockedForwardFile[]): BlockedForwardFile[] {
  const seen = new Set<string>();
  return blocked.filter((b) => {
    const key = `${b.message_id}:${b.file_id ?? b.file_name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function withoutBlockedMessages(messageIds: number[], blocked: BlockedForwardFile[]): number[] {
  const drop = new Set(blocked.map((b) => b.message_id));
  return messageIds.filter((id) => !drop.has(id));
}

const FORWARD_ERRORS: Record<string, string> = {
  FORWARD_ATTACHMENT_BLOCKED: "Some files can't be forwarded.",
  FORWARD_REQUEST_MISMATCH: 'Your selection changed. Please try again.',
  FORWARD_RATE_LIMITED: "You're forwarding too quickly. Please wait a moment and try again.",
  FORWARD_LIMIT_EXCEEDED: `You can forward up to ${MAX_FORWARD_MESSAGES} messages to ${MAX_FORWARD_TARGETS} chats at a time.`,
  FORWARD_INVALID_REQUEST: "These messages couldn't be forwarded. Check your selection and try again.",
  FORWARD_TARGET_UNAVAILABLE: 'One of the selected chats is no longer available.',
  NOT_IN_CHAT: "You're no longer a member of this chat.",
  FORWARD_MESSAGE_UNAVAILABLE: 'One of the selected messages is no longer available.',
  FORWARD_FAILED: "Couldn't forward your messages. Please try again.",
};

export function forwardErrorMessage(code: string | null | undefined): string {
  return (code && FORWARD_ERRORS[code]) || FORWARD_ERRORS.FORWARD_FAILED;
}

export interface ForwardSession {
  resolved: Map<string, number>;
  request: { key: string; id: string } | null;
}

export function createForwardSession(): ForwardSession {
  return { resolved: new Map(), request: null };
}

/** Same id for retries of the same selection, a new one when it changes. */
export function requestIdFor(session: ForwardSession, key: string, generate: () => string = generateRequestId): string {
  if (!session.request || session.request.key !== key) session.request = { key, id: generate() };
  return session.request.id;
}

export interface ForwardedChat {
  chatId: number;
  name: string;
  chatType: 'direct' | 'workspace';
  workspaceId: number | null;
  messages: any[];
}

export type ForwardOutcome =
  | { ok: true; replayed: boolean; chats: ForwardedChat[] }
  | { ok: false; code: string | null; error: string; blocked: BlockedForwardFile[] };

export interface ForwardApi {
  startChat: (body: { type: 'direct' | 'workspace'; user_id?: number; workspace_id?: number }) => Promise<any>;
  forward: (
    chatId: number,
    body: { message_ids: number[]; target_chat_ids: number[]; request_id: string },
  ) => Promise<any>;
}

function failure(code: string | null, error?: string, blocked: BlockedForwardFile[] = []): ForwardOutcome {
  return { ok: false, code, error: error || forwardErrorMessage(code), blocked };
}

export async function executeForward(
  api: ForwardApi,
  session: ForwardSession,
  sourceChatId: number,
  messageIds: number[],
  destinations: ForwardDestination[],
  generate: () => string = generateRequestId,
): Promise<ForwardOutcome> {
  const ids = sortedUnique(messageIds);
  if (!ids.length || !destinations.length) return failure('FORWARD_INVALID_REQUEST');
  if (ids.length > MAX_FORWARD_MESSAGES || destinations.length > MAX_FORWARD_TARGETS) {
    return failure('FORWARD_LIMIT_EXCEEDED');
  }

  const byChat = new Map<number, ForwardDestination>();
  for (const dest of destinations) {
    let chatId = dest.kind === 'chat' ? dest.id : session.resolved.get(dest.key) ?? null;
    if (!chatId) {
      const fallback = `Couldn't start a chat with ${dest.name}.`;
      try {
        const res = await api.startChat(
          dest.kind === 'user' ? { type: 'direct', user_id: dest.id } : { type: 'workspace', workspace_id: dest.id },
        );
        chatId = res?.success ? toPositiveId(res?.chat?.id) : null;
        if (!chatId) {
          return failure(errorCodeOf(res), serverErrorText({ message: res?.error || res?.message }, fallback));
        }
        session.resolved.set(dest.key, chatId);
      } catch (e) {
        return failure(errorCodeOf(e), serverErrorText(e, fallback));
      }
    }
    if (chatId === sourceChatId) return failure('FORWARD_TARGET_UNAVAILABLE', "You can't forward to the same chat.");
    if (!byChat.has(chatId)) byChat.set(chatId, dest);
  }

  const targetIds = sortedUnique(Array.from(byChat.keys()));
  const requestId = requestIdFor(session, forwardSelectionKey(sourceChatId, ids, targetIds), generate);

  try {
    const res = await api.forward(sourceChatId, {
      message_ids: ids,
      target_chat_ids: targetIds,
      request_id: requestId,
    });
    if (!res?.success) throw toSecureChatApiError(res || {}, forwardErrorMessage(null));
    session.request = null;
    const results: any[] = Array.isArray(res.results) ? res.results : [];
    const chats: ForwardedChat[] = targetIds.map((chatId) => {
      const dest = byChat.get(chatId)!;
      const result = results.find((r) => Number(r?.chat_id) === chatId);
      return {
        chatId,
        name: dest.name,
        chatType: dest.chatType,
        workspaceId: dest.workspaceId ?? null,
        messages: Array.isArray(result?.messages) ? result.messages : [],
      };
    });
    return { ok: true, replayed: res.replayed === true, chats };
  } catch (e: any) {
    const code = errorCodeOf(e);
    if (code === 'FORWARD_REQUEST_MISMATCH') session.request = null;
    const blocked =
      code === 'FORWARD_ATTACHMENT_BLOCKED'
        ? parseBlockedFiles(e?.blocked ?? e?.response?.data?.blocked ?? e?.responseData?.blocked)
        : [];
    return failure(code, undefined, blocked);
  }
}
