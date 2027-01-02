import {
  noteRemoteSecureChatPush,
  resetBackgroundSecureChatNotificationState,
  shouldPresentBackgroundSecureChatNotification,
} from '../backgroundSecureChatNotification';

describe('background secure chat notifications', () => {
  beforeEach(() => {
    resetBackgroundSecureChatNotificationState();
  });

  it('does not present a local notification while the app is open', () => {
    expect(
      shouldPresentBackgroundSecureChatNotification({
        appState: 'active',
        chatId: 12,
        messageId: 101,
      }),
    ).toBe(false);
  });

  it('presents a local notification when the app is in the background', () => {
    expect(
      shouldPresentBackgroundSecureChatNotification({
        appState: 'background',
        chatId: 12,
        messageId: 101,
      }),
    ).toBe(true);
  });

  it('skips a duplicate local notification for the same message', () => {
    expect(
      shouldPresentBackgroundSecureChatNotification({
        appState: 'background',
        chatId: 12,
        messageId: 101,
      }),
    ).toBe(true);
    expect(
      shouldPresentBackgroundSecureChatNotification({
        appState: 'inactive',
        chatId: 12,
        messageId: 101,
      }),
    ).toBe(false);
  });

  it('skips the local notification when a remote push just arrived for that chat', () => {
    noteRemoteSecureChatPush(12, 1_000);
    expect(
      shouldPresentBackgroundSecureChatNotification({
        appState: 'background',
        chatId: 12,
        messageId: 202,
        now: 2_500,
      }),
    ).toBe(false);
  });
});
