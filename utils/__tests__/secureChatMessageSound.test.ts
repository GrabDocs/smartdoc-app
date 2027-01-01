import {
  incomingSecureChatSoundKey,
  shouldPlayIncomingSecureChatSound,
} from '../secureChatMessageSoundKey';

describe('secure chat message sound', () => {
  it('builds a stable dedupe key from chat and message ids', () => {
    expect(
      incomingSecureChatSoundKey({ chat_id: 12, message: { id: 99 } }),
    ).toBe('12:99');
  });

  it('suppresses a duplicate event for the same message', () => {
    expect(shouldPlayIncomingSecureChatSound('12:99', 2000, '12:99', 1000)).toBe(false);
    expect(shouldPlayIncomingSecureChatSound('12:99', 3000, '12:99', 1000)).toBe(true);
    expect(shouldPlayIncomingSecureChatSound('12:100', 1100, '12:99', 1000)).toBe(true);
  });
});
