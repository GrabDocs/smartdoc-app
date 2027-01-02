export type SecureChatReceiptStatus = 'sent' | 'delivered' | 'read';

export type SecureChatReceiptCounts = { read: number; delivered: number; total: number };

interface SecureChatRow {
  id: number;
  is_own_message?: boolean;
  receipt_status?: SecureChatReceiptStatus | null;
  receipt_counts?: SecureChatReceiptCounts | null;
}

/** "Seen by N" while only some members of a group have read the message. */
export function secureChatSeenByLabel(row: {
  receipt_status?: SecureChatReceiptStatus | null;
  receipt_counts?: SecureChatReceiptCounts | null;
}): string | null {
  const counts = row.receipt_counts;
  if (!counts || counts.total <= 1 || counts.read <= 0 || row.receipt_status === 'read') return null;
  return `Seen by ${counts.read}`;
}

const RECEIPT_RANK: Record<SecureChatReceiptStatus, number> = { sent: 1, delivered: 2, read: 3 };

export function isSecureChatType(type: string | null | undefined): boolean {
  return type === 'user_direct' || type === 'workspace';
}

/** UserChat rows only. ChatGD histories can share a numeric id and must stay separate. */
export function isSecureUserChat(
  chat: { type?: string | null; source?: string | null } | null | undefined,
): boolean {
  if (!chat || chat.source === 'llm') return false;
  return isSecureChatType(chat.type);
}

/** Composite list/storage key so ChatGD history N and UserChat N never collide. */
export function chatListKey(chat: { id: number; type?: string | null; source?: string | null }): string {
  return `${isSecureUserChat(chat) || chat.source === 'user' ? 'user' : 'ai'}_${chat.id}`;
}

function looksLikeChatGDAssistant(
  chat: { participants?: Array<{ email?: string | null; username?: string | null }> | null } | null | undefined,
): boolean {
  return Array.isArray(chat?.participants) && chat.participants.some(
    (participant) => participant?.email === 'ai@grabdocs.com' || participant?.username === 'ChatGD Assistant',
  );
}

/** Old ChatGD cache rows could omit source or be typed as user chats; keep those as ChatGD histories. */
export function sanitizeCachedChatIdentity<T extends {
  type?: string | null;
  source?: string | null;
  participants?: Array<{ email?: string | null; username?: string | null }> | null;
}>(chat: T): T {
  if (!chat) return chat;
  const chatGDType =
    chat.type === 'ai_assistant' ||
    chat.type === 'document_focused' ||
    chat.type === 'bookmark_focused';
  const treatAsChatGD =
    chat.source === 'llm' ||
    (chat.source !== 'user' && (chatGDType || looksLikeChatGDAssistant(chat)));
  if (treatAsChatGD) {
    const next = { ...chat, source: 'llm' as const };
    if (next.type === 'user_direct' || next.type === 'workspace') {
      return { ...next, type: 'ai_assistant' };
    }
    return next;
  }
  if (!chat.source && isSecureChatType(chat.type)) {
    return { ...chat, source: 'user' as const };
  }
  return chat;
}

export function favoriteKeyForChat(chat: { id: number; type?: string | null; source?: string | null }): string {
  return chatListKey(chat);
}

export function parseStoredFavoriteKeys(stored: unknown): string[] {
  if (!Array.isArray(stored)) return [];
  const keys: string[] = [];
  stored.forEach((entry) => {
    if (typeof entry === 'string') {
      if (/^(ai|user|legacy)_\d+$/.test(entry)) keys.push(entry);
      else if (/^\d+$/.test(entry)) keys.push(`legacy_${entry}`);
      return;
    }
    if (typeof entry === 'number' && Number.isFinite(entry)) keys.push(`legacy_${entry}`);
  });
  return keys;
}

export type FavoriteCatalogState = {
  historyCatalogComplete?: boolean;
  userCatalogComplete?: boolean;
  confirmedMissingHistoryIds?: Iterable<number>;
  confirmedMissingUserChatIds?: Iterable<number>;
  userChatFavoriteIds?: Iterable<number>;
};

function catalogIdSet(ids?: Iterable<number>): Set<number> {
  return new Set([...(ids || [])].map((id) => Number(id)).filter((id) => Number.isFinite(id)));
}

function leftoverCounterpartConfirmedMissing(
  chat: { id: number; type?: string | null; source?: string | null },
  catalogs?: FavoriteCatalogState,
): boolean {
  const id = Number(chat.id);
  const chatIsUser = isSecureUserChat(chat) || chat.source === 'user';
  return chatIsUser
    ? catalogIdSet(catalogs?.confirmedMissingHistoryIds).has(id)
    : catalogIdSet(catalogs?.confirmedMissingUserChatIds).has(id);
}

export function isFavoriteChat(
  chat: { id: number; type?: string | null; source?: string | null; is_favorite?: boolean | null },
  favorites: Set<string>,
  loadedChats?: Array<{ id: number; type?: string | null; source?: string | null; is_favorite?: boolean | null }>,
  catalogs?: FavoriteCatalogState,
): boolean {
  if (favorites.has(chatListKey(chat)) || chat.is_favorite === true) return true;
  if (!favorites.has(`legacy_${chat.id}`) || !loadedChats?.length) return false;
  const matches = loadedChats.filter((row) => Number(row.id) === Number(chat.id));
  if (matches.some((row) => row.is_favorite === true)) {
    return matches.some(
      (row) => row.is_favorite === true && chatListKey(row) === chatListKey(chat),
    );
  }
  // A leftover numeric id that matches both chats stars only the owner that
  // migration will keep, so the favorite stays visible without starring both.
  if (matches.length > 1) {
    const ownerIsUser = catalogIdSet(catalogs?.userChatFavoriteIds).has(Number(chat.id));
    const chatIsUser = isSecureUserChat(chat) || chat.source === 'user';
    return ownerIsUser ? chatIsUser : !chatIsUser;
  }
  if (matches.length !== 1 || chatListKey(matches[0]) !== chatListKey(chat)) return false;
  if (leftoverCounterpartConfirmedMissing(chat, catalogs)) return true;
  const chatIsUser = isSecureUserChat(chat) || chat.source === 'user';
  return chatIsUser ? catalogs?.historyCatalogComplete === true : catalogs?.userCatalogComplete === true;
}

export function shouldPreserveLocalChatType(
  localChat: { type?: string | null; source?: string | null } | null | undefined,
  incomingChat: { type?: string | null; source?: string | null } | null | undefined,
): boolean {
  if (!localChat || !incomingChat) return false;
  if (localChat.type === 'document_focused' || localChat.type === 'bookmark_focused') {
    return incomingChat.source !== 'user';
  }
  if (localChat.type === 'user_direct' || localChat.type === 'workspace') {
    return isSecureUserChat(localChat) && isSecureUserChat(incomingChat);
  }
  return false;
}

export type PersistedChatContextLike = {
  source?: string | null;
  type?: string | null;
  document_context?: unknown;
  bookmark_context?: unknown;
  workspace?: unknown;
  participants?: Array<{ email?: string | null; username?: string | null }> | null;
};

export function isChatGDPersistedContext(context: PersistedChatContextLike | null | undefined): boolean {
  if (!context) return false;
  return (
    context.source === 'llm' ||
    context.type === 'ai_assistant' ||
    context.type === 'document_focused' ||
    context.type === 'bookmark_focused' ||
    !!context.document_context ||
    !!context.bookmark_context ||
    looksLikeChatGDAssistant(context)
  );
}

function isUserPersistedContext(context: PersistedChatContextLike | null | undefined): boolean {
  if (!context || isChatGDPersistedContext(context)) return false;
  return (
    context.source === 'user' ||
    context.type === 'user_direct' ||
    context.type === 'workspace' ||
    !!context.workspace
  );
}

/** Rewrite old numeric context keys so ChatGD N and UserChat N stay separate. */
export function resolvePersistedChatContextKey(
  rawKey: string | number,
  context: PersistedChatContextLike | null | undefined,
): string {
  const key = String(rawKey);
  const composite = /^(ai|user)_(-?\d+)$/.exec(key);
  if (composite) {
    if (composite[1] === 'user' && isChatGDPersistedContext(context)) {
      return `ai_${composite[2]}`;
    }
    return key;
  }
  if (isChatGDPersistedContext(context)) return `ai_${key}`;
  if (isUserPersistedContext(context)) return `user_${key}`;
  return key;
}

export function migrateLegacyFavoriteKeys(
  favorites: Iterable<string>,
  chats: Array<{ id: number; type?: string | null; source?: string | null; is_favorite?: boolean | null }>,
  opts?: {
    dropUnresolvedLegacy?: boolean;
    catalogsComplete?: boolean;
    historyCatalogComplete?: boolean;
    userCatalogComplete?: boolean;
    serverHistoryFavoriteIds?: Iterable<number>;
    serverChatFavoriteIds?: Iterable<number>;
    userChatFavoriteIds?: Iterable<number>;
    confirmedMissingHistoryIds?: Iterable<number>;
    confirmedMissingUserChatIds?: Iterable<number>;
    unflaggedCollisionReady?: boolean;
  },
): Set<string> {
  const source = new Set(favorites);
  const next = new Set<string>();
  const presence = new Map<number, { ai: boolean; user: boolean }>();
  const historyCatalogComplete = opts?.historyCatalogComplete ?? opts?.catalogsComplete ?? true;
  const userCatalogComplete = opts?.userCatalogComplete ?? opts?.catalogsComplete ?? true;
  const confirmedMissingHistoryIds = catalogIdSet(opts?.confirmedMissingHistoryIds);
  const confirmedMissingUserChatIds = catalogIdSet(opts?.confirmedMissingUserChatIds);
  const userChatFavoriteIds = catalogIdSet(opts?.userChatFavoriteIds);
  const serverHistoryFavoriteIds = new Set(
    [...(opts?.serverHistoryFavoriteIds || [])].map((id) => Number(id)).filter((id) => Number.isFinite(id)),
  );
  const serverChatFavoriteIds = new Set(
    [...(opts?.serverChatFavoriteIds || [])].map((id) => Number(id)).filter((id) => Number.isFinite(id)),
  );
  chats.forEach((chat) => {
    const id = Number(chat.id);
    const row = presence.get(id) || { ai: false, user: false };
    const chatIsUser = isSecureUserChat(chat) || chat.source === 'user';
    if (chatIsUser) row.user = true;
    else row.ai = true;
    presence.set(id, row);
    if (chat.is_favorite === true) {
      if (chatIsUser) serverChatFavoriteIds.add(id);
      else serverHistoryFavoriteIds.add(id);
    }
  });
  source.forEach((key) => {
    const legacy = /^legacy_(\d+)$/.exec(key);
    if (!legacy) {
      next.add(key);
      return;
    }
    const id = Number(legacy[1]);
    const row = presence.get(id);
    const serverResolved = serverHistoryFavoriteIds.has(id) || serverChatFavoriteIds.has(id);
    if (serverResolved) {
      if (serverHistoryFavoriteIds.has(id)) next.add(`ai_${id}`);
      if (serverChatFavoriteIds.has(id)) next.add(`user_${id}`);
      return;
    }
    if (!row) {
      if (!opts?.dropUnresolvedLegacy || !historyCatalogComplete || !userCatalogComplete) next.add(key);
      return;
    }
    if (row.ai && row.user) {
      const collisionReady = opts?.unflaggedCollisionReady ?? (historyCatalogComplete && userCatalogComplete);
      if (!collisionReady) {
        next.add(key);
        return;
      }
      // Both chats exist and neither is flagged. Keep one owner so a leftover
      // numeric favorite does not star ChatGD N and UserChat N together.
      if (userChatFavoriteIds.has(id)) next.add(`user_${id}`);
      else next.add(`ai_${id}`);
      return;
    }
    if (row.ai && (userCatalogComplete || confirmedMissingUserChatIds.has(id))) {
      next.add(`ai_${id}`);
      return;
    }
    if (row.user && (historyCatalogComplete || confirmedMissingHistoryIds.has(id))) {
      next.add(`user_${id}`);
      return;
    }
    next.add(key);
  });
  if (opts?.dropUnresolvedLegacy && historyCatalogComplete && userCatalogComplete) {
    [...next].forEach((key) => {
      const legacy = /^legacy_(\d+)$/.exec(key);
      if (!legacy) return;
      next.delete(key);
    });
  }
  return next;
}

export function normalizeSecureChatReceipt(status: unknown): SecureChatReceiptStatus {
  return status === 'delivered' || status === 'read' ? status : 'sent';
}

/** Receipts only move forward, so a late response cannot turn "Read" back into "Sent". */
export function furthestSecureChatReceipt(
  a: SecureChatReceiptStatus | null | undefined,
  b: SecureChatReceiptStatus | null | undefined,
): SecureChatReceiptStatus | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return RECEIPT_RANK[b] > RECEIPT_RANK[a] ? b : a;
}

export function secureChatStatusLabel(row: {
  is_sending?: boolean;
  receipt_status?: SecureChatReceiptStatus | null;
}): string | null {
  if (row.is_sending) return 'Sending…';
  switch (row.receipt_status) {
    case 'sent':
      return 'Sent';
    case 'delivered':
      return 'Delivered';
    case 'read':
      return 'Read';
    default:
      return null;
  }
}

/**
 * Add a message the server confirmed. Only the server id identifies a duplicate,
 * so sending the same text twice still shows both messages.
 */
export function upsertSentSecureMessage<T extends SecureChatRow>(messages: T[], sent: T): T[] {
  const index = messages.findIndex((m) => Number(m.id) === Number(sent.id));
  if (index === -1) return [...messages, sent];
  const next = [...messages];
  next[index] = {
    ...messages[index],
    ...sent,
    is_own_message: true,
    receipt_status: furthestSecureChatReceipt(messages[index].receipt_status, sent.receipt_status),
  };
  return next;
}

/** Keep messages confirmed while a reload was in flight; that response may predate them. */
export function keepRecentlySentSecureMessages<T extends SecureChatRow>(loaded: T[], sent: T[]): T[] {
  if (!sent.length) return loaded;
  const ids = new Set(loaded.map((m) => Number(m.id)));
  const missing = sent.filter((m) => !ids.has(Number(m.id)));
  return missing.length ? [...loaded, ...missing] : loaded;
}

export function applySecureChatReceipts<T extends SecureChatRow>(
  messages: T[],
  fresh: { id: number; receipt_status?: string | null; receipt_counts?: SecureChatReceiptCounts | null }[],
): T[] {
  const byId = new Map<number, SecureChatReceiptStatus>();
  const countsById = new Map<number, SecureChatReceiptCounts>();
  for (const m of fresh) {
    if (m?.receipt_status) byId.set(Number(m.id), normalizeSecureChatReceipt(m.receipt_status));
    if (m?.receipt_counts) countsById.set(Number(m.id), m.receipt_counts);
  }
  let changed = false;
  const next = messages.map((m) => {
    const status = byId.get(Number(m.id));
    if (!status || !m.is_own_message) return m;
    const merged = furthestSecureChatReceipt(m.receipt_status, status);
    const counts = countsById.get(Number(m.id));
    const prev = m.receipt_counts;
    const countsChanged =
      !!counts &&
      (!prev || counts.read !== prev.read || counts.delivered !== prev.delivered || counts.total !== prev.total);
    if (merged === m.receipt_status && !countsChanged) return m;
    changed = true;
    return { ...m, receipt_status: merged, ...(countsChanged ? { receipt_counts: counts } : {}) };
  });
  return changed ? next : messages;
}

/** Chat-list preview. A message with only files has empty content. */
export function secureChatPreview(message: any): string {
  if (!message) return '';
  if (message.is_deleted) return 'Deleted';
  const content = typeof message.content === 'string' ? message.content : '';
  if (content.trim()) return content;
  const raw = [message.metadata?.attachments, message.attachments].find((list) => Array.isArray(list) && list.length);
  const attachments = raw ? raw.filter(Boolean) : [];
  if (attachments.length) {
    const name = String(attachments[0].name || attachments[0].filename || 'Attachment');
    return attachments.length > 1 ? `📎 ${name} +${attachments.length - 1}` : `📎 ${name}`;
  }
  return message.message_type === 'file' ? '📎 Attachment' : content;
}

/** Put a failed message back in the composer ahead of anything typed meanwhile. */
export function restoreFailedSecureDraft(failed: string, current: string): string {
  return current.trim() ? `${failed}\n${current}` : failed;
}
