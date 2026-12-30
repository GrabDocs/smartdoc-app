import { canAckSecureChatRead, latestSecureChatMessageId, nextSecureChatUnreadCount } from '../secureChatReceipts';

jest.mock('react-native', () => ({
  AppState: { currentState: 'active' },
}));

jest.mock('../../services/api', () => ({
  apiService: {
    ackChatDelivered: jest.fn(),
    ackChatRead: jest.fn(),
  },
}));

describe('secure chat receipts', () => {
  it('picks the latest message id for read acks', () => {
    expect(
      latestSecureChatMessageId([
        { id: 2, created_at: '2026-12-30T10:00:00Z' },
        { id: 4, created_at: '2026-12-30T10:01:00Z' },
        { id: 3, created_at: '2026-12-30T10:00:30Z' },
      ]),
    ).toBe(4);
  });

  it('clears unread when the chat is open or the message is ours', () => {
    expect(nextSecureChatUnreadCount(3, { isOwnMessage: false, isViewingChat: true })).toBe(0);
    expect(nextSecureChatUnreadCount(3, { isOwnMessage: true, isViewingChat: false })).toBe(0);
  });

  it('increments unread when a message arrives for a closed chat', () => {
    expect(nextSecureChatUnreadCount(2, { isOwnMessage: false, isViewingChat: false })).toBe(3);
  });

  it('allows a read ack during an inactive transition and blocks it in the background', () => {
    expect(canAckSecureChatRead('active')).toBe(true);
    expect(canAckSecureChatRead('inactive')).toBe(true);
    expect(canAckSecureChatRead('background')).toBe(false);
  });
});
