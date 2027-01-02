import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiService as api } from '../services/api';
import { scopedStorageKey } from '../services/userScopedCache';
import {
  persistChatsTabMessagesCache,
  readChatsTabMessagesCache,
} from './chatsTabScreenCache';
import {
  ackSecureChatDelivered,
  chatListDeliveryTargets,
  incomingSecureChatDeliveryTarget,
  latestSecureChatMessageId,
} from './secureChatReceipts';
import {
  hydrateUserChatScreenCache,
  readUserChatMessagesCache,
  writeUserChatMessagesCache,
} from './userChatScreenCache';

type CachedChatMessage = {
  id?: number | null;
  created_at?: string | null;
  [key: string]: unknown;
};

const CATCH_UP_PAGE_SIZE = 100;
const CATCH_UP_MAX_PAGES = 10;
let catchUpInFlight: Promise<void> | null = null;
let lastCatchUpAt = 0;

export function resetSecureChatReceiveForTests(): void {
  catchUpInFlight = null;
  lastCatchUpAt = 0;
}

function cachedReceivedMessage(
  raw: any,
  userId: string | number | null | undefined,
): CachedChatMessage | null {
  const id = Number(raw?.id ?? raw?.message_id);
  if (!Number.isFinite(id) || id <= 0) return null;
  const senderId = raw?.sender_id ?? raw?.sender?.id ?? null;
  const isOwn =
    userId != null && senderId != null && Number(senderId) === Number(userId);
  return {
    ...raw,
    id,
    sender_id: senderId,
    sender: raw?.sender ?? null,
    is_own_message: isOwn,
    content: raw?.content ?? '',
    created_at: raw?.created_at ?? raw?.timestamp ?? null,
  };
}

function mergeCachedMessages(
  existing: CachedChatMessage[] | null | undefined,
  incoming: CachedChatMessage[],
): CachedChatMessage[] {
  const next = [...(existing || [])];
  const seen = new Set(
    next.map((message) => Number(message?.id)).filter((id) => Number.isFinite(id) && id > 0),
  );
  for (const message of incoming) {
    const id = Number(message?.id);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    next.push(message);
    seen.add(id);
  }
  next.sort((a, b) => {
    const timeA = new Date(a.created_at || 0).getTime();
    const timeB = new Date(b.created_at || 0).getTime();
    if (timeA !== timeB) return timeA - timeB;
    return Number(a.id || 0) - Number(b.id || 0);
  });
  return next;
}

async function persistReceivedMessageLog(
  userId: string | number | null | undefined,
  chatId: number,
  rawMessages: any[],
): Promise<void> {
  const key = scopedStorageKey(userId, `secure_chat_received_${chatId}`);
  if (!key) return;
  const incoming = rawMessages
    .map((raw) => cachedReceivedMessage(raw, userId))
    .filter((message): message is CachedChatMessage => message != null);
  if (incoming.length === 0) return;
  let existing: CachedChatMessage[] = [];
  try {
    const raw = await AsyncStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) existing = parsed;
  } catch {
    existing = [];
  }
  await AsyncStorage.setItem(key, JSON.stringify(mergeCachedMessages(existing, incoming)));
}

export async function persistReceivedSecureChatMessages(
  userId: string | number | null | undefined,
  chatId: number,
  rawMessages: any[],
  opts?: { replace?: boolean; hasMore?: boolean; capabilities?: unknown; pagination?: unknown },
): Promise<void> {
  if (userId == null || chatId <= 0) return;
  const incoming = rawMessages
    .map((raw) => cachedReceivedMessage(raw, userId))
    .filter((message): message is CachedChatMessage => message != null);
  if (incoming.length === 0) return;

  await hydrateUserChatScreenCache(userId);
  const userChatCache = readUserChatMessagesCache<CachedChatMessage>(userId, chatId);
  if (opts?.replace || userChatCache?.messages?.length) {
    writeUserChatMessagesCache(
      userId,
      chatId,
      mergeCachedMessages(userChatCache?.messages, incoming),
      {
        hasMore: opts?.hasMore ?? userChatCache?.hasMore,
        capabilities: opts?.capabilities ?? userChatCache?.capabilities,
        pagination: opts?.pagination ?? userChatCache?.pagination,
      },
    );
  }

  const chatsTabCache = await readChatsTabMessagesCache<CachedChatMessage>(userId, chatId, 'user');
  if (opts?.replace || chatsTabCache?.messages?.length) {
    persistChatsTabMessagesCache(
      userId,
      chatId,
      mergeCachedMessages(chatsTabCache?.messages, incoming),
      {
        hasMore: opts?.hasMore ?? chatsTabCache?.hasMore,
        capabilities: opts?.capabilities ?? chatsTabCache?.capabilities,
        pagination: opts?.pagination ?? chatsTabCache?.pagination,
        source: 'user',
      },
    );
  }
}

/** Persist a live payload, then ACK delivery. Opening the chat is not required. */
export async function receiveSecureChatMessage(
  userId: string | number | null | undefined,
  payload: unknown,
): Promise<void> {
  const target = incomingSecureChatDeliveryTarget(payload as any, userId);
  if (!target) return;
  const message = (payload as any)?.message ?? payload;
  try {
    await persistReceivedMessageLog(userId, target.chatId, [message]);
  } catch {
    return;
  }
  try {
    await persistReceivedSecureChatMessages(userId, target.chatId, [message]);
  } catch {
    /* UI cache merge is optional once the receive log is stored */
  }
  await ackSecureChatDelivered(target.chatId, target.messageId);
}

export async function ackSecureChatListDeliveries(
  userId: string | number | null | undefined,
  chats: any[] | null | undefined,
): Promise<void> {
  for (const target of chatListDeliveryTargets(chats)) {
    const latest = chats?.find((chat) => Number(chat?.id) === target.chatId)?.latest_message;
    if (latest) {
      try {
        await persistReceivedMessageLog(userId, target.chatId, [latest]);
      } catch {
        continue;
      }
      try {
        await persistReceivedSecureChatMessages(userId, target.chatId, [latest]);
      } catch {
        /* UI cache merge is optional once the receive log is stored */
      }
    }
    await ackSecureChatDelivered(target.chatId, target.messageId);
  }
}

/** Fetch a chat after a push or reconnect, persist it, then ACK delivery. Does not mark read. */
export async function fetchChatAndAckDelivery(
  userId: string | number | null | undefined,
  chatId: number,
): Promise<void> {
  if (userId == null || chatId <= 0) return;
  try {
    const response = await api.getChatMessages(chatId, { quiet: true });
    const messages = Array.isArray((response as any)?.messages) ? (response as any).messages : [];
    if (messages.length === 0) return;
    await persistReceivedMessageLog(userId, chatId, messages);
    await persistReceivedSecureChatMessages(userId, chatId, messages, {
      replace: true,
      hasMore: !!(response as any)?.pagination?.has_more,
      capabilities: (response as any)?.capabilities,
      pagination: (response as any)?.pagination,
    });
    const throughId = latestSecureChatMessageId(messages);
    if (throughId) await ackSecureChatDelivered(chatId, throughId);
  } catch {
    /* offline or unauthorized: leave the message as Sent */
  }
}

async function pageSecureChats(archived: boolean): Promise<any[]> {
  const chats: any[] = [];
  let offset = 0;
  for (let page = 0; page < CATCH_UP_MAX_PAGES; page++) {
    const response = await api.getChats(CATCH_UP_PAGE_SIZE, offset, archived);
    const rows = Array.isArray((response as any)?.chats) ? (response as any).chats : [];
    chats.push(...rows);
    if (!(response as any)?.pagination?.has_more || rows.length === 0) break;
    offset += CATCH_UP_PAGE_SIZE;
  }
  return chats;
}

/**
 * Catch up after launch, reconnect, or returning to the foreground.
 * A push notification alone does not call this; the device must fetch the messages.
 */
export async function syncSecureChatDelivery(
  userId: string | number | null | undefined,
): Promise<void> {
  if (userId == null) return;
  if (catchUpInFlight) return catchUpInFlight;
  if (Date.now() - lastCatchUpAt < 2000) return;
  catchUpInFlight = (async () => {
    try {
      const chats = [...(await pageSecureChats(false)), ...(await pageSecureChats(true))];
      await ackSecureChatListDeliveries(userId, chats);
      for (const chat of chats) {
        if (Number(chat?.unread_count || 0) <= 0) continue;
        const chatId = Number(chat?.id);
        if (chatId > 0) await fetchChatAndAckDelivery(userId, chatId);
      }
      lastCatchUpAt = Date.now();
    } catch {
      /* stay Sent until a later successful sync */
    } finally {
      catchUpInFlight = null;
    }
  })();
  return catchUpInFlight;
}
