import { pushNotificationService } from '../app/services/pushNotifications';

let bellUnread = 0;
let secureChatUnread = 0;
let bellReady = false;
let chatReady = false;

function applyAppIconBadge(): void {
  // Wait until both unread sources have loaded so a partial refresh cannot
  // wipe a badge that a push already placed on the home-screen icon.
  if (!bellReady || !chatReady) return;
  void pushNotificationService.setBadgeCount(Math.max(0, bellUnread) + Math.max(0, secureChatUnread));
}

export function setBellUnreadBadge(count: number): void {
  bellUnread = Math.max(0, Number(count) || 0);
  bellReady = true;
  applyAppIconBadge();
}

export function setSecureChatUnreadBadge(count: number): void {
  secureChatUnread = Math.max(0, Number(count) || 0);
  chatReady = true;
  applyAppIconBadge();
}

export function getSecureChatUnreadBadge(): number {
  return secureChatUnread;
}

export function getAppIconBadgeCount(): number {
  return Math.max(0, bellUnread) + Math.max(0, secureChatUnread);
}

export function isAppIconBadgeReady(): boolean {
  return bellReady && chatReady;
}

export function reapplyAppIconBadge(): void {
  applyAppIconBadge();
}

export function resetAppIconBadge(): void {
  bellUnread = 0;
  secureChatUnread = 0;
  bellReady = false;
  chatReady = false;
  void pushNotificationService.setBadgeCount(0);
}
