/**
 * Remembers a closed Needs attention list. It stays hidden until a wait appears
 * that was not on the list when it was closed.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

type AttentionSnapshotItem = {
  client: { id: number };
  attention?: {
    status?: string;
    next_step?: {
      item_type?: string;
      item_id?: number;
      label?: string;
      due_at?: string | null;
      overdue?: boolean;
      waiting_on?: string;
    } | null;
    open_counts?: {
      waiting_on_client?: number;
      waiting_on_us?: number;
    } | null;
  } | null;
};

const storageKey = (scope: string) => `grabdocs.clients.needsAttention.dismissed.${scope}`;

function attentionItemKey(item: AttentionSnapshotItem): string {
  const step = item.attention?.next_step;
  const counts = item.attention?.open_counts;
  return [
    item.client.id,
    item.attention?.status || '',
    step?.item_type || '',
    step?.item_id ?? '',
    step?.label || '',
    step?.due_at || '',
    step?.overdue ? '1' : '0',
    step?.waiting_on || '',
    counts?.waiting_on_client ?? 0,
    counts?.waiting_on_us ?? 0,
  ].join(':');
}

/** One fingerprint per open wait currently on screen. */
export function attentionItemKeys(items: AttentionSnapshotItem[]): string[] {
  return items.map(attentionItemKey).sort();
}

/** True when every current wait was already on the closed list. */
export function attentionIsDismissed(current: string[], dismissed: string[] | null): boolean {
  if (!dismissed) return false;
  const seen = new Set(dismissed);
  return current.every((key) => seen.has(key));
}

export async function readDismissedAttention(scope: string): Promise<string[] | null> {
  if (!scope) return null;
  try {
    const raw = await AsyncStorage.getItem(storageKey(scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((k) => typeof k === 'string') : null;
  } catch {
    return null;
  }
}

export async function writeDismissedAttention(scope: string, keys: string[]) {
  if (!scope) return;
  try {
    await AsyncStorage.setItem(storageKey(scope), JSON.stringify(keys));
  } catch {
    /* ignore */
  }
}
