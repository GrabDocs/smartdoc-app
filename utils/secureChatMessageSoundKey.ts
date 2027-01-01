export function incomingSecureChatSoundKey(payload: {
  chat_id?: unknown;
  message_id?: unknown;
  message?: { id?: unknown; chat_id?: unknown } | null;
} | null | undefined): string {
  const chatId = payload?.chat_id ?? payload?.message?.chat_id ?? '';
  const messageId = payload?.message?.id ?? payload?.message_id ?? '';
  return `${chatId}:${messageId}`;
}

export function shouldPlayIncomingSecureChatSound(
  key: string,
  now: number,
  previousKey: string,
  previousAt: number,
): boolean {
  if (key && key !== ':' && key === previousKey && now - previousAt < 1500) {
    return false;
  }
  return true;
}
