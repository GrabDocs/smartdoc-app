import { DeviceEventEmitter } from 'react-native';
import { apiService as api } from '../services/api';
import { getSecureChatUnreadBadge, setBellUnreadBadge, setSecureChatUnreadBadge } from './appIconBadge';

export const SECURE_CHAT_UNREAD_EVENT = 'secure_chat_unread';

const CHAT_PAGE_SIZE = 100;
const MAX_CHAT_PAGES = 50;

export function sumSecureChatUnread(
  chats: { unread_count?: number | null }[] | null | undefined,
): number {
  return (chats || []).reduce((total, chat) => total + Math.max(0, Number(chat?.unread_count || 0)), 0);
}

function chatsFromResponse(response: any): { unread_count?: number | null }[] {
  if (Array.isArray(response?.chats)) return response.chats;
  if (Array.isArray(response?.data?.chats)) return response.data.chats;
  return [];
}

function responseHasMore(response: any, offset: number, pageSize: number, pageCount: number): boolean {
  const pagination = response?.pagination ?? response?.data?.pagination;
  if (typeof pagination?.has_more === 'boolean') return pagination.has_more;
  return pageCount >= pageSize && offset + pageSize < 5000;
}

async function fetchAllChats(archived: boolean): Promise<{ unread_count?: number | null }[]> {
  const all: { unread_count?: number | null }[] = [];
  let offset = 0;
  for (let page = 0; page < MAX_CHAT_PAGES; page += 1) {
    const response = await api.getChats(CHAT_PAGE_SIZE, offset, archived);
    const chats = chatsFromResponse(response);
    all.push(...chats);
    if (!responseHasMore(response, offset, CHAT_PAGE_SIZE, chats.length) || chats.length === 0) {
      break;
    }
    offset += CHAT_PAGE_SIZE;
  }
  return all;
}

export function publishSecureChatUnread(count: number): void {
  const next = Math.max(0, Number(count) || 0);
  setSecureChatUnreadBadge(next);
  DeviceEventEmitter.emit(SECURE_CHAT_UNREAD_EVENT, next);
}

export async function refreshSecureChatUnread(): Promise<number> {
  try {
    const [active, archived] = await Promise.all([
      fetchAllChats(false),
      fetchAllChats(true),
    ]);
    const total = sumSecureChatUnread(active) + sumSecureChatUnread(archived);
    publishSecureChatUnread(total);
    return total;
  } catch {
    return getSecureChatUnreadBadge();
  }
}

export async function refreshBellUnreadBadge(): Promise<void> {
  try {
    const res = await api.getNotifications();
    if (!res?.success || !Array.isArray(res?.data?.notifications)) return;
    const list = res.data.notifications as { read?: boolean; type?: string }[];
    const nonChatUnread = list.filter((n) => !n.read && n.type !== 'chat_message').length;
    setBellUnreadBadge(nonChatUnread);
  } catch {
    /* keep the previous bell count */
  }
}

export async function refreshAppIconBadge(): Promise<void> {
  await Promise.all([refreshBellUnreadBadge(), refreshSecureChatUnread()]);
}
