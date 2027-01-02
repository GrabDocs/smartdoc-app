import AsyncStorage from '@react-native-async-storage/async-storage';
import { screenCache } from '../screenCache';
import {
  historyResponseFromMessagesCache,
  hydrateUserChatScreenCache,
  invalidateUserChatMessagesCache,
  invalidateUserMessagesListCache,
  readUserChatMessagesCache,
  readUserMessagesListCache,
  resetUserChatScreenCacheHydrationForTests,
  userChatMessagesCacheKey,
  userMessagesListCacheKey,
  writeUserChatMessagesCache,
  writeUserMessagesListCache,
} from '../userChatScreenCache';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    setItem: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    getItem: jest.fn(async (key: string) => store.get(key) ?? null),
    removeItem: jest.fn(async (key: string) => {
      store.delete(key);
    }),
    __store: store,
  };
});

describe('user chat screen cache', () => {
  beforeEach(() => {
    screenCache.clear();
    resetUserChatScreenCacheHydrationForTests();
    (AsyncStorage as any).__store?.clear?.();
    const store = (AsyncStorage as any).__store as Map<string, string>;
    (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) => store.get(key) ?? null);
  });

  it('scopes list and message keys to the signed-in user', () => {
    expect(userMessagesListCacheKey(7, 'active')).toBe('user_messages_list_active_u7');
    expect(userMessagesListCacheKey(7, 'archived')).toBe('user_messages_list_archived_u7');
    expect(userChatMessagesCacheKey(7, 42)).toBe('user_chat_messages_42_u7');
    expect(userMessagesListCacheKey(null, 'active')).toBeNull();
    expect(userChatMessagesCacheKey(7, 0)).toBeNull();
  });

  it('returns cached conversation lists immediately', () => {
    writeUserMessagesListCache(7, 'active', {
      chats: [{ id: 1, title: 'Jane' }],
      hasMore: true,
      offset: 20,
    });
    expect(readUserMessagesListCache<{ id: number; title: string }>(7, 'active')).toEqual({
      chats: [{ id: 1, title: 'Jane' }],
      hasMore: true,
      offset: 20,
    });
    expect(readUserMessagesListCache(8, 'active')).toBeNull();
  });

  it('returns cached messages and paging metadata for a chat', () => {
    writeUserChatMessagesCache(7, 42, [{ id: 9, content: 'Hello' }], {
      hasMore: true,
      capabilities: { supported: true },
      pagination: { has_more: true },
    });
    expect(readUserChatMessagesCache<{ id: number; content: string }>(7, 42)).toEqual({
      messages: [{ id: 9, content: 'Hello' }],
      hasMore: true,
      capabilities: { supported: true },
      pagination: { has_more: true },
    });
    expect(historyResponseFromMessagesCache(readUserChatMessagesCache(7, 42)!)).toMatchObject({
      success: true,
      pagination: { has_more: true },
    });
    invalidateUserChatMessagesCache(7, 42);
    expect(readUserChatMessagesCache(7, 42)).toBeNull();
  });

  it('hydrates list and message caches from disk after memory is cleared', async () => {
    writeUserMessagesListCache(7, 'active', {
      chats: [{ id: 1, title: 'Jane' }],
      hasMore: false,
      offset: 20,
    });
    writeUserChatMessagesCache(7, 42, [{ id: 9, content: 'Hello' }], { hasMore: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    screenCache.clear();
    resetUserChatScreenCacheHydrationForTests();
    await hydrateUserChatScreenCache(7);
    expect(readUserMessagesListCache(7, 'active')?.chats).toEqual([{ id: 1, title: 'Jane' }]);
    expect(readUserChatMessagesCache(7, 42)?.messages).toEqual([{ id: 9, content: 'Hello' }]);
  });

  it('waits for an in-flight disk hydrate instead of treating it as done', async () => {
    writeUserMessagesListCache(7, 'active', {
      chats: [{ id: 1, title: 'Jane' }],
      hasMore: false,
      offset: 20,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    screenCache.clear();
    resetUserChatScreenCacheHydrationForTests();
    const store = (AsyncStorage as any).__store as Map<string, string>;
    (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return store.get(key) ?? null;
    });
    const first = hydrateUserChatScreenCache(7);
    expect(readUserMessagesListCache(7, 'active')).toBeNull();
    const second = hydrateUserChatScreenCache(7);
    await Promise.all([first, second]);
    expect(readUserMessagesListCache(7, 'active')?.chats).toEqual([{ id: 1, title: 'Jane' }]);
  });

  it('drops the secure messaging list cache after a ChatGD user chat is created', () => {
    writeUserMessagesListCache(7, 'active', {
      chats: [{ id: 1, title: 'Jane' }],
      hasMore: false,
      offset: 20,
    });
    invalidateUserMessagesListCache(7);
    expect(readUserMessagesListCache(7, 'active')).toBeNull();
  });
});
