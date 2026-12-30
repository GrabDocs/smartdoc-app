import {
  GENERIC_SECURE_CHAT_BANNER,
  isOwnSecureChatMessage,
  liveSecureChatBannerCopy,
} from '../secureChatLiveBanner';

describe('live secure chat banner copy', () => {
  it('names the sender for a 1:1 chat and never includes message text', () => {
    expect(
      liveSecureChatBannerCopy({
        chat_type: 'direct',
        message: {
          sender: { firstName: 'ABC', lastName: 'Accounting' },
          content: 'the wiring closet code is 4491',
        } as any,
      }),
    ).toBe('You have a new message from ABC Accounting.');
  });

  it('uses generic copy for group chats', () => {
    expect(
      liveSecureChatBannerCopy({
        chat_type: 'workspace',
        message: { sender: { firstName: 'ABC', lastName: 'Accounting' } },
      }),
    ).toBe(GENERIC_SECURE_CHAT_BANNER);
  });

  it('detects the current user as the sender', () => {
    expect(isOwnSecureChatMessage({ message: { sender_id: 9 } }, 9)).toBe(true);
    expect(isOwnSecureChatMessage({ message: { sender_id: '9' } }, 9)).toBe(true);
    expect(isOwnSecureChatMessage({ message: { sender_id: 8 } }, 9)).toBe(false);
  });
});
