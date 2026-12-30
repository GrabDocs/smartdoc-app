export const GENERIC_SECURE_CHAT_BANNER = 'You have a new secure message.';

function senderDisplayName(sender: {
  firstName?: string | null;
  lastName?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  name?: string | null;
  username?: string | null;
} | null | undefined): string {
  if (!sender) return '';
  const full = `${sender.firstName || sender.first_name || ''} ${sender.lastName || sender.last_name || ''}`.trim();
  return full || String(sender.name || sender.username || '').trim();
}

/** Banner copy never includes message text. */
export function liveSecureChatBannerCopy(payload: {
  chat_type?: unknown;
  message?: {
    sender?: {
      firstName?: string | null;
      lastName?: string | null;
      first_name?: string | null;
      last_name?: string | null;
      name?: string | null;
      username?: string | null;
    } | null;
  } | null;
}): string {
  const chatType = String(payload?.chat_type ?? '').trim().toLowerCase();
  if (chatType === 'direct' || chatType === 'user_direct') {
    const name = senderDisplayName(payload?.message?.sender).slice(0, 80);
    if (name) return `You have a new message from ${name}.`;
  }
  return GENERIC_SECURE_CHAT_BANNER;
}

export function isOwnSecureChatMessage(
  payload: { sender_id?: unknown; message?: { sender_id?: unknown; sender?: { id?: unknown } | null } | null },
  currentUserId: unknown,
): boolean {
  if (currentUserId == null) return false;
  const senderId = payload?.message?.sender_id ?? payload?.message?.sender?.id ?? payload?.sender_id;
  if (senderId == null) return false;
  return Number(senderId) === Number(currentUserId) || String(senderId) === String(currentUserId);
}
