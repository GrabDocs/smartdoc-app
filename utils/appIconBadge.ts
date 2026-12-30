import { pushNotificationService } from '../app/services/pushNotifications';

let bellUnread = 0;
let secureChatUnread = 0;

function applyAppIconBadge(): void {
  void pushNotificationService.setBadgeCount(Math.max(0, bellUnread) + Math.max(0, secureChatUnread));
}

export function setBellUnreadBadge(count: number): void {
  bellUnread = Math.max(0, Number(count) || 0);
  applyAppIconBadge();
}

export function setSecureChatUnreadBadge(count: number): void {
  secureChatUnread = Math.max(0, Number(count) || 0);
  applyAppIconBadge();
}

export function getSecureChatUnreadBadge(): number {
  return secureChatUnread;
}

export function resetAppIconBadge(): void {
  bellUnread = 0;
  secureChatUnread = 0;
  applyAppIconBadge();
}
