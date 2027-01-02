import AsyncStorage from '@react-native-async-storage/async-storage';
import { chatListScreenKey, scopedStorageKey } from '../services/userScopedCache';
import { screenCache } from './screenCache';

export const CHATS_TAB_CACHE_MS = 24 * 60 * 60 * 1000;

const hydratedUsers = new Set<string>();
const hydrateInFlight = new Map<string, Promise<void>>();
const messagesIndexWrites = new Map<string, Promise<void>>();

function enqueueMessagesIndexWrite(userId: string | number, write: () => Promise<void>): void {
  const scope = String(userId);
  const previous = messagesIndexWrites.get(scope) || Promise.resolve();
  const next = previous.then(write).catch(() => {});
  messagesIndexWrites.set(scope, next);
}

export type ChatsTabMessagesCache<T> = {
  messages: T[];
  timestamp: number;
  hasMore?: boolean;
  capabilities?: unknown;
  pagination?: unknown;
};

export type ChatsTabMessageSource = 'user' | 'llm';

export type ChatsTabMessagesCacheMeta = {
  hasMore?: boolean;
  capabilities?: unknown;
  pagination?: unknown;
  source?: ChatsTabMessageSource | null;
};

function messageIndexToken(chatId: number, source?: ChatsTabMessageSource | null): string {
  return source === 'user' || source === 'llm' ? `${source}_${chatId}` : String(chatId);
}

function parseMessageIndexToken(token: unknown): { chatId: number; source?: ChatsTabMessageSource } | null {
  if (typeof token === 'number' && Number.isFinite(token) && token > 0) {
    return { chatId: token };
  }
  if (typeof token === 'string') {
    const sourced = /^(user|llm)_(\d+)$/.exec(token);
    if (sourced) {
      return { source: sourced[1] as ChatsTabMessageSource, chatId: Number(sourced[2]) };
    }
    const chatId = Number(token);
    if (Number.isFinite(chatId) && chatId > 0) return { chatId };
  }
  return null;
}

function persistJson(key: string | null, value: unknown): void {
  if (!key) return;
  void AsyncStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), value })).catch(() => {});
}

async function readDisk<T>(key: string | null): Promise<T | null> {
  if (!key) return null;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; value?: T };
    if (!parsed || parsed.value == null) return null;
    if (parsed.savedAt && Date.now() - parsed.savedAt > CHATS_TAB_CACHE_MS) {
      void AsyncStorage.removeItem(key).catch(() => {});
      return null;
    }
    return parsed.value;
  } catch {
    return null;
  }
}

function listDiskKey(userId: string | number): string | null {
  return scopedStorageKey(userId, 'chat_list_data');
}

function messagesDiskKey(
  userId: string | number,
  chatId: number,
  source?: 'user' | 'llm' | null,
): string | null {
  const suffix = source === 'user' || source === 'llm' ? `${source}_${chatId}` : String(chatId);
  return scopedStorageKey(userId, `chats_tab_messages_${suffix}`);
}

function messagesIndexKey(userId: string | number): string | null {
  return scopedStorageKey(userId, 'chats_tab_messages_index');
}

export function persistChatsTabListCache<T>(userId: string | number | null | undefined, data: T): void {
  if (userId == null) return;
  persistJson(listDiskKey(userId), data);
}

export function invalidateChatsTabListCache(userId: string | number | null | undefined): void {
  const memoryKey = userId != null ? chatListScreenKey(userId) : null;
  if (memoryKey) screenCache.invalidate(memoryKey);
  const diskKey = userId != null ? listDiskKey(userId) : null;
  if (diskKey) void AsyncStorage.removeItem(diskKey).catch(() => {});
}

export function persistChatsTabMessagesCache<T>(
  userId: string | number | null | undefined,
  chatId: number,
  messages: T[],
  meta?: ChatsTabMessagesCacheMeta,
): void {
  if (userId == null || chatId <= 0) return;
  const source = meta?.source === 'user' || meta?.source === 'llm' ? meta.source : null;
  persistJson(messagesDiskKey(userId, chatId, source), {
    messages,
    timestamp: Date.now(),
    hasMore: meta?.hasMore,
    capabilities: meta?.capabilities,
    pagination: meta?.pagination,
  });
  const indexKey = messagesIndexKey(userId);
  const token = messageIndexToken(chatId, source);
  enqueueMessagesIndexWrite(userId, async () => {
    const raw = indexKey ? await AsyncStorage.getItem(indexKey) : null;
    const ids = raw ? (JSON.parse(raw) as Array<number | string>) : [];
    const next = [
      token,
      ...ids.filter((id) => {
        if (String(id) === token) return false;
        if (source === 'llm' && String(id) === String(chatId)) return false;
        return true;
      }),
    ].slice(0, 40);
    if (indexKey) await AsyncStorage.setItem(indexKey, JSON.stringify(next));
  });
}

export function removeChatsTabMessagesCache(
  userId: string | number | null | undefined,
  chatId: number,
  source?: ChatsTabMessageSource | null,
): void {
  if (userId == null || chatId <= 0) return;
  const keys = [messagesDiskKey(userId, chatId, source)];
  if (source === 'llm' || source == null) keys.push(messagesDiskKey(userId, chatId));
  keys.forEach((key) => {
    if (key) void AsyncStorage.removeItem(key).catch(() => {});
  });
}

export function readChatsTabListCache<T>(
  userId: string | number | null | undefined,
): T | null {
  const key = userId != null ? chatListScreenKey(userId) : null;
  if (!key) return null;
  return screenCache.get<T>(key, CHATS_TAB_CACHE_MS);
}

export async function hydrateChatsTabScreenCache(
  userId: string | number | null | undefined,
): Promise<void> {
  if (userId == null) return;
  const scope = String(userId);
  const pending = hydrateInFlight.get(scope);
  if (pending) return pending;
  if (hydratedUsers.has(scope)) return;

  const run = (async () => {
    const listKey = chatListScreenKey(userId);
    if (listKey && !screenCache.get(listKey, CHATS_TAB_CACHE_MS)) {
      const disk = await readDisk(listDiskKey(userId));
      if (disk) screenCache.set(listKey, disk);
    }
    hydratedUsers.add(scope);
  })();

  hydrateInFlight.set(scope, run);
  try {
    await run;
  } finally {
    hydrateInFlight.delete(scope);
  }
}

export async function hydrateChatsTabMessagesCache<T>(
  userId: string | number | null | undefined,
): Promise<(ChatsTabMessagesCache<T> & { chatId: number; source?: ChatsTabMessageSource })[]> {
  if (userId == null) return [];
  try {
    const indexKey = messagesIndexKey(userId);
    const raw = indexKey ? await AsyncStorage.getItem(indexKey) : null;
    const ids = raw ? (JSON.parse(raw) as Array<number | string>) : [];
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const entries: (ChatsTabMessagesCache<T> & { chatId: number; source?: ChatsTabMessageSource })[] = [];
    for (const token of ids) {
      const parsed = parseMessageIndexToken(token);
      if (!parsed) continue;
      const disk = await readDisk<ChatsTabMessagesCache<T>>(
        messagesDiskKey(userId, parsed.chatId, parsed.source),
      );
      if (disk?.messages) {
        entries.push({
          chatId: parsed.chatId,
          source: parsed.source,
          messages: disk.messages,
          timestamp: disk.timestamp || Date.now(),
          hasMore: inferredChatsTabHasMore(disk),
          capabilities: disk.capabilities,
          pagination: disk.pagination,
        });
      }
    }
    return entries;
  } catch {
    return [];
  }
}

export async function readChatsTabMessagesCache<T>(
  userId: string | number | null | undefined,
  chatId: number,
  source?: ChatsTabMessageSource | null,
): Promise<ChatsTabMessagesCache<T> | null> {
  if (userId == null || chatId <= 0) return null;
  if (source === 'user' || source === 'llm') {
    return readDisk<ChatsTabMessagesCache<T>>(messagesDiskKey(userId, chatId, source));
  }
  return readDisk(messagesDiskKey(userId, chatId));
}

export function inferredChatsTabHasMore<T>(cache: ChatsTabMessagesCache<T>): boolean {
  if (cache.hasMore != null) return !!cache.hasMore;
  if (cache.pagination && typeof cache.pagination === 'object' && 'has_more' in (cache.pagination as object)) {
    return (cache.pagination as { has_more?: boolean }).has_more === true;
  }
  return false;
}

export function historyResponseFromChatsTabCache<T>(cache: ChatsTabMessagesCache<T>): {
  success: true;
  messages: T[];
  pagination: unknown;
  capabilities?: unknown;
} {
  const hasMore = inferredChatsTabHasMore(cache);
  return {
    success: true,
    messages: cache.messages,
    pagination: cache.pagination ?? { has_more: hasMore },
    capabilities: cache.capabilities,
  };
}

export function resetChatsTabScreenCacheHydrationForTests(): void {
  hydratedUsers.clear();
  hydrateInFlight.clear();
  messagesIndexWrites.clear();
}
