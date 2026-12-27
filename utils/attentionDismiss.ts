/**
 * Remembers individual pending items a user dismissed from Needs attention.
 * Dismissing only hides the item here; the underlying work is left untouched.
 * An item comes back if its action changes (e.g. an intake item now needs confirming).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AttentionItem, AttentionQueueItem, PendingAttentionTask } from '../services/clientsApi';

type ItemLike = {
  item_type?: string | null;
  item_id?: number | null;
  action?: string | null;
  label?: string | null;
};

const MAX_DISMISSED = 2000;

const storageKey = (scope: string) => `grabdocs.clients.pendingItems.dismissed.${scope}`;

function itemLabel(item: ItemLike): string {
  return item.label || item.action || 'Open item';
}

export function pendingItemKey(clientId: number, item: ItemLike): string {
  const id = item.item_id != null ? String(item.item_id) : `label=${itemLabel(item)}`;
  return [clientId, item.item_type || 'summary', id, item.action || ''].join(':');
}

function summaryItem(row: AttentionQueueItem): AttentionItem {
  const waiting = row.attention?.status === 'waiting';
  return {
    item_type: 'summary',
    label: waiting ? 'Waiting' : 'Needs attention',
    waiting_on: waiting ? 'client' : 'us',
  };
}

function pickNextStep(client: AttentionItem[], us: AttentionItem[]): AttentionItem | null {
  const overdue = client.filter((i) => i.overdue);
  const pool = overdue.length ? overdue : us.length ? us : client;
  return pool[0] || null;
}

/** Drops dismissed pending items and clients left with nothing pending. */
export function withoutDismissedAttention(
  items: AttentionQueueItem[],
  dismissed: ReadonlySet<string>,
): AttentionQueueItem[] {
  const out: AttentionQueueItem[] = [];
  for (const row of items) {
    const att = row.attention;
    if (!att) continue;
    const clientId = row.client.id;
    const keep = (i: AttentionItem) => !dismissed.has(pendingItemKey(clientId, i));
    const origClient = att.waiting_on_client || [];
    const origUs = att.waiting_on_us || [];

    if (!origClient.length && !origUs.length) {
      const only = att.next_step || summaryItem(row);
      if (keep(only)) out.push(row);
      continue;
    }

    const client = origClient.filter(keep);
    const us = origUs.filter(keep);
    if (!client.length && !us.length) continue;

    const remaining = [...client, ...us];
    const currentKey = att.next_step ? pendingItemKey(clientId, att.next_step) : null;
    const current = remaining.find((i) => pendingItemKey(clientId, i) === currentKey);
    const removed = origClient.length + origUs.length - remaining.length;
    if (!removed && current) {
      out.push(row);
      continue;
    }

    out.push({
      ...row,
      attention: {
        ...att,
        status: removed ? (remaining.some((i) => i.overdue) ? 'needs_attention' : 'waiting') : att.status,
        waiting_on_client: client,
        waiting_on_us: us,
        next_step: current || pickNextStep(client, us),
        open_counts: {
          ...att.open_counts,
          waiting_on_client: client.length,
          waiting_on_us: us.length,
        },
      },
    });
  }
  return out;
}

export function attentionRowDismissKeys(row: AttentionQueueItem): string[] {
  return [pendingItemKey(row.client.id, row.attention?.next_step || summaryItem(row))];
}

export function pendingTaskDismissKeys(task: PendingAttentionTask): string[] {
  return [pendingItemKey(task.clientId, task)];
}

async function readDismissed(scope: string): Promise<string[]> {
  try {
    const parsed = JSON.parse((await AsyncStorage.getItem(storageKey(scope))) || '[]');
    return Array.isArray(parsed) ? parsed.filter((k) => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

const memory = new Map<string, string[]>();
const listeners = new Set<() => void>();

export function useDismissedAttention(scope: string) {
  const [keys, setKeys] = useState<string[]>(() => memory.get(scope) || []);
  const [ready, setReady] = useState(() => memory.has(scope));

  useEffect(() => {
    if (!scope) return;
    const sync = () => {
      setKeys(memory.get(scope) || []);
      setReady(memory.has(scope));
    };
    listeners.add(sync);
    sync();
    if (!memory.has(scope)) {
      void readDismissed(scope).then((stored) => {
        if (!memory.has(scope)) memory.set(scope, stored);
        listeners.forEach((l) => l());
      });
    }
    return () => {
      listeners.delete(sync);
    };
  }, [scope]);

  const dismiss = useCallback(
    (next: string[]) => {
      if (!scope || !next.length) return;
      const merged = Array.from(new Set([...(memory.get(scope) || []), ...next])).slice(-MAX_DISMISSED);
      memory.set(scope, merged);
      listeners.forEach((l) => l());
      AsyncStorage.setItem(storageKey(scope), JSON.stringify(merged)).catch(() => {
        /* ignore */
      });
    },
    [scope],
  );

  const dismissed = useMemo(() => new Set(keys), [keys]);
  return { dismissed, ready, dismiss };
}
