import AsyncStorage from '@react-native-async-storage/async-storage';
import { scopedScreenKey, scopedStorageKey } from '../services/userScopedCache';
import { screenCache } from './screenCache';

/** Survives Messages screen unmounts and app restarts. */
export const USER_CHAT_LIST_CACHE_MS = 24 * 60 * 60 * 1000;
export const USER_CHAT_MESSAGES_CACHE_MS = 24 * 60 * 60 * 1000;

export type UserMessagesListMode = 'active' | 'archived';

export type UserMessagesListCache<T> = {
  chats: T[];
  hasMore: boolean;
  offset: number;
};

export type UserChatMessagesCache<T> = {
  messages: T[];
  hasMore: boolean;
  capabilities?: unknown;
  pagination?: unknown;
};

const memoryHydratedUsers = new Set<string>();
const hydrateInFlight = new Map<string, Promise<void>>();

export function userMessagesListCacheKey(
  userId: string | number | null | undefined,
  mode: UserMessagesListMode,
): string | null {
  return scopedScreenKey(userId, `user_messages_list_${mode}`);
}

export function userChatMessagesCacheKey(
  userId: string | number | null | undefined,
  chatId: number,
): string | null {
  if (!Number.isFinite(chatId) || chatId <= 0) return null;
  return scopedScreenKey(userId, `user_chat_messages_${chatId}`);
}

function listDiskKey(userId: string | number, mode: UserMessagesListMode): string | null {
  return scopedStorageKey(userId, `user_messages_list_${mode}`);
}

function messagesDiskKey(userId: string | number, chatId: number): string | null {
  return scopedStorageKey(userId, `user_chat_messages_${chatId}`);
}

function messagesIndexDiskKey(userId: string | number): string | null {
  return scopedStorageKey(userId, 'user_chat_messages_index');
}

function persistJson(key: string | null, value: unknown): void {
  if (!key) return;
  void AsyncStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), value })).catch(() => {});
}

async function readDisk<T>(key: string | null, ttlMs: number): Promise<T | null> {
  if (!key) return null;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; value?: T };
    if (!parsed || parsed.value == null) return null;
    if (parsed.savedAt && Date.now() - parsed.savedAt > ttlMs) {
      void AsyncStorage.removeItem(key).catch(() => {});
      return null;
    }
    return parsed.value;
  } catch {
    return null;
  }
}

function normalizeMessagesCache<T>(raw: unknown): UserChatMessagesCache<T> | null {
  if (Array.isArray(raw)) {
    return { messages: raw as T[], hasMore: false };
  }
  if (raw && typeof raw === 'object' && Array.isArray((raw as UserChatMessagesCache<T>).messages)) {
    const value = raw as UserChatMessagesCache<T>;
    return {
      messages: value.messages,
      hasMore: !!value.hasMore,
      capabilities: value.capabilities,
      pagination: value.pagination,
    };
  }
  return null;
}

export function historyResponseFromMessagesCache<T>(cache: UserChatMessagesCache<T>): {
  success: true;
  messages: T[];
  pagination: unknown;
  capabilities?: unknown;
} {
  return {
    success: true,
    messages: cache.messages,
    pagination: cache.pagination ?? { has_more: cache.hasMore },
    capabilities: cache.capabilities,
  };
}

export function readUserMessagesListCache<T>(
  userId: string | number | null | undefined,
  mode: UserMessagesListMode,
): UserMessagesListCache<T> | null {
  const key = userMessagesListCacheKey(userId, mode);
  if (!key) return null;
  return screenCache.get<UserMessagesListCache<T>>(key, USER_CHAT_LIST_CACHE_MS);
}

export function writeUserMessagesListCache<T>(
  userId: string | number | null | undefined,
  mode: UserMessagesListMode,
  data: UserMessagesListCache<T>,
): void {
  const key = userMessagesListCacheKey(userId, mode);
  if (!key || userId == null) return;
  screenCache.set(key, data);
  persistJson(listDiskKey(userId, mode), data);
}

export function readUserChatMessagesCache<T>(
  userId: string | number | null | undefined,
  chatId: number,
): UserChatMessagesCache<T> | null {
  const key = userChatMessagesCacheKey(userId, chatId);
  if (!key) return null;
  return normalizeMessagesCache<T>(screenCache.get<unknown>(key, USER_CHAT_MESSAGES_CACHE_MS));
}

export function writeUserChatMessagesCache<T>(
  userId: string | number | null | undefined,
  chatId: number,
  messages: T[],
  meta?: { hasMore?: boolean; capabilities?: unknown; pagination?: unknown },
): void {
  const key = userChatMessagesCacheKey(userId, chatId);
  if (!key || userId == null) return;
  const prev = readUserChatMessagesCache<T>(userId, chatId);
  const next: UserChatMessagesCache<T> = {
    messages,
    hasMore: meta?.hasMore ?? prev?.hasMore ?? false,
    capabilities: meta?.capabilities ?? prev?.capabilities,
    pagination: meta?.pagination ?? prev?.pagination,
  };
  screenCache.set(key, next);
  persistJson(messagesDiskKey(userId, chatId), next);
  rememberCachedChatId(userId, chatId);
}

function rememberCachedChatId(userId: string | number, chatId: number): void {
  const memoryKey = scopedScreenKey(userId, 'user_chat_messages_index');
  const prev = memoryKey ? screenCache.get<number[]>(memoryKey, USER_CHAT_MESSAGES_CACHE_MS) || [] : [];
  const next = [chatId, ...prev.filter((id) => id !== chatId)].slice(0, 40);
  if (memoryKey) screenCache.set(memoryKey, next);
  persistJson(messagesIndexDiskKey(userId), next);
}

export function invalidateUserMessagesListCache(
  userId: string | number | null | undefined,
): void {
  if (userId == null) return;
  (['active', 'archived'] as UserMessagesListMode[]).forEach((mode) => {
    const key = userMessagesListCacheKey(userId, mode);
    if (key) screenCache.invalidate(key);
    const diskKey = listDiskKey(userId, mode);
    if (diskKey) void AsyncStorage.removeItem(diskKey).catch(() => {});
  });
}

export function invalidateUserChatMessagesCache(
  userId: string | number | null | undefined,
  chatId: number,
): void {
  const key = userChatMessagesCacheKey(userId, chatId);
  if (!key) return;
  screenCache.invalidate(key);
  if (userId != null) {
    const diskKey = messagesDiskKey(userId, chatId);
    if (diskKey) void AsyncStorage.removeItem(diskKey).catch(() => {});
  }
}

export async function hydrateUserChatScreenCache(
  userId: string | number | null | undefined,
): Promise<void> {
  if (userId == null) return;
  const scope = String(userId);
  const pending = hydrateInFlight.get(scope);
  if (pending) return pending;
  if (memoryHydratedUsers.has(scope)) return;

  const run = (async () => {
    for (const mode of ['active', 'archived'] as UserMessagesListMode[]) {
      const memoryKey = userMessagesListCacheKey(userId, mode);
      if (memoryKey && !screenCache.get(memoryKey, USER_CHAT_LIST_CACHE_MS)) {
        const disk = await readDisk<UserMessagesListCache<unknown>>(listDiskKey(userId, mode), USER_CHAT_LIST_CACHE_MS);
        if (disk) screenCache.set(memoryKey, disk);
      }
    }

    const indexMemoryKey = scopedScreenKey(userId, 'user_chat_messages_index');
    const memoryIndex = indexMemoryKey ? screenCache.get<number[]>(indexMemoryKey, USER_CHAT_MESSAGES_CACHE_MS) : null;
    const index = memoryIndex || (await readDisk<number[]>(messagesIndexDiskKey(userId), USER_CHAT_MESSAGES_CACHE_MS));
    const ids = Array.isArray(index) ? index : [];
    if (indexMemoryKey && ids.length) screenCache.set(indexMemoryKey, ids);
    for (const chatId of ids) {
      const memoryKey = userChatMessagesCacheKey(userId, chatId);
      if (!memoryKey || screenCache.get(memoryKey, USER_CHAT_MESSAGES_CACHE_MS)) continue;
      const disk = await readDisk<unknown>(messagesDiskKey(userId, chatId), USER_CHAT_MESSAGES_CACHE_MS);
      const normalized = normalizeMessagesCache(disk);
      if (normalized) screenCache.set(memoryKey, normalized);
    }
    memoryHydratedUsers.add(scope);
  })();

  hydrateInFlight.set(scope, run);
  try {
    await run;
  } finally {
    hydrateInFlight.delete(scope);
  }
}

export function resetUserChatScreenCacheHydrationForTests(): void {
  memoryHydratedUsers.clear();
  hydrateInFlight.clear();
}
