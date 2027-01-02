import { AppState } from 'react-native';
import { apiService as api } from '../services/api';

const lastDeliveredAck = new Map<number, number>();

export function resetSecureChatDeliveryAcksForTests(): void {
  lastDeliveredAck.clear();
}

export function incomingSecureChatDeliveryTarget(
  payload: {
    chat_id?: unknown;
    sender_id?: unknown;
    message_id?: unknown;
    message?: {
      id?: unknown;
      chat_id?: unknown;
      sender_id?: unknown;
      sender?: { id?: unknown } | null;
    } | null;
  } | null | undefined,
  currentUserId?: unknown,
): { chatId: number; messageId: number } | null {
  const chatId = Number(payload?.chat_id ?? payload?.message?.chat_id);
  const messageId = Number(payload?.message?.id ?? payload?.message_id);
  if (!Number.isFinite(chatId) || chatId <= 0) return null;
  if (!Number.isFinite(messageId) || messageId <= 0) return null;
  if (currentUserId != null) {
    const senderId =
      payload?.message?.sender_id ?? payload?.message?.sender?.id ?? payload?.sender_id;
    if (senderId != null && Number(senderId) === Number(currentUserId)) return null;
  }
  return { chatId, messageId };
}

export function chatListDeliveryTargets(
  chats: Array<{ id?: unknown; latest_message?: { id?: unknown; message_id?: unknown } | null } | null> | null | undefined,
): { chatId: number; messageId: number }[] {
  const targets: { chatId: number; messageId: number }[] = [];
  for (const chat of chats || []) {
    const chatId = Number(chat?.id);
    const messageId = Number(chat?.latest_message?.id ?? chat?.latest_message?.message_id);
    if (!Number.isFinite(chatId) || chatId <= 0) continue;
    if (!Number.isFinite(messageId) || messageId <= 0) continue;
    targets.push({ chatId, messageId });
  }
  return targets;
}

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

/** Delivery ACK: the device received the message. Does not mark the chat read. */
export async function ackSecureChatDelivered(chatId: number, throughMessageId: number): Promise<void> {
  if (!chatId || !throughMessageId) return;
  if (lastDeliveredAck.get(chatId) === throughMessageId) return;
  const previous = lastDeliveredAck.get(chatId);
  lastDeliveredAck.set(chatId, throughMessageId);
  try {
    await api.ackChatDelivered(chatId, throughMessageId);
  } catch {
    if (lastDeliveredAck.get(chatId) === throughMessageId) {
      if (previous == null) lastDeliveredAck.delete(chatId);
      else lastDeliveredAck.set(chatId, previous);
    }
  }
}

export async function ackSecureChatRead(chatId: number, throughMessageId: number): Promise<void> {
  if (!chatId || !throughMessageId) return;
  if (!canAckSecureChatRead()) return;
  try {
    await api.ackChatRead(chatId, throughMessageId);
    const { refreshSecureChatUnread } = await import('./secureChatUnread');
    void refreshSecureChatUnread();
  } catch {
    /* non-fatal */
  }
}

export async function ackSecureChatThrough(chatId: number, throughMessageId: number): Promise<void> {
  if (!chatId || !throughMessageId) return;
  await ackSecureChatDelivered(chatId, throughMessageId);
  await ackSecureChatRead(chatId, throughMessageId);
}

export function nextSecureChatUnreadCount(
  currentUnread: number | undefined,
  opts: { isOwnMessage: boolean; isViewingChat: boolean },
): number {
  if (opts.isOwnMessage || opts.isViewingChat) return 0;
  return Math.max(0, Number(currentUnread || 0)) + 1;
}
