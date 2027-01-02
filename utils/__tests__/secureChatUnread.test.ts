import { refreshSecureChatUnread, sumSecureChatUnread } from '../secureChatUnread';
import { apiService } from '../../services/api';

jest.mock('react-native', () => ({
  DeviceEventEmitter: { emit: jest.fn() },
}));

jest.mock('../../services/api', () => ({
  apiService: { getChats: jest.fn(), getNotifications: jest.fn() },
}));

jest.mock('../appIconBadge', () => ({
  getSecureChatUnreadBadge: () => 0,
  setSecureChatUnreadBadge: jest.fn(),
  setBellUnreadBadge: jest.fn(),
  reapplyAppIconBadge: jest.fn(),
}));

describe('secure chat unread badge', () => {
  it('sums unread counts across conversations', () => {
    expect(sumSecureChatUnread([{ unread_count: 2 }, { unread_count: 3 }, { unread_count: 0 }])).toBe(5);
  });

  it('treats missing unread counts as zero', () => {
    expect(sumSecureChatUnread([{}, { unread_count: null }, { unread_count: 4 }])).toBe(4);
  });

  it('pages through every active and archived chat list', async () => {
    (apiService.getChats as jest.Mock).mockImplementation(async (limit: number, offset: number, archived: boolean) => {
      if (!archived && offset === 0) {
        return { chats: [{ unread_count: 2 }], pagination: { has_more: true } };
      }
      if (!archived && offset === 100) {
        return { chats: [{ unread_count: 3 }], pagination: { has_more: false } };
      }
      if (archived) {
        return { chats: [{ unread_count: 4 }], pagination: { has_more: false } };
      }
      return { chats: [], pagination: { has_more: false } };
    });

    await expect(refreshSecureChatUnread()).resolves.toBe(9);
    expect(apiService.getChats).toHaveBeenCalledWith(100, 0, false);
    expect(apiService.getChats).toHaveBeenCalledWith(100, 100, false);
    expect(apiService.getChats).toHaveBeenCalledWith(100, 0, true);
  });
});
