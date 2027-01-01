import {
  ackSecureChatDelivered,
  ackSecureChatThrough,
  canAckSecureChatRead,
  chatListDeliveryTargets,
  incomingSecureChatDeliveryTarget,
  latestSecureChatMessageId,
  nextSecureChatUnreadCount,
  resetSecureChatDeliveryAcksForTests,
} from '../secureChatReceipts';
import { apiService as api } from '../../services/api';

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

  it('treats a live payload as a delivery target even when the chat is closed', () => {
    expect(
      incomingSecureChatDeliveryTarget(
        { chat_id: 12, message: { id: 44, sender_id: 8 } },
        9,
      ),
    ).toEqual({ chatId: 12, messageId: 44 });
  });

  it('does not treat the sender echo as a delivery acknowledgment', () => {
    expect(
      incomingSecureChatDeliveryTarget(
        { chat_id: 12, message: { id: 44, sender_id: 9 } },
        9,
      ),
    ).toBeNull();
  });

  it('collects latest message ids from the chat list for reconnect catch-up', () => {
    expect(
      chatListDeliveryTargets([
        { id: 3, latest_message: { id: 90 } },
        { id: 4, latest_message: null },
      ]),
    ).toEqual([{ chatId: 3, messageId: 90 }]);
  });
});

describe('secure chat delivery acks', () => {
  beforeEach(() => {
    resetSecureChatDeliveryAcksForTests();
    (api.ackChatDelivered as jest.Mock).mockReset().mockResolvedValue({ success: true });
    (api.ackChatRead as jest.Mock).mockReset().mockResolvedValue({ success: true });
  });

  it('acks delivery without marking the chat read', async () => {
    await ackSecureChatDelivered(12, 44);
    expect(api.ackChatDelivered).toHaveBeenCalledWith(12, 44);
    expect(api.ackChatRead).not.toHaveBeenCalled();
  });

  it('acks both delivery and read when the conversation is open', async () => {
    await ackSecureChatThrough(12, 44);
    expect(api.ackChatDelivered).toHaveBeenCalledWith(12, 44);
    expect(api.ackChatRead).toHaveBeenCalledWith(12, 44);
  });
});
