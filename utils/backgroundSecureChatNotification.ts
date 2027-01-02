const RECENT_REMOTE_MS = 4000;
const recentRemoteByChat = new Map<number, number>();
const presentedMessageKeys = new Set<string>();

export function resetBackgroundSecureChatNotificationState(): void {
  recentRemoteByChat.clear();
  presentedMessageKeys.clear();
}

export function noteRemoteSecureChatPush(chatId: number | null, now: number = Date.now()): void {
  if (chatId == null) return;
  recentRemoteByChat.set(chatId, now);
}

export function backgroundSecureChatMessageKey(
  chatId: number | null,
  messageId: unknown,
): string {
  return `${chatId ?? ''}:${messageId ?? ''}`;
}

/** True when a closed/backgrounded app should raise a local OS notification. */
export function shouldPresentBackgroundSecureChatNotification(options: {
  appState: string;
  chatId: number | null;
  messageId?: unknown;
  now?: number;
}): boolean {
  if (options.appState === 'active') return false;
  const now = options.now ?? Date.now();
  if (options.chatId != null) {
    const remoteAt = recentRemoteByChat.get(options.chatId);
    if (remoteAt != null && now - remoteAt < RECENT_REMOTE_MS) return false;
  }
  const key = backgroundSecureChatMessageKey(options.chatId, options.messageId);
  if (key !== ':' && presentedMessageKeys.has(key)) return false;
  if (key !== ':') presentedMessageKeys.add(key);
  return true;
}
