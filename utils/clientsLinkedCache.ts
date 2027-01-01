import AsyncStorage from '@react-native-async-storage/async-storage';
import { scopedScreenKey, scopedStorageKey } from '../services/userScopedCache';
import { screenCache } from './screenCache';

export const LINKED_CLIENTS_CACHE_MS = 24 * 60 * 60 * 1000;
const hydrateInFlight = new Map<string, Promise<number[] | null>>();

export function linkedClientsScreenKey(
  userId: string | number | null | undefined,
  itemType?: string,
  itemId?: number,
): string | null {
  if (!itemType || itemId == null) return null;
  return scopedScreenKey(userId, `clients_linked_${itemType}_${itemId}`);
}

function linkedClientsDiskKey(
  userId: string | number | null | undefined,
  itemType?: string,
  itemId?: number,
): string | null {
  if (!itemType || itemId == null) return null;
  return scopedStorageKey(userId, `clients_linked_${itemType}_${itemId}`);
}

export function readLinkedClientsCache(
  userId: string | number | null | undefined,
  itemType?: string,
  itemId?: number,
): number[] | null {
  const key = linkedClientsScreenKey(userId, itemType, itemId);
  if (!key) return null;
  return screenCache.get<number[]>(key, LINKED_CLIENTS_CACHE_MS);
}

export function writeLinkedClientsCache(
  userId: string | number | null | undefined,
  itemType: string | undefined,
  itemId: number | undefined,
  ids: number[],
): void {
  const memoryKey = linkedClientsScreenKey(userId, itemType, itemId);
  if (memoryKey) screenCache.set(memoryKey, ids);
  const diskKey = linkedClientsDiskKey(userId, itemType, itemId);
  if (!diskKey) return;
  void AsyncStorage.setItem(diskKey, JSON.stringify({ savedAt: Date.now(), ids })).catch(() => {});
}

export async function hydrateLinkedClientsCache(
  userId: string | number | null | undefined,
  itemType?: string,
  itemId?: number,
): Promise<number[] | null> {
  const cached = readLinkedClientsCache(userId, itemType, itemId);
  if (cached) return cached;
  const diskKey = linkedClientsDiskKey(userId, itemType, itemId);
  if (!diskKey) return null;
  const pending = hydrateInFlight.get(diskKey);
  if (pending) return pending;
  const run = (async () => {
    try {
      const raw = await AsyncStorage.getItem(diskKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { savedAt?: number; ids?: number[] };
      if (!Array.isArray(parsed?.ids)) return null;
      if (parsed.savedAt && Date.now() - parsed.savedAt > LINKED_CLIENTS_CACHE_MS) {
        void AsyncStorage.removeItem(diskKey).catch(() => {});
        return null;
      }
      writeLinkedClientsCache(userId, itemType, itemId, parsed.ids);
      return parsed.ids;
    } catch {
      return null;
    }
  })();
  hydrateInFlight.set(diskKey, run);
  try {
    return await run;
  } finally {
    hydrateInFlight.delete(diskKey);
  }
}
