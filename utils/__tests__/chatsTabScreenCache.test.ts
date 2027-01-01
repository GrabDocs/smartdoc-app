import AsyncStorage from '@react-native-async-storage/async-storage';
import { chatListScreenKey } from '../../services/userScopedCache';
import { screenCache } from '../screenCache';
import {
  hydrateChatsTabMessagesCache,
  hydrateChatsTabScreenCache,
  persistChatsTabListCache,
  historyResponseFromChatsTabCache,
  inferredChatsTabHasMore,
  persistChatsTabMessagesCache,
  readChatsTabMessagesCache,
  resetChatsTabScreenCacheHydrationForTests,
} from '../chatsTabScreenCache';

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

describe('chats tab screen cache', () => {
  beforeEach(() => {
    screenCache.clear();
    resetChatsTabScreenCacheHydrationForTests();
    (AsyncStorage as any).__store?.clear?.();
    const store = (AsyncStorage as any).__store as Map<string, string>;
    (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) => store.get(key) ?? null);
  });

  it('hydrates the chat list from disk after memory is cleared', async () => {
    persistChatsTabListCache(7, { histories: [], userChats: [{ id: 3 }] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    screenCache.clear();
    resetChatsTabScreenCacheHydrationForTests();
    await hydrateChatsTabScreenCache(7);
    const key = chatListScreenKey(7);
    expect(key).toBeTruthy();
    expect(screenCache.get(key!, 60_000)).toEqual({ histories: [], userChats: [{ id: 3 }] });
  });

  it('reads persisted messages for a chat', async () => {
    persistChatsTabMessagesCache(7, 11, [{ id: 1, content: 'Hi' }], {
      hasMore: true,
      capabilities: { supported: true },
      pagination: { has_more: true },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const cached = await readChatsTabMessagesCache(7, 11);
    expect(cached).toMatchObject({
      messages: [{ id: 1, content: 'Hi' }],
      hasMore: true,
      capabilities: { supported: true },
      pagination: { has_more: true },
    });
    expect(historyResponseFromChatsTabCache(cached!)).toMatchObject({
      success: true,
      pagination: { has_more: true },
    });
    expect(inferredChatsTabHasMore({ messages: new Array(50).fill({ id: 1 }), timestamp: Date.now() })).toBe(false);
    expect(inferredChatsTabHasMore({ messages: [], timestamp: Date.now(), pagination: { has_more: true } })).toBe(true);
  });

  it('waits for an in-flight list hydrate instead of treating it as done', async () => {
    persistChatsTabListCache(7, { histories: [], userChats: [{ id: 3 }] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    screenCache.clear();
    resetChatsTabScreenCacheHydrationForTests();
    const store = (AsyncStorage as any).__store as Map<string, string>;
    (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return store.get(key) ?? null;
    });
    const first = hydrateChatsTabScreenCache(7);
    const key = chatListScreenKey(7);
    expect(screenCache.get(key!, 60_000)).toBeNull();
    const second = hydrateChatsTabScreenCache(7);
    await Promise.all([first, second]);
    expect(screenCache.get(key!, 60_000)).toEqual({ histories: [], userChats: [{ id: 3 }] });
  });

  it('hydrates persisted message threads', async () => {
    persistChatsTabMessagesCache(7, 11, [{ id: 1, content: 'Hi' }]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await expect(hydrateChatsTabMessagesCache(7)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ chatId: 11, messages: [{ id: 1, content: 'Hi' }] }),
      ]),
    );
  });
});
