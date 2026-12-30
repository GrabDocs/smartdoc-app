import { DeviceEventEmitter } from 'react-native';

export const OPEN_SECURE_CHAT_EVENT = 'open_secure_chat';

export const USER_CHAT_OPEN_OWNER = 'user-chat';
export const CHATS_TAB_OPEN_OWNER = 'chats-tab';
export const CHATGD_SHEET_OPEN_OWNER = 'chatgd-sheet';

type OpenSecureChatClaim = {
  owner: string;
  chatId: number | null;
};

let openSecureChatClaims: OpenSecureChatClaim[] = [];

function effectiveOpenSecureChatId(): number | null {
  if (openSecureChatClaims.length === 0) return null;
  return openSecureChatClaims[openSecureChatClaims.length - 1].chatId;
}

function emitOpenSecureChatId(): void {
  DeviceEventEmitter.emit(OPEN_SECURE_CHAT_EVENT, effectiveOpenSecureChatId());
}

export function setOpenSecureChatId(chatId: number | null, owner: string = USER_CHAT_OPEN_OWNER): void {
  openSecureChatClaims = openSecureChatClaims.filter((claim) => claim.owner !== owner);
  openSecureChatClaims.push({ owner, chatId: parseSecureChatId(chatId) });
  emitOpenSecureChatId();
}

export function clearOpenSecureChatOwner(owner: string): void {
  const next = openSecureChatClaims.filter((claim) => claim.owner !== owner);
  if (next.length === openSecureChatClaims.length) return;
  openSecureChatClaims = next;
  emitOpenSecureChatId();
}

export function getOpenSecureChatId(): number | null {
  return effectiveOpenSecureChatId();
}

/** True when this conversation is the one currently claimed as on screen. */
export function isViewingOpenSecureChat(chatId: unknown): boolean {
  const parsed = parseSecureChatId(chatId);
  return parsed != null && getOpenSecureChatId() === parsed;
}

export function parseSecureChatId(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Hide the in-app banner when that conversation is already on screen. */
export function shouldShowSecureChatBanner(
  chatId: number | null,
  currentlyOpenChatId: number | null = getOpenSecureChatId(),
): boolean {
  if (chatId == null) return true;
  return currentlyOpenChatId !== chatId;
}

/** Test helper so claim stacks do not leak across cases. */
export function resetOpenSecureChatClaims(): void {
  openSecureChatClaims = [];
}
