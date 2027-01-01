import AsyncStorage from '@react-native-async-storage/async-storage';
import { screenCache } from '../screenCache';
import {
  hydrateAllLinkedClientsCache,
  hydrateLinkedClientsCache,
  readLinkedClientsCache,
  writeLinkedClientsCache,
} from '../clientsLinkedCache';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    setItem: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    getItem: jest.fn(async (key: string) => store.get(key) ?? null),
    getAllKeys: jest.fn(async () => Array.from(store.keys())),
    removeItem: jest.fn(async (key: string) => {
      store.delete(key);
    }),
    __store: store,
  };
});

describe('linked clients cache', () => {
  beforeEach(() => {
    screenCache.clear();
    (AsyncStorage as any).__store?.clear?.();
  });

  it('hydrates linked client ids from disk after memory is cleared', async () => {
    writeLinkedClientsCache(7, 'user_chat', 42, [3, 9]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    screenCache.clear();
    await expect(hydrateLinkedClientsCache(7, 'user_chat', 42)).resolves.toEqual([3, 9]);
    expect(readLinkedClientsCache(7, 'user_chat', 42)).toEqual([3, 9]);
  });

  it('hydrates every linked-client cache for the signed-in user', async () => {
    writeLinkedClientsCache(7, 'user_chat', 42, [3, 9]);
    writeLinkedClientsCache(7, 'user_chat', 43, [4]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    screenCache.clear();
    await hydrateAllLinkedClientsCache(7);
    expect(readLinkedClientsCache(7, 'user_chat', 42)).toEqual([3, 9]);
    expect(readLinkedClientsCache(7, 'user_chat', 43)).toEqual([4]);
  });
});
