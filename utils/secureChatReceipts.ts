import { AppState } from 'react-native';
import { apiService as api } from '../services/api';

export function latestSecureChatMessageId(
  msgs: { id?: number | null; created_at?: string | null }[],
): number | null {
  let best: { id: number; created_at?: string | null } | null = null;
  for (const message of msgs) {
    if (!message?.id) continue;
    if (!best) {
      best = { id: message.id, created_at: message.created_at };
      continue;
    }
    const nextTime = new Date(message.created_at || 0).getTime();
    const bestTime = new Date(best.created_at || 0).getTime();
    if (nextTime > bestTime || (nextTime === bestTime && message.id > best.id)) {
      best = { id: message.id, created_at: message.created_at };
    }
  }
  return best?.id ?? null;
}

export async function ackOpenSecureChat(
  chatId: number,
  msgs: { id?: number | null; created_at?: string | null }[],
): Promise<void> {
  const throughId = latestSecureChatMessageId(msgs);
  if (!throughId) return;
  await ackSecureChatThrough(chatId, throughId);
}

/** Read acks are allowed while the chat is on screen, including iOS inactive transitions. */
export function canAckSecureChatRead(state: string | null | undefined = AppState.currentState): boolean {
  return state !== 'background';
}

export async function ackSecureChatThrough(chatId: number, throughMessageId: number): Promise<void> {
  if (!chatId || !throughMessageId) return;
  try {
    await api.ackChatDelivered(chatId, throughMessageId);
  } catch {
    /* non-fatal */
  }
  if (canAckSecureChatRead()) {
    try {
      await api.ackChatRead(chatId, throughMessageId);
    } catch {
      /* non-fatal */
    }
  }
}

export function nextSecureChatUnreadCount(
  currentUnread: number | undefined,
  opts: { isOwnMessage: boolean; isViewingChat: boolean },
): number {
  if (opts.isOwnMessage || opts.isViewingChat) return 0;
  return Math.max(0, Number(currentUnread || 0)) + 1;
}
